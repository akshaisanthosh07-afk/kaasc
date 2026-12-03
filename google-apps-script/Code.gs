/**
 * Club Registration — Google Apps Script backend
 * ------------------------------------------------
 * Paste this whole file into Extensions → Apps Script of your Google Sheet.
 * Set your admin key in Project Settings → Script Properties:
 *     Property: ADMIN_KEY     Value: <your secret key>
 * Then run `setup` once from the editor, and
 * Deploy → New deployment → Web app (Execute as: Me, Who has access: Anyone).
 * See README.md for step-by-step instructions.
 *
 * Aadhaar privacy: the full Aadhaar number is never stored. The sheet keeps
 *   - the last 4 digits (to tell members apart), and
 *   - a fingerprint (HMAC-SHA256 with the secret AADHAAR_SECRET script property),
 *     used only to block duplicate registrations. It can't be turned back into the number.
 * NEVER delete or change AADHAAR_SECRET once members are registered:
 * without it, existing members can no longer be matched and duplicates get through.
 */

const SHEET_NAME = 'Members';
const ID_PREFIX = 'KAASC';    // Member IDs look like KAASC-0001
const HEADERS = ['Member ID', 'Registered On', 'Name', 'Aadhaar (last 4)', 'Phone', 'Date of Birth', 'Age', 'Aadhaar Fingerprint'];
const COL_LAST4 = 4;
const COL_FINGERPRINT = 8;

// Monthly collection tab: one row per member, one column per month, totals by formula.
// Admins can edit amounts here directly or from the admin dashboard; both stay in sync.
const COLLECTION_SHEET = 'Monthly Collection';
const COLLECTION_START = { year: 2026, month: 12 }; // first month column (Dec 2026)
const COLLECTION_END = { year: 2027, month: 12 };   // last month column (Dec 2027)
const C_ID = 'Member ID';
const C_NAME = 'Member Name';
const C_TOTAL = 'Total Collected';
const C_TOTAL_ROW = 'MONTHLY TOTAL';
const C_FIRST_ROW = 3; // row 1 = headers, row 2 = monthly totals, members from row 3
const MAX_AMOUNT = 1000000;
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Public home page: tabs the admin fills in directly in the sheet (headers are created by `setup`).
// Only these tabs and members' NAMES are ever sent to the public home page.
const PUBLIC_TABS = {
  'Fixtures': ['Date', 'Time', 'Opponent', 'Competition', 'Venue', 'Home or Away', 'Our Score', 'Their Score', 'Notes'],
  'News': ['Date', 'Title', 'Message'],
  'Training': ['Day', 'Time', 'Place', 'Notes'],
};
// "Season" tab: the season record typed in by hand (Stat | Value). A filled value overrides what
// the home page works out from the Fixtures results; leave a value blank to use the Fixtures figure.
// Form = results oldest to newest, e.g. "W W W W L" (the last one is the latest game).
const SEASON_SHEET = 'Season';
const SEASON_STATS = [
  // [label in the sheet, key sent to the home page, starting value]
  ['Played', 'played', 5],
  ['Won', 'won', 4],
  ['Drawn', 'drawn', 0],
  ['Lost', 'lost', 1],
  ['Goals For', 'goalsFor', 7],
  ['Goals Against', 'goalsAgainst', 0],
  ['Form', 'form', 'W W W W L'],
];
const HOME_CACHE_KEY = 'public_home_v1';
const HOME_CACHE_SECONDS = 60; // edits in the sheet show on the home page within a minute

// Live "already registered?" lookups allowed per minute (all visitors together)
const CHECK_LIMIT_PER_MINUTE = 60;
// Wrong admin keys allowed before admin login is locked, and for how long
const ADMIN_MAX_FAILS = 5;
const ADMIN_LOCK_SECONDS = 15 * 60;

/* ---------- Entry points ---------- */
function doGet() {
  return json({ ok: true, message: 'Club registration API is running.' });
}

