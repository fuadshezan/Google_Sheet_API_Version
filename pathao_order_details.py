import math
import re
import threading
from decimal import Decimal, InvalidOperation
from typing import Any, Dict, Iterable, List, Optional, Tuple

from gspread.utils import rowcol_to_a1

ORDER_DETAILS_SHEET_NAME = "Order Details"
PATHAO_DETAILS_SHEET_NAME = ORDER_DETAILS_SHEET_NAME  # Backward-compatible alias

PATHAO_DETAILS_FIELDS = [
    "order_id",
    "order_created_at",
    "order_description",
    "recipient_name",
    "recipient_address",
    "recipient_phone",
    "advance",
    "collectable_amount",
    "order_amount",
    "total_fee",
    "short_link",
    "order_status",
    "order_status_updated_at",
    "billing_status",
    "invoice_id",
    "failed_reason",
]

NUMERIC_FIELDS = {"advance", "collectable_amount", "order_amount", "total_fee"}
PHONE_FIELDS = {"recipient_phone"}

_WHITESPACE_CTRL_RE = re.compile(r"[\r\n\t]+")
_BENGALI_DIGITS_TRANS = str.maketrans("০১২৩৪৫৬৭৮৯", "0123456789")

# Word boundaries that work properly with Bengali combining vowel signs while NOT
# treating Bengali visarga (ঃ U+0983), digits (০-৯), or taka sign (৳ U+09F3) as letters.
_WORD_CHARS = r"a-zA-Z\u0981\u0982\u0985-\u09E3"
_LABEL_START = rf"(?:^|(?<![{_WORD_CHARS}]))"
_LABEL_END = rf"(?![{_WORD_CHARS}])"
_NUM = r"(?:\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)"
_NUM_OPT_CUR = rf"{_NUM}(?:\s*(?:tk\.?|taka|bdt|৳|টাকা))?"
_SEP_CURRENCY = r"(?:[\s:=\-–—ঃ।/.,]*(?:tk\.?|taka|bdt|৳|টাকা)?[\s:=\-–—ঃ।/.,]*)"

# Matches an arithmetic expression or single amount:
#   1) Expression with '=' -> e.g. "1330+110=1440", "1180 - 50 = 1130" (captures value after '=')
#   2) Addition chain without '=' -> e.g. "1330+110" (sums the '+' terms)
#   3) Plain single number -> e.g. "660", "1,250.50"
_EXPR_OR_AMOUNT = (
    rf"(?:"
    rf"(?P<lhs>{_NUM_OPT_CUR}(?:\s*[+\-]\s*{_NUM_OPT_CUR})+)\s*=\s*(?:(?:tk\.?|taka|bdt|৳|টাকা)\s*)?(?P<eq_amount>{_NUM})"
    rf"|(?P<add_expr>{_NUM}(?:\s*\+\s*{_NUM})+)"
    rf"|(?P<amount>{_NUM})"
    rf")"
)

# Quantity units immediately following a number (avoid matching e.g. "Total 2 pcs")
_QTY_UNIT_RE = re.compile(
    rf"^\s*(?:pcs|pis|pc|piece|pieces|item|items|set|sets|pair|pairs|পিস|টি|টা)(?![{_WORD_CHARS}])",
    re.IGNORECASE,
)

# Percentage marker immediately following a number (avoid matching e.g. "10% discount")
_PERCENT_RE = re.compile(r"^\s*(?:%|percent|পার্সেন্ট|শতাংশ)", re.IGNORECASE)

# Sub-total prefixes to ignore when looking for the order Total
_SUB_PREFIX_RE = re.compile(r"(?:sub|সাব)[\s\-]*$", re.IGNORECASE)

_TOTAL_RE = re.compile(
    _LABEL_START
    + r"(?:grand\s+)?"
    + r"(?:total|totall|totl|totel|toatl|tatal|tottal|ttl|টোটাল|সর্বমোট|মোট)"
    + r"(?:\s+(?:bill|amount|price|payable|cost|tk\.?|taka|bdt|বিল|টাকা|মূল্য|দাম))?"
    + _LABEL_END
    + _SEP_CURRENCY
    + _EXPR_OR_AMOUNT,
    re.IGNORECASE,
)

