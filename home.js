/* Home page: hero, matchday, squad (names only), training, news and joining.
   Data comes from the public `home` action: member names plus the Fixtures, News and
   Training tabs of the Google Sheet. Nothing private (IDs, phones, Aadhaar) is ever sent here. */
applyBranding();

// Visiting the home page is what unlocks the registration page for this browser tab
const GATE_KEY = "kaasc_via_home";
const openGate = () => { try { sessionStorage.setItem(GATE_KEY, "1"); } catch {} };
openGate();
document.querySelectorAll("[data-join]").forEach((a) => a.addEventListener("click", openGate));

const $ = (id) => document.getElementById(id);
const CACHE_KEY = "kaasc_home_cache";
const REFRESH_MS = 60000;
const SQUAD_PAGE = 24;
const NEWS_PAGE = 5;
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const view = { data: null, failed: false, squadAll: false, newsAll: false, letter: "", query: "", ftab: "upcoming", timer: null, counted: false };

/* ---------- Light / dark switch (dark is the default; the choice is remembered) ---------- */
{
  const THEME_KEY = "kaasc_theme";
  const root = document.documentElement;
  const btn = $("themeToggle");
  const meta = document.querySelector('meta[name="theme-color"]');
  const sync = () => {
    const light = root.getAttribute("data-theme") === "light";
    const label = light ? "Switch to dark mode" : "Switch to light mode";
    btn.setAttribute("aria-pressed", String(light));
    btn.setAttribute("aria-label", label);
    btn.title = label;
    if (meta) meta.setAttribute("content", light ? "#f3f8fc" : "#030b16");
  };
  btn.addEventListener("click", () => {
    const light = root.getAttribute("data-theme") !== "light";
    if (!reduceMotion) {
      root.classList.add("theme-anim");
      clearTimeout(btn._t);
      btn._t = setTimeout(() => root.classList.remove("theme-anim"), 450);
    }
    if (light) root.setAttribute("data-theme", "light");
    else root.removeAttribute("data-theme");
    try { localStorage.setItem(THEME_KEY, light ? "light" : "dark"); } catch {}
    sync();
  });
  sync();
}

/* ---------- Branding ---------- */
{
  const [mainName, ...rest] = CONFIG.CLUB_NAME.trim().split(/\s+/);
  $("heroMain").textContent = mainName;
  $("heroWord").textContent = mainName;
  if (rest.length) $("heroSub").textContent = rest.join(" ");
  else $("heroSub").hidden = true;
  document.title = CONFIG.CLUB_NAME;
  $("year").textContent = new Date().getFullYear();
  if (Number(CONFIG.MONTHLY_AMOUNT)) $("feeText").textContent = `Just ₹${CONFIG.MONTHLY_AMOUNT} a month keeps the club running.`;
}

