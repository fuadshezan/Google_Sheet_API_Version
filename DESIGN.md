---
name: Aesthetico Order Desk — Sales Raw (The Picking Line)
description: A modern stockroom-label operations workspace for the Sales Raw sheet, replacing the previous cream kha-tha ledger world.
colors:
  ground: "#edefea"
  surface: "#fcfcf9"
  surface-raised: "#f4f6f0"
  surface-sunken: "#e8ebe4"
  ink: "#171b19"
  ink-secondary: "#55615a"
  ink-tertiary: "#66716b"
  ink-quaternary: "#97a09a"
  rule: "#d7dbd3"
  rule-strong: "#b9c0b7"
  rack: "#1a211e"
  rack-raised: "#232b27"
  rack-line: "#34413a"
  rack-text: "#f0f2ea"
  rack-muted: "#a3afa7"
  rack-danger: "#f0a894"
  signal: "#c2411b"
  signal-strong: "#a8350f"
  signal-bright: "#d9481f"
  signal-soft: "#fbe9e2"
  signal-wash-soft: "rgba(217, 72, 31, 0.12)"
  signal-wash: "rgba(217, 72, 31, 0.15)"
  signal-wash-strong: "rgba(217, 72, 31, 0.35)"
  ok: "#1d6b45"
  ok-bg: "#e3f0e8"
  ok-strong: "#2f5c45"
  ok-muted: "#4d7761"
  ok-border: "#cfe3d7"
  ok-wash: "rgba(29, 107, 69, 0.12)"
  ok-wash-strong: "rgba(29, 107, 69, 0.18)"
  info: "#1f5aa6"
  info-bg: "#e6eef9"
  warn: "#8a5a12"
  warn-bg: "#f7eeda"
  warn-bg-strong: "#f2e4c6"
  danger: "#a62828"
  danger-bg: "#f7e5e3"
  danger-strong: "#8a1f1f"
  danger-wash: "rgba(166, 40, 40, 0.12)"
  danger-wash-strong: "rgba(166, 40, 40, 0.18)"
  danger-field-bg: "#fffafa"
  violet: "#5b4a8a"
  violet-bg: "#ece9f6"
  processing: "#385761"
  processing-bg: "#e9eef0"
  on-color: "#ffffff"
  selection: "#f6d7cb"
  skeleton-shine: "#f5f7f2"
  surface-transparent: "rgba(252, 252, 249, 0)"
  overlay: "rgba(23, 27, 25, 0.45)"
  overlay-strong: "rgba(23, 27, 25, 0.55)"
  loading-wash: "rgba(237, 239, 234, 0.72)"
  shadow-1: "rgba(23, 27, 25, 0.06)"
  shadow-2: "rgba(23, 27, 25, 0.10)"
  shadow-3: "rgba(23, 27, 25, 0.14)"
  shadow-4: "rgba(23, 27, 25, 0.16)"
  shadow-5: "rgba(23, 27, 25, 0.22)"
  shadow-6: "rgba(23, 27, 25, 0.26)"
  shadow-7: "rgba(23, 27, 25, 0.30)"
  shadow-8: "rgba(23, 27, 25, 0.45)"
  shadow-9: "rgba(23, 27, 25, 0.55)"
typography:
  micro:
    fontFamily: "Archivo, system-ui, sans-serif"
    fontSize: "11px"
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: "0.06em"
  small:
    fontFamily: "Archivo, system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 500
    lineHeight: 1.4
  body:
    fontFamily: "Archivo, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.45
  section:
    fontFamily: "Archivo, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 700
    lineHeight: 1.3
  icon:
    fontFamily: "Bootstrap Icons"
    fontSize: "16px"
    fontWeight: 400
    lineHeight: 1
  title:
    fontFamily: "Archivo, system-ui, sans-serif"
    fontSize: "18px"
    fontWeight: 700
    lineHeight: 1.2
  page:
    fontFamily: "Archivo, system-ui, sans-serif"
    fontSize: "22px"
    fontWeight: 700
    lineHeight: 1.1
  mono-small:
    fontFamily: "Azeret Mono, ui-monospace, monospace"
    fontSize: "11px"
    fontWeight: 400
    lineHeight: 1.4
    fontFeatureSettings: "tabular-nums"
  mono-figure:
    fontFamily: "Azeret Mono, ui-monospace, monospace"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.4
    fontFeatureSettings: "tabular-nums"
rounded:
  label: "4px"
  small: "6px"
  control: "8px"
  card: "12px"
  float: "14px"
  pill: "999px"
