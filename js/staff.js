/* Staff panel JS – orders, inventory, menu, sales (pure HTML/CSS/JS) */

/* ========== Staff Authentication (server session) ========== */
/* Passwords are checked by the SERVER. The browser only holds a secure HttpOnly session cookie. */
let _staffUserCache = null;

/** Current page filename, e.g. "login.html" (works on file:// and http) */
function currentPageName() {
  try {
    const path = (location.pathname || location.href || "").replace(/\\/g, "/");
    const parts = path.split("/");
    let name = parts[parts.length - 1] || "";
    name = name.split("?")[0].split("#")[0];
    return name.toLowerCase();
  } catch {
    return "";
  }
}

function getStaffUser() { return _staffUserCache; }
async function loadStaffSession() {
  const r = await apiFetch("staff/me");
  _staffUserCache = (r.ok && r.data.user) ? r.data.user : null;
  return _staffUserCache;
}
function clearStaffSession() { _staffUserCache = null; }
async function staffLogout() {
  await apiFetch("staff/logout", { method: "POST", body: {} });
  clearStaffSession();
  location.replace("login.html");
}
async function attemptStaffLogin(username, password) {
  const r = await apiFetch("staff/login", { method: "POST", body: { username, password } });
  if (!r.ok) return { ok: false, error: r.data.error || "Login failed" };
  _staffUserCache = r.data.user;
  return { ok: true, user: r.data.user };
}

/** Shared staff header + nav (one definition for all staff pages) */
function renderStaffShell(activeTab) {
  const root = document.getElementById("staff-header-root");
  if (!root) return;
  const tabs = [
    { id: "orders", href: "orders.html", label: "Orders" },
    { id: "inventory", href: "inventory.html", label: "Inventory" },
    { id: "noshow", href: "no-show.html", label: "No-Show" },
    { id: "sales", href: "sales.html", label: "Sales History", managerOnly: true },
    { id: "menu", href: "menu.html", label: "Menu Management", managerOnly: true },
    { id: "display", href: "display.html", label: "Digital Screen", target: "_blank" }
  ];
  const nav = tabs.map(t => {
    const cls = "staff-tab" + (t.id === activeTab ? " active" : "");
    const role = t.managerOnly ? ' data-role="manager-only"' : "";
    const target = t.target ? ` target="${t.target}"` : "";
    return `<a href="${t.href}" class="${cls}"${role}${target}>${t.label}</a>`;
  }).join("");
  root.innerHTML = `
    <div class="staff-header">
      <div class="staff-header-inner">
        <div class="staff-header-brand">
          <img src="../images/richwell-shield.png" alt="Richwell Colleges" class="logo-img staff-logo-img">
          <h1>Richwell Colleges – Kitchen Panel</h1>
        </div>
        <nav class="staff-tabs">
          ${nav}
        </nav>
      </div>
    </div>`;
}

function applyStaffUI(user) {
  if (!user) return;
  document.querySelectorAll("[data-role='manager-only']").forEach(el => {
    el.style.display = user.role === "manager" ? "" : "none";
  });
  const headerInner = document.querySelector(".staff-header-inner");
  if (headerInner && !document.getElementById("staff-user-bar")) {
    const bar = document.createElement("div");
    bar.id = "staff-user-bar";
    bar.className = "staff-user-bar";
    const label = (typeof escapeHtml === "function") ? escapeHtml(user.label) : user.label;
    bar.innerHTML = `
      <span class="staff-user-label">Logged in as <strong>${label}</strong></span>
      <button type="button" class="btn btn-sm staff-logout-btn" onclick="staffLogout()">Logout</button>
    `;
    headerInner.appendChild(bar);
  }
}

function requireStaffAuth() {
  const user = getStaffUser();
  if (!user) { location.replace("login.html"); return null; }
  // Manager-only pages (the server also enforces this on every API call)
  if (user.role !== "manager" && ["sales.html", "menu.html", "students.html"].includes(currentPageName())) {
    location.replace("orders.html");
    return null;
  }
  return user;
}

function staffActiveTabFromPage() {
  const page = currentPageName();
  if (page.startsWith("order")) return "orders";
  if (page.startsWith("inventory")) return "inventory";
  if (page.startsWith("no-show")) return "noshow";
  if (page.startsWith("sales")) return "sales";
  if (page.startsWith("menu")) return "menu";
  if (page.startsWith("students")) return "students";
  return "";
}

/* ========== Inventory / Orders helpers (all data comes from the server) ========== */
let _inventoryCache = {};
let _menuCache = [];
let _ordersCache = [];
let _studentsCache = [];
let _limits = { student: 30, guest: 10 };
let _clockOffset = 0;          // server time minus this computer's time
const PAGE_SIZE = 50;
let _ordersPage = 1, _salesPage = 1;
const serverNow = () => Date.now() + _clockOffset;

/** API call for staff pages: a 401 sends the person back to the login page */
async function staffApi(path, options) {
  const r = await apiFetch(path, options);
  if (r.status === 401) { clearStaffSession(); location.replace("login.html"); }
  return r;
}
function getInventory() { return _inventoryCache || {}; }
function getOrders() { return _ordersCache || []; }
function getStudents() { return _studentsCache || []; }

function normalizeOrder(o) {
  if (!o || typeof o !== "object") return o;
  return {
    ...o,
    id: o.id != null ? String(o.id) : "",
    studentId: o.studentId || o.student_id || "",
    orderType: o.orderType || o.order_type || "",
    date: o.date || o.created_at || o.createdAt || "",
    createdAt: o.createdAt || o.created_at || o.date || "",
    status: o.status || "awaiting-payment",
    items: Array.isArray(o.items) ? o.items : [],
    total: Number(o.total) || 0
  };
}

async function refreshOrders() {
  if (currentPageName() === "display.html") {            // public "Now Serving" board
    const r = await apiFetch("display");
    if (r.ok) {
      _ordersCache = (r.data.ready || []).map(id => ({ id, status: "ready" }))
        .concat((r.data.preparing || []).map(id => ({ id, status: "preparing" })));
    }
    return _ordersCache;
  }
  const r = await staffApi("staff/orders");
  if (r.ok && Array.isArray(r.data.orders)) {
    _ordersCache = r.data.orders.map(normalizeOrder);
    if (r.data.limits) _limits = r.data.limits;
    if (r.data.now) _clockOffset = Number(r.data.now) - Date.now();
  }
  return _ordersCache;
}
async function refreshMenu() {
  const r = await staffApi("staff/menu");
  if (r.ok && Array.isArray(r.data.items)) _menuCache = r.data.items;
  return true;
}
async function refreshInventory() {
  const r = await staffApi("staff/inventory");
  if (r.ok && r.data.inventory) _inventoryCache = r.data.inventory;
  return _inventoryCache;
}
async function refreshStudents() {
  const r = await staffApi("staff/students");
  if (r.ok && Array.isArray(r.data.students)) _studentsCache = r.data.students;
  return _studentsCache;
}
async function saveSchoolDatabase(list) {
  const r = await staffApi("staff/students", { method: "PUT", body: { students: list } });
  if (!r.ok) alert(r.data.error || "Could not save student records.");
  await refreshStudents();
  return r.ok;
}

function normalizeStatus(status) {
  let s = String(status || "awaiting-payment").toLowerCase();
  // Older orders used "pending" for unpaid — treat the same
  if (s === "pending") s = "awaiting-payment";
  const ok = ["awaiting-payment", "preparing", "ready", "completed", "cancelled", "denied", "no-show", "refunded"];
  return ok.includes(s) ? s : "awaiting-payment";
}