function doPost(e) {
  let body;
  try {
    body = JSON.parse(e.postData.contents);
  } catch (err) {
    return json({ ok: false, error: 'Invalid request.' });
  }
  try {
    if (body.action === 'home') return json(publicHome());
    if (body.action === 'check') return json(checkAadhaar(body.aadhaar));
    if (body.action === 'register') return json(register(body.data || {}));
    if (body.action === 'list') return json(listMembers(body.key));
    if (body.action === 'delete') return json(deleteMember(body.key, body.id));
    if (body.action === 'collections') return json(listCollections(body.key));
    if (body.action === 'saveCollections') return json(saveCollections(body.key, body.edits));
    return json({ ok: false, error: 'Unknown action.' });
  } catch (err) {
    console.error(err && err.message); // never log request bodies: they contain Aadhaar numbers
    return json({ ok: false, error: 'Something went wrong. Please try again.' });
  }
}

/* ---------- Actions ---------- */

/** Used by the form while the member types, so it can warn before they press Register. */
function checkAadhaar(aadhaar) {
  aadhaar = String(aadhaar || '').replace(/\D/g, '');
  if (!isValidAadhaar(aadhaar)) return { ok: false, error: 'Please enter a valid Aadhaar number.' };
  // Limit lookups so this can't be used to test lots of numbers.
  // The form treats this as "couldn't check"; the check on Register still blocks duplicates.
  if (!allowCheck()) return { ok: false, code: 'RATE_LIMITED', error: 'Too many checks. Please try again shortly.' };
  const fp = aadhaarFingerprint(aadhaar);
  if (!fp) return notSetUp();
  return { ok: true, registered: isAadhaarRegistered(getSheet(), aadhaar, fp) };
}

/** True if this Aadhaar is already in the sheet (matched by fingerprint). */
function isAadhaarRegistered(sheet, aadhaar, fp) {
  const last = sheet.getLastRow();
  if (last < 2) return false;
  const rows = sheet.getRange(2, COL_LAST4, last - 1, COL_FINGERPRINT - COL_LAST4 + 1).getValues();
  const iFp = COL_FINGERPRINT - COL_LAST4;
  return rows.some(function (r) {
    if (String(r[iFp]) === fp) return true;
    // Old row that `setup` hasn't converted yet (still holds the full number)
    return String(r[0]).replace(/\D/g, '') === aadhaar;
  });
}

function register(data) {
  const name = String(data.name || '').trim().replace(/\s+/g, ' ');
  const aadhaar = String(data.aadhaar || '').replace(/\D/g, '');
  const phone = String(data.phone || '').replace(/\D/g, '');
  const dob = String(data.dob || '');

  // Server-side validation (never trust the browser alone)
  if (name.length < 3 || name.length > 80 || !/^[A-Za-z][A-Za-z .'-]*$/.test(name)) {
    return { ok: false, error: 'Please enter a valid name.' };
  }
  if (!isValidAadhaar(aadhaar)) return { ok: false, error: 'Please enter a valid Aadhaar number.' };
  if (!/^[6-9]\d{9}$/.test(phone)) return { ok: false, error: 'Please enter a valid 10-digit mobile number.' };
  const age = calcAge(dob);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob) || isNaN(age) || age < 0 || age > 120) {
    return { ok: false, error: 'Please enter a valid date of birth.' };
  }

  // Refuse rather than store the number unprotected
  const fp = aadhaarFingerprint(aadhaar);
  if (!fp) return notSetUp();

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sheet = getSheet();
    const last = sheet.getLastRow();

    // Aadhaar must be unique: one membership per Aadhaar number.
    // Checked inside the lock, so two people submitting at once can't both get through.
    if (isAadhaarRegistered(sheet, aadhaar, fp)) {
      return { ok: false, code: 'DUPLICATE_AADHAAR', error: 'Member already registered' };
    }

    const props = PropertiesService.getScriptProperties();
    const next = Number(props.getProperty('NEXT_ID') || last) + 1;
    props.setProperty('NEXT_ID', String(next));
    const memberId = ID_PREFIX + '-' + ('0000' + next).slice(-4);

    // Leading apostrophe keeps numbers/dates stored as plain text
    sheet.appendRow([memberId, new Date(), name, "'" + aadhaar.slice(-4), "'" + phone, "'" + dob, age, "'" + fp]);

    // Add the new member to the Monthly Collection tab. A problem there must never fail
    // the registration: the admin dashboard adds any missing members when it loads.
    try {
      syncCollections();
    } catch (err) {
      console.error('Collection sync after register: ' + (err && err.message));
    }
    clearHomeCache(); // the new name shows on the home page straight away
    return { ok: true, memberId: memberId };
  } finally {
    lock.releaseLock();
  }
}

