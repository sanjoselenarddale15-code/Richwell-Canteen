"use strict";
/* Richwell Canteen server – zero dependencies (Node 22.13+).
   Serves the kiosk/staff pages and a JSON API backed by a SQLite database file. */
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");
const { Stack, Queue, PriorityQueue, IdSet, CatalogMap } = require("./structures");
const { writeJsonFile, readJsonFile, jsonFileName } = require("./jsonfiles");

const ROOT = path.join(__dirname, "..");
const SEED = path.join(__dirname, "seed");
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, "storage");
const PORT = Number(process.env.PORT) || 3000;
const PROD = process.env.NODE_ENV === "production";
const TRUST_PROXY = process.env.TRUST_PROXY ? process.env.TRUST_PROXY === "1" : PROD;
const CATEGORIES = ["meals", "biscuits", "drinks", "chips", "ice-cream", "school-supply", "bread"];
const STUDENT_STATUSES = ["Enrolled", "Not Enrolled", "On Leave", "Dropped", "Graduated"];
const ORDER_STATUSES = ["awaiting-payment", "preparing", "ready", "completed", "cancelled", "denied", "no-show", "refunded"];
const TERMINAL = ["cancelled", "denied", "completed", "no-show", "refunded"];
const SESSION_HOURS = 12;
/* Guest ordering (visitors / non-enrolled). Anti-spam limits: */
const GUESTS_ENABLED = process.env.GUEST_ORDERS !== "off";
const GUEST_MAX_WAITING = 10;      // max DIFFERENT guests (by name) with an unpaid order at the same time
const STUDENT_EXPIRE_MIN = 30;     // unpaid STUDENT orders are auto-cancelled (stock returned) after this long
const GUEST_EXPIRE_MIN = 10;       // unpaid GUEST orders are auto-cancelled after this long

/* ---------------- database ---------------- */
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, "richwell-canteen.db"));
db.exec(`
PRAGMA journal_mode = WAL;
CREATE TABLE IF NOT EXISTS staff (username TEXT PRIMARY KEY, pass_hash TEXT NOT NULL, role TEXT NOT NULL, label TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, username TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS students (student_id TEXT PRIMARY KEY, name TEXT NOT NULL, course TEXT, year INTEGER, section TEXT,
  status TEXT NOT NULL, school_year TEXT, semester TEXT);
CREATE TABLE IF NOT EXISTS menu (id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT, price REAL NOT NULL, image TEXT,
  category TEXT NOT NULL, tags TEXT NOT NULL DEFAULT '[]', available INTEGER NOT NULL DEFAULT 1, deleted INTEGER NOT NULL DEFAULT 0, sort INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS inventory (item_id TEXT PRIMARY KEY, stock INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS orders (id INTEGER PRIMARY KEY, student_id TEXT NOT NULL, name TEXT NOT NULL, order_type TEXT NOT NULL,
  payment TEXT NOT NULL, notes TEXT, items TEXT NOT NULL, total REAL NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_student ON orders(student_id, status);
`);
try { db.exec("ALTER TABLE orders ADD COLUMN unpaid_since TEXT"); } catch {}   // set when an order goes back to "unpaid"
try { db.exec("ALTER TABLE orders ADD COLUMN rush INTEGER NOT NULL DEFAULT 0"); } catch {}   // 1 = serve before normal orders

const readSeed = f => JSON.parse(fs.readFileSync(path.join(SEED, f), "utf8"));
const q = sql => db.prepare(sql);
function tx(fn) {
  db.exec("BEGIN IMMEDIATE");
  try { const r = fn(); db.exec("COMMIT"); return r; } catch (e) { db.exec("ROLLBACK"); throw e; }
}
function hashPw(pw) {
  const salt = crypto.randomBytes(16);
  return salt.toString("hex") + ":" + crypto.scryptSync(pw, salt, 64).toString("hex");
}
function checkPw(pw, stored) {
  const [s, h] = String(stored).split(":");
  const c = crypto.scryptSync(String(pw), Buffer.from(s, "hex"), 64);
  return crypto.timingSafeEqual(c, Buffer.from(h, "hex"));
}
const DUMMY_HASH = hashPw("dummy-password-for-timing");

