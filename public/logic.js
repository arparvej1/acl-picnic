/* Shared logic for acl-picnic: used in browser (window.PicnicLogic) and in api/index.js (require). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PicnicLogic = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var PICNIC_FIELDS = ['slug', 'association', 'event', 'date', 'time', 'venue', 'address',
    'chiefGuest', 'posterLinks', 'attendeeCodes', 'reminders', 'note'];
  var EMPLOYEE_FIELDS = ['name', 'mobile', 'designation', 'telegramChatId', 'telegramUsernameExpected'];
  var ARRAY_FIELDS = { attendeeCodes: true, reminders: true, posterLinks: true };

  function isBlank(v) {
    return v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
  }

  /* "2d 09:00, 0d 07:00" -> [{daysBefore:2,time:'09:00'},{daysBefore:0,time:'07:00'}]
     Blank -> []. Invalid part -> throws Error with Bengali message. */

  /* SEO slug: lowercase a-z, 0-9 and hyphens only, e.g.
     narayanganj-electric-annual-picnic-2027 . Blank stays blank here;
     the server auto-generates one on create/import when blank. */
  var SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
  function isValidSlug(v) { return typeof v === 'string' && SLUG_RE.test(v); }
  function normalizeSlug(input) {
    if (isBlank(input)) return '';
    var s = String(input).trim().toLowerCase();
    if (!SLUG_RE.test(s)) {
      throw new Error('SEO URL (Slug) ঠিক নেই: "' + String(input).trim() + '"। শুধু ছোট ইংরেজি অক্ষর, সংখ্যা আর মাঝখানে - ব্যবহার করুন। উদাহরণ: gazipur-electric-bonbhojon-2027');
    }
    return s;
  }
  /* Romanized hint (e.g. from a poster filename) -> slug-safe text, or ''. */
  function slugifyHint(hint) {
    return String(hint || '').toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  }
  /* Auto slug base from code + date (names are Bengali, so no transliteration
     guesswork): PIC-001 + 2027-01-01 -> pic-001-2027-01-01 ; a romanized
     hint, when given, is used instead of the code. */
  function autoSlugBase(code, date, hint) {
    var h = slugifyHint(hint);
    if (h) return h;
    var c = slugifyHint(code) || 'picnic';
    return date ? c + '-' + date : c;
  }
  /* Make base unique against a Set/array of taken slugs: -2, -3, ... */
  function uniqueSlug(base, taken) {
    var set = taken instanceof Set ? taken : new Set(taken || []);
    if (!set.has(base)) return base;
    var n = 2;
    while (set.has(base + '-' + n)) n++;
    return base + '-' + n;
  }

  /* "09:00" or "09:00:00" -> "09:00". Browsers with seconds shown in
     <input type="time"> report HH:MM:SS, and Excel cells can too, so
     both shapes are accepted and normalized to HH:MM. Invalid -> ''. */
  function normalizeReminderTime(v) {
    var m = String(v === undefined || v === null ? '' : v).trim()
      .match(/^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/);
    return m ? m[1] + ':' + m[2] : '';
  }

  function parseReminders(input) {
    if (Array.isArray(input)) {
      return input.map(function (r) {
        var d = Number(r && r.daysBefore);
        var t = normalizeReminderTime(r && r.time);
        if (!Number.isInteger(d) || d < 0 || d > 365 || !t) {
          throw new Error('Reminder ঠিকমতো লেখা হয়নি। উদাহরণ: 2d 09:00, 0d 07:00');
        }
        return { daysBefore: d, time: t };
      });
    }
    if (isBlank(input)) return [];
    var parts = String(input).split(',');
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i].trim();
      if (!p) continue;
      var m = p.match(/^(\d{1,3})\s*d\s+(\S+)$/i);
      var t = m ? normalizeReminderTime(m[2]) : '';
      if (!m || !t) throw new Error('Reminder ঠিকমতো লেখা হয়নি: "' + p + '"। উদাহরণ: 2d 09:00, 0d 07:00');
      out.push({ daysBefore: Number(m[1]), time: t });
    }
    return out;
  }

  function formatReminders(list) {
    if (!Array.isArray(list)) return '';
    return list.map(function (r) {
      return r.daysBefore + 'd ' + (normalizeReminderTime(r.time) || r.time);
    }).join(', ');
  }

  function parseAttendeeCodes(input) {
    if (Array.isArray(input)) {
      return input.map(function (c) { return String(c).trim(); }).filter(Boolean);
    }
    if (isBlank(input)) return [];
    return String(input).split(',').map(function (c) { return c.trim(); }).filter(Boolean);
  }

  /* Multiple poster/image links. First link is the main poster.
     Accepts an array, or a string with links separated by newline or
     comma (Excel Poster Link cell). Duplicates are removed, order kept.
     Invalid (non http/https) entries throw a Bengali error naming the
     Poster Link field; callers add the row code when importing. */
  function parsePosterLinks(input) {
    var raw;
    if (Array.isArray(input)) raw = input;
    else if (isBlank(input)) raw = [];
    else raw = String(input).split(/[\n,]+/);
    var out = [];
    var seen = {};
    raw.forEach(function (item) {
      var link = String(item === undefined || item === null ? '' : item).trim();
      if (!link) return;
      if (!/^https?:\/\/[^\s]+$/i.test(link)) {
        throw new Error('Poster Link ঠিক নেই: "' + link + '"। প্রতিটা ছবির link https:// দিয়ে শুরু হতে হবে।');
      }
      if (!seen[link]) { seen[link] = true; out.push(link); }
    });
    return out;
  }
  function formatPosterLinks(list) {
    return Array.isArray(list) ? list.join('\n') : '';
  }
  /* Read images from a picnic saved in either shape: new posterLinks
     array, or legacy single posterLink string. Never throws, so old
     data cannot break listing/detail pages. */
  function getPosterLinks(picnic) {
    if (!picnic) return [];
    try {
      if (Array.isArray(picnic.posterLinks) && picnic.posterLinks.length) {
        return parsePosterLinks(picnic.posterLinks);
      }
      if (!isBlank(picnic.posterLink)) return parsePosterLinks(picnic.posterLink);
      if (Array.isArray(picnic.posterLinks)) return [];
    } catch (e) {
      var fallback = Array.isArray(picnic.posterLinks) ? picnic.posterLinks
        : (picnic.posterLink ? [picnic.posterLink] : []);
      return fallback.map(function (x) { return String(x).trim(); }).filter(Boolean);
    }
    return [];
  }
  /* Copy of a picnic with posterLinks filled from legacy posterLink and
     posterLink synced to the first image (for merge/preview/save). */
  function withPosterLinks(picnic) {
    var out = {};
    var src = picnic || {};
    Object.keys(src).forEach(function (k) { out[k] = src[k]; });
    out.posterLinks = getPosterLinks(src);
    out.posterLink = out.posterLinks[0] || '';
    return out;
  }

  /* Excel cell -> 'YYYY-MM-DD' or '' . Accepts Date, Excel serial number,
     'YYYY-MM-DD', 'DD/MM/YYYY', 'DD-MM-YYYY'. Invalid -> throws. */
  function normalizeDate(input) {
    if (isBlank(input)) return '';
    if (input instanceof Date && !isNaN(input)) {
      return input.getUTCFullYear() + '-' + pad(input.getUTCMonth() + 1) + '-' + pad(input.getUTCDate());
    }
    if (typeof input === 'number' && isFinite(input)) {
      // Excel serial date (days since 1899-12-30)
      var d = new Date(Date.UTC(1899, 11, 30) + Math.round(input) * 86400000);
      return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
    }
    var s = String(input).trim();
    var m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (m) return validDate(Number(m[1]), Number(m[2]), Number(m[3]), s);
    m = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
    if (m) return validDate(Number(m[3]), Number(m[2]), Number(m[1]), s);
    throw new Error('তারিখ বোঝা যায়নি: "' + s + '"। YYYY-MM-DD আকারে লিখুন, অথবা তারিখ না থাকলে ঘর blank রাখুন।');
  }
  function pad(n) { return String(n).padStart(2, '0'); }
  function validDate(y, mo, da, raw) {
    var d = new Date(Date.UTC(y, mo - 1, da));
    if (d.getUTCFullYear() !== y || d.getUTCMonth() !== mo - 1 || d.getUTCDate() !== da) {
      throw new Error('তারিখ ঠিক নেই: "' + raw + '"');
    }
    return y + '-' + pad(mo) + '-' + pad(da);
  }

  function normalizeTime(input) {
    if (isBlank(input)) return '';
    if (typeof input === 'number' && isFinite(input) && input >= 0 && input < 1) {
      var mins = Math.round(input * 24 * 60);
      return pad(Math.floor(mins / 60) % 24) + ':' + pad(mins % 60);
    }
    var s = String(input).trim();
    var m = s.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm)?$/i);
    if (!m) throw new Error('সময় বোঝা যায়নি: "' + s + '"। উদাহরণ: 08:00');
    var h = Number(m[1]);
    if (m[3]) {
      if (h < 1 || h > 12) throw new Error('সময় ঠিক নেই: "' + s + '"');
      if (/pm/i.test(m[3]) && h !== 12) h += 12;
      if (/am/i.test(m[3]) && h === 12) h = 0;
    }
    if (h > 23 || Number(m[2]) > 59) throw new Error('সময় ঠিক নেই: "' + s + '"');
    return pad(h) + ':' + m[2];
  }

  /* Import merge rule: blank incoming field preserves existing value;
     literal CLEAR clears the field; anything else replaces. */
  function mergeFields(existing, incoming, fields) {
    var base = existing ? withPosterLinks(existing) : {};
    var out = {};
    fields.forEach(function (f) {
      var v = incoming ? incoming[f] : undefined;
      if (typeof v === 'string' && v.trim().toUpperCase() === 'CLEAR') {
        out[f] = ARRAY_FIELDS[f] ? [] : '';
      } else if (isBlank(v) || (Array.isArray(v) && v.length === 0 && incoming && incoming._blankArrays && incoming._blankArrays[f])) {
        out[f] = base[f] !== undefined ? base[f] : (ARRAY_FIELDS[f] ? [] : '');
      } else if (Array.isArray(v) && v.length === 0 && existing && !incoming._explicitEmpty) {
        // Empty array from a blank Excel cell also preserves.
        out[f] = base[f] !== undefined ? base[f] : [];
      } else {
        out[f] = v;
      }
    });
    return out;
  }

  function sameValue(a, b) {
    return JSON.stringify(a === undefined ? '' : a) === JSON.stringify(b === undefined ? '' : b);
  }

  /* Names of fields whose merged value differs from existing (for preview). */
  function changedFields(existing, merged, fields) {
    if (!existing) return fields.filter(function (f) {
      var v = merged[f];
      return !(isBlank(v) || (Array.isArray(v) && v.length === 0));
    });
    var base = withPosterLinks(existing);
    return fields.filter(function (f) { return !sameValue(base[f], merged[f]); });
  }

  /* Same association + same non-blank date under a different code = possible duplicate. */
  function findDuplicate(picnics, row) {
    if (!row || !row.date) return null;
    var assoc = String(row.association || '').trim();
    if (!assoc) return null;
    for (var i = 0; i < picnics.length; i++) {
      var p = picnics[i];
      if (p.code !== row.code && p.date === row.date &&
          String(p.association || '').trim() === assoc) return p;
    }
    return null;
  }

  /* Excel import sheet detection. Headers are the strongest signal, so an
     Employees sheet can never be read as picnics just because it is the
     first/only sheet (or even if it was renamed to "Picnics"), and vice
     versa. The sheet name is only a fallback when headers are not clear,
     and to break the tie when a sheet somehow has both header sets. */
  function normalizeHeader(h) {
    return String(h === undefined || h === null ? '' : h).trim().toLowerCase().replace(/\s+/g, ' ');
  }
  function classifyImportSheet(name, headers) {
    var hs = {};
    (headers || []).forEach(function (h) { hs[normalizeHeader(h)] = true; });
    var named = normalizeHeader(name);
    var namedType = named === 'picnics' ? 'picnics'
      : named === 'employees' ? 'employees' : null;
    var picnicHeaders = !!hs['code'] && !!(hs['association'] || hs['event']);
    var employeeHeaders = !!hs['code'] && !!hs['name'] &&
      !!(hs['mobile'] || hs['designation']);
    if (picnicHeaders && employeeHeaders) return namedType;
    if (picnicHeaders) return 'picnics';
    if (employeeHeaders) return 'employees';
    return namedType;
  }
  /* sheets: [{name, headers}] -> {picnicSheet, employeeSheet} holding the
     chosen sheet objects (or null). One sheet is never chosen for both. */
  function selectImportSheets(sheets) {
    var picnicSheet = null;
    var employeeSheet = null;
    (sheets || []).forEach(function (sheet) {
      var type = classifyImportSheet(sheet && sheet.name, sheet && sheet.headers);
      if (type === 'picnics' && !picnicSheet) picnicSheet = sheet;
      if (type === 'employees' && !employeeSheet) employeeSheet = sheet;
    });
    return { picnicSheet: picnicSheet, employeeSheet: employeeSheet };
  }

  /* --- Telegram reminders --- */
  var DEFAULT_REMINDERS = [{ daysBefore: 2, time: '09:00' }, { daysBefore: 0, time: '07:00' }];
  var BN_DIGITS_TG = '০১২৩৪৫৬৭৮৯';
  var BN_DAYS_TG = ['রবিবার','সোমবার','মঙ্গলবার','বুধবার','বৃহস্পতিবার','শুক্রবার','শনিবার'];
  var BN_MONTHS_TG = ['জানুয়ারি','ফেব্রুয়ারি','ফেব্রুয়ারি','মার্চ','এপ্রিল','মে','জুন','জুলাই','আগস্ট','সেপ্টেম্বর','অক্টোবর','নভেম্বর','ডিসেম্বর'];
  function bnNumTg(v){return String(v).replace(/[0-9]/g,function(d){return BN_DIGITS_TG[Number(d)];});}
  /* Current date/time in Asia/Dhaka for a given instant. */
  function dhakaParts(now){
    var fmt=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Dhaka',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
    var parts={};
    fmt.formatToParts(now||new Date()).forEach(function(x){parts[x.type]=x.value;});
    return {date:parts.year+'-'+parts.month+'-'+parts.day,
      time:String(parts.hour).padStart(2,'0')+':'+parts.minute,
      minutes:Number(parts.hour)*60+Number(parts.minute)};
  }
  function dayDiff(fromDate,toDate){
    function ms(d){var a=String(d).split('-').map(Number);return Date.UTC(a[0],a[1]-1,a[2]);}
    return Math.round((ms(toDate)-ms(fromDate))/86400000);
  }
  /* Reminders due at `now`: picnic date minus today (Dhaka) equals
     daysBefore, and the current Dhaka time is at or after the reminder
     time on that same calendar day. Cron checks every hour and the
     reminderLog dedupe sends each reminder only once, so a custom time
     (e.g. 17:00) fires at the first hourly check at/after it, while a
     missed reminder is not sent the next day. Dateless picnics never
     remind. Empty reminder list means defaults (2d 09:00, 0d 07:00). */
  function dueReminders(picnic, now){
    if(!picnic || !picnic.date) return [];
    var list=(Array.isArray(picnic.reminders)&&picnic.reminders.length)
      ? picnic.reminders : DEFAULT_REMINDERS;
    var parts=dhakaParts(now);
    var diff=dayDiff(parts.date,picnic.date);
    return list.filter(function(r){
      if(Number(r.daysBefore)!==diff) return false;
      var norm=normalizeReminderTime(r.time);
      if(!norm) return false;
      var t=norm.split(':').map(Number);
      var rem=t[0]*60+t[1];
      return parts.minutes>=rem;
    }).map(function(r){return {daysBefore:Number(r.daysBefore),time:normalizeReminderTime(r.time)};});
  }
  /* Dedupe key. Group reminders keep the original key shape; private
     reminders add the employee code so each attendee is tracked
     separately. Picnic date is part of the key, so a date change
     allows a fresh reminder. */
  function reminderKey(picnic, reminder, employeeCode){
    var base=[picnic.code,picnic.date,reminder.daysBefore+'d',reminder.time].join('|');
    return employeeCode ? base+'|emp:'+employeeCode : base;
  }
  /* Telegram /start deep-link parameter: only A-Za-z0-9_- allowed,
     max 64 chars. Employee codes already fit; anything else becomes _. */
  function telegramStartParam(code){
    return String(code||'').trim().replace(/[^A-Za-z0-9_-]/g,'_').slice(0,64);
  }
  function telegramConnectLink(code){
    return 'https://t.me/aclelectrical_bot?start='+telegramStartParam(code);
  }
  /* Ready-to-forward Bengali message for one employee: greeting with
     name, why connect, tappable personal link on its own line.
     **bold** renders in Telegram. */
  function telegramConnectMessage(employee){
    var name = employee && employee.name ? String(employee.name).trim() : '';
    var code = employee && employee.code ? employee.code : '';
    return [
      'আসসালামু আলাইকুম' + (name ? ' **' + name + '**' : '') + ',',
      '',
      '🔔 **ACL Electrical — পিকনিক Reminder**',
      '',
      'এখন থেকে পিকনিকের reminder Telegram-এ আপনার private message-এ পাবেন — ' +
      'শুধু যে পিকনিকে আপনি যাবেন, সেটারই। অন্য কেউ বিরক্ত হবে না।',
      '',
      'Connect করতে নিচের link-এ click করে **Start** চাপুন:',
      '',
      '👉 ' + telegramConnectLink(code),
      '',
      'Connect হলে bot আপনাকে confirmation message পাঠাবে। একবার connect করলেই হবে, ' +
      'এরপর সব পিকনিকের reminder এখানেই আসবে।',
      '',
      'ধন্যবাদ — **ACL Electrical**'
    ].join('\n');
  }
  /* Ready-to-forward instruction for everyone: bot link + Start +
     mobile-number share, no personal link needed. */
  function telegramInstructionsMessage(){
    return [
      'আসসালামু আলাইকুম সবাইকে,',
      '',
      '🔔 **ACL Electrical — পিকনিক Reminder**',
      '',
      'এখন থেকে পিকনিকের reminder Telegram-এ private message-এ পাবেন — ' +
      'শুধু যে পিকনিকে আপনি যাবেন, সেটারই। অন্য কেউ বিরক্ত হবে না।',
      '',
      '**Connect করতে মাত্র ৩টি ধাপ:**',
      '',
      '১. নিচের link-এ click করে bot খুলুন:',
      '👉 https://t.me/aclelectrical_bot',
      '',
      '২. **Start** চাপুন',
      '',
      '৩. **"📱 Mobile Number Share করুন"** button চেপে নিজের mobile number share করুন',
      '',
      'Connect হলে bot আপনাকে confirmation message পাঠাবে। একবার connect করলেই হবে, ' +
      'এরপর সব পিকনিকের reminder এখানেই আসবে।',
      '',
      'ধন্যবাদ — **ACL Electrical**'
    ].join('\n');
  }
  /* One message listing every pending employee's personal link,
     each name bold with its link on the next line. */
  function telegramAllConnectLinksMessage(employees){
    var lines = [
      'আসসালামু আলাইকুম সবাইকে,',
      '',
      '🔔 **ACL Electrical — পিকনিক Reminder**',
      '',
      'পিকনিকের reminder Telegram-এ private message-এ পেতে নিজের নামের link-এ ' +
      'click করে **Start** চাপুন। একবার connect করলেই হবে।',
      '',
      '⚠️ প্রত্যেকে শুধু নিজের নামের link-টাই ব্যবহার করবেন, অন্যেরটা নয়।',
      ''
    ];
    (employees || []).forEach(function(e){
      lines.push('**' + (e.name || e.code) + '**');
      lines.push('👉 ' + telegramConnectLink(e.code));
      lines.push('');
    });
    lines.push('Connect হলে bot confirmation message পাঠাবে।');
    lines.push('');
    lines.push('ধন্যবাদ — **ACL Electrical**');
    return lines.join('\n');
  }
  function isValidTelegramChatId(v){
    return /^-?\d+$/.test(String(v===undefined||v===null?'':v).trim());
  }
  /* Expected Telegram username set by admin on the employee record.
     Stored normalized (no @, lowercase); when that username messages
     the bot, the employee auto-connects. */
  function normalizeTelegramUsername(v){
    return String(v===undefined||v===null?'':v).trim().replace(/^@+/,'').toLowerCase();
  }
  function isValidTelegramUsername(v){
    return /^[a-z0-9_]{5,32}$/.test(normalizeTelegramUsername(v));
  }
  /* Bangladesh mobile -> 01XXXXXXXXX, or '' when not recognizable.
     Accepts +8801..., 8801..., 01..., spaces/dashes, Bengali digits. */
  function normalizeBdMobile(v){
    var s=String(v===undefined||v===null?'':v)
      .replace(/[০-৯]/g,function(d){return String(BN_DIGITS_TG.indexOf(d));})
      .replace(/\D/g,'');
    if(s.length===13&&s.indexOf('8801')===0) s='0'+s.slice(3);
    else if(s.length===10&&s.charAt(0)==='1') s='0'+s;
    return /^01\d{9}$/.test(s)?s:'';
  }
  function escapeTelegramHtml(v){
    return String(v===undefined||v===null?'':v)
      .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  }
  function formatDateBnTg(dateStr){
    var a=String(dateStr).split('-').map(Number);
    var dt=new Date(Date.UTC(a[0],a[1]-1,a[2]));
    return bnNumTg(a[2])+' '+BN_MONTHS_TG[a[1]-1]+' '+bnNumTg(a[0])+', '+BN_DAYS_TG[dt.getUTCDay()];
  }
  /* Reminder text. Attendee list is name + phone number, NO
     designation (user: "podobi list e dorkar nai", "phone number
     thakok"). opts lets the
     caption builder shorten fields / cap the attendee list. */
  function buildTelegramMessage(picnic, reminder, siteUrl, employee, opts){
    opts=opts||{};
    var d=Number(reminder.daysBefore);
    var heading=d===0?'আজ পিকনিক':d===1?'আগামীকাল পিকনিক':bnNumTg(d)+' দিন পর পিকনিক';
    var lines=['🔔 <b>'+heading+'</b>',''];
    var greetName=opts.greetingName!==undefined?opts.greetingName:(employee&&employee.name);
    if(greetName){
      lines.push('প্রিয় '+escapeTelegramHtml(greetName)+',','');
    }
    var association=opts.association!==undefined?opts.association:picnic.association;
    var event=opts.event!==undefined?opts.event:picnic.event;
    if(association) lines.push('<b>'+escapeTelegramHtml(association)+'</b>');
    if(event) lines.push(escapeTelegramHtml(event));
    if(picnic.date) lines.push('📅 '+formatDateBnTg(picnic.date)+
      (picnic.time?' · 🕗 '+bnNumTg(picnic.time):''));
    var venue=opts.venue!==undefined?opts.venue:
      [picnic.venue,picnic.address].filter(Boolean).join(', ');
    if(venue) lines.push('📍 '+escapeTelegramHtml(venue));
    var attendees=Array.isArray(picnic.attendees)?picnic.attendees:[];
    if(attendees.length){
      var limit=opts.attendeeLimit===undefined?attendees.length:
        Math.max(0,Math.min(attendees.length,opts.attendeeLimit));
      lines.push('','👥 <b>যারা যাবেন:</b>');
      attendees.slice(0,limit).forEach(function(a, i){
        lines.push(bnNumTg(i+1)+'. '+escapeTelegramHtml(a.name)+
          (a.mobile?' — '+escapeTelegramHtml(a.mobile):''));
      });
      if(limit<attendees.length){
        lines.push('+আরও '+bnNumTg(attendees.length-limit)+' জন');
      }
    }
    if(siteUrl&&picnic.slug){
      lines.push('','🔗 '+escapeTelegramHtml(String(siteUrl).replace(/\/+$/,'')+'/picnic/'+picnic.slug));
    }
    return lines.join('\n');
  }
  function formatTelegramMessage(picnic, reminder, siteUrl, employee){
    return buildTelegramMessage(picnic, reminder, siteUrl, employee, null);
  }
  /* Photo caption version: Telegram caps captions at 1024 chars.
     Keep heading/date/link always; shorten long venue/event/
     association first, then cap the attendee name list with
     "+আরও X জন", then shorten further if still over. The picnic
     URL is never dropped. prefix (e.g. test label) counts too. */
  var TELEGRAM_CAPTION_LIMIT=1024;
  function shortenText(v, max){
    var chars=Array.from(String(v||''));
    if(chars.length<=max) return String(v||'');
    return chars.slice(0,Math.max(0,max-1)).join('').trim()+'…';
  }
  function formatTelegramCaption(picnic, reminder, siteUrl, employee, prefix){
    var head=prefix?String(prefix)+'\n\n':'';
    var full=head+formatTelegramMessage(picnic, reminder, siteUrl, employee);
    if(full.length<=TELEGRAM_CAPTION_LIMIT) return full;
    var attendees=Array.isArray(picnic.attendees)?picnic.attendees:[];
    var opts={
      association:String(picnic.association||''),
      event:String(picnic.event||''),
      venue:[picnic.venue,picnic.address].filter(Boolean).join(', '),
      greetingName:employee&&employee.name?String(employee.name):'',
      attendeeLimit:attendees.length
    };
    function build(){ return head+buildTelegramMessage(picnic, reminder, siteUrl, employee, opts); }
    var text=build();
    /* 1) Cap very long descriptive fields, names stay. */
    ['venue','event','association'].forEach(function(k){
      if(text.length>TELEGRAM_CAPTION_LIMIT && opts[k].length>140){
        opts[k]=shortenText(opts[k],140); text=build();
      }
    });
    /* 2) Drop attendee names from the end, "+আরও X জন" remains. */
    while(text.length>TELEGRAM_CAPTION_LIMIT && opts.attendeeLimit>0){
      opts.attendeeLimit--; text=build();
    }
    /* 3) Still over: shorten the longest remaining field. */
    var guard=0;
    while(text.length>TELEGRAM_CAPTION_LIMIT && guard++<60){
      var keys=['venue','event','association','greetingName']
        .filter(function(k){ return opts[k].length>10; })
        .sort(function(a,b){ return opts[b].length-opts[a].length; });
      if(!keys.length) break;
      var key=keys[0];
      var over=text.length-TELEGRAM_CAPTION_LIMIT;
      opts[key]=shortenText(opts[key], Math.max(10, Array.from(opts[key]).length-over-1));
      text=build();
    }
    return text;
  }
  function isCronAuthorized(authHeader, secret){
    if(!secret) return false;
    /* Vercel Cron sends "Bearer <CRON_SECRET>" exactly as stored, so
       symbols or inner spaces in the secret still match. Only outer
       whitespace is normalized: a secret saved with a stray leading/
       trailing space would otherwise never match, because header
       values are trimmed in transit. The secret itself must still
       match in full; nothing is weakened. */
    var given=String(authHeader||'').trim();
    return given===('Bearer '+secret).trim() ||
      given==='Bearer '+String(secret).trim();
  }
  /* Telegram setWebhook secret_token rules: 1-256 chars, only
     A-Z a-z 0-9 _ - (no space or other symbols). Same safe charset
     is recommended for CRON_SECRET. */
  function isValidSecretToken(secret){
    return typeof secret==='string' && /^[A-Za-z0-9_-]{1,256}$/.test(secret);
  }
  /* Summarize Telegram getWebhookInfo for the dashboard. Active only
     when the webhook URL is exactly this site's /api/telegram-webhook.
     Only host+path is exposed, never any token/secret. */
  function webhookStatusFromInfo(info, expectedUrl){
    var url = info && typeof info.url === 'string' ? info.url : '';
    var hostPath = '';
    if (url) {
      try {
        var u = new URL(url);
        hostPath = u.host + u.pathname;
      } catch (e) { hostPath = ''; }
    }
    var lastErrorDate = null;
    if (info && info.last_error_date) {
      var d = new Date(info.last_error_date * 1000);
      if (!isNaN(d.getTime())) lastErrorDate = d.toISOString();
    }
    return {
      webhookActive: !!url && url === expectedUrl,
      webhookUrl: hostPath,
      pendingUpdateCount: (info && typeof info.pending_update_count === 'number')
        ? info.pending_update_count : 0,
      lastErrorMessage: (info && info.last_error_message)
        ? String(info.last_error_message).slice(0, 300) : '',
      lastErrorDate: lastErrorDate
    };
  }

  /* --- Dashboard routes: every section has its own URL --- */
  var DASHBOARD_SECTIONS = ['overview', 'picnics', 'employees', 'subscribers', 'inbox', 'excel', 'telegram'];
  function normalizePath(path){
    var p = String(path || '/').split('?')[0].split('#')[0];
    if (p.charAt(0) !== '/') p = '/' + p;
    return p.replace(/\/+$/, '') || '/';
  }
  /* '/dashboard' -> 'overview', '/dashboard/employees' -> 'employees',
     unknown dashboard sub-path -> null, non-dashboard -> null. */
  function dashboardSectionFromPath(path){
    var p = normalizePath(path);
    if (p === '/dashboard') return 'overview';
    var m = p.match(/^\/dashboard\/([a-z]+)$/);
    if (m && DASHBOARD_SECTIONS.indexOf(m[1]) !== -1 && m[1] !== 'overview') return m[1];
    return null;
  }
  function isDashboardPath(path){
    var p = normalizePath(path);
    return p === '/dashboard' || p.indexOf('/dashboard/') === 0;
  }
  function dashboardPathForSection(section){
    return (!section || section === 'overview')
      ? '/dashboard' : '/dashboard/' + section;
  }
  /* Only allow returning to a known dashboard URL after login,
     never to an external or arbitrary path. */
  function safeLoginNext(next){
    var section = dashboardSectionFromPath(next);
    return section ? dashboardPathForSection(section) : '/dashboard';
  }


  /* Notice message sent from dashboard: plain admin text, HTML-escaped
     so < > & in the text can never break Telegram formatting. */
  function formatNoticeMessage(text){
    return '📢 <b>ACL Electrical</b>\n\n' + escapeTelegramHtml(String(text||'').trim());
  }
  /* Recipients for a notice: dedupe by Telegram chat id so a person who
     is both subscriber and employee gets the message only once. */
  function dedupeRecipients(list){
    var seen={}, out=[];
    (list||[]).forEach(function(r){
      var id=String((r&&r.chatId)||'').trim();
      if(!id||seen[id]) return;
      seen[id]=true;
      out.push({chatId:id, name:(r&&r.name)||'', kind:(r&&r.kind)||''});
    });
    return out;
  }
  function subscriberDisplayName(s){
    s=s||{};
    return s.name || s.displayName ||
      (s.telegramUsername ? '@'+s.telegramUsername : '') || 'নাম নেই';
  }
  /* Manual admin linking of a registered subscriber to an employee.
     Warnings the admin must see/confirm before linking:
     - replace: employee already connected to a different Telegram
     - move: subscriber already linked to a different employee
     - mobile-mismatch: both mobiles present but different numbers
       (warning only; admin may still proceed) */
  function subscriberLinkWarnings(sub, emp){
    sub=sub||{}; emp=emp||{};
    var warnings=[];
    if(emp.telegramChatId &&
        String(emp.telegramChatId)!==String(sub.telegramChatId||'')){
      warnings.push('replace');
    }
    if(sub.employeeCode && String(sub.employeeCode)!==String(emp.code||'')){
      warnings.push('move');
    }
    var subMobile=normalizeBdMobile(sub.mobile);
    var empMobile=normalizeBdMobile(emp.mobile);
    if(subMobile&&empMobile&&subMobile!==empMobile){
      warnings.push('mobile-mismatch');
    }
    return warnings;
  }

  /* --- Public picnic calendar (home page, no login) --- */
  var DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
  function isValidDateStr(v){
    if(!DATE_RE.test(String(v||''))) return false;
    var a=String(v).split('-').map(Number);
    var d=new Date(Date.UTC(a[0],a[1]-1,a[2]));
    return d.getUTCFullYear()===a[0]&&d.getUTCMonth()===a[1]-1&&d.getUTCDate()===a[2];
  }
  /* { 'YYYY-MM-DD': [picnic, ...] } — dateless/invalid-date picnics
     are left out (they still show in the card list below). */
  function picnicsByDate(picnics){
    var map={};
    (picnics||[]).forEach(function(p){
      if(!p||!isValidDateStr(p.date)) return;
      if(!map[p.date]) map[p.date]=[];
      map[p.date].push(p);
    });
    Object.keys(map).forEach(function(k){
      map[k].sort(function(a,b){
        return String(a.time||'').localeCompare(String(b.time||'')) ||
          String(a.code||'').localeCompare(String(b.code||''));
      });
    });
    return map;
  }
  function addCalendarMonths(year, month, delta){
    var total=(Number(year)*12+(Number(month)-1))+Number(delta||0);
    return { year: Math.floor(total/12), month: (total%12)+1 };
  }
  /* Month grid, weeks starting Sunday (রবিবার). Cells outside the
     month are null. Each cell: {date, day, weekday, picnics,
     isToday, isPast}. todayStr is 'YYYY-MM-DD' (Asia/Dhaka). */
  function calendarMonth(year, month, picnics, todayStr){
    year=Number(year); month=Number(month);
    var byDate=picnicsByDate(picnics);
    var firstWeekday=new Date(Date.UTC(year,month-1,1)).getUTCDay();
    var daysInMonth=new Date(Date.UTC(year,month,0)).getUTCDate();
    var cells=[];
    for(var i=0;i<firstWeekday;i++) cells.push(null);
    for(var day=1;day<=daysInMonth;day++){
      var date=year+'-'+pad(month)+'-'+pad(day);
      cells.push({
        date: date, day: day,
        weekday: new Date(Date.UTC(year,month-1,day)).getUTCDay(),
        picnics: byDate[date]||[],
        isToday: date===todayStr,
        isPast: !!todayStr && date<todayStr
      });
    }
    while(cells.length%7!==0) cells.push(null);
    var weeks=[];
    for(var w=0;w<cells.length;w+=7) weeks.push(cells.slice(w,w+7));
    return { year: year, month: month, weeks: weeks };
  }
  /* First month to show: current month when it still has a picnic
     today-or-later; otherwise the nearest upcoming picnic's month
     (so in late December the January picnics are what people see);
     otherwise the current month. */
  function initialCalendarMonth(picnics, todayStr){
    var t=String(todayStr||'').split('-').map(Number);
    var current={ year: t[0], month: t[1] };
    var dates=Object.keys(picnicsByDate(picnics)).sort();
    var upcoming=dates.filter(function(d){ return d>=todayStr; });
    if(!upcoming.length) return current;
    var next=upcoming[0].split('-').map(Number);
    if(next[0]===current.year&&next[1]===current.month) return current;
    /* Only jump forward when this month has nothing left. */
    var thisMonthLeft=upcoming.some(function(d){
      var a=d.split('-').map(Number);
      return a[0]===current.year&&a[1]===current.month;
    });
    return thisMonthLeft?current:{ year: next[0], month: next[1] };
  }
  /* Nearest picnic date today-or-later, or '' when none. */
  function nextPicnicDate(picnics, todayStr){
    var dates=Object.keys(picnicsByDate(picnics)).sort();
    for(var i=0;i<dates.length;i++) if(dates[i]>=todayStr) return dates[i];
    return '';
  }
  /* Public home list order: upcoming (today included) first, nearest
     date first; dateless next; past last, most recent past first.
     todayStr is 'YYYY-MM-DD' (Asia/Dhaka). Admin list keeps its own
     rule (dateless on top) and does not use this. */
  function picnicTimeGroup(p, todayStr){
    if(!p||!isValidDateStr(p.date)) return 1;
    return p.date>=todayStr?0:2;
  }
  function sortPublicPicnics(picnics, todayStr){
    return (picnics||[]).slice().sort(function(a,b){
      var ga=picnicTimeGroup(a,todayStr), gb=picnicTimeGroup(b,todayStr);
      if(ga!==gb) return ga-gb;
      if(ga===0&&a.date!==b.date) return a.date<b.date?-1:1;
      if(ga===2&&a.date!==b.date) return a.date>b.date?-1:1;
      return String((a&&a.time)||'').localeCompare(String((b&&b.time)||'')) ||
        String((a&&a.code)||'').localeCompare(String((b&&b.code)||''));
    });
  }

  return {
    PICNIC_FIELDS: PICNIC_FIELDS,
    EMPLOYEE_FIELDS: EMPLOYEE_FIELDS,
    isBlank: isBlank,
    parseReminders: parseReminders,
    formatReminders: formatReminders,
    parseAttendeeCodes: parseAttendeeCodes,
    parsePosterLinks: parsePosterLinks,
    formatPosterLinks: formatPosterLinks,
    getPosterLinks: getPosterLinks,
    withPosterLinks: withPosterLinks,
    normalizeDate: normalizeDate,
    normalizeTime: normalizeTime,
    mergeFields: mergeFields,
    changedFields: changedFields,
    findDuplicate: findDuplicate,
    isValidSlug: isValidSlug,
    normalizeSlug: normalizeSlug,
    slugifyHint: slugifyHint,
    autoSlugBase: autoSlugBase,
    uniqueSlug: uniqueSlug,
    classifyImportSheet: classifyImportSheet,
    selectImportSheets: selectImportSheets,
    DEFAULT_REMINDERS: DEFAULT_REMINDERS,
    dhakaParts: dhakaParts,
    dueReminders: dueReminders,
    reminderKey: reminderKey,
    telegramStartParam: telegramStartParam,
    telegramConnectLink: telegramConnectLink,
    telegramConnectMessage: telegramConnectMessage,
    telegramInstructionsMessage: telegramInstructionsMessage,
    telegramAllConnectLinksMessage: telegramAllConnectLinksMessage,
    isValidTelegramChatId: isValidTelegramChatId,
    normalizeTelegramUsername: normalizeTelegramUsername,
    isValidTelegramUsername: isValidTelegramUsername,
    normalizeBdMobile: normalizeBdMobile,
    escapeTelegramHtml: escapeTelegramHtml,
    formatTelegramMessage: formatTelegramMessage,
    formatTelegramCaption: formatTelegramCaption,
    TELEGRAM_CAPTION_LIMIT: TELEGRAM_CAPTION_LIMIT,
    isCronAuthorized: isCronAuthorized,
    isValidSecretToken: isValidSecretToken,
    webhookStatusFromInfo: webhookStatusFromInfo,
    formatNoticeMessage: formatNoticeMessage,
    dedupeRecipients: dedupeRecipients,
    subscriberDisplayName: subscriberDisplayName,
    subscriberLinkWarnings: subscriberLinkWarnings,
    DASHBOARD_SECTIONS: DASHBOARD_SECTIONS,
    normalizePath: normalizePath,
    dashboardSectionFromPath: dashboardSectionFromPath,
    isDashboardPath: isDashboardPath,
    dashboardPathForSection: dashboardPathForSection,
    safeLoginNext: safeLoginNext,
    isValidDateStr: isValidDateStr,
    picnicsByDate: picnicsByDate,
    addCalendarMonths: addCalendarMonths,
    calendarMonth: calendarMonth,
    initialCalendarMonth: initialCalendarMonth,
    nextPicnicDate: nextPicnicDate,
    picnicTimeGroup: picnicTimeGroup,
    sortPublicPicnics: sortPublicPicnics
  };
});
