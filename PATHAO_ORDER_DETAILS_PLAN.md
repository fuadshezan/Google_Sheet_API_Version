# Implementation Plan: Syncing Pathao Order Details to Google Sheets

## 1. Objective

When an order's delivery status is fetched from the **Pathao Courier API**, extract 13 structured fields from the returned Pathao dictionary and upsert (insert or update-if-changed) that record into the **`Pathao Order Details`** worksheet in the `Aesthetico` Google Spreadsheet — in addition to the existing `Order Status` update on the `Sales` worksheet.

---

## 2. Current Codebase & Live Sheet Findings

An inspection of the project and live spreadsheet confirmed the following:

| Component | Current Behavior | File / Location |
|---|---|---|
| **Sales page UI (per-row button)** | Each row/mobile card with a Consignment ID has a refresh button that calls `POST /api/update-status/{order_id}`. *(Note: `sales.html` uses its own inline `<script>` rather than `static/js/sheets/sales.js`.)* | `static/sheets/sales.html` (lines 385–393, 469–471, 643–662) |
| **Sales page UI (bulk button)** | Admin-only "Update Statuses" button calls `POST /api/update-statuses`. | `static/sheets/sales.html` (lines 664–717) |
| **Single-order API endpoint** | Looks up the row in `Sales`, detects courier (`pathao` vs `steadfast`), calls `PathaoCourier().get_order_info(consignment_id)`, reads **only** `order_info["order_status"]`, and updates `Sales` (`Order Status` column). The rest of `order_info` is discarded. | `main.py` (`update_single_status`, lines 542–653) |
| **Bulk status API & CLI** | Calls `fetch_statuses()` in `update_order_status.py` (concurrent thread pool), which calls `client.get_order_info(consignment_id)`, keeps only `order_info["order_status"]`, and batch-updates `Sales`. | `main.py` (lines 454–539), `update_order_status.py` (lines 129–366) |
| **Pathao API client** | `PathaoCourier.get_order_info(consignment_id)` already returns the complete Pathao `data` dictionary containing all 13 requested keys at the top level (verified against live response output in `test.ipynb`, lines 358–428). No changes needed to `pathao_courier.py`. | `pathao_courier.py` (lines 235–291) |
| **Live `Pathao Order Details` sheet** | The worksheet **`Pathao Order Details`** already exists in the `Aesthetico` spreadsheet, and is currently **completely empty** (Row 1 has no headers yet). | Google Sheets (`Aesthetico` → `Pathao Order Details`) |
| **Sheet configuration** | `Pathao Order Details` is not yet listed in `sheets_config.json`. Because `DEFAULT_CONFIG` sets `visible: True` and `roles: None`, it will appear in the web sidebar pointing to `/sheets/pathao-order-details.html` (which does not exist yet and would return `404`). | `sheets_config.json`, `sheets_service.py` (line 23), `static/js/ui.js` (lines 184–200) |

---

## 3. Target Sheet Schema (`Pathao Order Details`)

Columns **A through P** (16 columns):