function insertStudent(s) {
  q(`INSERT OR REPLACE INTO students (student_id,name,course,year,section,status,school_year,semester) VALUES (?,?,?,?,?,?,?,?)`)
    .run(String(s.studentId), s.name, s.course || "", Number(s.year) || 1, s.section || "", s.enrollmentStatus, s.schoolYear || "", s.semester || "");
}
function seed() {
  if (!q("SELECT COUNT(*) c FROM menu").get().c) {
    const inv = readSeed("inventory.json");
    readSeed("menu.json").forEach((m, i) => {
      q(`INSERT INTO menu (id,name,description,price,image,category,tags,available,deleted,sort) VALUES (?,?,?,?,?,?,?,?,0,?)`)
        .run(m.id, m.name, m.description || "", Number(m.price), m.image || "", m.category, JSON.stringify(m.tags || []), m.available === false ? 0 : 1, i);
      q("INSERT OR IGNORE INTO inventory (item_id,stock) VALUES (?,?)").run(m.id, Number(inv[m.id]) || 50);
    });
  }
  if (!q("SELECT COUNT(*) c FROM students").get().c) tx(() => readSeed("school-database.json").forEach(insertStudent));
  if (!q("SELECT COUNT(*) c FROM staff").get().c) {
    readSeed("staff.json").forEach(a => {
      const envName = a.username.toUpperCase().replace(/[^A-Z0-9]/g, "_") + "_PASSWORD";
      let pw = process.env[envName];
      if (!pw) {
        if (PROD) {
          pw = crypto.randomBytes(9).toString("base64url");
          console.log(`[setup] Generated password for "${a.username}": ${pw}   (set ${envName} to choose your own)`);
        } else pw = a.password; // local demo only
      }
      q("INSERT INTO staff (username,pass_hash,role,label) VALUES (?,?,?,?)").run(a.username.toLowerCase(), hashPw(pw), a.role === "manager" ? "manager" : "staff", a.label || a.username);
    });
  }
}
seed();

/* ---------------- helpers ---------------- */
class HttpError extends Error {
  constructor(status, message, code) { super(message); this.status = status; this.code = code; }
}
const bad = (m, code) => new HttpError(400, m, code);
const rateBuckets = new Map();
function limited(key, max, windowMs) {
  const now = Date.now();
  const arr = (rateBuckets.get(key) || []).filter(t => now - t < windowMs);
  arr.push(now); rateBuckets.set(key, arr);
  return arr.length > max;
}
setInterval(() => { const now = Date.now(); for (const [k, v] of rateBuckets) if (!v.some(t => now - t < 3600e3)) rateBuckets.delete(k); }, 600e3).unref();
function clientIp(req) {
  if (TRUST_PROXY) { const x = req.headers["x-forwarded-for"]; if (x) return String(x).split(",")[0].trim(); }
  return req.socket.remoteAddress || "?";
}
function menuOut(r) {
  return { id: r.id, name: r.name, description: r.description || "", price: r.price, emoji: "", image: r.image || "",
    category: r.category, tags: JSON.parse(r.tags || "[]"), available: !!r.available, deleted: !!r.deleted };
}
function orderOut(r) {
  return { id: String(r.id), name: r.name, studentId: r.student_id, orderType: r.order_type, payment: r.payment, notes: r.notes || "",
    items: JSON.parse(r.items), total: r.total, date: r.created_at, created_at: r.created_at, unpaidSince: r.unpaid_since || null,
    rush: !!r.rush, status: r.status };
}
function studentOut(r) {
  return { studentId: r.student_id, name: r.name, course: r.course, year: r.year, section: r.section,
    enrollmentStatus: r.status, schoolYear: r.school_year, semester: r.semester };
}
const getStudent = id => q("SELECT * FROM students WHERE student_id = ?").get(String(id));