/** Returns an error response if the admin key is wrong or login is locked, otherwise null. */
function checkAdmin(key) {
  const adminKey = PropertiesService.getScriptProperties().getProperty('ADMIN_KEY');
  if (!adminKey) return { ok: false, error: 'Admin key is not set up yet. Add ADMIN_KEY in Script Properties.' };

  const cache = CacheService.getScriptCache();
  const fails = Number(cache.get('admin_fails') || 0);
  if (fails >= ADMIN_MAX_FAILS) {
    return { ok: false, code: 'LOCKED', error: 'Too many wrong admin keys. Admin login is locked for 15 minutes.' };
  }
  if (!key || String(key) !== adminKey) {
    cache.put('admin_fails', String(fails + 1), ADMIN_LOCK_SECONDS);
    Utilities.sleep(800); // slow down guessing
    return { ok: false, error: 'Invalid admin key.' };
  }
  if (fails) cache.remove('admin_fails');
  return null;
}

/** Permanently removes one member's row, found by Member ID. Admin only. */
function deleteMember(key, id) {
  const denied = checkAdmin(key);
  if (denied) return denied;
  id = String(id || '').trim();
  if (!id) return { ok: false, error: 'No member selected.' };

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sheet = getSheet();
    const last = sheet.getLastRow();
    if (last < 2) return { ok: false, error: 'Member not found. It may already be deleted.' };
    const ids = sheet.getRange(2, 1, last - 1, 1).getValues();
    for (let i = 0; i < ids.length; i++) {
      if (String(ids[i][0]) === id) {
        sheet.deleteRow(i + 2);
        clearHomeCache();
        return { ok: true };
      }
    }
    return { ok: false, error: 'Member not found. It may already be deleted.' };
  } finally {
    lock.releaseLock();
  }
}

function listMembers(key) {
  const denied = checkAdmin(key);
  if (denied) return denied;

  const sheet = getSheet();
  const last = sheet.getLastRow();
  if (last < 2) return { ok: true, members: [] };

  const rows = sheet.getRange(2, 1, last - 1, 7).getValues();
  const members = rows
    .filter(function (r) { return r[0]; })
    .map(function (r) {
      const dob = r[5] instanceof Date
        ? Utilities.formatDate(r[5], Session.getScriptTimeZone(), 'yyyy-MM-dd')
        : String(r[5]);
      return {
        id: String(r[0]),
        timestamp: r[1] instanceof Date ? r[1].toISOString() : String(r[1]),
        name: String(r[2]),
        aadhaarLast4: String(r[3]).replace(/\D/g, '').slice(-4), // only ever the last 4
        phone: String(r[4]),
        dob: dob,
        age: calcAge(dob),
      };
    });
  return { ok: true, members: members };
}

/* ---------- Monthly collection ---------- */

