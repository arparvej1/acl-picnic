# ACL Picnic (acl-picnic)

বনভোজন / মিলন মেলার তালিকার ছোট ওয়েবসাইট। সবাই login ছাড়া দেখতে পারবে,
শুধু Admin login করে তথ্য যোগ / বদলানো যাবে। এটা temporary project —
পিকনিক শেষ হয়ে গেলে Vercel project আর database দুটোই মুছে ফেলা যাবে।

## যা যা আছে

- **সবার জন্য (login ছাড়া):** তারিখ অনুযায়ী পিকনিকের কার্ড, পোস্টারের ছবি,
  সমিতি, অনুষ্ঠান, তারিখ ও বার, সময়, স্থান, প্রধান অতিথি, কে কে যাবে
  (নাম + পদবী + মোবাইল), Note। তারিখ না থাকলে দেখাবে **"তারিখ দেওয়া হয়নি"**।
  উপরে search করে খোঁজা যাবে। **PDF** বাটনে print করে PDF save করা যাবে।
- **Admin Panel (password দিয়ে login):**
  - তারিখ ছাড়া পিকনিক সবার উপরে **"তারিখ দিতে হবে"** লেখা নিয়ে থাকবে।
  - একটা একটা করে পিকনিক যোগ / Edit / Delete।
  - পোস্টার: link বসানো যাবে, অথবা ছবি upload করা যাবে (ImgBB-তে যাবে,
    `IMGBB_API_KEY` সেট থাকলে)।
  - প্রতিটা পিকনিকে আলাদা **custom reminder** (কত দিন আগে, কয়টায়) যোগ / বাদ দেওয়া যাবে।
    Default: দুই দিন আগে সকাল ৯টা আর পিকনিকের দিন সকাল ৭টা।
  - **Employee List:** নাম, মোবাইল, পদবী। পিকনিকে কে কে যাবে সেটা এই list
    থেকে select করলেই হবে, বারবার লিখতে হবে না।
  - **Excel Import / Export:** নিচে বিস্তারিত।

## Excel-এর নিয়ম

Workbook-এ দুইটা sheet: **Picnics** আর **Employees**।

Picnics sheet-এর column:
`Code, Association, Event, Date, Time, Venue, Address, Chief Guest, Poster Link, Attendee Codes, Reminders, Note`

Employees sheet-এর column:
`Code, Name, Mobile, Designation`

- **Code** দিয়ে চেনা হয়। একই Code আবার import করলে ওইটাই update হবে, duplicate হবে না।
- **Date** লিখুন `YYYY-MM-DD` আকারে (যেমন `2027-01-09`)। তারিখ ঠিক না হলে ঘর **blank** রাখুন।
- **Poster Link**-এ শুধু link থাকবে, ছবি Excel-এর ভিতরে নয়।
- **Attendee Codes**-এ employee-দের Code কমা দিয়ে লিখুন, যেমন `EMP-001, EMP-002`।
- **Reminders** লিখুন এভাবে: `2d 09:00, 0d 07:00`
  (দুই দিন আগে সকাল ৯টা, পিকনিকের দিন সকাল ৭টা)। পাঁচ দিন আগে চাইলে `5d 09:00` যোগ করুন।
- Import-এর সময় কোনো ঘর **blank থাকলে আগের তথ্যই থেকে যাবে**, মুছবে না।
  কোনো তথ্য ইচ্ছা করে মুছতে চাইলে ওই ঘরে **`CLEAR`** লিখুন।
- Import confirm করার আগে **preview** দেখাবে: কোনটা নতুন, কোনটা update,
  আর শুধু কোন কোন field বদলাবে। একই সমিতি + একই তারিখের আরেকটা পিকনিক
  থাকলে duplicate সতর্কবার্তাও দেখাবে।
- Export করলে বর্তমান সব তথ্য একই format-এ Excel হয়ে নামবে। সেটা বদলে
  আবার import করলেই update হয়ে যাবে।

## Deploy করার ধাপ