/* ---------------- auth ---------------- */
function parseCookies(req) {
  const out = {};
  String(req.headers.cookie || "").split(";").forEach(p => { const i = p.indexOf("="); if (i > 0) { try { out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim()); } catch {} } });
  return out;
}
function currentUser(req) {
  const t = parseCookies(req).cb_session;
  if (!t) return null;
  const row = q(`SELECT s.username, s.role, s.label, x.expires FROM sessions x JOIN staff s ON s.username = x.username WHERE x.token = ?`).get(t);
  if (!row || row.expires < Date.now()) return null;
  return { username: row.username, role: row.role, label: row.label, token: t };
}
function needStaff(req) { const u = currentUser(req); if (!u) throw new HttpError(401, "Please log in.", "auth"); return u; }
function needManager(req) { const u = needStaff(req); if (u.role !== "manager") throw new HttpError(403, "Manager only.", "forbidden"); return u; }
function cookieHeader(req, value, maxAge) {
  const secure = (req.headers["x-forwarded-proto"] === "https" || process.env.COOKIE_SECURE === "1") ? "; Secure" : "";
  return `cb_session=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${secure}`;
}

/* ---------------- API handlers ---------------- */
function getPublicMenu() {
  const rows = q(`SELECT m.*, COALESCE(i.stock,0) stock FROM menu m LEFT JOIN inventory i ON i.item_id = m.id
                  WHERE m.deleted = 0 AND m.available = 1 ORDER BY m.sort, m.name`).all();
  return rows.map(r => ({ ...menuOut(r), stock: r.stock }));
}
function verifyStudent(body) {
  const id = String(body.studentId || "").trim();
  if (!/^[0-9]{1,20}$/.test(id)) throw bad("Student ID must contain numbers only");
  const s = getStudent(id);
  if (!s) return { status: "not-found" };
  if (s.status !== "Enrolled") return { status: "not-enrolled", student: { studentId: s.student_id, enrollmentStatus: s.status } };
  return { status: "ok", student: { studentId: s.student_id, name: s.name, enrollmentStatus: s.status } };
}
const GUEST_NAME_RE = /^[\p{L}][\p{L}.'’\-]*(?: [\p{L}][\p{L}.'’\-]*)*$/u;
function expireUnpaidOrders() {
  const now = Date.now();
  const stuCut = new Date(now - STUDENT_EXPIRE_MIN * 60e3).toISOString();
  const gstCut = new Date(now - GUEST_EXPIRE_MIN * 60e3).toISOString();
  const old = q(`SELECT id, items FROM orders WHERE status = 'awaiting-payment' AND
      COALESCE(unpaid_since, created_at) < CASE WHEN student_id = 'guest' THEN ? ELSE ? END`).all(gstCut, stuCut);
  if (!old.length) return;
  tx(() => old.forEach(o => {
    JSON.parse(o.items).forEach(it => q("UPDATE inventory SET stock = stock + ? WHERE item_id = ?").run(Number(it.qty) || 0, it.id));
    q("UPDATE orders SET status = 'cancelled' WHERE id = ? AND status = 'awaiting-payment'").run(o.id);
  }));
}
setInterval(() => { try { expireUnpaidOrders(); } catch (e) { console.error(e); } }, 15e3).unref();
function placeOrder(body) {
  const isGuest = body.guest === true;
  if (isGuest && !GUESTS_ENABLED) throw new HttpError(403, "Guest ordering is turned off. Please see the staff.", "guest-off");
  const guestName = String(body.name || "").trim().replace(/\s+/g, " ");
  if (isGuest && (guestName.length < 2 || guestName.length > 40 || !GUEST_NAME_RE.test(guestName))) throw bad("Please enter your name (letters only).");
  const studentId = isGuest ? "guest" : String(body.studentId || "").trim();
  if (!isGuest && !/^[0-9]{1,20}$/.test(studentId)) throw bad("Invalid Student ID");
  if (!["dine-in", "take-out"].includes(body.orderType)) throw bad("Choose Dine-in or Take-out first");
  if (!["cash", "gcash"].includes(body.payment)) throw bad("Please select a payment method");
  if (!Array.isArray(body.items) || !body.items.length || body.items.length > 40) throw bad("Your cart is empty.");
  const notes = String(body.notes || "").slice(0, 200);
  return tx(() => {
    expireUnpaidOrders();
    let s;
    if (isGuest) {
      const waiting = q("SELECT name FROM orders WHERE student_id = 'guest' AND status = 'awaiting-payment'").all()
        .map(r => r.name.toLowerCase());
      const me = guestName.toLowerCase();
      if (waiting.includes(me)) throw new HttpError(409, "You already have an unpaid order. Please pay at the counter first.", "limit");
      if (new Set(waiting).size >= GUEST_MAX_WAITING) throw new HttpError(409, "Too many guests are waiting to pay. Please try again in a few minutes or ask the staff.", "limit");
      s = { name: guestName };
    } else {
      s = getStudent(studentId);
      if (!s) throw new HttpError(403, "Student ID not found in the school records.", "not-found");
      if (s.status !== "Enrolled") throw new HttpError(403, `This Student ID is not currently enrolled (status: ${s.status}).`, "not-enrolled");
      const open = q("SELECT COUNT(*) c FROM orders WHERE student_id = ? AND status = 'awaiting-payment'").get(studentId).c;
      if (open >= 3) throw new HttpError(409, "You already have 3 unpaid orders. Please pay at the counter first.", "limit");
    }
    const merged = new Map();
    for (const it of body.items) {
      const id = String(it && it.id || ""), qty = parseInt(it && it.qty, 10);
      if (!id || !Number.isInteger(qty) || qty < 1 || qty > 20) throw bad("Invalid item quantity.");
      merged.set(id, (merged.get(id) || 0) + qty);
    }
    const lines = []; let total = 0;
    for (const [id, qty] of merged) {
      const m = q("SELECT * FROM menu WHERE id = ?").get(id);
      if (!m || m.deleted || !m.available) throw new HttpError(409, "An item in your cart is no longer available.", "unavailable");
      const stock = (q("SELECT stock FROM inventory WHERE item_id = ?").get(id) || { stock: 0 }).stock;
      if (qty > 20 || stock < qty) throw new HttpError(409, `Not enough stock for ${m.name}. Available: ${stock}.`, "stock");
      q("UPDATE inventory SET stock = stock - ? WHERE item_id = ?").run(qty, id);
      lines.push({ id, name: m.name, price: m.price, qty });
      total += m.price * qty;
    }
    const nextId = Math.max(100, q("SELECT COALESCE(MAX(id),0) m FROM orders").get().m) + 1;
    const created = new Date().toISOString();
    q(`INSERT INTO orders (id,student_id,name,order_type,payment,notes,items,total,status,created_at) VALUES (?,?,?,?,?,?,?,?, 'awaiting-payment', ?)`)
      .run(nextId, studentId, s.name, body.orderType, body.payment, notes, JSON.stringify(lines), Math.round(total * 100) / 100, created);
    return orderOut(q("SELECT * FROM orders WHERE id = ?").get(nextId));
  });
}
/* Manager only: a paid order that was not picked up (no-show) is either refunded or made again */
function resolveNoShow(id, action) {
  if (!["refund", "reorder"].includes(action)) throw bad("Unknown action");
  return tx(() => {
    const o = q("SELECT * FROM orders WHERE id = ?").get(id);
    if (!o) throw new HttpError(404, "Order not found");
    if (o.status !== "no-show") throw new HttpError(409, "Only no-show orders can be refunded or ordered again.");
    if (action === "refund") {
      q("UPDATE orders SET status = 'refunded' WHERE id = ?").run(id);
      return orderOut(q("SELECT * FROM orders WHERE id = ?").get(id));
    }
    const items = JSON.parse(o.items);
    for (const it of items) {                 // stock was returned when it became a no-show, so check it again
      const m = q("SELECT * FROM menu WHERE id = ?").get(it.id);
      if (!m || m.deleted || !m.available) throw new HttpError(409, `${it.name || it.id} is no longer available. Refund this order instead.`, "unavailable");
      const stock = (q("SELECT stock FROM inventory WHERE item_id = ?").get(it.id) || { stock: 0 }).stock;
      if (stock < (Number(it.qty) || 0)) throw new HttpError(409, `Not enough stock for ${it.name || it.id}. Available: ${stock}.`, "stock");
    }
    items.forEach(it => q("UPDATE inventory SET stock = stock - ? WHERE item_id = ?").run(Number(it.qty) || 0, it.id));
    q("UPDATE orders SET status = 'preparing', unpaid_since = NULL WHERE id = ?").run(id);   // already paid: straight to the kitchen
    return orderOut(q("SELECT * FROM orders WHERE id = ?").get(id));
  });
}
function setOrderStatus(id, next) {
  if (!ORDER_STATUSES.includes(next) || next === "refunded") throw bad("Unknown status");
  return tx(() => {
    const o = q("SELECT * FROM orders WHERE id = ?").get(id);
    if (!o) throw new HttpError(404, "Order not found");
    if (o.status === next) return orderOut(o);
    if (TERMINAL.includes(o.status)) throw new HttpError(409, "This order is already closed.");
    if (["cancelled", "denied", "no-show"].includes(next)) {
      JSON.parse(o.items).forEach(it => q("UPDATE inventory SET stock = stock + ? WHERE item_id = ?").run(Number(it.qty) || 0, it.id));
    }
    q("UPDATE orders SET status = ?, unpaid_since = ? WHERE id = ?").run(next, next === "awaiting-payment" ? new Date().toISOString() : null, id);
    return orderOut(q("SELECT * FROM orders WHERE id = ?").get(id));
  });
}
function putMenu(body) {
  const list = body && body.items;
  if (!Array.isArray(list) || list.length > 500) throw bad("Invalid menu data");
  const seen = new Set();
  tx(() => {
    list.forEach((m, i) => {
      const id = String(m.id || ""), name = String(m.name || "").trim(), price = Number(m.price);
      if (!/^[a-z0-9-]{1,60}$/.test(id) || !name || name.length > 60 || !(price > 0) || price > 100000) throw bad(`Invalid product: ${name || id}`);
      if (seen.has(id)) throw bad("Duplicate product id " + id); seen.add(id);
      const category = CATEGORIES.includes(m.category) ? m.category : "meals";
      const image = /^[A-Za-z0-9/_.\-]{0,200}$/.test(String(m.image || "")) ? String(m.image || "") : "";
      const tags = (Array.isArray(m.tags) ? m.tags : []).map(String).filter(t => /^[a-z0-9-]{1,20}$/.test(t)).slice(0, 5);
      q(`INSERT INTO menu (id,name,description,price,image,category,tags,available,deleted,sort) VALUES (?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET name=excluded.name, description=excluded.description, price=excluded.price, image=excluded.image,
           category=excluded.category, tags=excluded.tags, available=excluded.available, deleted=excluded.deleted`)
        .run(id, name, String(m.description || "").slice(0, 200), price, image, category, JSON.stringify(tags), m.available === false ? 0 : 1, m.deleted ? 1 : 0, i);
      q("INSERT OR IGNORE INTO inventory (item_id,stock) VALUES (?,50)").run(id);
    });
  });
}
function putInventory(body) {
  const ch = body && body.changes;
  if (!ch || typeof ch !== "object") throw bad("Invalid inventory data");
  tx(() => {
    for (const [id, v] of Object.entries(ch)) {
      const n = Number(v);
      if (!Number.isInteger(n) || n < 0 || n > 100000) throw bad("Stock must be a whole number 0 or more.");
      if (!q("SELECT 1 x FROM menu WHERE id = ?").get(id)) throw bad("Unknown product " + id);
      q("INSERT INTO inventory (item_id,stock) VALUES (?,?) ON CONFLICT(item_id) DO UPDATE SET stock = excluded.stock").run(id, n);
    }
  });
}
/* ---------------- data structures on live data ---------------- */
/* Audit trail: a stack of order changes, newest on top (CO1). */
const changeLog = new Stack();
function logChange(entry) {
  changeLog.push({ ...entry, at: new Date().toISOString() });
  changeLog.keepLast(200);
}
/* Kitchen line: a priority queue (rush first, then oldest) and a FIFO payment
   queue. The catalog map gives O(1) product-name lookup (CO1, CO2). */
