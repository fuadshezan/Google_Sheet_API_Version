import asyncio
import re
import threading
import unittest
from unittest.mock import MagicMock, patch

from fastapi import HTTPException

import main
from sheets_service import SheetsRateLimitError, SheetsService
from pathao_order_details import (
    ORDER_DETAILS_SHEET_NAME,
    PATHAO_DETAILS_FIELDS,
    extract_pathao_order_details,
    get_saved_pathao_order_ids,
    parse_amounts_from_description,
    upsert_pathao_order_details,
    upsert_single_pathao_order,
)


SAMPLE_PATHAO_ORDER = {
    "order_id": "DA141226VVM6BZ",
    "order_consignment_id": "DA141226VVM6BZ",
    "order_created_at": "2026-12-14 04:20:40",
    "order_description": "1 pis ball necklace 350\nDc 100\tTotal 450tk",
    "merchant_order_id": "",
    "recipient_name": "মাহমুদা",
    "recipient_address": "গ্রাম : ভুবনের চালা\nথানা: কাপাসিয়া\tজেলা : গাজীপুর",
    "recipient_phone": "01919320816",
    "order_amount": 450,
    "total_fee": 70.9,
    "short_link": "https://ptho.app/XuZBTP",
    "order_status": "Paid Return",
    "order_status_updated_at": "2026-12-15 09:10:35",
    "billing_status": "Paid",
    "invoice_id": "151226AITNZYI",
    "failed_reason": "DRTO with 90 Tk for পছন্দ হয় নাই",
}


def _a1_to_rowcol(a1: str):
    match = re.match(r"^([A-Z]+)(\d+)$", a1.upper())
    if not match:
        raise ValueError(f"Invalid A1 notation: {a1}")
    col_str, row_str = match.groups()
    col = 0
    for ch in col_str:
        col = col * 26 + (ord(ch) - ord("A") + 1)
    return int(row_str), col


class FakeWorksheet:
    """In-memory fake gspread Worksheet simulating Google Sheets RAW storage & string reads."""

    def __init__(self, initial_rows=None):
        self.rows = [list(r) for r in (initial_rows or [])]
        self.update_calls = []
        self.batch_update_calls = []
        self.append_rows_calls = []
        self.update_cell_calls = []

    def get_all_values(self):
        result = []
        for row in self.rows:
            str_row = []
            for cell in row:
                if cell is None or cell == "":
                    str_row.append("")
                elif isinstance(cell, float) and cell.is_integer():
                    str_row.append(str(int(cell)))
                else:
                    str_row.append(str(cell))
            result.append(str_row)
        return result

    def _write_range(self, range_name, values):
        start_a1 = range_name.split(":")[0]
        start_row, start_col = _a1_to_rowcol(start_a1)
        for r_off, row_vals in enumerate(values):
            r_idx = start_row - 1 + r_off
            while len(self.rows) <= r_idx:
                self.rows.append([])
            for c_off, val in enumerate(row_vals):
                c_idx = start_col - 1 + c_off
                while len(self.rows[r_idx]) <= c_idx:
                    self.rows[r_idx].append("")
                self.rows[r_idx][c_idx] = val

    def update(self, values, range_name=None, value_input_option=None):
        self.update_calls.append({
            "range_name": range_name,
            "values": values,
            "value_input_option": value_input_option,
        })
        self._write_range(range_name or "A1", values)

    def batch_update(self, data, value_input_option=None):
        self.batch_update_calls.append({
            "data": data,
            "value_input_option": value_input_option,
        })
        for item in data:
            self._write_range(item["range"], item["values"])

    def append_rows(self, values, value_input_option=None, table_range=None):
        self.append_rows_calls.append({
            "values": values,
            "value_input_option": value_input_option,
            "table_range": table_range,
        })
        for row in values:
            self.rows.append(list(row))

    def update_cell(self, row, col, value):
        self.update_cell_calls.append((row, col, value))
        while len(self.rows) < row:
            self.rows.append([])
        while len(self.rows[row - 1]) < col:
            self.rows[row - 1].append("")
        self.rows[row - 1][col - 1] = value

    def row_values(self, row_num):
        return self.get_all_values()[row_num - 1] if len(self.rows) >= row_num else []

    def col_values(self, col_num):
        return [r[col_num - 1] if len(r) >= col_num else "" for r in self.get_all_values()]

    def update_cells(self, cells):
        for cell in cells:
            self.update_cell(cell.row, cell.col, cell.value)


