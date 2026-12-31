'use strict';
const L = window.PicnicLogic;
const state = { picnics: [], employees: [], admin: false, search: '',
  subscribers: [], notices: [], subSearch: '',
  selectedSubs: new Set(), selectedEmps: new Set(), subscribersLoaded: false,
  inboxConversations: [], inboxSubscribers: [], inboxAdmin: null,
  inboxSearch: '', inboxSelected: '', inboxMessages: [], inboxSender: null,
  inboxUnread: 0, inboxAdminPickerOpen: false,
  calYear: null, calMonth: null, calSelectedDate: '' };
const $ = (id) => document.getElementById(id);
const BN_DAYS = ['রবিবার', 'সোমবার', 'মঙ্গলবার', 'বুধবার', 'বৃহস্পতিবার', 'শুক্রবার', 'শনিবার'];
const BN_MONTHS = ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই',
  'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'];
const BN_DIGITS = '০১২৩৪৫৬৭৮৯';
let ROUTE = L.normalizePath(window.location.pathname);
const DASHBOARD_TITLES = {
  overview: 'Dashboard — ACL Picnic',
  picnics: 'পিকনিক — Dashboard — ACL Picnic',
  employees: 'Employee List — Dashboard — ACL Picnic',
  subscribers: 'Subscriber — Dashboard — ACL Picnic',
  inbox: 'Inbox — Dashboard — ACL Picnic',
  excel: 'Excel Import / Export — Dashboard — ACL Picnic',
  telegram: 'Telegram Reminder — Dashboard — ACL Picnic'
};
const FIELD_LABELS = {
  slug: 'SEO URL (Slug)', association: 'সমিতি', event: 'অনুষ্ঠান', date: 'তারিখ', time: 'সময়', venue: 'স্থান',
  address: 'ঠিকানা', chiefGuest: 'প্রধান অতিথি', posterLink: 'ছবি (Poster Link)', posterLinks: 'ছবি (Poster Link)',
  attendeeCodes: 'কে কে যাবে', reminders: 'Reminder', note: 'Note',
  name: 'নাম', mobile: 'মোবাইল', designation: 'পদবী', telegramChatId: 'Telegram Chat ID', telegramUsernameExpected: 'Telegram Username'
};