/** Months from COLLECTION_START to COLLECTION_END: [{ key: '2026-12', label: 'Dec 2026' }, ...] */
function collectionMonths() {
  const out = [];
  let y = COLLECTION_START.year, m = COLLECTION_START.month;
  while (y < COLLECTION_END.year || (y === COLLECTION_END.year && m <= COLLECTION_END.month)) {
    out.push({ key: y + '-' + ('0' + m).slice(-2), label: MONTH_NAMES[m - 1] + ' ' + y });
    m++;
    if (m > 12) { m = 1; y++; }
  }
  return out;
}

function columnLetter(n) {
  let s = '';
  while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

function getCollectionSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(COLLECTION_SHEET);
  if (!sheet) sheet = ss.insertSheet(COLLECTION_SHEET);
  if (sheet.getLastRow() === 0) buildCollectionSheet(sheet);
  return sheet;
}

/** Writes headers, the MONTHLY TOTAL row and formatting on an empty tab. */
function buildCollectionSheet(sheet) {
  const months = collectionMonths();
  const headers = [C_ID, C_NAME].concat(months.map(function (m) { return m.label; }), [C_TOTAL]);
  const n = headers.length;
  const firstM = columnLetter(3), lastM = columnLetter(2 + months.length);

  // Plain text, so Sheets doesn't turn "Dec 2026" into a date
  sheet.getRange(1, 1, 1, n).setNumberFormat('@').setValues([headers])
    .setFontWeight('bold').setBackground('#0369a1').setFontColor('#ffffff').setHorizontalAlignment('center');

  const totals = ['', C_TOTAL_ROW];
  months.forEach(function (m, i) {
    const c = columnLetter(3 + i);
    totals.push('=SUM(' + c + C_FIRST_ROW + ':' + c + ')');
  });
  totals.push('=SUM(' + firstM + '2:' + lastM + '2)');
  sheet.getRange(2, 1, 1, n).setValues([totals])
    .setFontWeight('bold').setBackground('#e0f2fe').setFontColor('#082f49');

  sheet.getRange(2, 3, sheet.getMaxRows() - 1, months.length + 1).setNumberFormat('#,##0').setHorizontalAlignment('center');
  sheet.getRange(1, n, sheet.getMaxRows(), 1).setFontWeight('bold');
  sheet.setFrozenRows(2);
  sheet.setFrozenColumns(2);
  sheet.setColumnWidth(1, 110);
  sheet.setColumnWidth(2, 210);
  sheet.setColumnWidths(3, months.length, 90);
  sheet.setColumnWidth(n, 130);
}

/** Finds each column by its header text, so admins can move or add columns in the sheet. */
function collectionLayout(sheet) {
  const lastCol = Math.max(sheet.getLastColumn(), 1);
  const head = sheet.getRange(1, 1, 1, lastCol).getDisplayValues()[0]
    .map(function (h) { return String(h).trim().toLowerCase(); });
  const find = function (label) { return head.indexOf(String(label).toLowerCase()) + 1; };
  const months = collectionMonths()
    .map(function (m) { return { key: m.key, label: m.label, col: find(m.label) }; })
    .filter(function (m) { return m.col > 0; });
  const layout = { idCol: find(C_ID), nameCol: find(C_NAME), totalCol: find(C_TOTAL), months: months, lastCol: lastCol };
  if (!layout.idCol || !layout.nameCol || !months.length) {
    throw new Error('The "' + COLLECTION_SHEET + '" tab is missing its Member ID, Member Name or month headers.');
  }
  return layout;
}

/** Map of Member ID → sheet row in the collection tab. */
function collectionRowIndex(sheet, layout) {
  const index = {};
  const last = sheet.getLastRow();
  if (last < C_FIRST_ROW) return index;
  sheet.getRange(C_FIRST_ROW, layout.idCol, last - C_FIRST_ROW + 1, 1).getValues()
    .forEach(function (r, i) { const id = String(r[0]).trim(); if (id) index[id] = C_FIRST_ROW + i; });
  return index;
}

