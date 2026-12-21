# KAASC Keezhillam — Member Registration

A simple club registration website (HTML, CSS, JS) with an admin dashboard.
There's no database: every registration is saved straight into **Google Sheets** through a free Google Apps Script.

| File | What it is |
|---|---|
| `index.html`, `landing.js` | Welcome page (share this link): crest, **Enter club home** and **Become a member**, theme switch and admin lock icon |
| `home.html`, `home.css`, `home.js` | Club home page: next match and countdown, fixtures and results, squad (names only), training, news, and **Become a member**. `home.css` styles the welcome page too |
| `theme.js` | Light/dark switch shared by the welcome and home pages (dark by default, choice remembered) |
| `manifest.webmanifest`, `icons/` | App name, colours and home-screen icons, so phones can install the site as an app |
| `sw.js`, `pwa.js`, `offline.html` | Offline helper (service worker), the **Install app** button, and the page shown when there's no internet |
| `register.html` | Registration form (Name, Phone, Date of Birth). Each mobile number can register once. Opens only from the home page |
| `bg.jpeg` | Welcome background photo |
| `kassclogo.png` | Original club crest (full size) |
| `kassclogo-web.png` | Crest cropped and resized for the website (this is what the pages load) |
| `admin.html` | Admin dashboard: members (stats, search, sort, filter, CSV export), monthly collection, club fund, carol collection and gallery |
| `collection.js` | Monthly collection tab of the dashboard (reads and edits the "Monthly Collection" sheet) |
| `fund.js` | Club fund tab of the dashboard: balance, income and expenses (reads and edits the "Club Fund" sheet) |
| `carol.js` | Carol tab of the dashboard: each day's carol collections and expenses, and the balance (reads and edits the "Carol Collection" sheet) |
| `gallery-admin.js` | Gallery tab of the dashboard: upload, caption, star for the slideshow, delete photos |
| `gallery-home.js` | Home page photos: hero slideshow, Gallery section and the full-screen photo viewer |
| `config.js` | **The only file you need to edit** |
| `google-apps-script/Code.gs` | Backend code you paste into Google Sheets |

Until you connect Google Sheets the site runs in **demo mode**, where data is saved only in your browser. The admin key is set in `config.js` as `DEMO_ADMIN_KEY`.

---

## Connect Google Sheets (about 5 minutes)

### 1. Create the sheet
1. Go to <https://sheets.new> and name it, for example **KAASC Members**.
2. Copy the sheet's URL from the address bar. You'll paste it into `config.js` later as `SHEET_URL`.

