# ACL Picnic

A lightweight picnic / annual get-together (bonbhojon) list manager with a public
shareable view with a unique SEO URL per picnic, a username/password-protected admin dashboard, an employee directory,
Excel import/export with preview, PDF printing, and per-event custom reminders.

**Live demo:** _Coming soon — link will be added after deployment._
<!-- TODO: replace with the deployed URL, e.g. https://acl-picnic.vercel.app -->

## Features

- **Public view (no login)** — anyone with the link can see upcoming picnics as
  cards sorted by date: main poster image (with an image-count badge when a
  picnic has several images), association, event name, date with
  weekday (Bengali), time, venue, address, chief guest, attendees
  (name + designation + mobile), and notes. Events without a fixed date show
  "তারিখ দেওয়া হয়নি" (date not set yet). Includes live search and a
  print-friendly **PDF** export.
- **Public picnic calendar (no login)** — a Bengali month calendar at the
  top of the home page, visible to everyone. Picnic dates are green with
  a dot (and a count badge when several share a day), today is ringed,
  past picnics are muted. Previous/next month and "আজ" (today) buttons;
  it opens on the current month, or jumps to the nearest upcoming
  picnic's month when this month has none left. Clicking a date shows
  that day's picnic(s) below — poster thumbnail, association, event,
  date/time, venue, who is going — with a "বিস্তারিত দেখুন" link to the
  picnic's `/picnic/<slug>` page. Dateless picnics stay in the card
  list below the calendar.
- **Unique SEO URL per picnic** — every event gets its own shareable page,
  e.g. `/picnic/narayanganj-electric-annual-picnic-2027`, server-rendered
  with title, meta description, Open Graph poster image, canonical URL and
  Event structured data, so search engines and social shares preview it
  correctly. Includes a share/copy-link button and an image gallery
  (thumbnails, lightbox with prev/next, keyboard arrows, mobile swipe);
  the first image is the main poster used for the card and share preview.
- **Admin dashboard (`/dashboard`, login at `/login`)** — username +
  password login, then add, edit, and delete picnics one by one.
  Every dashboard section has its own URL: `/dashboard` (overview with
  summary counts), `/dashboard/picnics`, `/dashboard/employees`,
  `/dashboard/subscribers`, `/dashboard/inbox`, `/dashboard/excel`, and `/dashboard/telegram`. Direct visits and
  refreshes work on each URL, browser back/forward works, and opening
  one while signed out returns you to that same page after login.
  Undated picnics are pinned to the top with a "তারিখ দিতে হবে" (date needed)
  marker so nothing is forgotten. Multiple images can be added per picnic
  by link or by uploading several files at once (stored on ImgBB), with
  thumbnail previews and up/down reordering — the first is the main image. The date is optional, so an event can be listed
  before its date is final.
- **Custom reminders per picnic** — each event carries its own reminder list
  (days before + time), e.g. 5 days before, 2 days before, and on the day,
  depending on importance. Default: 2 days before at 09:00 and on the day at
  07:00.
- **Employee panel** — a reusable directory (code, name, mobile, designation).
  Attendees for a picnic are picked from this list with a searchable checkbox
  picker, so nobody is typed twice.