/** [{ id, name }] from the Members tab. */
function registeredMembers() {
  const sheet = getSheet();
  const last = sheet.getLastRow();
  if (last < 2) return [];
  return sheet.getRange(2, 1, last - 1, 3).getValues()
    .filter(function (r) { return String(r[0]).trim(); })
    .map(function (r) { return { id: String(r[0]).trim(), name: String(r[2]).trim() }; });
}

/**
 * Adds every registered member who has no row yet to the collection tab
 * (and fills in a blank name). Never removes rows: payment records are kept
 * even if a member is deleted. The caller must hold the script lock.
 */
function syncCollections() {
  const sheet = getCollectionSheet();
  const layout = collectionLayout(sheet);
  const index = collectionRowIndex(sheet, layout);
  const members = registeredMembers();

  members.forEach(function (m) {
    const row = index[m.id];
    if (row && m.name && !String(sheet.getRange(row, layout.nameCol).getValue()).trim()) {
      sheet.getRange(row, layout.nameCol).setValue(m.name);
    }
  });

  const missing = members.filter(function (m) { return !index[m.id]; });
  if (!missing.length) return 0;

  const start = Math.max(sheet.getLastRow() + 1, C_FIRST_ROW);
  const firstM = columnLetter(layout.months[0].col);
  const lastM = columnLetter(layout.months[layout.months.length - 1].col);
  const rows = missing.map(function (m, i) {
    const r = new Array(layout.lastCol).fill('');
    r[layout.idCol - 1] = m.id;
    r[layout.nameCol - 1] = m.name;
    if (layout.totalCol) r[layout.totalCol - 1] = '=SUM(' + firstM + (start + i) + ':' + lastM + (start + i) + ')';
    return r;
  });
  sheet.getRange(start, 1, rows.length, layout.lastCol).setValues(rows);
  return missing.length;
}

/** A month cell as the dashboard sees it: a number, null (blank = not paid), or the text typed in the sheet. */
function collectionCell(v) {
  if (v === '' || v === null || v === undefined) return null;
  if (typeof v === 'number') return v;
  if (v instanceof Date) return Utilities.formatDate(v, Session.getScriptTimeZone(), 'dd MMM yyyy');
  const s = String(v).trim();
  if (!s) return null;
  const num = Number(s.replace(/[₹,\s]/g, ''));
  return isNaN(num) ? s : num;
}

/** The whole collection grid for the admin dashboard. Adds new members first. */
function listCollections(key) {
  const denied = checkAdmin(key);
  if (denied) return denied;

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  let sheet, layout, data;
  try {
    syncCollections();
    sheet = getCollectionSheet();
    layout = collectionLayout(sheet);
    const last = sheet.getLastRow();
    data = last >= C_FIRST_ROW ? sheet.getRange(C_FIRST_ROW, 1, last - C_FIRST_ROW + 1, layout.lastCol).getValues() : [];
  } finally {
    lock.releaseLock();
  }

  const active = {};
  registeredMembers().forEach(function (m) { active[m.id] = true; });
  const rows = data
    .filter(function (r) { return String(r[layout.idCol - 1]).trim(); })
    .map(function (r) {
      const id = String(r[layout.idCol - 1]).trim();
      return {
        id: id,
        name: String(r[layout.nameCol - 1]).trim(),
        active: !!active[id],
        values: layout.months.map(function (m) { return collectionCell(r[m.col - 1]); }),
      };
    });
  return {
    ok: true,
    months: layout.months.map(function (m) { return { key: m.key, label: m.label }; }),
    rows: rows,
  };
}

/**
 * Saves amounts from the dashboard. edits = [{ id, month: '2027-01', amount: 50 | null }].
 * null clears the cell (marks the month as not paid).
 */