function bnNum(s) { return String(s).replace(/[0-9]/g, (d) => BN_DIGITS[Number(d)]); }
function esc(s) {
  return String(s === undefined || s === null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function formatDateBn(dateStr) {
  if (!dateStr) return '';
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return bnNum(d) + ' ' + BN_MONTHS[m - 1] + ' ' + bnNum(y) + ', ' + BN_DAYS[dt.getUTCDay()];
}
function formatTimeBn(timeStr) {
  if (!timeStr) return '';
  const [h, m] = timeStr.split(':').map(Number);
  const period = h < 12 ? 'সকাল' : (h < 17 ? 'দুপুর' : (h < 20 ? 'সন্ধ্যা' : 'রাত'));
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return period + ' ' + bnNum(h12) + ':' + bnNum(String(m).padStart(2, '0'));
}
function toast(msg, isError) {
  const t = $('toast');
  t.textContent = msg;
  t.className = 'toast' + (isError ? ' error' : '');
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.add('hidden'), 4200);
}
async function api(path, options) {
  const resp = await fetch(path, Object.assign(
    { headers: { 'Content-Type': 'application/json' } }, options || {}));
  const data = await resp.json().catch(() => null);
  if (!resp.ok || !data || data.ok === false) {
    throw new Error((data && data.error) || 'কিছু একটা ভুল হয়েছে। আবার চেষ্টা করুন।');
  }
  return data;
}
function picnicUrl(p) { return p && p.slug ? '/picnic/' + p.slug : ''; }
async function sharePicnicLink(p) {
  const url = window.location.origin + picnicUrl(p);
  const title = [p.association, p.event].filter(Boolean).join(' — ');
  if (navigator.share) {
    try { await navigator.share({ title, url }); } catch (e) { /* user cancelled */ }
    return;
  }
  try {
    await navigator.clipboard.writeText(url);
    toast('✅ Link copy হয়েছে: ' + url);
  } catch (e) {
    const t = document.createElement('textarea');
    t.value = url; document.body.appendChild(t); t.select();
    try { document.execCommand('copy'); toast('✅ Link copy হয়েছে: ' + url); }
    catch (err) { toast(url); }
    document.body.removeChild(t);
  }
}
async function copyText(text, okMsg) {
  try { await navigator.clipboard.writeText(text); toast(okMsg || '✅ Copy হয়েছে।'); }
  catch (e) {
    const t = document.createElement('textarea');
    t.value = text; document.body.appendChild(t); t.select();
    try { document.execCommand('copy'); toast(okMsg || '✅ Copy হয়েছে।'); }
    catch (err) { toast(text); }
    document.body.removeChild(t);
  }
}
function imagesOf(p) { return L.getPosterLinks(p); }
function employeeByCode(code) { return state.employees.find((e) => e.code === code); }
function sortDated(list) {
  return list.slice().sort((a, b) => {
    if (!a.date && !b.date) return String(a.code).localeCompare(String(b.code));
    if (!a.date) return 1;
    if (!b.date) return -1;
    return a.date < b.date ? -1 : (a.date > b.date ? 1 : String(a.code).localeCompare(String(b.code)));
  });
}
function matchesSearch(p) {
  if (!state.search) return true;
  const hay = [p.code, p.slug, p.association, p.event, p.venue, p.address, p.chiefGuest, p.note,
    (p.attendees || []).map((a) => a.name + ' ' + a.mobile + ' ' + a.designation).join(' '), imagesOf(p).join(' ')
  ].join(' ').toLowerCase();
  return hay.includes(state.search.toLowerCase());
}

function renderCards() {
  const today = L.dhakaParts(new Date()).date;
  const list = L.sortPublicPicnics(state.picnics, today).filter(matchesSearch);
  const upcoming = list.filter((p) => L.picnicTimeGroup(p, today) !== 2);
  const past = list.filter((p) => L.picnicTimeGroup(p, today) === 2);
  $('emptyMsg').classList.toggle('hidden', list.length > 0);
  $('upcomingSection').classList.toggle('hidden', !upcoming.length);
  $('pastSection').classList.toggle('hidden', !past.length);
  $('upcomingTitle').textContent = '🌳 সামনের পিকনিক (' + bnNum(upcoming.length) + 'টি)';
  $('pastTitle').textContent = '🕘 হয়ে যাওয়া পিকনিক (' + bnNum(past.length) + 'টি)';
  const cardHtml = (p) => {
    const isPast = L.picnicTimeGroup(p, today) === 2;
    const dateBadge = p.date
      ? '<span class="badge ' + (isPast ? 'badge-past' : 'badge-date') + '">📅 ' +
        esc(formatDateBn(p.date)) + '</span>' +
        (isPast ? ' <span class="badge badge-past">হয়ে গেছে</span>' : '')
      : '<span class="badge badge-nodate">তারিখ দেওয়া হয়নি</span>';
    const attendees = (p.attendees || []).length
      ? '<div class="attendees"><h4>কে কে যাবে (' + bnNum(p.attendees.length) + ' জন)</h4><ul>' +
        p.attendees.map((a) => '<li><b>' + esc(a.name) + '</b>' +
          (a.designation ? ' — ' + esc(a.designation) : '') +
          (a.mobile ? ' · <a href="tel:' + esc(a.mobile) + '">' + esc(bnNum(a.mobile)) + '</a>' : '') +
          '</li>').join('') + '</ul></div>'
      : '';
    const url = picnicUrl(p);
    const images = imagesOf(p);
    return '<article class="card' + (isPast ? ' card-past' : '') + '">' +
      (images.length
        ? '<div class="poster-wrap">' +
          (url ? '<a class="poster-link" href="' + esc(url) + '">' : '') +
          '<img class="poster" src="' + esc(images[0]) + '" alt="পোস্টার" loading="lazy">' +
          (url ? '</a>' : '') +
          (images.length > 1 ? '<span class="image-count-badge">🖼️ ' + bnNum(images.length) + 'টি ছবি</span>' : '') +
          '</div>'
        : '') +
      '<div class="card-body">' +
      '<div class="assoc">' + esc(p.association) + '</div>' +
      '<h3>' + (url ? '<a href="' + esc(url) + '">' : '') + esc(p.event || 'বনভোজন') +
      (url ? '</a>' : '') + '</h3>' +
      '<div>' + dateBadge + (p.time ? ' <span class="badge badge-date">🕗 ' + esc(formatTimeBn(p.time)) + '</span>' : '') + '</div>' +
      (p.venue ? '<div class="meta"><b>স্থান:</b> ' + esc(p.venue) + (p.address ? ', ' + esc(p.address) : '') + '</div>' : '') +
      (p.chiefGuest ? '<div class="meta"><b>প্রধান অতিথি:</b> ' + esc(p.chiefGuest) + '</div>' : '') +
      attendees +
      (p.note ? '<div class="note">' + esc(p.note) + '</div>' : '') +
      (url ? '<div class="card-actions"><a class="detail-link" href="' + esc(url) +
        '">বিস্তারিত দেখুন →</a>' +
        '<button class="btn btn-small" data-share-picnic="' + esc(p.code) +
        '" type="button">🔗 Link Copy</button></div>' : '') +
      '</div></article>';
  };
  $('upcomingGrid').innerHTML = upcoming.map(cardHtml).join('');
  $('pastGrid').innerHTML = past.map(cardHtml).join('');
  document.querySelectorAll('[data-share-picnic]').forEach((b) =>
    b.addEventListener('click', () =>
      sharePicnicLink(state.picnics.find((x) => x.code === b.dataset.sharePicnic))));
}

/* ---------- Public picnic calendar (home page, no login) ---------- */
function ensureCalendarState() {
  if (state.calYear) return;
  const today = L.dhakaParts(new Date()).date;
  const init = L.initialCalendarMonth(state.picnics, today);
  state.calYear = init.year;
  state.calMonth = init.month;
  state.calSelectedDate = L.nextPicnicDate(state.picnics, today) || today;
}
function renderCalendarInfo() {
  const box = $('calendarInfo');
  if (!box) return;
  const date = state.calSelectedDate;
  const list = (L.picnicsByDate(state.picnics)[date] || []);
  if (!date) { box.innerHTML = ''; return; }
  if (!list.length) {
    box.innerHTML = '<p class="hint">📅 ' + esc(formatDateBn(date)) +
      ' — এই তারিখে কোনো পিকনিক নেই। সবুজ তারিখে click করুন।</p>';
    return;
  }
  box.innerHTML = '<h4>📅 ' + esc(formatDateBn(date)) +
    (list.length > 1 ? ' — ' + bnNum(list.length) + 'টি পিকনিক' : '') + '</h4>' +
    list.map((p) => {
      const url = picnicUrl(p);
      const images = imagesOf(p);
      const attendees = p.attendees || [];
      return '<div class="calendar-info-item">' +
        (images.length ? '<img class="calendar-thumb" src="' + esc(images[0]) +
          '" alt="পোস্টার" loading="lazy">' : '') +
        '<div class="calendar-info-main">' +
        '<div class="assoc">' + esc(p.association) + '</div>' +
        '<div class="calendar-info-event">' + esc(p.event || 'বনভোজন') + '</div>' +
        '<div class="meta">📅 ' + esc(formatDateBn(p.date)) +
        (p.time ? ' · 🕗 ' + esc(formatTimeBn(p.time)) : '') + '</div>' +
        (p.venue ? '<div class="meta"><b>স্থান:</b> ' + esc(p.venue) +
          (p.address ? ', ' + esc(p.address) : '') + '</div>' : '') +
        (attendees.length
          ? '<div class="meta">👥 যাবে (' + bnNum(attendees.length) + ' জন): ' +
            attendees.map((a) => esc(a.name)).join(', ') + '</div>'
          : '<div class="meta">👥 কে কে যাবে এখনো ঠিক হয়নি</div>') +
        (url ? '<div class="card-actions"><a class="btn btn-primary btn-small" href="' +
          esc(url) + '">বিস্তারিত দেখুন →</a></div>' : '') +
        '</div></div>';
    }).join('');
}
function renderCalendar() {
  const grid = $('calendarGrid');
  if (!grid) return;
  ensureCalendarState();
  const today = L.dhakaParts(new Date()).date;
  const cal = L.calendarMonth(state.calYear, state.calMonth, state.picnics, today);
  $('calTitle').textContent = BN_MONTHS[state.calMonth - 1] + ' ' + bnNum(state.calYear);
  const head = BN_DAYS.map((d) =>
    '<div class="calendar-weekday" role="columnheader">' + esc(d.replace('বার', '')) + '</div>').join('');
  const cells = cal.weeks.flat().map((cell) => {
    if (!cell) return '<div class="calendar-cell calendar-empty"></div>';
    const has = cell.picnics.length > 0;
    const cls = ['calendar-cell',
      has ? 'has-picnic' : '',
      has && cell.isPast ? 'picnic-past' : '',
      cell.isToday ? 'is-today' : '',
      cell.date === state.calSelectedDate ? 'is-selected' : ''].filter(Boolean).join(' ');
    const chip = has
      ? '<span class="calendar-chip">' + esc(cell.picnics[0].association || cell.picnics[0].event || 'পিকনিক') + '</span>' +
        (cell.picnics.length > 1
          ? '<span class="calendar-count">+' + bnNum(cell.picnics.length - 1) + '</span>' : '')
      : '';
    return '<button type="button" role="gridcell" class="' + cls + '" data-cal-date="' +
      esc(cell.date) + '" aria-label="' + esc(formatDateBn(cell.date)) +
      (has ? ', ' + bnNum(cell.picnics.length) + 'টি পিকনিক' : '') + '">' +
      '<span class="calendar-day">' + bnNum(cell.day) + '</span>' +
      (has ? '<span class="calendar-dot"></span>' : '') + chip + '</button>';
  }).join('');
  grid.innerHTML = head + cells;
  grid.querySelectorAll('[data-cal-date]').forEach((b) =>
    b.addEventListener('click', () => {
      state.calSelectedDate = b.dataset.calDate;
      renderCalendar();
    }));
  renderCalendarInfo();
}
function moveCalendarMonth(delta) {
  ensureCalendarState();
  const next = L.addCalendarMonths(state.calYear, state.calMonth, delta);
  state.calYear = next.year;
  state.calMonth = next.month;
  renderCalendar();
}

function renderAdminPicnics() {
  const noDate = state.picnics.filter((p) => !p.date);
  const dated = sortDated(state.picnics.filter((p) => p.date));
  const row = (p) => '<div class="admin-row' + (p.date ? '' : ' need-date') + '">' +
    '<div><div class="title">' + esc(p.event || 'বনভোজন') + ' <span class="sub">(' + esc(p.code) + ')</span></div>' +
    '<div class="sub">' + esc(p.association) + ' · ' +
    (p.date ? esc(formatDateBn(p.date)) : '<span class="badge badge-need">তারিখ দিতে হবে</span>') +
    (p.venue ? ' · ' + esc(p.venue) : '') +
    ' · যাবে: ' + bnNum((p.attendeeCodes || []).length) + ' জন' +
    ' · ছবি: ' + bnNum(imagesOf(p).length) + 'টি' +
    (p.slug ? '</div><div class="sub slug-url">🔗 <a href="/picnic/' + esc(p.slug) +
      '" target="_blank" rel="noopener">/picnic/' + esc(p.slug) + '</a>' : '') +
    ((p.reminders || []).length ? ' · Reminder: ' + esc(L.formatReminders(p.reminders)) : '') +
    '</div></div>' +
    '<div class="row-actions">' +
    '<button class="btn btn-small" data-edit-picnic="' + esc(p.code) + '" type="button">Edit</button>' +
    '<button class="btn btn-small btn-danger" data-del-picnic="' + esc(p.code) + '" type="button">Delete</button>' +
    '</div></div>';
  $('adminPicnicList').innerHTML =
    (noDate.length ? '<h3>⚠️ তারিখ দিতে হবে (' + bnNum(noDate.length) + ')</h3>' + noDate.map(row).join('') : '') +
    '<h3>তারিখ অনুযায়ী</h3>' +
    (dated.length ? dated.map(row).join('') : '<p class="hint">তারিখ দেওয়া কোনো পিকনিক নেই।</p>');
  document.querySelectorAll('[data-edit-picnic]').forEach((b) =>
    b.addEventListener('click', () => openPicnicForm(state.picnics.find((p) => p.code === b.dataset.editPicnic))));
  document.querySelectorAll('[data-del-picnic]').forEach((b) =>
    b.addEventListener('click', () => deletePicnic(b.dataset.delPicnic)));
}

function renderAdminEmployees() {
  $('adminEmployeeList').innerHTML = state.employees.length
    ? state.employees.map((e) => '<div class="admin-row"><div>' +
      '<div class="title">' + esc(e.name) + ' <span class="sub">(' + esc(e.code) + ')</span></div>' +
      '<div class="sub">' + esc(e.designation || '') + (e.mobile ? ' · ' + esc(bnNum(e.mobile)) : '') + '</div>' +
      '<div class="sub">' + (e.telegramChatId
        ? '✅ Telegram connected' + (e.telegramUsername ? ' (@' + esc(e.telegramUsername) + ')' : '')
        : '❌ Telegram connect হয়নি' + (e.telegramUsernameExpected
          ? ' · Username বসানো আছে: @' + esc(e.telegramUsernameExpected) +
            ' (bot-এ কিছু লিখলেই connect হবে)' : '')) + '</div></div>' +
      '<div class="row-actions">' +
      '<button class="btn btn-small" data-connect-emp="' + esc(e.code) + '" type="button">💬 Connect Message Copy</button>' +
      '<button class="btn btn-small" data-edit-emp="' + esc(e.code) + '" type="button">Edit</button>' +
      '<button class="btn btn-small btn-danger" data-del-emp="' + esc(e.code) + '" type="button">Delete</button>' +
      '</div></div>').join('')
    : '<p class="hint">এখনো কোনো employee যোগ করা হয়নি। Excel Import দিয়েও যোগ করা যাবে।</p>';
  document.querySelectorAll('[data-edit-emp]').forEach((b) =>
    b.addEventListener('click', () => openEmployeeForm(employeeByCode(b.dataset.editEmp))));
  document.querySelectorAll('[data-del-emp]').forEach((b) =>
    b.addEventListener('click', () => deleteEmployee(b.dataset.delEmp)));
  document.querySelectorAll('[data-connect-emp]').forEach((b) =>
    b.addEventListener('click', () => {
      const e = employeeByCode(b.dataset.connectEmp);
      copyText(L.telegramConnectMessage(e),
        '✅ ' + e.name + '-এর connect message copy হয়েছে। ওনার Telegram-এ paste করে পাঠান, ' +
        'link-এ click করে Start চাপলেই connect হবে।');
    }));
}
/* One Bengali message with every not-yet-connected employee's personal
   link, ready to forward one by one. */
async function copyAllConnectLinks() {
  const pending = state.employees.filter((e) => !e.telegramChatId);
  if (!pending.length) { toast('✅ সব employee-র Telegram connect হয়ে গেছে।'); return; }
  await copyText(L.telegramAllConnectLinksMessage(pending),
    '✅ ' + bnNum(pending.length) + ' জনের connect message copy হয়েছে। ' +
    'Paste করে পাঠান, প্রত্যেকে নিজের নামের link-এ click করে Start চাপলেই connect হবে।');
}
/* One Bengali instruction message admin can forward to everyone:
   connect by mobile-number share, no personal link needed. */
async function copyTelegramInstructions() {
  await copyText(L.telegramInstructionsMessage(),
    '✅ সবার জন্য নির্দেশনা message copy হয়েছে। Paste করে সবাইকে পাঠান, ' +
    'link-এ click করে Start চেপে mobile number share করলেই connect হবে।');
}

function renderDashboardOverview() {
  const today = L.dhakaParts(new Date()).date;
  const upcoming = sortDated(state.picnics.filter((p) => p.date && p.date >= today));
  const dateless = state.picnics.filter((p) => !p.date);
  const connected = state.employees.filter((e) => e.telegramChatId).length;
  const next = upcoming[0];
  const card = (href, icon, title, value, sub) =>
    '<a class="overview-card" href="' + href + '" data-dashboard-link>' +
    '<div class="overview-icon">' + icon + '</div>' +
    '<div class="overview-value">' + esc(value) + '</div>' +
    '<div class="overview-title">' + esc(title) + '</div>' +
    (sub ? '<div class="overview-sub">' + sub + '</div>' : '') + '</a>';
  $('dashboardOverview').innerHTML =
    (dateless.length
      ? '<div class="warn">⚠️ ' + bnNum(dateless.length) +
        'টি পিকনিকের তারিখ দেওয়া হয়নি। <a href="/dashboard/picnics" data-dashboard-link>পিকনিক page-এ গিয়ে তারিখ দিন →</a></div>'
      : '') +
    '<div class="overview-grid">' +
    card('/dashboard/picnics', '🌳', 'মোট পিকনিক', bnNum(state.picnics.length) + 'টি',
      'আসন্ন: ' + bnNum(upcoming.length) + 'টি') +
    card('/dashboard/picnics', '📅', 'পরের পিকনিক',
      next ? formatDateBn(next.date) : 'নেই',
      next ? esc(next.event || next.association) : '') +
    card('/dashboard/employees', '👥', 'Employee', bnNum(state.employees.length) + ' জন',
      'Telegram connected: ' + bnNum(connected) + ' জন') +
    card('/dashboard/subscribers', '📢', 'Subscriber', 'Notice',
      'single, multiple বা bulk message পাঠান') +
    card('/dashboard/inbox', '📩', 'Inbox',
      state.inboxUnread ? bnNum(state.inboxUnread) + 'টি নতুন' : 'Message',
      'bot-এ আসা message দেখুন ও reply দিন') +
    card('/dashboard/telegram', '🔔', 'Telegram Reminder',
      bnNum(connected) + ' / ' + bnNum(state.employees.length),
      'connect করা employee') +
    card('/dashboard/excel', '📊', 'Excel Import / Export', 'Excel',
      'একসাথে অনেক তথ্য update করুন') +
    '</div>' +
    '<p class="hint">প্রতিটা অংশের আলাদা link আছে, যেমন ' +
    '<code>/dashboard/employees</code> — সরাসরি ওই link খুললেই ওই page আসবে।</p>';
}

/* Show the dashboard section named by the current URL and mark its tab. */
function applyDashboardSection() {
  const section = L.dashboardSectionFromPath(ROUTE) || 'overview';
  document.querySelectorAll('.tab').forEach((t) => {
    const active = t.dataset.tab === section;
    t.classList.toggle('active', active);
    if (active) t.setAttribute('aria-current', 'page');
    else t.removeAttribute('aria-current');
  });
  L.DASHBOARD_SECTIONS.forEach((name) => {
    $('tab-' + name).classList.toggle('hidden', name !== section);
  });
  if (section === 'overview') renderDashboardOverview();
  if (section === 'telegram') loadTelegramStatus();
  if (section === 'subscribers') loadSubscribers();
  if (section === 'inbox') loadInbox();
  return section;
}

function renderAll() {
  const onLogin = ROUTE === '/login';
  const onDashboard = L.isDashboardPath(ROUTE);
  $('btnDashboard').classList.toggle('hidden', !(state.admin && !onDashboard));
  $('btnLogout').classList.toggle('hidden', !state.admin);
  $('btnPdf').classList.toggle('hidden', onLogin);
  $('loginSection').classList.toggle('hidden', !(onLogin && !state.admin));
  $('adminPanel').classList.toggle('hidden', !(onDashboard && state.admin));
  $('publicSection').classList.toggle('hidden', onLogin || onDashboard);
  const foot = $('footerAdminLink');
  foot.textContent = state.admin ? 'Dashboard' : 'Admin Login';
  foot.href = state.admin ? '/dashboard' : '/login';
  const section = onDashboard ? applyDashboardSection() : null;
  document.title = onLogin ? 'Admin Login — ACL Picnic'
    : onDashboard ? DASHBOARD_TITLES[section]
    : 'ACL Picnic — বনভোজন ও মিলন মেলার তালিকা';
  renderCards();
  renderCalendar();
  if (state.admin && onDashboard) { renderAdminPicnics(); renderAdminEmployees(); }
}

/* Move between dashboard sections without a full page reload. */
function navigateDashboard(path) {
  const target = L.safeLoginNext(path);
  if (target !== ROUTE) window.history.pushState(null, '', target);
  ROUTE = target;
  renderAll();
  window.scrollTo(0, 0);
}

async function loadData() {
  try {
    const data = await api('/api/picnics');
    state.picnics = (data.picnics || []).map((p) => L.withPosterLinks(p));
    state.employees = data.employees || [];
    state.admin = !!data.admin;
    if (L.isDashboardPath(ROUTE) && !state.admin) {
      window.location.replace('/login?next=' +
        encodeURIComponent(L.safeLoginNext(ROUTE)));
      return;
    }
    if (L.isDashboardPath(ROUTE) && !L.dashboardSectionFromPath(ROUTE)) {
      window.history.replaceState(null, '', '/dashboard');
      ROUTE = '/dashboard';
    }
    if (ROUTE === '/login' && state.admin) {
      const next = new URLSearchParams(window.location.search).get('next');
      window.location.replace(L.safeLoginNext(next));
      return;
    }
    $('loading').classList.add('hidden');
    renderAll();
    if (state.admin) updateInboxBadge();
  } catch (err) {
    $('loading').textContent = err.message;
    toast(err.message, true);
  }
}

/* ---------- Modal helpers (custom, no browser confirm/alert) ---------- */
function openModal(html) {
  // Modals stack, so a confirm dialog can open over a form without losing it.
  $('modalRoot').insertAdjacentHTML('beforeend',
    '<div class="modal-backdrop"><div class="modal">' + html + '</div></div>');
  const backdrop = $('modalRoot').lastElementChild;
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) closeModal();
  });
}
function closeModal() {
  const root = $('modalRoot');
  if (root.lastElementChild) root.removeChild(root.lastElementChild);
}
function confirmModal(message, confirmLabel) {
  return new Promise((resolve) => {
    openModal('<h3>নিশ্চিত করুন</h3><p>' + esc(message) + '</p>' +
      '<div class="modal-actions">' +
      '<button class="btn" id="cfNo" type="button">না, থাক</button>' +
      '<button class="btn btn-danger" id="cfYes" type="button">' + esc(confirmLabel || 'হ্যাঁ') + '</button></div>');
    $('cfNo').addEventListener('click', () => { closeModal(); resolve(false); });
    $('cfYes').addEventListener('click', () => { closeModal(); resolve(true); });
  });
}