function statusLabel(status) {
  const s = normalizeStatus(status);
  const labels = {
    "awaiting-payment": "AWAITING PAYMENT",
    preparing: "PREPARING",
    ready: "READY",
    completed: "COMPLETED",
    cancelled: "CANCELLED",
    denied: "DENIED",
    "no-show": "NO-SHOW",
    refunded: "REFUNDED"
  };
  return labels[s] || s.toUpperCase();
}

async function updateOrderStatus(orderId, newStatus) {
  orderId = String(orderId ?? "");
  newStatus = String(newStatus ?? "");
  if (!orderId || !newStatus) return;
  const r = await staffApi(`staff/orders/${encodeURIComponent(orderId)}/status`, { method: "POST", body: { status: newStatus } });
  if (!r.ok) alert(r.data.error || "Could not update the order.");
  await refreshOrders();
  renderOrders();
  renderStats();
  if (document.getElementById("sales-body")) renderSales();
}
/* Order actions (deny, no-show, etc.) */
function denyOrder(orderId) {
  if (!confirm("Deny this order? Stock will be returned. Order will not go to the kitchen.")) return;
  updateOrderStatus(orderId, "denied");
}
function markNoShow(orderId) {
  if (!confirm("Mark this order as No-Show? Stock will be returned.")) return;
  updateOrderStatus(orderId, "no-show");
}

document.addEventListener("keydown", e => {
  if (e.key === "Escape" && typeof closeProductModal === "function") closeProductModal();
});
document.addEventListener("DOMContentLoaded", async () => {
  const page = currentPageName();
  if (page === "logout.html") return;       // that page signs out by itself

  // ---- Login page ----
  if (page === "login.html") {
    const form = document.getElementById("login-form");
    const errorEl = document.getElementById("login-error");
    const passwordInput = document.getElementById("login-password");
    const passwordToggle = document.getElementById("toggle-login-password");
    passwordToggle?.addEventListener("click", () => {
      if (!passwordInput) return;
      const showPassword = passwordInput.type === "password";
      passwordInput.type = showPassword ? "text" : "password";
      passwordToggle.classList.toggle("is-visible", showPassword);
      passwordToggle.setAttribute("aria-label", showPassword ? "Hide password" : "Show password");
      passwordToggle.setAttribute("title", showPassword ? "Hide password" : "Show password");
      passwordToggle.setAttribute("aria-pressed", String(showPassword));
    });
    if (await loadStaffSession()) { location.replace("orders.html"); return; }
    form?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const btn = form.querySelector("button[type=submit]");
      if (btn) btn.disabled = true;
      const result = await attemptStaffLogin(
        document.getElementById("login-username")?.value || "",
        document.getElementById("login-password")?.value || ""
      );
      if (btn) btn.disabled = false;
      if (!result.ok) {
        if (errorEl) { errorEl.textContent = result.error || "Login failed"; errorEl.style.display = ""; }
        return;
      }
      location.replace("orders.html");
    });
    return;
  }

  // ---- Digital display board (public, no login) ----
  if (page === "display.html") {
    await refreshOrders();
    startDisplayBoard();
    setInterval(async () => { await refreshOrders(); renderDisplayBoard(); }, 4000);
    return;
  }

  // ---- Protected staff pages ----
  await loadStaffSession();
  const user = requireStaffAuth();
  if (!user) return;

  renderStaffShell(staffActiveTabFromPage());
  applyStaffUI(user);

  await Promise.all([refreshOrders(), refreshMenu(), refreshInventory()]);

  if (document.getElementById("stats-row")) renderStats();
  if (document.getElementById("orders-list")) {
    await refreshDispatch();
    renderKitchenQueue();
    document.getElementById("kitchen-queue")?.addEventListener("click", e => {
      const b = e.target.closest("button[data-rush]");
      if (b) toggleRush(b.dataset.id, b.dataset.rush);
    });
    renderOrders();
    document.getElementById("order-search")?.addEventListener("input", () => { _ordersPage = 1; renderOrders(); });
    document.getElementById("order-search")?.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); quickPayFromSearch(); } });
    document.getElementById("order-status-filter")?.addEventListener("change", () => { _ordersPage = 1; renderOrders(); });
    document.getElementById("order-search")?.focus();
    setInterval(tickPayTimers, 1000);
    setInterval(async () => {
      await Promise.all([refreshOrders(), refreshDispatch()]);
      renderKitchenQueue(); renderOrders(); renderStats();
    }, 3000);
  }
  if (document.getElementById("inventory-body")) {
    populateInventoryCategoryFilter();
    renderInventory();
  }
  if (document.getElementById("sales-body")) {
    const rs = () => { _salesPage = 1; renderSales(); };
    document.getElementById("sales-search")?.addEventListener("input", rs);
    document.getElementById("sales-status")?.addEventListener("change", rs);
    document.getElementById("sales-date")?.addEventListener("change", () => {
      const pick = document.getElementById("sales-date-pick");
      if (pick) pick.style.display = document.getElementById("sales-date").value === "custom" ? "" : "none";
      rs();
    });
    document.getElementById("sales-date-pick")?.addEventListener("change", rs);
    renderSales();
  }
  if (document.getElementById("noshow-body")) {
    document.getElementById("noshow-search")?.addEventListener("input", renderNoShow);
    document.getElementById("noshow-date")?.addEventListener("change", () => {
      const pick = document.getElementById("noshow-date-pick");
      if (pick) pick.style.display = document.getElementById("noshow-date").value === "custom" ? "" : "none";
      renderNoShow();
    });
    document.getElementById("noshow-date-pick")?.addEventListener("change", renderNoShow);
    document.getElementById("noshow-status")?.addEventListener("change", renderNoShow);
    document.getElementById("noshow-body")?.addEventListener("click", e => {
      const b = e.target.closest("button[data-noshow-action]");
      if (b) resolveNoShowOrder(b.dataset.id, b.dataset.noshowAction);
    });
    renderNoShow();
    setInterval(async () => { await refreshOrders(); renderNoShow(); }, 5000);
  }
  if (document.getElementById("students-body")) await initStudentRecords();
  if (document.getElementById("menu-management-list")) {
    populateStaffMenuFilters();
    renderMenuManagement();
  }
});

function renderStats() {
  const el = document.getElementById("stats-row");
  if (!el) return;
  const orders = getOrders();
  const today = new Date().toDateString();
  const todayOrders = orders.filter(o => {
    const d = o.date || o.createdAt || o.created_at || "";
    const parsed = d ? new Date(d) : null;
    return parsed && !isNaN(parsed) && parsed.toDateString() === today;
  });
  // Only count PAID sales (not unpaid, cancelled, denied or no-show)
  const totalSales = todayOrders
    .filter(o => !["awaiting-payment", "cancelled", "denied", "no-show", "refunded"].includes(normalizeStatus(o.status)))
    .reduce((sum, o) => sum + (Number(o.total) || 0), 0);
  const active = orders.filter(o =>
    ["awaiting-payment", "preparing", "ready"].includes(normalizeStatus(o.status))
  ).length;
  const unpaid = orders.filter(o => normalizeStatus(o.status) === "awaiting-payment").length;
  el.innerHTML = `
    <div class="stat-card"><div class="number">${todayOrders.length}</div><div class="label">Orders Today</div></div>
    <div class="stat-card"><div class="number">₱${totalSales.toFixed(2)}</div><div class="label">Sales Today</div></div>
    <div class="stat-card"><div class="number">${unpaid}</div><div class="label">Awaiting Payment</div></div>
    <div class="stat-card"><div class="number">${active}</div><div class="label">Active Orders</div></div>`;
}