| Col | Header | Sample Value | Type | Storage & Formatting Notes |
|---|---|---|---|---|
| A | `order_id` | `DA141226VVM6BZ` | `str` | **Primary key** for duplicate/update detection (fallback to `order_consignment_id` / `consignment_id` if absent). |
| B | `order_created_at` | `2026-12-14 04:20:40` | `str` | Stored as literal text (`RAW`) so Sheets doesn't alter timestamp format. |
| C | `order_description` | `1 pis dar e nijat ring 550 Dc 110 Total 660 Advance 350 Due bill 310tk` | `str \| None` | `\r`, `\n`, `\t` replaced with a single space and trimmed; `None` → `""`. |
| D | `recipient_name` | `মাহমুদা` | `str \| None` | UTF-8 (supports Bangla); whitespace normalized; `None` → `""`. |
| E | `recipient_address` | `গ্রাম : ভুবনের চালা থানা: কাপাসিয়া জেলা : গাজীপুর` | `str \| None` | `\r`, `\n`, `\t` replaced with a single space and trimmed; `None` → `""`. |
| F | `recipient_phone` | `01919320816` | `str \| None` | Kept **strictly as a string as-is** (never converted to numeric, leading `0` never trimmed); written via `value_input_option="RAW"`. |
| G | `advance` | `350.0` | `float` | Extracted from `order_description` after `Advance` / spelling variants / Bengali (`অগ্রিম`, `এডভান্স`, `অ্যাডভান্স`, etc.); `0.0` if missing. |
| H | `collectable_amount` | `310.0` | `float \| None` | Pathao API's `order_amount` key, always stored as **`float`** (never `int`). |
| I | `order_amount` | `660.0` | `float \| None` | Extracted from `order_description` after `Total` / spelling variants / Bengali (`মোট`, `সর্বমোট`, `টোটাল`, etc.); falls back to `collectable_amount` if missing. |
| J | `total_fee` | `70.9` | `float \| None` | Always converted to/stored as **`float`** (never `int`), preserving fractional values; stored as a real number in Sheets via `RAW`. |
| K | `short_link` | `https://ptho.app/XuZBTP` | `str \| None` | Stored as string; `None` → `""`. |
| L | `order_status` | `Paid Return` | `str \| None` | Stores Pathao's **raw** `order_status` (not the `Sales` `"Return Inside"`/`"Return Outside"` label). |
| M | `order_status_updated_at` | `2026-12-15 09:10:35` | `str \| None` | Stored as literal text; `None` → `""`. |
| N | `billing_status` | `Paid` | `str \| None` | Stored as string; `None` → `""`. |
| O | `invoice_id` | `151226AITNZYI` | `str \| None` | Stored as string; `None` → `""`. |
| P | `failed_reason` | `DRTO with 90 Tk for পছন্দ হয় নাই` | `str \| None` | Kept strictly as string as-is (records failure/partial-delivery collected amount notes; never converted to float/numeric); `None` → `""`. |

---

## 4. Proposed Architecture & File Changes

### 4.1 New Module: `pathao_order_details.py`

Create a dedicated, self-contained helper module so both FastAPI (`main.py`) and the standalone CLI (`update_order_status.py`) share the exact same extraction, comparison, and upsert logic without duplication.

#### Key Constants
```python
PATHAO_DETAILS_SHEET_NAME = "Pathao Order Details"

PATHAO_DETAILS_FIELDS = [
    "order_id",
    "order_created_at",
    "order_description",
    "recipient_name",
    "recipient_address",
    "recipient_phone",
    "order_amount",
    "total_fee",
    "short_link",
    "order_status",
    "order_status_updated_at",
    "billing_status",
    "invoice_id",
]

NUMERIC_FIELDS = {"order_amount", "total_fee"}
```

#### Core Functions

1. **`_sanitize_value(field: str, value)`**
   - If `value is None`: return `""`.
   - If `field == "recipient_phone"`:
     - Always keep as a string as-is (strip only `\r`/`\n`/`\t` and surrounding whitespace; **never** convert to numeric and **never** trim leading zeros).
   - If `field in NUMERIC_FIELDS` (`order_amount`, `total_fee`):
     - Always convert to **`float`** (never `int`), e.g. `450` → `450.0`, `"70.9"` → `70.9`, so fractional amounts are always handled consistently. If empty/unparseable, fall back to `""` or trimmed string.
   - Otherwise (all other text fields):
     - Convert to `str`, replace `\r\n`, `\n`, `\r`, `\t` with a single space, and `.strip()` outer whitespace (matching the cleanup logic noted in `test.ipynb`).

2. **`extract_pathao_order_details(order_info: dict, fallback_consignment_id: str = "") -> dict`**
   - Extracts all 13 keys from `order_info` using `_sanitize_value`.
   - Resolves `order_id` with fallback: `order_info.get("order_id") or order_info.get("order_consignment_id") or fallback_consignment_id`.
   - Returns `{field: cleaned_value}` for all 13 fields.