spacing:
  xxs: "4px"
  xs: "6px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "20px"
  xxl: "24px"
  xxxl: "28px"
components:
  button-primary:
    backgroundColor: "{colors.signal}"
    textColor: "{colors.on-color}"
    rounded: "{rounded.control}"
    padding: "0 12px"
    height: "34px"
  button-quiet:
    backgroundColor: "transparent"
    textColor: "{colors.ink-secondary}"
    rounded: "{rounded.control}"
    border: "1px solid {colors.rule-strong}"
    height: "34px"
  input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    border: "1px solid {colors.rule-strong}"
    height: "36px"
  table-header:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.ink-secondary}"
    font: "{typography.micro}"
    borderBottom: "1px solid {colors.rule-strong}"
  column-key:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink-tertiary}"
    rounded: "{rounded.label}"
    border: "1px solid {colors.rule}"
  status-chip:
    backgroundColor: "{colors.ok-bg}"
    textColor: "{colors.ok}"
    rounded: "{rounded.label}"
    padding: "2px 7px"
  table-card:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.card}"
    border: "1px solid {colors.rule}"
---

# Design System: Aesthetico Order Desk — The Picking Line

## Overview

**Creative North Star: "The Picking Line."**

Sales Raw is a live operations station, not a spreadsheet with nicer buttons: a packer's pick list on a putty packing table, each column a labelled bin, each row a pick line that keeps its order number pinned in view. The system is built from the physical vocabulary of a modern stockroom — white label stock, graphite racking, safety-orange action marks, and squared label keys — translated into a dense internal tool for a small team that enters orders all day.

This direction replaces the previous cream **kha-tha ledger** identity rather than polishing it. The ledger's paper ground, cloth-green spine, brass rules, serif-adjacent scale, and 3px side rules are gone. What survives is the product truth: one committed accent for action and structure, mono figures for every number, and a clear distinction between chrome and content. The new world is deliberately cooler, flatter, and more engineered: the interface disappears into the task while the label system gives every table column a findable address.

**Key Characteristics:**
- Putty packing-table ground (`#edefea`) and label-stock surfaces (`#fcfcf9`), never cream, never purple-gray
- A graphite "rack" sidebar (`#1a211e`) with 2-letter bin codes for every sheet; brass and cloth-green are retired
- One committed safety-orange signal (`#c2411b`) for primary actions, focus, selection, and required marks — never decoration
- Status is a labelled chip with a dot: green delivered, blue transit, amber pending, violet partial, red return/cancel
- Archivo for interface text; Azeret Mono for every number, code, column key, and order ID, with tabular figures
- 4/6/8/12/14px corners on labels, small controls, controls, cards, and floating sheets; pills only for switches and dots
- Flat at rest: resting surfaces use a hairline border, floating surfaces use a shadow, never both
- The pinned Order ID column is the row's identity; it never scrolls out of view horizontally

## Colors

The palette is Restrained by design: a putty/label neutral field carries the page, a graphite rack carries navigation, and one orange carries every action. Status hues are a separate semantic vocabulary and always appear with a text label and a dot.

### Ground and surfaces
- **Packing Ground** (`#edefea`): page background.
- **Label Stock** (`#fcfcf9`): cards, table, modal, and form-control surfaces.
- **Raised Label** (`#f4f6f0`): table headers, toolbars, and the products panel.
- **Sunken Label** (`#e8ebe4`): count chips, disabled tracks, skeleton base.

### Ink and rules
- **Rack Ink** (`#171b19`): primary text, a warm near-black with a green undertone.
- **Ink 2** (`#55615a`): secondary text and labels; 6.3:1 on label stock.
- **Ink 3** (`#66716b`): tertiary metadata and placeholders; 4.94:1 on label stock.
- **Ink 4** (`#97a09a`): decorative-only faint marks.
- **Rule** (`#d7dbd3`) and **Rule Strong** (`#b9c0b7`): hairline row dividers and structural borders.

### Rack chrome
- **Rack** (`#1a211e`): sidebar and mobile topbar.
- **Rack Raised** (`#232b27`): hover/active nav background.
- **Rack Line** (`#34413a`): 1px chrome rules.
- **Rack Text** (`#f0f2ea`): 14.5:1 on rack.
- **Rack Muted** (`#a3afa7`): inactive nav, meta; 7.2:1 on rack.
- **Rack Danger** (`#f0a894`): logout hover text only.