### 2. Add the script
1. In the sheet, open **Extensions → Apps Script**.
2. Delete the code that's there, paste everything from `google-apps-script/Code.gs`, and click **Save**.
3. Pick `setup` in the function dropdown and click **Run**. Allow the permissions when asked.
   (If you see "Google hasn't verified this app", click *Advanced → Go to project*. It's your own script.)
   A **Members** tab with headers appears in your sheet.
4. Click **Project Settings** (gear icon) → **Script Properties** → **Add script property**:
   - Property: `ADMIN_KEY`
   - Value: your secret admin key. This is your dashboard password. Never write it in any file in this project.
   - Click **Save script properties**.

### 3. Deploy as a web app
1. Click **Deploy → New deployment**, click the gear icon, and choose **Web app**.
2. Set **Execute as:** *Me*, and **Who has access:** *Anyone*.
3. Click **Deploy** and copy the **Web app URL** (it ends in `/exec`).

### 4. Update `config.js`
```js
SCRIPT_URL: "https://script.google.com/macros/s/XXXXXXXX/exec",
SHEET_URL:  "https://docs.google.com/spreadsheets/d/XXXXXXXX/edit",
```
That's it. New registrations now show up in the sheet, and `admin.html` reads them from there using your `ADMIN_KEY`.

> **If you change `Code.gs` later:** go to **Deploy → Manage deployments → Edit → Version: New version → Deploy**. The URL stays the same.

### Updating the script (for example, to switch on deleting members)
1. Open your sheet → **Extensions → Apps Script**.
2. Select all the code in the editor, delete it, paste the new `google-apps-script/Code.gs`, and click **Save**.
3. Pick `setup` in the function dropdown and click **Run**. It's safe to run every time you update.
   On a sheet from before Aadhaar was removed, it deletes the old Aadhaar columns and `AADHAAR_SECRET`.
   The log at the bottom says how many columns it removed.
4. **Deploy → Manage deployments** → click the ✏️ pencil → **Version: New version** → **Deploy**.
   Don't choose "New deployment": that creates a different URL.

## Deleting a member
In the admin dashboard, tap the 🗑 bin icon on a member and confirm. Their row is **permanently removed** from the Google Sheet.
If you see "Delete isn't switched on yet", Apps Script is still running the old code. Follow "Updating the script" above.
Their payments stay in the **Monthly Collection** tab (marked "Removed member" in the dashboard), so money records are never lost.

## Monthly collection (Dec 2026 – Dec 2027)
The Google Sheet has a second tab, **Monthly Collection**:

| Member ID | Member Name | Dec 2026 | Jan 2027 | … | Dec 2027 | Total Collected |
|---|---|---|---|---|---|---|
| MONTHLY TOTAL | | *sum* | *sum* | | *sum* | *grand total* |
| KAASC-0001 | … | 50 | | | | *sum of the row* |

- **Every registered member is listed automatically.** New registrations are added the moment they sign up.
- **Blank cell = not paid yet.** Enter the amount in whole rupees (e.g. `50`). Totals are formulas, so don't type in the MONTHLY TOTAL row or the Total Collected column.
- **Edit in either place.** In the dashboard, open **Monthly collection**: pick a month, tap **Paid ₹50** (or type any amount), or use **Full sheet** to edit every month like a spreadsheet. Changes save straight to the Google Sheet. Edits made directly in the sheet show up in the dashboard within 20 seconds.
- **See who's pending.** The month view shows the month's total, how many paid, and who is pending. **Copy pending list** copies their names and phone numbers for a WhatsApp reminder. **Mark all pending paid** fills one amount for everyone still pending (or only those matching your search).
- The default amount for the **Paid** buttons is `MONTHLY_AMOUNT` in `config.js` (₹50). The button uses a member's last amount if they've paid before.
- Don't rename the header row in that tab: the website finds the columns by their names. You can add extra columns (e.g. Notes) and the website will leave them alone.

**Turning it on:** follow "Updating the script" above (paste the new `Code.gs`, run `setup`, deploy a new version).
`setup` creates the tab and adds everyone who has already registered.

## Club fund (income, expenses, balance)
The **Club fund** tab of the dashboard shows how much money the club has, where it came from and where it went.

- **Club balance** at the top is all income minus all expenses, for all time.
- **Showing** picks a period (all time, a year or a month). Income, expenses, the breakdowns and the list follow it.
- **Income by type** and **Expenses by type** show each type's total and share. Tap a type to list only its entries.
- **Add income** / **Add expense**: enter the amount, pick the type, the date and an optional note. Tap an entry to edit or delete it.
- **Monthly collection money is added automatically**, one line per month, from the Monthly Collection tab (marked *Auto*). Don't add it again by hand.
- **Carol money is added automatically too**, from the Carol tab: a *Carol collection* income line and a *Carol expenses* line per month (marked *Auto*). Tap one to open the Carol tab.
- To record money the club already had before you started, add income of type **Opening balance**.
- **Export CSV** downloads the entries for the period shown, with totals and the balance.

Entries are saved in a **Club Fund** tab of the Google Sheet (Entry ID, Date, Type, Category, Note, Amount, Added On).
You can also type rows there directly: Type must be `Income` or `Expense`, and the Entry ID is filled in for you.
The types offered in the dashboard are `FUND_INCOME_TYPES` and `FUND_EXPENSE_TYPES` in `config.js`; change them freely.

**Turning it on:** follow "Updating the script" above (paste the new `Code.gs`, run `setup`, deploy a new version).
Until then the tab says the script needs updating.

## Carol collection (Christmas carol money)
The **Carol** tab of the dashboard records the money collected and spent on each day of the Christmas carol.

- **Carol balance** at the top is everything collected minus everything spent in the season shown.
- **Showing** picks the season: *Christmas 2026* covers November 2026 to February 2027. Pick *All seasons* to see every year together.
- **Days out**, **Average a day** and **Best day** sum up the collection days.
- **Collected by area** and **Expenses by type**: tap one to list only its entries.
- **Day by day**: one card per day, newest first, with that day's collections and expenses, the day's net, and the balance after that day.
- **Add collection**: amount, date, optional area or ward (areas used before are suggested) and a note.
- **Add expense**: amount, date, type of expense and a note. Tap any entry to edit or delete it.
- **Export CSV** downloads every entry for the season, the totals, and a day-by-day summary.
- The totals show in the **Club fund** by themselves, so never add carol money there as well.

Entries are saved in a **Carol Collection** tab of the Google Sheet (Entry ID, Date, Type, Category, Note, Amount, Added On).
You can also type rows there directly: Type must be `Collection` or `Expense`; Category is the area for a collection and the type for an expense.
The expense types offered are `CAROL_EXPENSE_TYPES` in `config.js`; change them freely.

**Turning it on:** follow "Updating the script" above (paste the new `Code.gs`, run `setup`, deploy a new version).
Until then the tab says the script needs updating.

## Photo gallery and hero slideshow
Admins upload team and event photos from the **Gallery** tab of the dashboard. They appear on the home page straight away.

- **Add photos:** drop photos on the box (or tap it to pick from the phone), choose an **album or event** (e.g. *Matches*, *Keezhillam Cup 2026*), add a caption if you like, and tap **Upload**. Many photos can go in one batch.
- Photos are **shrunk in the browser before uploading** (2000 px on the longest side, JPEG), so a 10 MB phone photo uploads as about 0.5–1 MB.
- **Slideshow:** tick *Slideshow* when uploading, or tap the ★ on a photo later. Starred photos play at the top of the home page with a slow zoom and crossfade (the 8 newest). With no starred photos, the hero keeps `bg.jpeg`.
- **Edit or delete:** tap a photo to change its caption or album, or to delete it (tap delete twice). Deleting moves the file to the Drive bin.
- The home page **Gallery** section appears once there is at least one photo: album filters, a tiled grid with hover effects, and a full-screen viewer (arrows, keyboard, swipe on phones, swipe down to close).
- The albums offered when uploading are `GALLERY_ALBUMS` in `config.js`. You can type any other name too.

Where photos are kept: a **KAASC Gallery** folder in the Google Drive of the account that owns the script, shared as *anyone with the link can view* (so the website can show them), and a **Gallery** tab in the sheet (Photo ID, Drive File ID, Album, Caption, Show in Hero, Width, Height, Added On). You can change the album, caption or Show in Hero there too; changes show on the website within a minute.

**Turning it on:** follow "Updating the script" above (paste the new `Code.gs`, run `setup`, deploy a new version).
This time Google asks for **one more permission: Google Drive**, which is needed to save the photos. Allow it.
`setup` creates the Gallery tab and the Drive folder, and the log shows the folder link. Until the script is updated, the tab says it needs updating.

---

## Club home page (fixtures, news, training)
`home.html` is the public club page. Everything on it comes from the Google Sheet, so you update it there; no code changes needed.
`setup` creates three tabs with the right headers. Add one row per item:

| Tab | Columns | Shown as |
|---|---|---|
| **Fixtures** | Date, Time, Opponent, Competition, Venue, Home or Away, Our Score, Their Score, Notes | Upcoming matches (no score yet) with a countdown to the next one. Fill in both scores after the match and it moves to **Results**, the season record and the form guide |
| **News** | Date, Title, Message | Announcements, newest first. Posts from the last 7 days get a "New" badge |
| **Training** | Day, Time, Place, Notes | Weekly schedule. Today's session is highlighted |
| **Season** | Stat, Value (Played, Won, Drawn, Lost, Goals For, Goals Against, Form) | The season record and form guide. A filled value overrides the figure worked out from Fixtures; leave it blank to use Fixtures. Form is oldest to newest, e.g. `W W W W L` (the last letter is the latest game, shown ringed on the right). `setup` creates it already filled in |

- Dates: `2026-12-20` or `20/12/2026`. Times: `16:30` or `4:30 PM`. Home or Away: `Home` or `Away`.
- The **squad** list shows members' **names only**. Member IDs and phone numbers are never sent to the home page.
- Changes in the sheet show on the home page within about a minute. New registrations show straight away.
- **Registration opens only from the home page**: anyone who opens `register.html` directly is sent to the home page first.

**Turning it on:** follow "Updating the script" above (paste the new `Code.gs`, run `setup`, deploy a new version). Until then the home page shows "coming soon" messages.

## Install as a phone app
The site can be installed like an app: it gets the club crest as its icon and opens full screen, without the browser's address bar.

- **Android (Chrome):** open the site and tap **Install app** on the welcome page, or use the menu (⋮) → **Add to Home screen**.
- **iPhone (Safari):** open the site, tap **Share**, then **Add to Home Screen**. Tapping **Install app** shows the same steps.
  In other iPhone browsers, the button tells them to open the page in Safari first.

How it behaves:
- The app is the live website: when you push an update to Vercel, everyone gets it the next time they open the app online.
- Public pages, styles, scripts, the crest and the photo are saved on the phone, so the app opens quickly and still shows the
  last version of the home page without internet. Registering, admin and live data always need the internet.
- **Member data is never saved by the app.** Requests to Google Apps Script always go to the network, and the admin dashboard is never stored.
- After a big change to the pages, open `sw.js` and change `VERSION` (for example `kaasc-v1` → `kaasc-v2`). Phones then throw away their old saved copies.
- The **Install app** button only shows on phones and browsers that can install the site, and not when it's already open as the app.
- Installing needs `https`, which Vercel provides. It won't work from a double-clicked `index.html`.

To list it in the **Google Play Store** later, give your Vercel link to <https://www.pwabuilder.com> and follow its Android steps (Google charges a one-time $25 developer fee).

## Hosting on Vercel

> **Connect Google Sheets first** (steps above, with `SCRIPT_URL` filled in `config.js`).
> If you deploy in demo mode, every registration is saved only on that member's own phone, and you will never see it.

This is a plain static site, so there's nothing to build. Vercel serves the files as they are.

**Option A: GitHub + Vercel (redeploys automatically when you push)**
1. Create a GitHub repository (**private** is best) and upload this folder.
2. On <https://vercel.com/new>, import the repository.
3. Set **Framework Preset:** *Other*. Leave **Build Command** and **Output Directory** empty, then click **Deploy**.

**Option B: Vercel CLI (deploy straight from this folder)**
```bash
npx vercel --prod
```
The first time, it asks you to log in and confirm the project settings. Accept the defaults.

Your link will look like `https://your-project.vercel.app`. Share that link: it opens the welcome page.
You can add your own domain later under **Project → Settings → Domains**.

What the Vercel files do:
- `vercel.json` adds security headers, hides the admin page from Google search, caches the photo and logo so the site loads faster on repeat visits, and makes sure phones always check for a new `sw.js`.
- `.vercelignore` keeps files that aren't part of the site out of the upload (`bg.html`, `bg_files/`, `google-apps-script/`, the full-size logo).
- `.gitignore` keeps the same junk files out of GitHub.

**After changing `config.js` or any page**, redeploy: push to GitHub (Option A) or run the command again (Option B).

To test locally, open the folder with any static server (for example `npx http-server`). Double-clicking `index.html` also works for a quick look.

## Privacy and security notes
- The site collects **no Aadhaar data**: only name, mobile number and date of birth.
- The admin key is checked **on Google's server**, never in the website code, so viewing the page source doesn't reveal it.
- Keep the Google Sheet **private**. Don't share it with "Anyone with the link".
- **Each mobile number can register only once.** The check runs on Google's server when **Register** is pressed,
  so two family members sharing one phone can't both register. Members who were already in the sheet stay, even if they share a number.
- The form filters spam bots with a hidden honeypot field.
- After 5 wrong admin keys, admin login is locked for 15 minutes for everyone.
  To unlock straight away, run `unlockAdmin` from the Apps Script editor.
- **Gallery photos are public.** Anyone visiting the home page can see and save them. Only upload photos the people in them are happy to share,
  ask a parent before posting photos of children, and don't put children's full names in captions. Only admins can upload, edit or delete photos.

## Removing Aadhaar from an existing sheet
Older versions of this site stored the last 4 Aadhaar digits and a fingerprint of the number.
Follow "Updating the script" above: running `setup` **permanently deletes** the Aadhaar columns
from the Members tab and removes `AADHAAR_SECRET` from Script Properties.

Old Aadhaar digits can still be found in places the script can't clean:
- **File → Version history** in the sheet. Google doesn't let you delete history. To get rid of it,
  use **File → Make a copy** (the copy has no history), paste the script into the copy, deploy it,
  update `SCRIPT_URL` and `SHEET_URL` in `config.js`, then delete the old sheet.
- CSV files downloaded before the change. Delete them.