3. **`_normalize_for_compare(field: str, value) -> str`**
   - Because `worksheet.get_all_values()` returns **every cell as a string**, direct equality (`450 == "450"` or `450.0 == "450"`) would falsely treat unchanged rows as modified on every click.
   - Normalization rules:
     - `None` / empty / whitespace-only → `""`.
     - For `NUMERIC_FIELDS`: parse via `Decimal` (stripping trailing zeros and decimal point, e.g., `450`, `450.0`, `"450.00"` all normalize to `"450"`; `70.9`, `"70.90"` normalize to `"70.9"`). If non-numeric, fall back to trimmed string.
     - For text fields: replace `\r\n`/`\n`/`\r`/`\t` with space and `.strip()`.

4. **`upsert_pathao_order_details(worksheet, records: list[dict]) -> dict`**
   - Protected by a module-level `threading.Lock()` so concurrent clicks on the Sales page cannot race and insert duplicate rows.
   - **Step 1 — Read current sheet state once:**
     - Call `all_values = worksheet.get_all_values()`.
     - If `all_values` is empty (or Row 1 has no non-empty cells):
       - Write `PATHAO_DETAILS_FIELDS` to `A1:M1` with `value_input_option="RAW"`.
       - Set `headers = list(PATHAO_DETAILS_FIELDS)` and `existing_rows = {}`.
     - Otherwise:
       - Read `headers = [h.strip() for h in all_values[0]]`.
       - Validate that `order_id` exists in `headers` (and map each field in `PATHAO_DETAILS_FIELDS` to its column index dynamically, defaulting to the standard order if headers match).
       - Build lookup dict: `existing_by_order_id = {row_order_id: (row_num, row_values)}` (1-based `row_num`, starting at row 2).
   - **Step 2 — Deduplicate incoming records (for bulk runs):**
     - If multiple rows in the same call have the same `order_id`, keep the latest fetched record so we don't append duplicates in a single batch.
   - **Step 3 — Compare & partition into `to_update`, `to_insert`, `unchanged`:**
     - For each cleaned record:
       - Build the ordered row values matching the sheet's header columns.
       - **If `order_id` is in `existing_by_order_id`:**
         - Compare each of the 13 fields using `_normalize_for_compare(field, new_val) != _normalize_for_compare(field, old_val)`.
         - If **no differences** → increment `unchanged` (0 Google Sheets writes!).
         - If **any difference** → add `{range: f"A{row_num}:{end_col}{row_num}", values: [new_row]}` to `batch_updates` and track changed field names for logging.
       - **If `order_id` is NOT in `existing_by_order_id`:**
         - Add `new_row` to `rows_to_insert`.
   - **Step 4 — Execute minimal Google Sheets writes (all with `value_input_option="RAW"`):**
     - If `batch_updates` is non-empty: `worksheet.batch_update(batch_updates, value_input_option="RAW")` (**1 API call** regardless of how many rows changed).
     - If `rows_to_insert` is non-empty: `worksheet.append_rows(rows_to_insert, value_input_option="RAW", table_range="A1")` (**1 API call** regardless of how many new rows are added).
   - **Step 5 — Return summary:**
     ```python
     {
         "inserted": len(rows_to_insert),
         "updated": len(batch_updates),
         "unchanged": unchanged_count,
         "actions": {order_id: "inserted" | "updated" | "unchanged"},
     }
     ```

---

### 4.2 Modify `main.py`

#### A. Single-Order Endpoint: `POST /api/update-status/{order_id}` (lines 542–653)
1. When `platform == "pathao"`:
   - `order_info = pathao.get_order_info(consignment_id)` is already fetched — keep the full `order_info` dictionary.
   - Update `Sales` sheet `Order Status` cell as before (including the existing `Return Inside` / `Return Outside` mapping for `Sales`).
   - Extract the 13 Pathao fields with `extract_pathao_order_details(order_info, fallback_consignment_id=consignment_id)` and call `upsert_pathao_order_details(pathao_ws, [record])`.
   - Wrap the `"Pathao Order Details"` sync in its own `try / except` block:
     - On success: set `pathao_details_sync = "inserted" | "updated" | "unchanged"`.
     - On failure (e.g., worksheet renamed/missing or transient Sheets API error): log the error and set `pathao_details_sync = "error"` + `pathao_details_error = str(e)`, **without failing** the already-completed `Sales` status update.
