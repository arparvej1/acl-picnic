'use strict';
const crypto = require('crypto');
const { MongoClient } = require('mongodb');
const logic = require('../public/logic.js');

const DB_NAME = process.env.MONGODB_DB || 'aclPicnicDB';
const COOKIE = 'acl_picnic_admin';
let clientPromise = null;

function db() {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI সেট করা হয়নি। Vercel-এর Environment Variables-এ যোগ করুন।');
  if (!clientPromise) {
    clientPromise = new MongoClient(process.env.MONGODB_URI).connect();
  }
  return clientPromise.then((c) => c.db(DB_NAME));
}

function secret() {
  return process.env.SESSION_SECRET || process.env.ADMIN_PASSWORD || '';
}
function sign(payload) {
  return crypto.createHmac('sha256', secret()).update(payload).digest('hex');
}
function makeCookie(req) {
  const exp = String(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const value = exp + '.' + sign(exp);
  const secure = (req.headers['x-forwarded-proto'] || '').includes('https') ? '; Secure' : '';
  return COOKIE + '=' + value + '; HttpOnly; Path=/; SameSite=Lax; Max-Age=604800' + secure;
}
function isAdmin(req) {
  if (!secret()) return false;
  const raw = req.headers.cookie || '';
  const part = raw.split(';').map((s) => s.trim()).find((s) => s.startsWith(COOKIE + '='));
  if (!part) return false;
  const value = part.slice(COOKIE.length + 1);
  const dot = value.lastIndexOf('.');
  if (dot < 1) return false;
  const exp = value.slice(0, dot);
  const sig = value.slice(dot + 1);
  if (!/^\d+$/.test(exp) || Number(exp) < Date.now()) return false;
  const expected = sign(exp);
  return sig.length === expected.length &&
    crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
}

function send(res, status, obj) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(obj));
}
function fail(res, status, message) { send(res, status, { ok: false, error: message }); }

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text) return {};
  try { return JSON.parse(text); } catch { throw new Error('তথ্য ঠিকমতো পাঠানো হয়নি।'); }
}

const CODE_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
function cleanCode(code, label) {
  const c = String(code || '').trim();
  if (!c || !CODE_RE.test(c)) throw new Error(label + ' ঠিক নেই। ইংরেজি অক্ষর, সংখ্যা, - বা _ ব্যবহার করুন। উদাহরণ: PIC-001');
  return c;
}
function str(v) { return v === undefined || v === null ? '' : String(v).trim(); }

/* Normalize a picnic coming from the admin form (explicit values, may be empty). */
function normalizePicnicForm(body) {
  const posterLinks = logic.parsePosterLinks(
    body.posterLinks !== undefined ? body.posterLinks : body.posterLink);
  return {
    slug: logic.normalizeSlug(body.slug),
    association: str(body.association),
    event: str(body.event),
    date: logic.normalizeDate(body.date),
    time: logic.normalizeTime(body.time),
    venue: str(body.venue),
    address: str(body.address),
    chiefGuest: str(body.chiefGuest),
    posterLinks,
    posterLink: posterLinks[0] || '',
    attendeeCodes: logic.parseAttendeeCodes(body.attendeeCodes),
    reminders: logic.parseReminders(body.reminders),
    note: str(body.note)
  };
}
function validatePicnic(p, code) {
  if (!str(p.association) && !str(p.event)) {
    throw new Error((code ? code + ' row: ' : '') +
      'সমিতির নাম (Association) বা অনুষ্ঠানের নাম (Event) অন্তত একটা দিতে হবে। ' +
      'শুধু Code/Slug দিয়ে পিকনিক তৈরি হবে না; এটা employee-র row হলে Employees sheet-এ দিন।');
  }
  logic.parsePosterLinks(p.posterLinks !== undefined ? p.posterLinks : p.posterLink);
}

/* Normalize one Excel import row. Blank cells stay blank so mergeFields can
   preserve existing values; CLEAR passes through untouched. */
