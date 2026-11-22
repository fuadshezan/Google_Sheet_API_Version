# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Aesthetico's business owner and a small internal staff team (Admin and Moderator roles) who handle day-to-day order entry, inventory, and delivery tracking for the business.

## Product Purpose

Aesthetico is an order/inventory management dashboard that sits on top of Google Sheets. It replaces direct spreadsheet access with a role-based web interface for managing orders, inventory, and delivery statuses, so staff work through controlled views instead of the raw sheet.

## Positioning

Primary value is controlled multi-user access to what is otherwise a single shared spreadsheet: role-based column/sheet visibility (Admin vs Moderator) combined with automated order entry and courier status sync (Pathao/Steadfast), which a shared Google Sheet alone cannot offer.

## Operating Context

- Backend: FastAPI + gspread, talking to Google Sheets as the system of record.
- Frontend: vanilla JS, multi-page architecture (`static/sheets/*.html` + matching `static/js/sheets/*.js`), Bootstrap 5.3, DataTables core, Select2; shared Order Desk shell styled with Archivo and Azeret Mono.
- Sheets managed: Sales, Sales Raw, Inventory, Input Inventory, Summary Inventory, Product Purchase, Expenses, Information.
- Courier integrations: Pathao and Steadfast APIs, auto-detected per order from a "Delivery Platform" column, used to bulk-update Order Status.
- Auth: JWT-based login against a UserName sheet; role-based access control (Admin, Moderator).
- Config: per-sheet header rows, column ranges, and column visibility are configurable per role via `/api/config`.

## Capabilities and Constraints

- Insert new orders (multi-product) directly into the Sales Raw sheet, with auto-generated Order IDs, Product IDs, prices, and status formulas.
- Sales Raw column visibility: a saved per-device show/hide drawer with search, grouped columns, `Show all`, a `Key columns` preset, and a pinned Order ID; every configured column stays available, none are removed.
- Product search via Select2-powered searchable dropdowns.
- Image columns render as thumbnails with hover zoom (320x380px), supporting direct URLs, Google Drive, Cloudinary, Imgur.
- Bengali-to-English number conversion and number-cleaning utilities exist for sheet data.
- Admin-only: delivery status bulk update, sheet/column config editing.
- The committed visual system for sheet pages is **The Picking Line** (see `DESIGN.md`): putty packing-table ground, graphite rack navigation, safety-orange signal, Archivo + Azeret Mono, label keys, and flat surfaces. Sales Raw is the first surface built in it; extend the system page by page rather than reintroducing the retired kha-tha ledger or the legacy purple/indigo gradients.

## Product Principles

- Controlled access first: every surface should respect Admin/Moderator column and sheet visibility rather than exposing raw sheet data.
- Sheets stay the source of truth; the UI is a faster, safer front door to them, not a replacement data store.
- Order entry and status sync should minimize manual spreadsheet editing for staff.
- Internal tool for a small team, not a public-facing product — prioritize clarity and speed for daily repeat use over acquisition/marketing concerns.