async function doLogin() {
  const errBox = $('loginError');
  errBox.classList.add('hidden');
  try {
    await api('/api/login', {
      method: 'POST',
      body: JSON.stringify({
        username: $('loginUsername').value.trim(),
        password: $('loginPassword').value
      })
    });
    const next = new URLSearchParams(window.location.search).get('next');
    window.location.replace(L.safeLoginNext(next));
  } catch (err) {
    errBox.textContent = err.message;
    errBox.classList.remove('hidden');
  }
}

/* ---------- Picnic form ---------- */
function reminderRowHtml(r) {
  return '<div class="reminder-row">' +
    '<input type="number" class="rem-days" min="0" max="365" value="' + esc(r.daysBefore) + '">' +
    '<span>দিন আগে</span>' +
    '<input type="time" class="rem-time" value="' + esc(r.time) + '">' +
    '<button class="btn btn-small btn-danger rem-del" type="button">বাদ</button></div>';
}
function posterRowHtml(url) {
  return '<div class="poster-row">' +
    '<img class="poster-thumb" src="' + esc(url) + '" alt="">' +
    '<div class="poster-row-main"><input type="text" class="f-poster-link" value="' + esc(url) + '" placeholder="https://…">' +
    '<span class="main-image-badge hidden">প্রধান ছবি</span></div>' +
    '<div class="poster-row-actions">' +
    '<button class="btn btn-small poster-up" type="button" title="উপরে নিন">↑</button>' +
    '<button class="btn btn-small poster-down" type="button" title="নিচে নিন">↓</button>' +
    '<button class="btn btn-small btn-danger poster-del" type="button">বাদ</button>' +
    '</div></div>';
}
function refreshPosterRows() {
  document.querySelectorAll('#posterRows .poster-row').forEach((row, i) => {
    row.querySelector('.main-image-badge').classList.toggle('hidden', i !== 0);
    row.querySelector('.poster-up').disabled = i === 0;
    const rows = document.querySelectorAll('#posterRows .poster-row');
    row.querySelector('.poster-down').disabled = i === rows.length - 1;
  });
}
function bindPosterRows() {
  document.querySelectorAll('#posterRows .poster-row').forEach((row) => {
    const input = row.querySelector('.f-poster-link');
    input.oninput = () => { row.querySelector('.poster-thumb').src = input.value.trim(); };
    row.querySelector('.poster-del').onclick = () => { row.remove(); refreshPosterRows(); };
    row.querySelector('.poster-up').onclick = () => {
      const prev = row.previousElementSibling;
      if (prev) row.parentNode.insertBefore(row, prev);
      refreshPosterRows();
    };
    row.querySelector('.poster-down').onclick = () => {
      const next = row.nextElementSibling;
      if (next) row.parentNode.insertBefore(next, row);
      refreshPosterRows();
    };
  });
  refreshPosterRows();
}
function addPosterRow(url) {
  $('posterRows').insertAdjacentHTML('beforeend', posterRowHtml(url || ''));
  bindPosterRows();
}
function openPicnicForm(p) {
  const isNew = !p;
  p = p || { code: '', slug: '', association: '', event: '', date: '', time: '', venue: '', address: '',
    chiefGuest: '', posterLink: '', posterLinks: [], attendeeCodes: [],
    reminders: [{ daysBefore: 2, time: '09:00' }, { daysBefore: 0, time: '07:00' }], note: '' };
  const selected = new Set(p.attendeeCodes || []);
  const picker = state.employees.length
    ? '<input type="search" id="attSearch" placeholder="Employee খুঁজুন…">' +
      '<div class="attendee-picker" id="attPicker">' + state.employees.map((e) =>
        '<label data-search="' + esc((e.name + ' ' + e.code + ' ' + e.designation).toLowerCase()) + '">' +
        '<input type="checkbox" class="att-check" value="' + esc(e.code) + '"' +
        (selected.has(e.code) ? ' checked' : '') + '> ' +
        '<span><b>' + esc(e.name) + '</b> (' + esc(e.code) + ')' +
        (e.designation ? ' — ' + esc(e.designation) : '') +
        (e.mobile ? ' · ' + esc(bnNum(e.mobile)) : '') + '</span></label>').join('') + '</div>'
    : '<p class="hint">Employee list খালি। আগে <a href="/dashboard/employees">Employee List page</a> থেকে employee যোগ করুন।</p>';

  openModal('<h3>' + (isNew ? 'নতুন পিকনিক যোগ করুন' : 'পিকনিক Edit করুন (' + esc(p.code) + ')') + '</h3>' +
    (isNew ? '<div class="field"><label>Code (খালি রাখলে নিজে থেকে বসবে, যেমন PIC-009)</label>' +
      '<input type="text" id="fCode" value=""></div>' : '') +
    '<div class="field"><label>SEO URL (Slug) — আলাদা link-এর শেষ অংশ, খালি রাখলে নিজে থেকে বসবে</label>' +
    '<input type="text" id="fSlug" value="' + esc(p.slug || '') + '" placeholder="যেমন: gazipur-electric-bonbhojon-2027">' +
    '<div class="slug-preview" id="slugPreview"></div></div>' +
    '<div class="field"><label>সমিতির নাম</label><input type="text" id="fAssociation" value="' + esc(p.association) + '"></div>' +
    '<div class="field"><label>অনুষ্ঠানের নাম</label><input type="text" id="fEvent" value="' + esc(p.event) + '"></div>' +
    '<div class="two-col">' +
    '<div class="field"><label>তারিখ (না থাকলে খালি রাখুন)</label><input type="date" id="fDate" value="' + esc(p.date || '') + '"></div>' +
    '<div class="field"><label>সময়</label><input type="time" id="fTime" value="' + esc(p.time || '') + '"></div></div>' +
    '<div class="two-col">' +
    '<div class="field"><label>স্থান</label><input type="text" id="fVenue" value="' + esc(p.venue) + '"></div>' +
    '<div class="field"><label>ঠিকানা</label><input type="text" id="fAddress" value="' + esc(p.address) + '"></div></div>' +
    '<div class="field"><label>প্রধান অতিথি</label><input type="text" id="fChief" value="' + esc(p.chiefGuest) + '"></div>' +
    '<div class="field"><label>ছবি (একাধিক দেওয়া যাবে, প্রথমটা প্রধান ছবি)</label>' +
    '<div id="posterRows">' + imagesOf(p).map(posterRowHtml).join('') + '</div>' +
    '<button class="btn btn-small" id="btnAddPoster" type="button">+ ছবির Link যোগ করুন</button>' +
    '<div class="hint">↑ ↓ দিয়ে ছবির order বদলান, সবার উপরেরটা প্রধান ছবি হিসেবে card আর share-এ দেখাবে।</div></div>' +
    '<div class="field"><label>অথবা ছবি Upload করুন (একসাথে একাধিক select করা যাবে)</label>' +
    '<input type="file" id="fPosterFile" accept="image/*" multiple> <span class="hint" id="posterStatus"></span></div>' +
    '<div class="field"><label>কে কে যাবে (Employee List থেকে select করুন)</label>' + picker + '</div>' +
    '<div class="field"><label>Reminder (কত দিন আগে, কয়টায়)</label><div id="remRows">' +
    (p.reminders || []).map(reminderRowHtml).join('') + '</div>' +
    '<button class="btn btn-small" id="btnAddReminder" type="button">+ Reminder যোগ করুন</button>' +
    '<div class="hint">যেকোনো সময় দেওয়া যাবে (যেমন বিকেল ৫টা)। System প্রতি ঘণ্টায় check করে, তাই free plan-এ message set করা সময়ের প্রায় এক ঘণ্টার মধ্যে পৌঁছাবে।</div></div>' +
    '<div class="field"><label>Note</label><textarea id="fNote" rows="2">' + esc(p.note) + '</textarea></div>' +
    '<div class="modal-actions"><button class="btn" id="fCancel" type="button">বাতিল</button>' +
    '<button class="btn btn-primary" id="fSave" type="button">Save করুন</button></div>');

  $('fCancel').addEventListener('click', closeModal);
  const slugPreview = () => {
    const v = $('fSlug').value.trim().toLowerCase();
    $('slugPreview').textContent = v
      ? 'Link হবে: ' + window.location.origin + '/picnic/' + v
      : 'খালি রাখলে Code আর তারিখ দিয়ে নিজে থেকে Slug বসবে।';
  };
  $('fSlug').addEventListener('input', slugPreview);
  slugPreview();
  $('btnAddReminder').addEventListener('click', () => {
    $('remRows').insertAdjacentHTML('beforeend', reminderRowHtml({ daysBefore: 2, time: '09:00' }));
    bindReminderDeletes();
  });
  bindReminderDeletes();
  bindPosterRows();
  $('btnAddPoster').addEventListener('click', () => addPosterRow(''));
  const attSearch = $('attSearch');
  if (attSearch) attSearch.addEventListener('input', () => {
    const q = attSearch.value.toLowerCase();
    document.querySelectorAll('#attPicker label').forEach((lab) => {
      lab.style.display = lab.dataset.search.includes(q) ? '' : 'none';
    });
  });
  $('fPosterFile').addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    let done = 0;
    const failed = [];
    for (const file of files) {
      $('posterStatus').textContent = 'Upload হচ্ছে… (' + bnNum(done + 1) + '/' + bnNum(files.length) + ') ' + file.name;
      try {
        const base64 = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = reject;
          reader.readAsDataURL(file);
        });
        const data = await api('/api/upload-poster', {
          method: 'POST',
          body: JSON.stringify({ imageBase64: base64, name: file.name.replace(/\.[^.]+$/, '') })
        });
        addPosterRow(data.url);
        done++;
      } catch (err) {
        failed.push(file.name + ': ' + err.message);
      }
    }
    $('posterStatus').textContent = done
      ? '✅ ' + bnNum(done) + 'টি ছবি upload হয়েছে, link বসে গেছে।' : '';
    if (failed.length) toast('কিছু ছবি upload হয়নি: ' + failed.join(' | '), true);
    e.target.value = '';
  });

  $('fSave').addEventListener('click', async () => {
    const reminders = Array.from(document.querySelectorAll('#remRows .reminder-row')).map((row) => ({
      daysBefore: Number(row.querySelector('.rem-days').value),
      time: row.querySelector('.rem-time').value
    }));
    let posterLinks;
    try {
      posterLinks = L.parsePosterLinks(Array.from(document.querySelectorAll('.f-poster-link')).map((i) => i.value));
    } catch (err) { toast(err.message, true); return; }
    const body = {
      slug: $('fSlug').value.trim(),
      association: $('fAssociation').value, event: $('fEvent').value,
      date: $('fDate').value, time: $('fTime').value,
      venue: $('fVenue').value, address: $('fAddress').value,
      chiefGuest: $('fChief').value, posterLinks, posterLink: posterLinks[0] || '',
      attendeeCodes: Array.from(document.querySelectorAll('.att-check:checked')).map((c) => c.value),
      reminders, note: $('fNote').value
    };
    try {
      if (!isNew && p.slug && body.slug.toLowerCase() !== p.slug) {
        const ok = await confirmModal(
          'SEO URL বদলালে আগের link (' + window.location.origin + '/picnic/' + p.slug +
          ') আর কাজ করবে না। তবু বদলাবেন?', 'হ্যাঁ, বদলান');
        if (!ok) return;
      }
      if (isNew) {
        body.code = $('fCode').value.trim();
        await api('/api/picnics', { method: 'POST', body: JSON.stringify(body) });
        toast('নতুন পিকনিক যোগ হয়েছে।');
      } else {
        await api('/api/picnics/' + encodeURIComponent(p.code), { method: 'PUT', body: JSON.stringify(body) });
        toast('পিকনিক update হয়েছে।');
      }
      closeModal();
      await loadData();
    } catch (err) { toast(err.message, true); }
  });
}
function bindReminderDeletes() {
  document.querySelectorAll('.rem-del').forEach((b) => {
    b.onclick = () => b.closest('.reminder-row').remove();
  });
}
async function deletePicnic(code) {
  const p = state.picnics.find((x) => x.code === code);
  if (!await confirmModal('"' + (p ? (p.event || p.association) : code) + '" পিকনিকটা মুছে ফেলবেন?', 'হ্যাঁ, মুছুন')) return;
  try {
    await api('/api/picnics/' + encodeURIComponent(code), { method: 'DELETE' });
    toast('পিকনিক মুছে ফেলা হয়েছে।');
    await loadData();
  } catch (err) { toast(err.message, true); }
}