function normalizePicnicImportRow(row) {
  const out = { code: cleanCode(row.code, 'Picnic Code') };
  // An employee-shaped row (Name/Mobile/Designation, no Association/Event)
  // must never become a slug-only picnic, even if a client sends it as one.
  if (!str(row.association) && !str(row.event) &&
      (str(row.name) || str(row.mobile) || str(row.designation))) {
    throw new Error(out.code + ' row-টা employee-র তথ্য মনে হচ্ছে (Name/Mobile/Designation আছে, ' +
      'Association/Event নেই)। এটা Employees sheet-এ দিয়ে আবার import করুন।');
  }
  out.slug = str(row.slug).toUpperCase() === 'CLEAR' ? 'CLEAR' : logic.normalizeSlug(row.slug);
  const textFields = ['association', 'event', 'venue', 'address', 'chiefGuest', 'note'];
  textFields.forEach((f) => { out[f] = str(row[f]); });
  const rawPoster = row.posterLinks !== undefined ? row.posterLinks : row.posterLink;
  if (typeof rawPoster === 'string' && rawPoster.trim().toUpperCase() === 'CLEAR') {
    out.posterLinks = 'CLEAR';
  } else {
    try { out.posterLinks = logic.parsePosterLinks(rawPoster); }
    catch (e) { throw new Error(out.code + ' row-এর ' + e.message); }
  }
  out.date = str(row.date).toUpperCase() === 'CLEAR' ? 'CLEAR' : logic.normalizeDate(row.date);
  out.time = str(row.time).toUpperCase() === 'CLEAR' ? 'CLEAR' : logic.normalizeTime(row.time);
  out.attendeeCodes = str(row.attendeeCodes).toUpperCase() === 'CLEAR'
    ? 'CLEAR' : logic.parseAttendeeCodes(row.attendeeCodes);
  out.reminders = str(row.reminders).toUpperCase() === 'CLEAR'
    ? 'CLEAR' : logic.parseReminders(row.reminders);
  return out;
}
function normalizeEmployeeImportRow(row) {
  const out = {
    code: cleanCode(row.code, 'Employee Code'),
    name: str(row.name),
    mobile: str(row.mobile),
    designation: str(row.designation)
  };
  if (!out.name && (str(row.association) || str(row.event))) {
    throw new Error(out.code + ' row-টা পিকনিকের তথ্য মনে হচ্ছে (Association/Event আছে, ' +
      'employee-র Name নেই)। এটা Picnics sheet-এ দিয়ে আবার import করুন।');
  }
  return out;
}


/* --- SEO slug helpers --- */
async function allPicnics(database) {
  return database.collection('picnics').find({}, { projection: { _id: 0 } }).toArray();
}
/* Picnics saved before slugs existed (or with a duplicate) get a unique
   auto slug persisted, so every picnic always has its /picnic/<slug> URL. */
async function ensureSlugs(database, picnics) {
  const taken = new Set();
  const fixes = [];
  picnics.forEach((p) => {
    if (logic.isValidSlug(p.slug) && !taken.has(p.slug)) { taken.add(p.slug); return; }
    const slug = logic.uniqueSlug(logic.autoSlugBase(p.code, p.date), taken);
    taken.add(slug);
    p.slug = slug;
    fixes.push(database.collection('picnics').updateOne(
      { code: p.code }, { $set: { slug, updatedAt: new Date() } }));
  });
  if (fixes.length) await Promise.all(fixes);
  return picnics;
}
function slugTakenError(slug, code) {
  const err = new Error('এই SEO URL (Slug) "' + slug + '" আগেই আরেকটা পিকনিক' +
    (code ? ' (' + code + ')' : '') + ' ব্যবহার করছে। অন্য Slug দিন।');
  err.statusCode = 409;
  return err;
}
/* Resolve a desired slug: explicit duplicate = error; blank = auto unique. */
function resolveSlug(desired, code, date, takenByCode) {
  const taken = new Set(Object.keys(takenByCode).filter((sl) => takenByCode[sl] !== code));
  if (desired) {
    if (taken.has(desired)) throw slugTakenError(desired, takenByCode[desired]);
    return desired;
  }
  return logic.uniqueSlug(logic.autoSlugBase(code, date), taken);
}
async function slugMap(database) {
  const all = await ensureSlugs(database, await allPicnics(database));
  const map = {};
  all.forEach((p) => { map[p.slug] = p.code; });
  return map;
}