function buildDispatch() {
  const catalog = new CatalogMap(q("SELECT * FROM menu").all().map(menuOut));
  const rows = q("SELECT * FROM orders WHERE status IN ('preparing','ready') ORDER BY id").all().map(orderOut);
  const kitchen = new PriorityQueue((a, b) =>
    (b.rush - a.rush) ||                                  // rush orders first
    String(a.created_at).localeCompare(String(b.created_at)) ||   // then oldest first
    (Number(a.id) - Number(b.id)));
  rows.filter(o => o.status === "preparing").forEach(o => kitchen.push({
    ...o,
    items: o.items.map(it => ({ ...it, name: (catalog.get(it.id) || {}).name || it.name || it.id }))
  }));
  const preparing = kitchen.toSortedArray();
  const payLine = new Queue();
  q("SELECT * FROM orders WHERE status = 'awaiting-payment' ORDER BY COALESCE(unpaid_since, created_at), id").all()
    .map(orderOut).forEach(o => payLine.enqueue(o));
  return {
    preparing,
    ready: rows.filter(o => o.status === "ready"),
    awaitingPayment: payLine.toArray().map(o => o.id),
    counts: {
      preparing: preparing.length,
      ready: rows.filter(o => o.status === "ready").length,
      awaitingPayment: payLine.size,
      rush: preparing.filter(o => o.rush).length
    },
    structures: {
      kitchen: "PriorityQueue (binary heap): rush first, then oldest first. O(log n) insert, O(n log n) to list.",
      payment: "Queue (FIFO): longest waiting first. O(1) enqueue and dequeue.",
      catalog: "Map (id to product): O(1) product lookup for item names."
    }
  };
}