/* ---------- Date helpers (sheet dates: 2026-12-20 or 20/12/2026; times: 16:30 or 4:30 PM) ---------- */
function parseDay(s) {
  s = String(s || "").trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (m) return new Date(+m[3], +m[2] - 1, +m[1]);
  const d = s ? new Date(s) : null;
  return d && !isNaN(d) ? new Date(d.getFullYear(), d.getMonth(), d.getDate()) : null;
}
function parseTime(s) {
  const m = String(s || "").trim().match(/^(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?$/i);
  if (!m) return null;
  let h = +m[1];
  const min = +(m[2] || 0), ap = (m[3] || "").toLowerCase();
  if (ap === "pm" && h < 12) h += 12;
  if (ap === "am" && h === 12) h = 0;
  return h > 23 || min > 59 ? null : { h, min };
}
const fmtTime = (t) => (t ? new Date(2000, 0, 1, t.h, t.min).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" }) : "");
const fmtDay = (d, opts) => d.toLocaleDateString("en-IN", opts);
const endOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59);
const sameDay = (a, b) => a.toDateString() === b.toDateString();
const num = (v) => (v === "" || v == null || !isFinite(Number(v)) ? null : Number(v));

function initials(name) {
  const w = String(name).trim().split(/\s+/).filter(Boolean);
  return ((w[0] || "?")[0] + (w.length > 1 ? w[w.length - 1][0] : "")).toUpperCase();
}
function hash(s) { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; }
const SHIELDS = [["#38bdf8", "#0369a1"], ["#22d3ee", "#0e7490"], ["#818cf8", "#4338ca"], ["#34d399", "#047857"], ["#60a5fa", "#1d4ed8"], ["#a78bfa", "#6d28d9"], ["#2dd4bf", "#0f766e"], ["#7dd3fc", "#0c4a6e"]];
const OPP = ["#be123c", "#b45309", "#7c3aed", "#15803d", "#c2410c", "#4d7c0f", "#a21caf", "#475569"];

const ICON = {
  cal: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
  clock: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  pin: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11Z"/><circle cx="12" cy="10" r="2.5"/></svg>',
};

/* ---------- Fixtures ---------- */
function splitFixtures(list) {
  const now = new Date();
  const all = (list || []).filter((f) => f.opponent || f.date).map((f) => {
    const day = parseDay(f.date), t = parseTime(f.time);
    const us = num(f.ourScore), them = num(f.theirScore);
    const ko = day ? new Date(day.getFullYear(), day.getMonth(), day.getDate(), t ? t.h : 0, t ? t.min : 0) : null;
    const played = us !== null && them !== null;
    return { ...f, day, t, ko, us, them, played, res: played ? (us > them ? "W" : us === them ? "D" : "L") : "" };
  });
  const results = all.filter((f) => f.played).sort((a, b) => (b.day || 0) - (a.day || 0));
  const upcoming = all.filter((f) => !f.played && (!f.day || endOfDay(f.day) >= now))
    .sort((a, b) => (a.ko ? a.ko.getTime() : Infinity) - (b.ko ? b.ko.getTime() : Infinity));
  return { upcoming, results };
}

function teamBlock(isUs, f) {
  if (isUs) return `<div class="nm-team"><img src="kassclogo-web.png" alt="" width="76" height="110" /><strong>${escapeHtml(CONFIG.CLUB_NAME)}</strong></div>`;
  const name = f.opponent || "Opponent TBA";
  return `<div class="nm-team"><span class="badge-opp" style="--opp:${OPP[hash(name) % OPP.length]}" aria-hidden="true">${escapeHtml(initials(name))}</span><strong>${escapeHtml(name)}</strong></div>`;
}

function renderNextMatch(next) {
  const el = $("nextMatch");
  clearInterval(view.timer);
  if (!next) {
    el.innerHTML = `<div class="nm-empty"><div>
      <img src="kassclogo-web.png" alt="" width="64" height="92" />
      <h3>Next fixture coming soon</h3>
      <p>${view.failed ? "Fixtures couldn't be loaded right now." : "Match dates will appear here as soon as they're announced."}</p></div></div>`;
    return;
  }
  const away = /away/i.test(next.homeOrAway || "");
  const side = away ? "Away" : /home/i.test(next.homeOrAway || "") ? "Home" : "";
  const meta = [
    next.day ? `<span>${ICON.cal}${escapeHtml(fmtDay(next.day, { weekday: "short", day: "numeric", month: "short", year: "numeric" }))}</span>` : `<span>${ICON.cal}Date to be announced</span>`,
    `<span>${ICON.clock}${next.t ? escapeHtml(fmtTime(next.t)) : "Time TBA"}</span>`,
    next.venue ? `<span>${ICON.pin}${escapeHtml(next.venue)}</span>` : "",
  ].join("");
  el.innerHTML = `
    <div class="nm-top">
      <span class="nm-comp">${escapeHtml(next.competition || "Next match")}</span>
      ${side ? `<span class="nm-chip">${side}</span>` : ""}
    </div>
    <div class="nm-teams">${teamBlock(!away, next)}<span class="nm-vs" aria-label="versus">VS</span>${teamBlock(away, next)}</div>
    <div class="nm-meta">${meta}</div>
    ${next.ko ? `<div class="countdown" id="countdown" role="timer" aria-label="Time to kick-off"></div>` : ""}
    ${next.notes ? `<p class="nm-meta" style="margin-top:14px">${escapeHtml(next.notes)}</p>` : ""}`;
  if (next.ko) {
    const tick = () => {
      const box = $("countdown");
      if (!box) return clearInterval(view.timer);
      const ms = next.ko - Date.now();
      if (ms <= 0 || (!next.t && sameDay(next.day, new Date()))) {
        box.classList.add("today");
        box.innerHTML = `<div style="flex:1"><b>Matchday</b><span>${next.t && ms <= 0 ? "Kick-off has started" : "Kick-off today"}</span></div>`;
        return clearInterval(view.timer);
      }
      const s = Math.floor(ms / 1000);
      const parts = [[Math.floor(s / 86400), "Days"], [Math.floor(s / 3600) % 24, "Hrs"], [Math.floor(s / 60) % 60, "Min"], [s % 60, "Sec"]];
      box.innerHTML = parts.map(([n, l]) => `<div><b>${String(n).padStart(2, "0")}</b><span>${l}</span></div>`).join("");
    };
    tick();
    view.timer = setInterval(tick, 1000);
  }
}

const RESULT_WORD = { W: "Win", D: "Draw", L: "Loss" };
/* Season record: worked out from the Fixtures results, but any value filled in on the
   sheet's Season tab wins (e.g. games played before results were entered here). */
function renderSeason(results, season) {
  const rec = { p: results.length, w: 0, d: 0, l: 0, gf: 0, ga: 0 };
  results.forEach((r) => { rec[r.res.toLowerCase()]++; rec.gf += r.us; rec.ga += r.them; });
  const s = season || {};
  const set = { p: s.played, w: s.won, d: s.drawn, l: s.lost, gf: s.goalsFor, ga: s.goalsAgainst };
  Object.keys(set).forEach((k) => { const v = num(set[k]); if (v !== null) rec[k] = v; });
  document.querySelectorAll("[data-rec]").forEach((el) => (el.textContent = rec[el.dataset.rec]));

  // Form: oldest on the left, latest game on the right (last 5)
  let form = results.slice(0, 5).reverse()
    .map((r) => ({ res: r.res, tip: `${RESULT_WORD[r.res]} ${r.us}–${r.them} vs ${r.opponent || "opponent"}` }));
  const typed = String(s.form || "").toUpperCase().match(/[WDL]/g);
  if (typed) form = typed.slice(-5).map((res) => ({ res, tip: RESULT_WORD[res] }));
  $("formGuide").innerHTML = form.length
    ? form.map((f, i) => {
      const latest = i === form.length - 1;
      const tip = latest ? `Latest game: ${f.tip}` : f.tip;
      return `<li class="${f.res}${latest ? " latest" : ""}" title="${escapeHtml(tip)}" aria-label="${escapeHtml(tip)}">${f.res}</li>`;
    }).join("")
    : `<li class="form-empty">No results yet</li>`;
  return rec;
}

function fixtureRow(f, isResult) {
  const date = f.day
    ? `<b>${f.day.getDate()}</b><span>${escapeHtml(fmtDay(f.day, { month: "short" }))}</span>`
    : `<b>—</b><span>TBA</span>`;
  const sub = [f.competition, f.venue].filter(Boolean).map(escapeHtml).join(" · ") || (f.day ? escapeHtml(fmtDay(f.day, { weekday: "long", year: "numeric" })) : "Date to be announced");
  const ha = /away/i.test(f.homeOrAway || "") ? `<span class="ha">Away</span>` : /home/i.test(f.homeOrAway || "") ? `<span class="ha home-side">Home</span>` : "";
  const side = isResult
    ? `<span class="score" aria-label="${f.us} to ${f.them}">${f.us}–${f.them}</span><span class="res ${f.res}" title="${{ W: "Won", D: "Drawn", L: "Lost" }[f.res]}">${f.res}</span>`
    : `${f.t ? `<span class="fx-time">${escapeHtml(fmtTime(f.t))}</span>` : ""}${ha}`;
  return `<li class="fx"><div class="fx-date">${date}</div><div class="fx-main"><strong>vs ${escapeHtml(f.opponent || "Opponent TBA")}</strong><small>${sub}</small></div><div class="fx-side">${side}</div></li>`;
}

function renderFixtureList() {
  const { upcoming, results } = view.fx;
  const list = view.ftab === "upcoming" ? upcoming : results;
  $("cntUpcoming").textContent = upcoming.length;
  $("cntResults").textContent = results.length;
  $("fixtureList").setAttribute("aria-labelledby", "ftab-" + view.ftab);
  $("fixtureList").innerHTML = list.length
    ? list.map((f) => fixtureRow(f, view.ftab === "results")).join("")
    : `<li class="list-empty"><strong>${view.ftab === "upcoming" ? "No upcoming fixtures" : "No results yet"}</strong>${view.ftab === "upcoming" ? "New matches will be listed here." : "Scores appear here after each match."}</li>`;
}

document.querySelectorAll(".ftab").forEach((t) => t.addEventListener("click", () => selectFtab(t.dataset.ftab)));
document.querySelector(".ftabs").addEventListener("keydown", (e) => {
  if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
  selectFtab(view.ftab === "upcoming" ? "results" : "upcoming", true);
});
function selectFtab(name, focus) {
  view.ftab = name;
  document.querySelectorAll(".ftab").forEach((t) => {
    const on = t.dataset.ftab === name;
    t.setAttribute("aria-selected", on);
    t.tabIndex = on ? 0 : -1;
    if (on && focus) t.focus();
  });
  if (view.fx) renderFixtureList();
}

/* ---------- Squad (names only) ---------- */
function highlight(name, q) {
  if (!q) return escapeHtml(name);
  const i = name.toLowerCase().indexOf(q);
  if (i < 0) return escapeHtml(name);
  return escapeHtml(name.slice(0, i)) + "<mark>" + escapeHtml(name.slice(i, i + q.length)) + "</mark>" + escapeHtml(name.slice(i + q.length));
}

function renderAz(names) {
  const have = new Set(names.map((n) => n.charAt(0).toUpperCase()));
  $("azBar").innerHTML = `<button type="button" data-l="" aria-pressed="${!view.letter}" title="All members" style="width:auto;padding:0 10px">All</button>` +
    "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").map((l) =>
      `<button type="button" data-l="${l}" aria-pressed="${view.letter === l}" ${have.has(l) ? "" : "disabled"} aria-label="Names starting with ${l}">${l}</button>`).join("");
}