async function listData(database) {
  const [picnics, employees] = await Promise.all([
    database.collection('picnics').find({}, { projection: { _id: 0 } }).toArray(),
    database.collection('employees').find({}, { projection: { _id: 0 } }).toArray()
  ]);
  const byCode = {};
  employees.forEach((e) => { byCode[e.code] = e; });
  await ensureSlugs(database, picnics);
  picnics.forEach((p) => {
    p.posterLinks = logic.getPosterLinks(p);
    p.posterLink = p.posterLinks[0] || '';
    p.attendees = (p.attendeeCodes || []).map((c) => byCode[c]).filter(Boolean);
  });
  employees.sort((a, b) => String(a.code).localeCompare(String(b.code)));
  return { picnics, employees };
}

async function nextPicnicCode(database) {
  const all = await database.collection('picnics').find({}, { projection: { code: 1 } }).toArray();
  let max = 0;
  all.forEach((p) => {
    const m = String(p.code || '').match(/^PIC-(\d+)$/i);
    if (m) max = Math.max(max, Number(m[1]));
  });
  return 'PIC-' + String(max + 1).padStart(3, '0');
}


/* --- Telegram reminders (@aclelectrical_bot) --- */
function telegramConfig() {
  return {
    token: process.env.TELEGRAM_BOT_TOKEN || '',
    chatId: process.env.TELEGRAM_CHAT_ID || '',
    cronSecret: process.env.CRON_SECRET || ''
  };
}
function telegramMissing(cfg) {
  const missing = [];
  if (!cfg.token) missing.push('TELEGRAM_BOT_TOKEN');
  if (!cfg.chatId) missing.push('TELEGRAM_CHAT_ID');
  if (!cfg.cronSecret) missing.push('CRON_SECRET');
  return missing;
}
async function telegramCall(cfg, method, payload) {
  const resp = await fetch('https://api.telegram.org/bot' + cfg.token + '/' + method, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload || {})
  });
  const data = await resp.json().catch(() => null);
  if (!resp.ok || !data || data.ok !== true) {
    const desc = (data && data.description) || ('HTTP ' + resp.status);
    throw new Error('Telegram-এ message যায়নি: ' + desc +
      '। Bot group-এ যোগ করা আছে কিনা আর TELEGRAM_CHAT_ID ঠিক আছে কিনা দেখুন।');
  }
  return data.result;
}
async function sendTelegram(cfg, text) {
  return telegramCall(cfg, 'sendMessage', {
    chat_id: cfg.chatId, text, parse_mode: 'HTML'
  });
}
function siteUrl(req) {
  if (process.env.SITE_URL) return process.env.SITE_URL.replace(/\/+$/, '');
  const proto = (req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim();
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'acl-picnic.vercel.app';
  return proto + '://' + host;
}
/* Cron entry: send every reminder due now (Asia/Dhaka), once only.
   reminderLog _id = code|date|daysBefore|time, inserted before sending
   so parallel/repeat runs cannot double-send; removed if send fails. */
async function runTelegramReminders(database, req) {
  const cfg = telegramConfig();
  const missing = telegramMissing(cfg);
  if (missing.length) {
    const err = new Error('Telegram reminder চালু নেই: Vercel-এর Environment Variables-এ ' +
      missing.join(', ') + ' সেট করা হয়নি।');
    err.statusCode = 500;
    throw err;
  }
  const data = await listData(database);
  const now = new Date();
  let sent = 0, skipped = 0;
  const errors = [];
  for (const picnic of data.picnics) {
    for (const reminder of logic.dueReminders(picnic, now)) {
      const key = logic.reminderKey(picnic, reminder);
      try {
        await database.collection('reminderLog').insertOne({
          _id: key, code: picnic.code, date: picnic.date,
          daysBefore: reminder.daysBefore, time: reminder.time, sentAt: new Date()
        });
      } catch (e) {
        if (e && e.code === 11000) { skipped++; continue; }
        throw e;
      }
      try {
        await sendTelegram(cfg, logic.formatTelegramMessage(picnic, reminder, siteUrl(req)));
        sent++;
      } catch (e) {
        await database.collection('reminderLog').deleteOne({ _id: key }).catch(() => {});
        errors.push(picnic.code + ': ' + e.message);
      }
    }
  }
  return { checked: data.picnics.length, sent, skipped, errors };
}

module.exports = async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    let path = url.searchParams.get('path') || url.pathname.replace(/^\/api\/?/, '');
    path = path.replace(/^\/+|\/+$/g, '');
    const parts = path ? path.split('/') : [];
    const method = req.method || 'GET';
    const admin = isAdmin(req);


    // Vercel Cron: GET /api/telegram-reminders with Authorization: Bearer CRON_SECRET
    if (parts[0] === 'telegram-reminders' && (method === 'GET' || method === 'POST')) {
      const cfg = telegramConfig();
      if (!cfg.cronSecret) {
        return fail(res, 500, 'CRON_SECRET সেট করা হয়নি। Vercel-এর Environment Variables-এ যোগ করুন।');
      }
      const given = Buffer.from(req.headers.authorization || '');
      const expected = Buffer.from('Bearer ' + cfg.cronSecret);
      const ok = given.length === expected.length &&
        crypto.timingSafeEqual(given, expected) &&
        logic.isCronAuthorized(req.headers.authorization, cfg.cronSecret);
      if (!ok) return fail(res, 401, 'Cron অনুমতি নেই।');
      const database = await db();
      const result = await runTelegramReminders(database, req);
      return send(res, 200, Object.assign({ ok: true }, result));
    }

    if (parts[0] === 'me' && method === 'GET') return send(res, 200, { ok: true, admin });

    if (parts[0] === 'login' && method === 'POST') {
      const body = await readBody(req);
      if (!process.env.ADMIN_PASSWORD) return fail(res, 500, 'ADMIN_PASSWORD সেট করা হয়নি। Vercel-এর Environment Variables-এ যোগ করুন।');
      const realUser = process.env.ADMIN_USERNAME || 'admin';
      const givenUser = Buffer.from(str(body.username));
      const expectedUser = Buffer.from(realUser);
      const given = Buffer.from(str(body.password));
      const real = Buffer.from(process.env.ADMIN_PASSWORD);
      const userOk = givenUser.length === expectedUser.length &&
        crypto.timingSafeEqual(givenUser, expectedUser);
      const passOk = given.length === real.length &&
        crypto.timingSafeEqual(given, real);
      if (!userOk || !passOk) {
        return fail(res, 401, 'Username বা password ভুল হয়েছে। আবার চেষ্টা করুন।');
      }
      res.setHeader('Set-Cookie', makeCookie(req));
      return send(res, 200, { ok: true, admin: true });
    }
    if (parts[0] === 'logout' && method === 'POST') {
      res.setHeader('Set-Cookie', COOKIE + '=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0');
      return send(res, 200, { ok: true, admin: false });
    }

    const database = await db();

    if (parts[0] === 'picnics' && method === 'GET' && parts.length === 1) {
      const data = await listData(database);
      return send(res, 200, { ok: true, admin, picnics: data.picnics, employees: data.employees });
    }

    // Everything below is admin-only.
    if (!admin) return fail(res, 401, 'আগে Admin login করুন।');

    if (parts[0] === 'picnics' && method === 'POST' && parts.length === 1) {
      const body = await readBody(req);
      const code = body.code ? cleanCode(body.code, 'Picnic Code') : await nextPicnicCode(database);
      const exists = await database.collection('picnics').findOne({ code });
      if (exists) return fail(res, 409, 'এই Code (' + code + ') দিয়ে আগেই একটা পিকনিক আছে।');
      const doc = Object.assign({ code }, normalizePicnicForm(body),
        { createdAt: new Date(), updatedAt: new Date() });
      validatePicnic(doc);
      doc.slug = resolveSlug(doc.slug, code, doc.date, await slugMap(database));
      await database.collection('picnics').insertOne(doc);
      return send(res, 200, { ok: true, code, slug: doc.slug });
    }
    if (parts[0] === 'picnics' && method === 'PUT' && parts.length === 2) {
      const code = cleanCode(decodeURIComponent(parts[1]), 'Picnic Code');
      const body = await readBody(req);
      const doc = normalizePicnicForm(body);
      validatePicnic(doc);
      doc.slug = resolveSlug(doc.slug, code, doc.date, await slugMap(database));
      const r = await database.collection('picnics').updateOne(
        { code }, { $set: Object.assign(doc, { updatedAt: new Date() }) });
      if (!r.matchedCount) return fail(res, 404, 'এই পিকনিকটা পাওয়া যায়নি।');
      return send(res, 200, { ok: true, code, slug: doc.slug });
    }
    if (parts[0] === 'picnics' && method === 'DELETE' && parts.length === 2) {
      const code = cleanCode(decodeURIComponent(parts[1]), 'Picnic Code');
      const r = await database.collection('picnics').deleteOne({ code });
      if (!r.deletedCount) return fail(res, 404, 'এই পিকনিকটা পাওয়া যায়নি।');
      return send(res, 200, { ok: true });
    }

    if (parts[0] === 'employees' && method === 'POST' && parts.length === 1) {
      const body = await readBody(req);
      const code = cleanCode(body.code, 'Employee Code');
      if (!str(body.name)) return fail(res, 400, 'Employee-র নাম দিতে হবে।');
      const exists = await database.collection('employees').findOne({ code });
      if (exists) return fail(res, 409, 'এই Code (' + code + ') দিয়ে আগেই একজন employee আছেন।');
      await database.collection('employees').insertOne({
        code, name: str(body.name), mobile: str(body.mobile),
        designation: str(body.designation), createdAt: new Date(), updatedAt: new Date()
      });
      return send(res, 200, { ok: true, code });
    }
    if (parts[0] === 'employees' && method === 'PUT' && parts.length === 2) {
      const code = cleanCode(decodeURIComponent(parts[1]), 'Employee Code');
      const body = await readBody(req);
      if (!str(body.name)) return fail(res, 400, 'Employee-র নাম দিতে হবে।');
      const r = await database.collection('employees').updateOne({ code }, {
        $set: { name: str(body.name), mobile: str(body.mobile),
          designation: str(body.designation), updatedAt: new Date() }
      });
      if (!r.matchedCount) return fail(res, 404, 'এই employee-কে পাওয়া যায়নি।');
      return send(res, 200, { ok: true, code });
    }
    if (parts[0] === 'employees' && method === 'DELETE' && parts.length === 2) {
      const code = cleanCode(decodeURIComponent(parts[1]), 'Employee Code');
      const r = await database.collection('employees').deleteOne({ code });
      if (!r.deletedCount) return fail(res, 404, 'এই employee-কে পাওয়া যায়নি।');
      return send(res, 200, { ok: true });
    }

    if (parts[0] === 'import' && method === 'POST') {
      const body = await readBody(req);
      const picnicRows = Array.isArray(body.picnics) ? body.picnics : [];
      const employeeRows = Array.isArray(body.employees) ? body.employees : [];
      let picnicsNew = 0, picnicsUpdated = 0, employeesNew = 0, employeesUpdated = 0;

      // Pre-validate all picnic rows (incl. slug uniqueness) before
      // applying anything, so a duplicate slug imports nothing.
      const preparedPicnics = [];
      {
        const takenByCode = await slugMap(database);
        for (const raw of picnicRows) {
          const row = normalizePicnicImportRow(raw);
          const existing = await database.collection('picnics').findOne({ code: row.code });
          const merged = logic.mergeFields(existing, row, logic.PICNIC_FIELDS);
          merged.posterLinks = logic.parsePosterLinks(merged.posterLinks);
          merged.posterLink = merged.posterLinks[0] || '';
          validatePicnic(merged, row.code);
          merged.slug = resolveSlug(merged.slug, row.code, merged.date, takenByCode);
          // This row now owns its slug; free its previous slug if changed.
          Object.keys(takenByCode).forEach((sl) => {
            if (takenByCode[sl] === row.code && sl !== merged.slug) delete takenByCode[sl];
          });
          takenByCode[merged.slug] = row.code;
          preparedPicnics.push({ row, existing, merged });
        }
      }
      for (const raw of employeeRows) {
        const row = normalizeEmployeeImportRow(raw);
        const existing = await database.collection('employees').findOne({ code: row.code });
        const merged = logic.mergeFields(existing, row, logic.EMPLOYEE_FIELDS);
        if (!merged.name) throw new Error('Employee ' + row.code + '-এর নাম নেই।');
        await database.collection('employees').updateOne({ code: row.code }, {
          $set: Object.assign(merged, { updatedAt: new Date() }),
          $setOnInsert: { code: row.code, createdAt: new Date() }
        }, { upsert: true });
        if (existing) employeesUpdated++; else employeesNew++;
      }
      for (const prep of preparedPicnics) {
        const row = prep.row;
        const existing = prep.existing;
        const merged = prep.merged;
        await database.collection('picnics').updateOne({ code: row.code }, {
          $set: Object.assign(merged, { updatedAt: new Date() }),
          $setOnInsert: { code: row.code, createdAt: new Date() }
        }, { upsert: true });
        if (existing) picnicsUpdated++; else picnicsNew++;
      }
      return send(res, 200, { ok: true, picnicsNew, picnicsUpdated, employeesNew, employeesUpdated });
    }


    if (parts[0] === 'telegram' && parts[1] === 'status' && method === 'GET') {
      const cfg = telegramConfig();
      return send(res, 200, { ok: true,
        bot: '@aclelectrical_bot',
        tokenSet: !!cfg.token, chatIdSet: !!cfg.chatId, cronSecretSet: !!cfg.cronSecret,
        configured: telegramMissing(cfg).length === 0,
        missing: telegramMissing(cfg) });
    }
    if (parts[0] === 'telegram' && parts[1] === 'test' && method === 'POST') {
      const cfg = telegramConfig();
      const missing = telegramMissing(cfg).filter((m) => m !== 'CRON_SECRET');
      if (missing.length) {
        return fail(res, 400, 'Telegram চালু নেই: Vercel-এর Environment Variables-এ ' +
          missing.join(', ') + ' সেট করা হয়নি।');
      }
      await sendTelegram(cfg, '✅ <b>ACL Electrical</b> bot থেকে test message। ' +
        'পিকনিকের reminder এখানেই আসবে।');
      return send(res, 200, { ok: true });
    }
    if (parts[0] === 'telegram' && parts[1] === 'chats' && method === 'GET') {
      const cfg = telegramConfig();
      if (!cfg.token) {
        return fail(res, 400, 'TELEGRAM_BOT_TOKEN সেট করা হয়নি। আগে Vercel-এর Environment Variables-এ bot token বসিয়ে আবার deploy করুন।');
      }
      const updates = await telegramCall(cfg, 'getUpdates', {});
      const seen = {};
      const chats = [];
      (Array.isArray(updates) ? updates : []).forEach((u) => {
        const msg = u.message || u.my_chat_member || u.channel_post || {};
        const chat = msg.chat || {};
        if ((chat.type === 'group' || chat.type === 'supergroup') && !seen[chat.id]) {
          seen[chat.id] = true;
          chats.push({ id: String(chat.id), title: chat.title || '(নাম নেই)' });
        }
      });
      return send(res, 200, { ok: true, chats,
        hint: chats.length ? '' :
          'কোনো group পাওয়া যায়নি। @aclelectrical_bot-কে employee group-এ যোগ করে group-এ একটা message লিখুন, তারপর আবার চেষ্টা করুন।' });
    }

    if (parts[0] === 'upload-poster' && method === 'POST') {
      if (!process.env.IMGBB_API_KEY) {
        return fail(res, 400, 'ছবি upload চালু নেই: Vercel-এ IMGBB_API_KEY সেট করা হয়নি। আপাতত পোস্টারের link বসিয়ে দিন, অথবা IMGBB_API_KEY যোগ করে আবার deploy করুন।');
      }
      const body = await readBody(req);
      const base64 = str(body.imageBase64).replace(/^data:[^;]+;base64,/, '');
      if (!base64) return fail(res, 400, 'ছবি পাওয়া যায়নি। আবার চেষ্টা করুন।');
      if (base64.length > 14 * 1024 * 1024) return fail(res, 400, 'ছবি অনেক বড়। ১০ MB-এর ছোট ছবি দিন।');
      const form = new FormData();
      form.append('image', base64);
      if (body.name) form.append('name', str(body.name).slice(0, 100));
      const resp = await fetch('https://api.imgbb.com/1/upload?key=' +
        encodeURIComponent(process.env.IMGBB_API_KEY), { method: 'POST', body: form });
      const data = await resp.json().catch(() => null);
      if (!resp.ok || !data || !data.data || !data.data.url) {
        return fail(res, 502, 'ImgBB-তে ছবি upload হয়নি। API key ঠিক আছে কিনা দেখুন, অথবা পোস্টারের link বসিয়ে দিন।');
      }
      return send(res, 200, { ok: true, url: data.data.url });
    }

    return fail(res, 404, 'এই ঠিকানায় কিছু পাওয়া যায়নি।');
  } catch (err) {
    return fail(res, (err && err.statusCode) || 400, err && err.message ? err.message : 'কিছু একটা ভুল হয়েছে। আবার চেষ্টা করুন।');
  }
};
