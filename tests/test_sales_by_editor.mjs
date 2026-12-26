import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

const ROOT = path.resolve(import.meta.dirname, "..");
const SCRIPT_SOURCE = fs.readFileSync(
    path.join(ROOT, "static/js/sheets/sales-raw.js"),
    "utf8"
);
const HTML_SOURCE = fs.readFileSync(
    path.join(ROOT, "static/sheets/sales-raw.html"),
    "utf8"
);

class FakeElement {
    constructor(tagName, ownerDocument, id = "") {
        this.tagName = tagName.toUpperCase();
        this.ownerDocument = ownerDocument;
        this.id = id;
        this.className = "";
        this.hidden = false;
        this.disabled = false;
        this.value = "";
        this.textContent = "";
        this.dataset = {};
        this.attributes = new Map();
        this.listeners = new Map();
        this.children = [];
        this.parentElement = null;
        this._innerHTML = "";
        this.focused = false;

        this.classList = {
            add: (...names) => {
                const set = new Set(this.className.split(/\s+/).filter(Boolean));
                names.forEach((n) => set.add(n));
                this.className = [...set].join(" ");
            },
            remove: (...names) => {
                const set = new Set(this.className.split(/\s+/).filter(Boolean));
                names.forEach((n) => set.delete(n));
                this.className = [...set].join(" ");
            },
            toggle: (name, force) => {
                const set = new Set(this.className.split(/\s+/).filter(Boolean));
                const next = typeof force === "boolean" ? force : !set.has(name);
                if (next) set.add(name);
                else set.delete(name);
                this.className = [...set].join(" ");
                return next;
            },
            contains: (name) => this.className.split(/\s+/).filter(Boolean).includes(name),
        };
    }

    get innerHTML() {
        return this._innerHTML;
    }

    set innerHTML(html) {
        this._innerHTML = String(html);
        this.children = [];
        if (!this._innerHTML) return;

        // Minimal parser for <li ...>...</li> and <span>...</span> used by salesByList & errors
        if (this.id === "salesByList") {
            const liRe = /<li class="([^"]+)">([\s\S]*?)<\/li>/g;
            let match;
            while ((match = liRe.exec(this._innerHTML)) !== null) {
                const li = new FakeElement("li", this.ownerDocument);
                li.className = match[1];
                const body = match[2];

                const nameMatch = body.match(/<span class="salesperson-name">([\s\S]*?)<\/span>/);
                if (nameMatch) {
                    const span = new FakeElement("span", this.ownerDocument);
                    span.className = "salesperson-name";
                    span.textContent = decodeEntities(nameMatch[1]);
                    li.appendChild(span);
                }

                const inputMatch = body.match(
                    /<input[^>]*class="([^"]*salesperson-edit-input[^"]*)"[^>]*data-index="(\d+)"[^>]*value="([^"]*)"/
                );
                if (inputMatch) {
                    const input = new FakeElement("input", this.ownerDocument);
                    input.className = inputMatch[1];
                    input.dataset.index = inputMatch[2];
                    input.value = decodeEntities(inputMatch[3]);
                    li.appendChild(input);
                }

                const btnRe = /<button[^>]*class="([^"]+)"[^>]*data-index="(\d+)"[^>]*>/g;
                let btnMatch;
                while ((btnMatch = btnRe.exec(body)) !== null) {
                    const btn = new FakeElement("button", this.ownerDocument);
                    btn.className = btnMatch[1];
                    btn.dataset.index = btnMatch[2];
                    li.appendChild(btn);
                }

                if (li.classList.contains("salesperson-empty")) {
                    li.textContent = decodeEntities(body);
                }
                this.appendChild(li);
            }
        }
    }

    get options() {
        return this.children.filter((c) => c.tagName === "OPTION");
    }

    appendChild(child) {
        child.parentElement = this;
        this.children.push(child);
        if (child.id) this.ownerDocument.elementsById.set(child.id, child);
        return child;
    }

    setAttribute(name, value) {
        this.attributes.set(name, String(value));
    }

    getAttribute(name) {
        return this.attributes.get(name) ?? null;
    }

    removeAttribute(name) {
        this.attributes.delete(name);
    }

    addEventListener(type, fn) {
        if (!this.listeners.has(type)) this.listeners.set(type, []);
        this.listeners.get(type).push(fn);
    }

    dispatchEvent(event) {
        event.target = event.target || this;
        let cursor = this;
        while (cursor) {
            event.currentTarget = cursor;
            const handlers = cursor.listeners.get(event.type) || [];
            for (const fn of handlers) fn(event);
            if (event._stopped || !event.bubbles) break;
            cursor = cursor.parentElement;
        }
        return !event.defaultPrevented;
    }

    focus() {
        this.ownerDocument.activeElement = this;
        this.focused = true;
    }

    select() {}

    reset() {}

    closest(selector) {
        let cursor = this;
        while (cursor) {
            if (matchesSimpleSelector(cursor, selector)) return cursor;
            cursor = cursor.parentElement;
        }
        return null;
    }

    querySelector(selector) {
        return this.querySelectorAll(selector)[0] || null;
    }

    querySelectorAll(selector) {
        const results = [];
        const visit = (node) => {
            for (const child of node.children) {
                if (matchesSelectorChain(child, selector)) results.push(child);
                visit(child);
            }
        };
        visit(this);
        return results;
    }
}

