/* Shared helpers: validation, formatting and API calls */

const DEMO_MODE = !CONFIG.SCRIPT_URL || !CONFIG.SCRIPT_URL.startsWith("https://");
const DEMO_STORE_KEY = "club_demo_members";

/* ---------- Aadhaar validation (Verhoeff checksum) ---------- */
const VERHOEFF_D = [
  [0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],
  [3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],[5,9,8,7,6,0,4,3,2,1],
  [6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],
  [9,8,7,6,5,4,3,2,1,0],
];
const VERHOEFF_P = [
  [0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],
  [8,9,1,6,0,4,3,5,2,7],[9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],
  [2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8],
];

function isValidAadhaar(num) {
  if (!/^[2-9]\d{11}$/.test(num)) return false;
  let c = 0;
  const digits = num.split("").reverse().map(Number);
  for (let i = 0; i < digits.length; i++) {
    c = VERHOEFF_D[c][VERHOEFF_P[i % 8][digits[i]]];
  }
  return c === 0;
}

function isValidPhone(num) {
  return /^[6-9]\d{9}$/.test(num);
}

function calcAge(dobStr) {
  const dob = new Date(dobStr + "T00:00:00");
  if (isNaN(dob)) return NaN;
  const now = new Date();
  let age = now.getFullYear() - dob.getFullYear();
  const m = now.getMonth() - dob.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < dob.getDate())) age--;
  return age;
}

/* ---------- Formatting ---------- */
const onlyDigits = (s) => String(s || "").replace(/\D/g, "");
const formatAadhaar = (d) => onlyDigits(d).slice(0, 12).replace(/(\d{4})(?=\d)/g, "$1 ");
const maskAadhaar = (d) => { d = onlyDigits(d); return d ? "XXXX XXXX " + d.slice(-4) : "—"; };
const formatPhone = (d) => { d = onlyDigits(d); return d.length === 10 ? `+91 ${d.slice(0,5)} ${d.slice(5)}` : d; };

function formatDate(str) {
  if (!str) return "—";
  const d = new Date(String(str).length === 10 ? str + "T00:00:00" : str);
  if (isNaN(d)) return str;
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
}

/* ---------- API ----------
   Requests are sent as text/plain so the browser makes a "simple" request
   (no CORS preflight), which Google Apps Script supports. */