function renderSquad() {
  const names = view.data ? view.data.members || [] : [];
  $("squadCount").textContent = names.length;
  const q = view.query.trim().toLowerCase();
  const filtered = names.filter((n) => (!view.letter || n.charAt(0).toUpperCase() === view.letter) && (!q || n.toLowerCase().includes(q)));
  const filtering = !!(q || view.letter);
  const shown = view.squadAll || filtering ? filtered : filtered.slice(0, SQUAD_PAGE);

  $("squadGrid").innerHTML = shown.map((n, i) => {
    const [c1, c2] = SHIELDS[hash(n) % SHIELDS.length];
    return `<li class="player" style="--i:${Math.min(i, 30)};--c1:${c1};--c2:${c2}"><span class="mono" aria-hidden="true">${escapeHtml(initials(n))}</span><strong>${highlight(n, q)}</strong></li>`;
  }).join("");

  const empty = $("squadEmpty");
  empty.hidden = shown.length > 0;
  if (!shown.length) {
    empty.innerHTML = !names.length
      ? (view.failed
        ? `<strong>The squad list is being set up</strong>Check back soon.`
        : `<strong>No members yet</strong>Be the first to wear the crest. <a href="register.html" data-join style="color:var(--h-sky);font-weight:800">Register now</a>`)
      : `<strong>No member found</strong>Try a different name or letter.`;
    empty.querySelector("[data-join]")?.addEventListener("click", openGate);
  }
  const more = $("squadMore");
  more.hidden = filtering || filtered.length <= SQUAD_PAGE;
  more.textContent = view.squadAll ? "Show fewer" : `Show all ${filtered.length} members`;
}

