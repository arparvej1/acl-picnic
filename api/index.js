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
  return {
    association: str(body.association),
    event: str(body.event),
    date: logic.normalizeDate(body.date),
    time: logic.normalizeTime(body.time),
    venue: str(body.venue),
    address: str(body.address),
    chiefGuest: str(body.chiefGuest),
    posterLink: str(body.posterLink),
    attendeeCodes: logic.parseAttendeeCodes(body.attendeeCodes),
    reminders: logic.parseReminders(body.reminders),
    note: str(body.note)
  };
}
function validatePicnic(p) {
  if (!p.association && !p.event) throw new Error('সমিতির নাম বা অনুষ্ঠানের নাম অন্তত একটা দিতে হবে।');
  if (p.posterLink && !/^https?:\/\//i.test(p.posterLink)) throw new Error('পোস্টারের link ঠিক নেই। https:// দিয়ে শুরু হতে হবে।');
}

/* Normalize one Excel import row. Blank cells stay blank so mergeFields can
   preserve existing values; CLEAR passes through untouched. */
function normalizePicnicImportRow(row) {
  const out = { code: cleanCode(row.code, 'Picnic Code') };
  const textFields = ['association', 'event', 'venue', 'address', 'chiefGuest', 'posterLink', 'note'];
  textFields.forEach((f) => { out[f] = str(row[f]); });
  out.date = str(row.date).toUpperCase() === 'CLEAR' ? 'CLEAR' : logic.normalizeDate(row.date);
  out.time = str(row.time).toUpperCase() === 'CLEAR' ? 'CLEAR' : logic.normalizeTime(row.time);
  out.attendeeCodes = str(row.attendeeCodes).toUpperCase() === 'CLEAR'
    ? 'CLEAR' : logic.parseAttendeeCodes(row.attendeeCodes);
  out.reminders = str(row.reminders).toUpperCase() === 'CLEAR'
    ? 'CLEAR' : logic.parseReminders(row.reminders);
  return out;
}
function normalizeEmployeeImportRow(row) {
  return {
    code: cleanCode(row.code, 'Employee Code'),
    name: str(row.name),
    mobile: str(row.mobile),
    designation: str(row.designation)
  };
}

async function listData(database) {
  const [picnics, employees] = await Promise.all([
    database.collection('picnics').find({}, { projection: { _id: 0 } }).toArray(),
    database.collection('employees').find({}, { projection: { _id: 0 } }).toArray()
  ]);
  const byCode = {};
  employees.forEach((e) => { byCode[e.code] = e; });
  picnics.forEach((p) => {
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

module.exports = async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    let path = url.searchParams.get('path') || url.pathname.replace(/^\/api\/?/, '');
    path = path.replace(/^\/+|\/+$/g, '');
    const parts = path ? path.split('/') : [];
    const method = req.method || 'GET';
    const admin = isAdmin(req);

    if (parts[0] === 'me' && method === 'GET') return send(res, 200, { ok: true, admin });

    if (parts[0] === 'login' && method === 'POST') {
      const body = await readBody(req);
      if (!process.env.ADMIN_PASSWORD) return fail(res, 500, 'ADMIN_PASSWORD সেট করা হয়নি। Vercel-এর Environment Variables-এ যোগ করুন।');
      const given = Buffer.from(str(body.password));
      const real = Buffer.from(process.env.ADMIN_PASSWORD);
      if (given.length !== real.length || !crypto.timingSafeEqual(given, real)) {
        return fail(res, 401, 'Password ভুল হয়েছে।');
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
      await database.collection('picnics').insertOne(doc);
      return send(res, 200, { ok: true, code });
    }
    if (parts[0] === 'picnics' && method === 'PUT' && parts.length === 2) {
      const code = cleanCode(decodeURIComponent(parts[1]), 'Picnic Code');
      const body = await readBody(req);
      const doc = normalizePicnicForm(body);
      validatePicnic(doc);
      const r = await database.collection('picnics').updateOne(
        { code }, { $set: Object.assign(doc, { updatedAt: new Date() }) });
      if (!r.matchedCount) return fail(res, 404, 'এই পিকনিকটা পাওয়া যায়নি।');
      return send(res, 200, { ok: true, code });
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
      for (const raw of picnicRows) {
        const row = normalizePicnicImportRow(raw);
        const existing = await database.collection('picnics').findOne({ code: row.code });
        const merged = logic.mergeFields(existing, row, logic.PICNIC_FIELDS);
        validatePicnic(merged);
        await database.collection('picnics').updateOne({ code: row.code }, {
          $set: Object.assign(merged, { updatedAt: new Date() }),
          $setOnInsert: { code: row.code, createdAt: new Date() }
        }, { upsert: true });
        if (existing) picnicsUpdated++; else picnicsNew++;
      }
      return send(res, 200, { ok: true, picnicsNew, picnicsUpdated, employeesNew, employeesUpdated });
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
    return fail(res, 400, err && err.message ? err.message : 'কিছু একটা ভুল হয়েছে। আবার চেষ্টা করুন।');
  }
};