function formatWhen(value) {
  const d = value ? new Date(value) : null;
  return (d && !isNaN(d)) ? d.toLocaleString("en-PH", { dateStyle: "medium", timeStyle: "short" }) : String(value || "");
}

function orderItemsText(order, joiner = ", ") {
  return (order.items || []).map(c => {
    const item = (typeof getManagedMenu === "function" ? getManagedMenu() : []).find(m => String(m.id) === String(c.id));
    const name = item?.name || c.name || c.id || "Item";
    return `${name} ×${c.qty}`;
  }).filter(Boolean).join(joiner);
}

/* Numbered pages:  Showing 1 to 50 out of 230   [1] 2 3 … 5 › */
function pagerHtml(total, page, size) {
  const pages = Math.ceil(total / size);
  if (pages <= 1) return "";
  const from = (page - 1) * size + 1, to = Math.min(total, page * size);
  const nums = [];
  for (let i = 1; i <= pages; i++) if (i === 1 || i === pages || Math.abs(i - page) <= 1) nums.push(i);
  const btn = (label, pg, active, disabled) =>
    `<button type="button" class="btn btn-sm ${active ? "btn-primary" : "btn-outline"}" data-page="${pg}" ${disabled ? "disabled" : ""} style="min-width:2.2rem">${label}</button>`;
  let html = `<div class="pager-info section-subtitle" style="margin-top:1rem">Showing <strong>${from}</strong> to <strong>${to}</strong> out of <strong>${total}</strong> matches</div>
    <div class="pager" style="display:flex;gap:.35rem;flex-wrap:wrap;align-items:center;margin:.5rem 0 1.5rem">`;
  html += btn("‹", page - 1, false, page === 1);
  let prev = 0;
  nums.forEach(n => { if (prev && n - prev > 1) html += `<span>…</span>`; html += btn(n, n, n === page, false); prev = n; });
  html += btn("›", page + 1, false, page === pages) + `</div>`;
  return html;
}

function bindOrderActionClicks() {
  ["pay-queue", "orders-list"].forEach(cid => {
    const list = document.getElementById(cid);
    if (!list || list.dataset.actionsBound === "1") return;
    list.dataset.actionsBound = "1";
    list.addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-action]");
      if (!btn) return;
      const wrap = btn.closest("[data-order-id]");
      if (!wrap) return;
      const id = wrap.getAttribute("data-order-id");
      const action = btn.getAttribute("data-action");
      if (!id || !action) return;
      if (action === "denied") { denyOrder(id); return; }
      if (action === "no-show") { markNoShow(id); return; }
      updateOrderStatus(id, action);
    });
  });
  const more = document.getElementById("orders-more");
  if (more && more.dataset.bound !== "1") {
    more.dataset.bound = "1";
    more.addEventListener("click", e => {
      const b = e.target.closest("button[data-page]");
      if (b && !b.disabled) { _ordersPage = Number(b.dataset.page); renderOrders(); window.scrollTo({ top: 0 }); }
    });
  }
}

/* When does an unpaid order expire? (server sets the limits: students vs guests) */
function unpaidDeadline(order) {
  const mins = (order.studentId === "guest") ? _limits.guest : _limits.student;
  const base = new Date(order.unpaidSince || order.createdAt || order.date).getTime();
  return base + mins * 60e3;
}
/* Update the "mm:ss left" countdowns without redrawing the list */
function tickPayTimers() {
  document.querySelectorAll(".pay-timer").forEach(el => {
    const ms = Number(el.dataset.deadline) - serverNow();
    if (!(ms > 0)) { el.textContent = "expiring…"; el.style.color = "#dc2626"; return; }
    const sec = Math.ceil(ms / 1000);
    el.textContent = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
    el.style.color = sec <= 120 ? "#dc2626" : "";
  });
}

function orderCardHtml(order) {
  const status = normalizeStatus(order.status);
  const pay = typeof formatPayment === "function" ? formatPayment(order.payment) : order.payment;
  const when = order.date || order.createdAt || order.created_at || "";
  const sid = order.studentId || order.student_id || "";
  const otype = order.orderType || order.order_type || "";
  return `<div class="order-card ${status === "completed" ? "completed" : ""} ${status === "awaiting-payment" ? "awaiting-payment" : ""}">
      <div class="order-header">
        <span class="order-id">#${formatOrderNumber(order.id)}</span>
        <span class="status-badge status-${status}">${statusLabel(status)}</span>
      </div>
      <div class="order-items">${escapeHtml(orderItemsText(order) || "No items")}</div>
      <div class="order-meta">
        <strong>${escapeHtml(order.name)}</strong>
        ${sid ? (sid === "guest" ? `· <strong>GUEST</strong>` : `· ID: ${escapeHtml(sid)}`) : ""}
        ${otype ? `· <strong>${otype === "dine-in" ? "Dine-in" : "Take-out"}</strong>` : ""}
        · ₱${Number(order.total || 0).toFixed(2)}
        · ${escapeHtml(formatWhen(when))}
        ${order.payment ? `<br>Payment: <strong>${escapeHtml(pay)}</strong>` : ""}
        ${status === "awaiting-payment" ? `<br><em class="pay-hint">Pay at counter · <strong class="pay-timer" data-deadline="${unpaidDeadline(order)}"></strong> left before it is cancelled</em>` : ""}
        ${order.notes ? `<br>Note: ${escapeHtml(order.notes)}` : ""}
      </div>
      <div class="order-actions" data-order-id="${escapeHtml(String(order.id))}">
        ${status === "awaiting-payment" ? `<button type="button" class="btn btn-sm btn-primary" data-action="preparing">Payment Received → Start Preparing</button>` : ""}
        ${status === "awaiting-payment" ? `<button type="button" class="btn btn-sm btn-danger" data-action="denied">Deny Order</button>` : ""}
        ${status === "preparing" ? `<button type="button" class="btn btn-sm btn-accent" data-action="ready">Mark Ready</button>` : ""}
        ${status === "preparing" ? `<button type="button" class="btn btn-sm btn-outline" data-action="awaiting-payment">Back to Unpaid</button>` : ""}
        ${status === "ready" ? `<button type="button" class="btn btn-sm btn-success" data-action="completed">Complete (Picked Up)</button>` : ""}
        ${status === "ready" ? `<button type="button" class="btn btn-sm btn-danger" data-action="no-show">No-Show</button>` : ""}
      </div>
    </div>`;
}

/* Orders that match the search box */
/* Orders page shows only FRESH orders: today's, plus any order still being handled
   (unpaid / preparing / ready) from an earlier day. Old finished orders live in the Sales page. */
function isFreshOrder(order) {
  const st = normalizeStatus(order.status);
  if (["awaiting-payment", "preparing", "ready"].includes(st)) return true;
  const d = new Date(order.date || order.createdAt || "");
  return !isNaN(d) && d.toDateString() === new Date().toDateString();
}
function searchedOrders() {
  const search = (document.getElementById("order-search")?.value || "").trim().toLowerCase();
  return getOrders().filter(order => {
    if (!isFreshOrder(order)) return false;
    const sid = order.studentId || order.student_id || "";
    return !search || `${order.id} ${order.name || ""} ${sid}`.toLowerCase().includes(search);
  });
}
const _lastHtml = {};
function setHtmlIfChanged(el, html) {      // avoids redrawing (and the list jumping) when nothing changed
  if (_lastHtml[el.id] === html) return;
  _lastHtml[el.id] = html;
  el.innerHTML = html;
}