$("squadSearch").addEventListener("input", (e) => { view.query = e.target.value; renderSquad(); });
$("azBar").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-l]");
  if (!b || b.disabled) return;
  view.letter = view.letter === b.dataset.l ? "" : b.dataset.l;
  $("azBar").querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", x.dataset.l === view.letter));
  renderSquad();
});
$("squadMore").addEventListener("click", () => {
  view.squadAll = !view.squadAll;
  renderSquad();
  if (!view.squadAll) $("squad").scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth" });
});

/* ---------- Training ---------- */
function renderTraining(list) {
  const today = new Date().toLocaleDateString("en-IN", { weekday: "long" }).toLowerCase();
  $("trainingGrid").innerHTML = list.length
    ? list.map((s) => {
      const isToday = !!s.day && today.startsWith(String(s.day).trim().toLowerCase().slice(0, 3));
      const t = parseTime(s.time);
      return `<li class="session reveal in${isToday ? " today" : ""}">
        ${isToday ? '<span class="tag-today">Today</span>' : ""}
        <div class="day">${escapeHtml(s.day || "Day TBA")}</div>
        <dl>
          <div><dt>${ICON.clock}<span class="sr-only">Time</span></dt><dd>${escapeHtml(t ? fmtTime(t) : s.time || "Time TBA")}</dd></div>
          ${s.place ? `<div><dt>${ICON.pin}<span class="sr-only">Place</span></dt><dd>${escapeHtml(s.place)}</dd></div>` : ""}
        </dl>
        ${s.notes ? `<p>${escapeHtml(s.notes)}</p>` : ""}
      </li>`;
    }).join("")
    : `<li class="list-empty" style="grid-column:1/-1"><strong>Training times coming soon</strong>The weekly schedule will be posted here.</li>`;
}

