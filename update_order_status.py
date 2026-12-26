import os
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed

import gspread
from google.oauth2.service_account import Credentials
from google.auth.exceptions import DefaultCredentialsError
import pandas as pd
from pathao_courier import PathaoCourier, PathaoAuthError
from pathao_order_details import (
    ORDER_DETAILS_SHEET_NAME,
    extract_pathao_order_details,
    upsert_pathao_order_details,
)
from steadfast_courier import SteadfastCourier

# Courier calls are I/O-bound, so a small bounded pool removes the
# wait-for-the-previous-order cost without hammering live APIs.
# Lower this in .env if Pathao/Steadfast start returning 429s.
try:
    STATUS_WORKERS = max(1, int(os.getenv("STATUS_UPDATE_WORKERS", "8")))
except (TypeError, ValueError):
    STATUS_WORKERS = 8

# ── Google Sheets Connection ─────────────────────────────────────────────────

SCOPES = [
    "https://www.googleapis.com/auth/spreadsheets",
    "https://www.googleapis.com/auth/drive",
]

# Platform keywords -> courier type
PATHAO_PLATFORMS = {"pathao inside", "pathao outside", "pathao subcity"}
STEADFAST_PLATFORMS = {"steadfast inside", "steadfast outside", "steadfast subcity"}

# Required columns in the Sales sheet
REQUIRED_COLUMNS = {"Order ID", "Consignment ID", "Delivery Platform", "Order Status"}


def _get_sheet_client():
    """Authenticate and return (spreadsheet, client). Raises on failure."""
    try:
        creds = Credentials.from_service_account_file("credentials.json", scopes=SCOPES)
    except FileNotFoundError:
        raise FileNotFoundError(
            "credentials.json not found. Place it in the same directory as this script."
        )
    except (DefaultCredentialsError, ValueError) as e:
        raise ValueError(f"Invalid credentials.json: {e}")

    try:
        client = gspread.authorize(creds)
    except Exception as e:
        raise ConnectionError(f"Google Sheets authorization failed: {e}")

    try:
        spreadsheet = client.open("Aesthetico")
    except gspread.exceptions.SpreadsheetNotFound:
        raise FileNotFoundError(
            "Spreadsheet 'Aesthetico' not found. "
            "Make sure it is shared with the service account email."
        )
    except gspread.exceptions.APIError as e:
        raise ConnectionError(f"Google Sheets API error: {e}")

    return spreadsheet


def get_sales_sheet():
    """
    Returns the Sales worksheet object and its data as a DataFrame.

    Raises:
        FileNotFoundError: If credentials or spreadsheet not found.
        ConnectionError: If Google Sheets API fails.
        KeyError: If required columns are missing.
    """
    spreadsheet = _get_sheet_client()

    try:
        sheet = spreadsheet.worksheet("Sales")
    except gspread.exceptions.WorksheetNotFound:
        raise KeyError("Worksheet 'Sales' not found in the spreadsheet.")
    except gspread.exceptions.APIError as e:
        raise ConnectionError(f"Failed to access Sales sheet: {e}")

    try:
        data = sheet.get_all_records()
    except gspread.exceptions.GSpreadException as e:
        raise ValueError(
            f"Failed to read Sales sheet data: {e}. "
            "This often means duplicate/empty column headers."
        )

    if not data:
        raise ValueError("Sales sheet is empty or has no data rows.")

    df = pd.DataFrame(data)

    # Validate required columns exist
    missing_cols = REQUIRED_COLUMNS - set(df.columns)
    if missing_cols:
        raise KeyError(
            f"Sales sheet is missing required column(s): {', '.join(missing_cols)}"
        )

    return sheet, df


def get_rows_with_consignment(df):
    """Filter rows that have a Consignment ID."""
    mask = df["Consignment ID"].astype(str).str.strip() != ""
    filtered = df.loc[mask].copy()
    print(f"Found {len(filtered)} row(s) with Consignment ID")
    return filtered


def _detect_platform(delivery_platform):
    """
    Detect courier type from the Delivery Platform value.

    Returns: 'pathao', 'steadfast', or None
    """
    platform = str(delivery_platform).strip().lower()
    if platform in PATHAO_PLATFORMS:
        return "pathao"
    if platform in STEADFAST_PLATFORMS:
        return "steadfast"
    return None