/* Draw the orders page: unpaid queue pinned on top, the rest below */
function renderOrders() {
  bindOrderActionClicks();
  const container = document.getElementById("orders-list");
  if (!container) return;
  const queueEl = document.getElementById("pay-queue");
  const moreEl = document.getElementById("orders-more");
  const filter = document.getElementById("order-status-filter")?.value || "active";
  const matches = searchedOrders();
  const byNewest = (a, b) => String(b.createdAt || b.id).localeCompare(String(a.createdAt || a.id));

  // 1) Waiting for payment — oldest first, so the person who has waited longest is on top
  const unpaid = matches.filter(o => normalizeStatus(o.status) === "awaiting-payment")
    .sort((a, b) => unpaidDeadline(a) - unpaidDeadline(b));
  const showQueue = ["active", "all", "awaiting-payment"].includes(filter);
  if (queueEl) {
    setHtmlIfChanged(queueEl, !showQueue ? "" : `<h3 class="pay-queue-title">Waiting for payment (${unpaid.length})</h3>` +
      (unpaid.length ? unpaid.map(orderCardHtml).join("") : `<p class="staff-empty">No unpaid orders${document.getElementById("order-search")?.value ? " match your search" : ""}.</p>`));
  }

  // 2) Everything else, newest first, 50 at a time
  const rest = matches.filter(o => {
    const st = normalizeStatus(o.status);
    if (st === "awaiting-payment") return false;          // already pinned above
    if (filter === "active") return st === "preparing" || st === "ready";
    if (filter === "all") return true;
    return st === filter;
  }).sort(byNewest);
  const pages = Math.max(1, Math.ceil(rest.length / PAGE_SIZE));
  if (_ordersPage > pages) _ordersPage = pages;
  const shown = rest.slice((_ordersPage - 1) * PAGE_SIZE, _ordersPage * PAGE_SIZE);
  setHtmlIfChanged(container, shown.length ? shown.map(orderCardHtml).join("")
    : (filter === "awaiting-payment" ? "" : `<p class="staff-empty">No matching orders found.</p>`));
  if (moreEl) setHtmlIfChanged(moreEl, pagerHtml(rest.length, _ordersPage, PAGE_SIZE));
  tickPayTimers();
}

/* ===== Kitchen queue (the server sorts it with a priority queue: rush first, then oldest) ===== */
let _dispatch = null;
async function refreshDispatch() {
  if (!document.getElementById("kitchen-queue")) return _dispatch;
  const r = await staffApi("staff/dispatch");
  if (r.ok) _dispatch = r.data;
  return _dispatch;
}

function renderKitchenQueue() {
  const el = document.getElementById("kitchen-queue");
  if (!el || !_dispatch) return;
  const preparing = Array.isArray(_dispatch.preparing) ? _dispatch.preparing : [];
  const rushCount = Number(_dispatch.counts?.rush) || 0;
  if (!preparing.length && !Number(_dispatch.counts?.awaitingPayment)) {
    setHtmlIfChanged(el, `<h3 class="kitchen-queue-title">Kitchen queue</h3><p class="staff-empty">No orders in the kitchen right now.</p>`);
    return;
  }
  const cards = preparing.map((order, index) => {
    const items = (order.items || []).map(it => `${it.name || it.id} ×${it.qty}`).join(", ");
    const id = escapeHtml(String(order.id));
    return `<div class="kitchen-card${order.rush ? " is-rush" : ""}">
      <div class="kitchen-card-head">
        <span class="kitchen-rank">${index + 1}</span>
        <span class="order-id">#${formatOrderNumber(order.id)}</span>
        ${order.rush ? `<span class="rush-badge">RUSH</span>` : ""}
      </div>
      <div class="kitchen-card-items">${escapeHtml(items || "No items")}</div>
      <div class="kitchen-card-actions">
        <button type="button" class="btn btn-sm ${order.rush ? "btn-outline" : "btn-accent"}" data-rush="${order.rush ? "0" : "1"}" data-id="${id}">${order.rush ? "Normal order" : "Mark rush"}</button>
      </div>
    </div>`;
  }).join("");
  setHtmlIfChanged(el, `<h3 class="kitchen-queue-title">Kitchen queue (${preparing.length})${rushCount ? ` · ${rushCount} rush` : ""}</h3>` +
    `<div class="kitchen-queue-grid">${cards}</div>${preparing.length ? "" : `<p class="staff-empty">Nothing cooking yet. Paid orders appear here automatically.</p>`}`);
}

async function toggleRush(orderId, rush) {
  const r = await staffApi(`staff/orders/${encodeURIComponent(orderId)}/rush`, { method: "POST", body: { rush: rush === "1" } });
  if (!r.ok) { alert(r.data.error || "Could not change the rush flag."); return; }
  await Promise.all([refreshOrders(), refreshDispatch()]);
  renderKitchenQueue();
  renderOrders();
}

/* Press Enter in the search box: mark the one matching unpaid order as paid */
function quickPayFromSearch() {
  const box = document.getElementById("order-search");
  const term = (box?.value || "").trim().toLowerCase();
  if (!term) return;
  const unpaid = searchedOrders().filter(o => normalizeStatus(o.status) === "awaiting-payment");
  const exact = unpaid.filter(o => String(o.id) === term);
  const target = exact.length === 1 ? exact[0] : (unpaid.length === 1 ? unpaid[0] : null);
  if (!target) {
    showToast(unpaid.length ? `${unpaid.length} unpaid orders match — type the full order number.` : "No unpaid order matches.");
    return;
  }
  if (!confirm(`Mark order #${formatOrderNumber(target.id)} (${target.name}, ₱${Number(target.total).toFixed(2)}) as PAID and start preparing?`)) return;
  box.value = "";
  updateOrderStatus(target.id, "preparing");
  box.focus();
}

/* Prefer shared list from script.js; fallback if script not loaded */
const richwellCanteenCategories = (typeof RICHWELL_CANTEEN_CATEGORIES !== "undefined")
  ? RICHWELL_CANTEEN_CATEGORIES
  : [
      { id: "meals", name: "Meals" },
      { id: "biscuits", name: "Biscuits" },
      { id: "drinks", name: "Drinks" },
      { id: "chips", name: "Chips" },
      { id: "ice-cream", name: "Ice Cream" },
      { id: "school-supply", name: "School Supply" },
      { id: "bread", name: "Bread" }
    ];
let activeInventoryCategory = "all";
let activeStaffMenuFilter = "all";

function getCategory(categoryId) {
  return richwellCanteenCategories.find(c => c.id === categoryId) || null;
}
function categoryName(categoryId) {
  return getCategory(categoryId)?.name || categoryId || "Uncategorized";
}
function normalizeCategory(value) {
  const id = String(value || "").trim().toLowerCase();
  if (richwellCanteenCategories.some(c => c.id === id)) return id;
  const map = {
    mains: "meals", "rice-meals": "meals", "group-meals": "meals", burgers: "meals", chicken: "meals", breakfast: "meals",
    sides: "chips", desserts: "ice-cream", featured: "meals", promos: "meals"
  };
  return map[id] || (richwellCanteenCategories.some(c => c.id === id) ? id : "meals");
}
function populateCategorySelect(selected = "") {
  const select = document.getElementById("product-category");
  if (!select) return;
  select.innerHTML = richwellCanteenCategories.map(c =>
    `<option value="${c.id}" ${c.id === selected ? "selected" : ""}>${escapeHtml(c.name)}</option>`
  ).join("");
}