_DISCOUNT_WORD = (
    r"(?:discounted|disocunted|disconted|discnted|discount|disocunt|discont|discnt|disct|disc\.?|dis\.?"
    r"|ডিসকাউন্টেড|ডিস্কাউন্টেড|ডিসকাউন্ট|ডিস্কাউন্ট|ছাড়|ছাড়)"
)

_DISCOUNT_FILLER = (
    r"(?:\s+(?:kore|kori|kora|diye|diya|price|bill|amount|total|after|hoise|hoyeche|hoye|bad|bade|pore"
    r"|tk\.?|taka|bdt|করে|করি|করা|দিয়ে|দিয়ে|বাদে|বাদ|পরে|মূল্য|দাম|বিল|টাকা))*"
)

# Variation 1: Discount keyword BEFORE amount (e.g. "Discount kore 1130tk", "After discount 1130")
_DISCOUNT_AFTER_RE = re.compile(
    _LABEL_START
    + r"(?:after\s+)?"
    + _DISCOUNT_WORD
    + _DISCOUNT_FILLER
    + _LABEL_END
    + _SEP_CURRENCY
    + _EXPR_OR_AMOUNT,
    re.IGNORECASE,
)

# Variation 2: Amount BEFORE "(discounted)" or "discount" (e.g. "1130tk (disocunted)", "1130tk discount")
_DISCOUNT_BEFORE_RE = re.compile(
    r"(?<!\d)"
    + _EXPR_OR_AMOUNT
    + r"(?P<after_num>(?:\s*(?:tk\.?|taka|bdt|৳|টাকা|/-))*[\s\-–—]*(?:\(\s*)?)"
    + _DISCOUNT_WORD
    + r"(?:\s*\))?"
    + _LABEL_END,
    re.IGNORECASE,
)

_ADVANCE_RE = re.compile(
    _LABEL_START
    + r"(?:advance|adv\.?|advanse|advnce|advanc|advnc|advans|advas|advc|অগ্রিম|অ্যাডভান্স|এডভান্স|অ্যাডভানস|এডভানস)"
    + r"(?:\s+(?:paid|payment|bill|amount|money|bkash|nagad|rocket|tk\.?|taka|bdt|টাকা|বিল|পেমেন্ট|দেওয়া|দেয়া|করা|হয়েছে|হয়েছে|দিয়েছে|দিয়েছে))*"
    + _LABEL_END
    + _SEP_CURRENCY
    + _EXPR_OR_AMOUNT,
    re.IGNORECASE,
)

# Serializes read-compare-write on "Order Details" so concurrent single-row
# clicks from the Sales UI cannot race and append duplicate rows.
_SHEET_LOCK = threading.Lock()


def _clean_text(value: Any) -> str:
    """Convert to string, replacing newlines/tabs with a single space and trimming."""
    if value is None:
        return ""
    text = str(value)
    text = _WHITESPACE_CTRL_RE.sub(" ", text)
    return text.strip()


