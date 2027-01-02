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
  const rawUser = str(row.telegramUsernameExpected !== undefined
    ? row.telegramUsernameExpected : row.telegramUsername);
  if (rawUser && rawUser.toUpperCase() !== 'CLEAR' &&
      !logic.isValidTelegramUsername(rawUser)) {
    throw new Error(str(row.code) + ' row-এর Telegram Username ঠিক নেই: "' + rawUser +
      '"। @ ছাড়া ৫-৩২ অক্ষর, শুধু ইংরেজি অক্ষর, সংখ্যা আর _ হবে।');
  }
  const rawTg = str(row.telegramChatId);
  if (rawTg && rawTg.toUpperCase() !== 'CLEAR' && !logic.isValidTelegramChatId(rawTg)) {
    throw new Error(str(row.code) + ' row-এর Telegram Chat ID ঠিক নেই: "' + rawTg +
      '"। শুধু সংখ্যা হবে, group হলে আগে - থাকতে পারে।');
  }
  const out = {
    code: cleanCode(row.code, 'Employee Code'),
    name: str(row.name),
    mobile: str(row.mobile),
    designation: str(row.designation),
    telegramChatId: rawTg.toUpperCase() === 'CLEAR' ? 'CLEAR' : rawTg,
    telegramUsernameExpected: rawUser.toUpperCase() === 'CLEAR' ? 'CLEAR'
      : logic.normalizeTelegramUsername(rawUser)
  };
  if (!out.name && (str(row.association) || str(row.event))) {
    throw new Error(out.code + ' row-টা পিকনিকের তথ্য মনে হচ্ছে (Association/Event আছে, ' +
      'employee-র Name নেই)। এটা Picnics sheet-এ দিয়ে আবার import করুন।');
  }
  return out;
}



/* Expected Telegram username (admin-set on employee): normalized
   no-@ lowercase. Duplicate across employees is rejected so a bot
   message can never match two employees. */
function expectedUsernameInput(body) {
  const has = body && (Object.prototype.hasOwnProperty.call(body, 'telegramUsernameExpected') ||
    Object.prototype.hasOwnProperty.call(body, 'telegramUsername'));
  if (!has) return { present: false, value: '' };
  const raw = str(body.telegramUsernameExpected !== undefined
    ? body.telegramUsernameExpected : body.telegramUsername);
  if (!raw) return { present: true, value: '' };
  if (raw.toUpperCase() === 'CLEAR') return { present: true, value: '' };
  if (!logic.isValidTelegramUsername(raw)) {
    const err = new Error('Telegram Username ঠিক নেই: "' + raw +
      '"। @ ছাড়া ৫-৩২ অক্ষর, শুধু ইংরেজি অক্ষর, সংখ্যা আর _ হবে।');
    err.statusCode = 400;
    throw err;
  }
  return { present: true, value: logic.normalizeTelegramUsername(raw) };
}
async function assertExpectedUsernameAvailable(database, username, exceptCode, batch) {
  if (!username) return;
  const all = await database.collection('employees')
    .find({}, { projection: { code: 1, name: 1, telegramUsernameExpected: 1 } }).toArray();
  const clash = all.find((e) => e.code !== exceptCode &&
    logic.normalizeTelegramUsername(e.telegramUsernameExpected) === username) ||
    (batch || []).find((e) => e.code !== exceptCode &&
      logic.normalizeTelegramUsername(e.telegramUsernameExpected) === username);
  if (clash) {
    const err = new Error('Telegram Username @' + username + ' আগেই ' +
      (clash.name ? clash.name + ' (' + clash.code + ')' : clash.code) +
      '-এর জন্য বসানো আছে। এক username দুজন employee-র জন্য দেওয়া যাবে না।');
    err.statusCode = 409;
    throw err;
  }
}
/* Link an employee to a subscriber record (username match): employee
   gets chat id, subscriber gets employeeCode. Clears stale pointers
   like manual linking. Returns true when newly/changed connected. */
async function linkEmployeeToSubscriber(database, employee, subscriber, linkedBy) {
  const chatId = String(subscriber.telegramChatId);
  const now = new Date();
  const already = String(employee.telegramChatId || '') === chatId &&
    subscriber.employeeCode === employee.code;
  if (already) return false;
  await database.collection('employees').updateMany(
    { telegramChatId: chatId, code: { $ne: employee.code } },
    { $set: { telegramChatId: '', telegramUsername: '',
      telegramConnectedAt: null, updatedAt: now } });
  if (employee.telegramChatId && String(employee.telegramChatId) !== chatId) {
    await database.collection('subscribers').updateOne(
      { telegramChatId: String(employee.telegramChatId), employeeCode: employee.code },
      { $set: { employeeCode: '', updatedAt: now } });
  }
  if (subscriber.employeeCode && subscriber.employeeCode !== employee.code) {
    await database.collection('employees').updateOne(
      { code: subscriber.employeeCode, telegramChatId: chatId },
      { $set: { telegramChatId: '', telegramUsername: '',
        telegramConnectedAt: null, updatedAt: now } });
  }
  await database.collection('employees').updateOne({ code: employee.code },
    { $set: { telegramChatId: chatId,
      telegramUsername: str(subscriber.telegramUsername),
      telegramConnectedAt: now, updatedAt: now } });
  const subSet = { employeeCode: employee.code, linkedBy, linkedAt: now, updatedAt: now };
  if (!str(subscriber.mobile) && str(employee.mobile)) subSet.mobile = str(employee.mobile);
  await database.collection('subscribers').updateOne(
    { telegramChatId: chatId }, { $set: subSet });
  employee.telegramChatId = chatId;
  employee.telegramUsername = str(subscriber.telegramUsername);
  return true;
}
/* On employee save with an expected username: if that username has
   already started the bot, link immediately. Returns status for toast:
   'connected' | 'waiting' | 'conflict' | '' (no username). */