/* ---------- Employee form ---------- */
function openEmployeeForm(e) {
  const isNew = !e;
  e = e || { code: '', name: '', mobile: '', designation: '' };
  openModal('<h3>' + (isNew ? 'নতুন Employee যোগ করুন' : 'Employee Edit করুন (' + esc(e.code) + ')') + '</h3>' +
    (isNew ? '<div class="field"><label>Code (যেমন EMP-001)</label><input type="text" id="eCode" value=""></div>' : '') +
    '<div class="field"><label>নাম</label><input type="text" id="eName" value="' + esc(e.name) + '"></div>' +
    '<div class="field"><label>মোবাইল নম্বর</label><input type="text" id="eMobile" value="' + esc(e.mobile) + '"></div>' +
    '<div class="field"><label>পদবী</label><input type="text" id="eDesignation" value="' + esc(e.designation) + '"></div>' +
    '<div class="field"><label>Telegram Username (@ ছাড়া) — বসালে ওই username bot-এ যা-ই লিখুক, নিজে থেকে connect হয়ে যাবে</label>' +
    '<input type="text" id="eTelegramUsername" value="' + esc(e.telegramUsernameExpected || '') + '" placeholder="যেমন: ripon123"></div>' +
    '<div class="field"><label>Telegram Chat ID (connect link দিয়ে নিজে থেকে বসে, হাতে বদলানোও যাবে)</label>' +
    '<input type="text" id="eTelegram" value="' + esc(e.telegramChatId || '') + '"></div>' +
    '<div class="modal-actions"><button class="btn" id="eCancel" type="button">বাতিল</button>' +
    '<button class="btn btn-primary" id="eSave" type="button">Save করুন</button></div>');
  $('eCancel').addEventListener('click', closeModal);
  $('eSave').addEventListener('click', async () => {
    const body = { name: $('eName').value, mobile: $('eMobile').value, designation: $('eDesignation').value, telegramChatId: $('eTelegram').value.trim(), telegramUsernameExpected: $('eTelegramUsername').value.trim() };
    try {
      let saved;
      if (isNew) {
        body.code = $('eCode').value.trim();
        saved = await api('/api/employees', { method: 'POST', body: JSON.stringify(body) });
      } else {
        saved = await api('/api/employees/' + encodeURIComponent(e.code), { method: 'PUT', body: JSON.stringify(body) });
      }
      if (saved && saved.linkStatus === 'connected') {
        toast('✅ Employee save হয়েছে আর Telegram connect-ও হয়ে গেছে (username মিলে গেছে)।');
      } else if (saved && saved.linkStatus === 'waiting') {
        toast('Employee save হয়েছে। ওই username bot-এ Start বা যা-ই লিখলেই connect হয়ে যাবে।');
      } else if (saved && saved.linkStatus === 'conflict') {
        toast('Employee save হয়েছে, কিন্তু ওই username অন্য কারো সাথে connect করা আছে — Subscriber page থেকে manually দেখুন।', true);
      } else {
        toast(isNew ? 'নতুন employee যোগ হয়েছে।' : 'Employee update হয়েছে।');
      }
      closeModal();
      await loadData();
    } catch (err) { toast(err.message, true); }
  });
}
async function deleteEmployee(code) {
  const e = employeeByCode(code);
  if (!await confirmModal('"' + (e ? e.name : code) + '"-কে employee list থেকে মুছে ফেলবেন?', 'হ্যাঁ, মুছুন')) return;
  try {
    await api('/api/employees/' + encodeURIComponent(code), { method: 'DELETE' });
    toast('Employee মুছে ফেলা হয়েছে।');
    await loadData();
  } catch (err) { toast(err.message, true); }
}

/* ---------- Excel export / import ---------- */
const PICNIC_COLUMNS = ['Code', 'Slug', 'Association', 'Event', 'Date', 'Time', 'Venue', 'Address',
  'Chief Guest', 'Poster Link', 'Attendee Codes', 'Reminders', 'Note'];
const EMPLOYEE_COLUMNS = ['Code', 'Name', 'Mobile', 'Designation', 'Telegram Username', 'Telegram Chat ID'];

function exportExcel() {
  if (typeof XLSX === 'undefined') { toast('Excel library লোড হয়নি। Internet আছে কিনা দেখুন।', true); return; }
  const picnicRows = sortDated(state.picnics).map((p) => ({
    'Code': p.code, 'Slug': p.slug || '', 'Association': p.association || '', 'Event': p.event || '',
    'Date': p.date || '', 'Time': p.time || '', 'Venue': p.venue || '',
    'Address': p.address || '', 'Chief Guest': p.chiefGuest || '',
    'Poster Link': L.formatPosterLinks(imagesOf(p)),
    'Attendee Codes': (p.attendeeCodes || []).join(', '),
    'Reminders': L.formatReminders(p.reminders || []),
    'Note': p.note || ''
  }));
  const employeeRows = state.employees.map((e) => ({
    'Code': e.code, 'Name': e.name || '', 'Mobile': e.mobile || '',
    'Designation': e.designation || '',
    'Telegram Username': e.telegramUsernameExpected || '',
    'Telegram Chat ID': e.telegramChatId || ''
  }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb,
    XLSX.utils.json_to_sheet(picnicRows, { header: PICNIC_COLUMNS }), 'Picnics');
  XLSX.utils.book_append_sheet(wb,
    XLSX.utils.json_to_sheet(employeeRows, { header: EMPLOYEE_COLUMNS }), 'Employees');
  XLSX.writeFile(wb, 'acl-picnic-export.xlsx');
  toast('Excel export হয়েছে।');
}

function cellText(v) { return v === undefined || v === null ? '' : String(v).trim(); }

/* Convert one Excel picnic row to API shape; blank cells stay blank (preserve rule). */
function picnicRowFromExcel(r) {
  const rawDate = r['Date'];
  const rawTime = r['Time'];
  const rawPoster = r['Poster Link'];
  let posterLinks;
  if (cellText(rawPoster).toUpperCase() === 'CLEAR') posterLinks = 'CLEAR';
  else {
    try { posterLinks = L.parsePosterLinks(rawPoster); }
    catch (e) { throw new Error(cellText(r['Code']) + ' row-এর ' + e.message); }
  }
  return {
    code: cellText(r['Code']),
    slug: cellText(r['Slug']).toUpperCase() === 'CLEAR' ? 'CLEAR' : L.normalizeSlug(r['Slug']),
    association: cellText(r['Association']),
    event: cellText(r['Event']),
    date: cellText(rawDate).toUpperCase() === 'CLEAR' ? 'CLEAR' : L.normalizeDate(rawDate),
    time: cellText(rawTime).toUpperCase() === 'CLEAR' ? 'CLEAR' : L.normalizeTime(rawTime),
    venue: cellText(r['Venue']),
    address: cellText(r['Address']),
    chiefGuest: cellText(r['Chief Guest']),
    posterLinks,
    attendeeCodes: cellText(r['Attendee Codes']).toUpperCase() === 'CLEAR'
      ? 'CLEAR' : L.parseAttendeeCodes(r['Attendee Codes']),
    reminders: cellText(r['Reminders']).toUpperCase() === 'CLEAR'
      ? 'CLEAR' : L.parseReminders(r['Reminders']),
    note: cellText(r['Note'])
  };
}
function employeeRowFromExcel(r) {
  const tgUser = cellText(r['Telegram Username']);
  if (tgUser && tgUser.toUpperCase() !== 'CLEAR' && !L.isValidTelegramUsername(tgUser)) {
    throw new Error(cellText(r['Code']) + ' row-এর Telegram Username ঠিক নেই: "' + tgUser +
      '"। @ ছাড়া ৫-৩২ অক্ষর হবে।');
  }
  const tg = cellText(r['Telegram Chat ID']);
  if (tg && tg.toUpperCase() !== 'CLEAR' && !L.isValidTelegramChatId(tg)) {
    throw new Error(cellText(r['Code']) + ' row-এর Telegram Chat ID ঠিক নেই: "' + tg + '"।');
  }
  return {
    code: cellText(r['Code']), name: cellText(r['Name']),
    mobile: cellText(r['Mobile']), designation: cellText(r['Designation']),
    telegramChatId: tg.toUpperCase() === 'CLEAR' ? 'CLEAR' : tg,
    telegramUsernameExpected: tgUser.toUpperCase() === 'CLEAR' ? 'CLEAR'
      : L.normalizeTelegramUsername(tgUser)
  };
}
function displayValue(field, v) {
  if (field === 'reminders') return L.formatReminders(v || []) || '(খালি)';
  if (field === 'attendeeCodes') return (v || []).join(', ') || '(খালি)';
  if (field === 'posterLinks') return (v || []).length ? bnNum(v.length) + 'টি ছবি: ' + v.join(' | ') : '(খালি)';
  return v === '' || v === undefined || v === null ? '(খালি)' : String(v);
}

async function handleImportFile(file) {
  if (typeof XLSX === 'undefined') { toast('Excel library লোড হয়নি। Internet আছে কিনা দেখুন।', true); return; }
  let picnicRows = [], employeeRows = [];
  try {
    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf, { type: 'array', cellDates: true });
    // Detect each sheet by its headers (sheet name only as fallback), so an
    // Employees-only file imports employees only — never also as picnics.
    const sheetInfos = wb.SheetNames.map((name) => {
      const sheet = wb.Sheets[name];
      const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
      return { name, sheet, headers: rows.length ? rows[0] : [] };
    });
    const picked = L.selectImportSheets(sheetInfos);
    const picnicSheet = picked.picnicSheet && picked.picnicSheet.sheet;
    const employeeSheet = picked.employeeSheet && picked.employeeSheet.sheet;
    if (!picnicSheet && !employeeSheet) {
      throw new Error('Excel-এ পিকনিক বা employee-র sheet চেনা যায়নি। ' +
        'Picnics sheet-এ Code, Association, Event header, আর Employees sheet-এ ' +
        'Code, Name, Mobile, Designation header থাকতে হবে।');
    }
    if (picnicSheet) {
      picnicRows = XLSX.utils.sheet_to_json(picnicSheet, { defval: '' })
        .filter((r) => cellText(r['Code']) !== '')
        .map(picnicRowFromExcel);
    }
    if (employeeSheet) {
      employeeRows = XLSX.utils.sheet_to_json(employeeSheet, { defval: '' })
        .filter((r) => cellText(r['Code']) !== '')
        .map(employeeRowFromExcel);
    }
  } catch (err) {
    toast('Excel পড়া যায়নি: ' + err.message, true);
    return;
  }
  if (!picnicRows.length && !employeeRows.length) {
    toast('Excel-এ Code দেওয়া কোনো row পাওয়া যায়নি।', true);
    return;
  }
  showImportPreview(picnicRows, employeeRows);
}

function showImportPreview(picnicRows, employeeRows) {
  const warnings = [];
  const slugErrors = [];
  const rowsHtml = [];

  employeeRows.forEach((row) => {
    const existing = employeeByCode(row.code);
    const merged = L.mergeFields(existing, row, L.EMPLOYEE_FIELDS);
    const changed = L.changedFields(existing, merged, L.EMPLOYEE_FIELDS);
    rowsHtml.push('<tr><td>Employee</td><td>' + esc(row.code) + '</td><td>' +
      (existing ? 'Update' : '<b>নতুন</b>') + '</td><td>' +
      (changed.length
        ? changed.map((f) => esc(FIELD_LABELS[f]) + ': ' + esc(displayValue(f, merged[f]))).join('<br>')
        : 'কোনো বদল নেই') + '</td></tr>');
  });

  // Slug ownership map for duplicate detection + auto-slug prediction.
  const slugOwner = {};
  state.picnics.forEach((p) => { if (p.slug) slugOwner[p.slug] = p.code; });
  picnicRows.forEach((row) => {
    const existing = state.picnics.find((p) => p.code === row.code);
    const merged = L.mergeFields(existing, row, L.PICNIC_FIELDS);
    if (merged.slug && slugOwner[merged.slug] && slugOwner[merged.slug] !== row.code) {
      slugErrors.push('❌ ' + row.code + ': এই SEO URL (Slug) "' + merged.slug +
        '" আগেই আরেকটা পিকনিক (' + slugOwner[merged.slug] + ') ব্যবহার করছে। Excel-এ অন্য Slug দিন।');
    } else {
      if (!merged.slug) {
        const taken = new Set(Object.keys(slugOwner)
          .filter((sl) => slugOwner[sl] !== row.code));
        merged.slug = L.uniqueSlug(L.autoSlugBase(row.code, merged.date), taken);
      }
      Object.keys(slugOwner).forEach((sl) => {
        if (slugOwner[sl] === row.code && sl !== merged.slug) delete slugOwner[sl];
      });
      slugOwner[merged.slug] = row.code;
    }
    const changed = L.changedFields(existing, merged, L.PICNIC_FIELDS);
    const dup = L.findDuplicate(state.picnics.concat(
      picnicRows.filter((r) => r.code !== row.code).map((r) => {
        const ex = state.picnics.find((p) => p.code === r.code);
        return Object.assign({ code: r.code }, L.mergeFields(ex, r, L.PICNIC_FIELDS));
      })), Object.assign({ code: row.code }, merged));
    if (dup) warnings.push('⚠️ ' + row.code + ': একই সমিতি ও একই তারিখের আরেকটা পিকনিক আছে (' +
      dup.code + ')। Duplicate কিনা দেখে নিন।');
    rowsHtml.push('<tr><td>পিকনিক</td><td>' + esc(row.code) + '</td><td>' +
      (existing ? 'Update' : '<b>নতুন</b>') + '</td><td>' +
      (changed.length
        ? changed.map((f) => esc(FIELD_LABELS[f]) + ': ' + esc(displayValue(f, merged[f]))).join('<br>')
        : 'কোনো বদল নেই') + '</td></tr>');
  });

  openModal('<h3>Excel Import Preview</h3>' +
    '<p class="hint">Blank ঘর আগের তথ্য বদলাবে না। নিচে শুধু যা বদলাবে তাই দেখানো হচ্ছে।</p>' +
    warnings.map((w) => '<div class="warn">' + esc(w) + '</div>').join('') +
    slugErrors.map((w) => '<div class="warn">' + esc(w) + '</div>').join('') +
    '<div style="overflow-x:auto"><table class="preview-table"><thead><tr>' +
    '<th>ধরন</th><th>Code</th><th>নতুন / Update</th><th>যা বদলাবে</th></tr></thead>' +
    '<tbody>' + rowsHtml.join('') + '</tbody></table></div>' +
    '<div class="modal-actions"><button class="btn" id="impCancel" type="button">বাতিল</button>' +
    '<button class="btn btn-primary" id="impGo" type="button"' +
    (slugErrors.length ? ' disabled' : '') + '>Confirm Import</button></div>');
  $('impCancel').addEventListener('click', closeModal);
  $('impGo').addEventListener('click', async () => {
    try {
      const data = await api('/api/import', {
        method: 'POST',
        body: JSON.stringify({ picnics: picnicRows, employees: employeeRows })
      });
      closeModal();
      toast('Import হয়েছে: পিকনিক নতুন ' + bnNum(data.picnicsNew) + ', update ' + bnNum(data.picnicsUpdated) +
        '; employee নতুন ' + bnNum(data.employeesNew) + ', update ' + bnNum(data.employeesUpdated) +
        (data.employeesLinked ? '; username মিলে Telegram connect ' + bnNum(data.employeesLinked) + ' জন' : '') + '।');
      await loadData();
    } catch (err) { toast(err.message, true); }
  });
}