class TestDescriptionAmountParsing(unittest.TestCase):
    def test_user_real_examples(self):
        cases = [
            (
                "1 pis dar e nijat ring 550 Dc 110 Total 660 Advance 350 Due bill 310tk "
                "Front side : 𝓜 ❤️ 𝓜 Back side : Mugdho  Size : 6 Colour Golden",
                310,
                350.0,
                310.0,
                660.0,
            ),
            (
                "Products details  Colour: Golden  M🤎P likha thakbe Size: 7 "
                "1 pis dar e nijat ring 550 Dc 110tk Total 660tk Advance 150tk Due bill 510tk",
                510,
                150.0,
                510.0,
                660.0,
            ),
            (
                "Size: 8 Design &amp; colour: Golden Front side: Nazmul Back side :N💜J "
                "1 pis dar e nijat ring 550 Dc 110 Total 660 Advance 150 Due bill 510tk.",
                510,
                150.0,
                510.0,
                660.0,
            ),
        ]
        for desc, pathao_amt, exp_adv, exp_collect, exp_total in cases:
            with self.subTest(desc=desc[:40]):
                rec = extract_pathao_order_details({
                    "order_id": "DA_EX",
                    "order_description": desc,
                    "order_amount": pathao_amt,
                })
                self.assertEqual(rec["advance"], exp_adv)
                self.assertEqual(rec["collectable_amount"], exp_collect)
                self.assertEqual(rec["order_amount"], exp_total)
                self.assertIsInstance(rec["advance"], float)
                self.assertIsInstance(rec["collectable_amount"], float)
                self.assertIsInstance(rec["order_amount"], float)

    def test_missing_total_and_missing_advance_rules(self):
        # Missing Total, WITH Advance -> order_amount == collectable_amount (NOT collectable + advance)
        rec1 = extract_pathao_order_details({
            "order_id": "DA_NO_TOTAL",
            "order_description": "1 pis ring 550 Advance 150 Due 400",
            "order_amount": 400,
        })
        self.assertEqual(rec1["advance"], 150.0)
        self.assertEqual(rec1["collectable_amount"], 400.0)
        self.assertEqual(rec1["order_amount"], 400.0)

        # Missing Advance, WITH Total -> advance == 0.0
        rec2 = extract_pathao_order_details({
            "order_id": "DA_NO_ADV",
            "order_description": "1 pis ball necklace 350 Dc 100 Total 450tk",
            "order_amount": 450,
        })
        self.assertEqual(rec2["advance"], 0.0)
        self.assertEqual(rec2["collectable_amount"], 450.0)
        self.assertEqual(rec2["order_amount"], 450.0)

        # Missing both Total and Advance -> advance == 0.0, order_amount == collectable_amount
        rec3 = extract_pathao_order_details({
            "order_id": "DA_NEITHER",
            "order_description": "1 pis ring golden size 7",
            "order_amount": 520.5,
        })
        self.assertEqual(rec3["advance"], 0.0)
        self.assertEqual(rec3["collectable_amount"], 520.5)
        self.assertEqual(rec3["order_amount"], 520.5)

        # Fully prepaid (Pathao order_amount == 0)
        rec4 = extract_pathao_order_details({
            "order_id": "DA_PREPAID",
            "order_description": "Total 660 Advance 660 Due 0",
            "order_amount": 0,
        })
        self.assertEqual(rec4["advance"], 660.0)
        self.assertEqual(rec4["collectable_amount"], 0.0)
        self.assertEqual(rec4["order_amount"], 660.0)

    def test_spelling_variants_and_bengali(self):
        cases = [
            ("Totel: Tk 1,250.50/- Adv. paid - 250.50tk", 1250.5, 250.5),
            ("Totall660tk Advanse150tk", 660.0, 150.0),
            ("১ পিস রিং ৫৫০ ডিসি ১১০ মোট ৬৬০ টাকা অগ্রিম ১৫০ টাকা বাকি ৫১০ টাকা", 660.0, 150.0),
            ("টোটাল বিলঃ ৬৬০.৫০৳ এডভান্স দেওয়া হয়েছে ১৫০.২৫ টাকা", 660.5, 150.25),
            ("সর্বমোট মূল্য = ১২০০ অ্যাডভান্স: ৩০০", 1200.0, 300.0),
            ("Subtotal 550 Dc 110 Grand Total 660 Advance bkash 01712345678", 660.0, None),
            ("Total 2 pcs ball necklace 350 Dc 100 Total 450tk", 450.0, None),
            ("মোট ২ টা প্রোডাক্ট, মোট ৬৬০ টাকা", 660.0, None),
            ("Sub Total 500 Dc 110 Total amount = ৳610 Advnc 100", 610.0, 100.0),
        ]
        for desc, exp_total, exp_adv in cases:
            with self.subTest(desc=desc):
                total_val, adv_val = parse_amounts_from_description(desc)
                self.assertEqual(total_val, exp_total)
                self.assertEqual(adv_val, exp_adv)

    def test_arithmetic_and_discount_variations(self):
        cases = [
            # Real live Pathao descriptions reported by user
            (
                "Product  Anklet-golden-2pair-1330tk Delivery charge 110tk Total-1330+110=1440tk",
                1440.0,
                None,
            ),
            (
                "Product  Tulip nacklace 1pis red colour-370tk Delivery charge 70tk Total-370+70=440tk",
                440.0,
                None,
            ),
            (
                "3 pis red tulip necklace 1110tk  Dc 70tk  Total 1180tk  Discount kore 1130tk",
                1130.0,
                None,
            ),
            # Arithmetic variations
            ("Total: 1110tk + 70tk - 50tk = 1130tk", 1130.0, None),
            ("Total 1330+110tk", 1440.0, None),
            ("মোট ১৩৩০+১১০=১৪৪০ টাকা", 1440.0, None),
            ("Total 660 - Advance 150", 660.0, 150.0),
            # Variation 1: Total then amount, then discount then final amount
            ("Total 1180tk Discount kore 1130tk Advance 200tk Due 930tk", 1130.0, 200.0),
            ("Total 1180tk Discount diye 1130tk", 1130.0, None),
            ("Total 1180tk After discount 1130tk", 1130.0, None),
            ("Total 1180tk Discount-1180-50=1130tk", 1130.0, None),
            ("মোট ১১৮০ টাকা ডিসকাউন্ট করে ১১৩০ টাকা", 1130.0, None),
            ("মোট ১১৮০ টাকা ছাড় দিয়ে ১১৩০ টাকা", 1130.0, None),
            # Variation 2: No Total keyword, amount followed by (discounted) or discount
            ("3 pis red tulip necklace 1110tk Dc 70tk 1130tk (discounted)", 1130.0, None),
            ("3 pis red tulip necklace 1130 (disocunted)", 1130.0, None),
            ("1 pis ring 550 Dc 110 600tk (discount)", 600.0, None),
            ("1 pis ring 550 Dc 110 600tk discount", 600.0, None),
            ("1 pis ring 550 Dc 110 600tk (discounted) Advance 150tk Due 450tk", 600.0, 150.0),
            ("১ পিস রিং ৬০০ টাকা (ডিসকাউন্টেড)", 600.0, None),
            # Guards: percentages, discount-before-total, Dc vs discount
            ("1 pis ring 550tk 10% discount Total 495tk", 495.0, None),
            ("1 pis ring 550tk discount 50tk Total 500tk", 500.0, None),
            ("1 pis ring 550tk Dc 70tk Total 620tk", 620.0, None),
        ]
        for desc, exp_total, exp_adv in cases:
            with self.subTest(desc=desc):
                total_val, adv_val = parse_amounts_from_description(desc)
                self.assertEqual(total_val, exp_total)
                self.assertEqual(adv_val, exp_adv)

    def test_extract_is_idempotent(self):
        raw = dict(
            SAMPLE_PATHAO_ORDER,
            order_description="1 pis ring 550 Dc 110 Total 660 Advance 350 Due bill 310tk",
            order_amount=310,
        )
        first = extract_pathao_order_details(raw)
        second = extract_pathao_order_details(first)
        self.assertEqual(first, second)
        self.assertEqual(second["advance"], 350.0)
        self.assertEqual(second["collectable_amount"], 310.0)
        self.assertEqual(second["order_amount"], 660.0)