async function callApi(payload) {
  if (DEMO_MODE) return demoApi(payload);
  const res = await fetch(CONFIG.SCRIPT_URL, {
    method: "POST",
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error("Server error (" + res.status + ")");
  return res.json();
}

/* ---------- Demo backend (localStorage) ---------- */
function demoLoad() {
  try { return JSON.parse(localStorage.getItem(DEMO_STORE_KEY)) || []; } catch { return []; }
}
function demoSave(list) {
  try { localStorage.setItem(DEMO_STORE_KEY, JSON.stringify(list)); } catch {}
}

// Demo copy of the server's rule: keep a fingerprint + last 4 digits, never the full Aadhaar
async function demoFingerprint(aadhaar) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("demo:" + aadhaar));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

/* Demo copy of the monthly collection tab (Dec 2026 – Dec 2027, same as Code.gs) */
const DEMO_COLLECT_KEY = "club_demo_collections";
function demoMonths() {
  const names = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  const out = [];
  for (let y = 2026, m = 12; y < 2027 || (y === 2027 && m <= 12); m === 12 ? (m = 1, y++) : m++) {
    out.push({ key: `${y}-${String(m).padStart(2, "0")}`, label: `${names[m - 1]} ${y}` });
  }
  return out;
}
function demoCollectLoad() {
  try { return JSON.parse(localStorage.getItem(DEMO_COLLECT_KEY)) || { order: [], rows: {} }; } catch { return { order: [], rows: {} }; }
}

async function demoApi({ action, data, key, id, aadhaar, edits }) {
  await new Promise((r) => setTimeout(r, 600)); // simulate network
  const list = demoLoad();
  if (action === "home") {
    // Names only, like the server. Fixtures/news/training: whatever was saved under club_demo_home
    let extra = {};
    try { extra = JSON.parse(localStorage.getItem("club_demo_home")) || {}; } catch {}
    const now = new Date();
    return {
      ok: true,
      members: list.map((m) => m.name).sort((a, b) => a.localeCompare(b)),
      newThisMonth: list.filter((m) => { const d = new Date(m.timestamp); return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear(); }).length,
      fixtures: extra.fixtures || [], news: extra.news || [], training: extra.training || [], season: extra.season || {},
      updatedAt: now.toISOString(),
    };
  }
  if (action === "check") {
    const fp = await demoFingerprint(aadhaar);
    return { ok: true, registered: list.some((m) => m.aadhaarFingerprint === fp) };
  }
  if (action === "register") {
    const fp = await demoFingerprint(data.aadhaar);
    if (list.some((m) => m.aadhaarFingerprint === fp)) {
      return { ok: false, code: "DUPLICATE_AADHAAR", error: "Member already registered" };
    }
    const id = `${CONFIG.CLUB_NAME.toUpperCase().replace(/\s+/g, "")}-${String(list.length + 1).padStart(4, "0")}`;
    const { aadhaar: full, ...rest } = data;
    list.push({ id, timestamp: new Date().toISOString(), ...rest,
      aadhaarLast4: full.slice(-4), aadhaarFingerprint: fp, age: calcAge(data.dob) });
    demoSave(list);
    return { ok: true, memberId: id };
  }
  if (action === "list") {
    if (key !== CONFIG.DEMO_ADMIN_KEY) return { ok: false, error: "Invalid admin key." };
    return { ok: true, members: list.map(({ aadhaarFingerprint, ...m }) => m) };
  }
  if (action === "delete") {
    if (key !== CONFIG.DEMO_ADMIN_KEY) return { ok: false, error: "Invalid admin key." };
    const i = list.findIndex((m) => m.id === id);
    if (i < 0) return { ok: false, error: "Member not found. It may already be deleted." };
    list.splice(i, 1);
    demoSave(list);
    return { ok: true };
  }
  if (action === "collections" || action === "saveCollections") {
    if (key !== CONFIG.DEMO_ADMIN_KEY) return { ok: false, error: "Invalid admin key." };
    const months = demoMonths();
    const store = demoCollectLoad();
    // Like the sheet: every registered member gets a row; rows of deleted members stay
    for (const m of list) {
      if (!store.rows[m.id]) { store.rows[m.id] = { name: m.name, values: {} }; store.order.push(m.id); }
    }
    if (action === "saveCollections") {
      for (const e of edits || []) {
        const row = store.rows[e.id];
        if (!row) continue;
        if (e.amount === null) delete row.values[e.month];
        else row.values[e.month] = e.amount;
      }
    }
    try { localStorage.setItem(DEMO_COLLECT_KEY, JSON.stringify(store)); } catch {}
    if (action === "saveCollections") return { ok: true, saved: (edits || []).length };
    const activeIds = new Set(list.map((m) => m.id));
    return {
      ok: true,
      months,
      rows: store.order.map((rid) => ({
        id: rid,
        name: store.rows[rid].name,
        active: activeIds.has(rid),
        values: months.map((mo) => store.rows[rid].values[mo.key] ?? null),
      })),
    };
  }
  return { ok: false, error: "Unknown action" };
}

/* ---------- Shared UI ---------- */
function applyBranding() {
  document.querySelectorAll("[data-club-name]").forEach((el) => (el.textContent = CONFIG.CLUB_NAME));
  document.querySelectorAll("[data-club-tagline]").forEach((el) => (el.textContent = CONFIG.CLUB_TAGLINE));
  document.querySelectorAll("[data-club-initial]").forEach((el) => (el.textContent = CONFIG.CLUB_NAME.charAt(0)));
  if (DEMO_MODE) document.querySelectorAll(".demo-banner").forEach((el) => (el.hidden = false));
}

function toast(message, type = "info") {
  let wrap = document.querySelector(".toast-wrap");
  if (!wrap) {
    wrap = document.createElement("div");
    wrap.className = "toast-wrap";
    wrap.setAttribute("role", "status");
    wrap.setAttribute("aria-live", "polite");
    document.body.appendChild(wrap);
  }
  const t = document.createElement("div");
  t.className = `toast toast-${type}`;
  t.textContent = message;
  wrap.appendChild(t);
  requestAnimationFrame(() => t.classList.add("show"));
  setTimeout(() => { t.classList.remove("show"); setTimeout(() => t.remove(), 300); }, 3500);
}
