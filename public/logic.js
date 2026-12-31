/* Shared logic for acl-picnic: used in browser (window.PicnicLogic) and in api/index.js (require). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PicnicLogic = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var PICNIC_FIELDS = ['association', 'event', 'date', 'time', 'venue', 'address',
    'chiefGuest', 'posterLink', 'attendeeCodes', 'reminders', 'note'];
  var EMPLOYEE_FIELDS = ['name', 'mobile', 'designation'];
  var ARRAY_FIELDS = { attendeeCodes: true, reminders: true };

  function isBlank(v) {
    return v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
  }

  /* "2d 09:00, 0d 07:00" -> [{daysBefore:2,time:'09:00'},{daysBefore:0,time:'07:00'}]
     Blank -> []. Invalid part -> throws Error with Bengali message. */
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
    var base = existing || {};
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
    return fields.filter(function (f) { return !sameValue(existing[f], merged[f]); });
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

  return {
    PICNIC_FIELDS: PICNIC_FIELDS,
    EMPLOYEE_FIELDS: EMPLOYEE_FIELDS,
    isBlank: isBlank,
    parseReminders: parseReminders,
    formatReminders: formatReminders,
    parseAttendeeCodes: parseAttendeeCodes,
    normalizeDate: normalizeDate,
    normalizeTime: normalizeTime,
    mergeFields: mergeFields,
    changedFields: changedFields,
    findDuplicate: findDuplicate
  };
});