class TestPathaoOrderDetails(unittest.TestCase):
    def test_column_sequence(self):
        self.assertEqual(
            PATHAO_DETAILS_FIELDS[6:9],
            ["advance", "collectable_amount", "order_amount"],
        )
        self.assertEqual(len(PATHAO_DETAILS_FIELDS), 16)

    def test_extract_types_phone_and_floats(self):
        record = extract_pathao_order_details(SAMPLE_PATHAO_ORDER)

        # Phone must remain a string with leading zero preserved
        self.assertIsInstance(record["recipient_phone"], str)
        self.assertEqual(record["recipient_phone"], "01919320816")

        # Numeric fields must always be float (never int)
        self.assertIsInstance(record["advance"], float)
        self.assertEqual(record["advance"], 0.0)
        self.assertIsInstance(record["collectable_amount"], float)
        self.assertEqual(record["collectable_amount"], 450.0)
        self.assertIsInstance(record["order_amount"], float)
        self.assertEqual(record["order_amount"], 450.0)
        self.assertIsInstance(record["total_fee"], float)
        self.assertEqual(record["total_fee"], 70.9)

        # failed_reason must remain a string as-is (never converted to float/numeric)
        self.assertIsInstance(record["failed_reason"], str)
        self.assertEqual(record["failed_reason"], "DRTO with 90 Tk for পছন্দ হয় নাই")

        # Newlines & tabs normalized to single spaces
        self.assertEqual(
            record["order_description"],
            "1 pis ball necklace 350 Dc 100 Total 450tk",
        )
        self.assertEqual(
            record["recipient_address"],
            "গ্রাম : ভুবনের চালা থানা: কাপাসিয়া জেলা : গাজীপুর",
        )

    def test_extract_none_and_fractional_strings_and_fallback_id(self):
        raw = {
            "order_consignment_id": "DA999",
            "order_amount": "1250.50",
            "total_fee": "85",
            "recipient_phone": "01700000001",
            "billing_status": None,
            "invoice_id": None,
            "failed_reason": "250.50",
            "order_status": "Partial_Delivery",
        }
        record = extract_pathao_order_details(raw)
        self.assertEqual(record["order_id"], "DA999")
        self.assertIsInstance(record["advance"], float)
        self.assertEqual(record["advance"], 0.0)
        self.assertIsInstance(record["collectable_amount"], float)
        self.assertEqual(record["collectable_amount"], 1250.5)
        self.assertIsInstance(record["order_amount"], float)
        self.assertEqual(record["order_amount"], 1250.5)
        self.assertIsInstance(record["total_fee"], float)
        self.assertEqual(record["total_fee"], 85.0)
        self.assertIsInstance(record["recipient_phone"], str)
        self.assertEqual(record["recipient_phone"], "01700000001")
        self.assertEqual(record["billing_status"], "")
        self.assertEqual(record["invoice_id"], "")
        # Even a purely numeric-looking failed_reason stays strictly a string
        self.assertIsInstance(record["failed_reason"], str)
        self.assertEqual(record["failed_reason"], "250.50")

        # None failed_reason becomes empty string
        record_none = extract_pathao_order_details({"order_id": "DA1000", "failed_reason": None})
        self.assertEqual(record_none["failed_reason"], "")

    def test_empty_sheet_init_insert_noop_and_update(self):
        ws = FakeWorksheet()
        order = dict(
            SAMPLE_PATHAO_ORDER,
            order_description="1 pis ring 550 Dc 110 Total 660 Advance 350 Due bill 310tk",
            order_amount=310,
        )

        # 1. Insert on empty sheet -> writes 16 headers (A1:P1) + appends 1 row using RAW
        res1 = upsert_single_pathao_order(ws, order)
        self.assertEqual(res1["action"], "inserted")
        self.assertEqual(len(ws.update_calls), 1)
        self.assertEqual(ws.update_calls[0]["range_name"], "A1:P1")
        self.assertEqual(ws.update_calls[0]["value_input_option"], "RAW")
        self.assertEqual(ws.rows[0], PATHAO_DETAILS_FIELDS)
        self.assertEqual(len(ws.append_rows_calls), 1)
        self.assertEqual(ws.append_rows_calls[0]["value_input_option"], "RAW")
        self.assertEqual(len(ws.rows), 2)

        # Verify raw types & values written to the sheet
        written_row = ws.rows[1]
        phone_idx = PATHAO_DETAILS_FIELDS.index("recipient_phone")
        adv_idx = PATHAO_DETAILS_FIELDS.index("advance")
        col_idx = PATHAO_DETAILS_FIELDS.index("collectable_amount")
        amt_idx = PATHAO_DETAILS_FIELDS.index("order_amount")
        fee_idx = PATHAO_DETAILS_FIELDS.index("total_fee")
        self.assertIsInstance(written_row[phone_idx], str)
        self.assertEqual(written_row[phone_idx], "01919320816")
        self.assertEqual(written_row[adv_idx], 350.0)
        self.assertEqual(written_row[col_idx], 310.0)
        self.assertEqual(written_row[amt_idx], 660.0)
        self.assertIsInstance(written_row[adv_idx], float)
        self.assertIsInstance(written_row[col_idx], float)
        self.assertIsInstance(written_row[amt_idx], float)
        self.assertIsInstance(written_row[fee_idx], float)

        # 2. Re-upsert identical payload -> 0 new writes
        res2 = upsert_single_pathao_order(ws, order)
        self.assertEqual(res2["action"], "unchanged")
        self.assertEqual(len(ws.batch_update_calls), 0)
        self.assertEqual(len(ws.append_rows_calls), 1)
        self.assertEqual(len(ws.rows), 2)

        # 3. Modify order_status, order_status_updated_at, total_fee -> updates Row 2 in place
        updated_payload = dict(order)
        updated_payload["order_status"] = "Delivered"
        updated_payload["order_status_updated_at"] = "2026-12-16 11:22:33"
        updated_payload["total_fee"] = 80.25
        res3 = upsert_single_pathao_order(ws, updated_payload)
        self.assertEqual(res3["action"], "updated")
        self.assertEqual(
            set(res3["changed_fields"]),
            {"order_status", "order_status_updated_at", "total_fee"},
        )
        self.assertEqual(len(ws.batch_update_calls), 1)
        self.assertEqual(ws.batch_update_calls[0]["value_input_option"], "RAW")
        self.assertEqual(ws.batch_update_calls[0]["data"][0]["range"], "A2:P2")
        self.assertEqual(len(ws.rows), 2)  # No duplicate row added
        self.assertEqual(ws.rows[1][fee_idx], 80.25)

    def test_bulk_batch_mixed_and_deduplication(self):
        ws = FakeWorksheet()
        order_a = dict(SAMPLE_PATHAO_ORDER, order_id="DA_A", order_status="Pending")
        order_b = dict(SAMPLE_PATHAO_ORDER, order_id="DA_B", order_status="Delivered")
        upsert_pathao_order_details(ws, [order_a, order_b])

        ws.batch_update_calls.clear()
        ws.append_rows_calls.clear()

        batch = [
            dict(order_a, order_status="In Transit"),
            dict(order_a, order_status="Delivered"),
            dict(order_b),
            dict(
                SAMPLE_PATHAO_ORDER,
                order_id="DA_C",
                order_description="1 pis ring Total 999.75 Advance 200.25",
                order_amount=799.5,
                recipient_phone="01811223344",
            ),
        ]
        summary = upsert_pathao_order_details(ws, batch)
        self.assertEqual(summary["inserted"], 1)
        self.assertEqual(summary["updated"], 1)
        self.assertEqual(summary["unchanged"], 1)
        self.assertEqual(len(ws.batch_update_calls), 1)
        self.assertEqual(len(ws.append_rows_calls), 1)
        self.assertEqual(len(ws.rows), 4)

        self.assertEqual(ws.rows[1][PATHAO_DETAILS_FIELDS.index("order_status")], "Delivered")
        self.assertEqual(ws.rows[3][PATHAO_DETAILS_FIELDS.index("advance")], 200.25)
        self.assertEqual(ws.rows[3][PATHAO_DETAILS_FIELDS.index("collectable_amount")], 799.5)
        self.assertEqual(ws.rows[3][PATHAO_DETAILS_FIELDS.index("order_amount")], 999.75)
        self.assertEqual(ws.rows[3][PATHAO_DETAILS_FIELDS.index("recipient_phone")], "01811223344")

    def test_preserves_extra_columns_and_handles_reordered_headers(self):
        reordered = list(reversed(PATHAO_DETAILS_FIELDS)) + ["Custom Note"]
        ws = FakeWorksheet([reordered])
        upsert_single_pathao_order(ws, SAMPLE_PATHAO_ORDER)
        ws.rows[1][-1] = "VIP customer"

        updated = dict(SAMPLE_PATHAO_ORDER, billing_status="Unpaid")
        res = upsert_single_pathao_order(ws, updated)
        self.assertEqual(res["action"], "updated")
        self.assertEqual(ws.rows[1][-1], "VIP customer")
        self.assertEqual(ws.rows[1][reordered.index("billing_status")], "Unpaid")

    def test_get_saved_pathao_order_ids(self):
        self.assertEqual(get_saved_pathao_order_ids(FakeWorksheet()), set())

        ws_std = FakeWorksheet([
            PATHAO_DETAILS_FIELDS,
            ["DA111"] + [""] * (len(PATHAO_DETAILS_FIELDS) - 1),
            [" DA222 "] + [""] * (len(PATHAO_DETAILS_FIELDS) - 1),
        ])
        self.assertEqual(get_saved_pathao_order_ids(ws_std), {"DA111", "DA222"})

        ws_reordered = FakeWorksheet([
            ["recipient_name", "order_id"],
            ["Alice", "DA333"],
            ["Bob", ""],
        ])
        self.assertEqual(get_saved_pathao_order_ids(ws_reordered), {"DA333"})


