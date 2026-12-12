/* Student kiosk JS – menu, cart, and place order */

/* Path helpers so files work from /student/ or /staff/ folder */
function appBase() {
  const path = (location.pathname || "").replace(/\\/g, "/");
  return (path.includes("/student/") || path.includes("/staff/")) ? "../" : "";
}
function pathTo(t) { return appBase() + t; }

/* ---------- server API helper ---------- */
async function apiFetch(path, options = {}) {
  const opts = Object.assign({ credentials: "same-origin", cache: "no-store", headers: {} }, options);
  if (opts.body && typeof opts.body !== "string") opts.body = JSON.stringify(opts.body);
  if (opts.body) opts.headers = Object.assign({ "Content-Type": "application/json" }, opts.headers);
  let res;
  try { res = await fetch(pathTo("api/" + path), opts); }
  catch { return { ok: false, status: 0, data: { error: "Cannot reach the server. Check your connection." } }; }
  let data = null;
  try { data = await res.json(); } catch {}
  return { ok: res.ok, status: res.status, data: data || {} };
}

const ENROLLMENT_STATUSES = ["Enrolled", "Not Enrolled", "On Leave", "Dropped", "Graduated"];
/** Only the exact status "Enrolled" may order */
function isStudentEnrolled(student) {
  return !!student && String(student.enrollmentStatus || "").trim().toLowerCase() === "enrolled";
}

/** Ask the SERVER (school database) whether this student may order.
 *  Returns { status: "ok" | "not-found" | "not-enrolled" | "error", student?, message? } */
async function verifyStudent(studentId) {
  const r = await apiFetch("verify-student", { method: "POST", body: { studentId: String(studentId || "").trim() } });
  if (r.status === 429) return { status: "error", message: r.data.error };
  if (!r.ok || !r.data.status) return { status: "error" };
  return r.data;
}
function verifyMessage(status, student) {
  const st = student && student.enrollmentStatus && student.enrollmentStatus !== "Not Enrolled" ? ` (status: ${student.enrollmentStatus})` : "";
  return {
    "not-found": "Student ID not found in the school records. Please check your ID or contact the staff.",
    "not-enrolled": "This Student ID is not currently enrolled" + st + ". Please see the registrar or staff.",
    "error": "Cannot reach the school records right now. Please try again or call the staff."
  }[status] || "Verification failed.";
}

/** Shared category list (student filters + staff menu/inventory) */
const RICHWELL_CANTEEN_CATEGORIES = [
  { id: "meals", name: "Meals" },
  { id: "biscuits", name: "Biscuits" },
  { id: "drinks", name: "Drinks" },
  { id: "chips", name: "Chips" },
  { id: "ice-cream", name: "Ice Cream" },
  { id: "school-supply", name: "School Supply" },
  { id: "bread", name: "Bread" }
];

/* Menu + live stock come from the server (shared by every device) */
let _liveMenu = null;
let _liveInventory = {};
async function fetchLiveCatalog() {
  const r = await apiFetch("menu");
  if (r.ok && Array.isArray(r.data.items)) {
    _liveMenu = r.data.items;
    _liveInventory = {};
    _liveMenu.forEach(m => { _liveInventory[m.id] = Number(m.stock) || 0; });
    return true;
  }
  return false;
}