/* Full backup of the database as a JSON file on disk (week 11: JSON files). */
function exportJson() {
  const payload = {
    exportedAt: new Date().toISOString(),
    system: "Richwell Canteen",
    counts: {},
    menu: q("SELECT * FROM menu ORDER BY sort, name").all().map(menuOut),
    inventory: Object.fromEntries(q("SELECT * FROM inventory").all().map(r => [r.item_id, r.stock])),
    students: q("SELECT * FROM students ORDER BY student_id").all().map(studentOut),
    orders: q("SELECT * FROM orders ORDER BY id").all().map(orderOut)
  };
  payload.counts = { menu: payload.menu.length, students: payload.students.length, orders: payload.orders.length };
  const file = writeJsonFile(path.join(DATA_DIR, "exports"), jsonFileName("richwell-canteen-export"), payload);
  const check = readJsonFile(file);               // read it back to prove the file is valid JSON
  return {
    file: path.basename(file),
    bytes: fs.statSync(file).size,
    counts: check.counts,
    exportedAt: check.exportedAt
  };
}

function putStudents(body) {
  const list = body && body.students;
  if (!Array.isArray(list) || list.length > 20000) throw bad("Invalid student data");
      const ids = new IdSet();            // set of Student IDs, so a duplicate is caught in O(1)
  tx(() => {
    q("DELETE FROM students").run();
    list.forEach(s => {
      const id = String(s.studentId || "").trim(), name = String(s.name || "").trim().replace(/\s+/g, " ");
      if (!/^[0-9]{1,20}$/.test(id) || !name || name.length > 60) throw bad(`Invalid student: ${name || id}`);
      if (ids.has(id)) throw bad("Duplicate Student ID " + id); ids.add(id);
      if (!STUDENT_STATUSES.includes(s.enrollmentStatus)) throw bad("Invalid enrollment status for " + id);
      insertStudent({ ...s, studentId: id, name, course: String(s.course || "").slice(0, 20) });
    });
  });
}