async function linkExpectedUsernameOnSave(database, employee) {
  const username = logic.normalizeTelegramUsername(employee.telegramUsernameExpected);
  if (!username) return '';
  const subs = await database.collection('subscribers')
    .find({}, { projection: { _id: 0 } }).toArray();
  const matches = subs.filter((x) =>
    logic.normalizeTelegramUsername(x.telegramUsername) === username);
  if (matches.length !== 1) return matches.length ? 'conflict' : 'waiting';
  if (matches[0].employeeCode && matches[0].employeeCode !== employee.code) return 'conflict';
  await linkEmployeeToSubscriber(database, employee, matches[0], 'username-expected');
  return 'connected';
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

/* Telegram chat id/username are admin-only: public pages and the
   public API must never expose them. */
function publicEmployee(e) {
  return { code: e.code, name: e.name, mobile: e.mobile, designation: e.designation };
}
async function listData(database, admin) {
  const [picnics, rawEmployees] = await Promise.all([
    database.collection('picnics').find({}, { projection: { _id: 0 } }).toArray(),
    database.collection('employees').find({}, { projection: { _id: 0 } }).toArray()
  ]);
  const employees = admin ? rawEmployees : rawEmployees.map(publicEmployee);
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



/* --- Muse access key API ---
   Lets Muse add/update picnics, attendees and employees directly
   (owner sends a poster image + attendee names in chat) without
   zip/Excel/tab. Guarded by env MUSE_API_KEY (Bearer token or
   x-api-key header, constant-time compare, never logged).
   Unset/blank key = API disabled. Scope is deliberately narrow:
   NO delete, NO notice sending, NO inbox/subscriber data, NO
   admin/settings access, and telegramChatId is never exposed. */
const claudeHits = new Map(); // ip -> {count, resetAt, fails}
function claudeRateLimited(req, failed) {
  const ip = String(req.headers['x-forwarded-for'] || 'local').split(',')[0].trim();
  const now = Date.now();
  let rec = claudeHits.get(ip);
  if (!rec || rec.resetAt < now) {
    rec = { count: 0, fails: 0, resetAt: now + 60 * 1000 };
    claudeHits.set(ip, rec);
  }
  rec.count++;
  if (failed) rec.fails++;
  if (claudeHits.size > 1000) claudeHits.clear();
  return rec.count > 120 || rec.fails > 20;
}
function claudeAuth(req) {
  const key = process.env.MUSE_API_KEY || '';
  if (!key.trim()) return 'disabled';
  const auth = String(req.headers.authorization || '');
  const given = auth.startsWith('Bearer ') ? auth.slice(7)
    : String(req.headers['x-api-key'] || '');
  if (!given) return 'bad';
  const a = crypto.createHash('sha256').update(given).digest();
  const b = crypto.createHash('sha256').update(key).digest();
  return crypto.timingSafeEqual(a, b) ? 'ok' : 'bad';
}
function claudeEmployee(e) {
  return { code: e.code, name: e.name, mobile: e.mobile,
    designation: e.designation, telegramConnected: !!e.telegramChatId,
    telegramUsername: e.telegramUsernameExpected || '' };
}
async function claudeList(database) {
  const data = await listData(database, false);
  const raw = await database.collection('employees')
    .find({}, { projection: { code: 1, telegramChatId: 1, telegramUsernameExpected: 1 } }).toArray();
  const connected = {};
  const expected = {};
  raw.forEach((e) => { connected[e.code] = !!e.telegramChatId;
    expected[e.code] = e.telegramUsernameExpected || ''; });
  data.employees = data.employees.map((e) =>
    Object.assign({}, e, { telegramConnected: !!connected[e.code],
      telegramUsername: expected[e.code] || '' }));
  data.picnics.forEach((p) => {
    p.attendees = (p.attendees || []).map((a) =>
      Object.assign({}, a, { telegramConnected: !!connected[a.code] }));
    delete p.createdAt; delete p.updatedAt;
  });
  data.picnics.sort((a, b) =>
    String(a.date || '0000').localeCompare(String(b.date || '0000')) ||
    String(a.code).localeCompare(String(b.code)));
  return data;
}
/* Only fields actually present in the body become "incoming";
   mergeFields then preserves existing values for blank/missing
   fields (so Muse can update only attendees or only the date),
   and CLEAR clears a field intentionally. */
function normalizeClaudePicnic(body) {
  const out = {};
  const has = (k) => Object.prototype.hasOwnProperty.call(body, k);
  const clearable = (k, fn) => {
    if (!has(k)) return;
    out[k] = str(body[k]).toUpperCase() === 'CLEAR' ? 'CLEAR' : fn(body[k]);
  };
  clearable('slug', (v) => logic.normalizeSlug(v));
  ['association', 'event', 'venue', 'address', 'chiefGuest', 'note']
    .forEach((k) => clearable(k, (v) => str(v)));
  clearable('date', (v) => logic.normalizeDate(v));
  clearable('time', (v) => logic.normalizeTime(v));
  if (has('posterLinks') || has('posterLink')) {
    const raw = has('posterLinks') ? body.posterLinks : body.posterLink;
    out.posterLinks = (typeof raw === 'string' &&
      raw.trim().toUpperCase() === 'CLEAR')
      ? 'CLEAR' : logic.parsePosterLinks(raw);
  }
  clearable('attendeeCodes', (v) => logic.parseAttendeeCodes(v));
  clearable('reminders', (v) => logic.parseReminders(v));
  return out;
}
async function assertAttendeesExist(database, codes) {
  if (!codes || !codes.length) return;
  const raw = await database.collection('employees')
    .find({}, { projection: { code: 1 } }).toArray();
  const known = new Set(raw.map((e) => e.code));
  const unknown = codes.filter((c) => !known.has(c));
  if (unknown.length) {
    const err = new Error('এই attendee code গুলো employee list-এ নেই: ' +
      unknown.join(', ') + '। আগে employee যোগ করুন, অথবা ঠিক code দিন।');
    err.statusCode = 400;
    throw err;
  }
}
async function claudeUpsertPicnic(database, code, body) {
  const existing = await database.collection('picnics').findOne({ code });
  const incoming = normalizeClaudePicnic(body || {});
  const merged = logic.mergeFields(existing, incoming, logic.PICNIC_FIELDS);
  merged.posterLinks = logic.parsePosterLinks(merged.posterLinks);
  merged.posterLink = merged.posterLinks[0] || '';
  merged.attendeeCodes = logic.parseAttendeeCodes(merged.attendeeCodes);
  merged.reminders = logic.parseReminders(merged.reminders);
  validatePicnic(merged, code);
  if (Object.prototype.hasOwnProperty.call(incoming, 'attendeeCodes')) {
    await assertAttendeesExist(database, merged.attendeeCodes);
  }
  merged.slug = resolveSlug(merged.slug, code, merged.date,
    await slugMap(database));
  if (!existing && merged.date && !merged.reminders.length &&
      !(typeof incoming.reminders === 'string')) {
    merged.reminders = [{ daysBefore: 2, time: '09:00' },
      { daysBefore: 0, time: '07:00' }];
  }
  await database.collection('picnics').updateOne({ code }, {
    $set: Object.assign({}, merged, { updatedAt: new Date() }),
    $setOnInsert: { code, createdAt: new Date() }
  }, { upsert: true });
  const all = await allPicnics(database);
  const dup = logic.findDuplicate(all,
    Object.assign({ code }, merged));
  const data = await claudeList(database);
  const picnic = data.picnics.find((p) => p.code === code);
  return { picnic, created: !existing,
    warning: dup ? 'সতর্কবার্তা: একই সমিতি + একই তারিখের আরেকটা পিকনিক ' +
      'আগেই আছে (' + dup.code + ')। Duplicate হলে dashboard থেকে মুছে দিন।'
      : '' };
}
async function nextEmployeeCode(database) {
  const all = await database.collection('employees')
    .find({}, { projection: { code: 1 } }).toArray();
  let max = 0;
  all.forEach((e) => {
    const m = String(e.code || '').match(/^EMP-(\d+)$/i);
    if (m) max = Math.max(max, Number(m[1]));
  });
  return 'EMP-' + String(max + 1).padStart(3, '0');
}
async function claudeUpsertEmployee(database, code, body) {
  const existing = await database.collection('employees').findOne({ code });
  const has = (k) => Object.prototype.hasOwnProperty.call(body || {}, k);
  const pick = (k) => {
    if (!has(k)) return existing ? (existing[k] || '') : '';
    const v = str(body[k]);
    if (v.toUpperCase() === 'CLEAR') return '';
    return v || (existing ? (existing[k] || '') : '');
  };
  const userIn = expectedUsernameInput(body);
  const doc = { name: pick('name'), mobile: pick('mobile'),
    designation: pick('designation'),
    telegramUsernameExpected: userIn.present
      ? (userIn.value || (str(body.telegramUsernameExpected !== undefined
          ? body.telegramUsernameExpected : body.telegramUsername)
          ? '' : (existing ? (existing.telegramUsernameExpected || '') : '')))
      : (existing ? (existing.telegramUsernameExpected || '') : '') };
  await assertExpectedUsernameAvailable(database, doc.telegramUsernameExpected, code);
  if (!doc.name) {
    const err = new Error('Employee-র নাম দিতে হবে।');
    err.statusCode = 400;
    throw err;
  }
  await database.collection('employees').updateOne({ code }, {
    $set: Object.assign({}, doc, { updatedAt: new Date() }),
    $setOnInsert: { code, telegramChatId: '', createdAt: new Date() }
  }, { upsert: true });
  let saved = await database.collection('employees').findOne({ code });
  const linkStatus = await linkExpectedUsernameOnSave(database, saved);
  saved = await database.collection('employees').findOne({ code });
  return { employee: claudeEmployee(saved), created: !existing, linkStatus };
}

/* Shared ImgBB upload (admin dashboard + Muse poster route).
   The ImgBB key stays server-side; callers only send base64. */
async function uploadPosterToImgbb(body) {
  if (!process.env.IMGBB_API_KEY) {
    const err = new Error('ছবি upload চালু নেই: Vercel-এ IMGBB_API_KEY ' +
      'সেট করা হয়নি। আপাতত পোস্টারের link বসিয়ে দিন, অথবা ' +
      'IMGBB_API_KEY যোগ করে আবার deploy করুন।');
    err.statusCode = 400;
    throw err;
  }
  const base64 = str(body && body.imageBase64)
    .replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
  if (!base64) {
    const err = new Error('ছবি পাওয়া যায়নি। আবার চেষ্টা করুন।');
    err.statusCode = 400;
    throw err;
  }
  if (base64.length > 14 * 1024 * 1024) {
    const err = new Error('ছবি অনেক বড়। ১০ MB-এর ছোট ছবি দিন।');
    err.statusCode = 400;
    throw err;
  }
  const head = Buffer.from(base64.slice(0, 24), 'base64');
  const isJpeg = head[0] === 0xff && head[1] === 0xd8;
  const isPng = head[0] === 0x89 && head[1] === 0x50;
  const isGif = head.slice(0, 3).toString('ascii') === 'GIF';
  const isWebp = head.slice(0, 4).toString('ascii') === 'RIFF' &&
    head.slice(8, 12).toString('ascii') === 'WEBP';
  if (!isJpeg && !isPng && !isGif && !isWebp) {
    const err = new Error('এটা ছবি মনে হচ্ছে না। JPG, PNG, GIF বা ' +
      'WebP ছবি দিন।');
    err.statusCode = 400;
    throw err;
  }
  const form = new FormData();
  form.append('image', base64);
  if (body.name) form.append('name', str(body.name).slice(0, 100));
  const resp = await fetch('https://api.imgbb.com/1/upload?key=' +
    encodeURIComponent(process.env.IMGBB_API_KEY),
    { method: 'POST', body: form });
  const data = await resp.json().catch(() => null);
  if (!resp.ok || !data || !data.data || !data.data.url) {
    const err = new Error('ImgBB-তে ছবি upload হয়নি। API key ঠিক আছে ' +
      'কিনা দেখুন, অথবা পোস্টারের link বসিয়ে দিন।');
    err.statusCode = 502;
    throw err;
  }
  return data.data.url;
}

/* --- Telegram reminders (@aclelectrical_bot) --- */
function telegramConfig() {
  return {
    token: process.env.TELEGRAM_BOT_TOKEN || '',
    tokenSource: process.env.TELEGRAM_BOT_TOKEN ? 'env' : '',
    botUsername: '',
    chatId: process.env.TELEGRAM_CHAT_ID || '',
    cronSecret: process.env.CRON_SECRET || '',
    webhookSecret: process.env.TELEGRAM_WEBHOOK_SECRET || ''
  };
}
/* Dashboard-set bot token: when BotFather revokes/replaces the token,
   the owner (who may not have Vercel access) pastes the new token in
   the dashboard instead of editing env vars. Stored AES-256-GCM
   encrypted in the settings doc (key derived from SESSION_SECRET /
   ADMIN_PASSWORD), never returned or logged; it overrides the env
   token everywhere. Clearing it reverts to the env token. */
function tokenCryptoKey() {
  const base = secret();
  if (!base) return null;
  return crypto.createHash('sha256').update('acl-picnic-bot-token:' + base).digest();
}
function encryptBotToken(token, username) {
  const key = tokenCryptoKey();
  if (!key) throw new Error('Token save করা যাচ্ছে না: SESSION_SECRET/ADMIN_PASSWORD সেট করা নেই।');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return { iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'),
    data: data.toString('base64'), username: username || '',
    updatedAt: new Date() };
}
function decryptBotToken(enc) {
  const key = tokenCryptoKey();
  if (!key || !enc || !enc.iv || !enc.tag || !enc.data) return '';
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key,
      Buffer.from(enc.iv, 'base64'));
    decipher.setAuthTag(Buffer.from(enc.tag, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(enc.data, 'base64')),
      decipher.final()]).toString('utf8');
  } catch (e) { return ''; }
}
/* Effective config for one request: dashboard token (if stored and
   decryptable) wins over env. Fresh object per call, no shared
   mutation, so concurrent requests cannot race. */
async function effectiveTelegramConfig(database) {
  const cfg = telegramConfig();
  try {
    const doc = await database.collection('settings').findOne({ _id: 'app' });
    const enc = doc && doc.botTokenEnc;
    if (enc) {
      const token = decryptBotToken(enc);
      if (token) {
        cfg.token = token;
        cfg.tokenSource = 'dashboard';
        cfg.botUsername = enc.username || '';
      } else {
        cfg.dashboardTokenUnreadable = true;
      }
    }
  } catch (e) { /* fall back to env token */ }
  return cfg;
}
/* Private reminders need only the bot token + cron secret. The group
   chat id is optional now (group sending is off by default). */
function telegramMissing(cfg) {
  const missing = [];
  if (!cfg.token) missing.push('TELEGRAM_BOT_TOKEN');
  if (!cfg.cronSecret) missing.push('CRON_SECRET');
  return missing;
}
/* Telegram chat ids are integers; stored ids are strings in Mongo.
   Send the numeric form when the value is a safe integer (private
   chats and groups alike), keep anything else untouched. */