/* ---------- PDF (print view) ---------- */
function printPdf() {
  const list = sortDated(state.picnics);
  $('printArea').innerHTML = '<h1>🌳 ACL Picnic — বনভোজন তালিকা</h1>' +
    list.map((p) => '<div class="print-item">' +
      (imagesOf(p).length ? '<img class="print-poster" src="' + esc(imagesOf(p)[0]) + '" alt="">' : '') +
      '<h3>' + esc(p.event || 'বনভোজন') + '</h3>' +
      '<div>' + esc(p.association) + '</div>' +
      '<div><b>তারিখ:</b> ' + (p.date ? esc(formatDateBn(p.date)) : 'তারিখ দেওয়া হয়নি') +
      (p.time ? ' · <b>সময়:</b> ' + esc(formatTimeBn(p.time)) : '') + '</div>' +
      (p.venue ? '<div><b>স্থান:</b> ' + esc(p.venue) + (p.address ? ', ' + esc(p.address) : '') + '</div>' : '') +
      (p.chiefGuest ? '<div><b>প্রধান অতিথি:</b> ' + esc(p.chiefGuest) + '</div>' : '') +
      ((p.attendees || []).length
        ? '<div><b>কে কে যাবে:</b><ul>' + p.attendees.map((a) =>
          '<li>' + esc(a.name) + (a.designation ? ' — ' + esc(a.designation) : '') +
          (a.mobile ? ' · ' + esc(bnNum(a.mobile)) : '') + '</li>').join('') + '</ul></div>'
        : '') +
      (p.note ? '<div><b>Note:</b> ' + esc(p.note) + '</div>' : '') +
      (p.slug ? '<div><b>Link:</b> ' + esc(window.location.origin + '/picnic/' + p.slug) + '</div>' : '') +
      '</div>').join('');
  window.print();
}



/* ---------- Subscribers + notice messaging ---------- */
function noticeAudience() {
  const r = document.querySelector('input[name="noticeAudience"]:checked');
  return r ? r.value : 'subscribers';
}
async function loadSubscribers(force) {
  if (state.subscribersLoaded && !force) { renderRecipients(); return; }
  try {
    const d = await api('/api/subscribers');
    state.subscribers = d.subscribers || [];
    state.notices = d.notices || [];
    state.subscribersLoaded = true;
    renderRecipients();
    renderNoticeHistory();
  } catch (err) {
    $('subscriberSummary').textContent = err.message;
  }
}
function visibleSubscribers() {
  const q = state.subSearch.toLowerCase();
  return state.subscribers.filter((s) => !q ||
    [s.name, s.displayName, s.telegramUsername, s.mobile, s.employeeCode]
      .join(' ').toLowerCase().includes(q));
}
function visibleEmployees() {
  const q = state.subSearch.toLowerCase();
  return state.employees.filter((e) => e.telegramChatId && (!q ||
    [e.name, e.code, e.mobile, e.designation, e.telegramUsername]
      .join(' ').toLowerCase().includes(q)));
}
function renderRecipients() {
  const audience = noticeAudience();
  const subs = visibleSubscribers();
  const emps = visibleEmployees();
  const activeSubs = state.subscribers.filter((s) => s.status !== 'blocked').length;
  const connEmps = state.employees.filter((e) => e.telegramChatId).length;
  $('subscriberSummary').innerHTML =
    '👥 Subscriber: <b>' + bnNum(state.subscribers.length) + ' জন</b> (active ' +
    bnNum(activeSubs) + ' জন) · Employee Telegram connected: <b>' +
    bnNum(connEmps) + ' জন</b> · Select করা: subscriber ' +
    bnNum(state.selectedSubs.size) + ' জন, employee ' +
    bnNum(state.selectedEmps.size) + ' জন';
  let html = '';
  if (audience === 'subscribers' || audience === 'both') {
    html += '<h3>Subscriber (' + bnNum(subs.length) + ' জন)</h3>' + (subs.length
      ? subs.map((s) => {
          const id = String(s.telegramChatId);
          const joined = s.joinedAt
            ? new Date(s.joinedAt).toLocaleDateString('bn-BD') : '';
          const linkedEmp = s.employeeCode
            ? state.employees.find((e) => e.code === s.employeeCode) : null;
          const linkedText = s.employeeCode
            ? ' · 🔗 Employee: ' + esc(linkedEmp ? linkedEmp.name : s.employeeCode) +
              (linkedEmp ? ' (' + esc(linkedEmp.code) + ')' : '')
            : ' · Employee-এর সাথে connect করা হয়নি';
          return '<div class="admin-row recipient-row">' +
            '<input type="checkbox" data-sub-check="' + esc(id) + '"' +
            (state.selectedSubs.has(id) ? ' checked' : '') +
            (s.status === 'blocked' ? ' disabled' : '') + '>' +
            '<span class="recipient-main"><span class="title">' +
            esc(L.subscriberDisplayName(s)) + '</span>' +
            '<span class="sub">' +
            (s.telegramUsername ? ' @' + esc(s.telegramUsername) : '') +
            (s.name && s.displayName && s.name !== s.displayName
              ? ' · Telegram নাম: ' + esc(s.displayName) : '') +
            (s.mobile ? ' · ' + esc(bnNum(s.mobile)) : ' · mobile দেয়নি') +
            linkedText +
            (joined ? ' · যোগ দিয়েছেন ' + esc(joined) : '') +
            (s.status === 'blocked' ? ' · ⛔ bot block করেছেন' : '') +
            '</span></span>' +
            '<span class="recipient-actions">' +
            '<button class="btn btn-small" type="button" data-sub-link="' +
            esc(id) + '">' +
            (s.employeeCode ? '🔗 Employee বদলান' : '🔗 Employee connect করুন') +
            '</button>' +
            (s.employeeCode
              ? '<button class="btn btn-small btn-danger" type="button" ' +
                'data-sub-unlink="' + esc(id) + '">Connect বাদ দিন</button>'
              : '') +
            '</span></div>';
        }).join('')
      : '<p class="hint">এখনো কোনো subscriber নেই। কেউ @aclelectrical_bot-এ Start দিলেই এখানে নাম আসবে।</p>');
  }
  if (audience === 'employees' || audience === 'both') {
    html += '<h3>Employee — Telegram connected (' + bnNum(emps.length) + ' জন)</h3>' +
      (emps.length ? emps.map((e) =>
        '<label class="admin-row recipient-row">' +
        '<input type="checkbox" data-emp-check="' + esc(e.code) + '"' +
        (state.selectedEmps.has(e.code) ? ' checked' : '') + '>' +
        '<span><span class="title">' + esc(e.name) + '</span>' +
        '<span class="sub"> (' + esc(e.code) + ')' +
        (e.designation ? ' · ' + esc(e.designation) : '') +
        (e.telegramUsername ? ' · @' + esc(e.telegramUsername) : '') +
        '</span></span></label>').join('')
      : '<p class="hint">কোনো employee এখনো Telegram connect করেননি।</p>');
  }
  $('recipientList').innerHTML = html;
  document.querySelectorAll('[data-sub-check]').forEach((c) =>
    c.addEventListener('change', () => {
      if (c.checked) state.selectedSubs.add(c.dataset.subCheck);
      else state.selectedSubs.delete(c.dataset.subCheck);
      renderRecipients();
    }));
  document.querySelectorAll('[data-emp-check]').forEach((c) =>
    c.addEventListener('change', () => {
      if (c.checked) state.selectedEmps.add(c.dataset.empCheck);
      else state.selectedEmps.delete(c.dataset.empCheck);
      renderRecipients();
    }));
  document.querySelectorAll('[data-sub-link]').forEach((b) =>
    b.addEventListener('click', () => openEmployeeLinkPicker(b.dataset.subLink)));
  document.querySelectorAll('[data-sub-unlink]').forEach((b) =>
    b.addEventListener('click', () => unlinkSubscriber(b.dataset.subUnlink)));
  updateNoticeCount();
}
/* Manual linking: admin connects a registered subscriber to an
   employee ("this Telegram user is such-and-such employee"). */