### Signal and state
- **Signal** (`#c2411b`): primary buttons, active sheet code, required marks; 5.17:1 with white.
- **Signal Strong** (`#a8350f`): hover/active.
- **Signal Bright** (`#d9481f`): focus rings and 1px focus outlines (non-text use).
- **Signal Soft** (`#fbe9e2`): active code fill, hidden-count chip.
- **Delivered** (`#1d6b45` on `#e3f0e8`), **Transit** (`#1f5aa6` on `#e6eef9`), **Pending** (`#8a5a12` on `#f7eeda`), **Partial** (`#5b4a8a` on `#ece9f6`), **Return/Cancelled** (`#a62828` on `#f7e5e3`), **Processing** (`#385761` on `#e9eef0`).
- **On Color** (`#ffffff`): text/icons on signal and status fills.
- **Selection** (`#f6d7cb`): text selection only.

### Named Rules
**The One Orange Rule.** Safety orange is reserved for the primary action, the current sheet, focus, required marks, and the single accent in a state. It is never used to decorate a card, tint a whole section, or act as a second status hue.

**The Labelled Status Rule.** A status is never color alone: every status chip carries text and a dot, and a return is never visually mistaken for a delivered order.

**The Rack-Only Rule.** Graphite and the light rack-muted tones stay in the sidebar/topbar. They are never used as a dark content surface inside the table or modal.

## Typography

**Interface:** Archivo (400/500/600/700/800), a workhorse grotesk with a compact, engineered rhythm.
**Figures and codes:** Azeret Mono (400/500/600), used only where the value is data, a code, a column key, or a number a staff member would total.

### Hierarchy
- **Micro** (11px, 600, 0.06em tracking, uppercase): table headers, column keys, meta rows, nav codes, chips, auto notes, footer hints.
- **Small** (12px, 500): table info, page buttons, money figures, secondary summaries, toasts.
- **Body** (13px, 400): table cells, form inputs, nav labels, column names, buttons.
- **Section** (14px, 700): card titles, empty-state title, brand name.
- **Title** (18px, 700, −0.02em): page title on mobile, dialog titles, legacy top-bar titles.
- **Page** (22px, 700, −0.025em): the Sales Raw page title on desktop.
- **Mono Small** (11px, tabular): order IDs, product codes, column keys, ticket numbers.
- **Mono Figure** (12px, tabular): money, counts, and aligned numeric cells.

### Named Rules
**The Mono-Figures Rule.** Every price, quantity, order ID, column key, and total is set in Azeret Mono with `font-variant-numeric: tabular-nums`. Archivo never renders a column of numbers meant to be scanned or summed.

**The 11px Floor Rule.** No functional text — labels, meta, table headers, chips, nav codes — drops below 11px. The system is dense, not microscopic. Icons may use the 14/16/18px icon steps.

**The One Family Rule.** Archivo carries headings, labels, buttons, and body; there is no second display face. The mono face is a data tool, not a costume.

## Layout

The order desk is a fixed 252px graphite rack plus a fluid working column. The page bar is sticky at the top (under the 56px mobile topbar below 992px) and carries the page label, sheet meta, and the three actions: Columns, Refresh, Insert order. Content padding steps from 28px on desktop to 16px under 992px and 12px under 576px.

The table card is the page's main surface: a toolbar with title, record count, hidden-column notice, row-length control, and search; a scrolling table canvas with a sticky, pinned identity column; and a footer with a custom row range and square pagination. On desktop the canvas has a viewport-bounded height; below 992px the table is horizontally scrollable and the page scrolls vertically.

The order sheet is a two-panel dialog on desktop (details 52%, products 48%) and a full-screen single column below 992px. The column manager is a right-hand 392px drawer on desktop and a bottom sheet (max 88dvh) on mobile.

### Named Rules
**The Pinned Identity Rule.** Order ID is the row's identity and stays pinned to the left edge while the rest of the table scrolls horizontally. If the user hides Order ID, the pin goes with it; no other column is silently promoted.

**The Card-Not-Stack Rule.** The table card, the modal, and the drawer are the only large surfaces. Sections inside the modal are fieldsets and hairlines, never nested cards.

## Elevation & Depth

Resting surfaces are flat. A card or table gets a 1px rule and no shadow. Only surfaces that genuinely float — the column drawer, the order modal, the confirm sheet, toasts, and the loading box — receive a warm graphite-tinted shadow.