function telegramChatIdValue(value) {
  const s = String(value == null ? '' : value).trim();
  if (/^-?\d+$/.test(s)) {
    const n = Number(s);
    if (Number.isSafeInteger(n)) return n;
  }
  return value;
}
async function telegramCall(cfg, method, payload) {
  const body = Object.assign({}, payload || {});
  if ('chat_id' in body) body.chat_id = telegramChatIdValue(body.chat_id);
  if ('from_chat_id' in body) body.from_chat_id = telegramChatIdValue(body.from_chat_id);
  const resp = await fetch('https://api.telegram.org/bot' + cfg.token + '/' + method, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const data = await resp.json().catch(() => null);
  if (!resp.ok || !data || data.ok !== true) {
    const desc = (data && data.description) || ('HTTP ' + resp.status);
    const tgErr = (msg) => {
      const e = new Error(msg);
      e.telegramStatus = resp.status;
      /* Raw Telegram description, safe to surface/log: it never
         contains the bot token. Callers show this instead of
         guessing (e.g. "user blocked the bot"). */
      e.telegramDescription = desc;
      e.telegramMethod = method;
      return e;
    };
    if (/secret token contains illegal characters/i.test(desc)) {
      throw tgErr('TELEGRAM_WEBHOOK_SECRET-এ ভুল চিহ্ন আছে। ' +
        'Secret-এ শুধু ইংরেজি অক্ষর, সংখ্যা, - আর _ ব্যবহার করা যাবে, ' +
        'space বা অন্য চিহ্ন নয়। Vercel-এ secret বদলে redeploy করে আবার চেষ্টা করুন।');
    }
    if (method === 'setWebhook' || method === 'deleteWebhook' ||
        method === 'getWebhookInfo') {
      throw tgErr('Webhook-এর কাজ হয়নি: ' + desc +
        '। TELEGRAM_BOT_TOKEN ঠিক আছে কিনা দেখুন।');
    }
    throw tgErr('Telegram-এ message যায়নি: ' + desc +
      '। Bot token ঠিক আছে কিনা দেখুন, আর যাকে পাঠাচ্ছেন তিনি bot-কে /start করেছেন কিনা নিশ্চিত করুন।');
  }
  return data.result;
}
async function sendTelegram(cfg, text, chatId, extra) {
  return telegramCall(cfg, 'sendMessage', Object.assign({
    chat_id: chatId || cfg.chatId, text, parse_mode: 'HTML'
  }, extra || {}));
}
/* Picnic reminder always carries the poster picture + detail URL
   when the picnic has a poster (user decision 2026-12-31): one
   sendPhoto message, caption = reminder text (association, event,
   date, venue, attendee name+phone list, /picnic/<slug> link),
   trimmed to Telegram's 1024-char caption limit. No poster, or
   sendPhoto fails (bad/expired image URL), falls back to the plain
   text message so a reminder is never lost. Returns how it went
   so the cron result can report photo/text/fallback counts. */
async function sendPicnicReminder(cfg, picnic, reminder, baseUrl, employee, chatId, prefix) {
  const poster = logic.getPosterLinks(picnic)[0] || '';
  const text = (prefix ? prefix + '\n\n' : '') +
    logic.formatTelegramMessage(picnic, reminder, baseUrl, employee);
  if (/^https?:\/\/[^\s]+$/i.test(poster)) {
    try {
      await telegramCall(cfg, 'sendPhoto', {
        chat_id: chatId || cfg.chatId, photo: poster,
        caption: logic.formatTelegramCaption(picnic, reminder, baseUrl, employee, prefix),
        parse_mode: 'HTML'
      });
      return { via: 'photo', photoFallback: false };
    } catch (e) {
      await sendTelegram(cfg, text, chatId);
      return { via: 'text', photoFallback: true, photoError: e.message };
    }
  }
  await sendTelegram(cfg, text, chatId);
  return { via: 'text', photoFallback: false };
}
/* Pick the picnic a dashboard test message should demonstrate:
   next upcoming picnic with a poster (preferring one the tested
   employee attends), else any picnic with a poster. */
function testPicnicWithPoster(picnics, employeeCode) {
  const today = logic.dhakaParts(new Date()).date;
  const withPoster = (picnics || []).filter((p) => logic.getPosterLinks(p).length);
  const upcoming = withPoster.filter((p) => p.date && p.date >= today)
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
  if (employeeCode) {
    const mine = upcoming.find((p) => (p.attendeeCodes || []).includes(employeeCode));
    if (mine) return mine;
  }
  return upcoming[0] || withPoster[0] || null;
}
/* Reply keyboard asking the employee to share their own mobile number;
   Telegram only sends the number when they tap it. */
const CONTACT_KEYBOARD = {
  keyboard: [
    [{ text: '📱 Mobile Number Share করুন', request_contact: true }],
    [{ text: '✍️ নাম দিন' }]
  ],
  resize_keyboard: true, one_time_keyboard: true
};
const REMOVE_KEYBOARD = { remove_keyboard: true };
function telegramWelcomeText() {
  return 'আসসালামু আলাইকুম! <b>ACL Electrical</b> bot-এ স্বাগতম।\n\n' +
    '✅ আপনি register হয়ে গেছেন। এখন থেকে ACL Electrical-এর notice আর ' +
    'গুরুত্বপূর্ণ message এখানে private message-এ পাবেন।\n\n' +
    'চাইলে নিচের button দিয়ে আপনার <b>নাম</b> আর <b>mobile number</b> দিয়ে ' +
    'profile-টা complete করতে পারেন, না দিলেও notice পাবেন।\n\n' +
    'আপনি ACL Electrical-এর employee হলে mobile number share করলে ' +
    'পিকনিকের reminder-ও এখানেই পাবেন।';
}
/* Public subscribers: anyone who starts the bot registers at once with
   their Telegram username/display name — no approval, name/phone are
   optional profile extras. Employees additionally get employeeCode
   marked here; picnic reminders stay employee-attendee based only. */
async function upsertSubscriber(database, msg, chat, extra) {
  const from = msg.from || {};
  const displayName = [str(from.first_name), str(from.last_name)]
    .filter(Boolean).join(' ');
  const set = {
    telegramUsername: str(from.username),
    displayName,
    status: 'active',
    lastSeenAt: new Date(),
    updatedAt: new Date()
  };
  Object.assign(set, extra || {});
  await database.collection('subscribers').updateOne(
    { telegramChatId: String(chat.id) },
    { $set: set,
      $setOnInsert: { telegramChatId: String(chat.id), name: '', mobile: '',
        employeeCode: '', source: 'start', joinedAt: new Date() } },
    { upsert: true });
  return database.collection('subscribers')
    .findOne({ telegramChatId: String(chat.id) });
}
async function connectEmployeeTelegram(database, cfg, employee, msg, chat) {
  const alreadyThisChat = String(employee.telegramChatId || '') === String(chat.id);
  const wasConnectedElsewhere = employee.telegramChatId &&
    String(employee.telegramChatId) !== String(chat.id);
  await database.collection('employees').updateOne({ code: employee.code }, {
    $set: {
      telegramChatId: String(chat.id),
      telegramUsername: str(msg.from && msg.from.username),
      telegramConnectedAt: new Date(),
      updatedAt: new Date()
    }
  });
  if (alreadyThisChat) return false;
  await sendTelegram(cfg, '✅ ধন্যবাদ, <b>' + logic.escapeTelegramHtml(employee.name) +
    '</b>' + (employee.designation
      ? ' (' + logic.escapeTelegramHtml(employee.designation) + ')' : '') +
    '! আপনার Telegram connect হয়েছে।' +
    (wasConnectedElsewhere
      ? ' আগের Telegram-এর বদলে এখন থেকে এই Telegram-এই reminder যাবে।' : '') +
    ' এখন থেকে যে পিকনিকে আপনি যাবেন, শুধু সেটার reminder-ই এখানে private message-এ পাবেন।',
    String(chat.id), { reply_markup: REMOVE_KEYBOARD }).catch(() => {});
  return true;
}
/* Username-match auto-connect: admin set an expected Telegram
   username on the employee; WHATEVER that user writes to the bot
   (any text, media or command) connects them. Runs early for every
   private message. Confirmation only when newly connected. */
async function autoConnectByUsername(database, cfg, msg, chat) {
  const username = logic.normalizeTelegramUsername(msg.from && msg.from.username);
  if (!username) return null;
  const all = await database.collection('employees')
    .find({}, { projection: { _id: 0 } }).toArray();
  const matches = all.filter((e) =>
    logic.normalizeTelegramUsername(e.telegramUsernameExpected) === username);
  if (matches.length !== 1) return null;
  const employee = matches[0];
  const subscriber = await upsertSubscriber(database, msg, chat,
    { employeeCode: employee.code, source: 'username-expected' });
  const newly = await linkEmployeeToSubscriber(database, employee, subscriber,
    'username-expected');
  if (newly) {
    await sendTelegram(cfg, '✅ ধন্যবাদ, <b>' +
      logic.escapeTelegramHtml(employee.name) + '</b>' +
      (employee.designation
        ? ' (' + logic.escapeTelegramHtml(employee.designation) + ')' : '') +
      '! আপনার Telegram connect হয়েছে। এখন থেকে যে পিকনিকে আপনি যাবেন, ' +
      'শুধু সেটার reminder-ই এখানে private message-এ পাবেন।',
      String(chat.id), { reply_markup: REMOVE_KEYBOARD }).catch(() => {});
  }
  return { employee, newly };
}
/* Canonical public URL for every link we send out (reminder, inbox
   alert, webhook). Vercel cron/webhook requests arrive on the
   deployment host (acl-picnic-<hash>-<team>-projects.vercel.app),
   so the request host must never leak into links. SITE_URL env
   overrides (custom domain later); localhost stays for dev. */
const CANONICAL_SITE_URL = 'https://acl-picnic.vercel.app';
function siteUrl(req) {
<<<<<<< HEAD
  const env = String(process.env.SITE_URL || '').trim().replace(/\/+$/, '');
  if (env) return /^https?:\/\//i.test(env) ? env : 'https://' + env;
  const host = String((req && req.headers &&
    (req.headers['x-forwarded-host'] || req.headers.host)) || '')
    .split(',')[0].trim().toLowerCase();
  if (/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) {
    const proto = String(req.headers['x-forwarded-proto'] || 'http')
      .split(',')[0].trim();
    return proto + '://' + host;
  }
  return CANONICAL_SITE_URL;
=======
  if (process.env.SITE_URL) return process.env.SITE_URL.replace(/\/+$/, '');
  const proto = (req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim();
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'acl-picnic.vercel.app';
  return 'https://acl-picnic.vercel.app';
>>>>>>> d447f183f09ec8f17ba9991903c67d5e065f9917
}
/* App settings (single doc). Group reminder defaults OFF: reminders go
   privately to attendees only, so nobody else is disturbed. Admin
   all-picnic reminder defaults ON (dashboard toggle can turn it off). */
async function getSettings(database) {
  const doc = await database.collection('settings').findOne({ _id: 'app' });
  return { groupReminder: !!(doc && doc.groupReminder),
    adminReminderEnabled: !(doc && doc.adminReminderEnabled === false),
    adminChatId: doc && doc.adminChatId ? String(doc.adminChatId) : '' };
}
async function setSettings(database, patch) {
  await database.collection('settings').updateOne(
    { _id: 'app' }, { $set: Object.assign({}, patch, { updatedAt: new Date() }) },
    { upsert: true });
  return getSettings(database);
}
/* --- Bot inbox: free-text/media messages to the bot are saved,
   acknowledged, and alerted to the admin's personal Telegram.
   The admin can reply from the dashboard Inbox page, or by
   replying (Telegram reply-to) to the alert message in the bot
   chat; the alert's message id maps back to the original user. --- */
const INBOX_MEDIA = [
  ['photo', '📷 ছবি পাঠিয়েছেন'], ['document', '📎 ফাইল পাঠিয়েছেন'],
  ['sticker', '🎭 Sticker পাঠিয়েছেন'], ['voice', '🎤 Voice message পাঠিয়েছেন'],
  ['video', '🎬 Video পাঠিয়েছেন'], ['video_note', '🎬 Video message পাঠিয়েছেন'],
  ['audio', '🎵 Audio পাঠিয়েছেন'], ['animation', '🎞️ GIF পাঠিয়েছেন'],
  ['location', '📍 Location পাঠিয়েছেন'], ['venue', '📍 জায়গার তথ্য পাঠিয়েছেন'],
  ['poll', '📊 Poll পাঠিয়েছেন'], ['dice', '🎲 Dice পাঠিয়েছেন']
];
function inboxMediaOf(msg) {
  for (const [key, label] of INBOX_MEDIA) {
    if (msg && msg[key]) return { type: key, label };
  }
  return null;
}
async function inboxSenderInfo(database, chatId, subscriber) {
  let employee = null;
  if (subscriber && subscriber.employeeCode) {
    employee = await database.collection('employees')
      .findOne({ code: subscriber.employeeCode });
  }
  if (!employee) {
    employee = await database.collection('employees')
      .findOne({ telegramChatId: String(chatId) });
  }
  return {
    name: logic.subscriberDisplayName(subscriber || {}),
    username: str(subscriber && subscriber.telegramUsername),
    mobile: str(subscriber && subscriber.mobile) ||
      str(employee && employee.mobile),
    employeeCode: employee ? employee.code : '',
    employeeName: employee ? employee.name : ''
  };
}
function formatInboxAlert(sender, text, baseUrl) {
  const who = ['<b>' + logic.escapeTelegramHtml(sender.name) + '</b>'];
  if (sender.username) who.push('@' + logic.escapeTelegramHtml(sender.username));
  if (sender.mobile) who.push(logic.escapeTelegramHtml(sender.mobile));
  if (sender.employeeCode) {
    who.push('Employee: ' + logic.escapeTelegramHtml(sender.employeeName) +
      ' (' + logic.escapeTelegramHtml(sender.employeeCode) + ')');
  }
  return '📩 <b>Bot-এ নতুন message</b>\n' + who.join(' · ') + '\n\n' +
    logic.escapeTelegramHtml(text) + '\n\n' +
    '↩️ Reply দিতে <b>এই message-টাতে reply</b> করুন, অথবা dashboard ' +
    'Inbox থেকে reply দিন:\n' + baseUrl + '/dashboard/inbox';
}
/* Save one inbox message (in or out) and return the stored doc. */
async function saveInboxMessage(database, doc) {
  const full = Object.assign({ read: doc.direction === 'out',
    createdAt: new Date() }, doc);
  await database.collection('inboxMessages').insertOne(full);
  return full;
}
/* Incoming free-text/media: save, ack the sender, alert the admin
   (if one is set and it is not the sender themself). The alert
   message id is stored on the inbox doc so the admin's Telegram
   reply-to can be routed back to this user. */
async function handleInboxMessage(database, cfg, req, msg, chat, subscriber, text, type) {
  const sender = await inboxSenderInfo(database, chat.id, subscriber);
  const saved = await saveInboxMessage(database, {
    telegramChatId: String(chat.id), direction: 'in', type, text,
    name: sender.name, username: sender.username, mobile: sender.mobile,
    employeeCode: sender.employeeCode, employeeName: sender.employeeName,
    telegramMessageId: msg.message_id || null, via: 'bot'
  });
  await sendTelegram(cfg, 'ধন্যবাদ, আপনার message পেয়েছি। ' +
    'ACL Electrical থেকে reply দেওয়া হবে।', String(chat.id)).catch(() => {});
  const settings = await getSettings(database);
  let alerted = false;
  if (settings.adminChatId && settings.adminChatId !== String(chat.id) && cfg.token) {
    try {
      const alert = await sendTelegram(cfg,
        formatInboxAlert(sender, text, siteUrl(req)), settings.adminChatId);
      alerted = true;
      if (alert && alert.message_id) {
        await database.collection('inboxMessages').updateOne(
          { _id: saved._id },
          { $set: { adminAlertMessageId: alert.message_id } }).catch(() => {});
      }
      /* Media itself goes to the admin too, right after the alert
         text (reply-to stays on the alert text above it). */
      if (type !== 'text' && msg.message_id) {
        await telegramCall(cfg, 'copyMessage', {
          chat_id: settings.adminChatId,
          from_chat_id: chat.id, message_id: msg.message_id
        }).catch(() => {});
      }
    } catch (e) { /* alert failure must not lose the saved message */ }
  }
  return { alerted };
}
/* Current chat ids for the same person, for retrying a failed inbox
   reply: the id on the original message may be stale (user changed
   Telegram / re-connected), while the employee/subscriber record
   holds the current one. Order: original id first, then employee
   record, then subscriber record (by employee code). */
async function inboxReplyChatCandidates(database, chatId, original) {
  const ids = [];
  const add = (v) => {
    const s = str(v);
    if (s && !ids.includes(s)) ids.push(s);
  };
  add(chatId);
  const employeeCode = str(original && original.employeeCode);
  if (employeeCode) {
    const employee = await database.collection('employees')
      .findOne({ code: employeeCode }).catch(() => null);
    if (employee) add(employee.telegramChatId);
    const subscriber = await database.collection('subscribers')
      .findOne({ employeeCode }).catch(() => null);
    if (subscriber) add(subscriber.telegramChatId);
  }
  return ids;
}
/* Outgoing reply to a user (dashboard or admin's Telegram reply-to):
   send via bot, then save in the thread. Throws if sending fails,
   with the real Telegram description on the error. Robustness:
   - HTML parse error -> retry once as plain text (no parse_mode);
   - send to the original chat id fails -> retry the person's
     current chat id from employee/subscriber records, if different;
   - a thread-save failure after a successful send is logged, not
     reported as a failed reply (the user did receive it). */
async function sendInboxReply(database, cfg, chatId, text, via, original) {
  const candidates = await inboxReplyChatCandidates(database, chatId, original);
  let sent = null;
  let usedChatId = String(chatId);
  let lastError = null;
  for (const candidate of candidates) {
    try {
      sent = await sendTelegram(cfg, logic.escapeTelegramHtml(text), candidate);
      usedChatId = candidate;
      break;
    } catch (e) {
      lastError = e;
      const desc = String(e.telegramDescription || e.message || '');
      if (/parse|entit/i.test(desc)) {
        try {
          sent = await sendTelegram(cfg, text, candidate,
            { parse_mode: undefined });
          usedChatId = candidate;
          break;
        } catch (e2) { lastError = e2; }
      }
      console.error('inbox reply send failed', {
        via, method: e.telegramMethod || 'sendMessage',
        status: e.telegramStatus || null,
        description: desc.slice(0, 300),
        candidate: candidates.indexOf(candidate) + 1,
        candidates: candidates.length
      });
    }
  }
  if (!sent) throw lastError || new Error('Reply পাঠানো যায়নি।');
  try {
    const subscriber = await database.collection('subscribers')
      .findOne({ telegramChatId: usedChatId });
    const sender = await inboxSenderInfo(database, usedChatId, subscriber);
    await saveInboxMessage(database, {
      telegramChatId: usedChatId, direction: 'out', type: 'text', text,
      name: sender.name || str(original && original.name),
      username: sender.username, mobile: sender.mobile,
      employeeCode: sender.employeeCode ||
        str(original && original.employeeCode),
      employeeName: sender.employeeName ||
        str(original && original.employeeName),
      telegramMessageId: sent && sent.message_id ? sent.message_id : null, via
    });
  } catch (e) {
    console.error('inbox reply sent but thread save failed', {
      via, description: String(e && e.message || e).slice(0, 300)
    });
  }
  return sent;
}
async function inboxUnreadCount(database) {
  const rows = await database.collection('inboxMessages')
    .find({ direction: 'in', read: false }, { projection: { _id: 1 } }).toArray();
  return rows.length;
}
async function adminSubscriberInfo(database, settings) {
  if (!settings.adminChatId) return null;
  const sub = await database.collection('subscribers')
    .findOne({ telegramChatId: settings.adminChatId });
  return { telegramChatId: settings.adminChatId,
    name: sub ? logic.subscriberDisplayName(sub) : 'নাম নেই',
    username: str(sub && sub.telegramUsername),
    mobile: str(sub && sub.mobile),
    employeeCode: str(sub && sub.employeeCode) };
}

/* Insert dedupe log before sending; returns false if already sent. */
async function claimReminder(database, key, picnic, reminder, employeeCode) {
  try {
    await database.collection('reminderLog').insertOne({
      _id: key, code: picnic.code, date: picnic.date,
      daysBefore: reminder.daysBefore, time: reminder.time,
      employeeCode: employeeCode || '', sentAt: new Date()
    });
    return true;
  } catch (e) {
    if (e && e.code === 11000) return false;
    throw e;
  }
}
/* Cron entry: private DM to each Telegram-connected attendee of every
   picnic whose reminder is due now (Asia/Dhaka). Attendees who have
   not connected Telegram are skipped and reported, never logged, so
   connecting later still allows a send in the due window. Group copy
   only when the dashboard toggle is on and a group chat id is set.
   The inbox admin (settings.adminChatId) also gets every picnic's
   reminder regardless of the attendee list, deduped under its own
   admin key; if the admin is a connected attendee of that picnic the
   attendee copy is the only one sent. No admin set: skipped silently.
   Dashboard toggle settings.adminReminderEnabled (default ON) can turn
   the admin copy off; while off the admin dedupe key is never claimed,
   so turning it back on the same day can still send. Attendee and
   group reminders are unaffected either way. */
async function runTelegramReminders(database, req) {
  const cfg = await effectiveTelegramConfig(database);
  const missing = telegramMissing(cfg);
  if (missing.length) {
    const err = new Error('Telegram reminder চালু নেই: Vercel-এর Environment Variables-এ ' +
      missing.join(', ') + ' সেট করা হয়নি।');
    err.statusCode = 500;
    throw err;
  }
  const settings = await getSettings(database);
  const data = await listData(database, true);
  const now = new Date();
  let sentPrivate = 0, sentGroup = 0, adminSent = 0, skipped = 0;
  const adminChatId = settings.adminChatId ? String(settings.adminChatId) : '';
  const adminReminderOn = settings.adminReminderEnabled !== false;
  let sentPhoto = 0, sentText = 0, photoFallbacks = 0;
  const tally = (r) => { if (r.via === 'photo') sentPhoto++; else sentText++;
    if (r.photoFallback) photoFallbacks++; };
  const notConnected = [];
  const errors = [];
  for (const picnic of data.picnics) {
    for (const reminder of logic.dueReminders(picnic, now)) {
      for (const attendee of picnic.attendees || []) {
        if (!attendee.telegramChatId) {
          notConnected.push({ picnic: picnic.code, employee: attendee.code, name: attendee.name });
          continue;
        }
        const key = logic.reminderKey(picnic, reminder, attendee.code);
        if (!await claimReminder(database, key, picnic, reminder, attendee.code)) {
          skipped++; continue;
        }
        // Admin attending with the same chat: claim the admin key too,
        // so the admin copy never repeats this one (and if the admin
        // copy already went out earlier, skip this duplicate).
        const isAdminChat = adminReminderOn && !!adminChatId &&
          String(attendee.telegramChatId) === adminChatId;
        const adminKey = logic.reminderKey(picnic, reminder, 'admin');
        if (isAdminChat &&
            !await claimReminder(database, adminKey, picnic, reminder, 'admin')) {
          skipped++; continue;
        }
        try {
          tally(await sendPicnicReminder(cfg, picnic, reminder,
            siteUrl(req), attendee, attendee.telegramChatId));
          sentPrivate++;
        } catch (e) {
          await database.collection('reminderLog').deleteOne({ _id: key }).catch(() => {});
          if (isAdminChat) {
            await database.collection('reminderLog')
              .deleteOne({ _id: adminKey }).catch(() => {});
          }
          errors.push(picnic.code + '/' + attendee.code + ': ' + e.message);
        }
      }
      if (adminReminderOn && adminChatId && !(picnic.attendees || []).some((a) =>
          a.telegramChatId && String(a.telegramChatId) === adminChatId)) {
        const key = logic.reminderKey(picnic, reminder, 'admin');
        if (!await claimReminder(database, key, picnic, reminder, 'admin')) {
          skipped++;
        } else {
          try {
            tally(await sendPicnicReminder(cfg, picnic, reminder,
              siteUrl(req), null, adminChatId));
            adminSent++;
          } catch (e) {
            await database.collection('reminderLog').deleteOne({ _id: key }).catch(() => {});
            errors.push(picnic.code + '/admin: ' + e.message);
          }
        }
      }
      if (settings.groupReminder && cfg.chatId) {
        const key = logic.reminderKey(picnic, reminder);
        if (!await claimReminder(database, key, picnic, reminder, '')) {
          skipped++;
        } else {
          try {
            tally(await sendPicnicReminder(cfg, picnic, reminder, siteUrl(req), null, cfg.chatId));
            sentGroup++;
          } catch (e) {
            await database.collection('reminderLog').deleteOne({ _id: key }).catch(() => {});
            errors.push(picnic.code + '/group: ' + e.message);
          }
        }
      }
    }
  }
  return { checked: data.picnics.length, sentPrivate, sentGroup, adminSent,
    sent: sentPrivate + sentGroup + adminSent,
    sentPhoto, sentText, photoFallbacks,
    skipped, notConnected, errors };
}

module.exports = async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    let path = url.searchParams.get('path') || url.pathname.replace(/^\/api\/?/, '');
    path = path.replace(/^\/+|\/+$/g, '');
    const parts = path ? path.split('/') : [];
    const method = req.method || 'GET';
    const admin = isAdmin(req);


    // Telegram webhook. Anyone who starts the bot registers at once as
    // a public subscriber (no approval) for ACL Electrical notices.
    // Employees additionally connect for picnic reminders, two ways:
    // (1) personal connect link /start <code>; (2) sharing own mobile
    // number matched against the employee list. Name/phone given later
    // only update the subscriber profile. Secret header must match env.
    if (parts[0] === 'telegram-webhook' && method === 'POST') {
      let cfg = telegramConfig();
      if (!cfg.webhookSecret) {
        return fail(res, 500, 'TELEGRAM_WEBHOOK_SECRET সেট করা হয়নি।');
      }
      const given = Buffer.from(req.headers['x-telegram-bot-api-secret-token'] || '');
      const expected = Buffer.from(cfg.webhookSecret);
      if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) {
        return fail(res, 401, 'Webhook অনুমতি নেই।');
      }
      /* Never answer a valid Telegram update with an error status:
         Telegram retries and messages pile up as pending (live 400s).
         Best effort inside, log without secrets, always ack 200. */
      try {
      const body = await readBody(req);
      const msg = body.message || {};
      const chat = msg.chat || {};
      const text = str(msg.text);
      const database = await db();
      cfg = await effectiveTelegramConfig(database);
      // Edited messages / button taps: still register the subscriber
      // so admin can manually connect them later, then ack.
      if (!body.message) {
        const alt = body.edited_message || body.callback_query || null;
        const altChat = (alt && (alt.chat || (alt.message && alt.message.chat))) || {};
        if (alt && alt.from && altChat.type === 'private' && altChat.id) {
          await upsertSubscriber(database, alt, altChat).catch(() => {});
          await autoConnectByUsername(database, cfg, alt, altChat).catch(() => {});
        }
        return send(res, 200, { ok: true });
      }
      // Only private chats register/connect.
      if (chat.type !== 'private' || !chat.id) return send(res, 200, { ok: true });
      /* Whatever anyone writes (any text, media or command) they
         become a subscriber first, so admin can later manually
         connect them to an employee from the dashboard. Then the
         username-match auto-connect runs, before every other flow. */
      await upsertSubscriber(database, msg, chat);
      const autoConnected = await autoConnectByUsername(database, cfg, msg, chat);

      // Shared mobile number: own contact only. Updates subscriber
      // profile; if it matches exactly one employee, that employee is
      // connected for picnic reminders too.
      if (msg.contact) {
        const contact = msg.contact;
        if (!contact.user_id || !msg.from || Number(contact.user_id) !== Number(msg.from.id)) {
          await upsertSubscriber(database, msg, chat);
          await sendTelegram(cfg, 'দুঃখিত, অন্য কারো number দেওয়া যাবে না। ' +
            'নিচের button চেপে আপনার <b>নিজের</b> mobile number share করুন।',
            String(chat.id), { reply_markup: CONTACT_KEYBOARD }).catch(() => {});
          return send(res, 200, { ok: true, linked: false });
        }
        const mobile = logic.normalizeBdMobile(contact.phone_number) ||
          str(contact.phone_number);
        await upsertSubscriber(database, msg, chat, { mobile });
        const all = await database.collection('employees')
          .find({}, { projection: { _id: 0 } }).toArray();
        const matches = logic.normalizeBdMobile(contact.phone_number)
          ? all.filter((e) => logic.normalizeBdMobile(e.mobile) ===
              logic.normalizeBdMobile(contact.phone_number)) : [];
        if (matches.length === 1) {
          await upsertSubscriber(database, msg, chat,
            { mobile, employeeCode: matches[0].code });
          await connectEmployeeTelegram(database, cfg, matches[0], msg, chat);
          return send(res, 200, { ok: true, linked: true, code: matches[0].code });
        }
        await sendTelegram(cfg, '✅ ধন্যবাদ! আপনার mobile number profile-এ save হয়েছে। ' +
          'ACL Electrical-এর notice এখানেই পাবেন।' +
          (matches.length > 1
            ? ' Employee হিসেবে connect করতে অফিসে/admin-এর সাথে যোগাযোগ করুন।' : ''),
          String(chat.id), { reply_markup: REMOVE_KEYBOARD }).catch(() => {});
        return send(res, 200, { ok: true, linked: false, subscriber: true });
      }

      const m = text.match(/^\/start(?:@\w+)?(?:\s+(\S+))?/);
      if (m) {
        const param = m[1] || '';
        if (param) {
          const all = await database.collection('employees')
            .find({}, { projection: { _id: 0 } }).toArray();
          const employee = all.find((e) => logic.telegramStartParam(e.code) === param) ||
            all.find((e) => logic.telegramStartParam(e.code).toLowerCase() ===
              param.toLowerCase()) || null;
          if (employee) {
            await upsertSubscriber(database, msg, chat,
              { employeeCode: employee.code, source: 'connect-link' });
            await connectEmployeeTelegram(database, cfg, employee, msg, chat);
            return send(res, 200, { ok: true, linked: true, code: employee.code });
          }
          // Unknown code: still register as public subscriber.
          await upsertSubscriber(database, msg, chat, { source: 'start' });
          if (!(autoConnected && autoConnected.newly)) {
            await sendTelegram(cfg, telegramWelcomeText(), String(chat.id),
              { reply_markup: CONTACT_KEYBOARD }).catch(() => {});
          }
          return send(res, 200, { ok: true, linked: !!(autoConnected),
            subscriber: true });
        }
        await upsertSubscriber(database, msg, chat, { source: 'start' });
        if (!(autoConnected && autoConnected.newly)) {
          await sendTelegram(cfg, telegramWelcomeText(), String(chat.id),
            { reply_markup: CONTACT_KEYBOARD }).catch(() => {});
        }
        return send(res, 200, { ok: true, subscriber: true,
          linked: !!autoConnected });
      }

      // Name update flow: button asks, next plain text saves as name.
      if (text === '✍️ নাম দিন' || /^\/name(?:@\w+)?$/.test(text)) {
        await upsertSubscriber(database, msg, chat, { awaitingName: true });
        await sendTelegram(cfg, 'আপনার পুরো নামটা লিখে পাঠান।',
          String(chat.id), { reply_markup: REMOVE_KEYBOARD }).catch(() => {});
        return send(res, 200, { ok: true, subscriber: true });
      }
      const nameCmd = text.match(/^\/name(?:@\w+)?\s+(.+)$/);
      if (nameCmd) {
        await upsertSubscriber(database, msg, chat,
          { name: nameCmd[1].trim().slice(0, 100), awaitingName: false });
        await sendTelegram(cfg, '✅ ধন্যবাদ, <b>' +
          logic.escapeTelegramHtml(nameCmd[1].trim().slice(0, 100)) +
          '</b>! আপনার নাম profile-এ save হয়েছে।',
          String(chat.id), { reply_markup: CONTACT_KEYBOARD }).catch(() => {});
        return send(res, 200, { ok: true, subscriber: true });
      }
      const existing = await database.collection('subscribers')
        .findOne({ telegramChatId: String(chat.id) });
      if (existing && existing.awaitingName && text && !text.startsWith('/')) {
        await upsertSubscriber(database, msg, chat,
          { name: text.slice(0, 100), awaitingName: false });
        await sendTelegram(cfg, '✅ ধন্যবাদ, <b>' +
          logic.escapeTelegramHtml(text.slice(0, 100)) +
          '</b>! আপনার নাম profile-এ save হয়েছে। চাইলে নিচের button দিয়ে ' +
          'mobile number-ও দিতে পারেন।',
          String(chat.id), { reply_markup: CONTACT_KEYBOARD }).catch(() => {});
        return send(res, 200, { ok: true, subscriber: true });
      }
      const settings = await getSettings(database);
      const isAdminChat = !!settings.adminChatId &&
        settings.adminChatId === String(chat.id);

      /* Admin replying (Telegram reply-to) to a forwarded inbox
         alert: route the reply text to the original user. Only the
         configured admin chat can do this; anyone else's reply-to
         is just a normal inbox message. */
      if (isAdminChat && text && msg.reply_to_message &&
          msg.reply_to_message.message_id) {
        const original = await database.collection('inboxMessages')
          .findOne({ adminAlertMessageId: msg.reply_to_message.message_id });
        if (original) {
          await upsertSubscriber(database, msg, chat);
          try {
            await sendInboxReply(database, cfg, original.telegramChatId,
              text.slice(0, 3500), 'admin-telegram', original);
            await sendTelegram(cfg, '✅ Reply পাঠানো হয়েছে <b>' +
              logic.escapeTelegramHtml(original.name || 'user') +
              '</b>-এর কাছে।', String(chat.id)).catch(() => {});
            return send(res, 200, { ok: true, inboxReply: true,
              to: original.telegramChatId });
          } catch (e) {
            /* Show Telegram's real reason instead of guessing
               "blocked"; the description never contains the token. */
            const reason = String(e.telegramDescription || e.message || '')
              .slice(0, 300);
            console.error('admin telegram inbox reply failed', {
              status: e.telegramStatus || null, description: reason
            });
            await sendTelegram(cfg, '⚠️ Reply পাঠানো যায়নি।' +
              (reason ? '\nকারণ: ' + logic.escapeTelegramHtml(reason) : '') +
              '\nDashboard Inbox থেকে আবার চেষ্টা করুন।',
              String(chat.id)).catch(() => {});
            return send(res, 200, { ok: true, inboxReply: false,
              error: reason });
          }
        }
        await sendTelegram(cfg, 'এই message-এর reply কার কাছে যাবে ' +
          'বোঝা যায়নি। Bot-এর পাঠানো "📩 Bot-এ নতুন message" alert-টাতে ' +
          'reply করুন, অথবা dashboard Inbox থেকে reply দিন।',
          String(chat.id)).catch(() => {});
        return send(res, 200, { ok: true, inboxReply: false });
      }

      // /help or any other command: register/update + welcome.
      if (text.startsWith('/')) {
        await upsertSubscriber(database, msg, chat);
        await sendTelegram(cfg, telegramWelcomeText(), String(chat.id),
          { reply_markup: CONTACT_KEYBOARD }).catch(() => {});
        return send(res, 200, { ok: true, subscriber: true });
      }

      /* The admin's own plain text is not an inbox message (it would
         alert themself); guide them instead. */
      if (isAdminChat && text) {
        await upsertSubscriber(database, msg, chat);
        await sendTelegram(cfg, 'আপনি এই bot-এর <b>admin</b>। ' +
          'কারো message এলে এখানে alert আসবে — ওই alert-এ reply দিলেই ' +
          'reply টা ওই user-এর কাছে যাবে। Dashboard Inbox থেকেও ' +
          'সব message দেখে reply দেওয়া যাবে।', String(chat.id))
          .catch(() => {});
        return send(res, 200, { ok: true, admin: true });
      }

      /* Free text or media from a subscriber/employee: save to the
         inbox, acknowledge, and alert the admin. */
      const media = inboxMediaOf(msg);
      if (text || media) {
        const subscriber = await upsertSubscriber(database, msg, chat);
        const caption = str(msg.caption);
        const inboxText = text ||
          ('[' + media.label + ']' + (caption ? '\n' + caption : ''));
        const r = await handleInboxMessage(database, cfg, req, msg, chat,
          subscriber, inboxText.slice(0, 3500),
          media && !text ? media.type : 'text');
        return send(res, 200, { ok: true, inbox: true, alerted: r.alerted });
      }

      // Anything else (e.g. service message): register/update + welcome.
      await upsertSubscriber(database, msg, chat);
      await sendTelegram(cfg, telegramWelcomeText(), String(chat.id),
        { reply_markup: CONTACT_KEYBOARD }).catch(() => {});
      return send(res, 200, { ok: true, subscriber: true });
      } catch (e) {
        console.error('telegram webhook error (acked 200)', {
          message: String(e && e.message || e).slice(0, 300) });
        return send(res, 200, { ok: true });
      }
    }

    // Vercel Cron: GET /api/telegram-reminders with Authorization: Bearer CRON_SECRET
    if (parts[0] === 'telegram-reminders' && (method === 'GET' || method === 'POST')) {
      const cfg = telegramConfig(); // cron secret only; reminders resolve token themselves
      if (!cfg.cronSecret) {
        return fail(res, 500, 'CRON_SECRET সেট করা হয়নি। Vercel-এর Environment Variables-এ যোগ করুন।');
      }
      /* Exact secret must match (symbols/inner spaces included, as
         Vercel sends it verbatim). Outer whitespace only is
         normalized, since header values are trimmed in transit and
         a stray leading/trailing space in the stored secret would
         otherwise break every cron run. */
      const given = Buffer.from(String(req.headers.authorization || '').trim());
      const matches = (value) => {
        const expected = Buffer.from(value);
        return given.length === expected.length &&
          crypto.timingSafeEqual(given, expected);
      };
      const ok = (matches(('Bearer ' + cfg.cronSecret).trim()) ||
        matches('Bearer ' + cfg.cronSecret.trim())) &&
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


    /* Muse access key API: scoped picnic/attendee/employee writes.
       Anything outside the listed routes is refused, even with a
       valid key (no delete/notice/inbox/subscribers/settings). */
    if (parts[0] === 'claude') {
      const authState = claudeAuth(req);
      if (authState === 'disabled') {
        return fail(res, 503, 'Muse access বন্ধ আছে: Vercel-এ MUSE_API_KEY ' +
          'সেট করা হয়নি। চালু করতে Vercel-এর Environment Variables-এ ' +
          'MUSE_API_KEY বসিয়ে redeploy করুন।');
      }
      if (claudeRateLimited(req, authState !== 'ok')) {
        return fail(res, 429, 'অনেক বেশি চেষ্টা হয়েছে। একটু পরে আবার চেষ্টা করুন।');
      }
      if (authState !== 'ok') return fail(res, 401, 'Muse access key ঠিক নেই।');
      const database = await db();
      if (method === 'GET' &&
          (parts.length === 1 || parts[1] === 'status' ||
           parts[1] === 'picnics' || parts[1] === 'employees')) {
        const data = await claudeList(database);
        return send(res, 200, { ok: true, enabled: true,
          picnics: data.picnics, employees: data.employees });
      }
      if (parts[1] === 'picnics' && method === 'POST' && parts.length === 2) {
        const body = await readBody(req);
        const code = body.code ? cleanCode(body.code, 'Picnic Code')
          : await nextPicnicCode(database);
        const r = await claudeUpsertPicnic(database, code, body);
        return send(res, 200, Object.assign({ ok: true, code }, r));
      }
      if (parts[1] === 'picnics' && parts.length === 3 &&
          (method === 'PUT' || method === 'PATCH' || method === 'POST')) {
        const code = cleanCode(decodeURIComponent(parts[2]), 'Picnic Code');
        const body = await readBody(req);
        const r = await claudeUpsertPicnic(database, code, body);
        return send(res, 200, Object.assign({ ok: true, code }, r));
      }
      if (parts[1] === 'picnics' && parts.length === 4 &&
          parts[3] === 'attendees' && method === 'POST') {
        const code = cleanCode(decodeURIComponent(parts[2]), 'Picnic Code');
        const body = await readBody(req);
        const codes = logic.parseAttendeeCodes(
          body.attendeeCodes !== undefined ? body.attendeeCodes : body.codes);
        const existing = await database.collection('picnics')
          .findOne({ code });
        if (!existing) return fail(res, 404, 'এই পিকনিকটা পাওয়া যায়নি: ' + code);
        await assertAttendeesExist(database, codes);
        await database.collection('picnics').updateOne({ code },
          { $set: { attendeeCodes: codes, updatedAt: new Date() } });
        const data = await claudeList(database);
        return send(res, 200, { ok: true, code,
          picnic: data.picnics.find((p) => p.code === code) });
      }
      if (parts[1] === 'picnics' && parts.length === 4 &&
          parts[3] === 'poster' && method === 'POST') {
        const code = cleanCode(decodeURIComponent(parts[2]), 'Picnic Code');
        const existing = await database.collection('picnics')
          .findOne({ code });
        if (!existing) return fail(res, 404, 'এই পিকনিকটা পাওয়া যায়নি: ' + code);
        const body = await readBody(req);
        const url = await uploadPosterToImgbb(body);
        let links = logic.parsePosterLinks(
          existing.posterLinks !== undefined && existing.posterLinks !== null
            ? existing.posterLinks : existing.posterLink)
          .filter((u) => u !== url);
        /* position "main" puts it first (the Telegram reminder
           image); default appends to the gallery. */
        if (str(body.position).toLowerCase() === 'main') links.unshift(url);
        else links.push(url);
        await database.collection('picnics').updateOne({ code },
          { $set: { posterLinks: links, posterLink: links[0] || '',
            updatedAt: new Date() } });
        const data = await claudeList(database);
        return send(res, 200, { ok: true, code, url,
          picnic: data.picnics.find((p) => p.code === code) });
      }
      if (parts[1] === 'employees' && method === 'POST' && parts.length === 2) {
        const body = await readBody(req);
        const code = body.code ? cleanCode(body.code, 'Employee Code')
          : await nextEmployeeCode(database);
        const r = await claudeUpsertEmployee(database, code, body);
        return send(res, 200, Object.assign({ ok: true, code }, r));
      }
      if (parts[1] === 'employees' && parts.length === 3 &&
          (method === 'PUT' || method === 'PATCH' || method === 'POST')) {
        const code = cleanCode(decodeURIComponent(parts[2]), 'Employee Code');
        const body = await readBody(req);
        const r = await claudeUpsertEmployee(database, code, body);
        return send(res, 200, Object.assign({ ok: true, code }, r));
      }
      return fail(res, 403, 'Muse access দিয়ে এই কাজ করা যাবে না। ' +
        'শুধু পিকনিক/attendee/employee যোগ ও update আর পোস্টার ছবি upload করা যাবে।');
    }

    const database = await db();

    if (parts[0] === 'picnics' && method === 'GET' && parts.length === 1) {
      const data = await listData(database, admin);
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
      if (str(body.telegramChatId) && !logic.isValidTelegramChatId(body.telegramChatId)) {
        return fail(res, 400, 'Telegram Chat ID ঠিক নেই। শুধু সংখ্যা হবে।');
      }
      const userIn = expectedUsernameInput(body);
      await assertExpectedUsernameAvailable(database, userIn.value, code);
      const newEmp = {
        code, name: str(body.name), mobile: str(body.mobile),
        designation: str(body.designation),
        telegramChatId: str(body.telegramChatId),
        telegramUsernameExpected: userIn.value,
        createdAt: new Date(), updatedAt: new Date()
      };
      await database.collection('employees').insertOne(newEmp);
      const linkStatus = await linkExpectedUsernameOnSave(database, newEmp);
      return send(res, 200, { ok: true, code, linkStatus });
    }
    if (parts[0] === 'employees' && method === 'PUT' && parts.length === 2) {
      const code = cleanCode(decodeURIComponent(parts[1]), 'Employee Code');
      const body = await readBody(req);
      if (!str(body.name)) return fail(res, 400, 'Employee-র নাম দিতে হবে।');
      if (str(body.telegramChatId) && !logic.isValidTelegramChatId(body.telegramChatId)) {
        return fail(res, 400, 'Telegram Chat ID ঠিক নেই। শুধু সংখ্যা হবে।');
      }
      const existingEmp = await database.collection('employees').findOne({ code });
      if (!existingEmp) return fail(res, 404, 'এই employee-কে পাওয়া যায়নি।');
      const userIn = expectedUsernameInput(body);
      const expectedUsername = userIn.present ? userIn.value
        : (existingEmp.telegramUsernameExpected || '');
      await assertExpectedUsernameAvailable(database, expectedUsername, code);
      const r = await database.collection('employees').updateOne({ code }, {
        $set: { name: str(body.name), mobile: str(body.mobile),
          designation: str(body.designation),
          telegramChatId: str(body.telegramChatId),
          telegramUsernameExpected: expectedUsername, updatedAt: new Date() }
      });
      if (!r.matchedCount) return fail(res, 404, 'এই employee-কে পাওয়া যায়নি।');
      const savedEmp = await database.collection('employees').findOne({ code });
      const linkStatus = await linkExpectedUsernameOnSave(database, savedEmp);
      return send(res, 200, { ok: true, code, linkStatus });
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
      const preparedEmployees = [];
      for (const raw of employeeRows) {
        const row = normalizeEmployeeImportRow(raw);
        const existing = await database.collection('employees').findOne({ code: row.code });
        const merged = logic.mergeFields(existing, row, logic.EMPLOYEE_FIELDS);
        merged.telegramUsernameExpected =
          logic.normalizeTelegramUsername(merged.telegramUsernameExpected);
        if (!merged.name) throw new Error('Employee ' + row.code + '-এর নাম নেই।');
        await assertExpectedUsernameAvailable(database,
          merged.telegramUsernameExpected, row.code,
          preparedEmployees.map((x) => Object.assign({ code: x.row.code }, x.merged)));
        preparedEmployees.push({ row, existing, merged });
      }
      let employeesLinked = 0;
      for (const prep of preparedEmployees) {
        await database.collection('employees').updateOne({ code: prep.row.code }, {
          $set: Object.assign(prep.merged, { updatedAt: new Date() }),
          $setOnInsert: { code: prep.row.code, createdAt: new Date() }
        }, { upsert: true });
        const savedEmp = await database.collection('employees')
          .findOne({ code: prep.row.code });
        if (await linkExpectedUsernameOnSave(database, savedEmp) === 'connected') {
          employeesLinked++;
        }
        if (prep.existing) employeesUpdated++; else employeesNew++;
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
      return send(res, 200, { ok: true, picnicsNew, picnicsUpdated, employeesNew, employeesUpdated, employeesLinked });
    }


    if (parts[0] === 'telegram' && parts[1] === 'status' && method === 'GET') {
      const cfg = await effectiveTelegramConfig(database);
      const settings = await getSettings(database);
      /* Ask Telegram whether the webhook is actually on, so the
         dashboard can show ✅/❌ instead of guessing. Failure here
         (missing/invalid token, network) must not break the page. */
      let webhook = { webhookActive: false, webhookUrl: '',
        pendingUpdateCount: 0, lastErrorMessage: '', lastErrorDate: null };
      let webhookError = '';
      if (!cfg.token) {
        webhookError = 'TELEGRAM_BOT_TOKEN সেট করা হয়নি, তাই webhook চালু আছে কিনা দেখা যাচ্ছে না।';
      } else {
        try {
          const info = await telegramCall(cfg, 'getWebhookInfo', {});
          webhook = logic.webhookStatusFromInfo(info,
            siteUrl(req) + '/api/telegram-webhook');
        } catch (e) {
          webhookError = 'Webhook-এর অবস্থা দেখা যায়নি। ' +
            'TELEGRAM_BOT_TOKEN ঠিক আছে কিনা দেখুন।';
        }
      }
      return send(res, 200, { ok: true,
        bot: cfg.botUsername ? '@' + cfg.botUsername : '@aclelectrical_bot',
        tokenSet: !!cfg.token, tokenSource: cfg.tokenSource || '',
        dashboardTokenSet: cfg.tokenSource === 'dashboard',
        dashboardTokenUnreadable: !!cfg.dashboardTokenUnreadable,
        botUsername: cfg.botUsername || '',
        chatIdSet: !!cfg.chatId,
        cronSecretSet: !!cfg.cronSecret, webhookSecretSet: !!cfg.webhookSecret,
        cronSecretValid: logic.isValidSecretToken(cfg.cronSecret),
        webhookSecretValid: logic.isValidSecretToken(cfg.webhookSecret),
        webhookActive: webhook.webhookActive,
        webhookUrl: webhook.webhookUrl,
        pendingUpdateCount: webhook.pendingUpdateCount,
        lastErrorMessage: webhook.lastErrorMessage,
        lastErrorDate: webhook.lastErrorDate,
        webhookError,
        groupReminder: settings.groupReminder,
        adminReminderEnabled: settings.adminReminderEnabled,
        admin: await adminSubscriberInfo(database, settings),
        inboxUnread: await inboxUnreadCount(database),
        claudeAccessSet: !!(process.env.MUSE_API_KEY || '').trim(),
        configured: telegramMissing(cfg).length === 0,
        missing: telegramMissing(cfg) });
    }
    if (parts[0] === 'telegram' && parts[1] === 'settings' && method === 'POST') {
      const body = await readBody(req);
      // Patch only the fields sent, so one toggle never resets the other.
      const patch = {};
      if (Object.prototype.hasOwnProperty.call(body, 'groupReminder')) {
        patch.groupReminder = body.groupReminder === true;
      }
      if (Object.prototype.hasOwnProperty.call(body, 'adminReminderEnabled')) {
        patch.adminReminderEnabled = body.adminReminderEnabled === true;
      }
      const settings = await setSettings(database, patch);
      return send(res, 200, { ok: true,
        groupReminder: settings.groupReminder,
        adminReminderEnabled: settings.adminReminderEnabled });
    }
    if (parts[0] === 'telegram' && parts[1] === 'webhook-setup' && method === 'POST') {
      const cfg = await effectiveTelegramConfig(database);
      if (!cfg.token) return fail(res, 400, 'TELEGRAM_BOT_TOKEN সেট করা হয়নি।');
      if (!cfg.webhookSecret) {
        return fail(res, 400, 'TELEGRAM_WEBHOOK_SECRET সেট করা হয়নি। ' +
          'Vercel-এর Environment Variables-এ নিজের বানানো গোপন লেখা বসিয়ে আবার deploy করুন, তারপর এই button চাপুন।');
      }
      if (!logic.isValidSecretToken(cfg.webhookSecret)) {
        return fail(res, 400, 'TELEGRAM_WEBHOOK_SECRET-এ ভুল চিহ্ন আছে। ' +
          'Secret-এ শুধু ইংরেজি অক্ষর, সংখ্যা, - আর _ ব্যবহার করা যাবে, ' +
          'space বা অন্য চিহ্ন নয়। Vercel-এ secret বদলে redeploy করে আবার চেষ্টা করুন।');
      }
      const url = siteUrl(req) + '/api/telegram-webhook';
      await telegramCall(cfg, 'setWebhook', {
        url, secret_token: cfg.webhookSecret, allowed_updates: ['message']
      });
      return send(res, 200, { ok: true, url });
    }
    if (parts[0] === 'telegram' && parts[1] === 'webhook-off' && method === 'POST') {
      const cfg = await effectiveTelegramConfig(database);
      if (!cfg.token) return fail(res, 400, 'TELEGRAM_BOT_TOKEN সেট করা হয়নি।');
      /* Turning the webhook off only stops the bot receiving messages
         (no reply, no new connect). Reminder sending is separate
         (cron -> sendMessage) and keeps working for connected
         employees. Pending updates are kept, not dropped. */
      await telegramCall(cfg, 'deleteWebhook', { drop_pending_updates: false });
      return send(res, 200, { ok: true, webhookActive: false });
    }
    /* Dashboard bot-token replacement (admin only): validate with
       getMe first, store encrypted, auto re-register webhook.
       Token value is never returned or logged. */
    if (parts[0] === 'telegram' && parts[1] === 'token' &&
        parts[2] === 'clear' && method === 'POST') {
      await database.collection('settings').updateOne({ _id: 'app' },
        { $unset: { botTokenEnc: '' }, $set: { updatedAt: new Date() } },
        { upsert: true });
      const cfg = await effectiveTelegramConfig(database);
      let webhookRegistered = false, webhookError = '';
      if (cfg.token && logic.isValidSecretToken(cfg.webhookSecret)) {
        try {
          await telegramCall(cfg, 'setWebhook', {
            url: siteUrl(req) + '/api/telegram-webhook',
            secret_token: cfg.webhookSecret, allowed_updates: ['message'] });
          webhookRegistered = true;
        } catch (e) { webhookError = e.message; }
      }
      return send(res, 200, { ok: true, tokenSource: cfg.tokenSource || '',
        webhookRegistered, webhookError });
    }
    if (parts[0] === 'telegram' && parts[1] === 'token' && method === 'POST') {
      const body = await readBody(req);
      const token = str(body.token);
      if (!/^\d{5,}:[A-Za-z0-9_-]{20,}$/.test(token)) {
        return fail(res, 400, 'Token-এর গঠন ঠিক নেই। BotFather থেকে পুরো token-টা ' +
          'copy করে paste করুন (মাঝখানে : চিহ্ন থাকবে)।');
      }
      let me;
      try {
        me = await telegramCall({ token }, 'getMe', {});
      } catch (e) {
        return fail(res, 400, 'এই token দিয়ে bot পাওয়া যায়নি — token ভুল বা ' +
          'বাতিল হয়ে গেছে। BotFather থেকে নতুন token copy করে আবার দিন। ' +
          'আগের token-ই এখনো চলছে, কিছু বদলায়নি।');
      }
      const username = str(me && me.username);
      let enc;
      try { enc = encryptBotToken(token, username); }
      catch (e) { return fail(res, 500, e.message); }
      await database.collection('settings').updateOne({ _id: 'app' },
        { $set: { botTokenEnc: enc, updatedAt: new Date() } },
        { upsert: true });
      const cfg = await effectiveTelegramConfig(database);
      let webhookRegistered = false, webhookError = '';
      if (logic.isValidSecretToken(cfg.webhookSecret)) {
        try {
          await telegramCall(cfg, 'setWebhook', {
            url: siteUrl(req) + '/api/telegram-webhook',
            secret_token: cfg.webhookSecret, allowed_updates: ['message'] });
          webhookRegistered = true;
        } catch (e) { webhookError = e.message; }
      } else {
        webhookError = 'TELEGRAM_WEBHOOK_SECRET ঠিক নেই, তাই webhook নিজে থেকে চালু হয়নি।';
      }
      return send(res, 200, { ok: true, tokenSource: 'dashboard',
        botUsername: username, webhookRegistered, webhookError });
    }
    if (parts[0] === 'telegram' && parts[1] === 'test' && method === 'POST') {
      const cfg = await effectiveTelegramConfig(database);
      if (!cfg.token) return fail(res, 400, 'TELEGRAM_BOT_TOKEN সেট করা হয়নি।');
      const body = await readBody(req);
      if (body.employeeCode) {
        const employee = await database.collection('employees')
          .findOne({ code: cleanCode(body.employeeCode, 'Employee Code') });
        if (!employee) return fail(res, 404, 'এই employee-কে পাওয়া যায়নি।');
        if (!employee.telegramChatId) {
          return fail(res, 400, employee.name + ' এখনো Telegram connect করেননি। ' +
            'ওনাকে ওনার নিজের connect link পাঠান।');
        }
        const data = await listData(database, true);
        const demo = testPicnicWithPoster(data.picnics, employee.code);
        if (demo) {
          const r = await sendPicnicReminder(cfg, demo, { daysBefore: 2 },
            siteUrl(req), employee, employee.telegramChatId,
            '🧪 <b>Test message</b> — পিকনিকের reminder poster ছবিসহ এমন দেখাবে:');
          return send(res, 200, { ok: true, target: 'employee', code: employee.code,
            photo: r.via === 'photo', photoFallback: r.photoFallback, picnic: demo.code });
        }
        await sendTelegram(cfg, '✅ প্রিয় <b>' + logic.escapeTelegramHtml(employee.name) +
          '</b>, ACL Electrical bot থেকে test message। পিকনিকের reminder এখানেই ' +
          'private message-এ আসবে, poster ছবি থাকলে ছবিসহ।', employee.telegramChatId);
        return send(res, 200, { ok: true, target: 'employee', code: employee.code, photo: false });
      }
      if (!cfg.chatId) {
        return fail(res, 400, 'Group test-এর জন্য TELEGRAM_CHAT_ID সেট করা হয়নি। ' +
          'Private test পাঠাতে উপরে employee select করুন।');
      }
      const data = await listData(database, true);
      const demo = testPicnicWithPoster(data.picnics, null);
      if (demo) {
        const r = await sendPicnicReminder(cfg, demo, { daysBefore: 2 },
          siteUrl(req), null, cfg.chatId,
          '🧪 <b>Test message</b> — group reminder চালু থাকলে পিকনিকের reminder poster ছবিসহ এমন দেখাবে:');
        return send(res, 200, { ok: true, target: 'group',
          photo: r.via === 'photo', photoFallback: r.photoFallback, picnic: demo.code });
      }
      await sendTelegram(cfg, '✅ <b>ACL Electrical</b> bot থেকে test message। ' +
        'Group reminder চালু থাকলে পিকনিকের reminder এখানেও আসবে, poster ছবি থাকলে ছবিসহ।');
      return send(res, 200, { ok: true, target: 'group', photo: false });
    }
    if (parts[0] === 'telegram' && parts[1] === 'chats' && method === 'GET') {
      const cfg = await effectiveTelegramConfig(database);
      if (!cfg.token) {
        return fail(res, 400, 'TELEGRAM_BOT_TOKEN সেট করা হয়নি। আগে Vercel-এর Environment Variables-এ bot token বসিয়ে আবার deploy করুন।');
      }
      let updates;
      try {
        updates = await telegramCall(cfg, 'getUpdates', {});
      } catch (e) {
        // Once a webhook is set, Telegram refuses getUpdates (409).
        return send(res, 200, { ok: true, chats: [],
          hint: 'Webhook চালু থাকলে এইভাবে group খোঁজা যায় না, এটা স্বাভাবিক। ' +
            'Private reminder-এর জন্য group ID লাগবে না। Group reminder চাইলে আগের ' +
            'TELEGRAM_CHAT_ID-টাই ব্যবহার করুন।' });
      }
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
          'কোনো group পাওয়া যায়নি। @aclelectrical_bot-কে group-এ যোগ করে group-এ একটা message লিখুন, তারপর আবার চেষ্টা করুন।' });
    }

    /* Public subscribers + notice messaging (admin only). Subscribers
       are never in the public API. */
    if (parts[0] === 'subscribers' && method === 'GET') {
      const [subscribers, notices] = await Promise.all([
        database.collection('subscribers')
          .find({}, { projection: { _id: 0 } }).toArray(),
        database.collection('noticeLog')
          .find({}, { projection: { _id: 0 } }).toArray()
      ]);
      subscribers.sort((a, b) =>
        String(b.joinedAt || '').localeCompare(String(a.joinedAt || '')));
      notices.sort((a, b) =>
        String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
      return send(res, 200, { ok: true, subscribers,
        notices: notices.slice(0, 20) });
    }
    /* Manual admin linking: a registered subscriber (connected user)
       can be connected to an employee from the dashboard — "this
       Telegram user is such-and-such employee". After linking the
       employee counts as Telegram-connected everywhere (employee
       list, picnic reminders, notice dedupe). Conflicts need the
       admin's explicit confirmation flags from the modal:
       replace = employee already connected to a different Telegram,
       move = subscriber already linked to a different employee. */
    if (parts[0] === 'subscribers' && parts[1] === 'link' && method === 'POST') {
      const body = await readBody(req);
      const chatId = str(body.telegramChatId);
      if (!logic.isValidTelegramChatId(chatId)) {
        return fail(res, 400, 'Subscriber বেছে নিন, তারপর employee connect করুন।');
      }
      const employeeCode = cleanCode(body.employeeCode, 'Employee Code');
      const subscriber = await database.collection('subscribers')
        .findOne({ telegramChatId: chatId });
      if (!subscriber) return fail(res, 404, 'এই subscriber-কে পাওয়া যায়নি।');
      const employee = await database.collection('employees')
        .findOne({ code: employeeCode });
      if (!employee) return fail(res, 404, 'এই employee-কে পাওয়া যায়নি।');
      const warnings = logic.subscriberLinkWarnings(subscriber, employee);
      if (warnings.includes('replace') && body.replace !== true) {
        return fail(res, 409, employee.name + ' আগেই অন্য একটা Telegram-এর সাথে ' +
          'connect করা আছেন। বদলে এই subscriber-কে connect করতে হলে ' +
          'নিশ্চিত করে আবার চেষ্টা করুন।');
      }
      if (warnings.includes('move') && body.move !== true) {
        return fail(res, 409, 'এই subscriber আগেই অন্য employee (' +
          subscriber.employeeCode + ')-এর সাথে connect করা আছেন। ' +
          'সরিয়ে এই employee-র সাথে connect করতে হলে নিশ্চিত করে আবার চেষ্টা করুন।');
      }
      const now = new Date();
      // Clear the subscriber's previous employee (move) and any other
      // employee still pointing at this Telegram chat.
      await database.collection('employees').updateMany(
        { $or: [
          ...(subscriber.employeeCode &&
              subscriber.employeeCode !== employeeCode
            ? [{ code: subscriber.employeeCode }] : []),
          { telegramChatId: chatId, code: { $ne: employeeCode } }
        ] },
        { $set: { telegramChatId: '', telegramUsername: '',
          telegramConnectedAt: null, updatedAt: now } });
      // Clear the employee's previous subscriber (replace).
      if (employee.telegramChatId &&
          String(employee.telegramChatId) !== chatId) {
        await database.collection('subscribers').updateOne(
          { telegramChatId: String(employee.telegramChatId),
            employeeCode },
          { $set: { employeeCode: '', updatedAt: now } });
      }
      await database.collection('employees').updateOne(
        { code: employeeCode },
        { $set: { telegramChatId: chatId,
          telegramUsername: str(subscriber.telegramUsername),
          telegramConnectedAt: now, updatedAt: now } });
      const subSet = { employeeCode, linkedBy: 'admin-manual',
        linkedAt: now, updatedAt: now };
      if (!str(subscriber.mobile) && str(employee.mobile)) {
        subSet.mobile = str(employee.mobile);
      }
      await database.collection('subscribers').updateOne(
        { telegramChatId: chatId }, { $set: subSet });
      return send(res, 200, { ok: true, employeeCode,
        employeeName: employee.name, warnings });
    }
    if (parts[0] === 'subscribers' && parts[1] === 'unlink' && method === 'POST') {
      const body = await readBody(req);
      const chatId = str(body.telegramChatId);
      if (!logic.isValidTelegramChatId(chatId)) {
        return fail(res, 400, 'Subscriber বেছে নিন, তারপর connect বাদ দিন।');
      }
      const subscriber = await database.collection('subscribers')
        .findOne({ telegramChatId: chatId });
      if (!subscriber) return fail(res, 404, 'এই subscriber-কে পাওয়া যায়নি।');
      const now = new Date();
      await database.collection('employees').updateMany(
        { $or: [
          ...(subscriber.employeeCode
            ? [{ code: subscriber.employeeCode }] : []),
          { telegramChatId: chatId }
        ] },
        { $set: { telegramChatId: '', telegramUsername: '',
          telegramConnectedAt: null, updatedAt: now } });
      await database.collection('subscribers').updateOne(
        { telegramChatId: chatId },
        { $set: { employeeCode: '', linkedBy: '', linkedAt: null,
          updatedAt: now } });
      return send(res, 200, { ok: true });
    }
    /* Bot inbox (admin only; never in the public API). Conversation
       list grouped by user, thread view marks incoming read, reply
       sends via the bot and saves. Admin recipient for Telegram
       alerts is chosen from subscribers and stored in settings. */
    if (parts[0] === 'inbox' && parts[1] === 'unread' && method === 'GET') {
      return send(res, 200, { ok: true,
        unread: await inboxUnreadCount(database) });
    }
    if (parts[0] === 'inbox' && method === 'GET' && parts.length === 1) {
      const [messages, subscribers, settings] = await Promise.all([
        database.collection('inboxMessages')
          .find({}, { projection: { _id: 0 } }).toArray(),
        database.collection('subscribers')
          .find({}, { projection: { _id: 0 } }).toArray(),
        getSettings(database)
      ]);
      messages.sort((a, b) =>
        String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
      const subById = {};
      subscribers.forEach((s) => { subById[String(s.telegramChatId)] = s; });
      const byChat = {};
      messages.forEach((m) => {
        const id = String(m.telegramChatId);
        if (!byChat[id]) {
          byChat[id] = { telegramChatId: id, unread: 0, total: 0,
            lastText: '', lastDirection: '', lastAt: null,
            name: m.name || '', username: m.username || '',
            mobile: m.mobile || '', employeeCode: m.employeeCode || '',
            employeeName: m.employeeName || '' };
        }
        const c = byChat[id];
        c.total++;
        if (m.direction === 'in' && !m.read) c.unread++;
        c.lastText = m.text || '';
        c.lastDirection = m.direction;
        c.lastAt = m.createdAt || null;
        if (m.name) c.name = m.name;
        if (m.username) c.username = m.username;
        if (m.mobile) c.mobile = m.mobile;
        if (m.employeeCode) {
          c.employeeCode = m.employeeCode;
          c.employeeName = m.employeeName || c.employeeName;
        }
      });
      const conversations = Object.values(byChat).map((c) => {
        const sub = subById[c.telegramChatId];
        if (sub) {
          c.name = logic.subscriberDisplayName(sub);
          c.username = str(sub.telegramUsername) || c.username;
          c.mobile = str(sub.mobile) || c.mobile;
          if (sub.employeeCode) c.employeeCode = sub.employeeCode;
          c.blocked = sub.status === 'blocked';
        }
        return c;
      }).sort((a, b) =>
        String(b.lastAt || '').localeCompare(String(a.lastAt || '')));
      return send(res, 200, { ok: true, conversations,
        unreadTotal: conversations.reduce((n, c) => n + c.unread, 0),
        admin: await adminSubscriberInfo(database, settings),
        subscribers: subscribers.map((s) => ({
          telegramChatId: String(s.telegramChatId),
          name: logic.subscriberDisplayName(s),
          username: str(s.telegramUsername), mobile: str(s.mobile),
          employeeCode: str(s.employeeCode),
          status: s.status || 'active' })) });
    }
    if (parts[0] === 'inbox' && parts[1] === 'thread' &&
        method === 'GET' && parts.length === 3) {
      const chatId = str(decodeURIComponent(parts[2]));
      if (!logic.isValidTelegramChatId(chatId)) {
        return fail(res, 400, 'কার message দেখবেন, তালিকা থেকে বেছে নিন।');
      }
      const messages = await database.collection('inboxMessages')
        .find({ telegramChatId: chatId }, { projection: { _id: 0 } })
        .toArray();
      messages.sort((a, b) =>
        String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
      await database.collection('inboxMessages').updateMany(
        { telegramChatId: chatId, direction: 'in', read: false },
        { $set: { read: true, readAt: new Date() } });
      const subscriber = await database.collection('subscribers')
        .findOne({ telegramChatId: chatId });
      const sender = await inboxSenderInfo(database, chatId, subscriber);
      return send(res, 200, { ok: true, telegramChatId: chatId,
        sender, blocked: !!(subscriber && subscriber.status === 'blocked'),
        messages: messages.slice(-200),
        unread: await inboxUnreadCount(database) });
    }
    if (parts[0] === 'inbox' && parts[1] === 'reply' && method === 'POST') {
      const cfg = await effectiveTelegramConfig(database);
      if (!cfg.token) return fail(res, 400, 'TELEGRAM_BOT_TOKEN সেট করা হয়নি।');
      const body = await readBody(req);
      const chatId = str(body.telegramChatId);
      const text = str(body.text);
      if (!logic.isValidTelegramChatId(chatId)) {
        return fail(res, 400, 'কাকে reply দেবেন, তালিকা থেকে বেছে নিন।');
      }
      if (!text) return fail(res, 400, 'Reply-এর লেখা লিখুন, তারপর পাঠান।');
      if (text.length > 3500) {
        return fail(res, 400, 'Reply অনেক লম্বা। ৩৫০০ অক্ষরের মধ্যে রাখুন।');
      }
      try {
        await sendInboxReply(database, cfg, chatId, text, 'dashboard');
      } catch (e) {
        if (e.telegramStatus === 403) {
          await database.collection('subscribers').updateOne(
            { telegramChatId: chatId },
            { $set: { status: 'blocked', updatedAt: new Date() } })
            .catch(() => {});
          return fail(res, 400, 'Reply যায়নি — এই user bot block করেছেন।');
        }
        throw e;
      }
      return send(res, 200, { ok: true });
    }
    if (parts[0] === 'inbox' && parts[1] === 'admin' && method === 'POST') {
      const body = await readBody(req);
      const chatId = str(body.telegramChatId);
      if (!chatId) {
        await setSettings(database, { adminChatId: '' });
        return send(res, 200, { ok: true, admin: null });
      }
      if (!logic.isValidTelegramChatId(chatId)) {
        return fail(res, 400, 'Admin হিসেবে একজন subscriber বেছে নিন।');
      }
      const subscriber = await database.collection('subscribers')
        .findOne({ telegramChatId: chatId });
      if (!subscriber) {
        return fail(res, 404, 'এই subscriber-কে পাওয়া যায়নি। ' +
          'Admin-কে আগে @aclelectrical_bot-এ Start দিতে হবে।');
      }
      const settings = await setSettings(database, { adminChatId: chatId });
      /* Tell the new admin in Telegram so they know alerts will come
         here and how replying works. Failure does not unset admin. */
      const cfg = await effectiveTelegramConfig(database);
      if (cfg.token) {
        await sendTelegram(cfg, '✅ আপনি <b>ACL Electrical</b> bot-এর ' +
          '<b>admin</b> হিসেবে set হয়েছেন। কেউ bot-এ message লিখলে ' +
          'এখানে alert আসবে — ওই alert-এ reply দিলেই reply টা ওই ' +
          'user-এর কাছে যাবে। Dashboard Inbox থেকেও reply দেওয়া যাবে।',
          chatId).catch(() => {});
      }
      return send(res, 200, { ok: true,
        admin: await adminSubscriberInfo(database, settings) });
    }
    if (parts[0] === 'notice' && parts[1] === 'send' && method === 'POST') {
      const cfg = await effectiveTelegramConfig(database);
      if (!cfg.token) return fail(res, 400, 'TELEGRAM_BOT_TOKEN সেট করা হয়নি।');
      const body = await readBody(req);
      const text = str(body.text);
      if (!text) return fail(res, 400, 'Message লিখুন, তারপর পাঠান।');
      if (text.length > 3500) {
        return fail(res, 400, 'Message অনেক লম্বা। ৩৫০০ অক্ষরের মধ্যে রাখুন।');
      }
      const audience = ['subscribers', 'employees', 'both'].includes(body.audience)
        ? body.audience : 'subscribers';
      const mode = body.mode === 'all' ? 'all' : 'selected';
      const wantedSubs = new Set((Array.isArray(body.subscriberIds)
        ? body.subscriberIds : []).map(String));
      const wantedEmps = new Set((Array.isArray(body.employeeCodes)
        ? body.employeeCodes : []).map(String));
      const recipients = [];
      if (audience === 'subscribers' || audience === 'both') {
        const subs = await database.collection('subscribers')
          .find({}, { projection: { _id: 0 } }).toArray();
        subs.filter((s) => s.status !== 'blocked' &&
            (mode === 'all' || wantedSubs.has(String(s.telegramChatId))))
          .forEach((s) => recipients.push({ chatId: String(s.telegramChatId),
            name: logic.subscriberDisplayName(s), kind: 'subscriber' }));
      }
      if (audience === 'employees' || audience === 'both') {
        const emps = await database.collection('employees')
          .find({}, { projection: { _id: 0 } }).toArray();
        emps.filter((e) => e.telegramChatId &&
            (mode === 'all' || wantedEmps.has(String(e.code))))
          .forEach((e) => recipients.push({ chatId: String(e.telegramChatId),
            name: e.name, kind: 'employee' }));
      }
      const unique = logic.dedupeRecipients(recipients);
      if (!unique.length) {
        return fail(res, 400, 'কাউকে select করা হয়নি, অথবা select করা কেউ ' +
          'Telegram connect করেননি। আগে কাউকে select করুন।');
      }
      const html = logic.formatNoticeMessage(text);
      let sent = 0, failed = 0;
      const failedChatIds = [];
      for (const r of unique) {
        try {
          await sendTelegram(cfg, html, r.chatId);
          sent++;
        } catch (e) {
          failed++;
          failedChatIds.push(r.chatId);
          if (e.telegramStatus === 403) {
            await database.collection('subscribers').updateOne(
              { telegramChatId: r.chatId },
              { $set: { status: 'blocked', updatedAt: new Date() } })
              .catch(() => {});
          }
        }
        await new Promise((resolve) => setTimeout(resolve, 60));
      }
      await database.collection('noticeLog').insertOne({
        audience, mode, recipientCount: unique.length, sent, failed,
        failedChatIds, text, createdAt: new Date()
      }).catch(() => {});
      return send(res, 200, { ok: true, recipientCount: unique.length,
        sent, failed });
    }

    if (parts[0] === 'upload-poster' && method === 'POST') {
      const body = await readBody(req);
      const url = await uploadPosterToImgbb(body);
      return send(res, 200, { ok: true, url });
    }

    return fail(res, 404, 'এই ঠিকানায় কিছু পাওয়া যায়নি।');
  } catch (err) {
    return fail(res, (err && err.statusCode) || 400, err && err.message ? err.message : 'কিছু একটা ভুল হয়েছে। আবার চেষ্টা করুন।');
  }
};
