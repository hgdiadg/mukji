'use strict';
// ===== 기본 도구 =====
const $ = (s, el) => (el || document).querySelector(s);
const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const NATIVE = window.Mukji || null;
const KEY = 'mukji_v1';
const CATS = ['한식', '중식', '일식', '양식', '분식', '패스트푸드', '아시안', '카페', '디저트', '기타'];
const CAT_COLOR = {
  '한식': ['#F6E9DC', '#93471A'], '중식': ['#F9E3E1', '#A13631'], '일식': ['#E4EDF7', '#2D5B88'], '양식': ['#EEE8F6', '#5A3E8C'],
  '분식': ['#FCE7EC', '#AF3960'], '패스트푸드': ['#FFF1D9', '#8F5D00'], '아시안': ['#E4F3E9', '#2C7449'], '카페': ['#F1EAE3', '#6A4A2F'],
  '디저트': ['#FCE9F2', '#9E3F6C'], '기타': ['#ECEEF0', '#565C64']
};
const ic = window.ic;
$$('[data-ic]').forEach(el => { el.innerHTML = ic(el.dataset.ic); });

function loadStore() {
  let s = {};
  try { s = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (e) {}
  return Object.assign({
    favs: {}, wish: {}, visited: [], reviews: {}, memos: {}, lists: {}, places: {}, photos: {}, mphotos: {},
    taste: {}, hist: { search: [], random: [] }, savedRandom: [], kakaoKey: '', nick: '', avatar: ''
  }, s);
}
const S = loadStore();
S.photos = S.photos || {}; S.mphotos = S.mphotos || {};
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(S)); }
  catch (e) { toast('저장 공간이 꽉 찼어요. 리뷰 사진을 줄여 주세요'); }
}
let toastT;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 2300);
}
function openExt(url) { if (NATIVE && NATIVE.openUrl) NATIVE.openUrl(url); else window.open(url, '_blank'); }
function share(text) {
  if (NATIVE && NATIVE.share) return NATIVE.share(text);
  if (navigator.share) return navigator.share({ text }).catch(() => {});
  if (navigator.clipboard) navigator.clipboard.writeText(text).then(() => toast('복사했어요'));
}
document.addEventListener('click', e => { const u = e.target.closest('[data-u]'); if (u) { e.preventDefault(); openExt(u.dataset.u); } });

// ===== 네트워크 (앱에서는 안드로이드가 대신 요청) =====
const cbs = {}; let cbId = 0;
window.__mukjiCb = (id, status, body) => { const f = cbs[id]; delete cbs[id]; if (f) f(status, body); };
function http(url, headers) {
  headers = headers || {};
  if (NATIVE && NATIVE.httpGet) {
    return new Promise((res, rej) => {
      const id = ++cbId;
      const timer = setTimeout(() => { delete cbs[id]; rej(new Error('시간 초과')); }, 30000);
      cbs[id] = (status, body) => {
        clearTimeout(timer);
        if (status >= 200 && status < 300) { try { res(JSON.parse(body)); } catch (e) { rej(e); } }
        else rej(new Error('HTTP ' + status));
      };
      NATIVE.httpGet(String(id), url, JSON.stringify(headers));
    });
  }
  return fetch(url, { headers }).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
}
const KH = () => ({ Authorization: 'KakaoAK ' + S.kakaoKey });