/* ---------------- router ---------------- */
async function readBody(req) {
  if (req.method === "GET" || req.method === "HEAD") return {};
  const hasBody = Number(req.headers["content-length"] || 0) > 0 || !!req.headers["transfer-encoding"];
  if (!hasBody) return {};                       // an action with no payload, e.g. the JSON export
  if (!String(req.headers["content-type"] || "").includes("application/json")) throw bad("JSON required");
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > 2e6) throw new HttpError(413, "Too large"); chunks.push(c); }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); } catch { throw bad("Invalid JSON"); }
}
async function handleApi(req, res, url) {
  const method = req.method, p = url.pathname, ip = clientIp(req);
  const send = (status, data, headers) => {
    res.writeHead(status, Object.assign({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }, headers || {}));
    res.end(JSON.stringify(data));
  };
  const body = await readBody(req);
  let m;

  if (method === "GET" && p === "/api/menu") return send(200, { items: getPublicMenu() });
  if (method === "GET" && p === "/api/display") {
    const rows = q("SELECT id, status FROM orders WHERE status IN ('preparing','ready') ORDER BY id DESC LIMIT 100").all();
    return send(200, { ready: rows.filter(r => r.status === "ready").map(r => String(r.id)), preparing: rows.filter(r => r.status === "preparing").map(r => String(r.id)) });
  }
  if (method === "POST" && p === "/api/verify-student") {
    if (limited("verify:" + ip, 40, 60e3)) throw new HttpError(429, "Too many attempts. Please wait a minute.", "rate");
    return send(200, verifyStudent(body));
  }
  if (method === "POST" && p === "/api/orders") {
    if (body.guest === true && limited("guest:" + ip, 10, 10 * 60e3)) throw new HttpError(429, "Too many guest orders from this device. Please wait a few minutes or ask the staff.", "rate");
    if (limited("order:" + ip, 15, 10 * 60e3)) throw new HttpError(429, "Too many orders from this device. Please wait a few minutes.", "rate");
    return send(201, { order: placeOrder(body) });
  }

  if (method === "POST" && p === "/api/staff/login") {
    if (limited("login:" + ip, 10, 10 * 60e3)) throw new HttpError(429, "Too many login attempts. Try again in 10 minutes.", "rate");
    const u = q("SELECT * FROM staff WHERE username = ?").get(String(body.username || "").trim().toLowerCase());
    const ok = checkPw(body.password || "", u ? u.pass_hash : DUMMY_HASH) && !!u;
    if (!ok) throw new HttpError(401, "Invalid username or password.", "login");
    const token = crypto.randomBytes(32).toString("base64url");
    q("DELETE FROM sessions WHERE expires < ?").run(Date.now());
    q("INSERT INTO sessions (token,username,expires) VALUES (?,?,?)").run(token, u.username, Date.now() + SESSION_HOURS * 3600e3);
    return send(200, { user: { username: u.username, role: u.role, label: u.label } }, { "Set-Cookie": cookieHeader(req, token, SESSION_HOURS * 3600) });
  }
  if (method === "POST" && p === "/api/staff/logout") {
    const u = currentUser(req);
    if (u) q("DELETE FROM sessions WHERE token = ?").run(u.token);
    return send(200, { ok: true }, { "Set-Cookie": cookieHeader(req, "", 0) });
  }
  if (method === "GET" && p === "/api/staff/me") {
    const u = currentUser(req);
    return u ? send(200, { user: { username: u.username, role: u.role, label: u.label } }) : send(401, { error: "Not logged in.", code: "auth" });
  }
  if (method === "GET" && p === "/api/staff/orders") {
    needStaff(req);
    expireUnpaidOrders();
    return send(200, { orders: q("SELECT * FROM orders ORDER BY id DESC LIMIT 1000").all().map(orderOut),
      limits: { student: STUDENT_EXPIRE_MIN, guest: GUEST_EXPIRE_MIN }, now: Date.now() });
  }
  if ((m = p.match(/^\/api\/staff\/orders\/(\d+)\/status$/)) && method === "POST") {
    const u = needStaff(req);
    const before = q("SELECT status FROM orders WHERE id = ?").get(Number(m[1]));
    const order = setOrderStatus(Number(m[1]), String(body.status || ""));
    logChange({ orderId: order.id, from: before ? before.status : null, to: order.status, by: u.label });
    return send(200, { order });
  }
  if ((m = p.match(/^\/api\/staff\/orders\/(\d+)\/rush$/)) && method === "POST") {
    const u = needStaff(req);
    const row = q("SELECT * FROM orders WHERE id = ?").get(Number(m[1]));
    if (!row) throw new HttpError(404, "Order not found");
    if (!["preparing", "ready"].includes(row.status)) throw new HttpError(409, "Only preparing or ready orders can be marked as rush.");
    const rush = body.rush === false ? 0 : 1;
    q("UPDATE orders SET rush = ? WHERE id = ?").run(rush, row.id);
    logChange({ orderId: String(row.id), from: row.status, to: row.status, action: rush ? "rush on" : "rush off", by: u.label });
    return send(200, { order: orderOut(q("SELECT * FROM orders WHERE id = ?").get(row.id)) });
  }
  if (method === "GET" && p === "/api/staff/dispatch") {
    needStaff(req);
    return send(200, buildDispatch());
  }
  if (method === "GET" && p === "/api/staff/history") {
    needStaff(req);
    return send(200, { entries: changeLog.toArray().slice(-100).reverse() });   // newest first (stack order)
  }
  if (method === "POST" && p === "/api/staff/export") {
    needManager(req);
    return send(200, { export: exportJson() });
  }
  if ((m = p.match(/^\/api\/staff\/orders\/(\d+)\/resolve$/)) && method === "POST") {
    needManager(req);
    return send(200, { order: resolveNoShow(Number(m[1]), String(body.action || "")) });
  }
  if (method === "GET" && p === "/api/staff/menu") {
    needStaff(req);
    return send(200, { items: q("SELECT * FROM menu ORDER BY sort, name").all().map(menuOut) });
  }
  if (method === "PUT" && p === "/api/staff/menu") { needManager(req); putMenu(body); return send(200, { ok: true }); }
  if (method === "GET" && p === "/api/staff/inventory") {
    needStaff(req);
    const inv = {}; q("SELECT * FROM inventory").all().forEach(r => { inv[r.item_id] = r.stock; });
    return send(200, { inventory: inv });
  }
  if (method === "PUT" && p === "/api/staff/inventory") { needStaff(req); putInventory(body); return send(200, { ok: true }); }
  if (method === "GET" && p === "/api/staff/students") {
    needManager(req);
    return send(200, { students: q("SELECT * FROM students ORDER BY student_id").all().map(studentOut) });
  }
  if (method === "PUT" && p === "/api/staff/students") { needManager(req); putStudents(body); return send(200, { ok: true }); }
  if (method === "POST" && p === "/api/staff/students/reset") {
    needManager(req);
    tx(() => { q("DELETE FROM students").run(); readSeed("school-database.json").forEach(insertStudent); });
    return send(200, { ok: true });
  }
  throw new HttpError(404, "Not found");
}