function saveCollections(key, edits) {
  const denied = checkAdmin(key);
  if (denied) return denied;
  if (!Array.isArray(edits) || !edits.length) return { ok: false, error: 'Nothing to save.' };
  if (edits.length > 2000) return { ok: false, error: 'Too many changes at once.' };

  for (let i = 0; i < edits.length; i++) {
    const a = edits[i].amount;
    if (a !== null && (typeof a !== 'number' || !isFinite(a) || a < 0 || a > MAX_AMOUNT || Math.round(a) !== a)) {
      return { ok: false, error: 'Amounts must be whole rupees between 0 and ' + MAX_AMOUNT + '.' };
    }
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sheet = getCollectionSheet();
    const layout = collectionLayout(sheet);
    const monthCol = {};
    layout.months.forEach(function (m) { monthCol[m.key] = m.col; });
    let index = collectionRowIndex(sheet, layout);

    let synced = false;
    const missing = [];
    let saved = 0;
    edits.forEach(function (e) {
      const id = String(e.id || '').trim();
      const col = monthCol[String(e.month)];
      if (!id || !col) { missing.push(id || '?'); return; }
      if (!index[id] && !synced) { syncCollections(); index = collectionRowIndex(sheet, layout); synced = true; }
      const row = index[id];
      if (!row) { missing.push(id); return; }
      sheet.getRange(row, col).setValue(e.amount === null ? '' : e.amount);
      saved++;
    });
    if (missing.length && !saved) return { ok: false, error: 'Member or month not found in the collection sheet.' };
    return { ok: true, saved: saved, missing: missing };
  } finally {
    lock.releaseLock();
  }
}

/* ---------- Public home page ---------- */

/** Creates a public tab with its headers if it doesn't exist yet. */
function getPublicTab(name) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(name);
  if (!sheet) sheet = ss.insertSheet(name);
  if (sheet.getLastRow() === 0) {
    const headers = PUBLIC_TABS[name];
    sheet.getRange(1, 1, 1, headers.length).setValues([headers])
      .setFontWeight('bold').setBackground('#0369a1').setFontColor('#ffffff');
    sheet.setFrozenRows(1);
    sheet.setColumnWidths(1, headers.length, 140);
    if (headers[0] === 'Date') sheet.getRange(2, 1, sheet.getMaxRows() - 1, 1).setNumberFormat('yyyy-mm-dd');
    if (name === 'News') sheet.setColumnWidth(3, 420);
  }
  return sheet;
}

/** Rows of a public tab as objects keyed by header, e.g. { date, time, opponent, ... }. */
function readPublicTab(name, limit) {
  const sheet = getPublicTab(name);
  const last = sheet.getLastRow();
  if (last < 2) return [];
  const headers = PUBLIC_TABS[name];
  const keys = headers.map(function (h) { return h.toLowerCase().replace(/[^a-z]+(.)/g, function (_, c) { return c.toUpperCase(); }); });
  const range = sheet.getRange(2, 1, Math.min(last - 1, limit || 200), headers.length);
  const values = range.getValues();
  const shown = range.getDisplayValues();
  const tz = Session.getScriptTimeZone();
  return values
    .map(function (row, i) {
      const o = {};
      keys.forEach(function (k, j) {
        const v = row[j];
        if (k === 'date' && v instanceof Date) o[k] = Utilities.formatDate(v, tz, 'yyyy-MM-dd');
        else if (k === 'time' && v instanceof Date) o[k] = Utilities.formatDate(v, tz, 'HH:mm');
        else o[k] = String(shown[i][j]).trim();
      });
      return o;
    })
    .filter(function (o) { return Object.keys(o).some(function (k) { return o[k]; }); });
}