function decodeEntities(text) {
    return text
        .replace(/&#39;/g, "'")
        .replace(/&quot;/g, '"')
        .replace(/&gt;/g, ">")
        .replace(/&lt;/g, "<")
        .replace(/&amp;/g, "&");
}

function matchesSimpleSelector(el, selector) {
    if (selector.startsWith("#")) return el.id === selector.slice(1);
    if (selector === "span") return el.tagName === "SPAN";
    const attrMatch = selector.match(/^(\.[a-zA-Z0-9_-]+)(?:\[data-index="(\d+)"\])?$/);
    if (attrMatch) {
        const cls = attrMatch[1].slice(1);
        if (!el.classList.contains(cls)) return false;
        if (attrMatch[2] !== undefined && String(el.dataset.index) !== attrMatch[2]) return false;
        return true;
    }
    return false;
}

function matchesSelectorChain(el, selector) {
    const parts = selector.trim().split(/\s+/);
    if (parts.length === 1) return matchesSimpleSelector(el, parts[0]);
    if (!matchesSimpleSelector(el, parts[parts.length - 1])) return false;
    let parent = el.parentElement;
    for (let i = parts.length - 2; i >= 0; i--) {
        while (parent && !matchesSimpleSelector(parent, parts[i])) {
            parent = parent.parentElement;
        }
        if (!parent) return false;
        parent = parent.parentElement;
    }
    return true;
}

function createEvent(type, extra = {}) {
    return {
        type,
        bubbles: true,
        defaultPrevented: false,
        _stopped: false,
        preventDefault() {
            this.defaultPrevented = true;
        },
        stopPropagation() {
            this._stopped = true;
        },
        ...extra,
    };
}

function createHarness(initialStorage = {}) {
    const storageMap = new Map(Object.entries(initialStorage));
    const localStorage = {
        getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
        setItem: (k, v) => storageMap.set(k, String(v)),
        removeItem: (k) => storageMap.delete(k),
    };

    const doc = {
        elementsById: new Map(),
        listeners: new Map(),
        activeElement: null,
        body: null,
        createElement: (tag) => new FakeElement(tag, doc),
        getElementById: (id) => doc.elementsById.get(id) || null,
        querySelector: (sel) => doc.body.querySelector(sel),
        querySelectorAll: (sel) => doc.body.querySelectorAll(sel),
        addEventListener: (type, fn) => {
            if (!doc.listeners.has(type)) doc.listeners.set(type, []);
            doc.listeners.get(type).push(fn);
        },
    };
    doc.body = new FakeElement("body", doc);

    const modal = doc.body.appendChild(new FakeElement("div", doc, "insertOrderModal"));
    const form = modal.appendChild(new FakeElement("form", doc, "insertOrderForm"));
    const salesBy = form.appendChild(new FakeElement("select", doc, "salesBy"));
    const errorSalesBy = form.appendChild(new FakeElement("p", doc, "error_salesBy"));
    errorSalesBy.hidden = true;
    errorSalesBy.appendChild(new FakeElement("span", doc));

    const btnManage = form.appendChild(new FakeElement("button", doc, "btnManageSalesBy"));
    btnManage.setAttribute("aria-expanded", "false");

    const manager = form.appendChild(new FakeElement("div", doc, "salesByManager"));
    manager.hidden = true;
    manager.appendChild(new FakeElement("span", doc, "salesByCount"));
    manager.appendChild(new FakeElement("button", doc, "btnCloseSalesByManager"));
    manager.appendChild(new FakeElement("input", doc, "salesByNewInput"));
    manager.appendChild(new FakeElement("button", doc, "btnAddSalesBy"));

    const mgrError = manager.appendChild(new FakeElement("p", doc, "salesByManagerError"));
    mgrError.hidden = true;
    mgrError.appendChild(new FakeElement("span", doc));

    manager.appendChild(new FakeElement("ul", doc, "salesByList"));

    const context = {
        console,
        setTimeout,
        clearTimeout,
        Event: function (type, opts = {}) {
            return createEvent(type, opts);
        },
        document: doc,
        window: {
            localStorage,
            innerWidth: 1280,
            addEventListener: () => {},
            setTimeout,
            clearTimeout,
            matchMedia: () => ({ matches: false }),
        },
        auth: { checkAuth: () => true },
        ui: {
            init: () => {},
            setupUserProfile: () => {},
            showForRole: () => {},
            showToast: () => {},
            populateSidebar: () => {},
            setActiveSheet: () => {},
        },
        api: {
            fetchSheets: async () => ({ sheets: [] }),
            fetchSheetData: async () => ({ headers: [], rows: [], config: {} }),
            fetchProducts: async () => ({ products: [] }),
        },
        common: {
            debounce: (fn) => fn,
            getToday: () => new Date(2026, 11, 26),
            formatDateForInput: () => "2026-12-26",
        },
    };
    context.window.document = doc;

    vm.runInNewContext(SCRIPT_SOURCE, context);
    for (const fn of doc.listeners.get("DOMContentLoaded") || []) fn();

    return { doc, localStorage, salesBy, btnManage, manager };
}

test("HTML removes hardcoded options and wires accessible manager controls", () => {
    assert.ok(HTML_SOURCE.includes('id="btnManageSalesBy"'));
    assert.ok(HTML_SOURCE.includes('id="salesByManager"'));
    assert.ok(!HTML_SOURCE.includes('<option value="Orki">'));
});

test("Seeds default names and supports add, update, delete, and localStorage persistence", () => {
    const STORAGE_KEY = "aesthetico:sales-raw:sales-by:v1";
    const h = createHarness();

    assert.deepEqual(
        h.salesBy.options.map((o) => o.value),
        ["", "Orki", "Fawzia", "Samia", "Durba", "Manajir", "Fuad"]
    );

    // Toggle open
    h.btnManage.dispatchEvent(createEvent("click"));
    assert.equal(h.manager.hidden, false);
    assert.equal(h.btnManage.getAttribute("aria-expanded"), "true");

    // Add via Enter key without submitting #insertOrderForm
    let formSubmitted = false;
    h.doc.getElementById("insertOrderForm").addEventListener("submit", () => {
        formSubmitted = true;
    });
    const newInput = h.doc.getElementById("salesByNewInput");
    newInput.value = "  Nadia   Islam  ";
    const enterEvent = createEvent("keydown", { key: "Enter" });
    newInput.dispatchEvent(enterEvent);
    assert.equal(enterEvent.defaultPrevented, true);
    assert.equal(formSubmitted, false);
    assert.equal(h.salesBy.value, "Nadia Islam");
    assert.ok(h.salesBy.options.some((o) => o.value === "Nadia Islam"));

    // Duplicate (case-insensitive) rejected
    newInput.value = "nadia islam";
    h.doc.getElementById("btnAddSalesBy").dispatchEvent(createEvent("click"));
    assert.equal(h.doc.getElementById("salesByManagerError").hidden, false);

    // Rename currently selected salesperson ("Nadia Islam" -> "Nadia Rahman") keeps selection synced
    const nadiaIndex = JSON.parse(h.localStorage.getItem(STORAGE_KEY)).indexOf("Nadia Islam");
    h.doc
        .querySelector(`#salesByList .salesperson-edit-btn[data-index="${nadiaIndex}"]`)
        .dispatchEvent(createEvent("click"));
    const editInput = h.doc.querySelector(
        `#salesByList .salesperson-edit-input[data-index="${nadiaIndex}"]`
    );
    editInput.value = "Nadia Rahman";
    h.doc
        .querySelector(`#salesByList .salesperson-save-btn[data-index="${nadiaIndex}"]`)
        .dispatchEvent(createEvent("click"));

    assert.equal(h.salesBy.value, "Nadia Rahman");
    assert.ok(!h.salesBy.options.some((o) => o.value === "Nadia Islam"));
    assert.ok(h.salesBy.options.some((o) => o.value === "Nadia Rahman"));

    // Escape during inline edit cancels and stops propagation to modal
    let modalSawEscape = false;
    h.doc.getElementById("insertOrderModal").addEventListener("keydown", (e) => {
        if (e.key === "Escape") modalSawEscape = true;
    });
    h.doc
        .querySelector('#salesByList .salesperson-edit-btn[data-index="0"]')
        .dispatchEvent(createEvent("click"));
    const edit0 = h.doc.querySelector('#salesByList .salesperson-edit-input[data-index="0"]');
    edit0.dispatchEvent(createEvent("keydown", { key: "Escape" }));
    assert.equal(modalSawEscape, false);
    assert.equal(h.doc.querySelector('#salesByList .salesperson-edit-input[data-index="0"]'), null);

    // Delete currently selected salesperson clears selection
    h.doc
        .querySelector(`#salesByList .salesperson-delete-btn[data-index="${nadiaIndex}"]`)
        .dispatchEvent(createEvent("click"));
    assert.equal(h.salesBy.value, "");
    assert.ok(!h.salesBy.options.some((o) => o.value === "Nadia Rahman"));

    // Delete all remaining names and reload: empty list [] persists instead of resurrecting defaults
    while (JSON.parse(h.localStorage.getItem(STORAGE_KEY)).length > 0) {
        h.doc
            .querySelector('#salesByList .salesperson-delete-btn[data-index="0"]')
            .dispatchEvent(createEvent("click"));
    }
    assert.equal(h.localStorage.getItem(STORAGE_KEY), "[]");

    const reloaded = createHarness({ [STORAGE_KEY]: "[]" });
    assert.deepEqual(
        reloaded.salesBy.options.map((o) => o.value),
        [""]
    );
});