### Shadow Vocabulary
- **shadow-sm** (`0 1px 2px rgba(23,27,25,0.06)`): the table card's minimal lift when used.
- **shadow-md** (`0 6px 18px rgba(23,27,25,0.10)`): available for small floating controls.
- **shadow-lg / float** (`0 18px 48px rgba(23,27,25,0.16), 0 2px 8px rgba(23,27,25,0.06)`): loading box and dialogs.
- **modal** (`0 30px 80px rgba(23,27,25,0.26)`): order sheet.
- **drawer** (`-24px 0 64px rgba(23,27,25,0.16)`): column drawer; mirrored on mobile.

### Named Rules
**The One Declaration Rule.** Do not pair a 1px border with a wide soft shadow on the same floating surface. Resting = border, floating = shadow, never both.

## Shapes

Corners are crisp but not sharp: 4px on label keys, chips, and tags; 6px on small controls and pagination; 8px on buttons, inputs, icon buttons, and switches; 12px on cards and the toast; 14px on floating dialogs and the bottom sheet; 999px only for switch tracks, the sheet grip, and scrollbar thumbs. True circles (50%) are reserved for status dots and the switch knob.

The signature structural device is the **column key**: a small square label with the sheet letter (A, B, C …) that appears above every table header and beside every row in the column manager. It maps the interface directly back to the Google Sheet without imitating a spreadsheet.

## Components

### Buttons
- **Primary** (`.btn-primary` / `.btn-success`): flat signal fill, white text, 34px tall, 8px corners; hover darkens to signal-strong. One primary action per view.
- **Quiet** (`.btn-quiet`): transparent ground, 1px rule-strong border, ink-secondary text; used for Columns, Refresh, Cancel, Add product, and secondary actions.
- **Danger** (`.btn-danger`): danger fill for destructive confirmation only.
- **Focus:** 2px signal-bright outline, 2px offset; inputs use a 3px signal-wash ring.
- **Mobile:** 34px minimum; primary actions keep their label, secondary buttons may collapse to an icon with an aria-label at ≤379px.

### Inputs and fields
- 36px tall, 8px corners, 1px rule-strong border, label stock fill; focus border signal + 3px signal-wash ring.
- Read-only calculated fields use the raised surface and ink-2 text; an `auto` micro-label explains why they are not editable.
- Errors use a danger border, a danger-wash ring, **and** an inline message with an icon; never color alone. Contact validation swaps to a green valid state with a check and a short confirmation.

### Table
- Header: raised surface, 11px micro labels, 1px rule-strong bottom border, column key + name + drawn sort marks.
- Body: 13px, 1px rule dividers, no zebra striping, row hover on fine pointers only.
- Pinned Order ID: sticky left, 1px rule separation, z-index above the scrolled cells; header pinned at `z-index: 5`.
- Numeric cells: Azeret Mono, right-aligned, tabular; money renders with `৳`.
- Status: labelled chip with a dot; status column sorts by workflow rank, not alphabetically.
- Product details: a product-code label, the product name, and a mono price when the sheet's `PRD-xxx | name -- price` shape is present; otherwise the raw text.
- Pagination: 11px mono page buttons, active page in signal; first/prev/next/last icon buttons; custom row-range text.

### Column drawer (signature interaction)
A right-hand label-roll drawer (bottom sheet on mobile) opened by the Columns button. It contains:
- a live count (`14 of 15 shown`),
- a filter field,
- `Show all` and `Key columns` presets,
- grouped switches (Identity, Customer, Product, Fulfilment, Other) with the sheet letter, column name, and Order ID pin mark,
- a footer stating that changes are saved on this device.

The last visible switch is disabled and titled “Keep at least one column visible.” Changes apply to the live table immediately and persist under `aesthetico:sales-raw:hidden-columns:v1`. The page bar carries a `12/15` count chip and the toolbar carries a `3 hidden · Show all` notice while anything is hidden.

### Order sheet (Insert new order)
A 1080px two-panel dialog on desktop, full-screen below 992px:
- **Left:** Customer (name, contact, address, date, type), Delivery (platform, auto charge, sales by), Payment (auto product total, discount, auto payable). Sections are fieldsets with 11px legends and hairline rules, not nested cards.
- **Right:** Products panel with an Add product quiet button and a pick line per product: index label, full-width Select2 product search, quantity stepper, auto line total, remove button. The panel uses the raised surface and a vertical rule, not a card.
- **Footer:** live `n products · Payable ৳ x`, Cancel, Submit Order. Submit becomes a spinner and the entry sheet is read-only while the write is in flight.
- **Success:** a green `Order posted · SL #… · n rows written · Ready for the next order` strip stays at the top of the sheet while the form resets for the next order.
- **Guard:** a dirty form opens a native confirm sheet (`Post this order?` before writing, `Discard this order?` before closing) rather than a browser `confirm()`.