def fetch_statuses(df, errors_out=None, pathao_orders_out=None):
    """
    For each row with a Consignment ID, detect the courier from
    'Delivery Platform' and call the right API.

    The calls are I/O-bound and independent, so a bounded thread pool runs
    them concurrently. The wall time becomes roughly the slowest batch
    instead of the sum of every request; each individual request still takes
    as long as Pathao/Steadfast take to answer.

    The pool is deliberately bounded because courier APIs rate-limit and this
    is a live production sheet. Override the worker count with
    STATUS_UPDATE_WORKERS in .env (default 8).

    Args:
        errors_out: Optional list. When provided, fetch/init failures are
            appended to it so the API can surface them to the UI.
        pathao_orders_out: Optional list. When provided, sanitized Pathao
            order detail dicts are appended for syncing to the
            "Order Details" worksheet.

    Returns a dict: { Order ID : new_status }
    """
    pathao = None
    steadfast = None
    client_lock = threading.Lock()
    status_map = {}
    errors = []

    def get_pathao():
        nonlocal pathao
        if pathao is not None:
            return pathao
        with client_lock:
            if pathao is None:
                try:
                    pathao = PathaoCourier()
                except (EnvironmentError, PathaoAuthError) as e:
                    print(f"  ERROR: Pathao init failed: {e}")
                    print("  Skipping all Pathao orders.")
                    pathao = "FAILED"
                    errors.append(f"Pathao init: {e}")
            return pathao

    def get_steadfast():
        nonlocal steadfast
        if steadfast is not None:
            return steadfast
        with client_lock:
            if steadfast is None:
                try:
                    steadfast = SteadfastCourier()
                except EnvironmentError as e:
                    print(f"  ERROR: Steadfast init failed: {e}")
                    print("  Skipping all Steadfast orders.")
                    steadfast = "FAILED"
                    errors.append(f"Steadfast init: {e}")
            return steadfast

    def fetch_one(task):
        order_id, consignment_id, courier = task

        if courier == "pathao":
            client = get_pathao()
            if client == "FAILED":
                return order_id, consignment_id, "Pathao", None, None, True, None
            order_info = client.get_order_info(consignment_id)
            if order_info and "order_status" in order_info:
                return order_id, consignment_id, "Pathao", order_info["order_status"], None, False, order_info
            return (
                order_id,
                consignment_id,
                "Pathao",
                None,
                f"Pathao fetch failed: {order_id} ({consignment_id})",
                False,
                None,
            )

        client = get_steadfast()
        if client == "FAILED":
            return order_id, consignment_id, "Steadfast", None, None, True, None
        order_info = client.get_order_by_consignment(consignment_id)
        if order_info and "delivery_status" in order_info:
            return order_id, consignment_id, "Steadfast", order_info["delivery_status"], None, False, None
        return (
            order_id,
            consignment_id,
            "Steadfast",
            None,
            f"Steadfast fetch failed: {order_id} ({consignment_id})",
            False,
            None,
        )

    tasks = []
    for _, row in df.iterrows():
        order_id = row["Order ID"]
        consignment_id = str(row["Consignment ID"]).strip()
        platform = row["Delivery Platform"]
        courier = _detect_platform(platform)

        if courier is None:
            print(f"  {order_id} | {platform} -> Skipped (not Pathao/Steadfast)")
            continue

        tasks.append((order_id, consignment_id, courier))

    if not tasks:
        if errors_out is not None:
            errors_out.extend(errors)
        if errors:
            print(f"\n  Warnings: {len(errors)} order(s) had issues.")
        return status_map

    workers = max(1, min(STATUS_WORKERS, len(tasks)))
    print(f"  Fetching {len(tasks)} status(es) with {workers} worker(s)...")
    fetch_started = time.perf_counter()

    with ThreadPoolExecutor(max_workers=workers) as executor:
        future_to_task = {executor.submit(fetch_one, task): task for task in tasks}
        for future in as_completed(future_to_task):
            task = future_to_task[future]
            try:
                order_id, consignment_id, provider, new_status, error, skipped, pathao_info = future.result()
            except Exception as e:
                order_id, consignment_id, courier = task
                provider = "Pathao" if courier == "pathao" else "Steadfast"
                new_status, skipped, pathao_info = None, False, None
                error = f"{provider} fetch failed: {order_id} ({consignment_id}): {e}"

            if skipped:
                print(f"  {order_id} | {provider} | {consignment_id} -> Skipped ({provider} unavailable)")
            elif new_status is not None:
                status_map[order_id] = new_status
                if pathao_orders_out is not None and pathao_info is not None:
                    pathao_orders_out.append(
                        extract_pathao_order_details(pathao_info, fallback_consignment_id=consignment_id)
                    )
                print(f"  {order_id} | {provider} | {consignment_id} -> {new_status}")
            else:
                print(f"  {order_id} | {provider} | {consignment_id} -> Failed to fetch")
                if error:
                    errors.append(error)

    print(f"  Status fetch finished in {time.perf_counter() - fetch_started:.1f}s.")
    if errors_out is not None:
        errors_out.extend(errors)
    if errors:
        print(f"\n  Warnings: {len(errors)} order(s) had issues.")

    return status_map


