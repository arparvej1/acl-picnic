'use strict';
/* Server-rendered picnic detail page: /picnic/<slug>
   (vercel.json rewrites /picnic/:slug -> /api/picnic?slug=:slug)
   Meta/OG tags are rendered on the server so search engines and social
   share previews see the right title, description and poster image. */
const { MongoClient } = require('mongodb');
const logic = require('../public/logic.js');

const DB_NAME = process.env.MONGODB_DB || 'aclPicnicDB';
let clientPromise = null;
function db() {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI not set');
  if (!clientPromise) clientPromise = new MongoClient(process.env.MONGODB_URI).connect();
  return clientPromise.then((c) => c.db(DB_NAME));
}

function esc(s) {
  return String(s === undefined || s === null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
const BN_DAYS = ['রবিবার', 'সোমবার', 'মঙ্গলবার', 'বুধবার', 'বৃহস্পতিবার', 'শুক্রবার', 'শনিবার'];
const BN_MONTHS = ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই',
  'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'];
const BN_DIGITS = '০১২৩৪৫৬৭৮৯';
function bnNum(s) { return String(s).replace(/[0-9]/g, (d) => BN_DIGITS[Number(d)]); }
function formatDateBn(dateStr) {
  if (!dateStr) return '';
  const parts = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  return bnNum(parts[2]) + ' ' + BN_MONTHS[parts[1] - 1] + ' ' + bnNum(parts[0]) +
    ', ' + BN_DAYS[dt.getUTCDay()];
}
function formatTimeBn(timeStr) {
  if (!timeStr) return '';
  const parts = timeStr.split(':').map(Number);
  const h = parts[0];
  const period = h < 12 ? 'সকাল' : (h < 17 ? 'দুপুর' : (h < 20 ? 'সন্ধ্যা' : 'রাত'));
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return period + ' ' + bnNum(h12) + ':' + bnNum(String(parts[1]).padStart(2, '0'));
}
/* Canonical/OG origin: never the Vercel deployment-preview host.
   SITE_URL env overrides; localhost stays for dev. */
function originOf(req) {
  const env = String(process.env.SITE_URL || '').trim().replace(/\/+$/, '');
  if (env) return /^https?:\/\//i.test(env) ? env : 'https://' + env;
  const host = String((req.headers['x-forwarded-host'] ||
    req.headers.host) || '').split(',')[0].trim().toLowerCase();
  if (/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) {
    const proto = String(req.headers['x-forwarded-proto'] || 'http')
      .split(',')[0].trim();
    return proto + '://' + host;
  }
  return 'https://acl-picnic.vercel.app';
}

function pageShell(headExtra, bodyHtml) {
  return '<!DOCTYPE html>\n<html lang="bn">\n<head>\n<meta charset="utf-8">\n' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
    headExtra +
    '<link rel="icon" type="image/png" href="/favicon.png">\n' +
    '<link rel="apple-touch-icon" href="/favicon.png">\n' +
    '<link rel="stylesheet" href="/styles.css">\n</head>\n<body>\n' +
    '<header class="topbar"><div class="wrap topbar-inner">' +
    '<a class="brand" href="/"><img class="brand-logo" src="/logo.png" ' +
    'alt="ACL Electrical logo"><span><h1>ACL Picnic</h1>' +
    '<p class="subtitle">বনভোজন ও মিলন মেলার তালিকা</p></span></a>' +
    '<div class="top-actions"><a class="btn" href="/">সব পিকনিক</a></div></div></header>\n' +
    '<main class="wrap">' + bodyHtml + '</main>\n' +
    '<footer class="wrap site-footer">' +
    '<img class="footer-logo" src="/logo.png" alt="ACL Electrical logo">' +
    '<div><a href="/login">Admin Login</a></div></footer>\n' +
    '</body>\n</html>';
}

function notFound(res) {
  res.statusCode = 404;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end(pageShell(
    '<title>পিকনিক পাওয়া যায়নি — ACL Picnic</title>\n' +
    '<meta name="robots" content="noindex">\n' +
    '<meta name="description" content="এই ঠিকানায় কোনো পিকনিক পাওয়া যায়নি।">\n',
    '<section class="detail-card"><h2>😕 এই পিকনিকটা পাওয়া যায়নি</h2>' +
    '<p class="hint">Link-টা ভুল হতে পারে, অথবা পিকনিকটার URL বদলে গেছে।</p>' +
    '<p><a class="btn btn-primary" href="/">← সব পিকনিকের তালিকায় ফিরুন</a></p></section>'));
}

module.exports = async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    let slug = url.searchParams.get('slug') || '';
    if (!slug) {
      const m = url.pathname.match(/^\/picnic\/([^/]+)\/?$/);
      if (m) slug = decodeURIComponent(m[1]);
    }
    slug = String(slug).trim().toLowerCase();
    if (!logic.isValidSlug(slug)) return notFound(res);

    const database = await db();
    const picnics = await database.collection('picnics')
      .find({}, { projection: { _id: 0 } }).toArray();
    // Backfill slugs for picnics saved before SEO URLs existed.
    const taken = new Set();
    const fixes = [];
    picnics.forEach((p) => {
      if (logic.isValidSlug(p.slug) && !taken.has(p.slug)) { taken.add(p.slug); return; }
      p.slug = logic.uniqueSlug(logic.autoSlugBase(p.code, p.date), taken);
      taken.add(p.slug);
      fixes.push(database.collection('picnics').updateOne(
        { code: p.code }, { $set: { slug: p.slug, updatedAt: new Date() } }));
    });
    if (fixes.length) await Promise.all(fixes);

    const p = picnics.find((x) => x.slug === slug);
    if (!p) return notFound(res);

    const employees = await database.collection('employees')
      .find({}, { projection: { _id: 0, telegramChatId: 0, telegramUsername: 0 } }).toArray();
    const byCode = {};
    employees.forEach((e) => { byCode[e.code] = e; });
    const attendees = (p.attendeeCodes || []).map((c) => byCode[c]).filter(Boolean);

    const title = [p.association, p.event].filter(Boolean).join(' — ') || 'ACL Picnic';
    const dateText = p.date ? formatDateBn(p.date) : 'তারিখ দেওয়া হয়নি';
    const descParts = [p.event, dateText, p.venue, p.address].filter(Boolean);
    const description = descParts.join(' · ') + ' — ACL Picnic';
    const canonical = originOf(req) + '/picnic/' + p.slug;
    const images = logic.getPosterLinks(p);
    const mainImage = images[0] || '';
    // No poster: fall back to the ACL Electrical logo for sharing.
    const shareImage = mainImage || (originOf(req) + '/logo.png');

    const head =
      '<title>' + esc(title) + ' — ACL Picnic</title>\n' +
      '<meta name="description" content="' + esc(description) + '">\n' +
      '<link rel="canonical" href="' + esc(canonical) + '">\n' +
      '<meta property="og:type" content="website">\n' +
      '<meta property="og:site_name" content="ACL Picnic">\n' +
      '<meta property="og:title" content="' + esc(title) + '">\n' +
      '<meta property="og:description" content="' + esc(description) + '">\n' +
      '<meta property="og:url" content="' + esc(canonical) + '">\n' +
      '<meta property="og:image" content="' + esc(shareImage) + '">\n' +
      '<meta name="twitter:card" content="' + (mainImage ? 'summary_large_image' : 'summary') + '">\n' +
      '<meta name="twitter:title" content="' + esc(title) + '">\n' +
      '<meta name="twitter:description" content="' + esc(description) + '">\n' +
      '<meta name="twitter:image" content="' + esc(shareImage) + '">\n' +
      '<script type="application/ld+json">' + JSON.stringify({
        '@context': 'https://schema.org',
        '@type': 'Event',
        name: title,
        description: description,
        url: canonical,
        image: images.length > 1 ? images : (mainImage || undefined),
        startDate: p.date ? (p.date + (p.time ? 'T' + p.time + ':00+06:00' : '')) : undefined,
        location: p.venue ? {
          '@type': 'Place', name: p.venue,
          address: p.address || undefined
        } : undefined,
        organizer: p.association ? { '@type': 'Organization', name: p.association } : undefined
      }).replace(/</g, '\\u003c') + '</script>\n';

    const attendeesHtml = attendees.length
      ? '<div class="attendees"><h4>কে কে যাবে (' + bnNum(attendees.length) + ' জন)</h4><ul>' +
        attendees.map((a) => '<li><b>' + esc(a.name) + '</b>' +
          (a.designation ? ' — ' + esc(a.designation) : '') +
          (a.mobile ? ' · <a href="tel:' + esc(a.mobile) + '">' + esc(bnNum(a.mobile)) + '</a>' : '') +
          '</li>').join('') + '</ul></div>'
      : '';

    const body =
      '<p class="detail-back"><a href="/">← সব পিকনিকের তালিকা</a></p>' +
      '<article class="detail-card">' +
      (images.length
        ? '<div class="gallery">' +
          '<button class="gallery-main" id="galleryMain" type="button" aria-label="ছবি বড় করে দেখুন">' +
          '<img class="detail-poster" id="galleryImg" src="' + esc(mainImage) + '" alt="' + esc(title) + ' ছবি"></button>' +
          (images.length > 1
            ? '<div class="gallery-count" id="galleryCount">🖼️ ' + bnNum(1) + ' / ' + bnNum(images.length) + '</div>' +
              '<div class="gallery-thumbs">' + images.map((src, i) =>
                '<button class="gallery-thumb' + (i === 0 ? ' active' : '') +
                '" type="button" data-gallery-index="' + i + '" aria-label="ছবি ' + bnNum(i + 1) + '">' +
                '<img src="' + esc(src) + '" alt="" loading="lazy"></button>').join('') + '</div>'
            : '') +
          '</div>' +
          '<div class="lightbox hidden" id="lightbox" role="dialog" aria-label="ছবি">' +
          '<button class="lightbox-close" id="lightboxClose" type="button" aria-label="বন্ধ করুন">✕</button>' +
          (images.length > 1 ? '<button class="lightbox-nav lightbox-prev" id="lightboxPrev" type="button" aria-label="আগের ছবি">‹</button>' : '') +
          '<img id="lightboxImg" src="' + esc(mainImage) + '" alt="' + esc(title) + ' ছবি">' +
          (images.length > 1 ? '<button class="lightbox-nav lightbox-next" id="lightboxNext" type="button" aria-label="পরের ছবি">›</button>' : '') +
          '<div class="lightbox-count" id="lightboxCount"></div></div>'
        : '') +
      '<div class="detail-body">' +
      '<div class="assoc">' + esc(p.association) + '</div>' +
      '<h2>' + esc(p.event || 'বনভোজন') + '</h2>' +
      '<div>' + (p.date
        ? '<span class="badge badge-date">📅 ' + esc(dateText) + '</span>'
        : '<span class="badge badge-nodate">তারিখ দেওয়া হয়নি</span>') +
      (p.time ? ' <span class="badge badge-date">🕗 ' + esc(formatTimeBn(p.time)) + '</span>' : '') +
      '</div>' +
      (p.venue ? '<div class="meta"><b>স্থান:</b> ' + esc(p.venue) +
        (p.address ? ', ' + esc(p.address) : '') + '</div>' : '') +
      (p.chiefGuest ? '<div class="meta"><b>প্রধান অতিথি:</b> ' + esc(p.chiefGuest) + '</div>' : '') +
      attendeesHtml +
      (p.note ? '<div class="note">' + esc(p.note) + '</div>' : '') +
      '<div class="detail-actions">' +
      '<button class="btn btn-primary" id="shareBtn" type="button">🔗 Link Share / Copy করুন</button>' +
      '<span class="hint" id="shareStatus"></span></div>' +
      '</div></article>' +
      '<script>(function(){var images=' + JSON.stringify(images).replace(/</g, '\\u003c') + ';' +
      'var idx=0;var bn=function(n){return String(n).replace(/[0-9]/g,function(d){return "০১২৩৪৫৬৭৮৯"[Number(d)];});};' +
      'var mainImg=document.getElementById("galleryImg");if(!mainImg)return;' +
      'var count=document.getElementById("galleryCount");' +
      'var lb=document.getElementById("lightbox");var lbImg=document.getElementById("lightboxImg");' +
      'var lbCount=document.getElementById("lightboxCount");' +
      'function show(i){idx=(i+images.length)%images.length;mainImg.src=images[idx];lbImg.src=images[idx];' +
      'if(count)count.textContent="🖼️ "+bn(idx+1)+" / "+bn(images.length);' +
      'lbCount.textContent=bn(idx+1)+" / "+bn(images.length);' +
      'document.querySelectorAll("[data-gallery-index]").forEach(function(t){' +
      't.classList.toggle("active",Number(t.getAttribute("data-gallery-index"))===idx);});}' +
      'document.querySelectorAll("[data-gallery-index]").forEach(function(t){' +
      't.addEventListener("click",function(){show(Number(t.getAttribute("data-gallery-index")));});});' +
      'document.getElementById("galleryMain").addEventListener("click",function(){' +
      'lb.classList.remove("hidden");show(idx);});' +
      'function close(){lb.classList.add("hidden");}' +
      'document.getElementById("lightboxClose").addEventListener("click",close);' +
      'lb.addEventListener("click",function(e){if(e.target===lb)close();});' +
      'var prev=document.getElementById("lightboxPrev");var next=document.getElementById("lightboxNext");' +
      'if(prev)prev.addEventListener("click",function(){show(idx-1);});' +
      'if(next)next.addEventListener("click",function(){show(idx+1);});' +
      'document.addEventListener("keydown",function(e){if(lb.classList.contains("hidden"))return;' +
      'if(e.key==="Escape")close();else if(e.key==="ArrowLeft")show(idx-1);' +
      'else if(e.key==="ArrowRight")show(idx+1);});' +
      'var startX=null;[mainImg,lbImg].forEach(function(el){' +
      'el.addEventListener("touchstart",function(e){startX=e.changedTouches[0].clientX;},{passive:true});' +
      'el.addEventListener("touchend",function(e){if(startX===null)return;' +
      'var dx=e.changedTouches[0].clientX-startX;startX=null;' +
      'if(Math.abs(dx)>40)show(idx+(dx<0?1:-1));},{passive:true});});' +
      'show(0);})();</script>' +
      '<script>(function(){var b=document.getElementById("shareBtn");' +
      'b.addEventListener("click",function(){var url=window.location.href;' +
      'var title=document.title;' +
      'if(navigator.share){navigator.share({title:title,url:url}).catch(function(){});return;}' +
      'function done(){document.getElementById("shareStatus").textContent="✅ Link copy হয়েছে।";}' +
      'if(navigator.clipboard&&navigator.clipboard.writeText){' +
      'navigator.clipboard.writeText(url).then(done).catch(function(){fallback();});' +
      '}else{fallback();}' +
      'function fallback(){var t=document.createElement("textarea");t.value=url;' +
      'document.body.appendChild(t);t.select();try{document.execCommand("copy");done();}' +
      'catch(e){document.getElementById("shareStatus").textContent=url;}' +
      'document.body.removeChild(t);}});})();</script>';

    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=60');
    res.end(pageShell(head, body));
  } catch (err) {
    res.statusCode = 500;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(pageShell(
      '<title>সমস্যা হয়েছে — ACL Picnic</title>\n<meta name="robots" content="noindex">\n',
      '<section class="detail-card"><h2>কিছু একটা সমস্যা হয়েছে</h2>' +
      '<p class="hint">একটু পরে আবার চেষ্টা করুন।</p>' +
      '<p><a class="btn btn-primary" href="/">← সব পিকনিকের তালিকা</a></p></section>'));
  }
};