/* ---------------- static files (whitelisted folders only) ---------------- */
const MIME = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml", ".ico": "image/x-icon" };
const PUBLIC_DIRS = new Set(["css", "js", "images", "student", "staff"]);
function serveStatic(req, res, url) {
  let rel;
  try { rel = decodeURIComponent(url.pathname); } catch { res.writeHead(400); return res.end("Bad request"); }
  if (rel === "/" || rel === "") rel = "/index.html";
  const parts = path.posix.normalize(rel).split("/").filter(Boolean);
  const ok = parts.length === 1 ? parts[0] === "index.html" : PUBLIC_DIRS.has(parts[0]);
  const file = path.join(ROOT, ...parts);
  if (!ok || parts.includes("..") || !file.startsWith(ROOT + path.sep) || !MIME[path.extname(file).toLowerCase()]) { res.writeHead(404); return res.end("Not found"); }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, { "Content-Type": "text/plain" }); return res.end("Not found"); }
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, { "Content-Type": MIME[ext], "Content-Length": st.size,
      "Cache-Control": [".png", ".jpg", ".jpeg", ".webp", ".ico"].includes(ext) ? "public, max-age=86400" : "no-cache" });
    if (req.method === "HEAD") return res.end();
    fs.createReadStream(file).pipe(res);
  });
}

const server = http.createServer(async (req, res) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "same-origin");
  if (PROD) res.setHeader("Strict-Transport-Security", "max-age=15552000");
  try {
    const url = new URL(req.url, "http://localhost");
    if (url.pathname === "/healthz") { res.writeHead(200); return res.end("ok"); }
    if (url.pathname.startsWith("/api/")) return await handleApi(req, res, url);
    if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405); return res.end(); }
    serveStatic(req, res, url);
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    if (status === 500) console.error(e);
    if (!res.headersSent) res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(JSON.stringify({ error: status === 500 ? "Server error" : e.message, code: e.code }));
  }
});
server.listen(PORT, () => console.log(`Richwell Canteen running on http://localhost:${PORT}  (data: ${DATA_DIR})`));