// ===== 위치 =====
const DEFAULT = { lat: 37.5665, lon: 126.9780, label: '서울시청 주변' };
let center = null, me = null;
function getPos() {
  return new Promise(res => {
    if (!navigator.geolocation) return res(null);
    navigator.geolocation.getCurrentPosition(
      p => res({ lat: p.coords.latitude, lon: p.coords.longitude }),
      () => res(null), { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
  });
}
async function locate() {
  $('#areaName').textContent = '위치 확인 중';
  const p = await getPos();
  if (!p) { center = Object.assign({}, DEFAULT); me = null; toast('위치를 못 찾았어요. 위치 권한을 켜 주세요'); }
  else { me = p; center = { lat: p.lat, lon: p.lon, label: '내 주변' }; reverseLabel(); }
  setArea();
  if (lmap) { suppressMove = true; lmap.jumpTo({ center: [center.lon, center.lat], zoom: 15.5 }); }
  await doSearch();
}
function setArea() { $('#areaName').textContent = center.label; }
async function reverseLabel() {
  try {
    if (S.kakaoKey) {
      const j = await http(`https://dapi.kakao.com/v2/local/geo/coord2regioncode.json?x=${center.lon}&y=${center.lat}`, KH());
      const d = (j.documents || []).find(x => x.region_type === 'H') || (j.documents || [])[0];
      if (d) center.label = d.region_3depth_name || d.region_2depth_name;
    } else {
      const j = await http(`https://nominatim.openstreetmap.org/reverse?format=json&zoom=16&accept-language=ko&lat=${center.lat}&lon=${center.lon}`);
      const a = j.address || {};
      center.label = a.quarter || a.suburb || a.neighbourhood || a.borough || a.city_district || '내 주변';
    }
    setArea();
  } catch (e) {}
}
function dist(a, b, c, d) {
  const R = 6371000, r = Math.PI / 180;
  const x = Math.sin((c - a) * r / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin((d - b) * r / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
const fmtDist = m => m == null ? '' : m < 1000 ? Math.round(m / 10) * 10 + 'm' : (m / 1000).toFixed(1) + 'km';
const refPt = () => me || center;

// ===== 카테고리 판별 =====
function catFromName(n, amenity) {
  const t = n || '';
  const rules = [
    [/김밥|떡볶이|분식|순대|라볶이|쫄면/, '분식'], [/치킨|버거|맥도날드|롯데리아|KFC|맘스터치|서브웨이|핫도그|타코|피자헛|도미노|bhc|BBQ|교촌|굽네|네네|처갓집|푸라닭/i, '패스트푸드'],
    [/반점|중화|짜장|짬뽕|마라|양꼬치|훠궈|딤섬/, '중식'], [/스시|초밥|라멘|돈카츠|돈까스|우동|이자카야|소바|규동|오마카세/, '일식'],
    [/파스타|피자|스테이크|브런치|비스트로|트라토리아|아웃백|빕스/, '양식'], [/쌀국수|베트남|태국|인도|커리|팟타이|반미/, '아시안'],
    [/베이커리|제과|빵|도넛|케이크|디저트|빙수|마카롱|아이스크림|배스킨|베스킨|와플|파리바게뜨|뚜레쥬르|던킨/, '디저트'],
    [/커피|카페|cafe|coffee|스타벅스|이디야|메가|빽다방|투썸|컴포즈|공차|할리스|폴바셋|tea/i, '카페'],
    [/국밥|찌개|해장|갈비|삼겹|고기|한우|곱창|족발|보쌈|냉면|칼국수|백반|식당|한식|닭갈비|감자탕|순대국|설렁탕|삼계탕|쌈밥|불고기|국수|본죽|한솥/, '한식']
  ];
  for (const [re, c] of rules) if (re.test(t)) return c;
  if (amenity === 'cafe') return '카페';
  if (amenity === 'fast_food') return '패스트푸드';
  if (amenity === 'ice_cream' || amenity === 'bakery') return '디저트';
  return '기타';
}
function catFromCuisine(cu, amenity, name) {
  cu = (cu || '').toLowerCase();
  const m = [[/korean/, '한식'], [/chinese/, '중식'], [/japanese|sushi|ramen|udon/, '일식'], [/burger|chicken|fried/, '패스트푸드'],
    [/italian|pizza|french|steak|american|western|spanish|mexican|brunch/, '양식'], [/vietnamese|thai|indian|asian|indonesian/, '아시안'],
    [/coffee|tea/, '카페'], [/cake|dessert|ice_cream|donut|bakery|waffle/, '디저트']];
  for (const [re, c] of m) if (re.test(cu)) return c;
  return catFromName(name, amenity);
}
function catFromKakao(cn) {
  const p = (cn || '').split('>').map(s => s.trim());
  if (p[0] === '카페') return /디저트|아이스크림|제과|베이커리|도넛|떡|와플|빙수/.test(cn) ? '디저트' : '카페';
  const m = { '한식': '한식', '중식': '중식', '일식': '일식', '양식': '양식', '분식': '분식', '패스트푸드': '패스트푸드', '치킨': '패스트푸드', '아시아음식': '아시안', '간식': '디저트' };
  return m[p[1]] || catFromName(cn, '');
}

// ===== 프랜차이즈 로고 =====
const BRANDS = [
  [/bhc/i, 'bhc.co.kr'], [/BBQ|비비큐/i, 'bbq.co.kr'], [/교촌/, 'kyochon.com'], [/굽네/, 'goobne.co.kr'], [/네네치킨/, 'nenechicken.com'],
  [/처갓집/, 'cheogajip.co.kr'], [/푸라닭/, 'puradakchicken.com'], [/맘스터치/, 'momstouch.co.kr'], [/맥도날드|McDonald/i, 'mcdonalds.co.kr'],
  [/버거킹|Burger ?King/i, 'burgerking.co.kr'], [/롯데리아/, 'lotteeatz.com'], [/KFC/i, 'kfckorea.com'], [/서브웨이|subway/i, 'subway.co.kr'],
  [/쉐이크쉑|shake ?shack/i, 'shakeshack.kr'], [/프랭크버거/, 'frankburger.co.kr'], [/도미노/, 'dominos.co.kr'], [/피자헛/, 'pizzahut.co.kr'],
  [/파파존스/, 'pji.co.kr'], [/스타벅스|starbucks/i, 'starbucks.co.kr'], [/투썸/, 'twosome.co.kr'], [/이디야/, 'ediya.com'],
  [/메가(MGC)?커피|메가커피/, 'mega-mgccoffee.com'], [/빽다방/, 'paikdabang.com'], [/컴포즈/, 'composecoffee.com'], [/할리스/, 'hollys.co.kr'],
  [/폴바셋/, 'baristapaulbassett.co.kr'], [/파리바게뜨|파리바게트/, 'paris.co.kr'], [/뚜레쥬르/, 'tlj.co.kr'], [/배스킨|베스킨/, 'baskinrobbins.co.kr'],
  [/던킨/, 'dunkindonuts.co.kr'], [/공차/, 'gong-cha.co.kr'], [/본죽/, 'bonif.co.kr'], [/한솥/, 'hsd.co.kr'], [/아웃백/, 'outback.co.kr'],
  [/빕스/, 'ivips.co.kr'], [/엽기떡볶이|엽떡/, 'yupdduk.co.kr'], [/신전떡볶이/, 'sinjeon.co.kr'], [/새마을식당|홍콩반점|역전우동|빽다방/, 'theborn.co.kr']
];
function brandDomain(name) { for (const [re, d] of BRANDS) if (re.test(name || '')) return d; return null; }
const logoUrl = d => `https://www.google.com/s2/favicons?domain=${d}&sz=128`;
function initialOf(n) {
  const s = (n || '?').replace(/^[\s\(\[\{'"]+/, '');
  const ch = Array.from(s)[0] || '?';
  return /[a-z]/i.test(ch) ? ch.toUpperCase() : ch;
}
function thumbHTML(p, cls) {
  const c = CAT_COLOR[p.cat] || CAT_COLOR['기타'];
  return `<div class="th ${cls || ''}" style="--tb:${c[0]};--tf:${c[1]}" data-th="${esc(p.id)}">${esc(initialOf(p.name))}</div>`;
}
// 화면에 보이는 썸네일만 실제 로고·사진으로 바꾸기
const photoQueue = []; let photoBusy = 0;
const thObs = 'IntersectionObserver' in window ? new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { thObs.unobserve(e.target); enhance(e.target); } }), { rootMargin: '200px' }) : null;
function enhanceAll(root) { $$('.th[data-th]', root).forEach(el => { if (el.dataset.done) return; el.dataset.done = 1; if (thObs) thObs.observe(el); else enhance(el); }); }
function putImg(el, src, logo) {
  const img = new Image();
  img.onload = () => {
    if (logo && img.naturalWidth <= 16) return; // 기본 지구본 아이콘이면 포기
    el.classList.toggle('logo', !!logo); el.appendChild(img);
  };
  img.src = src;
}
function enhance(el) {
  const p = getPlace(el.dataset.th); if (!p) return;
  const cached = S.photos[p.id];
  if (cached) return putImg(el, cached, false);
  const d = brandDomain(p.name);
  if (d) return putImg(el, logoUrl(d), true);
  if (S.kakaoKey && cached !== '') { photoQueue.push([el, p]); pumpPhotos(); }
}
function pumpPhotos() {
  while (photoBusy < 2 && photoQueue.length) {
    const [el, p] = photoQueue.shift(); photoBusy++;
    placePhoto(p).then(u => { if (u) putImg(el, u, false); }).finally(() => { photoBusy--; pumpPhotos(); });
  }
}
async function placePhoto(p) {
  if (S.photos[p.id] !== undefined) return S.photos[p.id];
  if (!S.kakaoKey) return '';
  try {
    const region = (p.addr || '').split(' ').slice(0, 2).join(' ');
    const j = await http('https://dapi.kakao.com/v2/search/image?size=3&query=' + encodeURIComponent(p.name + ' ' + region), KH());
    const d = (j.documents || [])[0];
    S.photos[p.id] = d ? (d.thumbnail_url || '').replace(/^http:/, 'https:') : '';
    const ks = Object.keys(S.photos); if (ks.length > 400) ks.slice(0, 100).forEach(k => delete S.photos[k]);
    save();
    return S.photos[p.id];
  } catch (e) { return ''; }
}
async function menuPhoto(name) {
  const key = name.replace(/\(.*\)/, '').trim();
  if (S.mphotos[key]) return S.mphotos[key];
  let out = null;
  try {
    if (S.kakaoKey) {
      const j = await http('https://dapi.kakao.com/v2/search/image?size=6&query=' + encodeURIComponent(key + ' 음식'), KH());
      const docs = (j.documents || []).filter(d => d.width >= 500);
      const d = docs[0] || (j.documents || [])[0];
      if (d) out = { src: d.image_url.replace(/^http:/, 'https:'), alt: d.thumbnail_url, credit: d.display_sitename || '', thumbs: (j.documents || []).slice(1).map(x => x.thumbnail_url) };
    }
    if (!out) {
      const j = await http('https://ko.wikipedia.org/api/rest_v1/page/summary/' + encodeURIComponent(key));
      const im = j.originalimage || j.thumbnail;
      if (im) out = { src: (j.thumbnail && j.thumbnail.source) || im.source, credit: '위키백과' };
    }
  } catch (e) {}
  if (out) { S.mphotos[key] = out; save(); }
  return out;
}

// ===== 영업시간 (오픈스트리트맵 형식) =====
const DAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'], DAYK = ['월', '화', '수', '목', '금', '토', '일'];
function parseHours(str) {
  if (!str) return null;
  str = str.trim();
  const tbl = [null, null, null, null, null, null, null];
  if (str === '24/7') return tbl.map(() => [[0, 1440]]);
  let any = false;
  for (let rule of str.split(';')) {
    rule = rule.trim(); if (!rule || /^(PH|SH)/.test(rule)) continue;
    let days = [0, 1, 2, 3, 4, 5, 6], rest = rule;
    const dm = rule.match(/^((?:Mo|Tu|We|Th|Fr|Sa|Su)(?:\s*[-,]\s*(?:Mo|Tu|We|Th|Fr|Sa|Su))*)\s*(.*)$/);
    if (dm) {
      days = [];
      for (const part of dm[1].replace(/\s/g, '').split(',')) {
        const [x, y] = part.split('-').map(d => DAYS.indexOf(d));
        if (y == null || y < 0) days.push(x); else for (let i = x; ; i = (i + 1) % 7) { days.push(i); if (i === y) break; }
      }
      rest = dm[2];
    }
    rest = rest.replace(/^,?\s*/, '');
    if (/^(off|closed)$/i.test(rest)) { days.forEach(d => { tbl[d] = []; }); any = true; continue; }
    const ranges = [];
    for (const tr of rest.split(',')) {
      const mm = tr.trim().match(/^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})\+?$/);
      if (!mm) continue;
      const s = +mm[1] * 60 + +mm[2]; let e = +mm[3] * 60 + +mm[4];
      if (e <= s) e += 1440;
      ranges.push([s, e]);
    }
    if (ranges.length) { days.forEach(d => { tbl[d] = ranges; }); any = true; }
  }
  return any ? tbl : null;
}
const fmtMin = x => { x %= 1440; return String(Math.floor(x / 60)).padStart(2, '0') + ':' + String(x % 60).padStart(2, '0'); };
function hoursStatus(tbl, now) {
  if (!tbl) return { k: 'unk', s: '영업시간 정보 없음', t: '' };
  now = now || new Date();
  const d = (now.getDay() + 6) % 7, m = now.getHours() * 60 + now.getMinutes();
  const today = tbl[d], yest = tbl[(d + 6) % 7];
  if (yest && yest.some(([s, e]) => e > 1440 && m + 1440 < e)) return { k: 'open', s: '영업 중', t: '' };
  if (today === null) return { k: 'unk', s: '오늘 정보 없음', t: '' };
  if (!today.length) return { k: 'closed', s: '오늘 휴무', t: '' };
  const cur = today.find(([s, e]) => m >= s && m < e);
  if (cur) return { k: 'open', s: '영업 중', t: fmtMin(cur[1]) + '에 영업 종료' };
  const sorted = today.slice().sort((a, b) => a[0] - b[0]);
  const nxt = sorted.find(([s]) => s > m);
  if (nxt && m > sorted[0][0]) return { k: 'break', s: '브레이크 타임', t: fmtMin(nxt[0]) + '에 영업 시작' };
  if (nxt) return { k: 'closed', s: '영업 전', t: fmtMin(nxt[0]) + '에 영업 시작' };
  return { k: 'closed', s: '영업 종료', t: '' };
}
function hoursText(tbl) {
  if (!tbl) return '';
  const key = r => r === null ? 'N' : JSON.stringify(r.slice().sort((a, b) => a[0] - b[0]));
  const groups = [];
  tbl.forEach((r, i) => { const k = key(r); const g = groups[groups.length - 1]; if (g && g.k === k) g.e = i; else groups.push({ k, s: i, e: i, r }); });
  const lines = [], off = [];
  groups.forEach(g => {
    const days = g.s === g.e ? DAYK[g.s] : DAYK[g.s] + '~' + DAYK[g.e];
    if (g.r === null) return;
    if (!g.r.length) { off.push(days); return; }
    const s = g.r.slice().sort((a, b) => a[0] - b[0]);
    let line = (groups.length === 1 ? '매일' : days) + ' ' + s.map(([a, b]) => fmtMin(a) + ' - ' + fmtMin(b)).join(', ');
    if (s.length > 1) line += '<br><small>브레이크 타임 ' + s.slice(1).map((x, j) => fmtMin(s[j][1]) + ' - ' + fmtMin(x[0])).join(', ') + '</small>';
    lines.push(line);
  });
  if (off.length) lines.push('<small>정기 휴무 ' + off.join(', ') + '</small>');
  return lines.join('<br>');
}

// ===== 식당 불러오기 =====
let nearbyCache = {}, places = [], srcLabel = '', loadedAt = null;
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'];
async function fetchOSM(lat, lon, r) {
  const q = `[out:json][timeout:25];(nwr["amenity"~"^(restaurant|fast_food|cafe|food_court|ice_cream)$"](around:${r},${lat},${lon});nwr["shop"~"^(bakery|pastry)$"](around:${r},${lat},${lon}););out center tags 400;`;
  let lastErr;
  for (const base of OVERPASS) {
    try {
      const j = await http(base + '?data=' + encodeURIComponent(q));
      return (j.elements || []).filter(e => e.tags && (e.tags.name || e.tags['name:ko'])).map(e => {
        const t = e.tags, name = t['name:ko'] || t.name, amen = t.amenity || (t.shop ? 'bakery' : '');
        return {
          id: 'o' + e.type[0] + e.id, src: 'osm', name, lat: e.lat || (e.center && e.center.lat), lon: e.lon || (e.center && e.center.lon),
          cat: catFromCuisine(t.cuisine, amen, name), sub: '',
          addr: [t['addr:city'], t['addr:district'], t['addr:street'], t['addr:housenumber']].filter(Boolean).join(' ') || t['addr:full'] || '',
          phone: t.phone || t['contact:phone'] || '', hours: t.opening_hours || '',
          parking: t.parking ? '있음' : '', takeaway: t.takeaway || '', delivery: t.delivery || '', reservation: t.reservation || '',
          url: t.website || t['contact:website'] || ''
        };
      });
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('불러오기 실패');
}
function kakaoMap(d) {
  return {
    id: 'k' + d.id, src: 'kakao', name: d.place_name, lat: +d.y, lon: +d.x, cat: catFromKakao(d.category_name),
    sub: (d.category_name || '').split('>').slice(-1)[0].trim(), addr: d.road_address_name || d.address_name,
    phone: d.phone, hours: '', url: d.place_url
  };
}
async function fetchKakao(lat, lon, r) {
  const out = [];
  for (const code of ['FD6', 'CE7']) {
    for (let page = 1; page <= (code === 'FD6' ? 3 : 2); page++) {
      const j = await http(`https://dapi.kakao.com/v2/local/search/category.json?category_group_code=${code}&x=${lon}&y=${lat}&radius=${Math.min(r, 20000)}&sort=distance&page=${page}&size=15`, KH());
      (j.documents || []).forEach(d => out.push(kakaoMap(d)));
      if (j.meta && j.meta.is_end) break;
    }
  }
  return out;
}
function prep(list) { const rp = refPt(); list.forEach(p => { p.d = dist(rp.lat, rp.lon, p.lat, p.lon); if (p.tbl === undefined) p.tbl = parseHours(p.hours); }); return list; }
async function loadNearby(r) {
  const key = center.lat.toFixed(4) + ',' + center.lon.toFixed(4) + ',' + r + ',' + (S.kakaoKey ? 'k' : 'o');
  if (nearbyCache[key]) return prep(nearbyCache[key]);
  let list = null;
  if (S.kakaoKey) {
    try { list = await fetchKakao(center.lat, center.lon, r); srcLabel = '카카오 로컬'; }
    catch (e) { toast('카카오 키 오류 — 기본 데이터로 보여 드려요'); }
  }
  if (!list) { list = await fetchOSM(center.lat, center.lon, r); srcLabel = '오픈스트리트맵'; }
  loadedAt = new Date();
  nearbyCache[key] = list;
  return prep(list);
}
async function geocode(q) {
  if (S.kakaoKey) {
    const j = await http('https://dapi.kakao.com/v2/local/search/keyword.json?size=1&query=' + encodeURIComponent(q), KH());
    const d = (j.documents || [])[0]; if (d) return { lat: +d.y, lon: +d.x, label: d.place_name };
  }
  const j = await http('https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=kr&accept-language=ko&q=' + encodeURIComponent(q));
  if (j[0]) return { lat: +j[0].lat, lon: +j[0].lon, label: q };
  return null;
}

// ===== 내 기록 =====
const myReviews = id => S.reviews[id] || [];
function myRating(id) { const r = myReviews(id); return r.length ? r.reduce((a, b) => a + b.score, 0) / r.length : 0; }
const isVisited = id => S.visited.some(v => v.id === id);
function remember(p) { S.places[p.id] = { id: p.id, src: p.src, name: p.name, lat: p.lat, lon: p.lon, cat: p.cat, sub: p.sub, addr: p.addr, phone: p.phone, hours: p.hours, url: p.url }; }
function getPlace(id) {
  let p = places.find(x => x.id === id);
  if (!p) for (const L of Object.values(nearbyCache)) { p = L.find(x => x.id === id); if (p) break; }
  if (!p && S.places[id]) p = Object.assign({}, S.places[id]);
  if (p && p.tbl === undefined) p.tbl = parseHours(p.hours);
  if (p && p.d == null && (me || center)) { const rp = refPt(); p.d = dist(rp.lat, rp.lon, p.lat, p.lon); }
  return p;
}

// ===== 지도 (MapLibre + OpenFreeMap, 키 없이 무료) =====
const MAP_STYLE = 'https://tiles.openfreemap.org/styles/positron';
let lmap = null, pins = [], meMk = null, selId = null, suppressMove = false;
const pinSVG = (c) => `<svg width="30" height="38" viewBox="0 0 30 38"><path d="M15 37s12-12.2 12-22A12 12 0 0 0 3 15c0 9.8 12 22 12 22z" fill="${c}" stroke="#fff" stroke-width="2"/><circle cx="15" cy="15" r="4.5" fill="#fff"/></svg>`;
function koLabels(m) {
  const st = m.getStyle(); if (!st) return;
  st.layers.forEach(l => {
    if (l.type === 'symbol' && l.layout && l.layout['text-field']) {
      try { m.setLayoutProperty(l.id, 'text-field', ['coalesce', ['get', 'name:ko'], ['get', 'name']]); } catch (e) {}
    }
  });
}
function newMap(el, lat, lon, zoom, interactive) {
  if (!window.maplibregl) return null;
  try {
    const m = new maplibregl.Map({ container: el, style: MAP_STYLE, center: [lon, lat], zoom, interactive: interactive !== false, attributionControl: false, dragRotate: false, pitchWithRotate: false });
    if (m.touchZoomRotate) m.touchZoomRotate.disableRotation();
    m.on('style.load', () => koLabels(m));
    (typeof el === 'string' ? document.getElementById(el) : el).insertAdjacentHTML('beforeend', '<div class="attr">© OpenFreeMap © OpenStreetMap</div>');
    return m;
  } catch (e) { return null; }
}
function pinEl(color, sel) { const d = document.createElement('div'); d.className = 'pin' + (sel ? ' sel' : ''); d.innerHTML = `<div>${pinSVG(color)}</div>`; return d; }
function initMap() {
  if (lmap) return;
  lmap = newMap('map', center.lat, center.lon, 15.5, true);
  if (!lmap) { $('#map').innerHTML = '<div class="empty">지도를 표시할 수 없는 기기예요</div>'; return; }
  lmap.on('moveend', () => {
    if (suppressMove) { suppressMove = false; return; }
    const c = lmap.getCenter();
    $('#research').classList.toggle('hidden', dist(c.lat, c.lng, center.lat, center.lon) < 250);
  });
}
function drawMap(list, fit) {
  if (!lmap) return;
  pins.forEach(m => m.remove()); pins = [];
  if (meMk) { meMk.remove(); meMk = null; }
  if (me) { const d = document.createElement('div'); d.className = 'me-dot'; meMk = new maplibregl.Marker({ element: d }).setLngLat([me.lon, me.lat]).addTo(lmap); }
  const b = new maplibregl.LngLatBounds();
  b.extend([center.lon, center.lat]);
  list.slice(0, 150).forEach(p => {
    const sel = p.id === selId;
    const el = pinEl(sel ? '#16181D' : '#EE4B2B', sel);
    el.title = p.name;
    el.addEventListener('click', ev => { ev.stopPropagation(); selId = p.id; drawMap(filtered(places), false); openDetail(p.id); });
    const mk = new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat([p.lon, p.lat]).addTo(lmap);
    if (sel) el.style.zIndex = 5;
    pins.push(mk); b.extend([p.lon, p.lat]);
  });
  if (fit) {
    suppressMove = true;
    if (list.length) lmap.fitBounds(b, { padding: { top: 120, bottom: 50, left: 40, right: 40 }, maxZoom: 16.5, duration: 600 });
    else lmap.easeTo({ center: [center.lon, center.lat], zoom: 15.5, duration: 600 });
    $('#research').classList.add('hidden');
  }
}
$('#research').addEventListener('click', async () => {
  const c = lmap.getCenter();
  center = { lat: c.lat, lon: c.lng, label: '지도 중심' }; setArea(); reverseLabel();
  $('#q').value = ''; $('#research').classList.add('hidden');
  await doSearch(false, true);
});
$('#mapSize').addEventListener('click', () => {
  const big = $('#mapwrap').classList.toggle('big');
  $('#mapSize').innerHTML = ic(big ? 'minimize-2' : 'maximize-2');
  setTimeout(() => lmap && lmap.resize(), 280);
});

// ===== 찾기 화면 =====
const F = { cat: '', open: false, r4: false, fav: false, new: false };
function renderCatChips() {
  $('#catChips').innerHTML = `<button class="chip ${F.cat ? '' : 'on'}" data-c="">전체</button>` +
    CATS.map(c => `<button class="chip ${F.cat === c ? 'on' : ''}" data-c="${c}">${c}</button>`).join('');
}
$('#catChips').addEventListener('click', e => { const b = e.target.closest('.chip'); if (!b) return; F.cat = b.dataset.c; renderCatChips(); renderList(true); });
$$('.fbtn[data-f]').forEach(b => b.addEventListener('click', () => { F[b.dataset.f] = !F[b.dataset.f]; b.classList.toggle('on', F[b.dataset.f]); renderList(true); }));
$('#fSort').addEventListener('change', () => renderList(false));
$('#fRadius').addEventListener('change', () => doSearch());
$('#q').addEventListener('keydown', e => { if (e.key === 'Enter') { e.target.blur(); doSearch(true); } });
$('#q').addEventListener('search', () => { if (!$('#q').value) doSearch(); });
$('#locBtn').addEventListener('click', locate);

async function doSearch(fromUser, keepView) {
  if (!center) return;
  const q = $('#q').value.trim(), r = +$('#fRadius').value;
  $('#list').innerHTML = '<div class="skel"></div><div class="skel"></div><div class="skel"></div>';
  $('#count').textContent = '';
  try {
    if (q && fromUser) { S.hist.search.unshift({ q, t: Date.now() }); S.hist.search = S.hist.search.slice(0, 30); save(); }
    const moveTo = async () => {
      const g = await geocode(q);
      if (!g) return false;
      center = { lat: g.lat, lon: g.lon, label: g.label }; setArea(); $('#q').value = '';
      places = await loadNearby(r); toast(g.label + ' 주변 식당이에요'); return true;
    };
    if (!q) places = await loadNearby(r);
    else if (S.kakaoKey) {
      const rp = refPt();
      const j = await http(`https://dapi.kakao.com/v2/local/search/keyword.json?query=${encodeURIComponent(q)}&x=${rp.lon}&y=${rp.lat}&size=15`, KH());
      places = prep((j.documents || []).filter(d => /^(FD6|CE7)$/.test(d.category_group_code)).map(kakaoMap));
      srcLabel = '카카오 로컬'; loadedAt = new Date();
      if (!places.length) await moveTo();
    } else {
      const all = await loadNearby(Math.max(r, 3000));
      const menu = window.MENUS.find(m => m[0].includes(q) || q.includes(m[0]));
      places = all.filter(p => (p.name + ' ' + p.sub).includes(q) || (menu && p.cat === menu[1]));
      if (!places.length && !(await moveTo())) places = [];
    }
    renderList(!keepView);
  } catch (e) {
    $('#list').innerHTML = `<div class="empty">식당 정보를 불러오지 못했어요.<br>인터넷 연결을 확인해 주세요.<br><button class="btn" style="margin-top:12px" onclick="doSearch()">다시 시도</button></div>`;
  }
}
function filtered(list) {
  const L2 = list.filter(p => {
    if (F.cat && p.cat !== F.cat) return false;
    if (F.open && hoursStatus(p.tbl).k !== 'open') return false;
    if (F.r4 && myRating(p.id) < 4) return false;
    if (F.fav && !S.favs[p.id]) return false;
    if (F.new && isVisited(p.id)) return false;
    return true;
  });
  const s = $('#fSort').value;
  if (s === 'dist') L2.sort((a, b) => a.d - b.d);
  if (s === 'rating') L2.sort((a, b) => myRating(b.id) - myRating(a.id) || a.d - b.d);
  if (s === 'reviews') L2.sort((a, b) => myReviews(b.id).length - myReviews(a.id).length || a.d - b.d);
  if (s === 'name') L2.sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  return L2;
}
function itemHTML(p, extra) {
  const st = hoursStatus(p.tbl), rt = myRating(p.id);
  const parts = [];
  if (rt) parts.push(`<span class="rt">${ic('star', 13)}${rt.toFixed(1)}</span>`);
  parts.push(`<span>${esc(p.sub || p.cat)}</span>`);
  if (p.d != null) parts.push(`<span>${fmtDist(p.d)}</span>`);
  if (st.k !== 'unk') parts.push(`<span class="st-${st.k}">${st.s}</span>`);
  return `<div class="item" data-id="${esc(p.id)}">
    ${thumbHTML(p)}
    <div class="bd"><div class="nm">${esc(p.name)}${S.favs[p.id] ? `<span class="fv">${ic('heart', 14)}</span>` : ''}</div>
      <div class="mt">${parts.join('<span class="dot">·</span>')}${isVisited(p.id) ? ' <span class="mine">다녀옴</span>' : ''}${extra || ''}</div>
    </div></div>`;
}
function renderList(fit) {
  const L2 = filtered(places);
  $('#count').textContent = L2.length + '곳';
  $('#srcInfo').innerHTML = `정보 출처: ${srcLabel}${loadedAt ? ' · ' + loadedAt.toLocaleTimeString('ko', { hour: '2-digit', minute: '2-digit' }) + ' 기준' : ''}${srcLabel === '오픈스트리트맵' ? '<br>빠진 식당이 있을 수 있어요. 내 정보 → 카카오 키를 넣으면 더 정확해져요.' : ''}`;
  $('#list').innerHTML = L2.length ? L2.slice(0, 150).map(p => itemHTML(p)).join('') :
    `<div class="empty">조건에 맞는 식당이 없어요.<br>${F.open ? '‘영업 중’은 영업시간이 등록된 곳만 보여요.<br>' : ''}반경을 넓히거나 필터를 줄여 보세요.</div>`;
  enhanceAll($('#list'));
  drawMap(L2, fit);
}
$('#list').addEventListener('click', e => { const it = e.target.closest('.item'); if (it) { selId = it.dataset.id; openDetail(it.dataset.id); } });

// ===== 상세 =====
let miniMap = null, curId = null;
function openSheet(html) {
  if (miniMap) { miniMap.remove(); miniMap = null; }
  $('#sheetBody').innerHTML = html; $('#sheet').scrollTop = 0;
  $('#sheet').classList.add('on'); $('#sheetBg').classList.add('on');
}
function closeSheet() { $('#sheet').classList.remove('on'); $('#sheetBg').classList.remove('on'); if (selId) { selId = null; drawMap(filtered(places), false); } }
$('#sheetBg').addEventListener('click', closeSheet);
$('#sheetX').addEventListener('click', closeSheet);
function openDetail(id) {
  const p = getPlace(id); if (!p) return;
  curId = id; remember(p); save();
  const st = hoursStatus(p.tbl), revs = myReviews(id), rt = myRating(id);
  const inLists = Object.keys(S.lists).filter(n => S.lists[n].includes(id));
  const info = (icon, v) => v ? `<div class="info">${ic(icon, 18)}<div>${v}</div></div>` : '';
  const yn = v => v === 'yes' ? '가능' : v === 'no' ? '불가' : v === 'only' ? '포장만' : '';
  const extras = [['포장', yn(p.takeaway)], ['배달', yn(p.delivery)], ['예약', yn(p.reservation)], ['주차', p.parking]].filter(x => x[1]).map(x => x[0] + ' ' + x[1]).join(' · ');
  const mapUrl = `https://map.kakao.com/link/map/${encodeURIComponent(p.name)},${p.lat},${p.lon}`;
  const routeUrl = `https://map.kakao.com/link/to/${encodeURIComponent(p.name)},${p.lat},${p.lon}`;
  const fixUrl = p.src === 'kakao' ? p.url : `https://www.openstreetmap.org/note/new#map=19/${p.lat}/${p.lon}`;
  const tel = p.phone ? p.phone.replace(/[^\d+]/g, '') : '';
  openSheet(`
    <div class="hero hidden" id="dHero"></div>
    <div class="dtop">${thumbHTML(p, 'lg')}
      <div style="min-width:0"><div class="dname">${esc(p.name)}</div>
      <div class="dcat"><span>${esc(p.sub || p.cat)}</span>${p.d != null ? `<span class="dot">·</span><span>${fmtDist(p.d)}</span>` : ''}${rt ? `<span class="dot">·</span><span class="rt">${ic('star', 13)}${rt.toFixed(1)}</span>` : ''}</div></div></div>
    <div class="dstatus"><span class="st-${st.k}">${st.s}</span>${st.t ? ` <span style="color:var(--sub)">· ${st.t}</span>` : ''}</div>
    <div class="acts">
      <button class="act ${S.favs[id] ? 'on' : ''}" data-a="fav">${ic('heart')}즐겨찾기</button>
      <button class="act ${S.wish[id] ? 'on' : ''}" data-a="wish">${ic('bookmark')}가볼 곳</button>
      <button class="act ${isVisited(id) ? 'on' : ''}" data-a="visit">${ic('circle-check')}다녀옴</button>
      <button class="act" data-a="share">${ic('share-2')}공유</button>
      ${tel ? `<a class="act" href="tel:${esc(tel)}">${ic('phone')}전화</a>` : `<button class="act" disabled>${ic('phone')}번호 없음</button>`}
      <button class="act" data-u="${esc(routeUrl)}">${ic('navigation')}길찾기</button>
      <button class="act" data-u="${esc(mapUrl)}">${ic('external-link')}카카오맵</button>
      <button class="act" data-a="list">${ic('folder-plus')}목록에</button>
    </div>
    <div class="sec">
      <h3>정보</h3>
      ${info('map-pin', esc(p.addr) || '<small>주소 정보 없음</small>')}
      ${info('clock', hoursText(p.tbl) || (p.src === 'kakao' ? `<a href="#" data-u="${esc(p.url)}">카카오맵에서 영업시간·메뉴 보기</a>` : '<small>등록된 영업시간이 없어요</small>'))}
      ${info('phone', esc(p.phone))}
      ${info('utensils', esc(extras))}
      ${p.url && p.src !== 'kakao' ? info('external-link', `<a href="#" data-u="${esc(p.url)}">홈페이지</a>`) : ''}
      ${inLists.length ? info('folder-plus', esc(inLists.join(', '))) : ''}
      <div class="minimap" id="miniMap"></div>
      <div class="info" style="padding-top:10px"><small>정보 출처 ${p.src === 'kakao' ? '카카오 로컬' : '오픈스트리트맵'}${loadedAt ? ' · ' + loadedAt.toLocaleString('ko', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) + ' 기준' : ''} · <a href="#" data-u="${esc(fixUrl)}">정보 수정 제보</a></small></div>
    </div>
    <div class="sec"><h3>메모</h3><textarea id="memo" placeholder="나만 보는 메모 (예: 2층 창가 자리가 좋음)">${esc(S.memos[id] || '')}</textarea></div>
    <div class="sec" style="padding-bottom:40px">
      <h3>내 리뷰 ${revs.length ? `<span style="color:var(--faint);font-weight:500;font-size:14px;margin-left:4px;margin-right:auto">${revs.length}</span>` : '<span style="margin-right:auto"></span>'}
        ${revs.length > 1 ? `<span class="mini-seg" id="revSort"><button data-o="new" class="on">최신순</button><button data-o="score">평점순</button></span>` : ''}</h3>
      <div id="revList">${revsHTML(id, 'new')}</div>
      <button class="btn dark" data-a="review" style="width:100%;margin-top:14px;height:46px">${ic('pencil', 16)}리뷰 쓰기</button>
      <div class="hint" style="margin-top:12px">다른 사람 리뷰와 실시간 웨이팅은 서버·매장 연동이 필요해 아직 없어요.</div>
    </div>`);
  enhanceAll($('#sheetBody'));
  setTimeout(() => {
    if (curId !== id || !$('#miniMap')) return;
    miniMap = newMap('miniMap', p.lat, p.lon, 16.5, false);
    if (!miniMap) return;
    new maplibregl.Marker({ element: pinEl('#EE4B2B'), anchor: 'bottom' }).setLngLat([p.lon, p.lat]).addTo(miniMap);
    $('#miniMap').addEventListener('click', () => openExt(mapUrl));
  }, 320);
  if (S.kakaoKey && !brandDomain(p.name)) placePhoto(p).then(u => { if (u && curId === id && $('#dHero')) { $('#dHero').innerHTML = `<img src="${esc(u.replace('/R120x174', ''))}">`; $('#dHero').classList.remove('hidden'); } });
}
function revsHTML(id, order) {
  const r = myReviews(id).slice();
  if (order === 'score') r.sort((a, b) => b.score - a.score); else r.sort((a, b) => b.t - a.t);
  if (!r.length) return '<div class="hint">아직 남긴 리뷰가 없어요.</div>';
  const st = n => `<span class="stars" style="gap:1px">${[1, 2, 3, 4, 5].map(i => `<span class="${i <= n ? 'on' : ''}">${ic('star', 14)}</span>`).join('')}</span>`;
  return r.map(v => `<div class="rev"><div class="rh"><span class="rs">${st(v.score)}${v.visited ? '<span class="mine">방문 인증</span>' : ''}</span>
    <span>${new Date(v.t).toLocaleDateString('ko')} · <a href="#" data-del="${v.t}" style="color:var(--faint)">삭제</a></span></div>
    ${v.sub ? `<div class="sm">맛 ${v.sub.taste || '-'} · 가격 ${v.sub.price || '-'} · 서비스 ${v.sub.service || '-'} · 분위기 ${v.sub.mood || '-'}</div>` : ''}
    ${v.menu ? `<div class="sm">먹은 메뉴 ${esc(v.menu)}${v.menuScore ? ' (' + v.menuScore + '점)' : ''}</div>` : ''}
    ${v.text ? `<div style="margin-top:4px">${esc(v.text)}</div>` : ''}${(v.photos || []).map(s => `<img src="${s}">`).join('')}</div>`).join('');
}
$('#sheetBody').addEventListener('input', e => { if (e.target.id === 'memo') { if (e.target.value) S.memos[curId] = e.target.value; else delete S.memos[curId]; save(); } });
$('#sheetBody').addEventListener('click', e => {
  const del = e.target.closest('[data-del]');
  if (del) { e.preventDefault(); if (confirm('이 리뷰를 지울까요?')) { S.reviews[curId] = myReviews(curId).filter(v => String(v.t) !== del.dataset.del); if (!S.reviews[curId].length) delete S.reviews[curId]; save(); openDetail(curId); renderList(false); } return; }
  const so = e.target.closest('#revSort button');
  if (so) { $$('#revSort button').forEach(b => b.classList.toggle('on', b === so)); $('#revList').innerHTML = revsHTML(curId, so.dataset.o); return; }
  const a = e.target.closest('[data-a]'); if (!a) return;
  const p = getPlace(curId), id = curId;
  switch (a.dataset.a) {
    case 'fav': if (S.favs[id]) delete S.favs[id]; else S.favs[id] = Date.now(); save(); openDetail(id); renderList(false); toast(S.favs[id] ? '즐겨찾기에 추가했어요' : '즐겨찾기에서 뺐어요'); break;
    case 'wish': if (S.wish[id]) delete S.wish[id]; else S.wish[id] = Date.now(); save(); openDetail(id); toast(S.wish[id] ? '가볼 곳에 저장했어요' : '가볼 곳에서 뺐어요'); break;
    case 'visit':
      if (isVisited(id)) { if (!confirm('방문 기록을 지울까요?')) return; S.visited = S.visited.filter(v => v.id !== id); }
      else { S.visited.unshift({ id, t: Date.now() }); delete S.wish[id]; toast('다녀온 곳에 기록했어요'); }
      save(); openDetail(id); renderList(false); break;
    case 'share': share(`${p.name}\n${p.addr || ''}${p.phone ? '\n' + p.phone : ''}\nhttps://map.kakao.com/link/map/${encodeURIComponent(p.name)},${p.lat},${p.lon}`); break;
    case 'list': pickList(id); break;
    case 'review': reviewForm(id); break;
  }
});
function pickList(id) {
  const names = Object.keys(S.lists);
  const n = prompt('넣을 목록 이름' + (names.length ? '\n지금 있는 목록: ' + names.join(', ') : '\n예) 회식 장소, 데이트'));
  if (!n || !n.trim()) return;
  const k = n.trim(); S.lists[k] = S.lists[k] || [];
  if (S.lists[k].includes(id)) { S.lists[k] = S.lists[k].filter(x => x !== id); toast(k + '에서 뺐어요'); }
  else { S.lists[k].push(id); toast(k + '에 넣었어요'); }
  if (!S.lists[k].length) delete S.lists[k];
  save(); openDetail(id);
}

// ===== 리뷰 쓰기 =====
const starsHTML = (name, size) => `<div class="stars" data-n="${name}">${[1, 2, 3, 4, 5].map(i => `<span data-v="${i}">${ic('star', size || 30)}</span>`).join('')}</div>`;
let draft = null;
function reviewForm(id) {
  const p = getPlace(id);
  draft = { id, score: 0, sub: {}, photos: [], menuScore: 0 };
  openSheet(`<div class="sec" style="padding-top:22px">
    <div class="dname">${esc(p.name)}</div><div class="dcat">어떠셨어요?</div>
    <div style="margin-top:16px">${starsHTML('score', 36)}</div>
    <div class="subr"><span>맛</span>${starsHTML('taste', 20)}<span>가격</span>${starsHTML('price', 20)}<span>서비스</span>${starsHTML('service', 20)}<span>분위기</span>${starsHTML('mood', 20)}</div>
    <div class="fl">먹은 메뉴 (선택)</div>
    <div style="display:flex;gap:10px;align-items:center"><input class="inp" id="rvMenu" placeholder="예) 김치찌개" style="flex:1">${starsHTML('menuScore', 18)}</div>
    <div class="fl">후기</div>
    <textarea id="rvText" placeholder="맛, 양, 분위기 등 자유롭게 적어 주세요"></textarea>
    <div class="fl">사진 (최대 3장)</div>
    <div class="rphotos" id="rvThumbs"><label class="pickphoto">${ic('camera', 20)}추가<input type="file" id="rvPhoto" accept="image/*" multiple hidden></label></div>
    <div style="display:grid;grid-template-columns:1fr 2fr;gap:8px;margin:22px 0 40px"><button class="btn" id="rvCancel" style="height:48px">취소</button><button class="btn acc" id="rvSave" style="height:48px">등록</button></div>
  </div>`);
  $$('#sheetBody .stars').forEach(st => st.addEventListener('click', e => {
    const s = e.target.closest('[data-v]'); if (!s) return;
    const v = +s.dataset.v, n = st.dataset.n;
    $$('span', st).forEach(x => x.classList.toggle('on', +x.dataset.v <= v));
    if (n === 'score' || n === 'menuScore') draft[n] = v; else draft.sub[n] = v;
  }));
  const drawThumbs = () => {
    $$('#rvThumbs img').forEach(x => x.remove());
    draft.photos.forEach(s => $('#rvThumbs').insertAdjacentHTML('afterbegin', `<img src="${s}">`));
  };
  $('#rvPhoto').addEventListener('change', async e => {
    for (const f of Array.from(e.target.files).slice(0, 3 - draft.photos.length)) draft.photos.push(await shrink(f, 640));
    drawThumbs();
  });
  $('#rvCancel').onclick = () => openDetail(id);
  $('#rvSave').onclick = () => {
    if (!draft.score) return toast('맨 위 별점을 먼저 눌러 주세요');
    if (!isVisited(id)) S.visited.unshift({ id, t: Date.now() });
    S.reviews[id] = myReviews(id).concat([{ t: Date.now(), score: draft.score, sub: Object.keys(draft.sub).length ? draft.sub : null, menu: $('#rvMenu').value.trim(), menuScore: draft.menuScore || 0, text: $('#rvText').value.trim(), photos: draft.photos, visited: true }]);
    save(); toast('리뷰를 등록했어요'); openDetail(id); renderList(false);
  };
}
function shrink(file, max) {
  return new Promise(res => {
    const fr = new FileReader();
    fr.onload = () => {
      const img = new Image();
      img.onload = () => {
        const k = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        res(c.toDataURL('image/jpeg', 0.72));
      };
      img.src = fr.result;
    };
    fr.readAsDataURL(file);
  });
}

// ===== 랜덤 =====
let rMode = 'menu', lastPick = '';
$('#rMode').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; rMode = b.dataset.m; $$('#rMode button').forEach(x => x.classList.toggle('on', x === b)); $('#rResult').innerHTML = ''; $('#slotIn').textContent = '?'; $('#spinTxt').textContent = '돌리기'; });
function renderExclude() { $('#rExclude').innerHTML = CATS.filter(c => c !== '기타').map(c => `<button class="chip ${S.taste[c] === -1 ? 'ex' : ''}" data-c="${c}">${c}</button>`).join(''); }
$('#rExclude').addEventListener('click', e => { const b = e.target.closest('.chip'); if (!b) return; const c = b.dataset.c; if (S.taste[c] === -1) delete S.taste[c]; else S.taste[c] = -1; save(); renderExclude(); });
const excluded = c => S.taste[c] === -1;
function pickWeighted(arr, w) { const tot = arr.reduce((a, x) => a + w(x), 0); let r = Math.random() * tot; for (const x of arr) { r -= w(x); if (r <= 0) return x; } return arr[arr.length - 1]; }
function tasteCounts() {
  const c = {};
  S.visited.forEach(v => { const p = S.places[v.id]; if (p) c[p.cat] = (c[p.cat] || 0) + 1; });
  Object.keys(S.favs).forEach(id => { const p = S.places[id]; if (p) c[p.cat] = (c[p.cat] || 0) + 2; });
  return c;
}
const pickNot = (pool, f) => { let x; for (let i = 0; i < 6; i++) { x = f ? f() : pool[Math.floor(Math.random() * pool.length)]; if ((x.name || x[0] || x) !== lastPick) break; } return x; };
$('#spinBtn').addEventListener('click', spin);
async function spin() {
  const btn = $('#spinBtn'); if (btn.disabled) return;
  const price = +$('#rPrice').value;
  let pool, label, result;
  if (rMode === 'menu' || rMode === 'taste') {
    pool = window.MENUS.filter(m => !excluded(m[1]) && (!price || m[4] <= price));
    if (!pool.length) return toast('조건에 맞는 메뉴가 없어요. 빼둔 종류를 줄여 주세요');
    let f = null;
    if (rMode === 'taste') {
      const tc = tasteCounts(), tried = new Set(S.hist.random.map(h => h.name));
      const w = m => (S.taste[m[1]] === 1 ? 4 : 1) * (1 + (tc[m[1]] || 0) * 0.5) * (tried.has(m[0]) ? 1 : 1.5);
      f = () => pickWeighted(pool, w);
    }
    label = m => m[0]; result = { type: 'menu', m: pickNot(pool, f) };
  } else if (rMode === 'cat') {
    pool = CATS.filter(c => c !== '기타' && !excluded(c));
    if (!pool.length) return toast('모든 종류를 빼 두었어요');
    label = c => c; result = { type: 'cat', c: pickNot(pool) };
  } else {
    btn.disabled = true; $('#slotIn').textContent = '주변 식당 찾는 중';
    try {
      if (!center) await locate();
      const all = await loadNearby(+$('#rRadius').value);
      pool = all.filter(p => !excluded(p.cat) && (!$('#rOpen').checked || hoursStatus(p.tbl).k === 'open'));
    } catch (e) { pool = []; }
    btn.disabled = false;
    if (!pool.length) { $('#slotIn').textContent = '?'; return toast($('#rOpen').checked ? '지금 영업 중으로 확인되는 곳이 없어요' : '주변에서 식당을 찾지 못했어요'); }
    label = p => p.name; result = { type: 'place', p: pickNot(pool) };
  }
  btn.disabled = true; $('#rResult').innerHTML = '';
  const slot = $('#slot'); slot.classList.add('spin');
  for (let i = 0; i < 20; i++) {
    $('#slotIn').textContent = label(pool[Math.floor(Math.random() * pool.length)]);
    await new Promise(r => setTimeout(r, 45 + i * i * 0.8));
  }
  slot.classList.remove('spin');
  const fin = result.type === 'menu' ? result.m : result.type === 'cat' ? result.c : result.p;
  $('#slotIn').textContent = label(fin);
  if (navigator.vibrate) navigator.vibrate(30);
  btn.disabled = false; $('#spinTxt').textContent = '다시 돌리기';
  const name = label(fin); lastPick = name;
  S.hist.random.unshift({ name, type: result.type, t: Date.now() }); S.hist.random = S.hist.random.slice(0, 50); save();
  showResult(result);
}
const row = (attrs, icon, text, pri) => `<button class="rowbtn ${pri ? 'pri' : ''}" ${attrs}>${ic(icon)}<span>${text}</span>${ic('chevron-right', 18)}</button>`;
async function showResult(r) {
  const box = $('#rResult');
  if (r.type === 'menu') {
    const [name, cat, , desc, pr] = r.m, c = CAT_COLOR[cat];
    const tried = S.hist.random.filter(h => h.name === name).length > 1;
    box.innerHTML = `<div class="result">
      <div class="photo" id="rPhoto" style="--tb:${c[0]};--tf:${c[1]}"><div class="big">${esc(name)}</div></div>
      <div class="thumbs" id="rThumbs"></div>
      <div class="rbody"><div class="rname">${esc(name)}</div><p class="rdesc">${esc(desc)}</p>
      <div class="tags"><span class="tag">${cat}</span><span class="tag">${['', '가볍게 1만원 안쪽', '보통 1~2만원', '조금 비싼 편'][pr]}</span>${rMode === 'taste' ? `<span class="tag">${tried ? '자주 나온 메뉴' : '새로운 메뉴'}</span>` : ''}</div>
      <div class="rows">
        ${row(`data-go="${esc(name)}"`, 'map-pin', `근처에서 ${esc(name)} 파는 곳`, true)}
        ${row(`data-u="https://www.youtube.com/results?search_query=${encodeURIComponent(name + ' 먹방')}"`, 'play', '먹는 영상 보기')}
        ${row(`data-u="https://www.youtube.com/results?search_query=${encodeURIComponent(name + ' 만드는 법')}"`, 'chef-hat', '조리 영상 보기')}
        ${row(`data-u="https://www.google.com/search?tbm=isch&q=${encodeURIComponent(name)}"`, 'image', '사진 더 보기')}
        ${row('data-save="1"', 'bookmark', '추첨 기록에 저장')}
      </div></div></div>`;
    const ph = await menuPhoto(name);
    const el = $('#rPhoto');
    if (ph && el) {
      const img = new Image(); img.onload = () => { img.classList.add('ok'); el.classList.add('has'); };
      img.onerror = () => { if (ph.alt && img.src !== ph.alt) img.src = ph.alt; };
      img.src = ph.src; el.appendChild(img);
      if (ph.credit) el.insertAdjacentHTML('beforeend', `<span class="credit">${esc(ph.credit)}</span>`);
      if (ph.thumbs) $('#rThumbs').innerHTML = ph.thumbs.map(s => `<img src="${esc(s)}">`).join('');
    }
  } else if (r.type === 'cat') {
    const cat = r.c, c = CAT_COLOR[cat];
    const ex = window.MENUS.filter(m => m[1] === cat).sort(() => Math.random() - .5).slice(0, 4);
    box.innerHTML = `<div class="result"><div class="photo" style="--tb:${c[0]};--tf:${c[1]};height:150px"><div class="big">${cat}</div></div>
      <div class="rbody"><div class="rname">오늘은 ${cat}</div><p class="rdesc">이런 메뉴는 어때요?</p>
      <div class="tags">${ex.map(m => `<span class="tag">${m[0]}</span>`).join('')}</div>
      <div class="rows">${row(`data-cat="${cat}"`, 'map-pin', `근처 ${cat} 식당 보기`, true)}${row('data-save="1"', 'bookmark', '추첨 기록에 저장')}</div></div></div>`;
  } else {
    const p = r.p, st = hoursStatus(p.tbl);
    remember(p); save();
    box.innerHTML = `<div class="result"><div class="rbody" style="display:flex;gap:14px;align-items:center">${thumbHTML(p, 'lg')}
      <div><div class="rname">${esc(p.name)}</div><div class="dcat"><span>${esc(p.sub || p.cat)}</span><span class="dot">·</span><span>${fmtDist(p.d)}</span>${st.k !== 'unk' ? `<span class="dot">·</span><span class="st-${st.k}">${st.s}</span>` : ''}</div></div></div>
      <div class="rbody" style="padding-top:0"><div class="rows" style="margin-top:6px">
        ${row(`data-detail="${esc(p.id)}"`, 'store', '가게 정보 보기', true)}
        ${row(`data-u="https://map.kakao.com/link/to/${encodeURIComponent(p.name)},${p.lat},${p.lon}"`, 'navigation', '길찾기')}
        ${row('data-save="1"', 'bookmark', '추첨 기록에 저장')}</div></div></div>`;
    enhanceAll(box);
  }
  box.dataset.r = JSON.stringify(r.type === 'menu' ? { type: 'menu', name: r.m[0], cat: r.m[1] } : r.type === 'cat' ? { type: 'cat', name: r.c, cat: r.c } : { type: 'place', name: r.p.name, cat: r.p.cat, id: r.p.id });
  setTimeout(() => box.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
}
$('#rResult').addEventListener('click', e => {
  const t = e.target.closest('button'); if (!t || t.dataset.u) return;
  if (t.dataset.go) { $('#q').value = t.dataset.go; go('search'); doSearch(true); return; }
  if (t.dataset.cat) { F.cat = t.dataset.cat; $('#q').value = ''; renderCatChips(); go('search'); doSearch(); return; }
  if (t.dataset.detail) return openDetail(t.dataset.detail);
  if (t.dataset.save) {
    const r = JSON.parse($('#rResult').dataset.r);
    if (S.savedRandom.some(x => x.name === r.name)) return toast('이미 저장했어요');
    S.savedRandom.unshift(Object.assign(r, { t: Date.now() })); save(); toast('저장 → 추첨 기록에 넣었어요');
  }
});

// ===== 저장 화면 =====
let sMode = 'fav';
$('#sMode').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; sMode = b.dataset.s; $$('#sMode button').forEach(x => x.classList.toggle('on', x === b)); renderSaved(); });
$('#sQ').addEventListener('input', renderSaved);
function renderSaved() {
  const q = $('#sQ').value.trim(), el = $('#sList');
  const match = p => !q || (p.name + p.cat + (S.memos[p.id] || '')).includes(q);
  const pl = ids => ids.map(getPlace).filter(Boolean).filter(match);
  let html = '', empty = '아직 비어 있어요.';
  if (sMode === 'fav') { html = pl(Object.keys(S.favs).sort((a, b) => S.favs[b] - S.favs[a])).map(p => itemHTML(p)).join(''); empty = '가게 정보에서 즐겨찾기를 누르면 여기 모여요.'; }
  if (sMode === 'wish') { html = pl(Object.keys(S.wish).sort((a, b) => S.wish[b] - S.wish[a])).map(p => itemHTML(p)).join(''); empty = '가보고 싶은 곳을 저장해 두세요.'; }
  if (sMode === 'visited') {
    html = S.visited.map(v => ({ v, p: getPlace(v.id) })).filter(x => x.p && match(x.p))
      .map(x => itemHTML(x.p, `<span class="dot">·</span><span>${new Date(x.v.t).toLocaleDateString('ko', { month: 'long', day: 'numeric' })} 방문</span>`)).join('');
    empty = '다녀온 곳을 기록하면 여기 쌓여요.';
  }
  if (sMode === 'lists') {
    html = Object.keys(S.lists).map(n => { const L2 = pl(S.lists[n]); return `<div class="gt" style="margin-top:18px">${esc(n)} <span style="color:var(--faint);font-weight:500;font-size:13px">${L2.length}곳</span></div>` + L2.map(p => itemHTML(p)).join(''); }).join('');
    empty = '가게 정보에서 ‘목록에’를 눌러 나만의 목록을 만들어 보세요.';
  }
  if (sMode === 'rand') {
    html = S.savedRandom.filter(r => !q || r.name.includes(q)).map(r => `<div class="hi" data-rand="${esc(r.name)}"><span><b>${esc(r.name)}</b> <span style="color:var(--faint)">${{ menu: '메뉴', cat: '음식 종류', place: '식당' }[r.type]}</span></span>
      <span>${new Date(r.t).toLocaleDateString('ko')} <a href="#" data-rdel="${esc(r.name)}" style="color:var(--faint);margin-left:6px">삭제</a></span></div>`).join('');
    empty = '랜덤 결과에서 ‘저장’을 누르면 여기 남아요.';
  }
  el.innerHTML = html || `<div class="empty">${empty}</div>`;
  enhanceAll(el);
}
$('#sList').addEventListener('click', e => {
  const d = e.target.closest('[data-rdel]');
  if (d) { e.preventDefault(); e.stopPropagation(); S.savedRandom = S.savedRandom.filter(r => r.name !== d.dataset.rdel); save(); return renderSaved(); }
  const r = e.target.closest('[data-rand]');
  if (r) {
    const s = S.savedRandom.find(x => x.name === r.dataset.rand);
    if (s.type === 'place' && s.id) return openDetail(s.id);
    if (s.type === 'cat') { F.cat = s.cat; renderCatChips(); $('#q').value = ''; go('search'); return doSearch(); }
    $('#q').value = s.name; go('search'); return doSearch(true);
  }
  const it = e.target.closest('.item'); if (it) openDetail(it.dataset.id);
});

// ===== 내 정보 =====
function renderTaste() {
  $('#taste').innerHTML = CATS.filter(c => c !== '기타').map(c => `<button class="chip ${S.taste[c] === 1 ? 'like' : S.taste[c] === -1 ? 'ex' : ''}" data-c="${c}">${S.taste[c] === 1 ? ic('heart', 13) : ''}${c}</button>`).join('');
}
$('#taste').addEventListener('click', e => {
  const b = e.target.closest('.chip'); if (!b) return; const c = b.dataset.c;
  S.taste[c] = S.taste[c] === 1 ? -1 : S.taste[c] === -1 ? 0 : 1; if (!S.taste[c]) delete S.taste[c];
  save(); renderTaste(); renderExclude();
});
function renderMe() {
  $('#nick').value = S.nick || '';
  $('#avatarImg').innerHTML = S.avatar ? `<img src="${S.avatar}">` : ic('camera', 22);
  const nRev = Object.values(S.reviews).reduce((a, r) => a + r.length, 0);
  $('#stats').textContent = `리뷰 ${nRev} · 다녀온 곳 ${S.visited.length} · 즐겨찾기 ${Object.keys(S.favs).length}`;
  renderTaste();
  const revs = Object.entries(S.reviews).flatMap(([id, r]) => r.map(v => ({ id, v }))).sort((a, b) => b.v.t - a.v.t);
  $('#myReviews').innerHTML = revs.length ? revs.slice(0, 20).map(({ id, v }) => `<div class="hi" data-id="${esc(id)}"><span><b>${esc((S.places[id] || {}).name || '식당')}</b> <span style="color:#F5A623">★${v.score}</span> <span style="color:var(--sub)">${esc((v.text || '').slice(0, 20))}</span></span><span>${new Date(v.t).toLocaleDateString('ko')}</span></div>`).join('') : '<div class="hint">아직 없어요.</div>';
  const h = S.hist.search.slice(0, 6).map(x => `<div class="hi" data-hq="${esc(x.q)}"><span>${esc(x.q)} <span style="color:var(--faint)">검색</span></span><span>${new Date(x.t).toLocaleDateString('ko')}</span></div>`).join('') +
    S.hist.random.slice(0, 6).map(x => `<div class="hi"><span>${esc(x.name)} <span style="color:var(--faint)">추첨</span></span><span>${new Date(x.t).toLocaleDateString('ko')}</span></div>`).join('');
  $('#hist').innerHTML = h || '<div class="hint">아직 없어요.</div>';
  $('#kakaoKey').value = S.kakaoKey || '';
}
$('#myReviews').addEventListener('click', e => { const d = e.target.closest('[data-id]'); if (d) openDetail(d.dataset.id); });
$('#hist').addEventListener('click', e => { const d = e.target.closest('[data-hq]'); if (d) { $('#q').value = d.dataset.hq; go('search'); doSearch(true); } });
$('#nick').addEventListener('input', e => { S.nick = e.target.value; save(); });
$('#avatarIn').addEventListener('change', async e => { if (!e.target.files[0]) return; S.avatar = await shrink(e.target.files[0], 200); save(); renderMe(); });
$('#clearHist').addEventListener('click', () => { S.hist = { search: [], random: [] }; save(); renderMe(); toast('기록을 지웠어요'); });
$('#saveKey').addEventListener('click', async () => {
  const k = $('#kakaoKey').value.trim();
  if (k) {
    try { await http('https://dapi.kakao.com/v2/local/search/keyword.json?size=1&query=' + encodeURIComponent('김밥'), { Authorization: 'KakaoAK ' + k }); }
    catch (e) { return toast('키가 맞지 않아요 (' + e.message + ')'); }
  }
  S.kakaoKey = k; S.photos = {}; save(); nearbyCache = {};
  toast(k ? '카카오 연결 완료. 식당 목록을 새로 불러와요' : '키를 지웠어요'); go('search'); doSearch();
});
$('#resetAll').addEventListener('click', () => { if (confirm('리뷰·찜·메모·기록이 모두 지워져요. 계속할까요?')) { localStorage.removeItem(KEY); location.reload(); } });

// ===== 탭 이동 =====
function go(t) {
  $$('.tab').forEach(s => s.classList.toggle('active', s.id === 'tab-' + t));
  $$('.tabbar button').forEach(b => b.classList.toggle('on', b.dataset.t === t));
  window.scrollTo(0, 0);
  if (t === 'saved') renderSaved();
  if (t === 'me') renderMe();
  if (t === 'search' && lmap) setTimeout(() => lmap.resize(), 50);
}
$$('.tabbar button').forEach(b => b.addEventListener('click', () => go(b.dataset.t)));
window.onMukjiBack = () => {
  if ($('#sheet').classList.contains('on')) { closeSheet(); return true; }
  if ($('#mapwrap').classList.contains('big')) { $('#mapSize').click(); return true; }
  if (!$('#tab-search').classList.contains('active')) { go('search'); return true; }
  return false;
};

renderCatChips(); renderExclude();
center = Object.assign({}, DEFAULT);
initMap();
locate();