function subscriberById(id) {
  return state.subscribers.find((s) => String(s.telegramChatId) === String(id));
}
function openEmployeeLinkPicker(subId) {
  const sub = subscriberById(subId);
  if (!sub) { toast('এই subscriber-কে পাওয়া যায়নি। Refresh করুন।', true); return; }
  openModal('<h3>Employee connect করুন</h3>' +
    '<p>Subscriber: <b>' + esc(L.subscriberDisplayName(sub)) + '</b>' +
    (sub.telegramUsername ? ' (@' + esc(sub.telegramUsername) + ')' : '') +
    (sub.mobile ? ' · ' + esc(bnNum(sub.mobile)) : ' · mobile দেয়নি') +
    '<br>ইনি কোন employee, তালিকা থেকে বেছে নিন:</p>' +
    '<input id="linkEmpSearch" type="search" class="link-emp-search" ' +
    'placeholder="খুঁজুন: নাম, code, mobile, পদবী…">' +
    '<div id="linkEmpList" class="link-emp-list"></div>' +
    '<div class="modal-actions">' +
    '<button class="btn" id="linkPickerClose" type="button">বন্ধ করুন</button></div>');
  const renderList = () => {
    const q = $('linkEmpSearch').value.trim().toLowerCase();
    const list = state.employees.filter((e) => !q ||
      [e.name, e.code, e.mobile, e.designation, e.telegramUsername]
        .join(' ').toLowerCase().includes(q));
    $('linkEmpList').innerHTML = list.length ? list.map((e) => {
      const isThis = String(e.telegramChatId || '') === String(sub.telegramChatId);
      const status = isThis
        ? '✅ এই subscriber-এর সাথেই connect করা আছে'
        : e.telegramChatId
          ? '⚠️ অন্য Telegram connect করা আছে' +
            (e.telegramUsername ? ' (@' + esc(e.telegramUsername) + ')' : '')
          : 'Telegram connect করা হয়নি';
      return '<button class="link-emp-row" type="button" data-link-emp="' +
        esc(e.code) + '"' + (isThis ? ' disabled' : '') + '>' +
        '<span class="title">' + esc(e.name) + '</span>' +
        '<span class="sub"> (' + esc(e.code) + ')' +
        (e.designation ? ' · ' + esc(e.designation) : '') +
        (e.mobile ? ' · ' + esc(bnNum(e.mobile)) : ' · mobile নেই') +
        '<br>' + status + '</span></button>';
    }).join('')
      : '<p class="hint">কোনো employee পাওয়া যায়নি।</p>';
    document.querySelectorAll('[data-link-emp]').forEach((b) =>
      b.addEventListener('click', () =>
        confirmSubscriberLink(sub, b.dataset.linkEmp)));
  };
  $('linkEmpSearch').addEventListener('input', renderList);
  $('linkPickerClose').addEventListener('click', closeModal);
  renderList();
  $('linkEmpSearch').focus();
}
async function confirmSubscriberLink(sub, employeeCode) {
  const emp = state.employees.find((e) => e.code === employeeCode);
  if (!emp) { toast('এই employee-কে পাওয়া যায়নি।', true); return; }
  const warnings = L.subscriberLinkWarnings(sub, emp);
  const prevEmp = sub.employeeCode
    ? state.employees.find((e) => e.code === sub.employeeCode) : null;
  let warnHtml = '';
  if (warnings.includes('replace')) {
    warnHtml += '<div class="warn">⚠️ <b>' + esc(emp.name) + '</b> আগেই অন্য একটা ' +
      'Telegram-এর সাথে connect করা আছেন' +
      (emp.telegramUsername ? ' (@' + esc(emp.telegramUsername) + ')' : '') +
      '। Connect করলে আগেরটা বাদ হয়ে এখন থেকে এই subscriber-এর ' +
      'Telegram-এই reminder যাবে।</div>';
  }
  if (warnings.includes('move')) {
    warnHtml += '<div class="warn">⚠️ এই subscriber আগেই <b>' +
      esc(prevEmp ? prevEmp.name : sub.employeeCode) + '</b> (' +
      esc(sub.employeeCode) + ')-এর সাথে connect করা আছেন। ' +
      'Connect করলে ওই employee-র connect বাদ হয়ে যাবে।</div>';
  }
  if (warnings.includes('mobile-mismatch')) {
    warnHtml += '<div class="warn">⚠️ Mobile number মিলছে না: subscriber-এর ' +
      esc(bnNum(sub.mobile)) + ', employee-র ' + esc(bnNum(emp.mobile)) +
      '। ঠিক মানুষ হলে তবু connect করতে পারবেন।</div>';
  }
  openModal('<h3>Connect নিশ্চিত করুন</h3>' +
    '<p>Subscriber <b>' + esc(L.subscriberDisplayName(sub)) + '</b>' +
    (sub.telegramUsername ? ' (@' + esc(sub.telegramUsername) + ')' : '') +
    (sub.mobile ? ' · ' + esc(bnNum(sub.mobile)) : '') +
    '<br>Employee <b>' + esc(emp.name) + '</b> (' + esc(emp.code) + ')' +
    (emp.designation ? ' · ' + esc(emp.designation) : '') +
    (emp.mobile ? ' · ' + esc(bnNum(emp.mobile)) : '') + '</p>' +
    warnHtml +
    '<p class="hint">Connect হলে ' + esc(emp.name) +
    ' Telegram-connected হিসেবে গণনা হবেন, পিকনিকের reminder এই ' +
    'Telegram-এই যাবে।</p>' +
    '<div class="modal-actions">' +
    '<button class="btn" id="linkNo" type="button">না, থাক</button>' +
    '<button class="btn btn-primary" id="linkYes" type="button">' +
    (warnings.includes('replace') ? 'হ্যাঁ, বদলে connect করুন' : 'হ্যাঁ, connect করুন') +
    '</button></div>');
  $('linkNo').addEventListener('click', closeModal);
  $('linkYes').addEventListener('click', async () => {
    $('linkYes').disabled = true;
    try {
      await api('/api/subscribers/link', {
        method: 'POST',
        body: JSON.stringify({
          telegramChatId: String(sub.telegramChatId),
          employeeCode: emp.code,
          replace: warnings.includes('replace'),
          move: warnings.includes('move')
        })
      });
      closeModal(); closeModal();
      toast('✅ ' + emp.name + ' (' + emp.code + ') connect হয়েছেন।');
      await loadData();
      await loadSubscribers(true);
    } catch (err) {
      $('linkYes').disabled = false;
      toast(err.message, true);
    }
  });
}
async function unlinkSubscriber(subId) {
  const sub = subscriberById(subId);
  if (!sub) { toast('এই subscriber-কে পাওয়া যায়নি। Refresh করুন।', true); return; }
  const emp = sub.employeeCode
    ? state.employees.find((e) => e.code === sub.employeeCode) : null;
  const yes = await confirmModal(
    (emp ? emp.name + ' (' + emp.code + ')' : sub.employeeCode) +
    '-এর সাথে ' + L.subscriberDisplayName(sub) +
    '-এর connect বাদ দেবেন? এরপর ওই employee আর এই Telegram-এ ' +
    'পিকনিকের reminder পাবেন না। Subscriber হিসেবে notice পাওয়া চলবে।',
    'হ্যাঁ, connect বাদ দিন');
  if (!yes) return;
  try {
    await api('/api/subscribers/unlink', {
      method: 'POST',
      body: JSON.stringify({ telegramChatId: String(sub.telegramChatId) })
    });
    toast('✅ Connect বাদ দেওয়া হয়েছে।');
    await loadData();
    await loadSubscribers(true);
  } catch (err) { toast(err.message, true); }
}
function updateNoticeCount() {
  const t = $('noticeText').value;
  $('noticeCount').textContent = bnNum(t.length) + ' / ৩৫০০ অক্ষর';
}
function renderNoticeHistory() {
  $('noticeHistory').innerHTML = state.notices.length
    ? state.notices.map((n) => '<div class="admin-row"><div>' +
      '<div class="title">' + esc(String(n.text || '').slice(0, 90)) +
      (String(n.text || '').length > 90 ? '…' : '') + '</div>' +
      '<div class="sub">' +
      (n.createdAt ? esc(new Date(n.createdAt).toLocaleString('bn-BD')) + ' · ' : '') +
      esc(n.audience === 'both' ? 'Subscriber + Employee'
        : n.audience === 'employees' ? 'Employee' : 'Subscriber') +
      (n.mode === 'all' ? ' (সবাইকে)' : ' (select করা)') +
      ' · পেয়েছেন ' + bnNum(n.sent || 0) + ' জন' +
      (n.failed ? ' · যায়নি ' + bnNum(n.failed) + ' জন' : '') +
      '</div></div></div>').join('')
    : '<p class="hint">এখনো কোনো notice পাঠানো হয়নি।</p>';
}
function noticeRecipientEstimate(mode) {
  const audience = noticeAudience();
  const list = [];
  if (audience === 'subscribers' || audience === 'both') {
    state.subscribers
      .filter((s) => s.status !== 'blocked' &&
        (mode === 'all' || state.selectedSubs.has(String(s.telegramChatId))))
      .forEach((s) => list.push({ chatId: String(s.telegramChatId) }));
  }
  if (audience === 'employees' || audience === 'both') {
    state.employees
      .filter((e) => e.telegramChatId &&
        (mode === 'all' || state.selectedEmps.has(e.code)))
      .forEach((e) => list.push({ chatId: String(e.telegramChatId) }));
  }
  return L.dedupeRecipients(list).length;
}
async function sendNotice(mode) {
  const text = $('noticeText').value.trim();
  if (!text) { toast('আগে message লিখুন।', true); return; }
  const count = noticeRecipientEstimate(mode);
  if (!count) {
    toast(mode === 'all'
      ? 'পাঠানোর মতো কেউ নেই। আগে কাউকে bot-এ Start দিতে বলুন।'
      : 'আগে কাউকে select করুন।', true);
    return;
  }
  const audienceLabel = { subscribers: 'Subscriber', employees: 'Employee',
    both: 'Subscriber + Employee' }[noticeAudience()];
  const yes = await new Promise((resolve) => {
    openModal('<h3>Notice পাঠাবেন?</h3>' +
      '<p>' + esc(audienceLabel) + ' — মোট <b>' + bnNum(count) +
      ' জন</b> এই message পাবেন' +
      (mode === 'all' ? ' (সবাইকে bulk)' : ' (select করা)') + ':</p>' +
      '<div class="notice-preview">📢 ACL Electrical\n\n' + esc(text) + '</div>' +
      '<div class="modal-actions">' +
      '<button class="btn" id="ntNo" type="button">না, থাক</button>' +
      '<button class="btn btn-primary" id="ntYes" type="button">হ্যাঁ, পাঠান</button></div>');
    $('ntNo').addEventListener('click', () => { closeModal(); resolve(false); });
    $('ntYes').addEventListener('click', () => { closeModal(); resolve(true); });
  });
  if (!yes) return;
  const btn = mode === 'all' ? $('btnNoticeAll') : $('btnNoticeSelected');
  btn.disabled = true;
  try {
    const d = await api('/api/notice/send', {
      method: 'POST',
      body: JSON.stringify({
        audience: noticeAudience(), mode, text,
        subscriberIds: Array.from(state.selectedSubs),
        employeeCodes: Array.from(state.selectedEmps)
      })
    });
    toast('✅ Notice গেছে: ' + bnNum(d.sent) + ' জন পেয়েছেন' +
      (d.failed ? ', ' + bnNum(d.failed) + ' জনকে যায়নি' : '') + '।');
    await loadSubscribers(true);
  } catch (err) { toast(err.message, true); }
  btn.disabled = false;
}
function exportSubscribersExcel() {
  if (!state.subscribers.length) { toast('এখনো কোনো subscriber নেই।', true); return; }
  const rows = state.subscribers.map((s) => ({
    'Name': s.name || '', 'Telegram Display Name': s.displayName || '',
    'Telegram Username': s.telegramUsername ? '@' + s.telegramUsername : '',
    'Mobile': s.mobile || '', 'Employee Code': s.employeeCode || '',
    'Status': s.status || 'active',
    'Joined': s.joinedAt ? new Date(s.joinedAt).toISOString().slice(0, 10) : ''
  }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb,
    XLSX.utils.json_to_sheet(rows), 'Subscribers');
  XLSX.writeFile(wb, 'acl-subscribers.xlsx');
  toast('✅ Subscriber Excel download হয়েছে।');
}

/* ---------- Telegram reminder (dashboard) ---------- */
function upcomingNotConnectedHtml() {
  const today = L.dhakaParts(new Date()).date;
  const rows = [];
  sortDated(state.picnics).forEach((p) => {
    if (!p.date || p.date < today) return;
    const missing = (p.attendees || []).filter((a) => !a.telegramChatId);
    if (!missing.length) return;
    rows.push('<div class="admin-row"><div><div class="title">' +
      esc(p.event || p.association) + ' <span class="sub">' + esc(formatDateBn(p.date)) + '</span></div>' +
      '<div class="sub">❌ Telegram connect হয়নি: ' +
      missing.map((a) => esc(a.name)).join(', ') +
      ' — ওনারা reminder পাবেন না। ওনাদের connect link পাঠান, অথবা @aclelectrical_bot-এ ' +
      'Start চেপে mobile number share করতে বলুন।</div></div></div>');
  });
  return '<h3>আসন্ন পিকনিকে কারা reminder পাবেন না</h3>' +
    (rows.length ? rows.join('')
      : '<p class="hint">✅ আসন্ন পিকনিকের সব attendee-র Telegram connect আছে।</p>');
}
async function loadTelegramStatus() {
  const box = $('telegramStatus');
  if (!box) return;
  try {
    const d = await api('/api/telegram/status');
    const row = (label, set, optional) => '<div>' + (set ? '✅' : (optional ? '➖' : '❌')) +
      ' ' + esc(label) + (set ? ' সেট করা আছে'
        : optional ? ' সেট করা হয়নি (group reminder-এর জন্য লাগবে)'
        : ' সেট করা হয়নি') + '</div>';
    const connected = state.employees.filter((e) => e.telegramChatId).length;
    box.innerHTML = '<b>Bot:</b> ' + esc(d.bot) +
      row('Bot token', d.tokenSet) +
      (d.tokenSource === 'dashboard'
        ? '<div>🔑 Token <b>Dashboard থেকে বসানো</b> — এটাই চলছে' +
          (d.botUsername ? ' (@' + esc(d.botUsername) + ')' : '') + '।</div>'
        : d.tokenSource === 'env'
          ? '<div>🔑 Token <b>Vercel env থেকে</b> চলছে। BotFather-এ token বদলে থাকলে নিচের ঘরে নতুন token paste করুন।</div>'
          : '') +
      (d.dashboardTokenUnreadable
        ? '<div>⚠️ Dashboard-এ বসানো token পড়া যাচ্ছে না, তাই Vercel env-এর token চলছে। নিচের ঘরে token আবার paste করুন।</div>' : '') +
      row('CRON_SECRET', d.cronSecretSet) +
      (d.cronSecretSet && d.cronSecretValid === false
        ? '<div>ℹ️ CRON_SECRET-এ space বা অন্য চিহ্ন আছে — reminder cron তবু চলবে (Vercel secret-টা হুবহু পাঠায়)। পরে সুযোগ হলে শুধু ইংরেজি অক্ষর, সংখ্যা, - আর _ দিয়ে বদলে নেওয়া ভালো।</div>' : '') +
      row('TELEGRAM_WEBHOOK_SECRET', d.webhookSecretSet) +
      (d.webhookSecretSet && d.webhookSecretValid === false
        ? '<div>⚠️ TELEGRAM_WEBHOOK_SECRET-এ ভুল চিহ্ন আছে। Secret-এ শুধু ইংরেজি অক্ষর, সংখ্যা, - আর _ ব্যবহার করা যাবে, space বা অন্য চিহ্ন নয়। Vercel-এ secret বদলে redeploy করে আবার চেষ্টা করুন।</div>' : '') +
      row('TELEGRAM_CHAT_ID', d.chatIdSet, true) +
      (d.webhookActive
        ? '<div>✅ <b>Webhook চালু আছে</b>' +
          (d.webhookUrl ? ' (' + esc(d.webhookUrl) + ')' : '') + '। ' +
          'Employee-রা Start দিলে bot উত্তর দেবে, connect-ও হবে।</div>'
        : '<div>❌ <b>Webhook চালু হয়নি।</b> নিচের "Webhook চালু করুন" button চাপুন, ' +
          'নাহলে Start দিলেও bot উত্তর দেবে না, connect-ও হবে না।</div>') +
      (d.webhookError ? '<div>⚠️ ' + esc(d.webhookError) + '</div>' : '') +
      (d.pendingUpdateCount
        ? '<div>⏳ Telegram-এ ' + bnNum(d.pendingUpdateCount) +
          'টা message জমে আছে, webhook ঠিকমতো চললে এগুলো পৌঁছে যাবে।</div>' : '') +
      (d.lastErrorMessage
        ? '<div>⚠️ Webhook-এর শেষ সমস্যা: ' + esc(d.lastErrorMessage) +
          (d.lastErrorDate ? ' (' + esc(new Date(d.lastErrorDate).toLocaleString('bn-BD')) + ')' : '') +
          '। সমস্যা থেকে গেলে "Webhook আবার চালু করুন" চাপুন।</div>' : '') +
      '<div>👥 Employee Telegram connected: ' + bnNum(connected) + ' / ' +
      bnNum(state.employees.length) + ' জন</div>' +
      (d.admin
        ? '<div>📩 Bot inbox-এর admin: <b>' + esc(d.admin.name) + '</b>' +
          (d.admin.username ? ' (@' + esc(d.admin.username) + ')' : '') +
          ' — কেউ bot-এ লিখলে ওনার Telegram-এ alert যাবে। ' +
          '<a href="/dashboard/inbox" data-dashboard-link>Inbox page →</a></div>'
        : '<div>⚠️ <b>Admin Telegram set করা হয়নি — bot-এর message-এর alert যাবে না।</b> ' +
          '<a href="/dashboard/inbox" data-dashboard-link>Inbox page</a> থেকে নিজেকে admin select করুন।</div>') +
      (d.inboxUnread
        ? '<div>📩 Inbox-এ <b>' + bnNum(d.inboxUnread) +
          'টি message পড়া হয়নি</b>।</div>' : '') +
      (d.claudeAccessSet
        ? '<div>🤖 <b>Muse access চালু আছে</b> — Muse chat-এ ছবি আর ' +
          'কে কে যাবেন বললেই website-এ পিকনিক/attendee update করে দিতে ' +
          'পারবে। বন্ধ করতে Vercel-এর Environment Variables থেকে ' +
          'MUSE_API_KEY মুছে redeploy করুন।</div>'
        : '<div>🤖 <b>Muse access বন্ধ আছে</b> — Muse সরাসরি website ' +
          'update করতে পারবে না। চালু করতে Vercel-এর Environment ' +
          'Variables-এ MUSE_API_KEY (লম্বা গোপন লেখা) বসিয়ে redeploy ' +
          'করুন। Key chat-এ কাউকে দেবেন না।</div>') +
      (d.configured
        ? '<div>✅ Private Telegram reminder চালু আছে — poster ছবি, যারা যাবেন তাদের নাম + phone number আর link-সহ যাবে।</div>' +
          (d.adminReminderEnabled === false
            ? '<div>👑 Admin-কে সব পিকনিকের reminder পাঠানো <b>বন্ধ</b> ' +
              'আছে — নিচের switch থেকে চালু করা যাবে। Attendee-দের ' +
              'reminder আগের মতোই যাবে।</div>'
            : d.admin
            ? '<div>👑 Admin <b>' + esc(d.admin.name) + '</b> সব পিকনিকের ' +
              'reminder পাবেন — attendee তালিকায় না থাকলেও। Admin নিজে ' +
              'attendee হলে একবারই যাবে।</div>'
            : '<div>👑 Admin select করা হলে তিনি সব পিকনিকের reminder ' +
              'পাবেন — attendee তালিকায় না থাকলেও।</div>')
        : '<div>⚠️ এখনো চালু হয়নি: ' + esc(d.missing.join(', ')) + ' বসাতে হবে।</div>');
    $('btnTelegramTokenClear').classList.toggle('hidden', !d.dashboardTokenSet);
    $('telegramTokenSource').textContent = d.tokenSource === 'dashboard'
      ? 'এখন dashboard থেকে বসানো token চলছে। Token কখনো এখানে দেখানো হয় না।'
      : 'এখন Vercel env-এর token চলছে।';
    $('btnTelegramWebhook').textContent = d.webhookActive
      ? '🔌 Webhook আবার চালু করুন' : '🔌 Webhook চালু করুন';
    $('btnTelegramWebhookOff').classList.toggle('hidden', !d.webhookActive);
    $('chkGroupReminder').checked = !!d.groupReminder;
    $('chkAdminReminder').checked = d.adminReminderEnabled !== false;
    $('adminReminderState').textContent =
      d.adminReminderEnabled === false ? '— এখন বন্ধ আছে' : '— এখন চালু আছে';
    const sel = $('telegramTestEmployee');
    const conn = state.employees.filter((e) => e.telegramChatId);
    sel.innerHTML = conn.length
      ? conn.map((e) => '<option value="' + esc(e.code) + '">' + esc(e.name) + '</option>').join('')
      : '<option value="">কেউ connect করেননি</option>';
    $('telegramUpcoming').innerHTML = upcomingNotConnectedHtml();
  } catch (err) { box.textContent = err.message; }
}
async function telegramWebhookSetup() {
  try {
    const d = await api('/api/telegram/webhook-setup', { method: 'POST', body: '{}' });
    toast('✅ Webhook চালু হয়েছে। এখন bot-এ Start দিলে উত্তর আসবে।');
    await loadTelegramStatus();
  } catch (err) { toast(err.message, true); }
}
async function telegramWebhookOff() {
  const yes = await confirmModal(
    'Webhook বন্ধ করলে bot আর কারো message পাবে না: Start দিলে উত্তর আসবে না, ' +
    'নতুন employee connect-ও করতে পারবেন না। তবে যারা আগেই connect করেছেন, ' +
    'তাদের কাছে পিকনিকের reminder cron থেকে আগের মতোই যেতেই থাকবে। ' +
    'পরে চাইলে আবার চালু করা যাবে। বন্ধ করবেন?',
    'হ্যাঁ, বন্ধ করুন');
  if (!yes) return;
  try {
    await api('/api/telegram/webhook-off', { method: 'POST', body: '{}' });
    toast('⏹️ Webhook বন্ধ হয়েছে। Reminder আগের মতোই যাবে, শুধু bot উত্তর/connect করবে না।');
    await loadTelegramStatus();
  } catch (err) { toast(err.message, true); }
}
async function telegramTokenSave() {
  const input = $('telegramBotToken');
  const token = input.value.trim();
  if (!token) { toast('আগে BotFather থেকে নতুন token copy করে paste করুন।', true); return; }
  try {
    const d = await api('/api/telegram/token', {
      method: 'POST', body: JSON.stringify({ token })
    });
    input.value = '';
    toast(d.webhookRegistered
      ? '✅ নতুন token save হয়েছে, webhook-ও চালু হয়েছে। এখন bot-এ hi পাঠিয়ে দেখুন।'
      : '✅ Token save হয়েছে, কিন্তু webhook নিজে থেকে চালু হয়নি। "Webhook আবার চালু করুন" button চাপুন।');
    await loadTelegramStatus();
  } catch (err) { toast(err.message, true); }
}
async function telegramTokenClear() {
  const yes = await confirmModal(
    'Dashboard থেকে বসানো token বাদ দিলে আবার Vercel env-এর token চলবে। ' +
    'Env-এর token পুরনো/বাতিল হলে bot আবার বন্ধ হয়ে যাবে। বাদ দেবেন?',
    'হ্যাঁ, বাদ দিন');
  if (!yes) return;
  try {
    const d = await api('/api/telegram/token/clear', { method: 'POST', body: '{}' });
    toast(d.webhookRegistered
      ? 'Dashboard token বাদ হয়েছে, Vercel env-এর token দিয়ে webhook চালু হয়েছে।'
      : 'Dashboard token বাদ হয়েছে। এখন Vercel env-এর token চলবে।');
    await loadTelegramStatus();
  } catch (err) { toast(err.message, true); }
}
async function telegramAdminReminderToggle() {
  const chk = $('chkAdminReminder');
  if (!chk.checked) {
    const yes = await confirmModal(
      'Admin-কে সব পিকনিকের reminder পাঠানো বন্ধ করবেন? বন্ধ থাকলে ' +
      'admin আর প্রতিটা পিকনিকের reminder copy পাবেন না। তবে যারা ' +
      'picnic-এ যাবেন, সেই attendee-দের reminder আগের মতোই যেতেই ' +
      'থাকবে, আর bot inbox-এর alert-ও আগের মতোই আসবে। পরে চাইলে ' +
      'এই switch থেকেই আবার চালু করা যাবে।',
      'হ্যাঁ, বন্ধ করুন');
    if (!yes) { chk.checked = true; return; }
  }
  try {
    const d = await api('/api/telegram/settings', {
      method: 'POST',
      body: JSON.stringify({ adminReminderEnabled: chk.checked })
    });
    chk.checked = d.adminReminderEnabled !== false;
    $('adminReminderState').textContent = chk.checked
      ? '— এখন চালু আছে' : '— এখন বন্ধ আছে';
    toast(chk.checked
      ? '✅ Admin-কে সব পিকনিকের reminder পাঠানো চালু হলো।'
      : '⏹️ Admin-কে সব পিকনিকের reminder পাঠানো বন্ধ হলো। Attendee-দের reminder আগের মতোই যাবে।');
    await loadTelegramStatus();
  } catch (err) { toast(err.message, true); await loadTelegramStatus(); }
}
async function telegramGroupToggle() {
  try {
    const d = await api('/api/telegram/settings', {
      method: 'POST',
      body: JSON.stringify({ groupReminder: $('chkGroupReminder').checked })
    });
    toast(d.groupReminder
      ? 'Group reminder-ও চালু হলো।'
      : 'Group reminder বন্ধ। Reminder শুধু attendee-দের private message-এ যাবে।');
  } catch (err) { toast(err.message, true); await loadTelegramStatus(); }
}
async function telegramTestDm() {
  const code = $('telegramTestEmployee').value;
  if (!code) { toast('আগে একজন employee-কে Telegram connect করতে হবে।', true); return; }
  try {
    const d = await api('/api/telegram/test', {
      method: 'POST', body: JSON.stringify({ employeeCode: code })
    });
    toast(d.photo ? '✅ Private test message গেছে — poster ছবিসহ।'
      : d.photoFallback ? '⚠️ Test message গেছে, কিন্তু poster ছবি যায়নি বলে শুধু লেখা গেছে। Poster link ঠিক আছে কিনা দেখুন।'
      : '✅ Private test message গেছে (poster-সহ পিকনিক নেই বলে শুধু লেখা)।');
  } catch (err) { toast(err.message, true); }
}
async function telegramTest() {
  try {
    const d = await api('/api/telegram/test', { method: 'POST', body: '{}' });
    toast(d.photo ? '✅ Telegram group-এ test message গেছে — poster ছবিসহ।'
      : d.photoFallback ? '⚠️ Group test message গেছে, কিন্তু poster ছবি যায়নি বলে শুধু লেখা গেছে।'
      : '✅ Telegram group-এ test message গেছে (poster-সহ পিকনিক নেই বলে শুধু লেখা)।');
  } catch (err) { toast(err.message, true); }
}
async function telegramFindChats() {
  const box = $('telegramChats');
  box.innerHTML = '<p class="hint">Group খোঁজা হচ্ছে…</p>';
  try {
    const d = await api('/api/telegram/chats');
    if (!d.chats.length) { box.innerHTML = '<p class="hint">' + esc(d.hint) + '</p>'; return; }
    box.innerHTML = d.chats.map((c) =>
      '<div class="admin-row"><div><div class="title">' + esc(c.title) + '</div>' +
      '<div class="sub">TELEGRAM_CHAT_ID: <code>' + esc(c.id) + '</code></div></div>' +
      '<button class="btn btn-small" data-copy-chat="' + esc(c.id) + '" type="button">🔗 ID Copy</button></div>'
    ).join('') + '<p class="hint">এই ID-টা Vercel-এর Environment Variables-এ TELEGRAM_CHAT_ID হিসেবে বসিয়ে আবার deploy করুন।</p>';
    box.querySelectorAll('[data-copy-chat]').forEach((b) =>
      b.addEventListener('click', () => copyText(b.dataset.copyChat,
        '✅ Chat ID copy হয়েছে: ' + b.dataset.copyChat)));
  } catch (err) { box.innerHTML = '<p class="hint">' + esc(err.message) + '</p>'; }
}

/* ---------- Bot inbox: dashboard thread + admin Telegram alert ---------- */
function formatDateTimeBn(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleString('bn-BD', { day: 'numeric', month: 'short',
    hour: 'numeric', minute: '2-digit' });
}
function setInboxBadge(n) {
  state.inboxUnread = n || 0;
  const badge = $('inboxBadge');
  if (!badge) return;
  badge.textContent = state.inboxUnread ? bnNum(state.inboxUnread) : '';
  badge.classList.toggle('hidden', !state.inboxUnread);
}
async function updateInboxBadge() {
  try {
    const d = await api('/api/inbox/unread');
    setInboxBadge(d.unread);
  } catch (e) { /* badge is best-effort */ }
}
async function loadInbox() {
  try {
    const d = await api('/api/inbox');
    state.inboxConversations = d.conversations || [];
    state.inboxSubscribers = d.subscribers || [];
    state.inboxAdmin = d.admin || null;
    setInboxBadge(d.unreadTotal);
    renderInboxAdminBox();
    renderInboxList();
    if (state.inboxSelected) {
      const still = state.inboxConversations
        .some((c) => c.telegramChatId === state.inboxSelected);
      if (still) openInboxThread(state.inboxSelected, true);
    }
  } catch (err) {
    $('inboxSummary').textContent = err.message;
  }
}
function inboxPersonLine(p) {
  return [p.username ? '@' + p.username : '',
    p.mobile ? bnNum(p.mobile) : '',
    p.employeeCode ? '🔗 ' + (p.employeeName || p.employeeCode) +
      ' (' + p.employeeCode + ')' : '']
    .filter(Boolean).join(' · ');
}
function renderInboxAdminBox() {
  const box = $('inboxAdminBox');
  const admin = state.inboxAdmin;
  let html = '';
  if (admin) {
    html += '<div class="admin-row"><div><div class="title">👤 Admin Telegram: ' +
      esc(admin.name) + '</div><div class="sub">' +
      esc(inboxPersonLine(admin) || 'নতুন message-এর alert এই Telegram-এ যাবে') +
      ' — alert-এ reply দিলেই reply user-এর কাছে যাবে।</div></div>' +
      '<span class="row-actions">' +
      '<button class="btn btn-small" type="button" id="btnInboxAdminChange">Admin বদলান</button>' +
      '<button class="btn btn-small btn-danger" type="button" id="btnInboxAdminClear">বাদ দিন</button>' +
      '</span></div>';
  } else {
    html += '<div class="warn">⚠️ <b>Admin Telegram set করা হয়নি — alert যাবে না।</b> ' +
      'নিজে আগে @aclelectrical_bot-এ Start দিন, তারপর নিচের তালিকা থেকে নিজেকে admin select করুন। ' +
      'তাহলে কেউ bot-এ লিখলেই আপনার Telegram-এ alert আসবে।</div>';
  }
  if (!admin || state.inboxAdminPickerOpen) {
    html += '<div class="field"><label for="inboxAdminSearch">Admin হিসেবে select করুন ' +
      '(bot-এ Start দেওয়া subscriber-দের তালিকা)</label>' +
      '<input id="inboxAdminSearch" type="search" ' +
      'placeholder="খুঁজুন: নাম, username, mobile…">' +
      '<div id="inboxAdminList" class="link-emp-list"></div></div>';
  }
  box.innerHTML = html;
  const change = $('btnInboxAdminChange');
  if (change) change.addEventListener('click', () => {
    state.inboxAdminPickerOpen = !state.inboxAdminPickerOpen;
    renderInboxAdminBox();
  });
  const clear = $('btnInboxAdminClear');
  if (clear) clear.addEventListener('click', clearInboxAdmin);
  const search = $('inboxAdminSearch');
  if (search) {
    const renderList = () => {
      const q = search.value.trim().toLowerCase();
      const list = state.inboxSubscribers.filter((s) => !q ||
        [s.name, s.username, s.mobile, s.employeeCode]
          .join(' ').toLowerCase().includes(q));
      $('inboxAdminList').innerHTML = list.length ? list.map((s) => {
        const isAdmin = admin && admin.telegramChatId === s.telegramChatId;
        return '<button class="link-emp-row" type="button" data-inbox-admin="' +
          esc(s.telegramChatId) + '"' + (isAdmin ? ' disabled' : '') + '>' +
          '<span class="title">' + esc(s.name) + '</span>' +
          '<span class="sub"> ' + esc(inboxPersonLine(s)) +
          (isAdmin ? ' · ✅ এখনকার admin' : '') + '</span></button>';
      }).join('')
        : '<p class="hint">কোনো subscriber পাওয়া যায়নি। আগে @aclelectrical_bot-এ Start দিন, তারপর Refresh করুন।</p>';
      document.querySelectorAll('[data-inbox-admin]').forEach((b) =>
        b.addEventListener('click', () => setInboxAdmin(b.dataset.inboxAdmin)));
    };
    search.addEventListener('input', renderList);
    renderList();
  }
}
async function setInboxAdmin(chatId) {
  const sub = state.inboxSubscribers
    .find((s) => s.telegramChatId === String(chatId));
  if (!sub) { toast('এই subscriber-কে পাওয়া যায়নি। Refresh করুন।', true); return; }
  const yes = await confirmModal(
    '<b>' + esc(sub.name) + '</b>' +
    (sub.username ? ' (@' + esc(sub.username) + ')' : '') +
    '-কে admin করবেন? কেউ bot-এ message লিখলে alert ওনার Telegram-এ যাবে, ' +
    'আর ওই alert-এ reply দিলে reply টা user-এর কাছে যাবে।',
    'হ্যাঁ, admin করুন');
  if (!yes) return;
  try {
    const d = await api('/api/inbox/admin', {
      method: 'POST', body: JSON.stringify({ telegramChatId: chatId })
    });
    state.inboxAdmin = d.admin || null;
    state.inboxAdminPickerOpen = false;
    renderInboxAdminBox();
    toast('✅ Admin set হয়েছে। ওনার Telegram-এ একটা জানানো message-ও গেছে।');
  } catch (err) { toast(err.message, true); }
}
async function clearInboxAdmin() {
  const yes = await confirmModal(
    'Admin বাদ দিলে নতুন message-এর alert আর কারো Telegram-এ যাবে না। ' +
    'Dashboard Inbox-এ message আগের মতোই আসবে। বাদ দেবেন?',
    'হ্যাঁ, বাদ দিন');
  if (!yes) return;
  try {
    await api('/api/inbox/admin', {
      method: 'POST', body: JSON.stringify({ telegramChatId: '' })
    });
    state.inboxAdmin = null;
    state.inboxAdminPickerOpen = false;
    renderInboxAdminBox();
    toast('Admin বাদ হয়েছে। এখন alert যাবে না, শুধু dashboard Inbox-এ message আসবে।');
  } catch (err) { toast(err.message, true); }
}
function renderInboxList() {
  const q = state.inboxSearch.toLowerCase();
  const list = state.inboxConversations.filter((c) => !q ||
    [c.name, c.username, c.mobile, c.employeeCode, c.employeeName, c.lastText]
      .join(' ').toLowerCase().includes(q));
  $('inboxSummary').innerHTML = '💬 মোট conversation: <b>' +
    bnNum(state.inboxConversations.length) + ' জন</b>' +
    (state.inboxUnread
      ? ' · <b>' + bnNum(state.inboxUnread) + 'টি message পড়া হয়নি</b>' : '');
  $('inboxList').innerHTML = list.length ? list.map((c) =>
    '<button class="inbox-row' +
    (c.telegramChatId === state.inboxSelected ? ' active' : '') +
    (c.unread ? ' unread' : '') + '" type="button" data-inbox-open="' +
    esc(c.telegramChatId) + '">' +
    '<span class="inbox-row-head"><span class="title">' + esc(c.name) + '</span>' +
    (c.unread ? '<span class="unread-badge">' + bnNum(c.unread) + '</span>' : '') +
    '<span class="inbox-time">' + esc(formatDateTimeBn(c.lastAt)) + '</span></span>' +
    '<span class="sub">' + esc(inboxPersonLine(c)) +
    (c.blocked ? ' · ⛔ bot block করেছেন' : '') + '</span>' +
    '<span class="inbox-snippet">' +
    (c.lastDirection === 'out' ? '↩️ আপনি: ' : '') +
    esc(String(c.lastText || '').slice(0, 90)) + '</span></button>').join('')
    : '<p class="hint">এখনো কেউ bot-এ message লেখেনি। কেউ লিখলেই এখানে আসবে।</p>';
  document.querySelectorAll('[data-inbox-open]').forEach((b) =>
    b.addEventListener('click', () => openInboxThread(b.dataset.inboxOpen)));
}
async function openInboxThread(chatId, keepScroll) {
  state.inboxSelected = String(chatId);
  renderInboxList();
  try {
    const d = await api('/api/inbox/thread/' + encodeURIComponent(chatId));
    state.inboxMessages = d.messages || [];
    state.inboxSender = d.sender || null;
    setInboxBadge(d.unread);
    const conv = state.inboxConversations
      .find((c) => c.telegramChatId === state.inboxSelected);
    if (conv) conv.unread = 0;
    renderInboxList();
    renderInboxThread(d.blocked);
    if (!keepScroll) {
      const box = $('inboxMessages');
      if (box) box.scrollTop = box.scrollHeight;
    }
  } catch (err) { toast(err.message, true); }
}
function renderInboxThread(blocked) {
  const s = state.inboxSender || {};
  $('inboxThread').innerHTML =
    '<div class="inbox-thread-head"><div class="title">' + esc(s.name || '') +
    '</div><div class="sub">' + esc(inboxPersonLine(s)) +
    (blocked ? ' · ⛔ bot block করেছেন, reply যাবে না' : '') + '</div></div>' +
    '<div id="inboxMessages" class="inbox-messages">' +
    (state.inboxMessages.length ? state.inboxMessages.map((m) =>
      '<div class="bubble-row ' + (m.direction === 'out' ? 'out' : 'in') + '">' +
      '<div class="bubble"><div class="bubble-text">' + esc(m.text) + '</div>' +
      '<div class="bubble-time">' +
      (m.direction === 'out'
        ? (m.via === 'admin-telegram' ? 'আপনি (Telegram থেকে) · ' : 'আপনি · ')
        : '') +
      esc(formatDateTimeBn(m.createdAt)) + '</div></div></div>').join('')
      : '<p class="hint">কোনো message নেই।</p>') +
    '</div>' +
    '<div class="field"><label for="inboxReplyText">Reply লিখুন</label>' +
    '<textarea id="inboxReplyText" rows="3" maxlength="3500" ' +
    'placeholder="Reply-এর লেখা এখানে লিখুন…"></textarea></div>' +
    '<button id="btnInboxReply" class="btn btn-primary" type="button">↩️ Reply পাঠান</button>' +
    '<p class="hint">Reply টা bot থেকে ওনার কাছে private message-এ যাবে।</p>';
  $('btnInboxReply').addEventListener('click', sendInboxReplyFromDashboard);
  $('inboxReplyText').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      sendInboxReplyFromDashboard();
    }
  });
  const box = $('inboxMessages');
  if (box) box.scrollTop = box.scrollHeight;
}
async function sendInboxReplyFromDashboard() {
  const text = $('inboxReplyText').value.trim();
  if (!text) { toast('Reply-এর লেখা লিখুন, তারপর পাঠান।', true); return; }
  try {
    await api('/api/inbox/reply', {
      method: 'POST',
      body: JSON.stringify({ telegramChatId: state.inboxSelected, text })
    });
    toast('✅ Reply গেছে।');
    await loadInbox();
  } catch (err) { toast(err.message, true); }
}