def _parse_amount_match(
    match: re.Match,
    text: str,
    reject_qty_unit: bool = False,
    reject_percent: bool = False,
) -> Optional[float]:
    """Validate and convert an `_EXPR_OR_AMOUNT` regex match into float, or return None."""
    eq_amount = match.group("eq_amount")
    add_expr = match.group("add_expr")
    plain_amount = match.group("amount")

    if eq_amount is not None:
        raw_amount = eq_amount.replace(",", "")
        num_end = match.end("eq_amount")
        is_expr = True
    elif add_expr is not None:
        num_end = match.end("add_expr")
        parts = [p.strip().replace(",", "") for p in add_expr.split("+")]
        if any(p.startswith("01") and len(p) == 11 and "." not in p for p in parts):
            return None
        try:
            val = sum(float(p) for p in parts)
        except ValueError:
            return None
        if not math.isfinite(val):
            return None
        trailing = text[num_end:]
        if reject_percent and _PERCENT_RE.match(trailing):
            return None
        if reject_qty_unit and _QTY_UNIT_RE.match(trailing):
            return None
        return val
    else:
        raw_amount = (plain_amount or "").replace(",", "")
        num_end = match.end("amount")
        is_expr = False

    # Never mistake an 11-digit BD phone number (01XXXXXXXXX) for an amount
    if raw_amount.startswith("01") and len(raw_amount) == 11 and "." not in raw_amount:
        return None

    trailing = text[num_end:]
    if reject_percent and _PERCENT_RE.match(trailing):
        return None
    if reject_qty_unit and not is_expr and _QTY_UNIT_RE.match(trailing):
        return None

    try:
        val = float(raw_amount)
        return val if math.isfinite(val) else None
    except ValueError:
        return None


def parse_amounts_from_description(description: str) -> Tuple[Optional[float], Optional[float]]:
    """
    Extract (total_amount, advance_amount) from Pathao's `order_description`.

    Handles:
      - English/Banglish spelling variants and Bengali keywords
        (`মোট`, `সর্বমোট`, `টোটাল`, `ডিসকাউন্ট`, `ছাড়`, `অগ্রিম`, `এডভান্স`, `অ্যাডভান্স`)
      - Bengali digits (`০-৯`), currency labels (`tk`, `taka`, `bdt`, `৳`, `টাকা`),
        and punctuation (`:`, `-`, `=`, `ঃ`)
      - Arithmetic expressions like `Total-1330+110=1440tk` or `Total-370+70=440tk`
      - Discounted final totals in both forms:
          1. Keyword before amount: `Total 1180tk Discount kore 1130tk` -> `1130.0`
          2. Amount before keyword: `1130tk (discounted)` / `1130tk discount` -> `1130.0`

    Returns `(total, advance)` where each is a `float` if found, else `None`.
    """
    if not description:
        return None, None

    normalized = _clean_text(description).translate(_BENGALI_DIGITS_TRANS)
    if not normalized:
        return None, None

    # Collect (position, value) candidates for the order total from both Total and Discount patterns.
    # Taking the rightmost candidate handles both "Total 1180 Discount kore 1130" (1130 wins)
    # and "Discount 50 Total 500" (500 wins), as well as standalone "1130tk (discounted)".
    total_candidates: List[Tuple[int, float]] = []

    for m in _TOTAL_RE.finditer(normalized):
        prefix = normalized[max(0, m.start() - 10):m.start()]
        if _SUB_PREFIX_RE.search(prefix):
            continue
        parsed = _parse_amount_match(m, normalized, reject_qty_unit=True, reject_percent=True)
        if parsed is not None:
            total_candidates.append((m.start(), parsed))

    discount_after_spans: List[Tuple[int, int]] = []
    for m in _DISCOUNT_AFTER_RE.finditer(normalized):
        parsed = _parse_amount_match(m, normalized, reject_qty_unit=True, reject_percent=True)
        if parsed is not None:
            discount_after_spans.append((m.start(), m.end()))
            total_candidates.append((m.start(), parsed))

    for m in _DISCOUNT_BEFORE_RE.finditer(normalized):
        # Skip if this discount keyword was already matched as "Discount <amount>"
        if any(m.start() < span_end and m.end() > span_start for span_start, span_end in discount_after_spans):
            continue
        parsed = _parse_amount_match(m, normalized, reject_qty_unit=True, reject_percent=True)
        if parsed is not None:
            total_candidates.append((m.start(), parsed))

    total_val: Optional[float] = None
    if total_candidates:
        total_candidates.sort(key=lambda item: item[0])
        total_val = total_candidates[-1][1]

    advance_val: Optional[float] = None
    for m in _ADVANCE_RE.finditer(normalized):
        parsed = _parse_amount_match(m, normalized, reject_qty_unit=False, reject_percent=True)
        if parsed is not None:
            advance_val = parsed

    return total_val, advance_val