class TestFastAPIEndpoints(unittest.TestCase):
    def setUp(self):
        self.admin_user = {
            "username": "admin",
            "email": "admin@example.com",
            "role": "admin",
        }

    def _make_fake_sheets_service(self, sales_rows, pathao_ws=None, pathao_error=None):
        sales_headers = [
            "Order ID",
            "Delivery Platform",
            "Order Status",
            "Consignment ID",
        ]
        sales_ws = FakeWorksheet([sales_headers] + sales_rows)
        pathao_details_ws = pathao_ws if pathao_ws is not None else FakeWorksheet()

        svc = MagicMock()
        svc.get_sheet_data.side_effect = lambda name: {
            "headers": sales_headers,
            "rows": sales_ws.get_all_values()[1:],
            "config": {"header_row": 1},
            "image_columns": [],
        }

        def get_ws(name):
            if name == "Sales":
                return sales_ws
            if name == ORDER_DETAILS_SHEET_NAME:
                if pathao_error:
                    raise pathao_error
                return pathao_details_ws
            raise KeyError(name)

        svc.get_worksheet.side_effect = get_ws
        return svc, sales_ws, pathao_details_ws

    def test_single_status_pathao_inserts_and_preserves_raw_status(self):
        svc, sales_ws, pathao_ws = self._make_fake_sheets_service([
            ["ORD#1", "Pathao Inside", "Processing", "DA141226VVM6BZ"],
        ])
        pathao_payload = dict(
            SAMPLE_PATHAO_ORDER,
            order_description="1 pis ring 550 Dc 110 Total 660 Advance 350 Due bill 310tk",
            order_amount=310,
            order_status="Return",
        )

        mock_pathao = MagicMock()
        mock_pathao.get_order_info.return_value = pathao_payload

        with patch.object(main, "sheets", svc), patch(
            "pathao_courier.PathaoCourier", return_value=mock_pathao
        ):
            body1 = asyncio.run(main.update_single_status("ORD#1", user=self.admin_user))
            self.assertEqual(body1["status"], "Return Inside")
            self.assertEqual(body1["pathao_details_sync"], "inserted")
            self.assertEqual(pathao_ws.rows[1][PATHAO_DETAILS_FIELDS.index("order_status")], "Return")
            self.assertEqual(pathao_ws.rows[1][PATHAO_DETAILS_FIELDS.index("advance")], 350.0)
            self.assertEqual(pathao_ws.rows[1][PATHAO_DETAILS_FIELDS.index("collectable_amount")], 310.0)
            self.assertEqual(pathao_ws.rows[1][PATHAO_DETAILS_FIELDS.index("order_amount")], 660.0)

            body2 = asyncio.run(main.update_single_status("ORD#1", user=self.admin_user))
            self.assertEqual(body2["pathao_details_sync"], "unchanged")

            mock_pathao.get_order_info.return_value = dict(
                pathao_payload,
                order_status="Paid Return",
                billing_status="Paid",
            )
            body3 = asyncio.run(main.update_single_status("ORD#1", user=self.admin_user))
            self.assertEqual(body3["pathao_details_sync"], "updated")
            self.assertEqual(pathao_ws.rows[1][PATHAO_DETAILS_FIELDS.index("order_status")], "Paid Return")

    def test_single_status_pathao_sync_error_does_not_fail_sales_update(self):
        svc, sales_ws, _ = self._make_fake_sheets_service(
            [["ORD#1", "Pathao Inside", "Processing", "DA141226VVM6BZ"]],
            pathao_error=KeyError("Worksheet 'Order Details' not found."),
        )
        mock_pathao = MagicMock()
        mock_pathao.get_order_info.return_value = SAMPLE_PATHAO_ORDER

        with patch.object(main, "sheets", svc), patch(
            "pathao_courier.PathaoCourier", return_value=mock_pathao
        ):
            body = asyncio.run(main.update_single_status("ORD#1", user=self.admin_user))
            self.assertTrue(body["success"])
            self.assertEqual(body["status"], "Paid Return")
            self.assertEqual(body["pathao_details_sync"], "error")
            self.assertIn("Order Details", body["pathao_details_error"])
            self.assertEqual(sales_ws.rows[1][2], "Paid Return")

    def test_single_status_steadfast_does_not_touch_pathao_details(self):
        svc, sales_ws, pathao_ws = self._make_fake_sheets_service([
            ["ORD#2", "Steadfast Inside", "Processing", "SF12345"],
        ])
        mock_sf = MagicMock()
        mock_sf.get_order_by_consignment.return_value = {"delivery_status": "delivered"}

        with patch.object(main, "sheets", svc), patch(
            "steadfast_courier.SteadfastCourier", return_value=mock_sf
        ):
            body = asyncio.run(main.update_single_status("ORD#2", user=self.admin_user))
            self.assertEqual(body["status"], "Delivered")
            self.assertNotIn("pathao_details_sync", body)
            self.assertEqual(len(pathao_ws.rows), 0)

    def test_bulk_status_update_syncs_only_pathao_orders_and_preserves_amounts(self):
        svc, sales_ws, pathao_ws = self._make_fake_sheets_service([
            ["ORD#1", "Pathao Inside", "Processing", "DA141226VVM6BZ"],
            ["ORD#2", "Steadfast Inside", "Processing", "SF12345"],
        ])
        mock_pathao = MagicMock()
        mock_pathao.get_order_info.return_value = dict(
            SAMPLE_PATHAO_ORDER,
            order_description="1 pis ring 550 Dc 110 Total 660 Advance 150 Due bill 510tk",
            order_amount=510,
        )
        mock_sf = MagicMock()
        mock_sf.get_order_by_consignment.return_value = {"delivery_status": "delivered"}

        with patch.object(main, "sheets", svc), patch(
            "update_order_status.PathaoCourier", return_value=mock_pathao
        ), patch(
            "update_order_status.SteadfastCourier", return_value=mock_sf
        ):
            body = asyncio.run(main.update_statuses(user=self.admin_user))
            self.assertEqual(body["updated"], 2)
            self.assertEqual(
                body["pathao_details"],
                {"inserted": 1, "updated": 0, "unchanged": 0},
            )
            self.assertEqual(len(pathao_ws.rows), 2)
            # Confirm bulk double-extraction preserved all three amounts accurately
            self.assertEqual(pathao_ws.rows[1][PATHAO_DETAILS_FIELDS.index("advance")], 150.0)
            self.assertEqual(pathao_ws.rows[1][PATHAO_DETAILS_FIELDS.index("collectable_amount")], 510.0)
            self.assertEqual(pathao_ws.rows[1][PATHAO_DETAILS_FIELDS.index("order_amount")], 660.0)

    def test_get_sales_sheet_returns_saved_consignment_ids_without_extra_column(self):
        sales_headers = ["Order ID", "Delivery Platform", "Order Status", "Consignment ID"]
        sales_rows = [
            ["ORD#1", "Pathao Inside", "Delivered", "DA_SAVED"],
            ["ORD#2", "Pathao Outside", "Processing", "DA_MISSING"],
            ["ORD#3", "Steadfast Inside", "Delivered", "SF_SAVED"],
        ]
        order_details_ws = FakeWorksheet([
            PATHAO_DETAILS_FIELDS,
            ["DA_SAVED"] + [""] * (len(PATHAO_DETAILS_FIELDS) - 1),
            ["SF_SAVED"] + [""] * (len(PATHAO_DETAILS_FIELDS) - 1),
        ])

        svc = MagicMock()
        svc.can_access_sheet.return_value = True

        def fake_get_sheet_data(name):
            if name == "Sales":
                return {
                    "headers": list(sales_headers),
                    "rows": [list(r) for r in sales_rows],
                    "config": {"header_row": 1},
                    "image_columns": [],
                }
            if name == "Sales Raw":
                return {"headers": ["Order ID", "Customer Contact"], "rows": [], "config": {}, "image_columns": []}
            raise KeyError(name)

        svc.get_sheet_data.side_effect = fake_get_sheet_data
        svc.get_worksheet.side_effect = lambda name: order_details_ws if name == ORDER_DETAILS_SHEET_NAME else None

        svc.filter_columns_for_role.side_effect = lambda s, role, h, rows: (
            (list(h), [list(r) for r in rows])
            if role == "admin"
            else (["Order ID", "Order Status", "Consignment ID"], [[r[0], r[2], r[3]] for r in rows])
        )

        with patch.object(main, "sheets", svc):
            res_admin = asyncio.run(main.get_sheet("Sales", user=self.admin_user))
            self.assertNotIn("Pathao Details", res_admin["headers"])
            self.assertEqual(res_admin["saved_consignment_ids"], ["DA_SAVED", "SF_SAVED"])

            mod_user = {"username": "mod", "email": "mod@example.com", "role": "moderator"}
            res_mod = asyncio.run(main.get_sheet("Sales", user=mod_user))
            self.assertNotIn("Pathao Details", res_mod["headers"])
            self.assertEqual(res_mod["saved_consignment_ids"], ["DA_SAVED", "SF_SAVED"])

    def test_rate_limit_error_returns_http_429(self):
        svc = MagicMock()
        svc.can_access_sheet.return_value = True
        svc.get_sheet_data.side_effect = SheetsRateLimitError(
            "Google Sheets API rate limit reached (60 requests/min)."
        )

        with patch.object(main, "sheets", svc):
            with self.assertRaises(HTTPException) as ctx1:
                asyncio.run(main.update_single_status("ORD#1", user=self.admin_user))
            self.assertEqual(ctx1.exception.status_code, 429)
            self.assertIn("rate limit", ctx1.exception.detail.lower())

            with self.assertRaises(HTTPException) as ctx2:
                asyncio.run(main.get_sheet("Sales", user=self.admin_user))
            self.assertEqual(ctx2.exception.status_code, 429)

    def test_sheets_service_caches_worksheet_handles(self):
        svc = SheetsService.__new__(SheetsService)
        svc.config = {}
        svc._cache_lock = threading.Lock()
        svc._worksheet_cache = {}
        svc._worksheet_names = []
        svc._worksheet_cache_ts = 0.0

        ws_sales = MagicMock(title="Sales")
        ws_sales.get_all_values.return_value = [["Order ID"], ["ORD#1"]]
        ws_order_details = MagicMock(title=ORDER_DETAILS_SHEET_NAME)
        svc.spreadsheet = MagicMock()
        svc.spreadsheet.worksheets.return_value = [ws_sales, ws_order_details]

        # Multiple lookups across names, worksheet handles, and data reads
        self.assertEqual(svc.get_sheet_names(), ["Sales", ORDER_DETAILS_SHEET_NAME])
        self.assertIs(svc.get_worksheet("Sales"), ws_sales)
        self.assertIs(svc.get_worksheet(ORDER_DETAILS_SHEET_NAME), ws_order_details)
        data = svc.get_sheet_data("Sales")
        self.assertEqual(data["rows"], [["ORD#1"]])

        # Only 1 metadata API call total across all 4 calls!
        self.assertEqual(svc.spreadsheet.worksheets.call_count, 1)
        svc.spreadsheet.worksheet.assert_not_called()


if __name__ == "__main__":
    unittest.main()