/* ---------- News ---------- */
function renderNews() {
  const list = (view.data ? view.data.news || [] : []).filter((n) => n.title || n.message)
    .map((n) => ({ ...n, day: parseDay(n.date) }))
    .sort((a, b) => (b.day ? b.day.getTime() : 0) - (a.day ? a.day.getTime() : 0));
  const shown = view.newsAll ? list : list.slice(0, NEWS_PAGE);
  const weekAgo = Date.now() - 7 * 86400000;
  $("newsList").innerHTML = shown.length
    ? shown.map((n) => `<article class="news-card">
        ${n.day ? `<span class="news-date">${escapeHtml(fmtDay(n.day, { day: "numeric", month: "long", year: "numeric" }))}${n.day.getTime() >= weekAgo ? '<span class="news-new">New</span>' : ""}</span>` : ""}
        ${n.title ? `<h3>${escapeHtml(n.title)}</h3>` : ""}
        ${n.message ? `<p>${escapeHtml(n.message)}</p>` : ""}
      </article>`).join("")
    : `<div class="list-empty" style="grid-column:1/-1"><strong>No announcements yet</strong>Club news and updates will appear here.</div>`;
  const more = $("newsMore");
  more.hidden = list.length <= NEWS_PAGE;
  more.textContent = view.newsAll ? "Show fewer" : `Show older news (${list.length - NEWS_PAGE})`;
}
$("newsMore").addEventListener("click", () => { view.newsAll = !view.newsAll; renderNews(); });