/* Student name, number, and order type (dine-in/take-out) */
function getKioskSession() {
  try {
    const v = JSON.parse(sessionStorage.getItem("richwellCanteenKioskSession") || "null");
    if (!v || typeof v !== "object") return null;
    const name = String(v.name || "").trim();
    const studentId = String(v.studentId || "").trim();
    const orderType = String(v.orderType || "").trim().toLowerCase();
    if (!name || !studentId) return null;
    return { name, studentId, orderType: (orderType === "dine-in" || orderType === "take-out") ? orderType : "" };
  } catch { return null; }
}
function saveKioskSession(data) {
  const prev = getKioskSession() || {};
  const next = {
    name: String(data.name != null ? data.name : prev.name || "").trim(),
    studentId: String(data.studentId != null ? data.studentId : prev.studentId || "").trim(),
    orderType: String(data.orderType != null ? data.orderType : prev.orderType || "").trim().toLowerCase()
  };
  if (next.orderType !== "dine-in" && next.orderType !== "take-out") next.orderType = "";
  try { sessionStorage.setItem("richwellCanteenKioskSession", JSON.stringify(next)); } catch {}
  return next;
}
function clearKioskSession() {
  try { sessionStorage.removeItem("richwellCanteenKioskSession"); } catch {}
  saveCart([]);
}
function updateNavStartOver() {
  const btn = document.getElementById("nav-start-over");
  if (!btn) return;
  const s = getKioskSession();
  btn.style.display = (s && s.name && s.studentId) ? "" : "none";
}
function kioskStartOver() {
  if (!confirm("Start over? This clears the cart and student details.")) return;
  clearKioskSession();
  saveCart([]);
  updateCartBadge();
  location.href = pathTo("student/menu.html");
}
function isKioskReady() {
  const s = getKioskSession();
  return !!(s && s.name && s.studentId && s.orderType);
}
function requireKioskIdentity() {
  if (isKioskReady()) return getKioskSession();
  const s = getKioskSession();
  showToast(!s || !s.name || !s.studentId ? "Enter your registered Student ID first" : "Choose Dine-in or Take-out first");
  document.getElementById("kiosk-identity")?.scrollIntoView({ behavior: "smooth", block: "center" });
  return null;
}
function orderTypeLabel(type) {
  return type === "dine-in" ? "Dine-in" : type === "take-out" ? "Take-out" : "—";
}
function updateKioskMenuLock() {
  const ready = isKioskReady();
  document.querySelectorAll(".menu-filters, #menu-grid, .menu-intro").forEach(el => {
    if (el) el.style.display = ready ? "" : "none";
  });
  const lock = document.getElementById("kiosk-menu-lock");
  if (lock) lock.style.display = ready ? "none" : "block";
}

