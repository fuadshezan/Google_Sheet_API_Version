// ── Sales Raw — Picking Line ─────────────────────────────────────────────
// DataTables owns the rows; a saved hidden-column set owns the visible
// columns; the Insert Order sheet writes the same shape the sheet expects.

(function () {
    "use strict";

    const SHEET_NAME = "Sales Raw";
    const DEFAULT_PAGE_LENGTH = 25;
    const COLUMN_STORAGE_KEY = "aesthetico:sales-raw:hidden-columns:v1";
    const SALES_BY_STORAGE_KEY = "aesthetico:sales-raw:sales-by:v1";
    const DEFAULT_SALES_BY = ["Orki", "Fawzia", "Samia", "Durba", "Manajir", "Fuad"];
    const DEFAULT_COLUMNS_HINT = "Changes are saved on this device. Order ID stays pinned while shown.";

    const HTML_ESCAPES = {
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
    };

    const REQUIRED_FIELDS = [
        { id: "orderDate", label: "Date" },
        { id: "customerName", label: "Customer name" },
        { id: "customerAddress", label: "Delivery address" },
        { id: "deliveryPlatform", label: "Delivery platform" },
        { id: "salesBy", label: "Sales by" },
    ];

    const DELIVERY_CHARGES = {
        "Pathao Inside": 70,
        "Pathao Outside": 110,
        "Steadfast Inside": 70,
        "Steadfast Outside": 110,
        "Personal Dev": 0,
        "Pathao Subcity": 90,
        "Steadfast Subcity": 90,
    };

    const COLUMN_GROUPS = ["Identity", "Customer", "Product", "Fulfilment", "Other"];

    let dataTableInstance = null;
    let productsList = [];
    let productRowCounter = 0;
    let orderInsertedDuringSession = false;
    let allowModalClose = false;
    let isSubmitting = false;
    let isLoading = false;
    let currentHeaders = [];
    let currentRows = [];
    let currentConfig = {};
    let hiddenColumnNames = new Set();
    let salesByList = [...DEFAULT_SALES_BY];
    let editingSalesByIndex = -1;
    let currentSearch = "";
    let currentPageLength = DEFAULT_PAGE_LENGTH;
    let columnsHintTimer = null;
    let confirmResolver = null;
    let submitButtonHTML = "";

    const $ = (selector, root = document) => root.querySelector(selector);
    const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

    // ── Small helpers ────────────────────────────────────────────────────────

    function notify(message, type = "success", options = {}) {
        const container = document.getElementById("toastContainer");
        if (container) container.querySelectorAll(".toast").forEach((toast) => toast.remove());
        ui.showToast(message, type, options);
    }

    function headerName(value) {
        const text = value === null || value === undefined ? "" : String(value).trim();
        return text || "(empty)";
    }

    function escapeHtml(value) {
        return String(value === null || value === undefined ? "" : value)
            .replace(/[&<>"']/g, (character) => HTML_ESCAPES[character]);
    }

    function columnLetter(index) {
        let value = index + 1;
        let letters = "";
        while (value > 0) {
            const remainder = (value - 1) % 26;
            letters = String.fromCharCode(65 + remainder) + letters;
            value = Math.floor((value - 1) / 26);
        }
        return letters;
    }

    function isNumericValue(value) {
        const cleaned = String(value === null || value === undefined ? "" : value)
            .replace(/[৳,\s]/g, "")
            .trim();
        return cleaned !== "" && /^-?\d+(\.\d+)?$/.test(cleaned);
    }

    function parseAmount(value) {
        if (value === null || value === undefined) return 0;
        const cleaned = String(value).replace(/[৳,\s]/g, "").replace(/[^\d.\-]/g, "");
        const number = Number(cleaned);
        return Number.isFinite(number) ? number : 0;
    }

    function formatNumber(value) {
        const number = typeof value === "number" ? value : parseAmount(value);
        if (!Number.isFinite(number)) return "0";
        return number.toLocaleString("en-US", { maximumFractionDigits: 2 });
    }

    function formatMoney(value) {
        return `৳ ${formatNumber(value)}`;
    }

    function prefersReducedMotion() {
        return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    }

    const isPhoneHeader = (lower) => /contact|phone|mobile|whatsapp/.test(lower);
    const isIdentifierHeader = (lower) => /order\s*id|product\s*id|consignment/.test(lower);
    const isSlHeader = (lower) => /^sl\.?\s*no\.?$/.test(lower) || /^serial\b/.test(lower) || /^sl$/.test(lower);
    const isDateHeader = (lower) => /\bdate\b/.test(lower);
    const isMoneyHeader = (lower) => /price|amount|total|purchase|discount|cost|charge|payable/.test(lower);
    const isStatusHeader = (lower) => /status/.test(lower);
    const isProductHeader = (lower) => /product\s*details/.test(lower);
    const isQtyHeader = (lower) => /quantity|qty/.test(lower);
    const isTextHeader = (lower) => /customer|address|contact|phone|mobile|type|product\s*details|status|remark|note|order\s*id|product\s*id|\bdate\b/.test(lower);

    function isNumericColumn(rows, columnIndex) {
        let numeric = 0;
        let total = 0;
        const limit = Math.min(rows.length, 200);
        for (let i = 0; i < limit; i++) {
            const raw = rows[i] ? rows[i][columnIndex] : null;
            if (raw === null || raw === undefined || String(raw).trim() === "") continue;
            total++;
            if (isNumericValue(raw)) numeric++;
        }
        return total > 0 && numeric / total >= 0.7;
    }

    function classifyColumnGroup(name) {
        const lower = String(name).toLowerCase();
        if (/^order\s*id$/.test(lower) || isSlHeader(lower) || /^date$/.test(lower)) return "Identity";
        if (/customer|contact|phone|mobile|address/.test(lower)) return "Customer";
        if (/product|quantity|qty|price|total|purchase|discount/.test(lower)) return "Product";
        if (/status|consign|delivery|platform|courier|remark|note|dispatch/.test(lower)) return "Fulfilment";
        return "Other";
    }

    // ── Status vocabulary ────────────────────────────────────────────────────

    function classifyStatus(value) {
        const status = String(value === null || value === undefined ? "" : value).toLowerCase();
        if (status.includes("return")) return "return";
        if (status.includes("cancel")) return "cancelled";
        if (status.includes("partial")) return "partial";
        if (status.includes("deliver")) return "delivered";
        if (status.includes("transit") || status.includes("dispatch") || status.includes("ship")) return "transit";
        if (status.includes("process")) return "processing";
        if (status.includes("pending") || status.includes("hold") || status.includes("new")) return "pending";
        return "neutral";
    }

    function statusRank(value) {
        const ranks = { pending: 0, processing: 1, transit: 2, delivered: 3, partial: 4, return: 5, cancelled: 6, neutral: 7 };
        return Object.prototype.hasOwnProperty.call(ranks, classifyStatus(value)) ? ranks[classifyStatus(value)] : 7;
    }

    function statusChip(value) {
        const key = classifyStatus(value);
        return `<span class="status-chip status-${key}"><span class="status-dot" aria-hidden="true"></span>${escapeHtml(value)}</span>`;
    }

    function parseProductDetails(value) {
        const text = String(value === null || value === undefined ? "" : value).replace(/\u00a0/g, " ").trim();
        const match = text.match(/^([A-Z]{2,}-\d+)\s*\|\s*(.+?)\s*(?:--|–|—)\s*([0-9][0-9,]*(?:\.[0-9]+)?)\s*$/);
        if (match) {
            return { code: match[1], name: match[2], price: match[3] };
        }
        return { code: "", name: text, price: "" };
    }

    function productCell(value) {
        const parsed = parseProductDetails(value);
        if (!parsed.code) {
            return `<span class="product-raw">${escapeHtml(parsed.name)}</span>`;
        }
        const price = parsed.price
            ? `<span class="product-price">৳ ${formatNumber(parsed.price)}</span>`
            : "";
        return `<span class="product-code">${escapeHtml(parsed.code)}</span><span class="product-name">${escapeHtml(parsed.name)}</span>${price}`;
    }

    // ── Column definitions ───────────────────────────────────────────────────

    function buildColumns(headers, rows, orderIdIndex) {
        return headers.map((header, index) => {
            const name = headerName(header);
            const lower = name.toLowerCase();
            const money = isMoneyHeader(lower);
            const status = isStatusHeader(lower);
            const product = isProductHeader(lower);
            const qty = isQtyHeader(lower);
            const sl = isSlHeader(lower);
            const text = isTextHeader(lower);
            const numeric = !text && (money || qty || sl || isNumericColumn(rows, index));

            const classes = [];
            if (numeric) classes.push("col-num");
            if (isPhoneHeader(lower) || isIdentifierHeader(lower) || isDateHeader(lower)) classes.push("col-mono");
            if (index === orderIdIndex) classes.push("col-pin");
            if (status) classes.push("col-status");
            if (product) classes.push("col-product");

            const title =
                `<span class="th-key" aria-hidden="true">${columnLetter(index)}</span>` +
                `<span class="th-name">${escapeHtml(name)}</span>` +
                `<span class="sort-mark" aria-hidden="true"></span>`;

            return {
                data: index,
                title,
                className: classes.join(" "),
                visible: !hiddenColumnNames.has(name),
                render: function (data, type) {
                    if (type === "sort") {
                        if (isDateHeader(lower)) {
                            const time = Date.parse(String(data === null || data === undefined ? "" : data));
                            return Number.isNaN(time) ? 0 : time;
                        }
                        if (status) return statusRank(data);
                        if (numeric) return parseAmount(data);
                        return String(data === null || data === undefined ? "" : data);
                    }

                    if (type === "filter") {
                        let extra = "";
                        if (numeric) extra += " " + String(parseAmount(data));
                        if (status) extra += " " + classifyStatus(data);
                        return String(data === null || data === undefined ? "" : data) + extra;
                    }

                    if (type !== "display") return data === null || data === undefined ? "" : data;
                    if (data === null || data === undefined || String(data).trim() === "") {
                        return '<span class="cell-empty">—</span>';
                    }
                    if (status) return statusChip(data);
                    if (product) return productCell(data);
                    if (money) {
                        if (!isNumericValue(data)) return escapeHtml(data);
                        return `<span class="money">${formatMoney(parseAmount(data))}</span>`;
                    }
                    if (numeric) return escapeHtml(data);
                    if (index === orderIdIndex) return `<span class="order-id">${escapeHtml(data)}</span>`;
                    return escapeHtml(data);
                },
            };
        });
    }

    // ── Hidden-column persistence ────────────────────────────────────────────

    function loadHiddenColumns() {
        try {
            const raw = window.localStorage.getItem(COLUMN_STORAGE_KEY);
            const parsed = raw ? JSON.parse(raw) : [];
            if (Array.isArray(parsed)) {
                hiddenColumnNames = new Set(parsed.filter((name) => typeof name === "string"));
            }
        } catch (error) {
            console.warn("[Sales Raw] Could not read saved columns.", error);
            hiddenColumnNames = new Set();
        }
    }

    function saveHiddenColumns() {
        try {
            if (hiddenColumnNames.size > 0) {
                window.localStorage.setItem(COLUMN_STORAGE_KEY, JSON.stringify([...hiddenColumnNames]));
            } else {
                window.localStorage.removeItem(COLUMN_STORAGE_KEY);
            }
        } catch (error) {
            console.warn("[Sales Raw] Could not save columns.", error);
        }
    }

    // ── Sales-by list persistence & editor ───────────────────────────────────

    function normalizeSalespersonName(value) {
        return String(value === null || value === undefined ? "" : value)
            .trim()
            .replace(/\s+/g, " ");
    }

    function loadSalesByList() {
        try {
            const raw = window.localStorage.getItem(SALES_BY_STORAGE_KEY);
            if (raw === null) {
                salesByList = [...DEFAULT_SALES_BY];
                return;
            }
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
                const seen = new Set();
                const cleaned = [];
                parsed.forEach((item) => {
                    if (typeof item !== "string") return;
                    const name = normalizeSalespersonName(item);
                    const key = name.toLowerCase();
                    if (!name || seen.has(key)) return;
                    seen.add(key);
                    cleaned.push(name);
                });
                salesByList = cleaned;
                return;
            }
        } catch (error) {
            console.warn("[Sales Raw] Could not read saved salespeople.", error);
        }
        salesByList = [...DEFAULT_SALES_BY];
    }

    function saveSalesByList() {
        try {
            window.localStorage.setItem(SALES_BY_STORAGE_KEY, JSON.stringify(salesByList));
        } catch (error) {
            console.warn("[Sales Raw] Could not save salespeople.", error);
        }
    }

    function setSalesByManagerError(message) {
        const errorEl = document.getElementById("salesByManagerError");
        if (!errorEl) return;
        errorEl.hidden = false;
        const label = errorEl.querySelector("span");
        if (label) label.textContent = message;
    }

    function clearSalesByManagerError() {
        const errorEl = document.getElementById("salesByManagerError");
        if (!errorEl) return;
        errorEl.hidden = true;
        const label = errorEl.querySelector("span");
        if (label) label.textContent = "";
    }

    function renderSalesBySelect(preferredValue) {
        const selectEl = document.getElementById("salesBy");
        if (!selectEl) return;
        const targetValue = preferredValue !== undefined ? preferredValue : selectEl.value;

        selectEl.innerHTML = "";
        const placeholder = document.createElement("option");
        placeholder.value = "";
        placeholder.textContent = "Select salesperson";
        selectEl.appendChild(placeholder);

        salesByList.forEach((name) => {
            const option = document.createElement("option");
            option.value = name;
            option.textContent = name;
            selectEl.appendChild(option);
        });

        selectEl.value = targetValue && salesByList.includes(targetValue) ? targetValue : "";
    }

    function renderSalesByManager() {
        const countEl = document.getElementById("salesByCount");
        if (countEl) countEl.textContent = String(salesByList.length);

        const listEl = document.getElementById("salesByList");
        if (!listEl) return;

        if (!salesByList.length) {
            listEl.innerHTML = '<li class="salesperson-empty">No salespeople saved yet. Add a name above.</li>';
            return;
        }

        listEl.innerHTML = salesByList.map((name, index) => {
            const safe = escapeHtml(name);
            if (index === editingSalesByIndex) {
                return (
                    `<li class="salesperson-item is-editing">` +
                    `<input type="text" class="form-control salesperson-edit-input" data-index="${index}" value="${safe}" aria-label="Rename ${safe}" maxlength="60" autocomplete="off">` +
                    `<div class="salesperson-actions">` +
                    `<button type="button" class="btn btn-primary btn-sm salesperson-save-btn" data-index="${index}">Save</button>` +
                    `<button type="button" class="btn btn-quiet btn-sm salesperson-cancel-btn" data-index="${index}">Cancel</button>` +
                    `</div>` +
                    `</li>`
                );
            }
            return (
                `<li class="salesperson-item">` +
                `<span class="salesperson-name">${safe}</span>` +
                `<div class="salesperson-actions">` +
                `<button type="button" class="icon-btn salesperson-edit-btn" data-index="${index}" aria-label="Rename ${safe}" title="Rename"><i class="bi bi-pencil" aria-hidden="true"></i></button>` +
                `<button type="button" class="icon-btn salesperson-delete-btn" data-index="${index}" aria-label="Delete ${safe}" title="Delete"><i class="bi bi-trash3" aria-hidden="true"></i></button>` +
                `</div>` +
                `</li>`
            );
        }).join("");
    }

    function toggleSalesByManager(forceOpen) {
        const managerEl = document.getElementById("salesByManager");
        const toggleBtn = document.getElementById("btnManageSalesBy");
        if (!managerEl || !toggleBtn) return;

        const nextOpen = typeof forceOpen === "boolean" ? forceOpen : managerEl.hidden;
        editingSalesByIndex = -1;
        clearSalesByManagerError();

        const newInput = document.getElementById("salesByNewInput");
        if (!nextOpen && newInput) newInput.value = "";

        managerEl.hidden = !nextOpen;
        toggleBtn.setAttribute("aria-expanded", nextOpen ? "true" : "false");
        renderSalesByManager();

        if (nextOpen) {
            newInput?.focus();
        }
    }

    function addSalesperson() {
        const inputEl = document.getElementById("salesByNewInput");
        if (!inputEl) return;
        const cleaned = normalizeSalespersonName(inputEl.value);

        if (!cleaned) {
            setSalesByManagerError("Enter a salesperson name.");
            inputEl.focus();
            return;
        }
        if (salesByList.some((item) => item.toLowerCase() === cleaned.toLowerCase())) {
            setSalesByManagerError("That name is already in the list.");
            inputEl.focus();
            return;
        }

        salesByList.push(cleaned);
        saveSalesByList();
        inputEl.value = "";
        editingSalesByIndex = -1;
        clearSalesByManagerError();

        const selectEl = document.getElementById("salesBy");
        const currentSelected = selectEl ? selectEl.value : "";
        const nextSelected = currentSelected || cleaned;
        renderSalesBySelect(nextSelected);
        if (nextSelected) clearFieldError("salesBy");

        renderSalesByManager();
        inputEl.focus();
    }

    function startEditSalesperson(index) {
        if (index < 0 || index >= salesByList.length) return;
        editingSalesByIndex = index;
        clearSalesByManagerError();
        renderSalesByManager();
        const editInput = document.querySelector(`#salesByList .salesperson-edit-input[data-index="${index}"]`);
        if (editInput) {
            editInput.focus();
            editInput.select();
        }
    }

    function cancelEditSalesperson() {
        const previousIndex = editingSalesByIndex;
        editingSalesByIndex = -1;
        clearSalesByManagerError();
        renderSalesByManager();
        if (previousIndex >= 0) {
            document.querySelector(`#salesByList .salesperson-edit-btn[data-index="${previousIndex}"]`)?.focus();
        }
    }

    function saveEditSalesperson(index) {
        if (index < 0 || index >= salesByList.length) return;
        const editInput = document.querySelector(`#salesByList .salesperson-edit-input[data-index="${index}"]`);
        if (!editInput) return;

        const cleaned = normalizeSalespersonName(editInput.value);
        if (!cleaned) {
            setSalesByManagerError("Name cannot be empty.");
            editInput.focus();
            return;
        }
        const duplicate = salesByList.some(
            (item, itemIndex) => itemIndex !== index && item.toLowerCase() === cleaned.toLowerCase()
        );
        if (duplicate) {
            setSalesByManagerError("That name is already in the list.");
            editInput.focus();
            return;
        }

        const previousName = salesByList[index];
        salesByList[index] = cleaned;
        saveSalesByList();
        editingSalesByIndex = -1;
        clearSalesByManagerError();

        const currentSelected = document.getElementById("salesBy")?.value || "";
        renderSalesBySelect(currentSelected === previousName ? cleaned : currentSelected);
        renderSalesByManager();
        document.querySelector(`#salesByList .salesperson-edit-btn[data-index="${index}"]`)?.focus();
    }

    function deleteSalesperson(index) {
        if (index < 0 || index >= salesByList.length) return;
        const removedName = salesByList[index];
        salesByList.splice(index, 1);
        saveSalesByList();
        editingSalesByIndex = -1;
        clearSalesByManagerError();

        const currentSelected = document.getElementById("salesBy")?.value || "";
        renderSalesBySelect(currentSelected === removedName ? "" : currentSelected);
        renderSalesByManager();

        const nextFocusIndex = Math.min(index, salesByList.length - 1);
        if (nextFocusIndex >= 0) {
            document.querySelector(`#salesByList .salesperson-delete-btn[data-index="${nextFocusIndex}"]`)?.focus();
        } else {
            document.getElementById("salesByNewInput")?.focus();
        }
    }

    function sanitizeHiddenColumns(headers) {
        const valid = new Set(headers);
        let changed = false;
        hiddenColumnNames.forEach((name) => {
            if (!valid.has(name)) {
                hiddenColumnNames.delete(name);
                changed = true;
            }
        });
        if (headers.length > 0 && hiddenColumnNames.size >= headers.length) {
            hiddenColumnNames.clear();
            changed = true;
        }
        if (changed) saveHiddenColumns();
    }

    function visibleColumnCount() {
        return Math.max(0, currentHeaders.length - hiddenColumnNames.size);
    }

    // ── Table rendering ──────────────────────────────────────────────────────

    function destroyTable() {
        if (dataTableInstance) {
            try {
                dataTableInstance.destroy();
            } catch (error) {
                console.warn("[Sales Raw] Could not destroy the table.", error);
            }
            dataTableInstance = null;
        }
        const table = document.getElementById("dataTable");
        if (table) {
            table.querySelector("thead").innerHTML = "<tr></tr>";
            table.querySelector("tbody").innerHTML = "";
        }
        const info = document.getElementById("tableInfo");
        const paging = document.getElementById("tablePaging");
        if (info) info.textContent = "—";
        if (paging) paging.innerHTML = "";
    }

    function buildTable(headers, rows) {
        destroyTable();

        const table = document.getElementById("dataTable");
        if (!table) return;
        table.querySelector("thead").innerHTML = "<tr></tr>";
        table.querySelector("tbody").innerHTML = "";

        const orderIdIndex = headers.findIndex((header) => /^order\s*id$/i.test(headerName(header)));
        const slIndex = headers.findIndex((header) => isSlHeader(headerName(header).toLowerCase()));
        const dateIndex = headers.findIndex((header) => /^date$/i.test(headerName(header)));
        const columns = buildColumns(headers, rows, orderIdIndex);
        const order = slIndex >= 0 ? [[slIndex, "desc"]] : (dateIndex >= 0 ? [[dateIndex, "desc"]] : []);

        if (typeof DataTable === "undefined") {
            throw new Error("The table library did not load. Check the connection and refresh.");
        }

        dataTableInstance = new DataTable("#dataTable", {
            data: rows,
            columns,
            order,
            pageLength: currentPageLength,
            lengthChange: false,
            searching: true,
            autoWidth: false,
            paging: true,
            info: true,
            layout: {
                topStart: null,
                topEnd: null,
                bottomStart: null,
                bottomEnd: null,
            },
            language: {
                zeroRecords: "No orders match this search.",
                emptyTable: "No orders in this sheet.",
            },
            drawCallback: function () {
                updateTableChrome(this.api());
            },
        });

        if (currentSearch) {
            const searchInput = document.getElementById("tableSearch");
            if (searchInput) searchInput.value = currentSearch;
            dataTableInstance.search(currentSearch).draw(false);
        }

        updateTableChrome(dataTableInstance);
        cleanHeaderLabels();
        updateColumnUI();
        renderColumnList();
        updateSearchBoxState();
    }

    function updateTableChrome(api) {
        if (!api) return;
        const info = api.page.info();
        const total = info.recordsTotal;
        const shown = info.recordsDisplay;
        const recordCount = document.getElementById("recordCount");
        const tableInfo = document.getElementById("tableInfo");

        if (!total) {
            if (recordCount) recordCount.textContent = "0 records";
            if (tableInfo) tableInfo.textContent = "No records";
            const paging = document.getElementById("tablePaging");
            if (paging) paging.innerHTML = "";
            return;
        }

        if (recordCount) {
            recordCount.textContent = shown === total
                ? `${formatNumber(total)} records`
                : `${formatNumber(shown)} of ${formatNumber(total)} records`;
        }

        if (tableInfo) {
            tableInfo.textContent = shown === 0
                ? "No matching records"
                : `${formatNumber(info.start + 1)}–${formatNumber(info.end)} of ${formatNumber(shown)}`;
        }

        renderPaging(api, info);
        cleanHeaderLabels();
        scheduleScrollHint();
    }

    function renderPaging(api, info) {
        const paging = document.getElementById("tablePaging");
        if (!paging) return;

        if (!info || info.pages <= 1) {
            paging.innerHTML = "";
            return;
        }

        const current = info.page;
        const pages = info.pages;
        const candidates = [0, pages - 1, current - 1, current, current + 1];
        const numbers = Array.from(new Set(candidates))
            .filter((page) => page >= 0 && page < pages)
            .sort((a, b) => a - b);

        let html =
            `<button type="button" class="page-btn" data-page="first" aria-label="First page" ${current === 0 ? "disabled" : ""}><i class="bi bi-chevron-double-left" aria-hidden="true"></i></button>` +
            `<button type="button" class="page-btn" data-page="prev" aria-label="Previous page" ${current === 0 ? "disabled" : ""}><i class="bi bi-chevron-left" aria-hidden="true"></i></button>`;

        let last = null;
        numbers.forEach((page) => {
            if (last !== null && page - last > 1) {
                html += '<span class="page-ellipsis" aria-hidden="true">…</span>';
            }
            html += `<button type="button" class="page-btn" data-page="${page}" aria-label="Page ${page + 1}" ${page === current ? 'aria-current="page"' : ""}>${page + 1}</button>`;
            last = page;
        });

        html +=
            `<button type="button" class="page-btn" data-page="next" aria-label="Next page" ${current === pages - 1 ? "disabled" : ""}><i class="bi bi-chevron-right" aria-hidden="true"></i></button>` +
            `<button type="button" class="page-btn" data-page="last" aria-label="Last page" ${current === pages - 1 ? "disabled" : ""}><i class="bi bi-chevron-double-right" aria-hidden="true"></i></button>`;

        paging.innerHTML = html;
    }

    function cleanHeaderLabels() {
        $$("#dataTable thead th").forEach((th) => {
            const label = th.getAttribute("aria-label");
            if (label && label.includes("<")) th.removeAttribute("aria-label");
            th.setAttribute("scope", "col");
        });
    }

    function updatePageMeta(headers, rows, config) {
        const rowCount = document.getElementById("rowCount");
        const colCount = document.getElementById("colCount");
        const rangeBadge = document.getElementById("rangeBadge");
        const headerBadge = document.getElementById("headerBadge");

        if (rowCount) rowCount.textContent = `${formatNumber(rows.length)} rows`;
        if (colCount) colCount.textContent = `${formatNumber(headers.length)} columns`;

        if (rangeBadge) {
            if (config && config.columns) {
                rangeBadge.textContent = config.columns;
                rangeBadge.hidden = false;
            } else {
                rangeBadge.hidden = true;
                rangeBadge.textContent = "";
            }
        }

        if (headerBadge) {
            if (config && config.header_row && config.header_row > 1) {
                headerBadge.textContent = `Header row ${config.header_row}`;
                headerBadge.hidden = false;
            } else {
                headerBadge.hidden = true;
                headerBadge.textContent = "";
            }
        }
    }

    function setToolbarEnabled(enabled) {
        const search = document.getElementById("tableSearch");
        const length = document.getElementById("tableLength");
        if (search) search.disabled = !enabled;
        if (length) length.disabled = !enabled;
        updateSearchBoxState();
    }

    function updateSearchBoxState() {
        const searchInput = document.getElementById("tableSearch");
        const searchBox = document.getElementById("searchBox");
        if (!searchInput || !searchBox) return;
        searchBox.classList.toggle("has-value", searchInput.value.trim().length > 0);
    }

    function updateScrollHint() {
        const scroller = document.getElementById("tableScroll");
        const wrap = document.getElementById("tableScrollWrap");
        if (!scroller || !wrap) return;
        const canScroll = scroller.scrollWidth > scroller.clientWidth + 2;
        const atEnd = scroller.scrollLeft + scroller.clientWidth >= scroller.scrollWidth - 2;
        wrap.classList.toggle("is-scrollable", canScroll && !atEnd);
    }

    function scheduleScrollHint() {
        window.requestAnimationFrame(updateScrollHint);
    }

    function setInitialLoading() {
        const skeleton = document.getElementById("tableSkeleton");
        const wrapper = document.getElementById("tableWrapper");
        const empty = document.getElementById("emptyState");
        const recordCount = document.getElementById("recordCount");
        const card = document.getElementById("tableCard");
        const refresh = document.getElementById("btnRefresh");
        const dot = document.getElementById("liveDot");
        const liveText = document.getElementById("liveText");

        if (skeleton) skeleton.hidden = false;
        if (wrapper) wrapper.hidden = true;
        if (empty) {
            empty.hidden = true;
            empty.classList.remove("is-error");
        }
        if (recordCount) recordCount.textContent = "Loading…";
        if (card) card.setAttribute("aria-busy", "true");
        if (refresh) refresh.disabled = true;
        if (dot) dot.className = "live-dot is-loading";
        if (liveText) liveText.textContent = "Syncing";
        setToolbarEnabled(false);
    }

    function setRefreshing() {
        const card = document.getElementById("tableCard");
        const refresh = document.getElementById("btnRefresh");
        const icon = document.getElementById("refreshIcon");
        const dot = document.getElementById("liveDot");
        const liveText = document.getElementById("liveText");

        if (card) {
            card.classList.add("is-refreshing");
            card.setAttribute("aria-busy", "true");
        }
        if (refresh) refresh.disabled = true;
        if (icon) icon.classList.add("spin");
        if (dot) dot.className = "live-dot is-loading";
        if (liveText) liveText.textContent = "Syncing";
        setToolbarEnabled(false);
    }

    function setLoaded() {
        const card = document.getElementById("tableCard");
        const refresh = document.getElementById("btnRefresh");
        const icon = document.getElementById("refreshIcon");
        const dot = document.getElementById("liveDot");
        const liveText = document.getElementById("liveText");

        if (card) {
            card.classList.remove("is-refreshing");
            card.setAttribute("aria-busy", "false");
        }
        if (refresh) refresh.disabled = false;
        if (icon) icon.classList.remove("spin");
        if (dot) dot.className = "live-dot";
        if (liveText) liveText.textContent = "Live sheet";
    }

    function showTableState() {
        const skeleton = document.getElementById("tableSkeleton");
        const wrapper = document.getElementById("tableWrapper");
        const empty = document.getElementById("emptyState");
        if (skeleton) skeleton.hidden = true;
        if (wrapper) wrapper.hidden = false;
        if (empty) {
            empty.hidden = true;
            empty.classList.remove("is-error");
        }
        setToolbarEnabled(true);
        scheduleScrollHint();
    }

    function showEmptySheetState() {
        const skeleton = document.getElementById("tableSkeleton");
        const wrapper = document.getElementById("tableWrapper");
        const empty = document.getElementById("emptyState");
        const icon = document.getElementById("emptyIcon");
        const title = document.getElementById("emptyTitle");
        const message = document.getElementById("emptyMessage");
        const actions = document.getElementById("emptyActions");
        const recordCount = document.getElementById("recordCount");
        const tableInfo = document.getElementById("tableInfo");
        const paging = document.getElementById("tablePaging");

        if (skeleton) skeleton.hidden = true;
        if (wrapper) wrapper.hidden = true;
        if (empty) {
            empty.hidden = false;
            empty.classList.remove("is-error");
        }
        if (icon) icon.innerHTML = '<i class="bi bi-tag" aria-hidden="true"></i>';
        if (title) title.textContent = "No orders yet";
        if (message) message.textContent = "Sales Raw is empty. Insert the first order and it will appear here.";
        if (recordCount) recordCount.textContent = "0 records";
        if (tableInfo) tableInfo.textContent = "No records";
        if (paging) paging.innerHTML = "";

        if (actions) {
            actions.innerHTML = "";
            if (auth.isAdmin()) {
                const insertButton = document.createElement("button");
                insertButton.type = "button";
                insertButton.className = "btn btn-primary";
                insertButton.innerHTML = '<i class="bi bi-plus-lg" aria-hidden="true"></i> Insert order';
                insertButton.addEventListener("click", openInsertOrderModal);
                actions.appendChild(insertButton);
            }
            const refreshButton = document.createElement("button");
            refreshButton.type = "button";
            refreshButton.className = "btn btn-quiet";
            refreshButton.innerHTML = '<i class="bi bi-arrow-clockwise" aria-hidden="true"></i> Refresh';
            refreshButton.addEventListener("click", () => loadData());
            actions.appendChild(refreshButton);
        }

        setToolbarEnabled(false);
    }

    function showErrorState(error) {
        const skeleton = document.getElementById("tableSkeleton");
        const wrapper = document.getElementById("tableWrapper");
        const empty = document.getElementById("emptyState");
        const icon = document.getElementById("emptyIcon");
        const title = document.getElementById("emptyTitle");
        const message = document.getElementById("emptyMessage");
        const actions = document.getElementById("emptyActions");
        const recordCount = document.getElementById("recordCount");
        const tableInfo = document.getElementById("tableInfo");
        const paging = document.getElementById("tablePaging");
        const dot = document.getElementById("liveDot");
        const liveText = document.getElementById("liveText");
        const card = document.getElementById("tableCard");
        const rowCount = document.getElementById("rowCount");
        const colCount = document.getElementById("colCount");
        const rangeBadge = document.getElementById("rangeBadge");
        const headerBadge = document.getElementById("headerBadge");

        if (skeleton) skeleton.hidden = true;
        if (wrapper) wrapper.hidden = true;
        if (empty) {
            empty.hidden = false;
            empty.classList.add("is-error");
        }
        if (icon) icon.innerHTML = '<i class="bi bi-cloud-slash" aria-hidden="true"></i>';
        if (title) title.textContent = "Couldn’t load Sales Raw";
        if (message) message.textContent = error && error.message ? error.message : "The sheet could not be read. Try again.";
        if (recordCount) recordCount.textContent = "Unavailable";
        if (tableInfo) tableInfo.textContent = "—";
        if (paging) paging.innerHTML = "";
        if (dot) dot.className = "live-dot is-error";
        if (liveText) liveText.textContent = "Offline";
        if (card) card.setAttribute("aria-busy", "false");
        if (rowCount) rowCount.textContent = "Unavailable";
        if (colCount) colCount.textContent = "—";
        if (rangeBadge) rangeBadge.hidden = true;
        if (headerBadge) headerBadge.hidden = true;

        if (actions) {
            actions.innerHTML = "";
            const retryButton = document.createElement("button");
            retryButton.type = "button";
            retryButton.className = "btn btn-primary";
            retryButton.innerHTML = '<i class="bi bi-arrow-clockwise" aria-hidden="true"></i> Try again';
            retryButton.addEventListener("click", () => loadData());
            actions.appendChild(retryButton);
        }

        setToolbarEnabled(false);
    }

    function renderSheet(data) {
        currentHeaders = (data.headers || []).map(headerName);
        currentRows = Array.isArray(data.rows) ? data.rows : [];
        currentConfig = data.config || {};

        sanitizeHiddenColumns(currentHeaders);
        updatePageMeta(currentHeaders, currentRows, currentConfig);

        if (!currentHeaders.length) {
            destroyTable();
            showErrorState(new Error("The sheet returned no columns."));
            return;
        }

        if (!currentRows.length) {
            destroyTable();
            showEmptySheetState();
            return;
        }

        buildTable(currentHeaders, currentRows);
        showTableState();
    }

    async function loadData() {
        if (isLoading) return;
        isLoading = true;
        const firstLoad = currentRows.length === 0;
        if (firstLoad) setInitialLoading();
        else setRefreshing();

        let ok = false;
        try {
            const data = await api.fetchSheetData(SHEET_NAME);
            renderSheet(data);
            ok = true;
        } catch (error) {
            console.error(`[${SHEET_NAME}] load failed`, error);
            if (firstLoad) {
                showErrorState(error);
            } else {
                setToolbarEnabled(true);
                const dot = document.getElementById("liveDot");
                const liveText = document.getElementById("liveText");
                if (dot) dot.className = "live-dot is-error";
                if (liveText) liveText.textContent = "Refresh failed";
                notify(`Failed to load "${SHEET_NAME}": ${error.message}`, "danger");
            }
        } finally {
            isLoading = false;
            const card = document.getElementById("tableCard");
            const icon = document.getElementById("refreshIcon");
            const refresh = document.getElementById("btnRefresh");
            if (card) {
                card.classList.remove("is-refreshing");
                card.setAttribute("aria-busy", "false");
            }
            if (icon) icon.classList.remove("spin");
            if (refresh) refresh.disabled = false;
            if (ok) setLoaded();
        }
    }

    // ── Column drawer ────────────────────────────────────────────────────────

    function updateColumnUI() {
        const total = currentHeaders.length;
        const shown = visibleColumnCount();
        const countChip = document.getElementById("columnsCount");
        const summary = document.getElementById("columnsSummary");
        const notice = document.getElementById("hiddenNotice");
        const hiddenText = document.getElementById("hiddenText");
        const resetButton = document.getElementById("columnsReset");
        const allPreset = document.querySelector('.columns-presets [data-preset="all"]');

        if (countChip) {
            countChip.textContent = hiddenColumnNames.size ? `${shown}/${total}` : String(total);
            countChip.classList.toggle("has-hidden", hiddenColumnNames.size > 0);
        }
        if (summary) summary.textContent = `${shown} of ${total} shown`;
        if (notice) notice.classList.toggle("is-on", hiddenColumnNames.size > 0);
        if (hiddenText) hiddenText.textContent = `${hiddenColumnNames.size} hidden`;
        if (resetButton) resetButton.disabled = hiddenColumnNames.size === 0;
        if (allPreset) allPreset.disabled = hiddenColumnNames.size === 0;

        $$("#columnsList input[data-column-index]").forEach((input) => {
            const index = Number(input.dataset.columnIndex);
            const name = currentHeaders[index];
            if (!name) return;
            const checked = !hiddenColumnNames.has(name);
            input.checked = checked;
            input.disabled = checked && shown <= 1;
            input.title = input.disabled ? "Keep at least one column visible" : "";
        });
    }

    function renderColumnList() {
        const list = document.getElementById("columnsList");
        if (!list) return;

        if (!currentHeaders.length) {
            list.innerHTML = '<p class="columns-empty">No columns available yet.</p>';
            return;
        }

        const orderIdIndex = currentHeaders.findIndex((name) => /^order\s*id$/i.test(name));
        const groups = new Map();
        COLUMN_GROUPS.forEach((group) => groups.set(group, []));
        currentHeaders.forEach((name, index) => {
            const group = classifyColumnGroup(name);
            if (!groups.has(group)) groups.set(group, []);
            groups.get(group).push({ name, index });
        });

        const shown = visibleColumnCount();
        let html = "";

        COLUMN_GROUPS.forEach((groupName) => {
            const columns = groups.get(groupName);
            if (!columns || !columns.length) return;
            html += `<div class="column-group" data-group="${groupName}">`;
            html += `<div class="column-group-title">${groupName}</div>`;
            columns.forEach(({ name, index }) => {
                const checked = !hiddenColumnNames.has(name);
                const pinned = index === orderIdIndex;
                html +=
                    `<label class="column-row" data-name="${escapeHtml(name)}">` +
                    `<span class="col-key" aria-hidden="true">${columnLetter(index)}</span>` +
                    `<span class="col-name">${escapeHtml(name)}</span>` +
                    (pinned ? '<i class="bi bi-pin-angle-fill col-pin-mark" title="Pinned while scrolling" aria-hidden="true"></i>' : "") +
                    `<span class="switch">` +
                    `<input type="checkbox" data-column-index="${index}" aria-label="Show ${escapeHtml(name)}" title="${checked && shown <= 1 ? "Keep at least one column visible" : ""}" ${checked ? "checked" : ""} ${checked && shown <= 1 ? "disabled" : ""}>` +
                    `<span class="switch-track" aria-hidden="true"></span>` +
                    `</span>` +
                    `</label>`;
            });
            html += "</div>";
        });

        html += '<p class="columns-empty" id="columnsEmpty" hidden>No columns match that filter.</p>';
        list.innerHTML = html;

        const search = document.getElementById("columnSearch");
        filterColumnList(search ? search.value : "");
    }

    function filterColumnList(query) {
        const list = document.getElementById("columnsList");
        if (!list) return;
        const normalized = String(query || "").trim().toLowerCase();
        let anyVisible = false;

        list.querySelectorAll(".column-group").forEach((group) => {
            let groupVisible = false;
            group.querySelectorAll(".column-row").forEach((row) => {
                const match = !normalized || (row.dataset.name || "").toLowerCase().includes(normalized);
                row.hidden = !match;
                if (match) groupVisible = true;
            });
            group.hidden = !groupVisible;
            if (groupVisible) anyVisible = true;
        });

        const empty = document.getElementById("columnsEmpty");
        if (empty) empty.hidden = anyVisible;
    }

    function setColumnsHint(message) {
        const hint = document.getElementById("columnsHint");
        if (!hint) return;
        if (columnsHintTimer) window.clearTimeout(columnsHintTimer);
        hint.textContent = message;
        hint.classList.add("is-warning");
        columnsHintTimer = window.setTimeout(resetColumnsHint, 2800);
    }

    function resetColumnsHint() {
        const hint = document.getElementById("columnsHint");
        if (columnsHintTimer) {
            window.clearTimeout(columnsHintTimer);
            columnsHintTimer = null;
        }
        if (!hint) return;
        hint.textContent = DEFAULT_COLUMNS_HINT;
        hint.classList.remove("is-warning");
    }

    function applyColumnVisibilityAll() {
        if (!dataTableInstance) return;
        currentHeaders.forEach((name, index) => {
            dataTableInstance.column(index).visible(!hiddenColumnNames.has(name), false);
        });
        dataTableInstance.columns.adjust().draw(false);
        scheduleScrollHint();
    }

    function toggleColumn(index, visible) {
        const name = currentHeaders[index];
        if (!name) return false;

        if (!visible && visibleColumnCount() <= 1) {
            updateColumnUI();
            setColumnsHint("At least one column must stay visible.");
            return false;
        }

        if (visible) hiddenColumnNames.delete(name);
        else hiddenColumnNames.add(name);
        saveHiddenColumns();

        if (dataTableInstance) {
            dataTableInstance.column(index).visible(visible, false);
            dataTableInstance.columns.adjust().draw(false);
            scheduleScrollHint();
        }

        updateColumnUI();
        resetColumnsHint();
        return true;
    }

    function applyPreset(preset) {
        if (!currentHeaders.length) return;

        if (preset === "all") {
            hiddenColumnNames.clear();
            saveHiddenColumns();
            applyColumnVisibilityAll();
            updateColumnUI();
            resetColumnsHint();
            return;
        }

        if (preset === "essentials") {
            const essential = new Set([
                "order id",
                "date",
                "customer name",
                "product details",
                "quantity",
                "total price",
                "payable amount",
                "order status",
            ]);
            const keep = currentHeaders.filter((name) => essential.has(name.toLowerCase()));
            if (keep.length < 2) {
                setColumnsHint("No key columns were found in this sheet.");
                return;
            }
            hiddenColumnNames = new Set(currentHeaders.filter((name) => !essential.has(name.toLowerCase())));
            saveHiddenColumns();
            applyColumnVisibilityAll();
            updateColumnUI();
            resetColumnsHint();
        }
    }

    function openColumnsDialog() {
        const dialog = document.getElementById("columnsDialog");
        if (!dialog || dialog.open) return;
        const search = document.getElementById("columnSearch");
        if (search) search.value = "";
        renderColumnList();
        updateColumnUI();
        resetColumnsHint();

        if (typeof dialog.showModal === "function") dialog.showModal();
        else dialog.setAttribute("open", "");
        document.body.classList.add("dialog-open");

        window.setTimeout(() => {
            if (window.innerWidth >= 640 && search) {
                search.focus();
            } else {
                document.getElementById("columnsClose")?.focus();
            }
        }, 60);
    }

    function closeColumnsDialog() {
        const dialog = document.getElementById("columnsDialog");
        if (!dialog) return;
        if (dialog.open && typeof dialog.close === "function") dialog.close();
        else dialog.removeAttribute("open");
    }

    // ── Confirm sheet ────────────────────────────────────────────────────────

    function askConfirm(options) {
        return new Promise((resolve) => {
            if (confirmResolver) {
                const previous = confirmResolver;
                confirmResolver = null;
                previous(false);
            }

            const dialog = document.getElementById("confirmDialog");
            const icon = document.getElementById("confirmIcon");
            const title = document.getElementById("confirmTitle");
            const message = document.getElementById("confirmMessage");
            const body = document.getElementById("confirmBody");
            const cancelButton = document.getElementById("confirmCancel");
            const okButton = document.getElementById("confirmOk");
            if (!dialog || !icon || !title || !message || !body || !cancelButton || !okButton) {
                resolve(false);
                return;
            }

            confirmResolver = resolve;
            title.textContent = options.title || "Are you sure?";
            message.textContent = options.message || "";
            body.innerHTML = options.body || "";
            icon.className = "confirm-icon" + (options.tone === "danger" ? " is-danger" : "");
            icon.innerHTML = `<i class="bi ${options.icon || "bi-question-circle"}" aria-hidden="true"></i>`;
            cancelButton.textContent = options.cancelLabel || "Cancel";
            okButton.textContent = options.confirmLabel || "Confirm";
            okButton.className = "btn " + (options.tone === "danger" ? "btn-danger" : "btn-primary");
            okButton.disabled = false;

            if (!dialog.open) {
                if (typeof dialog.showModal === "function") dialog.showModal();
                else dialog.setAttribute("open", "");
            }
            window.setTimeout(() => cancelButton.focus(), 30);
        });
    }

    function settleConfirm(value) {
        if (!confirmResolver) return;
        const resolve = confirmResolver;
        confirmResolver = null;
        const dialog = document.getElementById("confirmDialog");
        if (dialog && dialog.open) dialog.close();
        resolve(value);
    }

    // ── Phone normalisation (unchanged product rule) ─────────────────────────

    function normalizePhoneNumber(raw) {
        if (!raw) return { valid: false, number: "", converted: false, error: "Phone number is empty." };

        let cleaned = String(raw).replace(/[^0-9\u09E6-\u09EF]/g, "");
        const hasBengali = /[\u09E6-\u09EF]/.test(cleaned);
        cleaned = cleaned.replace(/[\u09E6-\u09EF]/g, (character) =>
            String(character.charCodeAt(0) - 0x09E6)
        );

        if (cleaned.startsWith("88")) cleaned = cleaned.substring(2);

        if (cleaned.length !== 11) {
            return {
                valid: false,
                number: cleaned,
                converted: hasBengali,
                error: `Phone number must be 11 digits (got ${cleaned.length}).`,
            };
        }
        if (!/^\d{11}$/.test(cleaned)) {
            return { valid: false, number: cleaned, converted: hasBengali, error: "Phone number contains non-numeric characters." };
        }
        return { valid: true, number: cleaned, converted: hasBengali };
    }

    // ── Paste customer message (local, no API) ───────────────────────────────
    // Only the phone is normalised. Name and address are copied verbatim.

    const PHONE_PATTERN = /(?:\+?88[\s-]*)?0?[\s-]*1[3-9](?:[\s\-().]*\d){8}/g;
    const PHONE_TEST = new RegExp(PHONE_PATTERN.source, "i");
    const NAME_LABEL_RE = /^\s*(?:customer\s*name|name|nam|নাম)\s*(?:[:\-–]\s*|\s+|$)/i;
    const ADDRESS_LABEL_RE = /^\s*(?:delivery\s*address|address|adress|add|ঠিকানা)\s*(?:[:\-–]\s*|\s+|$)/i;
    const PHONE_LABEL_RE = /(?:phone|mobile|contact|ফোন|মোবাইল|নাম্বার)/i;
    const PRODUCT_RE = /\b(?:ring|necklace|bracelet|anklet|payel|pendant|earring|chain|set|product|pic|pis|pc|piece|price|total|dc|delivery|discount|tk|taka|amount|qty|quantity)\b/i;

    function toAsciiDigits(text) {
        return String(text || "").replace(/[\u09E6-\u09EF]/g, (character) =>
            String(character.charCodeAt(0) - 0x09E6)
        );
    }

    function findPhoneMatches(asciiText) {
        const matches = [];
        PHONE_PATTERN.lastIndex = 0;
        let match;
        while ((match = PHONE_PATTERN.exec(asciiText)) !== null) {
            const normalized = normalizePhoneNumber(match[0]);
            matches.push({
                raw: match[0],
                index: match.index,
                end: match.index + match[0].length,
                digits: normalized.number,
                valid: normalized.valid,
            });
        }
        return matches;
    }

    function phoneInLine(line) {
        const match = toAsciiDigits(line).match(PHONE_TEST);
        return match ? { index: match.index, end: match.index + match[0].length } : null;
    }

    function trimSeparators(value) {
        return String(value || "")
            .replace(/^[\s,;:،\-–—]+/, "")
            .replace(/[\s,;:،\-–—]+$/, "")
            .trim();
    }

    function isNameLike(line) {
        const text = String(line || "").trim();
        if (!text || text.length > 60 || text.split(/\s+/).length > 6) return false;
        if (PHONE_TEST.test(toAsciiDigits(text))) return false;
        if (NAME_LABEL_RE.test(text) || ADDRESS_LABEL_RE.test(text) || PHONE_LABEL_RE.test(text)) return false;
        if (PRODUCT_RE.test(text) || /\d/.test(text)) return false;
        return true;
    }

    function parseCustomerMessage(message) {
        const raw = String(message || "").trim();
        if (!raw) return { warnings: ["Paste a customer message first."] };

        const ascii = toAsciiDigits(raw);
        const phones = findPhoneMatches(ascii);
        const uniquePhones = [
            ...new Map(phones.filter((phone) => phone.valid).map((phone) => [phone.digits, phone])).values(),
        ];

        if (uniquePhones.length > 1) {
            return {
                multiple: true,
                warnings: ["More than one phone number found. Paste one customer's message at a time."],
            };
        }
        const phone = uniquePhones[0];
        if (!phone) {
            return {
                noPhone: true,
                warnings: ["No valid 11-digit phone number found. Fill the customer details manually."],
            };
        }

        const lines = raw.split(/\r?\n/).map((line) => line.trim());
        const beforePhone = ascii.slice(0, phone.index);
        const phoneLineIndex = (beforePhone.match(/\n/g) || []).length;
        const phoneLineStart = beforePhone.lastIndexOf("\n") + 1;
        const phoneLine = lines[phoneLineIndex] || "";
        const phoneOffset = phone.index - phoneLineStart;
        const phonePrefix = phoneLine.slice(0, phoneOffset).trim();
        const phoneSuffix = trimSeparators(phoneLine.slice(phoneOffset + phone.raw.length));
        const hasAfterPhone = Boolean(phoneSuffix) || lines.slice(phoneLineIndex + 1).some((line) => line.trim());

        const nameLabelIndex = lines.findIndex((line) => NAME_LABEL_RE.test(line));
        const addressLabelIndex = lines.findIndex((line) => ADDRESS_LABEL_RE.test(line));

        let name = "";
        let nameIndex = -1;

        if (nameLabelIndex >= 0) {
            let value = lines[nameLabelIndex].replace(NAME_LABEL_RE, "").trim();
            const phoneLabelAt = value.search(PHONE_LABEL_RE);
            if (phoneLabelAt > 0) value = value.slice(0, phoneLabelAt);
            const phoneHere = phoneInLine(value);
            if (phoneHere) value = value.slice(0, phoneHere.index);
            name = trimSeparators(value);
            nameIndex = nameLabelIndex;
            if (!name) {
                const next = lines[nameLabelIndex + 1] || "";
                if (next && !ADDRESS_LABEL_RE.test(next) && !PHONE_LABEL_RE.test(next) && !phoneInLine(next)) {
                    name = trimSeparators(next);
                    nameIndex = nameLabelIndex + 1;
                }
            }
        }

        if (!name) {
            if (!hasAfterPhone) {
                nameIndex = lines.slice(0, phoneLineIndex).findIndex((line) => isNameLike(line));
                if (nameIndex >= 0) name = trimSeparators(lines[nameIndex]);
            } else if (isNameLike(phonePrefix)) {
                name = trimSeparators(phonePrefix);
                nameIndex = phoneLineIndex;
            } else {
                for (let i = phoneLineIndex - 1; i >= 0; i--) {
                    if (isNameLike(lines[i])) {
                        name = trimSeparators(lines[i]);
                        nameIndex = i;
                        break;
                    }
                }
            }
        }

        let address = "";
        if (addressLabelIndex >= 0) {
            const parts = [];
            let value = lines[addressLabelIndex].replace(ADDRESS_LABEL_RE, "").trim();
            const phoneLabelAt = value.search(PHONE_LABEL_RE);
            if (phoneLabelAt > 0) value = value.slice(0, phoneLabelAt);
            const phoneHere = phoneInLine(value);
            if (phoneHere) value = value.slice(0, phoneHere.index);
            value = trimSeparators(value);
            if (value) parts.push(value);
            for (let i = addressLabelIndex + 1; i < lines.length; i++) {
                if (i === phoneLineIndex) break;
                if (!lines[i] || PHONE_LABEL_RE.test(lines[i]) || phoneInLine(lines[i])) break;
                parts.push(lines[i]);
            }
            address = parts.join(", ");
        } else if (phoneSuffix) {
            const parts = [phoneSuffix];
            for (let i = phoneLineIndex + 1; i < lines.length; i++) {
                if (!lines[i] || PHONE_LABEL_RE.test(lines[i]) || phoneInLine(lines[i])) break;
                parts.push(lines[i]);
            }
            address = parts.filter(Boolean).join(", ");
        } else if (phoneLineIndex < lines.length - 1) {
            const parts = [];
            for (let i = phoneLineIndex + 1; i < lines.length; i++) {
                if (!lines[i] || PHONE_LABEL_RE.test(lines[i]) || phoneInLine(lines[i])) break;
                parts.push(lines[i]);
            }
            address = parts.join(", ");
        } else {
            const start = nameIndex >= 0 ? nameIndex + 1 : 0;
            const parts = [];
            for (let i = start; i < phoneLineIndex; i++) {
                if (!lines[i] || phoneInLine(lines[i])) continue;
                parts.push(lines[i]);
            }
            address = parts.join(", ");
        }

        return { name, address, phone: phone.digits, warnings: [] };
    }

    function clearPasteCustomerStatus() {
        const status = document.getElementById("pasteCustomerStatus");
        if (!status) return;
        status.hidden = true;
        status.className = "paste-customer-status";
        status.textContent = "";
    }

    function showPasteCustomerStatus(message, tone) {
        const status = document.getElementById("pasteCustomerStatus");
        if (!status) return;
        status.hidden = false;
        status.className = `paste-customer-status is-${tone}`;
        status.innerHTML = `<i class="bi ${tone === "success" ? "bi-check2" : "bi-exclamation-circle"}" aria-hidden="true"></i><span></span>`;
        const text = status.querySelector("span");
        if (text) text.textContent = message;
    }

    function fillCustomerField(id, value, label, warnings) {
        const input = document.getElementById(id);
        if (!input) return;
        if (!value) {
            warnings.push(`${label} not found. Fill it in.`);
            return;
        }
        if (input.value.trim()) {
            if (input.value.trim() !== value) warnings.push(`${label} already has text; kept it.`);
            return;
        }
        input.value = value;
        input.dispatchEvent(new Event("input", { bubbles: true }));
    }

    function extractCustomerFromPaste() {
        const input = document.getElementById("customerPaste");
        const message = input ? input.value.trim() : "";
        if (!message) {
            showPasteCustomerStatus("Paste a customer message first.", "warning");
            input?.focus();
            return;
        }

        const result = parseCustomerMessage(message);
        if (result.multiple || result.noPhone) {
            showPasteCustomerStatus(result.warnings.join(" "), "warning");
            return;
        }

        const warnings = [];
        fillCustomerField("customerName", result.name, "Name", warnings);
        fillCustomerField("customerAddress", result.address, "Address", warnings);
        fillCustomerField("customerContact", result.phone, "Phone", warnings);
        validateContactField();

        if (warnings.length) {
            showPasteCustomerStatus(warnings.join(" "), "warning");
        } else {
            showPasteCustomerStatus("Customer details filled. Review before saving.", "success");
        }
    }

    function clearCustomerPaste() {
        const input = document.getElementById("customerPaste");
        if (input) input.value = "";
        clearPasteCustomerStatus();
        input?.focus();
    }

    function clearContactState() {
        const input = document.getElementById("customerContact");
        const hint = document.getElementById("contactValidationHint");
        if (input) {
            input.classList.remove("contact-valid", "contact-invalid");
            input.removeAttribute("aria-invalid");
        }
        if (hint) {
            hint.className = "contact-validation-hint";
            hint.innerHTML = "";
        }
    }

    function setContactError(message) {
        const input = document.getElementById("customerContact");
        const hint = document.getElementById("contactValidationHint");
        if (input) {
            input.classList.add("contact-invalid");
            input.classList.remove("contact-valid");
            input.setAttribute("aria-invalid", "true");
        }
        if (hint) {
            hint.className = "contact-validation-hint is-visible";
            hint.innerHTML = '<i class="bi bi-exclamation-circle" aria-hidden="true"></i><span></span>';
            hint.querySelector("span").textContent = message;
        }
    }

    function validateContactField() {
        const input = document.getElementById("customerContact");
        const hint = document.getElementById("contactValidationHint");
        if (!input || !hint) return;

        const raw = input.value.trim();
        if (!raw) {
            if (input.classList.contains("contact-invalid") || input.getAttribute("aria-invalid") === "true") {
                setContactError("Contact number is required.");
            } else {
                clearContactState();
            }
            return;
        }

        const result = normalizePhoneNumber(raw);
        if (result.valid) {
            if (result.converted) input.value = result.number;
            input.classList.add("contact-valid");
            input.classList.remove("contact-invalid");
            input.removeAttribute("aria-invalid");
            hint.className = "contact-validation-hint is-visible is-valid";
            hint.innerHTML = '<i class="bi bi-check2" aria-hidden="true"></i><span></span>';
            hint.querySelector("span").textContent = "11-digit number accepted";
        } else {
            setContactError(result.error);
        }
    }

    // ── Field errors ─────────────────────────────────────────────────────────

    function setFieldError(id, message) {
        const element = document.getElementById(id);
        if (!element) return;
        element.classList.add("field-invalid");
        element.setAttribute("aria-invalid", "true");
        const error = document.getElementById(`error_${id}`);
        if (error) {
            error.hidden = false;
            const label = error.querySelector("span");
            if (label) label.textContent = message;
        }
    }

    function clearFieldError(id) {
        const element = document.getElementById(id);
        if (!element) return;
        element.classList.remove("field-invalid");
        element.removeAttribute("aria-invalid");
        const error = document.getElementById(`error_${id}`);
        if (error) {
            error.hidden = true;
            const label = error.querySelector("span");
            if (label) label.textContent = "";
        }
    }

    function clearAllFieldErrors() {
        REQUIRED_FIELDS.forEach((field) => clearFieldError(field.id));
        clearContactState();
    }

    // ── Product lines ────────────────────────────────────────────────────────

    function buildProductOptions() {
        let html = '<option value="">— Select a product —</option>';
        productsList.forEach((product) => {
            const safe = escapeHtml(product);
            html += `<option value="${safe}">${safe}</option>`;
        });
        return html;
    }

    function extractPriceFromProductDetails(productDetailsText) {
        if (!productDetailsText) return "";
        const text = String(productDetailsText).replace(/\u00A0/g, " ").trim();
        const markerMatch = text.match(/(?:--|–|—)\s*([0-9][0-9,]*(?:\.[0-9]+)?)\s*(?:৳|tk|taka)?\b/i);
        if (markerMatch) return markerMatch[1];
        const tailNumberMatch = text.match(/([0-9][0-9,]*(?:\.[0-9]+)?)\s*(?:৳|tk|taka)?\s*$/i);
        if (tailNumberMatch) return tailNumberMatch[1];
        return "";
    }

    function getSelectedProductText(selectEl) {
        try {
            if (window.jQuery && selectEl && window.jQuery(selectEl).data("select2")) {
                const data = window.jQuery(selectEl).select2("data");
                if (Array.isArray(data) && data[0] && typeof data[0].text === "string") {
                    return data[0].text;
                }
            }
        } catch (error) {
            console.warn("[Sales Raw] Could not read the Select2 value.", error);
        }
        const option = selectEl && selectEl.selectedIndex >= 0 ? selectEl.options[selectEl.selectedIndex] : null;
        return option && option.text ? option.text : (selectEl ? selectEl.value : "");
    }

    function updateProductRowPrice(rowEl) {
        if (!rowEl) return;
        const select = rowEl.querySelector(".product-select");
        const qtyInput = rowEl.querySelector(".product-qty");
        const priceInput = rowEl.querySelector(".product-price");
        if (!select || !qtyInput || !priceInput) return;

        const quantity = Math.max(0, parseInt(qtyInput.value, 10) || 0);
        const unitPrice = parseAmount(extractPriceFromProductDetails(getSelectedProductText(select)));
        const lineTotal = unitPrice * quantity;
        priceInput.value = lineTotal > 0 ? formatNumber(lineTotal) : "";
    }

    function updateTotalProductsPrice() {
        let sum = 0;
        $$("#productList .product-price").forEach((input) => {
            sum += parseAmount(input.value);
        });
        const totalEl = document.getElementById("TotalPrice");
        if (totalEl) totalEl.value = formatNumber(sum);
        updatePayableAmount();
    }

    function updatePayableAmount() {
        const total = parseAmount(document.getElementById("TotalPrice")?.value);
        const charge = parseAmount(document.getElementById("deliveryCharge")?.value);
        const discount = parseAmount(document.getElementById("discountedPrice")?.value);
        const payable = total + charge - discount;
        const payableEl = document.getElementById("payableAmount");
        if (payableEl) payableEl.value = formatNumber(payable);
        updateOrderSummary();
    }

    function updateDeliveryChargeDisplay() {
        const platformEl = document.getElementById("deliveryPlatform");
        const chargeEl = document.getElementById("deliveryCharge");
        if (!platformEl || !chargeEl) return;
        const platform = platformEl.value;
        if (!platform) {
            chargeEl.value = "";
        } else if (Object.prototype.hasOwnProperty.call(DELIVERY_CHARGES, platform)) {
            chargeEl.value = formatNumber(DELIVERY_CHARGES[platform]);
        } else {
            chargeEl.value = "";
        }
        updatePayableAmount();
    }

    function updateOrderSummary() {
        const summary = document.getElementById("orderSummary");
        if (!summary) return;
        const count = $$("#productList .product-row").length;
        const payable = parseAmount(document.getElementById("payableAmount")?.value);
        summary.innerHTML =
            `${count} product${count === 1 ? "" : "s"} · Payable ` +
            `<span class="money">৳ ${formatNumber(payable)}</span>`;
    }

    function renumberProductBadges() {
        $$("#productList .product-index span").forEach((badge, index) => {
            badge.textContent = String(index + 1).padStart(2, "0");
        });
    }

    function clearProductRowError(rowEl) {
        if (!rowEl) return;
        const select = rowEl.querySelector(".product-select");
        if (select) {
            select.classList.remove("field-invalid");
            select.removeAttribute("aria-invalid");
        }
        const error = rowEl.querySelector(".product-field-select .field-error");
        if (error) error.hidden = true;
    }

    function setProductRowError(rowEl, message) {
        if (!rowEl) return;
        const select = rowEl.querySelector(".product-select");
        if (select) {
            select.classList.add("field-invalid");
            select.setAttribute("aria-invalid", "true");
        }
        const error = rowEl.querySelector(".product-field-select .field-error");
        if (error) {
            error.hidden = false;
            const label = error.querySelector("span");
            if (label) label.textContent = message;
        }
    }

    function initProductSelect(rowEl) {
        const select = rowEl.querySelector(".product-select");
        if (!select) return;

        if (window.jQuery && window.jQuery.fn && window.jQuery.fn.select2) {
            const $select = window.jQuery(select);
            $select.select2({
                theme: "bootstrap-5",
                width: "100%",
                placeholder: "— Search product —",
                allowClear: true,
                dropdownParent: window.jQuery("#insertOrderModal"),
            });
            $select.on("select2:select select2:clear", () => {
                clearProductRowError(rowEl);
                updateProductRowPrice(rowEl);
                updateTotalProductsPrice();
            });
        }

        select.addEventListener("change", () => {
            clearProductRowError(rowEl);
            updateProductRowPrice(rowEl);
            updateTotalProductsPrice();
        });
    }

    function addProductRow() {
        productRowCounter++;
        const index = productRowCounter;
        const list = document.getElementById("productList");
        if (!list) return;

        const ordinal = String(list.children.length + 1).padStart(2, "0");
        const row = document.createElement("div");
        row.className = "product-row";
        row.id = `productRow_${index}`;
        row.innerHTML =
            `<div class="product-row-top">` +
            `<div class="product-index" aria-hidden="true"><span>${ordinal}</span></div>` +
            `<div class="product-field product-field-select">` +
            `<label class="form-label" for="productSelect_${index}">Product</label>` +
            `<select class="form-select product-select" id="productSelect_${index}" required>${buildProductOptions()}</select>` +
            `<p class="field-error" hidden><i class="bi bi-exclamation-circle" aria-hidden="true"></i><span></span></p>` +
            `</div>` +
            `<button type="button" class="remove-product-btn" data-row-id="productRow_${index}" aria-label="Remove product line"><i class="bi bi-x-lg" aria-hidden="true"></i></button>` +
            `</div>` +
            `<div class="product-row-bottom">` +
            `<div class="product-field product-field-qty">` +
            `<label class="form-label" for="productQty_${index}">Qty</label>` +
            `<div class="qty-stepper">` +
            `<button type="button" class="qty-btn qty-minus" aria-label="Decrease quantity"><i class="bi bi-dash" aria-hidden="true"></i></button>` +
            `<input type="number" class="product-qty" id="productQty_${index}" min="1" step="1" value="1" required>` +
            `<button type="button" class="qty-btn qty-plus" aria-label="Increase quantity"><i class="bi bi-plus" aria-hidden="true"></i></button>` +
            `</div>` +
            `</div>` +
            `<div class="product-field product-field-price">` +
            `<div class="field-label-row"><label class="form-label" for="productPrice_${index}">Line total</label><span class="auto-note">auto</span></div>` +
            `<input type="text" class="form-control product-price" id="productPrice_${index}" value="" readonly tabindex="-1">` +
            `</div>` +
            `</div>`;

        list.appendChild(row);
        renumberProductBadges();
        initProductSelect(row);
        updateProductRowPrice(row);
        updateTotalProductsPrice();
        updateOrderSummary();
    }

    function removeProductRow(rowId) {
        const list = document.getElementById("productList");
        const row = document.getElementById(rowId);
        if (!list || !row) return;
        if (list.children.length <= 1) {
            notify("At least one product line is required.", "warning");
            return;
        }
        const select = row.querySelector(".product-select");
        if (window.jQuery && select && window.jQuery(select).data("select2")) {
            try {
                window.jQuery(select).select2("destroy");
            } catch (error) {
                console.warn("[Sales Raw] Could not destroy Select2.", error);
            }
        }
        row.remove();
        renumberProductBadges();
        updateTotalProductsPrice();
        updateOrderSummary();
    }

    // ── Insert Order lifecycle ───────────────────────────────────────────────

    function isFormDirty() {
        const name = document.getElementById("customerName")?.value.trim();
        const contact = document.getElementById("customerContact")?.value.trim();
        const address = document.getElementById("customerAddress")?.value.trim();
        if (name || contact || address) return true;

        if (document.getElementById("deliveryPlatform")?.value) return true;
        if (document.getElementById("salesBy")?.value) return true;
        if (parseAmount(document.getElementById("discountedPrice")?.value) !== 0) return true;

        return $$("#productList .product-select").some((select) => select.value);
    }

    async function loadProducts() {
        if (productsList.length > 0) return true;
        try {
            const data = await api.fetchProducts();
            productsList = Array.isArray(data.products) ? data.products.filter(Boolean) : [];
            return productsList.length > 0;
        } catch (error) {
            console.error("[Sales Raw] Failed to load products.", error);
            return false;
        }
    }

    function clearOrderSuccess() {
        const success = document.getElementById("orderSuccess");
        const text = document.getElementById("orderSuccessText");
        if (success) success.hidden = true;
        if (text) text.textContent = "";
    }

    function showOrderSuccess(data) {
        const success = document.getElementById("orderSuccess");
        const text = document.getElementById("orderSuccessText");
        if (!success || !text) return;

        const rows = Number(data && data.rows_inserted) || 1;
        const parts = [];
        if (data && data.sl_no !== undefined && data.sl_no !== null) {
            parts.push(`SL #${data.sl_no}`);
        }
        parts.push(`${rows} row${rows === 1 ? "" : "s"} written`);
        parts.push("Ready for the next order");
        text.textContent = parts.join(" · ");
        success.hidden = false;

        const body = document.querySelector("#insertOrderModal .modal-body");
        if (body) {
            body.scrollTo({ top: 0, behavior: prefersReducedMotion() ? "auto" : "smooth" });
        }
    }

    async function openInsertOrderModal() {
        if (isSubmitting) return;
        const button = document.getElementById("btnInsert");
        if (!button) return;

        const originalHTML = button.innerHTML;
        button.disabled = true;
        button.innerHTML = '<span class="spinner-border" aria-hidden="true"></span><span class="btn-label">Loading products…</span>';

        try {
            const loaded = await loadProducts();
            if (!loaded) {
                notify("Could not load the product list. Try again.", "danger");
                return;
            }
            clearOrderSuccess();
            resetInsertForm();
            const modalEl = document.getElementById("insertOrderModal");
            if (!modalEl || typeof bootstrap === "undefined") {
                throw new Error("The order dialog could not be opened.");
            }
            bootstrap.Modal.getOrCreateInstance(modalEl).show();
        } catch (error) {
            console.error("[Sales Raw] Could not open the order form.", error);
            notify(`Could not open the order form: ${error.message}`, "danger");
        } finally {
            button.disabled = false;
            button.innerHTML = originalHTML;
        }
    }

    function resetInsertForm(options = {}) {
        const form = document.getElementById("insertOrderForm");
        const list = document.getElementById("productList");
        if (!form || !list) return;

        $$(".product-select", list).forEach((select) => {
            if (window.jQuery && window.jQuery(select).data("select2")) {
                try {
                    window.jQuery(select).select2("destroy");
                } catch (error) {
                    console.warn("[Sales Raw] Could not destroy Select2.", error);
                }
            }
        });

        form.reset();
        list.innerHTML = "";
        productRowCounter = 0;
        clearAllFieldErrors();
        clearPasteCustomerStatus();
        toggleSalesByManager(false);
        renderSalesBySelect("");

        const dateEl = document.getElementById("orderDate");
        if (dateEl) dateEl.value = common.formatDateForInput(common.getToday());

        const typeEl = document.getElementById("customerType");
        if (typeEl) typeEl.value = "Regular";

        const chargeEl = document.getElementById("deliveryCharge");
        if (chargeEl) chargeEl.value = "";
        const totalEl = document.getElementById("TotalPrice");
        if (totalEl) totalEl.value = "0";
        const discountEl = document.getElementById("discountedPrice");
        if (discountEl) discountEl.value = "0";
        const payableEl = document.getElementById("payableAmount");
        if (payableEl) payableEl.value = "0";

        if (!options.keepSuccess) clearOrderSuccess();

        addProductRow();
        updateTotalProductsPrice();
        updateOrderSummary();

        const body = document.querySelector("#insertOrderModal .modal-body");
        if (body) body.scrollTop = 0;
    }

    function setSubmitting(value) {
        isSubmitting = value;
        const button = document.getElementById("btnSubmitOrder");
        const modalEl = document.getElementById("insertOrderModal");
        if (button) {
            if (!submitButtonHTML) submitButtonHTML = button.innerHTML;
            button.disabled = value;
            button.innerHTML = value
                ? '<span class="spinner-border" aria-hidden="true"></span><span>Submitting…</span>'
                : submitButtonHTML;
        }
        if (modalEl) {
            const content = modalEl.querySelector(".modal-content");
            if (content) content.classList.toggle("is-submitting", value);
            modalEl.querySelectorAll('[data-bs-dismiss="modal"]').forEach((closeButton) => {
                closeButton.disabled = value;
            });
        }
        const addButton = document.getElementById("btnAddProduct");
        if (addButton) addButton.disabled = value;
    }

    async function submitInsertOrder() {
        if (isSubmitting) return;
        clearAllFieldErrors();

        const dateEl = document.getElementById("orderDate");
        const nameEl = document.getElementById("customerName");
        const contactEl = document.getElementById("customerContact");
        const addressEl = document.getElementById("customerAddress");
        const typeEl = document.getElementById("customerType");
        const platformEl = document.getElementById("deliveryPlatform");
        const salesByEl = document.getElementById("salesBy");
        const discountEl = document.getElementById("discountedPrice");
        const payableEl = document.getElementById("payableAmount");
        if (!dateEl || !nameEl || !contactEl || !addressEl || !typeEl || !platformEl || !salesByEl || !discountEl || !payableEl) {
            notify("The order form is incomplete. Refresh the page and try again.", "danger");
            return;
        }

        const values = {
            orderDate: dateEl.value,
            customerName: nameEl.value.trim(),
            customerContact: contactEl.value.trim(),
            customerAddress: addressEl.value.trim(),
            deliveryPlatform: platformEl.value,
            salesBy: salesByEl.value,
        };

        const missing = REQUIRED_FIELDS.filter((field) => !String(values[field.id] || "").trim());
        if (!values.customerContact) {
            missing.push({ id: "customerContact", label: "Contact number" });
        }
        if (missing.length) {
            missing.forEach((field) => {
                if (field.id === "customerContact") {
                    setContactError("Contact number is required.");
                } else {
                    setFieldError(field.id, "This field is required.");
                }
            });
            const first = document.getElementById(missing[0].id);
            if (first) first.focus();
            return;
        }

        validateContactField();
        const phoneResult = normalizePhoneNumber(values.customerContact);
        if (!phoneResult.valid) {
            setContactError(phoneResult.error);
            contactEl.focus();
            return;
        }

        const rows = $$("#productList .product-row");
        if (!rows.length) {
            notify("Add at least one product line.", "warning");
            addProductRow();
            return;
        }

        const products = [];
        let firstInvalid = null;
        rows.forEach((row) => {
            const select = row.querySelector(".product-select");
            const qtyInput = row.querySelector(".product-qty");
            const priceInput = row.querySelector(".product-price");
            const product = select ? select.value.trim() : "";
            const quantity = qtyInput ? parseInt(qtyInput.value, 10) : 0;
            let valid = true;

            if (!product) {
                setProductRowError(row, "Choose a product.");
                valid = false;
                firstInvalid = firstInvalid || select;
            } else {
                clearProductRowError(row);
            }

            if (!quantity || quantity < 1) {
                if (qtyInput) {
                    qtyInput.classList.add("field-invalid");
                    qtyInput.setAttribute("aria-invalid", "true");
                }
                valid = false;
                firstInvalid = firstInvalid || qtyInput;
            } else if (qtyInput) {
                qtyInput.classList.remove("field-invalid");
                qtyInput.removeAttribute("aria-invalid");
            }

            if (valid) {
                const parsed = parseProductDetails(product);
                products.push({
                    product_details: product,
                    quantity,
                    name: parsed.name,
                    lineTotal: parseAmount(priceInput ? priceInput.value : 0),
                });
            }
        });

        if (products.length !== rows.length || products.length === 0) {
            notify("Please complete every product line before posting.", "warning");
            if (firstInvalid) firstInvalid.focus();
            return;
        }

        const discounted = parseAmount(discountEl.value);
        const payable = parseAmount(payableEl.value);

        const recapRows = products.map((product, index) => (
            `<div class="recap-product">` +
            `<span class="idx">${String(index + 1).padStart(2, "0")}</span>` +
            `<span class="name">${escapeHtml(product.name)}</span>` +
            `<span class="qty">× ${product.quantity}</span>` +
            `<span class="amount">৳ ${formatNumber(product.lineTotal)}</span>` +
            `</div>`
        )).join("");

        const recapBody =
            `<dl class="recap-grid">` +
            `<div><dt>Customer</dt><dd>${escapeHtml(values.customerName)}</dd></div>` +
            `<div><dt>Phone</dt><dd>${escapeHtml(phoneResult.number)}</dd></div>` +
            `<div><dt>Platform</dt><dd>${escapeHtml(values.deliveryPlatform)}</dd></div>` +
            `<div><dt>Payable</dt><dd class="money">৳ ${formatNumber(payable)}</dd></div>` +
            `</dl>` +
            `<div class="recap-products">${recapRows}</div>` +
            `<p class="confirm-note">This appends new rows to Sales Raw. Product IDs, prices, and status are filled by the sheet formulas.</p>`;

        const confirmed = await askConfirm({
            title: "Post this order?",
            message: "Review the recap before writing to the live sheet.",
            body: recapBody,
            confirmLabel: "Post order",
            cancelLabel: "Review",
            tone: "primary",
            icon: "bi-arrow-up-right",
        });
        if (!confirmed) {
            document.getElementById("btnSubmitOrder")?.focus();
            return;
        }

        const dateObject = common.parseDateFromInput(values.orderDate);
        const formattedDate = common.formatDateForSheet(dateObject);

        const payload = {
            date: formattedDate,
            customer_name: values.customerName,
            customer_contact: phoneResult.number,
            customer_address: values.customerAddress,
            customer_type: typeEl.value,
            products: products.map((product) => ({
                product_details: product.product_details,
                quantity: product.quantity,
            })),
            sales: {
                discounted_price: discounted,
                total_price: payable,
                delivery_platform: values.deliveryPlatform,
                sales_by: values.salesBy,
            },
        };

        setSubmitting(true);
        try {
            const data = await api.insertOrder(payload);
            orderInsertedDuringSession = true;

            try {
                resetInsertForm({ keepSuccess: true });
                showOrderSuccess(data);
            } catch (uiError) {
                console.error("[Sales Raw] Order posted, but the form could not be reset.", uiError);
            }

            notify(data.message || "Order posted to Sales Raw.", "success", {
                icon: "bi-check2-circle",
                className: "toast-stamp",
            });
        } catch (error) {
            console.error("[Sales Raw] Insert failed.", error);
            notify(`Failed to insert order: ${error.message}`, "danger");
        } finally {
            setSubmitting(false);
        }
    }

    // ── Navigation ───────────────────────────────────────────────────────────

    async function setupNavigation() {
        try {
            const data = await api.fetchSheets();
            ui.populateSidebar(data.sheets || []);
            ui.setActiveSheet(SHEET_NAME);
        } catch (error) {
            console.error("[Sales Raw] Failed to load navigation.", error);
            const nav = document.getElementById("sheetList");
            if (nav) {
                nav.innerHTML = "";
                const retry = document.createElement("a");
                retry.className = "nav-link";
                retry.href = "#";
                retry.innerHTML = '<span class="nav-code" aria-hidden="true">!</span><span class="nav-label">Retry navigation</span>';
                retry.addEventListener("click", (event) => {
                    event.preventDefault();
                    setupNavigation();
                });
                nav.appendChild(retry);
            }
            notify("Could not load the navigation. Try again.", "danger");
        }
    }

    // ── Events ───────────────────────────────────────────────────────────────

    function clearSearch() {
        const searchInput = document.getElementById("tableSearch");
        if (!searchInput) return;
        searchInput.value = "";
        currentSearch = "";
        updateSearchBoxState();
        if (dataTableInstance) dataTableInstance.search("").draw();
        searchInput.focus();
    }

    function onPagingClick(event) {
        const button = event.target.closest("button[data-page]");
        if (!button || button.disabled || !dataTableInstance) return;
        const value = button.dataset.page;
        const info = dataTableInstance.page.info();

        if (value === "first") dataTableInstance.page(0);
        else if (value === "prev") dataTableInstance.page(Math.max(0, info.page - 1));
        else if (value === "next") dataTableInstance.page(Math.min(info.pages - 1, info.page + 1));
        else if (value === "last") dataTableInstance.page(info.pages - 1);
        else dataTableInstance.page(Number(value));

        dataTableInstance.draw(false);
    }

    function isTypingTarget(target) {
        if (!target) return false;
        const tag = target.tagName;
        return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
    }

    function onDocumentKeydown(event) {
        if (event.key === "/" && !isTypingTarget(event.target)) {
            if (document.querySelector(".modal.show") || document.querySelector("dialog[open]")) return;
            const searchInput = document.getElementById("tableSearch");
            if (!searchInput || searchInput.disabled) return;
            event.preventDefault();
            searchInput.focus();
            return;
        }

        if (event.key === "Escape" && event.target === document.getElementById("tableSearch")) {
            const searchInput = document.getElementById("tableSearch");
            if (searchInput && searchInput.value) {
                event.preventDefault();
                clearSearch();
            }
        }
    }

    function bindEvents() {
        document.getElementById("btnRefresh")?.addEventListener("click", () => loadData());
        document.getElementById("btnColumns")?.addEventListener("click", openColumnsDialog);
        document.getElementById("btnShowAll")?.addEventListener("click", () => applyPreset("all"));
        document.getElementById("btnInsert")?.addEventListener("click", openInsertOrderModal);

        const lengthSelect = document.getElementById("tableLength");
        lengthSelect?.addEventListener("change", () => {
            currentPageLength = parseInt(lengthSelect.value, 10) || DEFAULT_PAGE_LENGTH;
            if (dataTableInstance) dataTableInstance.page.len(currentPageLength).draw();
        });

        const searchInput = document.getElementById("tableSearch");
        if (searchInput && window.innerWidth < 576) {
            searchInput.placeholder = "Search orders…";
        }
        const debouncedSearch = common.debounce(() => {
            if (dataTableInstance) dataTableInstance.search(currentSearch).draw();
        }, 180);
        searchInput?.addEventListener("input", () => {
            currentSearch = searchInput.value.trim();
            updateSearchBoxState();
            debouncedSearch();
        });
        document.getElementById("searchClear")?.addEventListener("click", clearSearch);
        document.getElementById("tablePaging")?.addEventListener("click", onPagingClick);
        document.getElementById("tableScroll")?.addEventListener("scroll", updateScrollHint, { passive: true });
        window.addEventListener("resize", updateScrollHint);
        document.addEventListener("keydown", onDocumentKeydown);

        // Column drawer
        document.getElementById("columnsClose")?.addEventListener("click", closeColumnsDialog);
        document.getElementById("columnsReset")?.addEventListener("click", () => applyPreset("all"));
        document.getElementById("columnsDialog")?.addEventListener("click", (event) => {
            if (event.target === event.currentTarget) closeColumnsDialog();
        });
        document.getElementById("columnsDialog")?.addEventListener("close", () => {
            document.body.classList.remove("dialog-open");
            resetColumnsHint();
            document.getElementById("btnColumns")?.focus();
        });
        document.getElementById("columnSearch")?.addEventListener("input", (event) => {
            filterColumnList(event.target.value);
        });
        $$(".columns-presets .preset-btn").forEach((button) => {
            button.addEventListener("click", () => applyPreset(button.dataset.preset));
        });
        document.getElementById("columnsList")?.addEventListener("change", (event) => {
            const input = event.target.closest("input[data-column-index]");
            if (!input) return;
            const accepted = toggleColumn(Number(input.dataset.columnIndex), input.checked);
            if (!accepted) input.checked = !input.checked;
        });

        // Order form
        document.getElementById("btnAddProduct")?.addEventListener("click", addProductRow);
        document.getElementById("productList")?.addEventListener("click", (event) => {
            const removeButton = event.target.closest(".remove-product-btn");
            if (removeButton) {
                removeProductRow(removeButton.dataset.rowId);
                return;
            }
            const stepButton = event.target.closest(".qty-btn");
            if (stepButton) {
                const row = stepButton.closest(".product-row");
                const input = row?.querySelector(".product-qty");
                if (!row || !input) return;
                const direction = stepButton.classList.contains("qty-plus") ? 1 : -1;
                const next = Math.max(1, (parseInt(input.value, 10) || 1) + direction);
                input.value = String(next);
                input.classList.remove("field-invalid");
                updateProductRowPrice(row);
                updateTotalProductsPrice();
            }
        });
        document.getElementById("productList")?.addEventListener("input", (event) => {
            if (!event.target.classList.contains("product-qty")) return;
            const row = event.target.closest(".product-row");
            if (!row) return;
            event.target.classList.remove("field-invalid");
            event.target.removeAttribute("aria-invalid");
            updateProductRowPrice(row);
            updateTotalProductsPrice();
        });
        document.getElementById("productList")?.addEventListener("focusout", (event) => {
            if (!event.target.classList.contains("product-qty")) return;
            const value = parseInt(event.target.value, 10);
            if (!value || value < 1) event.target.value = "1";
            event.target.classList.remove("field-invalid");
            event.target.removeAttribute("aria-invalid");
            const row = event.target.closest(".product-row");
            if (row) {
                updateProductRowPrice(row);
                updateTotalProductsPrice();
            }
        });

        REQUIRED_FIELDS.forEach((field) => {
            const element = document.getElementById(field.id);
            if (!element) return;
            const clear = () => clearFieldError(field.id);
            element.addEventListener("input", clear);
            element.addEventListener("change", clear);
        });

        document.getElementById("deliveryPlatform")?.addEventListener("change", updateDeliveryChargeDisplay);
        document.getElementById("discountedPrice")?.addEventListener("input", updatePayableAmount);
        document.getElementById("discountedPrice")?.addEventListener("change", updatePayableAmount);

        const contactInput = document.getElementById("customerContact");
        contactInput?.addEventListener("input", validateContactField);
        contactInput?.addEventListener("blur", validateContactField);
        document.getElementById("btnExtractCustomer")?.addEventListener("click", extractCustomerFromPaste);
        document.getElementById("btnClearPaste")?.addEventListener("click", clearCustomerPaste);

        // Sales-by list editor
        document.getElementById("btnManageSalesBy")?.addEventListener("click", () => toggleSalesByManager());
        document.getElementById("btnCloseSalesByManager")?.addEventListener("click", () => {
            toggleSalesByManager(false);
            document.getElementById("salesBy")?.focus();
        });
        document.getElementById("btnAddSalesBy")?.addEventListener("click", addSalesperson);
        const salesByNewInput = document.getElementById("salesByNewInput");
        salesByNewInput?.addEventListener("input", clearSalesByManagerError);
        salesByNewInput?.addEventListener("keydown", (event) => {
            if (event.key === "Enter") {
                event.preventDefault();
                addSalesperson();
            } else if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                toggleSalesByManager(false);
                document.getElementById("btnManageSalesBy")?.focus();
            }
        });
        const salesByListEl = document.getElementById("salesByList");
        salesByListEl?.addEventListener("click", (event) => {
            const editBtn = event.target.closest(".salesperson-edit-btn");
            if (editBtn) {
                startEditSalesperson(Number(editBtn.dataset.index));
                return;
            }
            const deleteBtn = event.target.closest(".salesperson-delete-btn");
            if (deleteBtn) {
                deleteSalesperson(Number(deleteBtn.dataset.index));
                return;
            }
            const saveBtn = event.target.closest(".salesperson-save-btn");
            if (saveBtn) {
                saveEditSalesperson(Number(saveBtn.dataset.index));
                return;
            }
            const cancelBtn = event.target.closest(".salesperson-cancel-btn");
            if (cancelBtn) {
                cancelEditSalesperson();
            }
        });
        salesByListEl?.addEventListener("input", (event) => {
            if (event.target.classList.contains("salesperson-edit-input")) {
                clearSalesByManagerError();
            }
        });
        salesByListEl?.addEventListener("keydown", (event) => {
            if (!event.target.classList.contains("salesperson-edit-input")) return;
            if (event.key === "Enter") {
                event.preventDefault();
                saveEditSalesperson(Number(event.target.dataset.index));
            } else if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                cancelEditSalesperson();
            }
        });
        document.getElementById("salesByManager")?.addEventListener("keydown", (event) => {
            if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                toggleSalesByManager(false);
                document.getElementById("btnManageSalesBy")?.focus();
            }
        });

        const form = document.getElementById("insertOrderForm");
        form?.addEventListener("submit", (event) => {
            event.preventDefault();
            submitInsertOrder();
        });
        document.getElementById("btnSubmitOrder")?.addEventListener("click", (event) => {
            event.preventDefault();
            submitInsertOrder();
        });
        document.getElementById("btnDismissSuccess")?.addEventListener("click", clearOrderSuccess);

        const modalEl = document.getElementById("insertOrderModal");
        modalEl?.addEventListener("shown.bs.modal", () => {
            if (window.innerWidth >= 992) document.getElementById("customerName")?.focus();
        });
        modalEl?.addEventListener("hide.bs.modal", (event) => {
            if (allowModalClose) return;
            if (isSubmitting) {
                event.preventDefault();
                notify("The order is still being posted. Give it a second.", "info");
                return;
            }
            if (!isFormDirty()) return;
            event.preventDefault();
            askConfirm({
                title: "Discard this order?",
                message: "Your entries will be lost. Nothing has been written to the sheet yet.",
                body: "",
                confirmLabel: "Discard",
                cancelLabel: "Keep editing",
                tone: "danger",
                icon: "bi-exclamation-triangle",
            }).then((discard) => {
                if (!discard) return;
                allowModalClose = true;
                if (modalEl && typeof bootstrap !== "undefined") {
                    bootstrap.Modal.getOrCreateInstance(modalEl).hide();
                }
            });
        });
        modalEl?.addEventListener("hidden.bs.modal", () => {
            allowModalClose = false;
            if (orderInsertedDuringSession) {
                orderInsertedDuringSession = false;
                loadData();
            }
        });

        // Confirm sheet
        document.getElementById("confirmOk")?.addEventListener("click", () => settleConfirm(true));
        document.getElementById("confirmCancel")?.addEventListener("click", () => settleConfirm(false));
        document.getElementById("confirmDialog")?.addEventListener("cancel", (event) => {
            event.preventDefault();
            settleConfirm(false);
        });
        document.getElementById("confirmDialog")?.addEventListener("click", (event) => {
            if (event.target === event.currentTarget) settleConfirm(false);
        });
        document.getElementById("confirmDialog")?.addEventListener("keydown", (event) => {
            if (event.key === "Escape") event.stopPropagation();
        });
        document.getElementById("confirmDialog")?.addEventListener("close", () => {
            if (confirmResolver) {
                const resolve = confirmResolver;
                confirmResolver = null;
                resolve(false);
            }
        });
    }

    // ── Init ─────────────────────────────────────────────────────────────────

    function init() {
        if (!auth.checkAuth()) return;

        ui.init();
        ui.setupUserProfile();
        loadHiddenColumns();
        loadSalesByList();
        renderSalesBySelect("");
        renderSalesByManager();

        const lengthSelect = document.getElementById("tableLength");
        if (lengthSelect) lengthSelect.value = String(currentPageLength);

        submitButtonHTML = document.getElementById("btnSubmitOrder")?.innerHTML || "";
        bindEvents();
        setupNavigation();
        loadData();
        ui.showForRole("btnInsert", "admin");
    }

    document.addEventListener("DOMContentLoaded", init);
})();