/* ---------- Init ---------- */
$('btnLogin').addEventListener('click', doLogin);
['loginUsername', 'loginPassword'].forEach((id) => {
  $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter') doLogin(); });
});
$('btnLogout').addEventListener('click', async () => {
  try { await api('/api/logout', { method: 'POST', body: '{}' }); } catch (e) { /* ignore */ }
  window.location.replace('/login');
});
$('btnPdf').addEventListener('click', printPdf);
$('btnAddPicnic').addEventListener('click', () => openPicnicForm(null));
$('btnAddEmployee').addEventListener('click', () => openEmployeeForm(null));
$('btnExport').addEventListener('click', exportExcel);
$('btnTelegramTest').addEventListener('click', telegramTest);
$('btnTelegramTestDm').addEventListener('click', telegramTestDm);
$('btnTelegramWebhook').addEventListener('click', telegramWebhookSetup);
$('btnTelegramTokenSave').addEventListener('click', telegramTokenSave);
$('btnTelegramTokenClear').addEventListener('click', telegramTokenClear);
$('btnTelegramWebhookOff').addEventListener('click', telegramWebhookOff);
$('chkGroupReminder').addEventListener('change', telegramGroupToggle);
$('chkAdminReminder').addEventListener('change', telegramAdminReminderToggle);
$('btnCopyConnectLinks').addEventListener('click', copyAllConnectLinks);
$('btnCopyTelegramInstructions').addEventListener('click', copyTelegramInstructions);
$('btnCopyTelegramInstructions2').addEventListener('click', copyTelegramInstructions);
$('btnTelegramChats').addEventListener('click', telegramFindChats);
document.querySelectorAll('input[name="noticeAudience"]').forEach((r) =>
  r.addEventListener('change', renderRecipients));