function escapeHtml(value) {
  return String(value == null ? "" : value).replace(/[&<>"']/g, ch =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}
function loadJSON(key, fallback) {
  try {
    const v = JSON.parse(localStorage.getItem(key));
    return v == null ? fallback : v;
  } catch { return fallback; }
}
function saveJSON(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
}
function readStoredArray(key) {
  const v = loadJSON(key, []);
  return Array.isArray(v) ? v : [];
}

function resolveProductImage(item) {
  if (!item) return "";
  let img = String(item.image || "").trim();
  if (img && !img.includes("/") && !/^https?:\/\//i.test(img)) {
    if (!/\.(jpe?g|png|webp|gif)$/i.test(img)) img += ".jpg";
    img = "images/" + img.replace(/^images\//i, "");
  }
  if (!img && item.id) img = "images/" + item.id + ".jpg";
  if (img && !/^https?:\/\//i.test(img) && !img.startsWith("../") && !img.startsWith("/")) img = appBase() + img;
  return img;
}
function productThumb(item, className = "menu-item-img") {
  const img = resolveProductImage(item);
  const alt = escapeHtml((item && item.name) ? item.name : "Product");
  if (img) {
    return `<div class="${className} has-photo"><img src="${escapeHtml(img)}" alt="${alt}" onerror="this.onerror=null;this.parentNode.classList.add('img-missing');this.remove();"></div>`;
  }
  return `<div class="${className} img-missing" role="img" aria-label="${alt}"></div>`;
}

function getStoredInventory() { return _liveInventory || {}; }
function getDisplayMenu() { return _liveMenu || []; }

/* Cart stored in localStorage */
function getCart() { return readStoredArray("richwellCanteenCart"); }
function saveCart(cart) { saveJSON("richwellCanteenCart", cart); updateCartBadge(); }
function getStock(itemId) {
  const v = Number(getStoredInventory()[itemId]);
  return Number.isFinite(v) ? Math.max(0, v) : 0;
}
function orderButtonHtml(item, soldOut) {
  if (soldOut) return '<button class="btn btn-sm btn-block btn-disabled" disabled>Sold Out</button>';
  const safeId = String(item.id).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
  return `<button type="button" class="btn btn-primary btn-sm btn-block" onclick="addToCart('${safeId}')">Add to Cart</button>`;
}

/* Add / remove / change qty in cart */
function addToCart(itemId) {
  if (!requireKioskIdentity()) return;
  const stock = getStock(itemId);
  if (stock <= 0) { showToast("This item is sold out."); return; }
  const cart = getCart();
  const existing = cart.find(i => String(i.id) === String(itemId));
  const currentQty = existing ? (parseInt(existing.qty, 10) || 0) : 0;
  if (currentQty >= stock) {
    showToast(`Only ${stock} available for this item.`);
    return;
  }
  if (existing) existing.qty += 1;
  else cart.push({ id: itemId, qty: 1 });
  saveCart(cart);
  showToast("Added to cart!");
}
function removeFromCart(itemId) {
  saveCart(getCart().filter(i => String(i.id) !== String(itemId)));
}
function updateQty(itemId, delta) {
  const cart = getCart();
  const item = cart.find(i => String(i.id) === String(itemId));
  if (!item) return;
  const currentQty = parseInt(item.qty, 10) || 0;
  let newQty = currentQty + delta;
  if (newQty <= 0) { removeFromCart(itemId); return; }
  const stock = getStock(itemId);
  if (newQty > stock) {
    newQty = stock;
    showToast(`Only ${stock} available for this item.`);
    if (newQty === currentQty) return;
    if (newQty <= 0) { removeFromCart(itemId); return; }
  }
  item.qty = newQty;
  saveCart(cart);
}

function getCartTotal() {
  const catalog = getDisplayMenu();
  return getCart().reduce((sum, c) => {
    const item = catalog.find(m => String(m.id) === String(c.id));
    return sum + (item ? item.price * c.qty : 0);
  }, 0);
}
function getCartCount() { return getCart().reduce((sum, i) => sum + i.qty, 0); }

function updatePortalCartBadge() {
  const count = getCartCount();
  document.querySelectorAll(".portal-cart-count").forEach(el => {
    el.textContent = count;
    el.style.display = count > 0 ? "inline-flex" : "none";
  });
}
function updatePortalCartBar() {
  const count = getCartCount(), total = getCartTotal();
  const bar = document.getElementById("portal-cart-bar");
  if (bar) {
    const countEl = document.getElementById("portal-cart-bar-count");
    const totalEl = document.getElementById("portal-cart-bar-total");
    if (countEl) countEl.textContent = count;
    if (totalEl) totalEl.textContent = `₱${total.toFixed(2)}`;
    bar.classList.toggle("show", count > 0);
  }
  const moreBar = document.getElementById("portal-order-more-bar");
  if (moreBar) {
    const countEl = document.getElementById("portal-order-more-count");
    const totalEl = document.getElementById("portal-order-more-total");
    if (countEl) countEl.textContent = count;
    if (totalEl) totalEl.textContent = `₱${total.toFixed(2)}`;
    moreBar.classList.toggle("show", count > 0);
  }
  document.body.classList.toggle("has-portal-cart-bar", count > 0);
}
function refreshPortalCartUI() { updatePortalCartBadge(); updatePortalCartBar(); }
function updateCartBadge() { refreshPortalCartUI(); }

function showToast(message) {
  let toast = document.getElementById("toast");
  if (!toast) { toast = document.createElement("div"); toast.id = "toast"; document.body.appendChild(toast); }
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(window.richwellCanteenToastTimer);
  window.richwellCanteenToastTimer = setTimeout(() => toast.classList.remove("show"), 2200);
}

/* Build HTML for one menu card */
function menuCardHtml(item) {
  const stock = getStock(item.id);
  const soldOut = stock <= 0;
  const stockClass = soldOut ? "stock-empty" : stock <= 10 ? "stock-low" : "stock-ok";
  return `<div class="card menu-item ${soldOut ? "sold-out" : ""}">
    ${productThumb(item)}
    <div class="menu-item-body">
      <h3>${escapeHtml(item.name)}</h3>
      <p>${escapeHtml(item.description || "")}</p>
      <div class="menu-item-meta">
        <span class="price">₱${Number(item.price).toFixed(2)}</span>
        <div class="tags">
          ${(item.tags || []).map(t => `<span class="tag ${t}">${t}</span>`).join("")}
          <span class="tag tag-stock ${stockClass}">${soldOut ? "Stock: 0" : `Stock: ${stock}`}</span>
          ${soldOut ? '<span class="tag tag-sold-out">Sold Out</span>' : ""}
        </div>
      </div>
      ${orderButtonHtml(item, soldOut)}
    </div>
  </div>`;
}
/* Draw the menu grid and apply filters */
function renderMenu(filter = "all") {
  const grid = document.getElementById("menu-grid");
  if (!grid) return;
  if (_liveMenu === null) { grid.innerHTML = `<p class="no-results">Cannot reach the server. Please call the staff.</p>`; return; }
  let items = getDisplayMenu();
  if (filter !== "all") items = items.filter(i => i.category === filter);
  grid.innerHTML = items.length ? items.map(menuCardHtml).join("") : `<p class="no-results">No items found.</p>`;
}
/* Start the menu page */
function initMenuPage() {
  if (!document.getElementById("menu-grid")) return;
  // Build category filters from shared list (avoid duplicated HTML)
  const sidebar = document.querySelector(".menu-filters.menu-sidebar");
  if (sidebar && !sidebar.dataset.built) {
    sidebar.dataset.built = "1";
    const title = sidebar.querySelector(".menu-sidebar-title");
    const titleHtml = title ? title.outerHTML : '<p class="menu-sidebar-title">Categories</p>';
    sidebar.innerHTML = titleHtml +
      `<button type="button" class="filter-btn active" data-filter="all">All</button>` +
      RICHWELL_CANTEEN_CATEGORIES.map(c =>
        `<button type="button" class="filter-btn" data-filter="${c.id}">${c.name}</button>`
      ).join("");
  }
  updateKioskMenuLock();
  if (isKioskReady()) renderMenu();
  updatePortalCartBar();
  document.querySelectorAll(".filter-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".filter-btn").forEach(b => b.classList.remove("active"));
      btn.classList.add("active");
      renderMenu(btn.dataset.filter);
    });
  });
}

function formatPayment(method) {
  const labels = { cash: "Cash on Pickup", gcash: "GCash" };
  return labels[(method || "").toLowerCase()] || method || "—";
}
function renderDashboardCart() {
  const container = document.getElementById("dashboard-cart");
  if (!container) return;
  // Drop items that are no longer on the menu (deleted/disabled) so they can't block checkout
  if (_liveMenu) {
    const live = getCart().filter(c => _liveMenu.some(m => String(m.id) === String(c.id)));
    if (live.length !== getCart().length) saveCart(live);
  }
  const cart = getCart();
  if (!cart.length) {
    container.innerHTML = `<div class="empty-cart"><h3>Your cart is empty</h3><p>Browse the menu and add items, then come back here to checkout.</p><a href="${pathTo("student/menu.html")}" class="btn btn-primary mt-1">Browse Menu</a></div>`;
    return;
  }
  let hasOverStock = false;
  const itemsHtml = cart.map(c => {
    const item = getDisplayMenu().find(m => String(m.id) === String(c.id));
    if (!item) return "";
    const safeId = String(item.id).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
    const stock = getStock(item.id);
    const qty = parseInt(c.qty, 10) || 0;
    const atMax = qty >= stock;
    const overStock = qty > stock;
    if (overStock) hasOverStock = true;
    let stockLabel = `Available: ${stock}`;
    if (overStock) stockLabel = `Only ${stock} left (you have ${qty})`;
    else if (qty >= stock) stockLabel = `Only ${stock} left`;
    return `<div class="cart-item${overStock ? " cart-item-over" : ""}">
      ${productThumb(item, "cart-item-emoji")}
      <div class="cart-item-info"><h4>${escapeHtml(item.name)}</h4><div class="price">₱${Number(item.price).toFixed(2)} each</div>
      <div class="cart-stock-info ${overStock ? "stock-over" : atMax ? "stock-max" : ""}">${stockLabel}</div></div>
      <div class="qty-controls">
        <button type="button" class="qty-btn" onclick="dashboardChangeQty('${safeId}', -1)">−</button>
        <span class="qty-value">${c.qty}</span>
        <button type="button" class="qty-btn" onclick="dashboardChangeQty('${safeId}', 1)" ${atMax ? `disabled title="Only ${stock} available"` : ""}>+</button>
      </div>
      <button type="button" class="remove-btn" onclick="dashboardRemoveItem('${safeId}')" title="Remove">Remove</button>
    </div>`;
  }).join("");
  const total = getCartTotal();
  container.innerHTML = `
    <div class="cart-layout">
      <div class="cart-items">${itemsHtml}</div>
      <div class="order-summary">
        <h3>Checkout</h3>
        <div class="summary-row"><span>Order type</span><span id="checkout-order-type">${escapeHtml(orderTypeLabel((getKioskSession() || {}).orderType))}</span></div>
        <div class="summary-row"><span>Subtotal</span><span>₱${total.toFixed(2)}</span></div>
        <div class="summary-row"><span>Service fee</span><span>₱0.00</span></div>
        <div class="summary-row total"><span>Total</span><span>₱${total.toFixed(2)}</span></div>
        ${hasOverStock ? `<div class="cart-stock-warning">Some items exceed available stock. Reduce quantity before placing order.</div>` : ""}
        <form id="dashboard-checkout-form" class="mt-2">
          <div class="form-group"><label for="customer-name">Full Name</label>
            <input type="text" id="customer-name" required maxlength="60" readonly>
          </div>
          <div class="form-group"><label for="student-id">Student Number</label>
            <input type="text" id="student-id" required maxlength="30" readonly>
          </div>
          <div class="form-group"><label for="payment-method">Payment Method</label>
            <select id="payment-method" required>
              <option value="">Select payment</option>
              <option value="cash">Cash on Pickup</option>
              <option value="gcash">GCash</option>
            </select>
          </div>
          <div class="form-group"><label for="order-notes">Request / Notes (optional)</label>
            <textarea id="order-notes" rows="2" placeholder="Type any special request here..."></textarea>
          </div>
          <button type="submit" class="btn btn-primary btn-block" ${hasOverStock ? "disabled" : ""}>Place Order</button>
        </form>
      </div>
    </div>`;
  document.getElementById("dashboard-checkout-form").addEventListener("submit", dashboardPlaceOrder);
  const identity = getKioskSession();
  if (identity) {
    const nameEl = document.getElementById("customer-name");
    const sidEl = document.getElementById("student-id");
    if (nameEl && !nameEl.value) nameEl.value = identity.name;
    if (sidEl && !sidEl.value) sidEl.value = identity.studentId === "guest" ? "Guest" : identity.studentId;
  }
  const typeEl = document.getElementById("checkout-order-type");
  if (typeEl && identity) typeEl.textContent = orderTypeLabel(identity.orderType);
}

function renderKioskIdentityBox() {
  const box = document.getElementById("kiosk-identity");
  if (!box) return;
  const session = getKioskSession();

  // Step 3: student identity and order type are complete.
  if (session && session.name && session.studentId && session.orderType) {
    box.innerHTML = `<div class="kiosk-identity-saved">
      <div>
        <strong>${escapeHtml(session.name)}</strong>
        <span class="kiosk-identity-sid">${session.studentId === "guest" ? "Guest" : "Student No. " + escapeHtml(session.studentId)} · ${escapeHtml(orderTypeLabel(session.orderType))}</span>
      </div>
    </div>`;
    updateKioskMenuLock();
    updateNavStartOver();
    return;
  }

  // Step 2: valid Student ID was found; ask for Dine-in or Take-out.
  if (session && session.name && session.studentId && !session.orderType) {
    box.innerHTML = `<div class="kiosk-identity-card">
      <p class="kiosk-step">Step 2 of 2</p>
      <h3>How would you like your order?</h3>
      <p>Hi <strong>${escapeHtml(session.name)}</strong> — choose one to continue.</p>
      <div class="kiosk-order-type">
        <button type="button" class="kiosk-type-btn" data-type="dine-in">
          <span class="kiosk-type-icon"></span>
          <span class="kiosk-type-label">Dine-in</span>
          <span class="kiosk-type-hint">Eat at the cafeteria</span>
        </button>
        <button type="button" class="kiosk-type-btn" data-type="take-out">
          <span class="kiosk-type-icon"></span>
          <span class="kiosk-type-label">Take-out</span>
          <span class="kiosk-type-hint">Pick up and go</span>
        </button>
      </div>
      <button type="button" class="btn btn-outline btn-sm mt-1" id="kiosk-back-details">← Back</button>
    </div>`;
    box.querySelectorAll(".kiosk-type-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        saveKioskSession({ orderType: btn.dataset.type });
        showToast(orderTypeLabel(btn.dataset.type) + " selected");
        renderKioskIdentityBox();
        updateKioskMenuLock();
        if (document.getElementById("menu-grid")) {
          renderMenu(document.querySelector(".filter-btn.active")?.dataset.filter || "all");
        }
      });
    });
    document.getElementById("kiosk-back-details")?.addEventListener("click", () => {
      clearKioskSession();
      renderKioskIdentityBox();
      updateKioskMenuLock();
      updateNavStartOver();
    });
    updateKioskMenuLock();
    updateNavStartOver();
    return;
  }

  // Step 1: first-time visitor only needs to enter their registered Student ID.
  box.innerHTML = `<div class="kiosk-identity-card">
    <p class="kiosk-step">Step 1 of 2</p>
    <h3>Enter your Student ID</h3>
    <p>Your registered student name will appear automatically.</p>
    <form id="kiosk-identity-form">
      <div class="form-group">
        <label for="kiosk-student-id">Student ID <span style="color:#ef4444">*</span></label>
        <input type="text" id="kiosk-student-id" required maxlength="20" inputmode="numeric" pattern="[0-9]*" placeholder="Enter your Student ID" autocomplete="off">
      </div>
      <button type="submit" class="btn btn-primary btn-block">Continue</button>
    </form>
    <p class="mt-1" style="text-align:center">Not a student, or no ID?</p>
    <button type="button" class="btn btn-outline btn-block" id="kiosk-guest-btn">Continue as Guest</button>
  </div>`;
  document.getElementById("kiosk-guest-btn")?.addEventListener("click", () => {
    box.innerHTML = `<div class="kiosk-identity-card">
      <p class="kiosk-step">Guest</p>
      <h3>Enter your name</h3>
      <p>So we can call you when your order is ready. Guests must pay at the counter within 10 minutes or the order is cancelled.</p>
      <form id="kiosk-guest-form">
        <div class="form-group">
          <label for="kiosk-guest-name">Your name</label>
          <input type="text" id="kiosk-guest-name" required maxlength="40" placeholder="e.g. Juan Dela Cruz" autocomplete="off">
        </div>
        <button type="submit" class="btn btn-primary btn-block">Continue</button>
      </form>
      <button type="button" class="btn btn-outline btn-sm mt-1" id="kiosk-guest-back">← Back</button>
    </div>`;
    document.getElementById("kiosk-guest-back")?.addEventListener("click", renderKioskIdentityBox);
    document.getElementById("kiosk-guest-form")?.addEventListener("submit", e => {
      e.preventDefault();
      const name = (document.getElementById("kiosk-guest-name").value || "").trim().replace(/\s+/g, " ");
      if (name.length < 2 || !/^[\p{L}][\p{L}.'’\-]*(?: [\p{L}][\p{L}.'’\-]*)*$/u.test(name)) {
        showToast("Please enter your name (letters only)");
        return;
      }
      saveKioskSession({ name, studentId: "guest", orderType: "" });
      renderKioskIdentityBox();
    });
    document.getElementById("kiosk-guest-name")?.focus();
  });
  document.getElementById("kiosk-identity-form")?.addEventListener("submit", async e => {
    e.preventDefault();
    const form = e.target;
    const btn = form.querySelector("button[type=submit]");
    const studentId = (document.getElementById("kiosk-student-id").value || "").trim();
    if (!studentId) { showToast("Please enter your Student ID"); return; }
    if (!/^[0-9]+$/.test(studentId)) {
      showToast("Student ID must contain numbers only");
      document.getElementById("kiosk-student-id")?.focus();
      return;
    }
    if (btn) { btn.disabled = true; btn.textContent = "Checking enrollment…"; }
    const result = await verifyStudent(studentId);
    if (btn) { btn.disabled = false; btn.textContent = "Continue"; }
    if (result.status !== "ok") {
      showToast(result.message || verifyMessage(result.status, result.student));
      document.getElementById("kiosk-student-id")?.focus();
      return;
    }
    saveKioskSession({ name: result.student.name, studentId, orderType: "" });
    renderKioskIdentityBox();
  });
  document.getElementById("kiosk-student-id")?.addEventListener("input", e => {
    const cleaned = e.target.value.replace(/[^0-9]/g, "");
    if (e.target.value !== cleaned) e.target.value = cleaned;
  });
  updateKioskMenuLock();
  updateNavStartOver();
}

