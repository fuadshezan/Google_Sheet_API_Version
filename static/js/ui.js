// ── UI Components & Helpers Module ─────────────────────────────────────────

const ui = (function() {
    let loadingOverlay = null;
    let loadingText = null;

    /**
     * Initialize UI module — cache DOM refs and wire up sidebar toggle
     */
    function init() {
        loadingOverlay = document.getElementById("loadingOverlay");
        loadingText    = document.getElementById("loadingText");
        _initSidebarToggle();
    }

    // ── Sidebar Toggle (mobile off-canvas) ──────────────────────────────────

    function _initSidebarToggle() {
        const hamburger = document.getElementById("hamburger");
        const overlay   = document.getElementById("sidebarOverlay");

        if (hamburger) {
            hamburger.addEventListener("click", toggleSidebar);
        }

        if (overlay) {
            overlay.addEventListener("click", closeSidebar);
        }

        // Close sidebar when any nav link is clicked on mobile
        document.querySelectorAll(".sidebar .nav-link").forEach(link => {
            link.addEventListener("click", () => {
                if (window.innerWidth < 992) closeSidebar();
            });
        });
    }

    function toggleSidebar() {
        const isOpen = document.body.classList.toggle("sidebar-open");
        const overlay = document.getElementById("sidebarOverlay");
        const hamburger = document.getElementById("hamburger");
        if (overlay) overlay.classList.toggle("show", isOpen);
        if (hamburger) hamburger.setAttribute("aria-expanded", String(isOpen));
    }

    function closeSidebar() {
        document.body.classList.remove("sidebar-open");
        const overlay = document.getElementById("sidebarOverlay");
        const hamburger = document.getElementById("hamburger");
        if (overlay) overlay.classList.remove("show");
        if (hamburger) hamburger.setAttribute("aria-expanded", "false");
    }

    // ── Loading Overlay ──────────────────────────────────────────────────────

    /**
     * Show loading overlay with custom text
     * @param {string} text - Loading message to display
     */
    function showLoading(text = "Loading...") {
        if (!loadingOverlay || !loadingText) init();
        if (loadingText) loadingText.textContent = text;
        if (loadingOverlay) loadingOverlay.classList.add("show");
    }

    /**
     * Hide loading overlay
     */
    function hideLoading() {
        if (!loadingOverlay) init();
        if (loadingOverlay) loadingOverlay.classList.remove("show");
    }

    // ── Toast ────────────────────────────────────────────────────────────────

    /**
     * Show toast notification
     * @param {string} message - Message to display
     * @param {string} type    - Toast type: success, danger, warning, info
     * @param {object} [options]
     * @param {string} [options.icon]      - Bootstrap icon class overriding the type default
     * @param {string} [options.className] - Extra class on the toast element, for page-scoped styling
     */
    function showToast(message, type = "success", options = {}) {
        const container = document.getElementById("toastContainer");
        if (!container) {
            console.error("Toast container not found");
            return;
        }

        const icons = {
            success: "bi-check-circle-fill",
            danger:  "bi-exclamation-triangle-fill",
            warning: "bi-exclamation-circle-fill",
            info:    "bi-info-circle-fill",
        };
        const icon = options.icon || icons[type] || icons.info;

        const toastEl = document.createElement("div");
        toastEl.className = `toast app-toast app-toast-${type}${options.className ? " " + options.className : ""}`;
        toastEl.setAttribute("role", type === "danger" ? "alert" : "status");
        toastEl.innerHTML = `
            <div class="toast-icon"><i class="bi ${icon}" aria-hidden="true"></i></div>
            <div class="toast-body"><span class="toast-message"></span></div>
            <button type="button" class="toast-close" data-bs-dismiss="toast" aria-label="Dismiss">
                <i class="bi bi-x-lg" aria-hidden="true"></i>
            </button>
        `;
        toastEl.querySelector(".toast-message").textContent = message;
        container.appendChild(toastEl);

        const toast = new bootstrap.Toast(toastEl, { delay: 5000 });
        toast.show();
        toastEl.addEventListener("hidden.bs.toast", () => toastEl.remove());
    }

    // ── User Profile ─────────────────────────────────────────────────────────

    /**
     * Setup user profile UI elements
     * Populates username, role badge, avatar in sidebar
     */
    function setupUserProfile() {
        const user = auth.getCurrentUser();
        if (!user) return;

        const userNameEl   = document.getElementById("userName");
        const userRoleEl   = document.getElementById("userRole");
        const userAvatarEl = document.getElementById("userAvatar");

        if (userNameEl)   userNameEl.textContent = user.username;
        if (userRoleEl) {
            userRoleEl.textContent = user.role.charAt(0).toUpperCase() + user.role.slice(1);
            userRoleEl.className   = `badge ${user.role === "admin" ? "bg-danger" : "bg-info"}`;
        }
        if (userAvatarEl) {
            userAvatarEl.textContent = user.username.charAt(0).toUpperCase();
        }
    }

    // ── Sidebar Active State ─────────────────────────────────────────────────

    /**
     * Set active sheet in sidebar navigation
     * @param {string} sheetName - Name of the currently active sheet
     */
    function setActiveSheet(sheetName) {
        document.querySelectorAll("#sheetList .nav-link").forEach((el) => {
            const name = el.dataset.sheet || el.querySelector(".nav-label")?.textContent || el.textContent.trim();
            const isActive = name === sheetName;
            el.classList.toggle("active", isActive);
            if (isActive) {
                el.setAttribute("aria-current", "page");
            } else {
                el.removeAttribute("aria-current");
            }
        });
    }

    // ── Sidebar Population ───────────────────────────────────────────────────

    // Short location codes — the sidebar reads like a rack of labelled bins
    const _sheetCodes = {
        "Sales":              "SA",
        "Sales Raw":          "SR",
        "Inventory":          "IN",
        "Summary Inventory":  "SI",
        "Input Inventory":    "II",
        "Expenses":           "EX",
        "Product Purchase":   "PP",
        "Information":        "IF",
    };

    /**
     * Populate sidebar with sheet names
     * @param {Array} sheets - Array of sheet objects from API
     */
    function populateSidebar(sheets) {
        const sheetList = document.getElementById("sheetList");
        if (!sheetList) return;

        sheetList.innerHTML = "";

        const sheetUrlMap = {
            "Sales":              "/sheets/sales.html",
            "Sales Raw":          "/sheets/sales-raw.html",
            "Inventory":          "/sheets/inventory.html",
            "Summary Inventory":  "/sheets/summary-inventory.html",
            "Input Inventory":    "/sheets/input-inventory.html",
            "Expenses":           "/sheets/expenses.html",
            "Product Purchase":   "/sheets/product-purchase.html",
            "Information":        "/sheets/information.html",
        };

        sheets.forEach((sheet) => {
            const link = document.createElement("a");
            link.className = "nav-link";
            link.dataset.sheet = sheet.name;
            link.href = sheetUrlMap[sheet.name] || "/sheets/" + sheet.name.toLowerCase().replace(/\s+/g, '-') + ".html";

            const code = _sheetCodes[sheet.name] || sheet.name.slice(0, 2).toUpperCase();
            link.innerHTML = `<span class="nav-code" aria-hidden="true">${code}</span>` +
                `<span class="nav-label">${sheet.name}</span>`;

            // Badge for non-standard header rows
            if (sheet.header_row > 1) {
                const badge = document.createElement("span");
                badge.className = "nav-meta";
                badge.textContent = `R${sheet.header_row}`;
                badge.title = `Header starts at row ${sheet.header_row}`;
                link.appendChild(badge);
            }

            sheetList.appendChild(link);
        });

        // Add Settings link for admin users
        const user = auth.getCurrentUser();
        if (user && user.role === "admin") {
            const divider = document.createElement("div");
            divider.className = "sidebar-section-label";
            divider.textContent = "Admin";
            sheetList.appendChild(divider);

            const settingsLink = document.createElement("a");
            settingsLink.className = "nav-link";
            settingsLink.href = "/settings";
            settingsLink.dataset.sheet = "__settings";
            settingsLink.innerHTML = `<span class="nav-code" aria-hidden="true"><i class="bi bi-gear"></i></span>` +
                `<span class="nav-label">Settings</span>`;

            // Mark active if on settings page
            if (window.location.pathname === "/settings") {
                settingsLink.classList.add("active");
                settingsLink.setAttribute("aria-current", "page");
            }

            sheetList.appendChild(settingsLink);
        }

        // Re-wire close on click after population
        sheetList.querySelectorAll(".nav-link").forEach(link => {
            link.addEventListener("click", () => {
                if (window.innerWidth < 992) closeSidebar();
            });
        });
    }

    // ── Role Visibility ──────────────────────────────────────────────────────

    /**
     * Show/hide element based on role
     * @param {string} elementId     - ID of element to show/hide
     * @param {string|Array} allowedRoles - Role(s) that can see the element
     */
    function showForRole(elementId, allowedRoles) {
        const element = document.getElementById(elementId);
        if (!element) return;

        const user = auth.getCurrentUser();
        if (!user) {
            element.style.display = "none";
            return;
        }

        const roles = Array.isArray(allowedRoles) ? allowedRoles : [allowedRoles];
        element.style.display = roles.includes(user.role) ? "" : "none";
    }

    // ── Public API ───────────────────────────────────────────────────────────
    return {
        init,
        showLoading,
        hideLoading,
        showToast,
        setupUserProfile,
        setActiveSheet,
        populateSidebar,
        showForRole,
        toggleSidebar,
        closeSidebar,
    };
})();