$('noticeText').addEventListener('input', updateNoticeCount);
$('subscriberSearch').addEventListener('input', (e) => {
  state.subSearch = e.target.value.trim(); renderRecipients();
});
$('chkSelectAllRecipients').addEventListener('change', (e) => {
  const audience = noticeAudience();
  if (audience === 'subscribers' || audience === 'both') {
    visibleSubscribers().filter((s) => s.status !== 'blocked').forEach((s) => {
      if (e.target.checked) state.selectedSubs.add(String(s.telegramChatId));
      else state.selectedSubs.delete(String(s.telegramChatId));
    });
  }
  if (audience === 'employees' || audience === 'both') {
    visibleEmployees().forEach((emp) => {
      if (e.target.checked) state.selectedEmps.add(emp.code);
      else state.selectedEmps.delete(emp.code);
    });
  }
  renderRecipients();
});
$('btnNoticeSelected').addEventListener('click', () => sendNotice('selected'));
$('btnNoticeAll').addEventListener('click', () => sendNotice('all'));
$('btnSubscriberRefresh').addEventListener('click', () => loadSubscribers(true));
$('inboxSearch').addEventListener('input', (e) => {
  state.inboxSearch = e.target.value.trim();
  renderInboxList();
});
$('btnInboxRefresh').addEventListener('click', loadInbox);
$('btnSubscriberExport').addEventListener('click', exportSubscribersExcel);
$('importFile').addEventListener('change', (e) => {
  if (e.target.files[0]) handleImportFile(e.target.files[0]);
  e.target.value = '';
});
$('searchBox').addEventListener('input', (e) => { state.search = e.target.value.trim(); renderCards(); });
$('calPrev').addEventListener('click', () => moveCalendarMonth(-1));
$('calNext').addEventListener('click', () => moveCalendarMonth(1));
$('calToday').addEventListener('click', () => {
  const today = L.dhakaParts(new Date()).date;
  const [y, m] = today.split('-').map(Number);
  state.calYear = y;
  state.calMonth = m;
  state.calSelectedDate = today;
  renderCalendar();
});
/* Dashboard tab/overview links change the URL without reloading;
   modifier-click / middle-click still opens the real link normally. */
document.addEventListener('click', (e) => {
  const link = e.target.closest('a.tab, a[data-dashboard-link]');
  if (!link || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
  const path = L.normalizePath(new URL(link.href).pathname);
  if (!L.dashboardSectionFromPath(path)) return;
  e.preventDefault();
  navigateDashboard(path);
});
window.addEventListener('popstate', () => {
  ROUTE = L.normalizePath(window.location.pathname);
  if (L.isDashboardPath(ROUTE) && !state.admin) {
    window.location.replace('/login?next=' +
      encodeURIComponent(L.safeLoginNext(ROUTE)));
    return;
  }
  if (L.isDashboardPath(ROUTE) && !L.dashboardSectionFromPath(ROUTE)) {
    window.history.replaceState(null, '', '/dashboard');
    ROUTE = '/dashboard';
  }
  if (ROUTE === '/login' && state.admin) {
    window.location.replace('/dashboard');
    return;
  }
  renderAll();
});
loadData();