function dashboardChangeQty(id, delta) {
  updateQty(id, delta);
  renderDashboardCart();
  updatePortalCartBadge();
}
function dashboardRemoveItem(id) {
  removeFromCart(id);
  renderDashboardCart();
  updatePortalCartBadge();
  showToast("Item removed");
}

async function dashboardPlaceOrder(e) {
  e.preventDefault();
  const session = requireKioskIdentity();
  if (!session) return;
  const name = session.name, studentId = session.studentId;
  const payment = document.getElementById("payment-method").value;
  const notes = document.getElementById("order-notes").value.trim();
  if (!payment) { showToast("Please select a payment method"); return; }
  if (!session.orderType) { showToast("Choose Dine-in or Take-out first"); return; }
  const cart = getCart();
  if (!cart.length) { showToast("Your cart is empty."); return; }

  const catalog = getDisplayMenu();
  let itemsSummary = "", confirmTotal = 0;
  cart.forEach(entry => {
    const product = catalog.find(m => String(m.id) === String(entry.id));
    if (!product) return;
    const lineTotal = Number(product.price) * Number(entry.qty);
    confirmTotal += lineTotal;
    itemsSummary += "• " + product.name + " x" + entry.qty + " — ₱" + lineTotal.toFixed(2) + "\n";
  });
  const orderConfirmMsg =
    "Confirm your order?\n\nName: " + name + "\nStudent No.: " + (studentId === "guest" ? "Guest" : studentId) +
    "\nType: " + orderTypeLabel(session.orderType) + "\nPayment: " + formatPayment(payment) +
    "\n\nOrder summary:\n" + (itemsSummary || "(no items)\n") +
    "Total: ₱" + confirmTotal.toFixed(2) + "\n\nPress OK to place the order.";
  if (!confirm(orderConfirmMsg)) return;

  const submitBtn = document.querySelector("#dashboard-checkout-form button[type=submit]");
  if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = "Placing order…"; }
  // The server re-checks enrollment, stock and prices — it never trusts the browser.
  const res = await apiFetch("orders", {
    method: "POST",
    body: Object.assign(
      { studentId, orderType: session.orderType, payment, notes, items: cart.map(c => ({ id: c.id, qty: c.qty })) },
      studentId === "guest" ? { guest: true, name } : {})
  });
  if (!res.ok) {
    const code = res.data.code;
    if (code === "not-found" || code === "not-enrolled") {
      clearKioskSession();
      showToast((res.data.error || "This Student ID is not enrolled.") + " Order cancelled.");
      setTimeout(() => { location.href = pathTo("student/menu.html"); }, 2500);
      return;
    }
    showToast(res.data.error || "Could not place the order. Please try again.");
    await fetchLiveCatalog();      // refresh stock numbers
    renderDashboardCart();
    return;
  }
  const order = res.data.order;

  saveCart([]);
  clearKioskSession();
  updatePortalCartBadge();
  updatePortalCartBar();
  updateNavStartOver();

  const q = String(order.id).replace(/\D/g, "") || String(order.id);
  const idBox = document.getElementById("kiosk-identity");
  if (idBox) idBox.innerHTML = "";
  const moreBar = document.getElementById("portal-order-more-bar");
  if (moreBar) moreBar.classList.remove("show");
  document.body.classList.remove("has-portal-cart-bar");

  const payLabel = formatPayment(order.payment || payment);
  const receiptItems = Array.isArray(order.items) ? order.items : [];
  const receiptRows = receiptItems.map(it => {
    const line = Number(it.price) * Number(it.qty);
    return `<tr><td>${escapeHtml(it.name)}</td><td class="r-qty">x${Number(it.qty)}</td><td class="r-num">₱${Number(it.price).toFixed(2)}</td><td class="r-num">₱${line.toFixed(2)}</td></tr>`;
  }).join("");
  const requestText = (order.notes || "").trim();
  document.getElementById("dashboard-cart").innerHTML = `
    <div class="empty-cart kiosk-success">
      <p class="kiosk-queue-label">Your order number</p>
      <div class="kiosk-queue-number">${escapeHtml(q)}</div>
      <h3>Order received!</h3>
      <div class="receipt" id="order-receipt">
        <h4 class="receipt-title">Receipt</h4>
        <dl class="receipt-info">
          <div><dt>Name</dt><dd>${escapeHtml(order.name)}</dd></div>
          <div><dt>Student No.</dt><dd>${order.studentId === "guest" ? "Guest" : escapeHtml(order.studentId)}</dd></div>
          <div><dt>Payment method</dt><dd>${escapeHtml(payLabel)}</dd></div>
        </dl>
        <div class="receipt-scroll">
          <table class="receipt-table">
            <thead><tr><th>Product</th><th class="r-qty">Qty</th><th class="r-num">Price</th><th class="r-num">Amount</th></tr></thead>
            <tbody>${receiptRows}</tbody>
            <tfoot><tr><td colspan="3">Total</td><td class="r-num">₱${Number(order.total).toFixed(2)}</td></tr></tfoot>
          </table>
        </div>
        <div class="receipt-request"><strong>Request:</strong> ${requestText ? escapeHtml(requestText) : "<em>None</em>"}</div>
      </div>
      <p class="order-note"><strong>Please pay at the counter within ${order.studentId === "guest" ? 10 : 30} minutes</strong> or your order will be cancelled automatically.<br>
      After payment, the kitchen will prepare your order and your number will appear on the screen.</p>
      <a href="${pathTo("student/menu.html")}" class="btn btn-primary mt-2">Next Customer</a>
    </div>`;
  showToast("Order #" + q + " — pay at the counter");
}

function initStudentCartPage() {
  if (!document.getElementById("dashboard-cart")) return;
  if (!isKioskReady()) {
    location.replace(pathTo("student/menu.html"));
    return;
  }
  renderDashboardCart();
  updatePortalCartBadge();
  updatePortalCartBar();
}

document.addEventListener("DOMContentLoaded", async () => {
  // Kiosk logic only runs on the student pages (staff pages have their own script)
  if (!document.getElementById("menu-grid") && !document.getElementById("dashboard-cart")) return;
  const session = getKioskSession();
  if (!session || !session.name || !session.studentId) saveCart([]);
  await fetchLiveCatalog();
  updateCartBadge();
  renderKioskIdentityBox();
  initMenuPage();
  initStudentCartPage();
  document.getElementById("nav-start-over")?.addEventListener("click", kioskStartOver);
  updateNavStartOver();
  // Keep stock numbers current when other devices place orders
  if (document.getElementById("menu-grid")) {
    setInterval(async () => {
      if (document.hidden || !isKioskReady()) return;
      if (await fetchLiveCatalog()) renderMenu(document.querySelector(".filter-btn.active")?.dataset.filter || "all");
    }, 15000);
  }
});