2. When `platform == "steadfast"`:
   - Behavior is completely unchanged (`pathao_details_sync` omitted or `None`).
3. Extended JSON response (backward-compatible):
   ```json
   {
     "success": true,
     "order_id": "ORD#20261214-02310",
     "consignment_id": "DA141226VVM6BZ",
     "status": "Paid Return",
     "row": 2311,
     "platform": "pathao",
     "pathao_details_sync": "updated"
   }
   ```

#### B. Bulk Endpoint: `POST /api/update-statuses` (lines 454–539)
1. Pass `pathao_orders_out=pathao_orders` into `fetch_statuses(df_with_consignment, fetch_errors, pathao_orders_out=pathao_orders)`.
2. After updating `Sales`, if `pathao_orders` is non-empty:
   - Get worksheet `"Pathao Order Details"` via `sheets.get_worksheet(PATHAO_DETAILS_SHEET_NAME)`.
   - Call `upsert_pathao_order_details(pathao_ws, pathao_orders)` in a **single batched operation** (at most 1 read + 1 batch update + 1 batch append total).
   - Attach `"pathao_details": {"inserted": ..., "updated": ..., "unchanged": ...}` to the response `results` dict (and append any sync error to `results["errors"]`).

---

### 4.3 Modify `update_order_status.py`

1. Update `fetch_statuses(df, errors_out=None, pathao_orders_out=None)`:
   - In `fetch_one(task)`, when `courier == "pathao"` and `order_info` is returned, also return `order_info` alongside `new_status`.
   - In the `as_completed` loop, if `pathao_orders_out is not None` and `order_info` is present, append `extract_pathao_order_details(order_info, fallback_consignment_id=consignment_id)`.
   - Keeps full backward compatibility for any caller calling `fetch_statuses(df)` with 1 or 2 arguments.
2. Update standalone `run()`:
   - Collect `pathao_orders = []` during `fetch_statuses(...)`.
   - After updating `Sales`, open `spreadsheet.worksheet("Pathao Order Details")` and run `upsert_pathao_order_details(...)`, printing a summary of inserted / updated / unchanged rows.

---

### 4.4 Update `sheets_config.json`

Add an explicit entry for `"Pathao Order Details"` so it does not fall through to `DEFAULT_CONFIG` (`visible: True`, all roles, broken `/sheets/pathao-order-details.html` link):

```json
"Pathao Order Details": {
    "header_row": 1,
    "columns": "A:M",
    "visible": false,
    "roles": [
        "admin"
    ]
}
```

*(Can easily be switched to `"visible": true` + a dedicated viewer page if you also want to view it inside the web dashboard.)*

---

### 4.5 Optional Minor Frontend Update (`static/sheets/sales.html`)

In `updateSingleStatus` (lines 655–658) and `updateStatuses` (lines 676–679):
- Keep the existing toast behavior intact.
- Optionally show a brief note in the toast when Pathao details were synced (e.g., `Status updated for ORD#...: Paid Return (Pathao details: updated)`) or show a warning toast if `result.pathao_details_sync === "error"`.

---

## 5. Upsert Flow & Edge Cases

```
Pathao API dict (order_info)
        │
        ▼
Extract 13 fields & sanitize (\n/\t -> space, None -> "")
        │
        ▼
Acquire sheet lock & read "Pathao Order Details" once
        │
        ├── Sheet empty? ──► Write header row A1:M1
        │
        ▼
Lookup `order_id` in existing rows
        │
        ├── NOT FOUND ──► Append new row (value_input_option="RAW")
        │
        └── FOUND (row N)
                │
                ▼
        Compare all 13 fields (normalized: numbers, strings, blanks)
                │
                ├── Identical ──► No write (unchanged)
                │
                └── Any field differs ──► Update row N range A{N}:M{N} (RAW)
```

### Edge Cases Handled

