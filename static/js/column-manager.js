// ── Reusable column manager for sheet tables ─────────────────────────────
// Mounts the same Columns drawer used on Sales Raw, without coupling it to a
// specific page. A page calls:
//
//   columnManager.init({ sheetName, keyColumns: [...], actionColumnCount });
//   columnManager.refresh(headers, dataTableInstance);   // after each render
//
// `actionColumnCount` is for pages that append synthetic columns (Sales has
// an Actions column). Only indexes that match a real header are managed.

const columnManager = (function () {
    "use strict";

    const GROUPS = ["Identity", "Customer", "Product", "Fulfilment", "Other"];
    const HTML_ESCAPES = {
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
    };
    const DEFAULT_HINT = "Changes are saved on this device.";
    const ONE_COLUMN_HINT = "Keep at least one column visible.";

    let state = null;
    let hintTimer = null;

    const $ = (selector, root = document) => root.querySelector(selector);
    const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

    function escapeHtml(value) {
        return String(value === null || value === undefined ? "" : value)
            .replace(/[&<>"']/g, (character) => HTML_ESCAPES[character]);
    }

    function headerName(value) {
        const text = value === null || value === undefined ? "" : String(value).trim();
        return text || "(empty)";
    }

    function normalizeName(value) {
        return headerName(value).toLowerCase();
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

    function slug(value) {
        const text = String(value || "sheet")
            .toLowerCase()
            .trim()
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-+|-+$/g, "");
        return text || "sheet";
    }

    function classifyGroup(name) {
        const lower = String(name || "").toLowerCase();
        if (/order\s*id|^sl\.?\s*no|serial|^date$|\bdate\b/.test(lower)) return "Identity";
        if (/customer|contact|phone|mobile|address|vendor|supplier|party|client|^name$/.test(lower)) return "Customer";
        if (/product|design|color|colour|size|stock|quantity|qty|price|amount|total|purchase|discount|cost|category|item/.test(lower)) return "Product";
        if (/status|consign|delivery|platform|courier|remark|note|dispatch|return|payment|invoice/.test(lower)) return "Fulfilment";
        return "Other";
    }

    // ── Persistence ──────────────────────────────────────────────────────────

    function loadHidden() {
        try {
            const raw = window.localStorage.getItem(state.storageKey);
            const parsed = raw ? JSON.parse(raw) : [];
            return new Set(Array.isArray(parsed) ? parsed.filter((item) => typeof item === "string") : []);
        } catch (error) {
            console.warn("[columns] Could not read saved columns.", error);
            return new Set();
        }
    }

    function saveHidden() {
        try {
            // Store an explicit empty array for "all visible": that is a real
            // preference and must not re-apply a page's default-hidden set.
            window.localStorage.setItem(state.storageKey, JSON.stringify([...state.hidden]));
            state.hasStoredPreference = true;
        } catch (error) {
            console.warn("[columns] Could not save columns.", error);
        }
    }

    function sanitizeHidden() {
        const valid = new Set(state.headers);
        let changed = false;
        state.hidden.forEach((name) => {
            if (!valid.has(name)) {
                state.hidden.delete(name);
                changed = true;
            }
        });
        if (state.headers.length > 0 && state.hidden.size >= state.headers.length) {
            state.hidden.clear();
            changed = true;
        }
        if (changed) saveHidden();
    }

    function visibleCount() {
        return Math.max(0, state.headers.length - state.hidden.size);
    }

    // ── Button / dialog shell ────────────────────────────────────────────────

    function createButton() {
        let button = document.getElementById("btnColumns");
        if (!button) {
            button = document.createElement("button");
            button.id = "btnColumns";
            button.type = "button";
            button.className = "btn btn-sm btn-outline-primary columns-button";
            button.title = "Choose visible columns";
            button.setAttribute("aria-haspopup", "dialog");
            button.setAttribute("aria-controls", "columnsDialog");
            button.innerHTML =
                '<i class="bi bi-layout-three-columns" aria-hidden="true"></i>' +
                '<span class="btn-label">Columns</span>' +
                '<span class="count-chip" id="columnsCount">—</span>';

            const target = document.getElementById("btnRefresh");
            if (target && target.parentNode) {
                target.parentNode.insertBefore(button, target);
            } else {
                const bar = $(".top-bar .d-flex") || $(".top-bar");
                if (bar) bar.appendChild(button);
                else document.body.appendChild(button);
            }
        }
        state.button = button;
        button.addEventListener("click", open);
    }

    function createDialog() {
        const dialog = document.createElement("dialog");
        dialog.id = "columnsDialog";
        dialog.className = "columns-dialog";
        dialog.setAttribute("aria-labelledby", "columnsTitle");
        dialog.innerHTML =
            '<span class="sheet-grip" aria-hidden="true"></span>' +
            '<header class="columns-head">' +
            '<div><h2 id="columnsTitle">Columns</h2><p id="columnsSummary">0 of 0 shown</p></div>' +
            '<button type="button" class="icon-btn" id="columnsClose" aria-label="Close columns">' +
            '<i class="bi bi-x-lg" aria-hidden="true"></i></button>' +
            '</header>' +
            '<div class="columns-tools">' +
            '<div class="search-box">' +
            '<i class="bi bi-search" aria-hidden="true"></i>' +
            '<input type="search" class="form-control" id="columnSearch" placeholder="Filter columns…" ' +
            'aria-label="Filter columns" autocomplete="off" spellcheck="false">' +
            '</div></div>' +
            '<div class="columns-presets">' +
            '<button type="button" class="preset-btn" data-preset="all">Show all</button>' +
            '<button type="button" class="preset-btn" data-preset="essentials" hidden>Key columns</button>' +
            '</div>' +
            '<div class="columns-list" id="columnsList"></div>' +
            '<footer class="columns-foot">' +
            '<p id="columnsHint">' + DEFAULT_HINT + '</p>' +
            '<button type="button" class="btn btn-quiet btn-sm" id="columnsReset">Reset</button>' +
            '</footer>';
        document.body.appendChild(dialog);
        state.dialog = dialog;
    }

    function bind() {
        const dialog = state.dialog;

        document.getElementById("columnsClose")?.addEventListener("click", close);
        document.getElementById("columnsReset")?.addEventListener("click", () => applyPreset("all"));
        document.getElementById("columnSearch")?.addEventListener("input", (event) => {
            filterList(event.target.value);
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

        dialog?.addEventListener("click", (event) => {
            if (event.target === dialog) close();
        });

        dialog?.addEventListener("close", () => {
            document.body.classList.remove("dialog-open");
            resetHint();
            state.button?.focus();
        });
    }

    function updateKeyPresetVisibility() {
        const button = $('.columns-presets [data-preset="essentials"]');
        if (button) button.hidden = !state.keyColumns || state.keyColumns.length === 0;
    }

    // ── Drawer interaction ───────────────────────────────────────────────────

    function open() {
        if (!state || !state.dialog || state.dialog.open) return;
        const search = document.getElementById("columnSearch");
        if (search) search.value = "";
        renderList();
        updateCounts();
        resetHint();

        if (typeof state.dialog.showModal === "function") state.dialog.showModal();
        else state.dialog.setAttribute("open", "");
        document.body.classList.add("dialog-open");

        window.setTimeout(() => {
            if (window.innerWidth >= 640 && search) search.focus();
            else document.getElementById("columnsClose")?.focus();
        }, 60);
    }

    function close() {
        if (!state || !state.dialog) return;
        if (state.dialog.open && typeof state.dialog.close === "function") state.dialog.close();
        else state.dialog.removeAttribute("open");
    }

    function setHint(message, warning = false) {
        const hint = document.getElementById("columnsHint");
        if (!hint) return;
        if (hintTimer) window.clearTimeout(hintTimer);
        hint.textContent = message;
        hint.classList.toggle("is-warning", warning);
        hintTimer = window.setTimeout(resetHint, 2800);
    }

    function resetHint() {
        const hint = document.getElementById("columnsHint");
        if (hintTimer) {
            window.clearTimeout(hintTimer);
            hintTimer = null;
        }
        if (!hint) return;
        hint.textContent = DEFAULT_HINT;
        hint.classList.remove("is-warning");
    }

    function filterList(query) {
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

    function renderList() {
        const list = document.getElementById("columnsList");
        if (!list) return;

        if (!state.headers.length) {
            list.innerHTML = '<p class="columns-empty">No columns available yet.</p>';
            return;
        }

        const groups = new Map();
        GROUPS.forEach((group) => groups.set(group, []));
        state.headers.forEach((name, index) => {
            const group = classifyGroup(name);
            if (!groups.has(group)) groups.set(group, []);
            groups.get(group).push({ name, index });
        });

        const shown = visibleCount();
        let html = "";

        GROUPS.forEach((groupName) => {
            const columns = groups.get(groupName);
            if (!columns || !columns.length) return;
            html += `<div class="column-group" data-group="${groupName}">`;
            html += `<div class="column-group-title">${groupName}</div>`;
            columns.forEach(({ name, index }) => {
                const checked = !state.hidden.has(name);
                const disabled = checked && shown <= 1;
                html +=
                    `<label class="column-row" data-name="${escapeHtml(name)}">` +
                    `<span class="col-key" aria-hidden="true">${columnLetter(index)}</span>` +
                    `<span class="col-name">${escapeHtml(name)}</span>` +
                    `<span class="switch">` +
                    `<input type="checkbox" data-column-index="${index}" aria-label="Show ${escapeHtml(name)}" ` +
                    `title="${disabled ? ONE_COLUMN_HINT : ""}" ${checked ? "checked" : ""} ${disabled ? "disabled" : ""}>` +
                    `<span class="switch-track" aria-hidden="true"></span>` +
                    `</span></label>`;
            });
            html += "</div>";
        });

        html += '<p class="columns-empty" id="columnsEmpty" hidden>No columns match that filter.</p>';
        list.innerHTML = html;

        const search = document.getElementById("columnSearch");
        filterList(search ? search.value : "");
    }

    function updateCounts() {
        const total = state.headers.length;
        const shown = visibleCount();
        const chip = document.getElementById("columnsCount");
        const summary = document.getElementById("columnsSummary");
        const reset = document.getElementById("columnsReset");
        const allPreset = $('.columns-presets [data-preset="all"]');
        const hint = document.getElementById("columnsHint");

        if (chip) {
            chip.textContent = total ? (state.hidden.size ? `${shown}/${total}` : String(total)) : "—";
            chip.classList.toggle("has-hidden", state.hidden.size > 0);
        }
        if (summary) summary.textContent = `${shown} of ${total} shown`;
        if (reset) reset.disabled = state.hidden.size === 0;
        if (allPreset) allPreset.disabled = state.hidden.size === 0;

        if (hint) {
            if (total > 1 && shown <= 1) {
                hint.textContent = ONE_COLUMN_HINT;
                hint.classList.add("is-warning");
                if (hintTimer) {
                    window.clearTimeout(hintTimer);
                    hintTimer = null;
                }
            } else if (hint.textContent === ONE_COLUMN_HINT) {
                resetHint();
            }
        }

        $$("#columnsList input[data-column-index]").forEach((input) => {
            const index = Number(input.dataset.columnIndex);
            const name = state.headers[index];
            if (!name) return;
            const checked = !state.hidden.has(name);
            const disabled = checked && shown <= 1;
            input.checked = checked;
            input.disabled = disabled;
            input.title = disabled ? ONE_COLUMN_HINT : "";
        });
    }

    function applyVisibility() {
        if (!state || !state.table) return;

        let columnCount = state.headers.length;
        try {
            const apiCount = state.table.columns().count();
            if (typeof apiCount === "number") columnCount = Math.min(columnCount, apiCount);
        } catch (error) {
            console.warn("[columns] Could not read the table column count.", error);
        }

        state.headers.forEach((name, index) => {
            if (index >= columnCount) return;
            try {
                state.table.column(index).visible(!state.hidden.has(name), false);
            } catch (error) {
                console.warn("[columns] Could not toggle column", index, error);
            }
        });

        try {
            state.table.columns.adjust().draw(false);
        } catch (error) {
            console.warn("[columns] Could not redraw the table.", error);
        }
    }

    function toggleColumn(index, visible) {
        const name = state.headers[index];
        if (!name) return false;

        if (!visible && visibleCount() <= 1) {
            updateCounts();
            setHint(ONE_COLUMN_HINT, true);
            return false;
        }

        if (visible) state.hidden.delete(name);
        else state.hidden.add(name);
        saveHidden();

        if (state.table) {
            try {
                state.table.column(index).visible(visible, false);
                state.table.columns.adjust().draw(false);
            } catch (error) {
                console.warn("[columns] Could not apply column visibility.", error);
            }
        }

        resetHint();
        updateCounts();
        return true;
    }

    function applyPreset(preset) {
        if (!state) return;

        if (preset === "all") {
            state.hidden.clear();
            saveHidden();
            applyVisibility();
            resetHint();
            updateCounts();
            return;
        }

        if (preset === "essentials") {
            if (!state.keyColumns || !state.keyColumns.length) {
                setHint("No key columns are defined for this sheet.", true);
                return;
            }
            const keep = new Set(state.keyColumns.map(normalizeName));
            const kept = state.headers.filter((name) => keep.has(normalizeName(name)));
            if (kept.length < 2) {
                setHint("No key columns were found in this sheet.", true);
                return;
            }
            state.hidden = new Set(
                state.headers.filter((name) => !keep.has(normalizeName(name)))
            );
            saveHidden();
            applyVisibility();
            resetHint();
            updateCounts();
        }
    }

    // ── Public API ───────────────────────────────────────────────────────────

    function init(options = {}) {
        if (state) return;

        const storageKey = options.storageKey || `aesthetico:columns:${slug(options.sheetName)}:v1`;
        let hasStoredPreference = false;
        try {
            hasStoredPreference = window.localStorage.getItem(storageKey) !== null;
        } catch (error) {
            console.warn("[columns] Could not read the column preference.", error);
        }

        state = {
            sheetName: options.sheetName || "Sheet",
            storageKey,
            keyColumns: Array.isArray(options.keyColumns)
                ? options.keyColumns.map((name) => headerName(name))
                : null,
            actionColumnCount: Number(options.actionColumnCount) || 0,
            headers: [],
            table: null,
            hidden: new Set(),
            defaultHidden: [],
            defaultApplied: false,
            hasStoredPreference,
            button: null,
            dialog: null,
        };
        state.hidden = loadHidden();

        createButton();
        createDialog();
        bind();
        updateKeyPresetVisibility();
        updateCounts();
    }

    function refresh(headers, table, options = {}) {
        if (!state) return;

        state.headers = (headers || []).map(headerName);
        state.table = table || null;

        if (options.keyColumns !== undefined) {
            state.keyColumns = Array.isArray(options.keyColumns)
                ? options.keyColumns.map((name) => headerName(name))
                : null;
        }
        if (options.actionColumnCount !== undefined) {
            state.actionColumnCount = Number(options.actionColumnCount) || 0;
        }
        if (options.defaultHidden !== undefined) {
            state.defaultHidden = Array.isArray(options.defaultHidden)
                ? options.defaultHidden.map((name) => headerName(name))
                : [];
        }

        // First visit only: start from the page's curated default. Once the
        // user changes anything (including Show all) the stored preference
        // wins and the default is never re-applied.
        if (!state.hasStoredPreference && !state.defaultApplied) {
            const valid = new Set(state.headers);
            state.hidden = new Set(state.defaultHidden.filter((name) => valid.has(name)));
            state.defaultApplied = true;
            state.hasStoredPreference = true;
            saveHidden();
        }

        sanitizeHidden();
        updateKeyPresetVisibility();
        applyVisibility();
        updateCounts();
        if (state.dialog && state.dialog.open) renderList();
    }

    return { init, refresh };
})();