def _sanitize_value(field: str, value: Any) -> Any:
    """
    Prepare a Pathao field value for storage in Google Sheets (value_input_option='RAW').

    Rules:
      - None -> ""
      - recipient_phone -> kept strictly as string as-is (no numeric conversion,
        no leading-zero trimming; only control chars/outer whitespace cleaned)
      - advance, collectable_amount, order_amount, total_fee -> always float (never int)
        so fractional amounts are preserved cleanly; falls back to cleaned text if non-numeric
      - all other fields (including failed_reason) -> cleaned string with newlines/tabs replaced by spaces
    """
    if value is None:
        return ""

    if field in PHONE_FIELDS:
        return _clean_text(value)

    if field in NUMERIC_FIELDS:
        if isinstance(value, bool):
            return _clean_text(value)
        if isinstance(value, (int, float)):
            fval = float(value)
            return fval if math.isfinite(fval) else ""
        cleaned = _clean_text(value).translate(_BENGALI_DIGITS_TRANS).replace(",", "")
        if not cleaned:
            return ""
        try:
            fval = float(cleaned)
            return fval if math.isfinite(fval) else cleaned
        except (TypeError, ValueError):
            return cleaned

    return _clean_text(value)


def extract_pathao_order_details(
    order_info: Dict[str, Any],
    fallback_consignment_id: str = "",
) -> Dict[str, Any]:
    """
    Extract and sanitize the 16 tracked fields from a Pathao API order dictionary.

    Amount mapping (idempotent if called on an already-extracted dict):
      - `collectable_amount`: Pathao API's `order_amount` key (float)
      - `advance`: extracted from `order_description` after Advance/অগ্রিম/etc., or `0.0` if missing
      - `order_amount`: extracted from `order_description` after Total/মোট/etc., or falls back
        to `collectable_amount` if Total is missing
    """
    if not isinstance(order_info, dict):
        raise ValueError("Pathao order_info must be a dictionary.")

    record: Dict[str, Any] = {}
    for field in PATHAO_DETAILS_FIELDS:
        if field in {"advance", "collectable_amount", "order_amount"}:
            continue
        record[field] = _sanitize_value(field, order_info.get(field))

    # Fallback for primary key if Pathao omits order_id
    if not record["order_id"]:
        fallback_id = (
            order_info.get("order_consignment_id")
            or fallback_consignment_id
            or ""
        )
        record["order_id"] = _clean_text(fallback_id)

    # Idempotency: Pathao API responses never contain `collectable_amount`, so its
    # presence indicates `order_info` was already extracted by this function.
    if "collectable_amount" in order_info:
        collectable = _sanitize_value("collectable_amount", order_info.get("collectable_amount"))
        adv_raw = order_info.get("advance")
        advance = _sanitize_value("advance", adv_raw)
        if advance == "":
            advance = 0.0
        order_amt = _sanitize_value("order_amount", order_info.get("order_amount"))
        if order_amt == "":
            order_amt = collectable
    else:
        collectable = _sanitize_value("collectable_amount", order_info.get("order_amount"))
        extracted_total, extracted_advance = parse_amounts_from_description(
            record["order_description"]
        )
        advance = extracted_advance if extracted_advance is not None else 0.0
        order_amt = extracted_total if extracted_total is not None else collectable

    record["advance"] = advance
    record["collectable_amount"] = collectable
    record["order_amount"] = order_amt

    # Preserve canonical field ordering
    return {field: record[field] for field in PATHAO_DETAILS_FIELDS}