/* Menu management helpers */
function getManagedMenu() {
  return (_menuCache || []).map(item => ({ ...item, category: normalizeCategory(item.category) }));
}
async function saveManagedMenu(items) {
  _menuCache = items;
  const r = await staffApi("staff/menu", { method: "PUT", body: { items } });
  if (!r.ok) alert(r.data.error || "Could not save the menu.");
  await refreshMenu();
  await refreshInventory();     // new products get a starting stock row on the server
  return r.ok;
}
function getProductById(id) {
  return getManagedMenu().find(item => String(item.id) === String(id));
}
function makeProductId(name) {
  const base = name.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "product";
  const items = getManagedMenu();
  let id = base, n = 2;
  while (items.some(item => item.id === id)) id = `${base}-${n++}`;
  return id;
}

// Product photos are stored as images/products/<product-name-slug>.jpg.
// Example: "Chicken Burger" -> "images/products/chicken-burger.jpg".
function makeProductImagePath(name) {
  const slug = String(name || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "product";
  return `images/products/${slug}.jpg`;
}

/* Add / edit product popup */
function openProductModal(productId = null) {
  const modal = document.getElementById("product-modal");
  const form = document.getElementById("product-form");
  const title = document.getElementById("product-modal-title");
  form.reset();
  populateCategorySelect();
  document.getElementById("product-id").value = "";
  document.getElementById("product-available").checked = true;
  if (productId !== null) {
    const product = getProductById(productId);
    if (!product) return;
    title.textContent = "Edit Product";
    document.getElementById("product-id").value = product.id;
    document.getElementById("product-name").value = product.name;
    populateCategorySelect(normalizeCategory(product.category));
    document.getElementById("product-price").value = product.price;
    document.getElementById("product-available").checked = product.available !== false;
  } else {
    title.textContent = "Add Product";
  }
  modal.classList.add("open");
  modal.setAttribute("aria-hidden", "false");
  setTimeout(() => document.getElementById("product-name").focus(), 50);
}
function closeProductModal() {
  const modal = document.getElementById("product-modal");
  if (!modal) return;
  modal.classList.remove("open");
  modal.setAttribute("aria-hidden", "true");
}
function normalizeProductName(name) {
  return String(name || "").trim().toLowerCase().replace(/\s+/g, " ");
}

/** Levenshtein edit distance between two strings */
function editDistance(a, b) {
  const m = a.length, n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const row = new Array(n + 1);
  for (let j = 0; j <= n; j++) row[j] = j;
  for (let i = 1; i <= m; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = row[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  return row[n];
}

/** True if two names are the same or only a small misspelling apart */
function isSimilarProductName(nameA, nameB) {
  const a = normalizeProductName(nameA);
  const b = normalizeProductName(nameB);
  if (!a || !b) return false;
  if (a === b) return true;
  const dist = editDistance(a, b);
  const maxLen = Math.max(a.length, b.length);
  // Allow at most 1–2 character differences depending on length
  if (maxLen <= 4) return dist <= 1;
  if (maxLen <= 8) return dist <= 2;
  return dist <= 3 || dist / maxLen <= 0.25;
}

async function saveProduct(event) {
  event.preventDefault();
  const id = document.getElementById("product-id").value.trim();
  const name = document.getElementById("product-name").value.trim();
  const category = normalizeCategory(document.getElementById("product-category").value);
  const price = parseFloat(document.getElementById("product-price").value);
  const image = makeProductImagePath(name);
  const available = document.getElementById("product-available").checked;
  if (!name || !category || !Number.isFinite(price) || price <= 0) {
    alert("Please enter a valid product name, category, and price greater than 0.");
    return;
  }
  const items = getManagedMenu();
  const activeDuplicate = items.find(item =>
    !item.deleted && String(item.id) !== id && isSimilarProductName(item.name, name)
  );
  if (activeDuplicate) {
    alert(`A similar product already exists: "${activeDuplicate.name}".\nUse a clearly different name.`);
    return;
  }
  if (!id) {
    const deletedMatch = items.find(item =>
      item.deleted && isSimilarProductName(item.name, name)
    );
    if (deletedMatch) {
      alert(
        `This product already exists in Deleted items ("${deletedMatch.name}").\n\n` +
        `Please restore it from Menu Management → Deleted to keep sales history and inventory linked to the same product.`
      );
      return;
    }
  }

  const productPayload = {
    id: id || makeProductId(name),
    name,
    category,
    price,
    image,
    emoji: "",
    description: "",
    tags: []
  };

  // Save to localStorage
  if (id) {
    const index = items.findIndex(item => String(item.id) === id);
    if (index === -1) { alert("Product could not be found."); return; }
    // keep the existing photo path; only brand-new products get a name-based path
    items[index] = { ...items[index], name, category, price, emoji: items[index].emoji || "", image: items[index].image || image, available };
  } else {
    items.push({ id: productPayload.id, name, category, price, emoji: "", image, available });
  }
  await saveManagedMenu(items);
  closeProductModal();
  renderMenuManagement();
  renderInventory();
  alert(id ? "Product updated successfully!" : "Product added successfully!");
}
async function deleteProduct(productId) {
  const product = getProductById(productId);
  if (!product) return;
  if (product.deleted) return;
  if (!confirm(`Delete "${product.name}"?\n\nIt will be hidden from the menu and inventory, but can be restored later.`)) return;

  const items = getManagedMenu();
  const index = items.findIndex(item => String(item.id) === String(productId));
  if (index === -1) return;
  items[index] = { ...items[index], deleted: true, available: false };
  await saveManagedMenu(items);
  renderMenuManagement();
  renderInventory();
  alert("Product deleted. You can restore it anytime from Menu Management.");
}
async function restoreProduct(productId) {
  const items = getManagedMenu();
  const product = items.find(item => String(item.id) === String(productId));
  if (!product || !product.deleted) return;
  const conflict = items.find(item =>
    !item.deleted && String(item.id) !== String(productId) && isSimilarProductName(item.name, product.name)
  );
  if (conflict) {
    alert(`Cannot restore — an active product already has a similar name: "${conflict.name}".`);
    return;
  }

  product.deleted = false;
  product.available = true;
  await saveManagedMenu(items);
  renderMenuManagement();
  renderInventory();
  alert(`"${product.name}" has been restored.`);
}
async function toggleProductAvailability(productId) {
  const items = getManagedMenu();
  const product = items.find(item => String(item.id) === String(productId));
  if (!product || product.deleted) return;
  product.available = product.available === false;
  await saveManagedMenu(items);
  renderMenuManagement();
}
function setStaffMenuFilter(filter) {
  activeStaffMenuFilter = filter || "all";
  populateStaffMenuFilters();
  renderMenuManagement();
}
function renderMenuManagement() {
  const container = document.getElementById("menu-management-list");
  if (!container) return;
  let items = getManagedMenu();
  if (activeStaffMenuFilter === "deleted") {
    items = items.filter(item => item.deleted);
  } else if (activeStaffMenuFilter && activeStaffMenuFilter !== "all") {
    items = items.filter(item => !item.deleted && normalizeCategory(item.category) === activeStaffMenuFilter);
  } else {
    // "all" — active first, then deleted at the bottom
    const active = items.filter(item => !item.deleted);
    const deleted = items.filter(item => item.deleted);
    items = active.concat(deleted);
  }
  if (!items.length) {
    container.innerHTML = activeStaffMenuFilter === "deleted"
      ? `<div class="menu-empty"><h3>No deleted products</h3><p>Deleted products will appear here so you can restore them.</p></div>`
      : activeStaffMenuFilter !== "all"
        ? `<div class="menu-empty"><h3>No products in this category</h3><p>Add a product under this category using the button above.</p></div>`
        : `<div class="menu-empty"><h3>No products yet</h3><p>Add your first Richwell Canteen product using the button above.</p></div>`;
    return;
  }
  container.innerHTML = items.map(item => {
    const img = typeof resolveProductImage === "function" ? resolveProductImage(item) : (item.image || "");
    const alt = String(item.name || "Product").replace(/"/g, "&quot;");
    const thumb = img
      ? `<span class="menu-management-emoji has-photo"><img src="${String(img).replace(/"/g, "&quot;")}" alt="${alt}" onerror="this.parentNode.classList.add('img-missing');this.remove();"></span>`
      : `<span class="menu-management-emoji img-missing" title="${alt}"></span>`;
    const safeId = String(item.id).replace(/'/g, "\\'");
    const isDeleted = !!item.deleted;
    const statusLabel = isDeleted ? "Deleted" : (item.available === false ? "Unavailable" : "Available");
    const statusClass = isDeleted || item.available === false ? "status-off" : "status-on";
    const cardClass = isDeleted ? "product-deleted" : (item.available === false ? "product-unavailable" : "");
    const actions = isDeleted
      ? `<button class="btn btn-sm btn-primary" onclick="restoreProduct('${safeId}')">Restore</button>`
      : `<button class="btn btn-sm btn-outline" onclick="openProductModal('${safeId}')">Edit</button>
         <button class="btn btn-sm btn-outline" onclick="toggleProductAvailability('${safeId}')">${item.available === false ? "Enable" : "Disable"}</button>
         <button class="btn btn-sm btn-danger" onclick="deleteProduct('${safeId}')">Delete</button>`;
    return `<div class="menu-management-card ${cardClass}">
      <div class="menu-management-info">
        ${thumb}
        <div><strong>${escapeHtml(item.name)}</strong><small>${escapeHtml(categoryName(normalizeCategory(item.category)))}</small></div>
      </div>
      <div class="menu-product-price"><span>Price</span><strong>₱${Number(item.price).toFixed(2)}</strong></div>
      <div class="menu-product-status">
        <span class="${statusClass}">${statusLabel}</span>
      </div>
      <div class="menu-product-actions">${actions}</div>
    </div>`;
  }).join("");
}

/** Build category filter buttons from shared richwellCanteenCategories list */
function buildCategoryFilters(containerId, activeFilter, onClickFnName, includeDeleted) {
  const wrap = document.getElementById(containerId);
  if (!wrap) return;
  const title = wrap.querySelector(".menu-sidebar-title");
  const titleHtml = title ? title.outerHTML : '<p class="menu-sidebar-title">Categories</p>';
  const buttons = [
    { id: "all", name: "All" },
    ...richwellCanteenCategories,
    ...(includeDeleted ? [{ id: "deleted", name: "Deleted" }] : [])
  ];
  wrap.innerHTML = titleHtml + buttons.map(c => {
    const active = c.id === activeFilter ? " active" : "";
    const extra = c.id === "deleted" ? " filter-btn-deleted" : "";
    return `<button type="button" class="filter-btn${active}${extra}" data-filter="${c.id}" onclick="${onClickFnName}('${c.id}')">${escapeHtml(c.name)}</button>`;
  }).join("");
}

function populateInventoryCategoryFilter() {
  buildCategoryFilters("inventory-category-filters", activeInventoryCategory, "setInventoryCategory", false);
}
function setInventoryCategory(categoryId) {
  activeInventoryCategory = categoryId || "all";
  populateInventoryCategoryFilter();
  renderInventory();
}

function populateStaffMenuFilters() {
  buildCategoryFilters("staff-menu-filters", activeStaffMenuFilter, "setStaffMenuFilter", true);
}
function renderInventory() {
  const body = document.getElementById("inventory-body");
  if (!body) return;
  const inv = getInventory();
  const allManagedItems = getManagedMenu().filter(item => !item.deleted);
  const managedItems = activeInventoryCategory === "all"
    ? allManagedItems
    : allManagedItems.filter(item => normalizeCategory(item.category) === activeInventoryCategory);
  const lowStockCount = allManagedItems.filter(item => (inv[item.id] ?? 0) <= 10).length;
  const alert = document.getElementById("inventory-alert");
  if (alert) {
    alert.textContent = lowStockCount
      ? ` ${lowStockCount} item${lowStockCount > 1 ? "s" : ""} need${lowStockCount === 1 ? "s" : ""} attention (10 or fewer in stock).`
      : " Inventory levels look good.";
  }
  populateInventoryCategoryFilter();
  if (!managedItems.length) {
    body.innerHTML = `<tr><td colspan="5" class="staff-empty-cell">No products in this category.</td></tr>`;
    return;
  }
  body.innerHTML = managedItems.map(item => {
    const stock = inv[item.id] ?? 0;
    const statusClass = stock <= 10 ? "stock-low" : "stock-ok";
    const statusText = stock <= 0 ? "Sold Out" : stock <= 10 ? "Low Stock" : "In Stock";
    const category = normalizeCategory(item.category);
    return `<tr>
      <td>${escapeHtml(item.name)}</td>
      <td>${escapeHtml(getCategory(category)?.name || categoryName(category))}</td>
      <td>₱${Number(item.price).toFixed(2)}</td>
      <td><input type="number" class="stock-input" data-id="${escapeHtml(item.id)}" value="${stock}" min="0"></td>
      <td class="${statusClass}">${statusText}</td>
    </tr>`;
  }).join("");
}
async function saveInventory() {
  // Send only the rows that were changed, so a stale screen can never overwrite newer stock numbers
  const changes = {};
  document.querySelectorAll(".stock-input").forEach(input => {
    if (String(input.value) !== String(input.defaultValue)) changes[input.dataset.id] = parseInt(input.value, 10) || 0;
  });
  if (!Object.keys(changes).length) { alert("No changes to save."); return; }
  const r = await staffApi("staff/inventory", { method: "PUT", body: { changes } });
  await refreshInventory();
  renderInventory();
  alert(r.ok ? "Inventory saved!" : (r.data.error || "Could not save inventory."));
}

function salesDateOk(order, mode, picked) {
  if (mode === "all") return true;
  const d = new Date(order.date || order.createdAt || order.created_at || "");
  if (isNaN(d)) return false;
  const day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const today = day(new Date()), od = day(d);
  if (mode === "today") return od === today;
  if (mode === "yesterday") return od === today - 864e5;
  if (mode === "week") return od >= today - 6 * 864e5 && od <= today;
  if (mode === "custom") { if (!picked) return true; const [y, m, dd] = picked.split("-").map(Number); return od === new Date(y, m - 1, dd).getTime(); }
  return true;
}
function renderSales() {
  const body = document.getElementById("sales-body");
  if (!body) return;
  const term = (document.getElementById("sales-search")?.value || "").trim().toLowerCase();
  const dateMode = document.getElementById("sales-date")?.value || "all";
  const picked = document.getElementById("sales-date-pick")?.value || "";
  const statusMode = document.getElementById("sales-status")?.value || "all";
  const PAID = ["preparing", "ready", "completed"], LOST = ["cancelled", "denied", "no-show", "refunded"];
  const all = getOrders().slice().sort((a, b) => {
    const da = String(a.date || a.createdAt || a.created_at || a.id || "");
    const db = String(b.date || b.createdAt || b.created_at || b.id || "");
    return db.localeCompare(da);
  }).filter(o => {
    const st = normalizeStatus(o.status);
    if (statusMode === "paid" && !PAID.includes(st)) return false;
    if (statusMode === "unpaid" && st !== "awaiting-payment") return false;
    if (statusMode === "lost" && !LOST.includes(st)) return false;
    if (!salesDateOk(o, dateMode, picked)) return false;
    const sid = o.studentId || o.student_id || "";
    return !term || `${o.id} ${o.name || ""} ${sid}`.toLowerCase().includes(term);
  });
  const paidTotal = all.filter(o => PAID.includes(normalizeStatus(o.status))).reduce((t, o) => t + (Number(o.total) || 0), 0);
  const paidCount = all.filter(o => PAID.includes(normalizeStatus(o.status))).length;
  const sum = document.getElementById("sales-summary");
  if (sum) sum.textContent = `${all.length} order${all.length === 1 ? "" : "s"} shown · ${paidCount} paid · Paid total: ₱${paidTotal.toFixed(2)}`;
  const more = document.getElementById("sales-more");
  if (!all.length) {
    body.innerHTML = `<tr><td colspan="7" class="staff-empty-cell">No orders found.</td></tr>`;
    if (more) more.innerHTML = "";
    return;
  }
  const spages = Math.max(1, Math.ceil(all.length / PAGE_SIZE));
  if (_salesPage > spages) _salesPage = spages;
  const orders = all.slice((_salesPage - 1) * PAGE_SIZE, _salesPage * PAGE_SIZE);
  body.innerHTML = orders.map(order => {
    const status = normalizeStatus(order.status);
    const itemsText = (order.items || []).map(c => {
      const item = getManagedMenu().find(m => String(m.id) === String(c.id));
      return item ? `${item.name}×${c.qty}` : (c.name ? `${c.name}×${c.qty}` : "");
    }).filter(Boolean).join(", ");
    const when = order.date || order.createdAt || order.created_at || "";
    const sid = order.studentId || order.student_id || "";
    return `<tr>
      <td>#${formatOrderNumber(order.id)}</td>
      <td>${escapeHtml(order.name)}${sid ? ` (${sid === "guest" ? "Guest" : escapeHtml(sid)})` : ""}</td>
      <td class="sales-items">${escapeHtml(itemsText)}</td>
      <td><strong>₱${Number(order.total || 0).toFixed(2)}</strong></td>
      <td>${escapeHtml(order.orderType || order.order_type || order.pickup || "")}</td>
      <td class="sales-date">${escapeHtml(formatWhen(when))}</td>
      <td><span class="status-badge status-${status}">${status}</span></td>
    </tr>`;
  }).join("");
  if (more) {
    more.innerHTML = pagerHtml(all.length, _salesPage, PAGE_SIZE);
    if (more.dataset.bound !== "1") {
      more.dataset.bound = "1";
      more.addEventListener("click", e => {
        const b = e.target.closest("button[data-page]");
        if (b && !b.disabled) { _salesPage = Number(b.dataset.page); renderSales(); }
      });
    }
  }
}

/* No-Show tab: paid orders that were not picked up (never counted as sales) */
function renderNoShow() {
  const body = document.getElementById("noshow-body");
  if (!body) return;
  const term = (document.getElementById("noshow-search")?.value || "").trim().toLowerCase();
  const dateMode = document.getElementById("noshow-date")?.value || "all";
  const picked = document.getElementById("noshow-date-pick")?.value || "";
  const viewMode = document.getElementById("noshow-status")?.value || "no-show";
  const isManager = (getStaffUser() || {}).role === "manager";
  const list = getOrders().filter(o => normalizeStatus(o.status) === viewMode).filter(o => {
    if (!salesDateOk(o, dateMode, picked)) return false;
    const sid = o.studentId || o.student_id || "";
    return !term || `${o.id} ${o.name || ""} ${sid}`.toLowerCase().includes(term);
  }).sort((a, b) => String(b.createdAt || b.id).localeCompare(String(a.createdAt || a.id)));
  const total = list.reduce((t, o) => t + (Number(o.total) || 0), 0);
  const sum = document.getElementById("noshow-summary");
  if (sum) sum.textContent = viewMode === "refunded"
    ? `${list.length} refunded order${list.length === 1 ? "" : "s"} · ₱${total.toFixed(2)} refunded`
    : `${list.length} no-show order${list.length === 1 ? "" : "s"} · ₱${total.toFixed(2)} paid but not picked up (not counted in sales)`;
  if (!list.length) { setHtmlIfChanged(body, `<tr><td colspan="7" class="staff-empty-cell">No orders found.</td></tr>`); return; }
  setHtmlIfChanged(body, list.slice(0, 200).map(order => {
    const itemsText = (order.items || []).map(c => c.name ? `${c.name}×${c.qty}` : "").filter(Boolean).join(", ");
    const sid = order.studentId || order.student_id || "";
    return `<tr>
      <td>#${formatOrderNumber(order.id)}</td>
      <td>${escapeHtml(order.name)}${sid ? ` (${sid === "guest" ? "Guest" : escapeHtml(sid)})` : ""}</td>
      <td class="sales-items">${escapeHtml(itemsText)}</td>
      <td><strong>₱${Number(order.total || 0).toFixed(2)}</strong></td>
      <td>${escapeHtml(order.orderType || order.order_type || "")}</td>
      <td class="sales-date">${escapeHtml(formatWhen(order.date || order.createdAt || ""))}</td>
      <td>${viewMode === "no-show" && isManager
        ? `<button type="button" class="btn btn-sm btn-primary" data-noshow-action="reorder" data-id="${escapeHtml(order.id)}">Order Again</button> <button type="button" class="btn btn-sm btn-danger" data-noshow-action="refund" data-id="${escapeHtml(order.id)}">Refund</button>`
        : (viewMode === "no-show" ? "Manager only" : "Refunded")}</td>
    </tr>`;
  }).join(""));
}
async function resolveNoShowOrder(id, action) {
  const msg = action === "refund"
    ? "Refund this order? Give the money back to the customer. This cannot be undone."
    : "Order this again? The customer already paid, so it goes straight to Preparing and the items are taken from stock again.";
  if (!confirm(msg)) return;
  const r = await staffApi(`staff/orders/${encodeURIComponent(id)}/resolve`, { method: "POST", body: { action } });
  if (!r.ok) alert(r.data.error || "Could not update the order.");
  else showToast(action === "refund" ? "Order refunded." : "Order sent to the kitchen (Preparing).");
  await refreshOrders();
  renderNoShow();
}

/* Digital Display Board */
function formatOrderNumber(id) {
  const digits = String(id ?? "").replace(/\D/g, "");
  return digits || String(id ?? "");
}
function queueNumber(order) {
  return formatOrderNumber(order.id);
}
function renderDisplayBoard() {
  const readyEl = document.getElementById("ready-numbers");
  const prepEl = document.getElementById("preparing-numbers");
  if (!readyEl || !prepEl) return;
  const orders = getOrders();
  const byIdDesc = (a, b) => Number(b.id) - Number(a.id) || String(b.id).localeCompare(String(a.id));
  // Only paid orders appear on the kitchen TV (preparing / ready)
  const ready = orders.filter(o => normalizeStatus(o.status) === "ready").sort(byIdDesc);
  const preparing = orders.filter(o => normalizeStatus(o.status) === "preparing").sort(byIdDesc);
  readyEl.innerHTML = ready.length
    ? ready.map(o => `<div class="queue-number ready">${queueNumber(o)}</div>`).join("")
    : `<div class="empty-state">No orders ready yet</div>`;
  prepEl.innerHTML = preparing.length
    ? preparing.map(o => `<div class="queue-number preparing">${queueNumber(o)}</div>`).join("")
    : `<div class="empty-state">—</div>`;
}
let displayBoardTimer = null;
function startDisplayBoard() {
  renderDisplayBoard();
  if (displayBoardTimer) clearInterval(displayBoardTimer);
  displayBoardTimer = setInterval(() => {
    renderDisplayBoard();
  }, 5000);
}


/* ========== Student Records (invented school database) ========== */
async function initStudentRecords() {
  await refreshStudents();
  const sel = document.getElementById("student-status-filter");
  ENROLLMENT_STATUSES.forEach(st => sel.insertAdjacentHTML("beforeend", `<option value="${st}">${st}</option>`));
  document.getElementById("student-form-status").innerHTML =
    ENROLLMENT_STATUSES.map(st => `<option value="${st}">${st}</option>`).join("");
  document.getElementById("student-search")?.addEventListener("input", renderStudents);
  sel.addEventListener("change", renderStudents);
  document.getElementById("students-body").addEventListener("change", async e => {
    const el = e.target.closest("select[data-student-status]");
    if (!el) return;
    const list = getStudents().map(x => ({ ...x }));
    const st = list.find(x => String(x.studentId) === el.dataset.studentStatus);
    if (st) { st.enrollmentStatus = el.value; await saveSchoolDatabase(list); }
    renderStudents();
  });
  document.getElementById("students-body").addEventListener("click", e => {
    const btn = e.target.closest("button[data-student-action]");
    if (!btn) return;
    if (btn.dataset.studentAction === "edit") openStudentModal(btn.dataset.id);
    if (btn.dataset.studentAction === "delete") deleteStudent(btn.dataset.id);
  });
  renderStudents();
}
function renderStudents() {
  const body = document.getElementById("students-body");
  if (!body) return;
  const q = (document.getElementById("student-search")?.value || "").trim().toLowerCase();
  const f = document.getElementById("student-status-filter")?.value || "all";
  const all = getStudents();
  const list = all.filter(s => {
    const status = s.enrollmentStatus || (isStudentEnrolled(s) ? "Enrolled" : "Not Enrolled");
    return (f === "all" || status === f) && (!q || `${s.studentId} ${s.name}`.toLowerCase().includes(q));
  }).sort((a, b) => String(a.studentId).localeCompare(String(b.studentId)));
  const count = document.getElementById("student-count");
  if (count) count.textContent = `${list.length} of ${all.length} students`;
  if (!list.length) { body.innerHTML = `<tr><td colspan="6" class="staff-empty-cell">No students found.</td></tr>`; return; }
  body.innerHTML = list.map(s => {
    const status = s.enrollmentStatus || (isStudentEnrolled(s) ? "Enrolled" : "Not Enrolled");
    const id = escapeHtml(s.studentId);
    const opts = ENROLLMENT_STATUSES.map(st => `<option value="${st}" ${st === status ? "selected" : ""}>${st}</option>`).join("");
    return `<tr>
      <td>${id}</td><td>${escapeHtml(s.name)}</td><td>${escapeHtml(s.course || "")}</td><td>${escapeHtml(s.year || "")}</td>
      <td><select class="student-status-select ${status === "Enrolled" ? "st-enrolled" : "st-other"}" data-student-status="${id}">${opts}</select></td>
      <td class="student-actions">
        <button class="btn btn-sm btn-outline" data-student-action="edit" data-id="${id}">Edit</button>
        <button class="btn btn-sm btn-danger" data-student-action="delete" data-id="${id}">Delete</button>
      </td></tr>`;
  }).join("");
}
function openStudentModal(studentId = null) {
  const modal = document.getElementById("student-modal");
  document.getElementById("student-form").reset();
  document.getElementById("student-orig-id").value = "";
  document.getElementById("student-modal-title").textContent = "Add Student";
  if (studentId !== null) {
    const s = getStudents().find(x => String(x.studentId) === String(studentId));
    if (!s) return;
    document.getElementById("student-modal-title").textContent = "Edit Student";
    document.getElementById("student-orig-id").value = s.studentId;
    document.getElementById("student-form-id").value = s.studentId;
    document.getElementById("student-form-name").value = s.name;
    document.getElementById("student-form-course").value = s.course || "";
    document.getElementById("student-form-year").value = String(s.year || 1);
    document.getElementById("student-form-status").value = s.enrollmentStatus || (isStudentEnrolled(s) ? "Enrolled" : "Not Enrolled");
  }
  modal.classList.add("open"); modal.setAttribute("aria-hidden", "false");
  setTimeout(() => document.getElementById("student-form-id").focus(), 50);
}
function closeStudentModal() {
  const m = document.getElementById("student-modal");
  if (m) { m.classList.remove("open"); m.setAttribute("aria-hidden", "true"); }
}
async function saveStudent(e) {
  e.preventDefault();
  const orig = document.getElementById("student-orig-id").value;
  const studentId = document.getElementById("student-form-id").value.trim();
  const name = document.getElementById("student-form-name").value.trim().replace(/\s+/g, " ");
  if (!/^[0-9]+$/.test(studentId)) { alert("Student ID must contain numbers only."); return; }
  if (!/^[\p{L}][\p{L}.]*(?:[ '’\-][\p{L}][\p{L}.]*)*$/u.test(name)) { alert("Name may contain letters, spaces, hyphens and periods only."); return; }
  const list = getStudents().map(x => ({ ...x }));
  if (list.some(s => String(s.studentId) === studentId && String(s.studentId) !== orig)) { alert("That Student ID already exists."); return; }
  const rec = {
    studentId, name,
    course: document.getElementById("student-form-course").value.trim().toUpperCase(),
    year: Number(document.getElementById("student-form-year").value) || 1,
    enrollmentStatus: document.getElementById("student-form-status").value,
    schoolYear: "2026-2027", semester: "1st Semester"
  };
  const i = list.findIndex(s => String(s.studentId) === orig);
  if (orig && i !== -1) list[i] = { ...list[i], ...rec }; else list.push(rec);
  if (!(await saveSchoolDatabase(list))) return;
  closeStudentModal(); renderStudents();
}
async function deleteStudent(id) {
  const s = getStudents().find(x => String(x.studentId) === String(id));
  if (!s || !confirm(`Delete ${s.name} (${s.studentId}) from the school database?`)) return;
  await saveSchoolDatabase(getStudents().filter(x => String(x.studentId) !== String(id)));
  renderStudents();
}
async function resetSchoolDatabase() {
  if (!confirm("Reset the school database to the default records? Your changes will be lost.")) return;
  const r = await staffApi("staff/students/reset", { method: "POST", body: {} });
  if (!r.ok) { alert(r.data.error || "Could not reset the school database."); return; }
  await refreshStudents(); renderStudents();
}