- **Excel import / export** — bulk update from a workbook with `Picnics` and
  `Employees` sheets, with a preview step before anything is written
  (see [Excel format](#excel-format)).
- **Temporary by design** — one small Vercel project and one separate MongoDB
  database; when the picnic season ends, both can be deleted cleanly.

## Tech stack

| Layer | Choice |
|---|---|
| Frontend | Vanilla HTML / CSS / JavaScript (no framework, no build step) |
| Backend | Vercel serverless function (`api/index.js`) |
| Database | MongoDB (official `mongodb` driver — the only dependency) |
| Excel | [SheetJS](https://sheetjs.com/) in the browser (CDN) |
| Image hosting | ImgBB (optional, for poster uploads) |
| Hosting | Vercel |

## Architecture

```
public/            Static frontend (public view + admin panel, single page)
  index.html       Page shell
  app.js           UI logic, Excel import preview, PDF print view
  logic.js         Pure helpers (reminder parsing, import merge rules) — unit-testable
  styles.css       Styling incl. print stylesheet for PDF export
api/index.js       Serverless API: public GET list; admin-only mutations
api/picnic.js      Server-rendered /picnic/<slug> detail page with SEO meta
docs/              Sample import workbook and notes
vercel.json        Rewrites /picnic/<slug>, /login, /dashboard, /dashboard/<section>, /api/*
```

- **Public view** (`/`) reads `GET /api/picnics` — no authentication.
- **Picnic pages** live at `/picnic/<slug>`; the slug is stored per picnic,
  validated (`a-z0-9-`), unique, editable in the dashboard and in Excel,
  and auto-generated from code + date when left blank.
- **Login** is at `/login` (username from `ADMIN_USERNAME`, default `admin`;
  password from `ADMIN_PASSWORD`); **dashboard** sections live at
  `/dashboard` (overview), `/dashboard/picnics`, `/dashboard/employees`,
  `/dashboard/subscribers`, `/dashboard/inbox`, `/dashboard/excel` and `/dashboard/telegram`. Opening any of them
  while signed out redirects to `/login?next=<that page>` and returns
  there after login. Unknown dashboard sub-paths fall back to
  `/dashboard`.
- **Admin dashboard** logs in with username + password; the server issues an HMAC-signed,
  `httpOnly` session cookie. Every mutation is verified server-side.
- **Employee panel** is part of the admin UI; picnic attendees reference
  employee codes, and the public view resolves them to name/designation/mobile.
- **Excel import/export** runs mostly in the browser: the workbook is parsed
  and previewed client-side, then confirmed rows are sent to the API for a
  bulk upsert keyed by `Code`.
- **PDF export** uses a dedicated print stylesheet (`window.print()`), so the
  list can be saved or printed as a clean document.
- **Reminders** are stored per picnic in the database and travel with the
  Excel export. **Telegram reminders** are sent as **private messages to
  the picnic's attendees only** by @aclelectrical_bot, so nobody else is
  disturbed. Each employee connects once, in either of two ways:
  (1) a personal link (`https://t.me/aclelectrical_bot?start=<employeeCode>`,
  copy buttons in Dashboard → Employee List), or (2) opening
  @aclelectrical_bot, pressing Start and sharing their own mobile number
  via the bot's contact button — the webhook matches the number against
  the employee list (own number only; no match or multiple matches are
  refused with a Bengali reply) and confirms the connection. Both hit
  `/api/telegram-webhook` (protected by `TELEGRAM_WEBHOOK_SECRET`), which
  stores that employee's chat ID. The dashboard can copy a ready-to-forward
  Bengali instruction message for the mobile-share method. Vercel Cron calls
  `/api/telegram-reminders` (protected by `CRON_SECRET`) every hour
  (24 daily cron jobs, one per UTC hour), due reminders are
  selected from each picnic's reminder settings (default 2 days before
  09:00 and picnic day 07:00; any custom per-picnic reminder time, e.g.
  17:00, is honored at the first hourly check at/after that time on the
  reminder day),
  attendees who have not connected Telegram are skipped and reported,
  and a `reminderLog` collection guarantees each reminder is sent only
  once per employee. The inbox admin (selected in Dashboard → Inbox)
  also receives **every** picnic's reminder, attendee or not, deduped
  under its own admin key — if the admin is a connected attendee of
  that picnic, only one copy is sent in total. When the picnic has a poster, the reminder is a
  single `sendPhoto` message: poster picture with a caption holding
  the event details, the attendee list (name + phone number, no
  designation), and the `/picnic/<slug>` URL, trimmed to Telegram's
  1024-character caption limit ("+আরও X জন" when the list is long).
  No poster, or a failed photo send, falls back to a plain text
  message so the reminder is never lost; the cron result reports
  `sentPhoto` / `sentText` / `photoFallbacks` counts. Dashboard test
  messages demonstrate the poster reminder using the next upcoming
  picnic that has a poster. Sending a copy to the employee group is available
  as a dashboard toggle, **off by default**. Dashboard → Telegram
  Reminder shows configuration status, activates the webhook, sends
  private/group test messages, lists upcoming attendees who are not
  connected, and finds the group Chat ID (the finder stops working once
  the webhook is set — that is expected). Note: each Vercel Hobby cron job
  runs at most once daily and fires within its scheduled hour, so with one
  job per hour a reminder message can arrive up to about an hour after the
  set time; the `reminderLog` dedupe prevents repeats at later checks.
- **Public subscribers & notices:** the bot is not only for picnics.
  Anyone who writes anything to the bot (any text, media or command,
  not only Start) registers immediately as a subscriber with
  their Telegram username/display name — no approval, and name/mobile
  are optional profile extras they can add later from the bot's buttons
  (✍️ নাম দিন / 📱 Mobile Number Share করুন). Employees who connect are
  marked with their employee code, but picnic reminders still go only
  to selected employee attendees. Dashboard → Subscriber
  (`/dashboard/subscribers`) lists subscribers (search, joined date,
  status, Excel export) and sends a notice to a single person, multiple
  selected people, or everyone at once (bulk), with audience choice
  Subscriber / connected Employee / Both (deduplicated by chat ID),
  a confirmation modal with recipient count and preview, sent/failed
  report, blocked marking when Telegram returns 403, and a recent
  notice history (`noticeLog`). Subscribers are admin-only and never
  appear in the public API. A subscriber who is actually an employee
  can be linked manually from the Subscriber page ("Employee connect
  করুন" → searchable employee picker → confirmation modal): replace
  (employee already connected to another Telegram) and move
  (subscriber already linked to another employee) conflicts and a
  mobile-number mismatch are warned about before confirming, and the
  link can be removed again ("Connect বাদ দিন"). After linking, the
  employee counts as Telegram-connected everywhere. The admin can
  also set an expected **Telegram Username** on the employee record
  (Employee edit, or the Excel `Telegram Username` column): whatever
  that username then writes to the bot auto-connects the employee
  (confirmation only when newly connected), and if that username is
  already a subscriber, saving links them immediately. Duplicate
  expected usernames across employees are rejected.
- **Bot inbox:** free-text or media (photo/file/sticker/voice/…) sent to
  the bot outside the name/mobile flows is saved to `inboxMessages`,
  acknowledged in Bengali, and alerted to the admin's personal Telegram
  (admin chosen from subscribers in Dashboard → Inbox
  `/dashboard/inbox`, stored in settings; media is copied to the admin
  too). The admin can reply from the dashboard thread view, or by
  replying (Telegram reply-to) to the alert message — the alert's
  message ID maps back to the original user, and only the configured
  admin chat can route a reply this way. Inbox shows conversation list,
  unread badge/count, search, in/out thread bubbles, and mark-read on
  open. Inbox data is admin-only and never in the public API.
- **Branding:** the ACL Electrical logo (`public/logo.png`) is shown
  in the site header, login card, dashboard header, picnic detail
  header/footer and site footer; `public/favicon.png` is the favicon,
  and the logo is the `og:image` fallback when a picnic has no poster.

## Screenshots

_Screenshots will be added after deployment._

<!-- TODO: add docs/screenshot.png (public view) and reference it here:
![Public picnic list](docs/screenshot.png)
-->

## Local setup

Requirements: Node.js 18+ and a MongoDB database (Atlas free tier works).

```bash
git clone https://github.com/arparvej1/acl-picnic.git
cd acl-picnic
npm install
cp .env.example .env   # fill in your own values
```

Run it with the Vercel CLI (serves both the static frontend and the API):

```bash
npx vercel dev
```

Then open the local URL, log in as admin, and import
[`docs/sample-import.xlsx`](docs/sample-import.xlsx) to see fictional demo data.

## Environment variables

| Name | Required | Purpose |
|---|---|---|
| `MONGODB_URI` | Yes | MongoDB Atlas connection string |
| `MONGODB_DB` | No | Database name (default `aclPicnicDB`) |
| `ADMIN_USERNAME` | No | Admin username for `/login` (default `admin`) |
| `ADMIN_PASSWORD` | Yes | Admin password for `/login` |
| `SESSION_SECRET` | No | Secret for signing the session cookie (falls back to `ADMIN_PASSWORD`) |
| `IMGBB_API_KEY` | No | Enables poster image upload to ImgBB; without it, posters are link-only |
| `TELEGRAM_BOT_TOKEN` | For Telegram reminders | BotFather token for @aclelectrical_bot (secret, never commit). If BotFather later revokes/replaces it, paste the new token in Dashboard → Telegram Reminder → "Bot Token বদলান" instead of editing Vercel: it is stored AES-256-GCM encrypted, overrides this env token everywhere, and the webhook re-registers automatically. Clearing the dashboard token reverts to this env value |
| `TELEGRAM_WEBHOOK_SECRET` | For Telegram reminders | Secret Telegram sends back on webhook calls; set it, redeploy, then press "Webhook চালু করুন" in Dashboard → Telegram Reminder |
| `TELEGRAM_CHAT_ID` | No | Employee Telegram group chat ID — only needed if the group-reminder toggle is turned on |
| `CRON_SECRET` | For Telegram reminders | Secret Vercel Cron sends as `Authorization: Bearer …` |
| `SITE_URL` | No | Base URL for links in reminder messages (defaults to https://acl-picnic.vercel.app) |
| `MUSE_API_KEY` | No | Enables the scoped Muse API below; unset/blank = disabled. Long random secret, set only in Vercel, never shared in chat |

Never commit real values — `.env` is git-ignored; only `.env.example`
(placeholders) is in the repo.

## Excel format

The workbook has two sheets. A ready-to-try fictional example is in
[`docs/sample-import.xlsx`](docs/sample-import.xlsx).

**Picnics** columns:
`Code, Slug, Association, Event, Date, Time, Venue, Address, Chief Guest, Poster Link, Attendee Codes, Reminders, Note`

**Employees** columns:
`Code, Name, Mobile, Designation, Telegram Username, Telegram Chat ID` (last two optional; username auto-connects on any bot message, chat ID normally filled by connecting, blank preserves, `CLEAR` clears)

Rules:

- Rows are matched by **Code** — re-importing the same code updates that row
  instead of creating a duplicate.
- **Slug** is the picnic's unique SEO URL part (`/picnic/<slug>`, lowercase
  letters, digits and hyphens). Leave it blank for a new row to auto-generate
  one from code + date; a duplicate slug is rejected in the import preview.
- **Date** is `YYYY-MM-DD`; leave it blank if the date is not fixed yet.
- **Poster Link** holds links only — images are never embedded in the Excel
  file, so it stays small and the poster keeps its resolution. Several image
  links can go in one cell, separated by line breaks (or commas); the first
  is the main poster. Export writes them line-break-separated. `CLEAR`
  removes all images; a blank cell keeps the existing ones.
- **Attendee Codes** is a comma-separated list of employee codes,
  e.g. `EMP-001, EMP-002`.
- **Reminders** looks like `2d 09:00, 0d 07:00` (2 days before at 09:00, and
  on the day at 07:00). Add `5d 09:00` for an earlier reminder.
- **Blank cells preserve existing values** on import — a blank field never
  wipes data. To intentionally clear a field, write **`CLEAR`** in that cell.
- Import always shows a **preview** first: which rows are new, which are
  updates, and exactly which fields will change. If another picnic already
  has the same association + date under a different code, a duplicate warning
  is shown.
- Export produces the same format (poster image links, one per line in the cell), so you can export, edit,
  and re-import to update.

## Muse API (direct updates from chat)

With `MUSE_API_KEY` set in Vercel, Muse can add/update picnics,
attendees and employees directly — the owner just sends a poster image
and attendee names in chat; no zip, Excel import or dashboard tab
needed. Auth is `Authorization: Bearer <key>` (or `x-api-key: <key>`),
compared in constant time and never logged. Unset/blank key disables
the API (`503`); a wrong key gets `401`. Basic per-IP rate limiting
applies. Dashboard → Telegram Reminder shows whether Muse access is
on (never the key); to disable it, delete `MUSE_API_KEY` in Vercel and
redeploy.

Scope is deliberately narrow: **no delete, no notice sending, no
inbox/subscriber data, no admin/settings access**, and employee
Telegram chat IDs are never exposed (only a `telegramConnected`
boolean).

| Endpoint | What it does |
|---|---|
| `GET /api/claude/status` | List picnics (incl. attendee codes, slug, posterLinks, reminders) + employees (code/name/mobile/designation/telegramConnected) |
| `POST /api/claude/picnics` | Create a picnic (code optional, auto `PIC-###`); same code again = update |
| `PUT`/`PATCH /api/claude/picnics/<code>` | Update (or create) by code; blank/missing fields preserve existing values, `CLEAR` clears a field |
| `POST /api/claude/picnics/<code>/attendees` | Replace attendee list: `{"attendeeCodes":["EMP-001"]}` (empty list clears) |
| `POST /api/claude/picnics/<code>/poster` | Upload a poster image: `{"imageBase64":"...","name":"...","position":"main"}` — server uploads to ImgBB (`IMGBB_API_KEY`) and sets the picnic's poster link; `position:"main"` makes it the first/reminder image, otherwise it is appended to the gallery |
| `POST /api/claude/employees` | Add/update employee by code (code optional, auto `EMP-###`) |
| `PUT`/`PATCH /api/claude/employees/<code>` | Update employee name/mobile/designation; blank preserves |

Picnic fields: `association, event, date` (optional, `YYYY-MM-DD`),
`time, venue, address, chiefGuest, note, slug` (optional, auto-generated,
duplicates rejected `409`), `posterLinks[]`, `attendeeCodes[]`
(unknown codes rejected with the list), `reminders[]`
(`[{daysBefore, time}]` or `"2d 09:00, 0d 07:00"`; a new dated picnic
without reminders gets the default 2-days-before 09:00 + day-of 07:00).
A same-association + same-date picnic under another code returns a
duplicate `warning` in the response.

```bash
KEY="<your MUSE_API_KEY>"   # placeholder — real key lives only in Vercel
curl -s https://acl-picnic.vercel.app/api/claude/status \
  -H "Authorization: Bearer $KEY"

curl -s -X POST https://acl-picnic.vercel.app/api/claude/picnics \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{"association":"উদাহরণ সমিতি","event":"বার্ষিক বনভোজন","date":"2027-01-09",
       "venue":"উদাহরণ পার্ক","posterLinks":["https://example.com/poster.jpg"],
       "attendeeCodes":["EMP-001"]}'

# Update only the attendees of an existing picnic:
curl -s -X POST https://acl-picnic.vercel.app/api/claude/picnics/PIC-001/attendees \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{"attendeeCodes":["EMP-001","EMP-002"]}'
```

## Security notes

- The public link is read-only; dashboard writes require the admin session
  cookie, verified on the server for every mutation. The only other write
  path is the scoped Muse API above, guarded by `MUSE_API_KEY`.
- The session cookie is HMAC-signed and `httpOnly`; the admin password and
  all secrets live only in environment variables.
- Attendee mobile numbers are intentionally visible on the public link for
  this internal use case — keep that in mind before sharing the link widely.
- Employee Telegram chat IDs/usernames are admin-only and never appear on
  public pages or in the public API. Connect links are personal: send each
  employee only their own link, not the whole list in a group.
- Use a dedicated database for this app, separate from any production system.

## Roadmap

- [ ] Add live demo link and screenshots after deployment
- [ ] Optional employee self-entry (currently view-only for employees)
- [ ] Direct push/SMS reminders from the app itself
- [ ] Archive view for past picnics

## Author

**AR Parvej**

- GitHub: https://github.com/arparvej1
- Portfolio: https://ar-parvej.web.app

## License

[MIT](LICENSE)

---

## Deploy করার ধাপ (বাংলা)

1. **আলাদা MongoDB database:** একই Atlas cluster ব্যবহার করা যাবে, কিন্তু
   database হবে সম্পূর্ণ আলাদা — `aclPicnicDB`। **`aclebdDB`-তে কখনোই হাত
   দেওয়া যাবে না।** Connection string দিয়ে প্রথমবার তথ্য ঢুকলেই
   `aclPicnicDB` নিজে থেকে তৈরি হয়ে যাবে।
2. **Vercel project:** repo import করে project-এর নাম দিন **`acl-picnic`**,
   Framework Preset **Other**, Root Directory এই folder-টাই।
3. **Environment Variables** দিন: `MONGODB_URI`, `MONGODB_DB=aclPicnicDB`,
   `ADMIN_PASSWORD`, চাইলে `ADMIN_USERNAME` (না দিলে `admin`), `SESSION_SECRET`
   আর `IMGBB_API_KEY`। তারপর Deploy। Admin login: `/login`, dashboard:
   `/dashboard` (সারসংক্ষেপ), `/dashboard/picnics` (পিকনিক),
   `/dashboard/employees` (Employee List), `/dashboard/subscribers`
   (Subscriber — notice পাঠানো), `/dashboard/inbox`
   (Inbox — bot-এ আসা message ও reply), `/dashboard/excel`
   (Excel Import/Export), `/dashboard/telegram` (Telegram Reminder) —
   প্রতিটার আলাদা URL, সরাসরি খোলা যাবে।
4. **প্রথম তথ্য:** site খুলে Admin Login করে `acl-picnic-initial-import.xlsx`
   import করুন, preview দেখে Confirm করুন। তারপর Employee List-এ employee
   যোগ করে প্রতিটা পিকনিকে কে কে যাবে select করুন, আর share link-টা
   employee-দের পাঠিয়ে দিন।
5. **পিকনিক শেষ হলে:** Vercel project আর `aclPicnicDB` database দুটোই
   মুছে ফেললেই সব শেষ — এটা temporary project হিসেবেই বানানো।