### ১) MongoDB-তে আলাদা database

1. MongoDB Atlas-এ login করুন (aclebd-র cluster-ই ব্যবহার করা যাবে,
   কিন্তু database হবে সম্পূর্ণ আলাদা — **`aclebdDB`-তে হাত দেওয়া যাবে না**)।
2. আলাদা করে কিছু বানাতে হবে না: connection string দিয়ে প্রথমবার তথ্য
   ঢুকলেই `aclPicnicDB` নামে নতুন database নিজে থেকে তৈরি হয়ে যাবে।
3. Atlas → Database Access-এ একজন user আর Network Access-এ
   `0.0.0.0/0` (Vercel থেকে ঢোকার জন্য) আছে কিনা দেখে নিন।
4. Connection string (MONGODB_URI) কপি করে রাখুন।

### ২) Vercel-এ project

1. এই `acl-picnic` folder-টা GitHub-এ নতুন repo হিসেবে তুলুন
   (অথবা Vercel CLI দিয়ে সরাসরি deploy করুন)।
2. Vercel-এ **Add New → Project** করে repo-টা select করুন।
   Project-এর নাম দিন **`acl-picnic`** (তাহলে link হবে
   `https://acl-picnic.vercel.app`)।
3. Framework Preset: **Other**। Root Directory: এই folder-টাই।
   Build Command / Output Directory কিছু লাগবে না।
4. Deploy করার আগে **Environment Variables** যোগ করুন (নিচের তালিকা)।
5. Deploy করুন।

### ৩) Environment Variables (Vercel → Settings → Environment Variables)

| নাম | মান | লাগবেই? |
|---|---|---|
| `MONGODB_URI` | Atlas-এর connection string | হ্যাঁ |
| `MONGODB_DB` | `aclPicnicDB` (আলাদা database, কখনোই `aclebdDB` নয়) | না দিলেও চলবে, default `aclPicnicDB` |
| `ADMIN_PASSWORD` | Admin panel-এর password (নিজে ঠিক করুন) | হ্যাঁ |
| `SESSION_SECRET` | লম্বা গোপন লেখা | না দিলেও চলবে, তখন `ADMIN_PASSWORD` ব্যবহার হবে |
| `IMGBB_API_KEY` | ImgBB API key (পোস্টারের ছবি upload-এর জন্য) | না দিলে ছবি upload হবে না, শুধু link বসানো যাবে |

Environment Variable বদলালে আবার **Redeploy** করতে হবে।

### ৪) প্রথম তথ্য ঢোকানো

1. Site খুলে **Admin Login** করুন।
2. **Excel Import / Export** tab-এ গিয়ে `acl-picnic-initial-import.xlsx`
   file-টা import করুন, preview দেখে **Confirm Import** করুন।
3. Employee List tab-এ employee যোগ করুন (অথবা Excel-এর Employees
   sheet ভরে import করুন), তারপর প্রতিটা পিকনিক Edit করে কে কে যাবে select করুন।
4. Share link-টা employee-দের পাঠিয়ে দিন — ওরা login ছাড়াই দেখতে পারবে।

## Reminder

প্রতিটা পিকনিকের reminder setting (কত দিন আগে, কয়টায়) database-এ থাকে
আর Excel export-এও আসে। Muse এই তালিকা দেখে নির্দিষ্ট দিনে ও সময়ে
আপনাকে মনে করিয়ে দেবে।

## পিকনিক শেষ হলে মুছে ফেলা

1. Vercel → acl-picnic project → Settings → **Delete Project**।
2. MongoDB Atlas → `aclPicnicDB` database → **Drop Database**
   (সাবধান: `aclebdDB` যেন না মোছা হয়)।
3. GitHub repo-টাও চাইলে মুছে ফেলুন।

## প্রযুক্তি

Vanilla HTML/CSS/JS (`public/`), Vercel serverless API (`api/index.js`),
একমাত্র dependency `mongodb`। Excel পড়া/লেখা browser-এ SheetJS (CDN) দিয়ে হয়।