def _normalize_for_compare(field: str, value: Any) -> str:
    """
    Normalize both freshly extracted values and string values read back from
    Google Sheets (`get_all_values()`) so equivalent values never cause false diffs.
    """
    if value is None:
        return ""

    if field in PHONE_FIELDS:
        return _clean_text(value)

    if field in NUMERIC_FIELDS:
        if isinstance(value, bool):
            return _clean_text(value)
        raw_str = _clean_text(value).translate(_BENGALI_DIGITS_TRANS).replace(",", "")
        if not raw_str:
            return ""
        try:
            dec = Decimal(raw_str)
            if not dec.is_finite():
                return raw_str
            # Normalize e.g. 450, 450.0, 450.00 -> "450"; 70.90 -> "70.9"; 0.0 / -0.0 -> "0"
            if dec == 0:
                return "0"
            normalized = format(dec.normalize(), "f")
            if "." in normalized:
                normalized = normalized.rstrip("0").rstrip(".")
            return normalized
        except (InvalidOperation, ValueError):
            return raw_str

    return _clean_text(value)


def _row_has_changes(
    existing_row: List[str],
    record: Dict[str, Any],
    header_index: Dict[str, int],
) -> List[str]:
    """Return list of field names whose normalized values differ from existing_row."""
    changed_fields: List[str] = []
    for field in PATHAO_DETAILS_FIELDS:
        col_idx = header_index.get(field)
        if col_idx is None:
            continue
        old_val = existing_row[col_idx] if col_idx < len(existing_row) else ""
        new_val = record.get(field, "")
        if _normalize_for_compare(field, old_val) != _normalize_for_compare(field, new_val):
            changed_fields.append(field)
    return changed_fields


def _build_row_for_headers(
    record: Dict[str, Any],
    headers: List[str],
    existing_row: Optional[List[str]] = None,
) -> List[Any]:
    """
    Build a row list aligned to `headers`. Any extra custom columns present in the
    sheet are preserved from `existing_row` (or left empty on insert).
    """
    row: List[Any] = []
    for idx, header in enumerate(headers):
        key = header.strip()
        if key in record:
            row.append(record[key])
        elif existing_row is not None and idx < len(existing_row):
            row.append(existing_row[idx])
        else:
            row.append("")
    return row