### Column manager / confirm sheets
Native `<dialog>` surfaces in the top layer, with the browser's focus trap. The confirm sheet is compact and `fit-content`; the column drawer slides in from the right on desktop and up from the bottom on mobile. The confirm sheet lives inside the order modal so Bootstrap's focus trap never fights it.

### Navigation
- 252px graphite rack with a signal-filled tag brand mark, 2-letter sheet codes, active label chip, header-row badges, and an admin section.
- Mobile: 56px graphite topbar with a hamburger-to-X animation, brand, and page label; off-canvas sidebar with a dimmed overlay.
- Focus rings use signal-bright on rack chrome.

### Empty, error, and loading states
- **Initial load:** a skeleton table (header bar + 6 shimmer rows), not a centered spinner.
- **Refresh:** keep the current rows, dim the canvas, and run a 2px signal sweep along the card top.
- **Empty sheet:** labelled empty state with “No orders yet,” an Insert order primary action (admin only), and Refresh.
- **Error:** cloud-slash icon in a danger tile, the API's message, Offline in the page meta, and a Try again action.

### Toasts
Floating 12px cards with an icon tile (green success, red danger, amber warning, blue info), 12px corners, shadow only, a single message, and a quiet close. Sales Raw uses a single-toast policy: a new notification replaces the old one. On mobile, toasts sit above the order sheet footer when a modal is open.

## Do's and Don'ts

### Do
- **Do** keep safety orange for the primary action, current sheet, focus, and required marks.
- **Do** pair every status with a text label and a dot.
- **Do** set every number, code, and column key in Azeret Mono with tabular figures.
- **Do** keep resting surfaces flat with a hairline border; use shadow only for floating elements.
- **Do** keep Order ID pinned while the table scrolls, and let the column drawer control everything else.
- **Do** keep the 11px floor for functional text.
- **Do** preserve the user's column choices on the device and keep at least one column visible.

### Don't
- **Don't** bring back the cream paper, brass rules, cloth-green spine, or the old kha-tha ledger look.
- **Don't** reintroduce purple/indigo gradients in the shared shell; the remaining legacy gradients in `settings.css` and `dashboard.css` are out of scope for this surface and are scheduled for the next page passes.
- **Don't** use a colored 3px side border as a card/list decoration; the active nav uses a filled code label and background instead.
- **Don't** put a 1px border and a wide soft shadow on the same floating surface.
- **Don't** use mono for prose or labels that are not data.
- **Don't** hide a column without leaving a visible, discoverable way back (`Show all`, the count chip, and the drawer).

## Provenance & Open Items

This DESIGN.md was written from the shipped Sales Raw implementation (`static/sheets/sales-raw.html`, `static/css/sheet-common.css`, `static/css/sales-raw.css`, `static/css/sales-raw-modal.css`, `static/js/sheets/sales-raw.js`, `static/js/ui.js`) after the Picking Line build. It replaces the previous kha-tha ledger document.

Verified in this build:
- Screenshots at 1440×1000, 1024×900, 768×900, 390×844, and 360×800; no horizontal page overflow at those widths.
- Column show/hide, search, `Key columns`, `Show all`, last-column guard, per-device persistence across reload, and pinned Order ID under horizontal scroll.
- Order form validation (including phone normalization and required-field inline errors), delivery charge/payable arithmetic, two-product submission, confirmation, success strip, dirty-form discard guard, and the API-failure path (form data retained, submit re-enabled).
- Empty-sheet, API-error, initial-skeleton, refresh, sort, pagination, and keyboard `/` focus states.
- The mechanical Impeccable detector was run after the build and the reported type-scale, radius, padding, and border/shadow issues were corrected.

Open items, deliberately deferred to the page-by-page passes:
- `settings.css` and `dashboard.css` still contain the pre-redesign purple/indigo gradients and their own radii; the shared shell aliases keep those pages functional, not redesigned.
- `sales.html` still uses its inline white filter card, centered table text, and sticky white actions column; it inherits the new shell and table base but is the next page pass.
- No dark theme is defined; the system is light by the packing-table scene. A dark mode would be a separate committed palette, not an inversion.
