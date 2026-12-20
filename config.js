/* ============================================================
   CLUB CONFIGURATION — this is the only file you need to edit
   ============================================================ */
const CONFIG = {
  // Name shown across the site
  CLUB_NAME: "KAASC Keezhillam",

  // Short code used in member IDs (KAASC-0001). Keep it the same as ID_PREFIX in Code.gs
  ID_PREFIX: "KAASC",
  CLUB_TAGLINE: "Join our community of members",

  // Paste your Google Apps Script Web App URL here (see README.md, step 3).
  // Leave it empty to run in DEMO mode (data is kept only in this browser).
  SCRIPT_URL: "https://script.google.com/macros/s/AKfycbwDgS3H3U3c3nLryzASjwQwz5SrOEZyX6wvuQjelNVvfnXSRp4WN_ukS95_WluKNz1i/exec",

  // Monthly collection: the amount the "Mark paid" buttons fill in (₹).
  // Any other amount can still be typed for each member.
  MONTHLY_AMOUNT: 50,

  // Club fund (admin dashboard): the types offered when adding income or an expense.
  // Add, remove or rename freely. Monthly collection income is counted automatically, so it isn't listed.
  FUND_INCOME_TYPES: ["Carol", "Sponsorship", "Donation", "Tournament prize", "Opening balance", "Other income"],
  FUND_EXPENSE_TYPES: ["Jersey & kit", "Equipment", "Tournament fees", "Ground rent", "Travel",
    "Food & refreshments", "Events & celebrations", "Medical & first aid", "Other expense"],

  // Photo gallery: albums offered when uploading (admins can also type a new one).
  GALLERY_ALBUMS: ["Team", "Matches", "Training", "Celebrations", "Christmas Carol"],

  // Christmas look on the welcome page (snow, lights, Santa hat, greeting).
  // "auto" = on from 1 December to 6 January, true = always on, false = off.
  CHRISTMAS_THEME: "auto",

  // Optional: link to your Google Sheet, shown as a button in the admin dashboard
  SHEET_URL: "https://docs.google.com/spreadsheets/d/1k3YcJZ8ZcghMXN4sTlR1lvsWYGVTRVUmTOIF22CeaMs/edit",

  // DEMO mode only (when SCRIPT_URL is empty). Not used in live mode:
  // the real admin key is ADMIN_KEY in Apps Script → Project Settings → Script Properties.
  // Left blank on purpose so the key is never visible in the public website code.
  DEMO_ADMIN_KEY: "",
};