def update_sheet_statuses(sheet, df, status_map):
    """
    Update the 'Order Status' column in the Google Sheet for each Order ID.

    Uses Order ID as the unique key to find the correct row,
    then updates only the Order Status cell.
    """
    if not status_map:
        print("No statuses to update.")
        return

    # Get header row to find column positions dynamically
    try:
        headers = sheet.row_values(1)
    except gspread.exceptions.APIError as e:
        print(f"  ERROR: Could not read sheet headers: {e}")
        return

    try:
        order_id_col = headers.index("Order ID") + 1       # 1-based
        status_col = headers.index("Order Status") + 1      # 1-based
    except ValueError as e:
        print(f"  ERROR: Required column not found in header row: {e}")
        return

    # Build a lookup: Order ID -> sheet row number
    try:
        order_id_values = sheet.col_values(order_id_col)
    except gspread.exceptions.APIError as e:
        print(f"  ERROR: Could not read Order ID column: {e}")
        return

    updates = []
    for order_id, new_status in status_map.items():
        try:
            row_num = order_id_values.index(order_id) + 1  # 1-based
            updates.append(gspread.Cell(row_num, status_col, new_status))
            print(f"  Row {row_num}: {order_id} -> '{new_status}'")
        except ValueError:
            print(f"  WARNING: Order ID '{order_id}' not found in sheet, skipping.")

    if updates:
        try:
            sheet.update_cells(updates)
            print(f"\n  Updated {len(updates)} cell(s) on Google Sheet.")
        except gspread.exceptions.APIError as e:
            print(f"  ERROR: Failed to update cells: {e}")
            print("  This may be a Google API rate limit. Try again in a minute.")
    else:
        print("  No matching rows found to update.")


def run():
    """
    Full pipeline:
      1. Read Sales sheet
      2. Filter rows with Consignment ID
      3. Detect courier (Pathao/Steadfast) and fetch status
      4. Update the Google Sheet
    """
    # Step 1
    print("=== Step 1: Reading Sales Sheet ===")
    try:
        sheet, df = get_sales_sheet()
    except FileNotFoundError as e:
        print(f"  FATAL: {e}")
        return
    except (ConnectionError, KeyError, ValueError) as e:
        print(f"  FATAL: {e}")
        return
    print(f"  {len(df)} rows loaded.\n")

    # Step 2
    print("=== Step 2: Filtering rows with Consignment ID ===")
    df_with_consignment = get_rows_with_consignment(df)
    if df_with_consignment.empty:
        print("  No rows with Consignment ID. Nothing to do.")
        return
    print()

    # Step 3
    print("=== Step 3: Fetching statuses (auto-detect Pathao / Steadfast) ===")
    pathao_orders = []
    status_map = fetch_statuses(df_with_consignment, pathao_orders_out=pathao_orders)
    print()

    # Step 4
    if status_map:
        print("=== Step 4: Updating Google Sheet ===")
        update_sheet_statuses(sheet, df, status_map)
    else:
        print("=== Step 4: Skipped (no statuses fetched) ===")

    # Step 5: Sync Order Details
    if pathao_orders:
        print(f"\n=== Step 5: Syncing '{ORDER_DETAILS_SHEET_NAME}' ===")
        try:
            order_details_ws = sheet.spreadsheet.worksheet(ORDER_DETAILS_SHEET_NAME)
            summary = upsert_pathao_order_details(order_details_ws, pathao_orders)
            print(
                f"  Inserted: {summary['inserted']}, "
                f"Updated: {summary['updated']}, "
                f"Unchanged: {summary['unchanged']}"
            )
        except Exception as e:
            print(f"  ERROR: Failed to sync '{ORDER_DETAILS_SHEET_NAME}': {e}")

    print("\nDone!")


if __name__ == "__main__":
    try:
        run()
    except KeyboardInterrupt:
        print("\n\nInterrupted by user.")
        sys.exit(0)
    except Exception as e:
        print(f"\nUnexpected error: {type(e).__name__}: {e}")
        sys.exit(1)