def upsert_pathao_order_details(
    worksheet,
    order_infos: Iterable[Dict[str, Any]],
) -> Dict[str, Any]:
    """
    Upsert one or more Pathao order detail records into the `Order Details`
    worksheet.

    Each item in `order_infos` can be either a raw Pathao API response dict or an
    already-extracted dict from `extract_pathao_order_details()`.

    Behavior:
      1. If the worksheet is empty (or Row 1 is blank), writes the 16 headers to A1:P1.
      2. Checks whether `order_id` already exists in the sheet.
      3. If it exists and any of the 16 fields changed, updates that row in place.
      4. If it exists and nothing changed, skips writing (0 write calls).
      5. If it does not exist, appends a new row.
      6. Uses `value_input_option="RAW"` so `recipient_phone` and `failed_reason`
         stay literal strings, and numeric amount/fee floats stay numeric.
    """
    # Normalize and deduplicate incoming records by order_id (last wins)
    deduped_records: Dict[str, Dict[str, Any]] = {}
    for item in order_infos:
        if not isinstance(item, dict):
            continue
        record = extract_pathao_order_details(item)
        oid = record.get("order_id", "")
        if not oid:
            continue
        deduped_records[oid] = record

    if not deduped_records:
        return {
            "inserted": 0,
            "updated": 0,
            "unchanged": 0,
            "actions": {},
            "changed_fields": {},
        }

    with _SHEET_LOCK:
        all_values = worksheet.get_all_values()

        # Initialize header row if worksheet is empty or Row 1 has no headers
        if not all_values or not any(str(cell).strip() for cell in all_values[0]):
            headers = list(PATHAO_DETAILS_FIELDS)
            end_header_cell = rowcol_to_a1(1, len(headers))
            worksheet.update(
                values=[headers],
                range_name=f"A1:{end_header_cell}",
                value_input_option="RAW",
            )
            data_rows: List[List[str]] = []
        else:
            headers = [h.strip() for h in all_values[0]]
            # Ensure all required headers exist (append any missing ones to Row 1)
            missing_headers = [f for f in PATHAO_DETAILS_FIELDS if f not in headers]
            if missing_headers:
                headers.extend(missing_headers)
                end_header_cell = rowcol_to_a1(1, len(headers))
                worksheet.update(
                    values=[headers],
                    range_name=f"A1:{end_header_cell}",
                    value_input_option="RAW",
                )
            data_rows = all_values[1:]

        header_index = {h: idx for idx, h in enumerate(headers) if h}
        order_id_col_idx = header_index["order_id"]

        # Map existing order_id -> (1-based sheet row number, row values)
        existing_by_id: Dict[str, Tuple[int, List[str]]] = {}
        for offset, row in enumerate(data_rows):
            row_num = offset + 2  # Row 1 is header
            oid = _clean_text(row[order_id_col_idx]) if order_id_col_idx < len(row) else ""
            if oid and oid not in existing_by_id:
                existing_by_id[oid] = (row_num, row)

        batch_updates: List[Dict[str, Any]] = []
        rows_to_insert: List[List[Any]] = []
        actions: Dict[str, str] = {}
        changed_fields_map: Dict[str, List[str]] = {}
        unchanged_count = 0

        num_cols = len(headers)

        for oid, record in deduped_records.items():
            if oid in existing_by_id:
                row_num, existing_row = existing_by_id[oid]
                changed = _row_has_changes(existing_row, record, header_index)
                if not changed:
                    unchanged_count += 1
                    actions[oid] = "unchanged"
                else:
                    updated_row = _build_row_for_headers(record, headers, existing_row=existing_row)
                    start_cell = rowcol_to_a1(row_num, 1)
                    end_cell = rowcol_to_a1(row_num, num_cols)
                    batch_updates.append({
                        "range": f"{start_cell}:{end_cell}",
                        "values": [updated_row],
                    })
                    actions[oid] = "updated"
                    changed_fields_map[oid] = changed
            else:
                new_row = _build_row_for_headers(record, headers)
                rows_to_insert.append(new_row)
                actions[oid] = "inserted"

        if batch_updates:
            worksheet.batch_update(batch_updates, value_input_option="RAW")

        if rows_to_insert:
            worksheet.append_rows(
                rows_to_insert,
                value_input_option="RAW",
                table_range="A1",
            )

        return {
            "inserted": len(rows_to_insert),
            "updated": len(batch_updates),
            "unchanged": unchanged_count,
            "actions": actions,
            "changed_fields": changed_fields_map,
        }


def get_saved_pathao_order_ids(worksheet) -> set:
    """
    Return the set of `order_id` (consignment ID) values currently saved in the
    `Order Details` worksheet using a single column read in the common case.
    """
    col_a = worksheet.col_values(1)
    if not col_a:
        return set()

    if _clean_text(col_a[0]) == "order_id":
        return {_clean_text(val) for val in col_a[1:] if _clean_text(val)}

    # Fallback if columns were reordered and order_id is no longer Column A
    headers = [_clean_text(h) for h in worksheet.row_values(1)]
    if "order_id" not in headers:
        return set()

    order_id_col = headers.index("order_id") + 1
    col_vals = worksheet.col_values(order_id_col)
    return {_clean_text(val) for val in col_vals[1:] if _clean_text(val)}


def upsert_single_pathao_order(
    worksheet,
    order_info: Dict[str, Any],
    fallback_consignment_id: str = "",
) -> Dict[str, Any]:
    """
    Convenience wrapper for upserting a single Pathao order dict.
    Returns {action: 'inserted'|'updated'|'unchanged'|'skipped', order_id, changed_fields}.
    """
    record = extract_pathao_order_details(order_info, fallback_consignment_id=fallback_consignment_id)
    oid = record.get("order_id", "")
    if not oid:
        return {"action": "skipped", "order_id": "", "changed_fields": []}

    summary = upsert_pathao_order_details(worksheet, [record])
    return {
        "action": summary["actions"].get(oid, "skipped"),
        "order_id": oid,
        "changed_fields": summary["changed_fields"].get(oid, []),
    }
