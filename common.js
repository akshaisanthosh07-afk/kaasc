/* Shared helpers: validation, formatting and API calls */

const DEMO_MODE = !CONFIG.SCRIPT_URL || !CONFIG.SCRIPT_URL.startsWith("https://");
const DEMO_STORE_KEY = "club_demo_members";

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

async function demoApi({ action, data, key, id, edits, entry, photo }) {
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
      gallery: demoGalleryLoad(),
      updatedAt: now.toISOString(),
    };
  }
  if (action === "register") {
    if (list.some((m) => onlyDigits(m.phone) === data.phone)) {
      return { ok: false, code: "DUPLICATE_PHONE", error: "This mobile number is already registered" };
    }
    const id = `${CONFIG.CLUB_NAME.toUpperCase().replace(/\s+/g, "")}-${String(list.length + 1).padStart(4, "0")}`;
    list.push({ id, timestamp: new Date().toISOString(), ...data, age: calcAge(data.dob) });
    demoSave(list);
    return { ok: true, memberId: id };
  }
  if (action === "list") {
    if (key !== CONFIG.DEMO_ADMIN_KEY) return { ok: false, error: "Invalid admin key." };
    // Older demo data may still hold Aadhaar fields: never pass them on
    return { ok: true, members: list.map(({ aadhaar, aadhaarLast4, aadhaarFingerprint, ...m }) => m) };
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
  if (action === "fund" || action === "saveFund" || action === "deleteFund") {
    if (key !== CONFIG.DEMO_ADMIN_KEY) return { ok: false, error: "Invalid admin key." };
    let fund = [];
    try { fund = JSON.parse(localStorage.getItem(DEMO_FUND_KEY)) || []; } catch {}
    const saveAll = () => { try { localStorage.setItem(DEMO_FUND_KEY, JSON.stringify(fund)); } catch {} };
    if (action === "saveFund") {
      const e = entry || {};
      const clean = { date: e.date, type: e.type === "expense" ? "expense" : "income", category: e.category, note: e.note || "", amount: Number(e.amount) };
      if (e.id) {
        const i = fund.findIndex((x) => x.id === e.id);
        if (i < 0) return { ok: false, error: "This entry was deleted. Refresh and try again." };
        fund[i] = { ...fund[i], ...clean };
        saveAll();
        return { ok: true, id: e.id };
      }
      const nid = "F-" + Math.random().toString(36).slice(2, 12).toUpperCase();
      fund.push({ id: nid, ...clean });
      saveAll();
      return { ok: true, id: nid };
    }
    if (action === "deleteFund") {
      const i = fund.findIndex((x) => x.id === id);
      if (i < 0) return { ok: false, error: "Entry not found. It may already be deleted." };
      fund.splice(i, 1);
      saveAll();
      return { ok: true };
    }
    // Monthly collection totals, worked out from the demo collection tab
    const months = demoMonths();
    const store = demoCollectLoad();
    const totals = {}, paid = {};
    for (const mo of months) {
      totals[mo.key] = 0;
      for (const rid of store.order) {
        const v = store.rows[rid].values[mo.key];
        if (typeof v === "number" && v > 0) { totals[mo.key] += v; paid[mo.key] = (paid[mo.key] || 0) + 1; }
      }
    }
    return { ok: true, entries: fund, collection: { months, totals, paid }, carol: demoCarolMonths(demoCarolLoad()) };
  }
  if (action === "carol" || action === "saveCarol" || action === "deleteCarol") {
    if (key !== CONFIG.DEMO_ADMIN_KEY) return { ok: false, error: "Invalid admin key." };
    const carol = demoCarolLoad();
    const saveAll = () => { try { localStorage.setItem(DEMO_CAROL_KEY, JSON.stringify(carol)); } catch {} };
    if (action === "saveCarol") {
      const e = entry || {};
      const type = e.type === "out" ? "out" : "in";
      if (type === "out" && !e.category) return { ok: false, error: "Choose the type of expense." };
      const clean = { date: e.date, type, category: e.category || "", note: e.note || "", amount: Number(e.amount) };
      if (e.id) {
        const i = carol.findIndex((x) => x.id === e.id);
        if (i < 0) return { ok: false, error: "This entry was deleted. Refresh and try again." };
        carol[i] = { ...carol[i], ...clean };
        saveAll();
        return { ok: true, id: e.id };
      }
      const nid = "C-" + Math.random().toString(36).slice(2, 12).toUpperCase();
      carol.push({ id: nid, ...clean });
      saveAll();
      return { ok: true, id: nid };
    }
    if (action === "deleteCarol") {
      const i = carol.findIndex((x) => x.id === id);
      if (i < 0) return { ok: false, error: "Entry not found. It may already be deleted." };
      carol.splice(i, 1);
      saveAll();
      return { ok: true };
    }
    return { ok: true, entries: carol };
  }
  if (["gallery", "uploadPhoto", "updatePhoto", "deletePhoto"].includes(action)) {
    if (key !== CONFIG.DEMO_ADMIN_KEY) return { ok: false, error: "Invalid admin key." };
    const photos = demoGalleryLoad();
    const save = () => {
      try { localStorage.setItem(DEMO_GALLERY_KEY, JSON.stringify(photos)); return true; }
      catch { return false; }
    };
    if (action === "uploadPhoto") {
      const p = photo || {};
      const item = {
        id: "P-" + Math.random().toString(36).slice(2, 12).toUpperCase(), file: "",
        src: "data:image/jpeg;base64," + p.data, // demo only: the photo itself lives in this browser
        album: String(p.album || "Club").slice(0, 40), caption: String(p.caption || "").slice(0, 120),
        hero: !!p.hero, w: p.w || 0, h: p.h || 0,
      };
      photos.unshift(item);
      if (!save()) return { ok: false, error: "Demo storage is full. Delete some demo photos first." };
      return { ok: true, photo: item };
    }
    if (action === "updatePhoto") {
      const p = photos.find((x) => x.id === (photo || {}).id);
      if (!p) return { ok: false, error: "This photo was deleted. Refresh and try again." };
      for (const k of ["album", "caption", "hero"]) if (photo[k] !== undefined) p[k] = k === "hero" ? !!photo[k] : String(photo[k]);
      save();
      return { ok: true };
    }
    if (action === "deletePhoto") {
      const i = photos.findIndex((x) => x.id === id);
      if (i < 0) return { ok: false, error: "Photo not found. It may already be deleted." };
      photos.splice(i, 1);
      save();
      return { ok: true };
    }
    return { ok: true, photos };
  }
  return { ok: false, error: "Unknown action" };
}
const DEMO_FUND_KEY = "club_demo_fund";
const DEMO_CAROL_KEY = "club_demo_carol";
function demoCarolLoad() {
  try { return JSON.parse(localStorage.getItem(DEMO_CAROL_KEY)) || []; } catch { return []; }
}
/** Carol money per month, as Code.gs sends it with the club fund */
function demoCarolMonths(carol) {
  const by = {};
  for (const e of carol) {
    const k = String(e.date).slice(0, 7);
    const m = by[k] || (by[k] = { month: k, collected: 0, spent: 0, lastIn: "", lastOut: "", dayset: new Set(), expenses: 0 });
    if (e.type === "in") { m.collected += e.amount; m.dayset.add(e.date); if (e.date > m.lastIn) m.lastIn = e.date; }
    else { m.spent += e.amount; m.expenses++; if (e.date > m.lastOut) m.lastOut = e.date; }
  }
  return Object.keys(by).sort().map((k) => {
    const { dayset, ...m } = by[k];
    return { ...m, days: dayset.size };
  });
}
const DEMO_GALLERY_KEY = "club_demo_gallery";
function demoGalleryLoad() {
  try { return JSON.parse(localStorage.getItem(DEMO_GALLERY_KEY)) || []; } catch { return []; }
}

/* ---------- Gallery photos ----------
   Photos live in Google Drive, shared as "anyone with the link". p.file is the Drive file ID;
   w is the width to fetch (Google resizes on its side). Demo photos carry their own data in p.src. */
function photoUrl(p, w) {
  if (p.src) return p.src;
  return `https://lh3.googleusercontent.com/d/${encodeURIComponent(p.file)}=w${w}`;
}
function photoFallbackUrl(p, w) {
  if (p.src) return "";
  return `https://drive.google.com/thumbnail?id=${encodeURIComponent(p.file)}&sz=w${w}`;
}
// If the first photo address fails, try Drive's other address once
document.addEventListener("error", (e) => {
  const img = e.target;
  if (img && img.tagName === "IMG" && img.dataset.fallback && !img.dataset.triedFallback) {
    img.dataset.triedFallback = "1";
    img.src = img.dataset.fallback;
  }
}, true);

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