/** Creates the Season tab (filled with the starting values) if it doesn't exist yet. */
function getSeasonTab() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(SEASON_SHEET);
  if (!sheet) sheet = ss.insertSheet(SEASON_SHEET);
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, 2).setValues([['Stat', 'Value']])
      .setFontWeight('bold').setBackground('#0369a1').setFontColor('#ffffff');
    sheet.setFrozenRows(1);
    sheet.getRange(2, 1, SEASON_STATS.length, 2).setValues(SEASON_STATS.map(function (s) { return [s[0], s[2]]; }));
    sheet.getRange(2, 1, SEASON_STATS.length, 1).setFontWeight('bold');
    sheet.getRange(2, 2, SEASON_STATS.length, 1).setNumberFormat('@').setHorizontalAlignment('left');
    sheet.setColumnWidths(1, 2, 160);
    sheet.getRange(SEASON_STATS.length + 3, 1)
      .setValue('Form: results oldest to newest, e.g. W W W W L (last = latest game). Leave a value blank to work it out from the Fixtures tab.')
      .setFontStyle('italic').setFontColor('#64748b');
  }
  return sheet;
}

/** The Season tab as { played: '5', ..., form: 'W W W W L' }, only the values that are filled in. */
function readSeason() {
  const sheet = getSeasonTab();
  const last = sheet.getLastRow();
  if (last < 2) return {};
  const byLabel = {};
  SEASON_STATS.forEach(function (s) { byLabel[s[0].toLowerCase()] = s[1]; });
  const out = {};
  sheet.getRange(2, 1, last - 1, 2).getDisplayValues().forEach(function (r) {
    const key = byLabel[String(r[0]).trim().toLowerCase()];
    const value = String(r[1]).trim();
    if (key && value) out[key] = value;
  });
  return out;
}

/**
 * Everything the public home page shows: members' names only (never IDs, phones or Aadhaar),
 * plus the Fixtures, News and Training tabs. Cached for a minute so busy days stay fast.
 */
function publicHome() {
  const cache = CacheService.getScriptCache();
  const hit = cache.get(HOME_CACHE_KEY);
  if (hit) return JSON.parse(hit);

  const sheet = getSheet();
  const last = sheet.getLastRow();
  const rows = last >= 2 ? sheet.getRange(2, 1, last - 1, 3).getValues() : [];
  const now = new Date();
  let newThisMonth = 0;
  const names = [];
  rows.forEach(function (r) {
    if (!String(r[0]).trim() || !String(r[2]).trim()) return;
    names.push(String(r[2]).trim());
    const d = r[1] instanceof Date ? r[1] : new Date(r[1]);
    if (!isNaN(d) && d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear()) newThisMonth++;
  });
  names.sort(function (a, b) { return a.localeCompare(b); });

  const out = {
    ok: true,
    members: names,
    newThisMonth: newThisMonth,
    fixtures: readPublicTab('Fixtures', 200),
    news: readPublicTab('News', 50),
    training: readPublicTab('Training', 30),
    season: readSeason(),
    updatedAt: now.toISOString(),
  };
  try { cache.put(HOME_CACHE_KEY, JSON.stringify(out), HOME_CACHE_SECONDS); } catch (e) { /* too big to cache: fine */ }
  return out;
}

function clearHomeCache() {
  try { CacheService.getScriptCache().remove(HOME_CACHE_KEY); } catch (e) {}
}

/* ---------- Aadhaar protection ---------- */

/** HMAC-SHA256 of the Aadhaar number with the secret key, as hex. Null if the secret is missing. */
function aadhaarFingerprint(aadhaar) {
  const secret = PropertiesService.getScriptProperties().getProperty('AADHAAR_SECRET');
  if (!secret) return null;
  const bytes = Utilities.computeHmacSha256Signature(aadhaar, secret);
  return bytes.map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}

function notSetUp() {
  return { ok: false, error: 'Registration is not set up yet. Please contact the club.' };
}

/** Counts live lookups per minute, for all visitors together. */
function allowCheck() {
  const cache = CacheService.getScriptCache();
  const k = 'checks_' + Math.floor(Date.now() / 60000);
  const n = Number(cache.get(k) || 0) + 1;
  cache.put(k, String(n), 120);
  return n <= CHECK_LIMIT_PER_MINUTE;
}