/* ---------- Hero stats (count up the first time) ---------- */
function setStats(stats) {
  document.querySelectorAll("[data-count]").forEach((el) => {
    const target = stats[el.dataset.count];
    if (target == null) { el.textContent = "—"; return; }
    if (view.counted || reduceMotion || target === 0) { el.textContent = target; return; }
    const start = performance.now(), dur = 1100;
    const step = (now) => {
      const p = Math.min(1, (now - start) / dur);
      el.textContent = Math.round(target * (1 - Math.pow(1 - p, 3)));
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
  view.counted = true;
}

/* ---------- Render everything ---------- */
function renderAll() {
  const d = view.data || { members: [], fixtures: [], news: [], training: [], newThisMonth: 0 };
  view.fx = splitFixtures(d.fixtures);
  renderNextMatch(view.fx.upcoming[0]);
  const rec = renderSeason(view.fx.results, d.season);
  renderFixtureList();
  renderAz(d.members || []);
  renderSquad();
  renderTraining(d.training || []);
  renderNews();
  setStats(view.data ? { members: (d.members || []).length, newThisMonth: d.newThisMonth || 0, played: rec.p, wins: rec.w } : {});
  // Content above may have grown: land on the section in the link (e.g. home.html#join) once
  if (!view.jumped && location.hash.length > 1) {
    view.jumped = true;
    const target = document.getElementById(location.hash.slice(1));
    if (target) requestAnimationFrame(() => target.scrollIntoView({ behavior: "auto" }));
  }
}

function renderLoading() {
  $("squadGrid").innerHTML = Array.from({ length: 8 }, () => '<li class="sk-player"></li>').join("");
}

/* ---------- Data ---------- */
async function load() {
  try {
    const res = await callApi({ action: "home" });
    if (!res || !res.ok) throw new Error((res && res.error) || "Could not load");
    const fresh = JSON.stringify(res.members) + JSON.stringify(res.fixtures) + JSON.stringify(res.news) + JSON.stringify(res.training) + res.newThisMonth;
    const old = view.data ? JSON.stringify(view.data.members) + JSON.stringify(view.data.fixtures) + JSON.stringify(view.data.news) + JSON.stringify(view.data.training) + view.data.newThisMonth : "";
    view.failed = false;
    view.data = res;
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(res)); } catch {}
    if (fresh !== old) renderAll(); // the search box itself is never re-rendered, so typing isn't interrupted
  } catch (err) {
    console.warn("Home data:", err.message);
    if (!view.data) { view.failed = true; renderAll(); }
  }
}

// Show the last copy straight away (instant on repeat visits), then refresh
try {
  const cached = JSON.parse(localStorage.getItem(CACHE_KEY));
  if (cached && cached.ok) { view.data = cached; renderAll(); }
} catch {}
if (!view.data) renderLoading();
load();
setInterval(() => { if (!document.hidden) load(); }, REFRESH_MS);
document.addEventListener("visibilitychange", () => { if (!document.hidden) load(); });

/* ---------- Scroll effects ---------- */
const nav = $("hnav");
const onScroll = () => nav.classList.toggle("scrolled", window.scrollY > 10);
onScroll();
window.addEventListener("scroll", onScroll, { passive: true });

if ("IntersectionObserver" in window) {
  const rev = new IntersectionObserver((entries) => entries.forEach((e) => {
    if (e.isIntersecting) { e.target.classList.add("in"); rev.unobserve(e.target); }
  }), { threshold: 0.12 });
  document.querySelectorAll(".reveal").forEach((el) => rev.observe(el));

  // Highlight the section being read in the top nav and the phone tab bar
  const spy = new IntersectionObserver((entries) => entries.forEach((e) => {
    if (!e.isIntersecting) return;
    document.querySelectorAll("[data-spy]").forEach((a) => a.classList.toggle("active", a.dataset.spy === e.target.id));
  }), { rootMargin: "-45% 0px -50% 0px" });
  ["top", "matches", "squad", "training", "news", "join"].forEach((id) => $(id) && spy.observe($(id)));
} else {
  document.querySelectorAll(".reveal").forEach((el) => el.classList.add("in"));
}
