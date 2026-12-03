/* Landing page: branding plus a small live snapshot (members, season record, next match).
   Uses the same public "home" data as home.html (names only, nothing private). */
applyBranding();

{
  const [mainName, ...rest] = CONFIG.CLUB_NAME.trim().split(/\s+/);
  document.getElementById("heroMain").textContent = mainName;
  document.getElementById("heroWord").textContent = mainName;
  const sub = document.getElementById("heroSub");
  if (rest.length) sub.textContent = rest.join(" ");
  else sub.hidden = true;
  document.getElementById("year").textContent = new Date().getFullYear();
}

const CACHE_KEY = "kaasc_home_cache"; // shared with home.html, so the snapshot shows instantly
const numOrNull = (v) => (v === "" || v == null || !isFinite(Number(v)) ? null : Number(v));

/** "2026-12-20" or "20/12/2026" -> Date (local), else null */
function parseDay(s) {
  const t = String(s || "").trim();
  let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
  m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/);
  if (m) return new Date(+m[3], +m[2] - 1, +m[1]);
  return null;
}

function renderPulse(d) {
  if (!d || !d.ok) return;
  const fixtures = (d.fixtures || []).filter((f) => f.opponent || f.date);
  const results = fixtures.filter((f) => numOrNull(f.ourScore) !== null && numOrNull(f.theirScore) !== null);

  // Season record: the sheet's Season tab wins, otherwise count the Fixtures results
  const rec = { w: 0, d: 0, l: 0 };
  results.forEach((f) => {
    const us = Number(f.ourScore), them = Number(f.theirScore);
    rec[us > them ? "w" : us === them ? "d" : "l"]++;
  });
  const s = d.season || {};
  [["w", s.won], ["d", s.drawn], ["l", s.lost]].forEach(([k, v]) => { if (numOrNull(v) !== null) rec[k] = Number(v); });
  const played = rec.w + rec.d + rec.l;

  // Next match: earliest fixture without a score, from today on
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const next = fixtures
    .filter((f) => !results.includes(f))
    .map((f) => ({ f, day: parseDay(f.date) }))
    .filter((x) => x.day && x.day >= today)
    .sort((a, b) => a.day - b.day)[0];

  document.getElementById("pMembers").textContent = (d.members || []).length;
  const recEl = document.getElementById("pRecord");
  recEl.innerHTML = played
    ? `<i class="W">${rec.w}W</i> <i class="D">${rec.d}D</i> <i class="L">${rec.l}L</i>`
    : "Starts soon";
  document.getElementById("pNext").textContent = next
    ? `${next.day.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" })} · vs ${next.f.opponent || "TBC"}`
    : "To be announced";
  document.getElementById("pulse").hidden = false;
}

try { renderPulse(JSON.parse(localStorage.getItem(CACHE_KEY))); } catch {}
callApi({ action: "home" })
  .then((d) => {
    if (!d || !d.ok) return;
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(d)); } catch {}
    renderPulse(d);
  })
  .catch(() => { /* no snapshot: the page still works */ });