| Edge Case | How It Is Handled |
|---|---|
| **Sheet has no headers yet** | Auto-writes the 13 column headers to `A1:M1` on first sync. |
| **Leading zero in phone number (`01919320816`)** | Kept strictly as a string as-is (no numeric conversion, no leading-zero trimming) and written with `value_input_option="RAW"` so Google Sheets preserves it verbatim as text. |
| **Numeric fields (`order_amount`, `total_fee`)** | Always stored as Python `float` (never `int`) with `RAW` so fractional amounts stay numeric in Sheets, and compared via normalized `Decimal` so equivalent representations (`450.0` vs `"450"` vs `"450.00"`) never trigger false updates. |
| **Newlines / tabs in `recipient_address` or `order_description`** | Replaced with single space and trimmed before both comparison and writing, preventing layout breaks and false diffs. |
| **`None` values (e.g. `invoice_id: None`, `billing_status: None`)** | Converted to `""` to match how Google Sheets stores empty cells. |
| **Concurrent clicks on Sales page** | Serialized with a `threading.Lock()` around read-compare-write so two simultaneous requests never create duplicate rows. |
| **Google Sheets API rate limits (60 writes/min)** | Bulk sync uses **at most 3 calls total** (1 read + 1 `batch_update` + 1 `append_rows`) even for hundreds of Pathao orders; unchanged single orders make **0 write calls**. |
| **Steadfast / Personal Dev orders** | Completely unaffected; only Pathao orders touch `"Pathao Order Details"`. |
| **Blank rows or shifted columns in sheet** | Column mapping reads actual Row 1 headers dynamically; row index tracking uses exact 1-based row numbers from `all_values`. |
| **`Pathao Order Details` sheet failure** | Logged and surfaced in response without rolling back or failing the primary `Sales` status update. |

---

## 6. Verification Plan (After Approval)

1. **Unit tests (offline, mocked worksheet):**
   - Empty sheet initialization (writes headers + inserts first row).
   - Insert of a brand-new `order_id` using the real Pathao payload from `test.ipynb`.
   - Re-fetching the exact same payload → verifies **0 writes** (`unchanged: 1`), including `450` vs `"450"`, `70.9` vs `"70.90"`, leading-zero phone `"01919320816"`, and `None` vs `""`.
   - Re-fetching with modified fields (e.g., `order_status`, `order_status_updated_at`, `billing_status`, `invoice_id`) → verifies **1 update** on the exact existing row number and no duplicate row added.
   - Mixed bulk batch (1 new + 1 updated + 1 unchanged + 1 duplicate `order_id` in same batch) → verifies single `batch_update` + single `append_rows`.
2. **Live integration check:**
   - Trigger `POST /api/update-status/{order_id}` on one Pathao order from the Sales page.
   - Verify Row 1 headers and Row 2 data in Google Sheets (`Pathao Order Details`), confirming Bangla text, leading `0` in `recipient_phone`, and numeric `order_amount`/`total_fee`.
   - Trigger the same button a second time and verify `pathao_details_sync: "unchanged"` with no duplicate row.
   - Trigger on a Steadfast order and verify `Pathao Order Details` is untouched.

---

## 7. Questions for Your Review Before Implementation

Please let me know your preference on these points (or any other changes you'd like):

1. **Trigger scope:** Should `"Pathao Order Details"` be updated on **both** the per-row button (`POST /api/update-status/{order_id}`) **and** the bulk "Update Statuses" button (`POST /api/update-statuses` + `update_order_status.py`), or **only** on the per-row button? *(Plan currently includes both, using batch writes for bulk.)*
2. **Column header names:** Do you want Row 1 headers to be the exact API keys (`order_id`, `order_created_at`, `recipient_name`, ...) or formatted Title Case (`Order ID`, `Order Created At`, `Recipient Name`, ...)?
3. **Link back to `Sales` sheet:** Do you want strictly the **13 Pathao fields** listed, or should we also include Aesthetico's internal `Sales` `Order ID` (e.g., `ORD#20261214-02310`) as an extra column?
4. **`order_status` value:** Confirm keeping Pathao's **raw** `order_status` (e.g., `Paid Return`, `Return`) in `Pathao Order Details`, while `Sales` continues using its `Return Inside` / `Return Outside` mapping?
5. **Sidebar visibility:** Should `Pathao Order Details` be hidden from the web dashboard sidebar (`"visible": false` in `sheets_config.json`, viewed directly in Google Sheets), or would you also like a web page added to view it in the dashboard?
