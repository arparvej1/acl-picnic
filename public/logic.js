/* Shared logic for acl-picnic: used in browser (window.PicnicLogic) and in api/index.js (require). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PicnicLogic = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var PICNIC_FIELDS = ['slug', 'association', 'event', 'date', 'time', 'venue', 'address',
    'chiefGuest', 'posterLinks', 'attendeeCodes', 'reminders', 'note'];
  var EMPLOYEE_FIELDS = ['name', 'mobile', 'designation'];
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

  function parseReminders(input) {
    if (Array.isArray(input)) {
      return input.map(function (r) {
        var d = Number(r && r.daysBefore);
        var t = String((r && r.time) || '').trim();
        if (!Number.isInteger(d) || d < 0 || d > 365 || !/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) {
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
      var m = p.match(/^(\d{1,3})\s*d\s+([01]\d|2[0-3]):([0-5]\d)$/i);
      if (!m) throw new Error('Reminder ঠিকমতো লেখা হয়নি: "' + p + '"। উদাহরণ: 2d 09:00, 0d 07:00');
      out.push({ daysBefore: Number(m[1]), time: m[2] + ':' + m[3] });
    }
    return out;
  }

  function formatReminders(list) {
    if (!Array.isArray(list)) return '';
    return list.map(function (r) { return r.daysBefore + 'd ' + r.time; }).join(', ');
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
    selectImportSheets: selectImportSheets
  };
});