/** Creates AADHAAR_SECRET if it doesn't exist. Never replaces an existing one. */
function ensureAadhaarSecret() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('AADHAAR_SECRET')) return false;
  props.setProperty('AADHAAR_SECRET', Utilities.getUuid() + Utilities.getUuid());
  return true;
}

/**
 * Converts old rows that still hold the full Aadhaar number:
 * writes the fingerprint, then replaces the number with its last 4 digits.
 * Safe to run more than once.
 */
function migrateAadhaar() {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sheet = getSheet();
    sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS])
      .setFontWeight('bold').setBackground('#4f46e5').setFontColor('#ffffff');
    const last = sheet.getLastRow();
    if (last < 2) return 0;
    const range = sheet.getRange(2, COL_LAST4, last - 1, COL_FINGERPRINT - COL_LAST4 + 1);
    const rows = range.getValues();
    const iFp = COL_FINGERPRINT - COL_LAST4;
    let converted = 0;
    rows.forEach(function (r) {
      const digits = String(r[0]).replace(/\D/g, '');
      if (digits.length !== 12) return; // already converted (or empty)
      const fp = aadhaarFingerprint(digits);
      if (!fp) throw new Error('AADHAAR_SECRET is missing.');
      r[iFp] = "'" + fp;
      r[0] = "'" + digits.slice(-4);
      converted++;
    });
    if (converted) range.setValues(rows);
    return converted;
  } finally {
    lock.releaseLock();
  }
}

/* ---------- Helpers ---------- */
function getSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) sheet = ss.insertSheet(SHEET_NAME);
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(HEADERS);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, HEADERS.length)
      .setFontWeight('bold').setBackground('#4f46e5').setFontColor('#ffffff');
    sheet.setColumnWidths(1, HEADERS.length, 150);
  }
  return sheet;
}

function calcAge(dobStr) {
  const p = String(dobStr).split('-').map(Number);
  if (p.length !== 3 || p.some(isNaN)) return NaN;
  const now = new Date();
  let age = now.getFullYear() - p[0];
  const m = now.getMonth() + 1 - p[1];
  if (m < 0 || (m === 0 && now.getDate() < p[2])) age--;
  return age;
}

const VD = [[0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],[5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]];
const VP = [[0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],[9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]];
function isValidAadhaar(num) {
  if (!/^[2-9]\d{11}$/.test(num)) return false;
  let c = 0;
  const d = num.split('').reverse().map(Number);
  for (let i = 0; i < d.length; i++) c = VD[c][VP[i % 8][d[i]]];
  return c === 0;
}

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/* ---------- Run these from the editor ---------- */

/**
 * Run once after pasting this code (safe to run again):
 * creates the sheet, creates AADHAAR_SECRET if missing, and converts old rows.
 */
function setup() {
  getSheet();
  const created = ensureAadhaarSecret();
  const converted = migrateAadhaar();
  Logger.log((created ? 'Created AADHAAR_SECRET (never delete or change it). ' : 'AADHAAR_SECRET already set. ') +
    'Converted ' + converted + ' old row(s) to last 4 digits + fingerprint.');

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const added = syncCollections();
    Logger.log('"' + COLLECTION_SHEET + '" tab ready. Added ' + added + ' member(s) to it.');
  } finally {
    lock.releaseLock();
  }

  Object.keys(PUBLIC_TABS).forEach(getPublicTab);
  getSeasonTab();
  clearHomeCache();
  Logger.log('Home page tabs ready: ' + Object.keys(PUBLIC_TABS).concat(SEASON_SHEET).join(', ') + '. Fill them in to show fixtures, news, training and the season record.');
  if (!PropertiesService.getScriptProperties().getProperty('ADMIN_KEY')) {
    Logger.log('Now set ADMIN_KEY in Project Settings → Script Properties.');
  }
}

/** If admin login got locked by wrong keys, run this to unlock it straight away. */
function unlockAdmin() {
  CacheService.getScriptCache().remove('admin_fails');
  Logger.log('Admin login unlocked.');
}
