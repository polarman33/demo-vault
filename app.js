'use strict';
/* Demo Vault \u2014 local demo-album player + notes.
   Everything is stored on this device (IndexedDB). Nothing is uploaded anywhere. */

/* ================= helpers ================= */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const dbToGain = db => Math.pow(10, (db || 0) / 20);
const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });

function fmtTime(s) {
  if (!isFinite(s) || s < 0) return '--:--';
  s = Math.floor(s);
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = s % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0');
}
function fmtBytes(b) {
  if (!b) return '0 MB';
  if (b < 1048576) return Math.max(1, Math.round(b / 1024)) + ' KB';
  if (b < 1073741824) return (b / 1048576).toFixed(1) + ' MB';
  return (b / 1073741824).toFixed(2) + ' GB';
}
const fmtDate = ts => new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
function fmtWhen(ts) {
  const d = new Date(ts), now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  if (d.getFullYear() === now.getFullYear()) return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return fmtDate(ts);
}
const isAudioFile = f => /\.(mp3|wav|wave)$/i.test(f.name) || /^audio\/(mpeg|mp3|wav|x-wav|wave|vnd\.wave)$/i.test(f.type);
const isImageFile = f => /^image\//.test(f.type) || /\.(png|jpe?g|webp|gif|heic|avif)$/i.test(f.name);
const isNoteFile = f => /\.(txt|text|md|html?|zip)$/i.test(f.name) || /^text\//.test(f.type) || /zip/.test(f.type);

let toastT = 0;
function toast(msg, ms = 2800) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastT);
  toastT = setTimeout(() => el.classList.remove('show'), ms);
}

function fill(range) {
  const min = +range.min || 0, max = +range.max || 1;
  const f = Math.min(1, Math.max(0, (+range.value - min) / (max - min) || 0));
  range.style.setProperty('--p', f * 100 + '%');
  if (range.parentElement && range.parentElement.classList.contains('rng')) range.parentElement.style.setProperty('--pf', f.toFixed(4));
}
/* Sliders are thorn vines: each range sits in a holder that draws the dim
   vine, the red vine up to the handle, and a drop that falls off the
   thorned-diamond handle (the song bar drips while music plays; the others
   drip once when you move them). */
function wrapRanges() {
  $$('input[type=range]').forEach(r => {
    if (r.parentElement.classList.contains('rng')) return;
    const w = document.createElement('span');
    w.className = 'rng' + (r.id === 'seek' ? ' rng-seek' : '');
    r.replaceWith(w);
    w.append(r);
    w.insertAdjacentHTML('afterbegin', '<i class="rng-fill" aria-hidden="true"></i><i class="rng-drip" aria-hidden="true"></i>');
    if (r.id !== 'seek') r.addEventListener('input', () => {
      w.classList.toggle('drip-once', false);
      void w.offsetWidth;
      w.classList.toggle('drip-once', true);
    });
    fill(r);
  });
}
function vineTile(color, seed) {
  const R = seeded(seed);
  let t = '';
  for (let x = 6; x < 86; x += 14 + R() * 8) {
    const up = R() < 0.5, k = 3 + R() * 3, lean = (R() - 0.3) * 2.5;
    t += `M${x.toFixed(1)},6Q${(x + 1.5).toFixed(1)},${up ? 4 : 8} ${(x + 3 + lean).toFixed(1)},${(up ? 6 - k : 6 + k).toFixed(1)}L${(x + 5).toFixed(1)},6Z`;
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="90" height="12"><path d="M0,6H90" stroke="${color}" stroke-width="1.6"/><path d="${t}" fill="${color}"/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

/* ================= icons ================= */
const sv = (d, extra = '') => `<svg viewBox="0 0 24 24" aria-hidden="true" ${extra}>${d}</svg>`;
const ST = 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';
const I = {
  play: sv('<path d="M7 4.5v15l13-7.5z" fill="currentColor"/>'),
  pause: sv('<path d="M6 4.5h4.2v15H6zM13.8 4.5H18v15h-4.2z" fill="currentColor"/>'),
  prev: sv('<path d="M5.5 5h2.2v14H5.5zM19.5 5v14L8.8 12z" fill="currentColor"/>'),
  next: sv('<path d="M16.3 5h2.2v14h-2.2zM4.5 5v14l10.7-7z" fill="currentColor"/>'),
  repeat: sv(`<path ${ST} d="M17 2.5l3 3-3 3M4 11v-1.5a4 4 0 0 1 4-4h12M7 21.5l-3-3 3-3M20 13v1.5a4 4 0 0 1-4 4H4"/>`),
  vol: sv(`<path d="M3.5 9h4l5-4v14l-5-4h-4z" fill="currentColor"/><path ${ST} d="M16 8.5a5 5 0 0 1 0 7M18.6 6a8.6 8.6 0 0 1 0 12"/>`),
  mute: sv(`<path d="M3.5 9h4l5-4v14l-5-4h-4z" fill="currentColor"/><path ${ST} d="M16 9.5l5 5M21 9.5l-5 5"/>`),
  plus: sv(`<path ${ST} stroke-width="2.4" d="M12 5v14M5 12h14"/>`),
  grip: sv(`<path ${ST} d="M5 8h14M5 12h14M5 16h14"/>`),
  more: sv('<circle cx="5" cy="12" r="1.9" fill="currentColor"/><circle cx="12" cy="12" r="1.9" fill="currentColor"/><circle cx="19" cy="12" r="1.9" fill="currentColor"/>'),
  back: sv(`<path ${ST} d="M15 5l-7 7 7 7"/>`),
  edit: sv(`<path ${ST} d="M4 20h4L19 9l-4-4L4 16z"/>`),
  paste: sv(`<path ${ST} d="M9 4H6.5a1 1 0 0 0-1 1v15a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1V5a1 1 0 0 0-1-1H15M9 3h6v3H9z"/>`),
  upload: sv(`<path ${ST} d="M12 16V4M7 9l5-5 5 5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>`),
  download: sv(`<path ${ST} d="M12 4v12M7 11l5 5 5-5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>`),
  search: sv(`<circle cx="11" cy="11" r="6.5" ${ST}/><path ${ST} d="M16 16l4.5 4.5"/>`),
  trash: sv(`<path ${ST} d="M4 7h16M9 7V4h6v3M6.5 7l1 13h9l1-13"/>`),
  pin: sv('<path d="M15 3l6 6-3 1-3.5 3.5L14 18l-2 2-4-4-4.5 4.5L3 20l4.5-4.5-4-4 2-2 4.5-.5L13.5 6z" fill="currentColor"/>'),
  pinOff: sv(`<path ${ST} d="M15 3l6 6-3 1-3.5 3.5L14 18l-2 2-4-4-4.5 4.5M3.5 11.5l2-2 4.5-.5L13.5 6z"/>`),
  sliders: sv(`<path ${ST} d="M4 7h9M17 7h3M4 17h3M11 17h9"/><path ${ST} d="M15 4.5v5M9 14.5v5"/>`),
  wave: sv(`<path ${ST} d="M3 12h2M7 8v8M11 4v16M15 7v10M19 10v4M21 12h0"/>`),
};

/* ================= settings ================= */
function lsGet(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch { return d; } }
function lsSet(k, v) { try { localStorage.setItem(k, v); } catch { /* ignore */ } }
const Settings = {
  vol: clamp(parseFloat(lsGet('dv.vol', '0.85')) || 0, 0, 1),
  xfade: clamp(parseFloat(lsGet('dv.xfade', '0')) || 0, 0, 12),
  repeat: lsGet('dv.repeat', '0') === '1',
  muted: lsGet('dv.muted', '0') === '1',
  gain() { return this.muted ? 0 : this.vol * this.vol; },
  save() {
    lsSet('dv.vol', this.vol); lsSet('dv.xfade', this.xfade);
    lsSet('dv.repeat', this.repeat ? '1' : '0'); lsSet('dv.muted', this.muted ? '1' : '0');
  },
};

/* ================= database ================= */
const reqP = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
const DB = {
  _p: null,
  open() {
    if (!this._p) this._p = new Promise((res, rej) => {
      const r = indexedDB.open('demo-vault', 1);
      r.onupgradeneeded = () => {
        const d = r.result;
        for (const s of ['albums', 'tracks', 'notes']) if (!d.objectStoreNames.contains(s)) d.createObjectStore(s, { keyPath: 'id' });
        if (!d.objectStoreNames.contains('blobs')) d.createObjectStore('blobs');
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
      r.onblocked = () => toast('Close other Demo Vault tabs, then reload');
    });
    return this._p;
  },
  async all(store) { const d = await this.open(); return reqP(d.transaction(store).objectStore(store).getAll()); },
  async get(store, key) { const d = await this.open(); return reqP(d.transaction(store).objectStore(store).get(key)); },
  async keys(store) { const d = await this.open(); return reqP(d.transaction(store).objectStore(store).getAllKeys()); },
  // Every normal save stamps albums, songs and notes with _m (last changed)
  // and tells Sync what changed; raw = true is Sync itself writing what came
  // from the other device, which must keep that device's stamps.
  async write(stores, fn, raw = false) {
    const d = await this.open();
    const t = d.transaction(stores, 'readwrite');
    const now = Date.now(), puts = new Map(), blobs = [], dels = [];
    fn(name => {
      const st = t.objectStore(name);
      if (raw) return st;
      return new Proxy(st, {
        get(o, p) {
          if (p === 'put') return (v, k) => {
            if (SYNCED.includes(name) && v && typeof v === 'object') { v._m = now; puts.set(name + ':' + v.id, v); }
            if (name === 'blobs') blobs.push(k);
            return o.put(v, k);
          };
          if (p === 'delete') return k => { dels.push([name, k]); return o.delete(k); };
          const x = o[p];
          return typeof x === 'function' ? x.bind(o) : x;
        },
      });
    });
    return new Promise((res, rej) => {
      t.oncomplete = () => { if (!raw) Sync.wrote(puts, blobs, dels); res(); };
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error || new Error('Save cancelled'));
    });
  },
};

/* ================= state ================= */
const S = { albums: new Map(), tracks: new Map(), notes: new Map(), covers: new Map() };
let view = { name: 'home', id: null };

function coverURL(a) {
  if (!a || !a.cover) return null;
  const c = S.covers.get(a.id);
  if (c && c.blob === a.cover) return c.url;
  if (c) URL.revokeObjectURL(c.url);
  const url = URL.createObjectURL(a.cover);
  S.covers.set(a.id, { blob: a.cover, url });
  return url;
}
function coverHTML(a, label, mini) {
  const u = coverURL(a);
  if (u) return `<img src="${u}" alt="">`;
  if (!a) return `<div class="nocover"><span>${esc(label ?? 'No cover')}</span></div>`;
  // no picture: the album name becomes the cover, sized so the longest word fits
  const name = albumTitle(a);
  if (mini) {
    const ini = name.split(/\s+/).filter(w => /\w/.test(w)).slice(0, 2).map(w => w.replace(/[^\p{L}\p{N}]/gu, '')[0] || '').join('');
    return `<div class="nocover name mini"><span>${esc(ini || '†')}</span></div>`;
  }
  const longest = Math.max(4, ...name.split(/\s+/).map(w => w.length));
  const fs = Math.min(22, 78 / (longest * 0.74)).toFixed(1);
  return `<div class="nocover name"><span style="--fs:${fs}">${esc(name)}</span></div>`;
}

/* small seeded random, so hand-drawn shapes look the same every load */
function seeded(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return () => {
    h = (h + 0x6D2B79F5) | 0;
    let t = Math.imul(h ^ (h >>> 15), h | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---------- thorn edge ----------
   One hand-drawn strip of hooked thorns (black, white outline, a few blood
   drips), made once and tiled along the header, the player and dividers.
   The strip is wide (1440px) so the repeat doesn't show. Along it, three slow
   random walks change how packed the thorns are (tight clusters, bare
   stretches), how big they run, and which way they lean. Thorns come as tiny
   nubs, ordinary ones, and big curled hooks that sometimes grow a side barb.
   A soft red glow sits behind the outline. glowOnly draws just that glow,
   for the header's slow breathing layer. */
function thornTile(up, seed = 'demo-vault', glowOnly = false) {
  const R = seeded(seed + ':v2'), W = thornTile.W, H = thornTile.H, base = 3, f = n => n.toFixed(1);
  let e = '', x = W - 8, dens = R(), leanBias = -0.25, size = 1;
  const drips = [], tips = [], barbs = [];
  e += `L${W},${base}L${f(x)},${base}`;
  while (x > 16) {
    dens = clamp(dens + (R() - 0.5) * 0.35, 0, 1);
    leanBias = clamp(leanBias + (R() - 0.5) * 0.12, -0.42, 0.02);
    size = clamp(size + (R() - 0.5) * 0.22, 0.75, 1.25);
    const r = R(), kind = r < 0.17 ? 2 : r < 0.35 ? 0 : 1; // 0 nub, 1 ordinary, 2 big hook
    const w = [2.6 + R() * 2.2, 4 + R() * 4, 6.5 + R() * 4][kind];
    const k = [1.6 + R() * 2.4, (4.5 + R() * 6.5) * size, Math.min(21, (12.5 + R() * 7.5) * size)][kind];
    const lean = (leanBias + (R() - 0.5) * 0.3) * w * 1.3;
    const curl = kind === 2 ? lean * (0.3 + R() * 0.35) : 0;
    const b1 = x, b2 = x - w, tip = x - w * 0.5 + lean + curl, ty = base + k;
    e += `L${f(b1)},${base}C${f(b1 - w * 0.05)},${f(base + k * 0.45)} ${f(tip - curl * 1.4 + w * 0.12)},${f(base + k * 0.86)} ${f(tip)},${f(ty)}`
       + `C${f(tip - curl * 0.9 - w * 0.08)},${f(base + k * 0.6)} ${f(b2 + w * 0.12)},${f(base + k * 0.18)} ${f(b2)},${base}`;
    if (kind === 2 && R() < 0.55) {
      // a small barb growing off the back of a big hook, drawn behind it
      const bx = b1 - w * 0.08 + lean * 0.25, by = base + k * (0.3 + R() * 0.2), bl = 2.5 + R() * 2.5;
      barbs.push(`M${f(bx - 1.6)},${f(by - 1.2)}L${f(bx + bl * 0.9)},${f(by + bl * 0.55)}L${f(bx + 0.4)},${f(by + 1.6)}Z`);
    }
    if (kind === 2 && drips.length < 4 && R() < 0.35) drips.push([tip, ty]);
    else if (k > 8) tips.push([tip, ty]);
    x = b2 - (dens < 0.3 ? 0.8 + R() * 2.5 : dens > 0.82 ? 8 + R() * 14 : 2 + R() * 6);
  }
  e += `L0,${base}`;
  const edge = e.slice(e.indexOf('L', 1));
  let g = `<g filter="url(#b)" opacity="${glowOnly ? 1 : 0.5}"><path fill="none" stroke="#ff2a36" stroke-width="2.6" d="M${W},${base}${edge}"/>${barbs.map(d => `<path d="${d}" fill="#ff2a36"/>`).join('')}</g>`;
  if (!glowOnly) {
    barbs.forEach(d => { g += `<path d="${d}" fill="#000" stroke="#f1e7e5" stroke-width="1.1"/>`; });
    g += `<path fill="#000" d="M0,0H${W}V${base}${edge}Z"/>`;
    g += `<path fill="none" stroke="#f1e7e5" stroke-width="1.3" stroke-linejoin="miter" d="M${W},${base}${edge}"/>`;
    drips.forEach(([dx, dy]) => {
      const h = 3 + R() * 3;
      g += `<path fill="#d0141e" d="M${f(dx - 0.9)},${f(dy - 1)}C${f(dx - 1)},${f(dy + h * 0.6)} ${f(dx - 1.6)},${f(dy + h)} ${f(dx)},${f(dy + h + 1.3)}C${f(dx + 1.6)},${f(dy + h)} ${f(dx + 1)},${f(dy + h * 0.6)} ${f(dx + 0.9)},${f(dy - 1)}Z"/>`;
    });
    thornTile.tips[seed + (up ? ':up' : '')] = tips;
  }
  if (up) g = `<g transform="translate(0,${H}) scale(1,-1)">${g}</g>`;
  const defs = `<defs><filter id="b" x="-2%" y="-60%" width="104%" height="220%"><feGaussianBlur stdDeviation="2.2"/></filter></defs>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${defs}${g}</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}
thornTile.tips = {};
thornTile.W = 1440;
thornTile.H = 26;

/* ---------- living blood ----------
   Drops slowly swell on the tips of the header thorns and fall, each on its
   own slow clock; a drop gathers under the play diamond while music plays;
   the player's thorn strip glows with the music. All transform/opacity only,
   so it costs next to nothing, and it all stops for "reduce motion". */
const Blood = {
  calm: matchMedia('(prefers-reduced-motion: reduce)'),
  init() {
    if (this.calm.matches) return;
    this.layer = document.createElement('div');
    this.layer.className = 'drips';
    this.layer.setAttribute('aria-hidden', 'true');
    $('.band-top .thorns').appendChild(this.layer);
    this.build();
    let t;
    addEventListener('resize', () => { clearTimeout(t); t = setTimeout(() => this.build(), 250); });
    // embers drift up off the player while music plays
    const em = document.createElement('div');
    em.className = 'embers';
    em.setAttribute('aria-hidden', 'true');
    let h = '';
    for (let i = 0; i < 14; i++) {
      const dur = 5 + Math.random() * 6;
      h += `<i style="left:${(3 + Math.random() * 94).toFixed(1)}%;--dur:${dur.toFixed(1)}s;--del:${(-Math.random() * dur).toFixed(1)}s;--x:${(Math.random() * 40 - 20).toFixed(0)}px;--h:${(50 + Math.random() * 90).toFixed(0)}px;--s:${(1.5 + Math.random() * 1.8).toFixed(1)}px"></i>`;
    }
    em.innerHTML = h;
    $('.band-bottom').appendChild(em);
    this.glow = document.createElement('div');
    this.glow.className = 'beat-glow';
    this.glow.setAttribute('aria-hidden', 'true');
    $('.band-bottom').prepend(this.glow);
  },
  build() {
    const tips = thornTile.tips['demo-vault'] || [];
    const W = this.layer.clientWidth || innerWidth;
    let html = '';
    for (let off = 0; off < W; off += thornTile.W) {
      for (const [x, y] of tips) {
        if (off + x > W - 4 || Math.random() > 0.42) continue;
        const dur = 11 + Math.random() * 14, size = 3.4 + Math.random() * 1.8;
        html += `<i class="drop" style="left:${(off + x).toFixed(1)}px;top:${(y - 1.2).toFixed(1)}px;--s:${size.toFixed(2)}px;--dur:${dur.toFixed(1)}s;--del:${(-Math.random() * dur).toFixed(1)}s"></i>`;
      }
    }
    this.layer.innerHTML = html;
  },
  lvl: 0, raf: 0, buf: null,
  // called by UI.sync: run the glow loop only while music plays
  sync() {
    if (!this.glow || this.raf || !Engine.playing || !Engine.analyser) return;
    const tick = () => {
      const an = Engine.analyser;
      if (!this.buf) this.buf = new Float32Array(an.fftSize);
      an.getFloatTimeDomainData(this.buf);
      let sum = 0;
      for (let i = 0; i < this.buf.length; i += 2) sum += this.buf[i] * this.buf[i];
      const rms = Math.sqrt(sum / (this.buf.length / 2));
      const target = Engine.playing ? Math.min(1, rms * 3.2) : 0;
      this.lvl += (target - this.lvl) * (target > this.lvl ? 0.45 : 0.08);
      this.glow.style.opacity = this.lvl.toFixed(3);
      if (Engine.playing || this.lvl > 0.01) this.raf = requestAnimationFrame(tick);
      else { this.raf = 0; this.glow.style.opacity = 0; }
    };
    this.raf = requestAnimationFrame(tick);
  },
};

/* ---------- notes at moments ---------- */
const Marks = {
  pending: null, lastKey: '',
  start() {
    const id = Engine.displayId(), t = id && S.tracks.get(id);
    if (!t) { toast('Play a song first, then tap + Note at the moment you want'); return; }
    if ($$('dialog').some(d => d.open)) return;
    this.pending = { id, at: Math.round(Engine.pos() * 10) / 10 };
    $('#markAt').textContent = fmtTime(this.pending.at);
    $('#markSong').textContent = t.name;
    $('#markText').value = '';
    $('#markDlg').showModal();
    $('#markText').focus();
  },
  async save() {
    const p = this.pending, t = p && S.tracks.get(p.id);
    $('#markDlg').close();
    this.pending = null;
    if (!t) return;
    t.marks = [...(t.marks || []), { id: uid(), at: p.at, text: $('#markText').value.trim(), created: Date.now() }].sort((a, b) => a.at - b.at);
    await saveTrack(t);
    toast(`Note saved at ${fmtTime(p.at)}`, 1600);
    if (view.name === 'album' && view.id === t.albumId) renderAlbum();
    this.draw();
  },
  // small diamonds on the song bar where this song has notes, plus the loop section
  draw() {
    const w = $('#seek') && $('#seek').parentElement;
    if (!w || !w.classList.contains('rng')) return;
    const id = Engine.displayId(), t = id && S.tracks.get(id), d = Engine.duration();
    const lp = Engine.loop && Engine.loop.id === id ? Engine.loop : null, la = Engine.loopA && Engine.loopA.id === id ? Engine.loopA : null;
    const key = [id, d && d.toFixed(1), t && t.marks ? t.marks.map(m => m.at + m.text).join('|') : '', lp ? lp.a + '-' + lp.b : '', la ? la.at : ''].join('/');
    if (key === this.lastKey) return;
    this.lastKey = key;
    let box = w.querySelector('.rng-marks');
    if (!box) { box = document.createElement('span'); box.className = 'rng-marks'; w.appendChild(box); }
    const x = s => `calc(9px + (100% - 18px) * ${clamp(s / (d || 1), 0, 1).toFixed(4)})`;
    let h = '';
    if (lp) h += `<i class="loop-band" style="left:${x(lp.a)};width:calc((100% - 18px) * ${((lp.b - lp.a) / (d || 1)).toFixed(4)})"></i>`;
    if (la) h += `<i class="loop-a" style="left:${x(la.at)}"></i>`;
    if (t && t.marks && d) h += t.marks.map(m => `<button class="mk" style="left:${x(m.at)}" data-act="seek-mark" data-at="${m.at}" title="${fmtTime(m.at)} ${esc(m.text || '')}" aria-label="Go to note at ${fmtTime(m.at)}"></button>`).join('');
    box.innerHTML = h;
  },
};

/* ---------- lyrics while playing ---------- */
const Lyrics = {
  open: false, lastKey: '',
  toggle(on) {
    this.open = on === undefined ? !this.open : on;
    $('#lyrics').hidden = !this.open;
    $('#btnLyrics').setAttribute('aria-pressed', String(this.open));
    this.render(true);
  },
  render(force) {
    if (!this.open) return;
    const id = Engine.displayId(), t = id && S.tracks.get(id), n = t && t.lyricsId && S.notes.get(t.lyricsId);
    const key = [id, n && n.id, n && n.updated].join('/');
    if (!force && key === this.lastKey) return;
    this.lastKey = key;
    const close = '<button class="lyr-x" data-act="lyrics-close" aria-label="Close lyrics">\u00d7</button>';
    if (!t) { $('#lyrics').innerHTML = `${close}<p class="hint">Play a song to see its lyrics here.</p>`; return; }
    if (!n) {
      const key = t.name.toLowerCase().replace(/^\s*\d+[\s._)-]*/, '').trim();
      const guess = key.length >= 3 && [...S.notes.values()].find(x => hasContent(x) && nTitle(x).toLowerCase().includes(key));
      $('#lyrics').innerHTML = `${close}<h3>${esc(t.name)}</h3><p class="hint">No lyrics linked to this song. Link a note from the song's \u22ef menu.</p>`
        + (guess ? `<button class="btn sm ghost" data-act="lyrics-link" data-id="${guess.id}">Link \u201c${esc(nTitle(guess))}\u201d</button>` : '');
      return;
    }
    $('#lyrics').innerHTML = `${close}<h3>${esc(nTitle(n))}</h3><div class="lyr-text">${esc(n.text || '')}</div><button class="btn sm ghost" data-act="lyrics-edit" data-id="${n.id}">Edit in Notes</button>`;
    $('#lyrics').scrollTop = 0;
  },
};

/* ---------- button shapes ----------
   Main buttons are tribal blades (pointed ends, hooked thorns) drawn as a
   9-slice border-image, so they stretch to any label. Small actions get a
   thin red thorn underline instead of a box. */
function bladeImg({ fill, stroke, seed, top = true, bottom = true }) {
  const R = seeded(seed), W = 100, H = 46, T = 11, B = 35, L = 24, Rr = 76, f = n => n.toFixed(1);
  let d = `M1.5,23Q11,${T + 1} ${L},${T}`;
  let x = L + 2;
  while (x < Rr - 8) {
    const w = 4 + R() * 3, k = 4 + R() * 6;
    if (top) d += `L${f(x)},${T}Q${f(x + w * 0.2)},${f(T - k * 0.6)} ${f(x + w * 0.85)},${f(T - k)}Q${f(x + w * 0.7)},${f(T - k * 0.25)} ${f(x + w)},${T}`;
    x += w + 2.5 + R() * 5;
  }
  d += `L${Rr},${T}Q89,${T + 1} 98.5,23Q89,${B - 1} ${Rr},${B}`;
  x = Rr - 2;
  while (x > L + 8) {
    const w = 4 + R() * 3, k = 3 + R() * 5;
    if (bottom) d += `L${f(x)},${B}Q${f(x - w * 0.2)},${f(B + k * 0.6)} ${f(x - w * 0.85)},${f(B + k)}Q${f(x - w * 0.7)},${f(B + k * 0.25)} ${f(x - w)},${B}`;
    x -= w + 2.5 + R() * 5;
  }
  d += `L${L},${B}Q11,${B - 1} 1.5,23Z`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><path d="${d}" fill="${fill}" stroke="${stroke}" stroke-width="1.4" stroke-linejoin="round"/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}
function thornLine(color, seed = 'line') {
  const R = seeded(seed), W = 180, f = n => n.toFixed(1);
  let d = 'M0,1.5H' + W, x = 6;
  while (x < W - 10) {
    const w = 3 + R() * 2.5, k = 2.5 + R() * 4;
    d += `M${f(x)},1.5Q${f(x + w * 0.3)},${f(1.5 + k * 0.7)} ${f(x + w)},${f(1.5 + k)}`;
    x += w + 6 + R() * 12;
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="9" viewBox="0 0 ${W} 9"><path d="${d}" fill="none" stroke="${color}" stroke-width="1.2" stroke-linecap="round"/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}
function starClip(points = 8, inner = 0.5) {
  const p = [];
  for (let i = 0; i < points * 2; i++) {
    const a = Math.PI * i / points - Math.PI / 2, r = i % 2 ? inner : 1;
    p.push(`${(50 + Math.cos(a) * r * 50).toFixed(1)}% ${(50 + Math.sin(a) * r * 50).toFixed(1)}%`);
  }
  return `polygon(${p.join(',')})`;
}
/* play button: thorned diamond, white outline */
function diamondImg(hi) {
  const a = hi ? '#ff6a71' : '#ff4b54', b = hi ? '#d0141e' : '#b30f19', c = hi ? '#7a0710' : '#5e050b';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset=".6" stop-color="${b}"/><stop offset="1" stop-color="${c}"/></linearGradient></defs><path d="M50,4L60,30L70,20L66,38L96,50L66,62L70,80L60,70L50,96L40,70L30,80L34,62L4,50L34,38L30,20L40,30Z" fill="url(#g)" stroke="#f1e7e5" stroke-width="2" stroke-linejoin="round"/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}
function setStrip(el, text, minLen = 2400) {
  if (!el) return;
  const unit = text.toUpperCase() + '  †  ';
  const half = unit.repeat(Math.max(2, Math.ceil(minLen / (unit.length * 7.5))));
  const html = `<span>${esc(half)}</span><span>${esc(half)}</span>`;
  if (el.dataset.t !== text) { el.innerHTML = html; el.dataset.t = text; }
}

const albumTitle = a => (a && a.title.trim()) || 'Untitled demo';
const trackPeople = t => {
  const a = t && S.albums.get(t.albumId);
  const order = a && a.people ? a.people : [];
  return (t && t.people ? [...t.people] : []).sort((x, y) => order.indexOf(x) - order.indexOf(y));
};
const addName = (list, name) => {
  name = String(name || '').replace(/\s+/g, ' ').trim();
  if (name && !list.some(p => p.toLowerCase() === name.toLowerCase())) list.push(name);
  return list;
};
const albumTotal = a => a.trackIds.reduce((s, id) => s + (S.tracks.get(id)?.duration || 0), 0);

async function saveAlbum(a) {
  const next = { ...a, updated: Date.now() };
  await DB.write(['albums'], o => o('albums').put(next));
  Object.assign(a, next);
  S.albums.set(a.id, a);
  Media.dirty = true;
}
async function createAlbum(fields = {}) {
  const now = Date.now();
  const a = { id: uid(), title: '', artist: '', genre: '', release: '', notes: '', cover: null, trackIds: [], created: now, updated: now, ...fields };
  await saveAlbum(a);
  return a;
}
async function deleteAlbum(id) {
  const a = S.albums.get(id);
  if (!a) return;
  if (Engine.albumId === id) { Engine.stop(); Engine.cueId = null; Engine.albumId = null; }
  await DB.write(['albums', 'tracks', 'blobs'], o => {
    o('albums').delete(id);
    for (const t of a.trackIds) { o('tracks').delete(t); o('blobs').delete(t); }
  });
  a.trackIds.forEach(t => S.tracks.delete(t));
  S.albums.delete(id);
  remember();
}
async function addTrack(a, t, blob) {
  const ids = [...a.trackIds, t.id];
  const na = { ...a, trackIds: ids, updated: Date.now() };
  await DB.write(['albums', 'tracks', 'blobs'], o => {
    o('tracks').put(t);
    o('blobs').put(blob, t.id);
    o('albums').put(na);
  });
  Object.assign(a, na);
  S.tracks.set(t.id, t);
}
async function saveTrack(t) { await DB.write(['tracks'], o => o('tracks').put(t)); }

/* ---------- release type: single, EP or album (older projects count as albums) ---------- */
const KINDS = [['single', 'Single'], ['ep', 'EP'], ['album', 'Album']];
const kindOf = a => (a && KINDS.some(k => k[0] === a.kind) ? a.kind : 'album');
const kindLabel = a => KINDS.find(k => k[0] === kindOf(a))[1];
const kindWord = a => (kindOf(a) === 'ep' ? 'EP' : kindLabel(a).toLowerCase());

/* ---------- song status ---------- */
const STATUSES = [['writing', 'Writing'], ['recorded', 'Recorded'], ['mixing', 'Mixing'], ['mastered', 'Mastered'], ['done', 'Done']];
const statusLabel = s => (STATUSES.find(x => x[0] === s) || [])[1] || '';

/* ---------- loudness (about LUFS, ITU-R BS.1770 gating) ----------
   Decodes one song at a time at 24 kHz (keeps phone memory low), runs the
   K-weighting filters in JS, and gates 400 ms blocks. Good to about a
   quarter dB: plenty to see which song sticks out. */
const Loud = {
  q: [], busy: false,
  key: t => `${t.size}:${t.file}`,
  need: t => t && t.lufsKey !== Loud.key(t),
  add(ids) { for (const id of ids) if (!this.q.includes(id) && this.need(S.tracks.get(id))) this.q.push(id); this.run(); },
  async run() {
    if (this.busy) return;
    this.busy = true;
    while (this.q.length) {
      const id = this.q.shift(), t = S.tracks.get(id);
      if (!this.need(t)) continue;
      try {
        const r = await this.measure(id);
        const now = S.tracks.get(id);
        if (now && r) {
          Object.assign(now, { lufs: r.lufs, peak: r.peak, lufsKey: this.key(now) });
          await saveTrack(now);
          if (view.name === 'album' && view.id === now.albumId) renderAlbum();
        }
      } catch (e) { console.warn('loudness', e); }
      await new Promise(r => setTimeout(r, 50));
    }
    this.busy = false;
  },
  async measure(id) {
    const blob = await DB.get('blobs', id);
    if (!blob) return null;
    const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (!OAC) return null;
    const sr = 24000;
    const buf = await decodeAudio(new OAC(2, sr, sr), await blob.arrayBuffer());
    const fs = buf.sampleRate, seg = Math.round(fs * 0.1), nseg = Math.floor(buf.length / seg);
    if (nseg < 4) return null;
    const bq = (b0, b1, b2, a0, a1, a2) => [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
    let w = 2 * Math.PI * 1681.974450955533 / fs, A = Math.pow(10, 3.999843853973347 / 40), al = Math.sin(w) / (2 * 0.7071752369554196), c = Math.cos(w), sA = 2 * Math.sqrt(A) * al;
    const shelf = bq(A * ((A + 1) + (A - 1) * c + sA), -2 * A * ((A - 1) + (A + 1) * c), A * ((A + 1) + (A - 1) * c - sA), (A + 1) - (A - 1) * c + sA, 2 * ((A - 1) - (A + 1) * c), (A + 1) - (A - 1) * c - sA);
    w = 2 * Math.PI * 38.13547087602444 / fs; al = Math.sin(w) / (2 * 0.5003270373238773); c = Math.cos(w);
    const hp = bq((1 + c) / 2, -(1 + c), (1 + c) / 2, 1 + al, -2 * c, 1 - al);
    // calibrate: the standard filters add +0.691 dB at 997 Hz; at 24 kHz ours differ a little
    const mag = (f, hz) => { const w0 = 2 * Math.PI * hz / fs, c1 = Math.cos(w0), s1 = Math.sin(w0), c2 = Math.cos(2 * w0), s2 = Math.sin(2 * w0);
      const nr = f[0] + f[1] * c1 + f[2] * c2, ni = -(f[1] * s1 + f[2] * s2), dr = 1 + f[3] * c1 + f[4] * c2, di = -(f[3] * s1 + f[4] * s2);
      return (nr * nr + ni * ni) / (dr * dr + di * di); };
    const cal = 0.691 - 10 * Math.log10(mag(shelf, 997) * mag(hp, 997));
    const energy = new Float64Array(nseg);
    let peak = 0;
    for (let ch = 0; ch < buf.numberOfChannels; ch++) {
      const d = buf.getChannelData(ch);
      let x1 = 0, x2 = 0, y1 = 0, y2 = 0, z1 = 0, z2 = 0, u1 = 0, u2 = 0;
      for (let s = 0; s < nseg; s++) {
        let sum = 0;
        const end = (s + 1) * seg;
        for (let i = s * seg; i < end; i++) {
          const x = d[i];
          const ax = x < 0 ? -x : x;
          if (ax > peak) peak = ax;
          const y = shelf[0] * x + shelf[1] * x1 + shelf[2] * x2 - shelf[3] * y1 - shelf[4] * y2;
          x2 = x1; x1 = x; y2 = y1; y1 = y;
          const z = hp[0] * y + hp[1] * z1 + hp[2] * z2 - hp[3] * u1 - hp[4] * u2;
          z2 = z1; z1 = y; u2 = u1; u1 = z;
          sum += z * z;
        }
        energy[s] += sum / seg;
        if (s % 600 === 599) await new Promise(r => setTimeout(r, 0));
      }
    }
    const blocks = [];
    for (let s = 0; s + 4 <= nseg; s++) blocks.push((energy[s] + energy[s + 1] + energy[s + 2] + energy[s + 3]) / 4);
    const L = e => -0.691 + 10 * Math.log10(e);
    const abs = blocks.filter(e => e > 0 && L(e) > -70);
    if (!abs.length) return { lufs: -70, peak: peak ? Math.round(20 * Math.log10(peak) * 10) / 10 : -99 };
    const rel = L(abs.reduce((a, b) => a + b, 0) / abs.length) - 10;
    const gated = abs.filter(e => L(e) > rel);
    const lufs = L(gated.reduce((a, b) => a + b, 0) / gated.length);
    return { lufs: Math.round((lufs + cal) * 10) / 10, peak: Math.round(20 * Math.log10(peak || 1e-9) * 10) / 10 };
  },
};
function albumLoud(a) {
  const v = a.trackIds.map(id => S.tracks.get(id)).filter(t => t && !Loud.need(t) && t.lufs > -70).map(t => t.lufs).sort((x, y) => x - y);
  if (!v.length) return null;
  const mid = v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2;
  return { median: mid, spread: v[v.length - 1] - v[0], n: v.length };
}
/* New version of a song: same track id (so its place in the album, name,
   people, level and notes stay), new audio. Writing the new file under the
   same key replaces the old one, so the old version is gone from the app. */
async function replaceTrackFile(id, f) {
  const t = S.tracks.get(id);
  if (!t) return false;
  if (!isAudioFile(f)) { toast('Only MP3 or WAV files can be used'); return false; }
  requestPersist();
  toast(`Saving ${f.name}\u2026`, 60000);
  const isWav = /\.wave?$/i.test(f.name) || /wav/i.test(f.type);
  const type = f.type || (isWav ? 'audio/wav' : 'audio/mpeg');
  let duration = null;
  try { duration = isWav ? await wavDuration(f) : null; } catch { /* ignore */ }
  if (!duration) duration = await probeDuration(f);
  const wasCur = Engine.displayId() === id, wasPlaying = wasCur && Engine.playing;
  const pos = wasCur && Engine.cur ? Engine.pos() : 0;
  const oldSize = t.size || 0;
  const next = { ...t, file: f.name, type, size: f.size, duration, replaced: Date.now(), versions: (t.versions || 1) + 1 };
  const write = blob => DB.write(['tracks', 'blobs'], o => { o('tracks').put(next); o('blobs').put(blob, id); });
  try {
    try { await write(f); } catch (e) {
      if (e && e.name === 'QuotaExceededError') throw e;
      await write(new Blob([await f.arrayBuffer()], { type })); // some phones won't store a picked File directly
    }
  } catch (e) {
    console.error(e);
    toast(e && e.name === 'QuotaExceededError' ? 'Not enough space on this device for the new version. The old one is still here.' : `Couldn't save ${f.name}. The old version is still here.`, 6000);
    return false;
  }
  Object.assign(t, next);
  Engine.onTrackRemoved(id); // drops the old audio from memory and stops it if it was playing
  if (wasPlaying) Engine.play(t.albumId, id, Math.min(pos, Math.max(0, (duration || 0) - 1)), true);
  else if (wasCur) { Engine.albumId = t.albumId; Engine.cueId = id; remember(); }
  if (!duration) Measure.add(id);
  Media.dirty = true;
  if (view.name === 'album') renderAlbum();
  UI.sync();
  refreshStorage();
  const diff = f.size - oldSize;
  toast(`Replaced with ${f.name}` + (diff ? ` \u00b7 ${diff < 0 ? fmtBytes(-diff) + ' smaller' : fmtBytes(diff) + ' bigger'}` : ''), 4000);
  return true;
}
async function deleteTrack(id) {
  const t = S.tracks.get(id);
  if (!t) return;
  const a = S.albums.get(t.albumId);
  const ids = a ? a.trackIds.filter(x => x !== id) : [];
  await DB.write(['albums', 'tracks', 'blobs'], o => {
    o('tracks').delete(id);
    o('blobs').delete(id);
    if (a) o('albums').put({ ...a, trackIds: ids });
  });
  if (a) a.trackIds = ids;
  S.tracks.delete(id);
  Engine.onTrackRemoved(id);
}
async function moveTrack(albumId, from, to) {
  const a = S.albums.get(albumId);
  if (!a || from === to) return;
  const ids = [...a.trackIds];
  const [x] = ids.splice(from, 1);
  ids.splice(to, 0, x);
  await DB.write(['albums'], o => o('albums').put({ ...a, trackIds: ids }));
  a.trackIds = ids;
  Engine.refreshNext();
}

function requestPersist() {
  try { navigator.storage && navigator.storage.persist && navigator.storage.persist(); } catch { /* ignore */ }
}

/* ================= audio file helpers ================= */
function decodeAudio(ctx, ab) {
  return new Promise((res, rej) => {
    const r = ctx.decodeAudioData(ab, res, rej);
    if (r && r.then) r.then(res, rej);
  });
}
async function wavDuration(blob) {
  const buf = await blob.slice(0, Math.min(blob.size, 1 << 17)).arrayBuffer();
  const v = new DataView(buf);
  if (v.byteLength < 12 || v.getUint32(0) !== 0x52494646 || v.getUint32(8) !== 0x57415645) return null;
  let p = 12, byteRate = 0;
  while (p + 8 <= v.byteLength) {
    const id = v.getUint32(p), sz = v.getUint32(p + 4, true);
    if (id === 0x666d7420 && p + 20 <= v.byteLength) byteRate = v.getUint32(p + 16, true);
    else if (id === 0x64617461) return byteRate ? Math.min(sz, blob.size - p - 8) / byteRate : null;
    p += 8 + sz + (sz & 1);
  }
  return null;
}
function probeDuration(blob) {
  return new Promise(res => {
    const a = new Audio();
    const url = URL.createObjectURL(blob);
    let done = false;
    const fin = v => {
      if (done) return;
      done = true;
      URL.revokeObjectURL(url);
      a.removeAttribute('src');
      res(v);
    };
    a.preload = 'metadata';
    a.onloadedmetadata = () => fin(isFinite(a.duration) && a.duration > 0 ? a.duration : null);
    a.onerror = () => fin(null);
    setTimeout(() => fin(null), 3000);
    a.src = url;
  });
}

/* Decode in the background to get exact lengths for tracks that are missing one. */
const Measure = {
  q: [], busy: false,
  add(id) { this.q.push(id); this.run(); },
  async run() {
    if (this.busy) return;
    this.busy = true;
    while (this.q.length) {
      const id = this.q.shift();
      const t = S.tracks.get(id);
      if (!t || t.duration) continue;
      try {
        Engine.ensureCtx();
        const blob = await DB.get('blobs', id);
        const buf = await decodeAudio(Engine.ctx, await blob.arrayBuffer());
        t.duration = buf.duration;
        await saveTrack(t);
        updateDurations();
      } catch { /* leave it unknown */ }
    }
    this.busy = false;
  },
};

/* ================= audio engine =================
   Web Audio: every track is decoded fully into memory before it plays, and the
   next track is decoded and scheduled on the audio clock while the current one
   plays. That gives sample-accurate gapless joins and smooth equal-power crossfades. */
const CURVE_N = 256;
const CURVE_IN = new Float32Array(CURVE_N), CURVE_OUT = new Float32Array(CURVE_N);
for (let i = 0; i < CURVE_N; i++) {
  const x = i / (CURVE_N - 1);
  CURVE_IN[i] = Math.sin(x * Math.PI / 2);
  CURVE_OUT[i] = Math.cos(x * Math.PI / 2);
}

function nextIdOf(albumId, id) {
  const a = S.albums.get(albumId);
  if (!a) return null;
  const ids = a.trackIds, i = ids.indexOf(id);
  if (i < 0) return null;
  if (i + 1 < ids.length) return ids[i + 1];
  return Settings.repeat && ids.length ? ids[0] : null;
}
function remember() { lsSet('dv.last', JSON.stringify({ albumId: Engine.albumId, id: Engine.cueId })); }

const Engine = {
  ctx: null, master: null, cache: new Map(),
  cur: null, nxt: null, tails: [],
  albumId: null, cueId: null, playing: false, loadingId: null,
  token: 0, sched: 0, nextPending: false, wantNext: null,
  loop: null, loopA: null, // loop: { id, a, b } plays a section over and over; loopA: start picked, waiting for the end

  ensureCtx() {
    if (this.ctx) return this.ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    try { this.ctx = new AC({ latencyHint: 'playback' }); } catch { this.ctx = new AC(); }
    this.master = this.ctx.createGain();
    this.master.gain.value = Settings.gain();
    this.master.connect(this.ctx.destination);
    try {
      // songs go through a bus before the volume, so the glow follows the
      // music itself, not how loud the volume knob is
      this.bus = this.ctx.createGain();
      this.bus.connect(this.master);
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 1024;
      this.bus.connect(this.analyser);
    } catch { this.bus = this.master; this.analyser = null; }
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* ignore */ }
    this.ctx.onstatechange = () => {
      if (this.ctx.state === 'interrupted' && this.playing) { this.playing = false; Silent.pause(); UI.sync(); }
    };
    return this.ctx;
  },

  load(id) {
    let p = this.cache.get(id);
    if (p) return p;
    p = (async () => {
      const blob = await DB.get('blobs', id);
      if (!blob) throw new Error('missing audio');
      const buf = await decodeAudio(this.ctx, await blob.arrayBuffer());
      const t = S.tracks.get(id);
      if (t && (!t.duration || Math.abs(t.duration - buf.duration) > 0.05)) {
        t.duration = buf.duration;
        saveTrack(t).catch(() => {});
        updateDurations();
      }
      return buf;
    })();
    this.cache.set(id, p);
    p.catch(() => this.cache.delete(id));
    return p;
  },

  voice(id, buf, when, offset) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const fade = ctx.createGain(), trim = ctx.createGain();
    trim.gain.value = dbToGain(S.tracks.get(id)?.trimDb);
    src.connect(fade); fade.connect(trim); trim.connect(this.bus || this.master);
    src.onended = () => { try { src.disconnect(); fade.disconnect(); trim.disconnect(); } catch { /* ignore */ } };
    const lp = this.loop && this.loop.id === id ? { a: this.loop.a, b: this.loop.b } : null;
    if (lp) { src.loop = true; src.loopStart = lp.a; src.loopEnd = lp.b; }
    src.start(when, offset);
    return { id, src, fade, trim, when, offset, dur: buf.duration, loop: lp, end: lp ? Infinity : when + buf.duration - offset };
  },

  kill(v, now) {
    if (!v) return;
    try {
      const g = v.fade.gain;
      g.cancelScheduledValues(now);
      g.setValueAtTime(g.value, now);
      g.linearRampToValueAtTime(0, now + 0.03);
      v.src.stop(now + 0.035);
    } catch { try { v.src.stop(); } catch { /* ignore */ } }
  },

  killAll() {
    this.sched++;
    this.nextPending = false;
    if (this.ctx) {
      const now = this.ctx.currentTime;
      [this.cur, this.nxt, ...this.tails].forEach(v => this.kill(v, now));
    }
    this.cur = this.nxt = null;
    this.tails = [];
  },

  play(albumId, id, offset = 0, autoplay = true) {
    this.ensureCtx();
    const tk = ++this.token;
    if (autoplay) { this.ctx.resume().catch(() => {}); Silent.play(); } // must run inside the tap/click
    this.killAll();
    if (this.loop && this.loop.id !== id) this.loop = null;
    if (this.loopA && this.loopA.id !== id) this.loopA = null;
    if (this.loop) offset = clamp(offset, this.loop.a, this.loop.b - 0.05);
    this.albumId = albumId;
    this.cueId = id;
    this.loadingId = id;
    this.playing = autoplay;
    remember();
    UI.sync();
    return this.load(id).then(buf => {
      if (tk !== this.token) return;
      this.loadingId = null;
      const now = this.ctx.currentTime;
      const off = clamp(offset, 0, Math.max(0, buf.duration - 0.05));
      const v = this.voice(id, buf, now + 0.03, off);
      if (off > 0) { v.fade.gain.setValueAtTime(0, now); v.fade.gain.linearRampToValueAtTime(1, now + 0.06); }
      this.cur = v;
      this.scheduleNext();
      this.evict();
      UI.sync();
    }, err => {
      if (tk !== this.token) return;
      console.error(err);
      this.loadingId = null;
      this.playing = false;
      this.ctx.suspend().catch(() => {});
      Silent.pause();
      toast(`Can't play "${S.tracks.get(id)?.name || 'that track'}". The file may be damaged.`);
      UI.sync();
    });
  },

  async scheduleNext() {
    const tk = ++this.sched;
    const cur = this.cur;
    if (!cur) return;
    if (cur.loop) { this.wantNext = null; this.nextPending = false; return; } // looping: no next song
    const nid = nextIdOf(this.albumId, cur.id);
    this.wantNext = nid;
    if (!nid) { this.nextPending = false; return; }
    this.nextPending = true;
    let buf;
    try { buf = await this.load(nid); } catch {
      if (tk === this.sched) { this.nextPending = false; toast(`Can't decode "${S.tracks.get(nid)?.name || 'next track'}"`); }
      return;
    }
    if (tk !== this.sched || this.cur !== cur) return;
    this.nextPending = false;
    const now = this.ctx.currentTime;
    const X = Math.max(0, Math.min(Settings.xfade, buf.duration / 2, cur.dur / 2));
    let when = cur.end - X;
    if (when < now + 0.05) when = now + 0.05;
    const v = this.voice(nid, buf, when, 0);
    const len = cur.end - when;
    if (X > 0 && len > 0.02) {
      try {
        v.fade.gain.setValueAtTime(0, now);
        v.fade.gain.setValueCurveAtTime(CURVE_IN, when, len);
        const g = cur.fade.gain;
        g.cancelScheduledValues(when);
        g.setValueCurveAtTime(CURVE_OUT, when, len);
      } catch (e) { console.warn('crossfade fallback', e); }
    }
    this.nxt = v;
  },

  tick() {
    if (!this.ctx || this.loadingId) return;
    const now = this.ctx.currentTime;
    if (this.nxt && now >= this.nxt.when) {
      if (this.cur) this.tails.push(this.cur);
      this.cur = this.nxt;
      this.nxt = null;
      this.cueId = this.cur.id;
      this.tails = this.tails.filter(t => t.end > now - 0.5);
      remember();
      this.scheduleNext();
      this.evict();
      UI.sync();
    } else if (this.cur && !this.nxt && !this.nextPending && now >= this.cur.end) {
      this.finish();
    }
  },

  finish() {
    const a = S.albums.get(this.albumId);
    this.killAll();
    this.playing = false;
    this.ctx.suspend().catch(() => {});
    Silent.pause();
    this.cueId = a && a.trackIds.length ? a.trackIds[0] : null;
    remember();
    UI.sync();
  },

  refreshNext(force) {
    if (!this.cur || !this.ctx) return;
    const now = this.ctx.currentTime;
    const want = nextIdOf(this.albumId, this.cur.id);
    if (this.nxt) {
      if (!force && this.nxt.id === want) return;
      if (this.nxt.when <= now + 0.15) return; // transition already under way
      this.kill(this.nxt, now);
      this.nxt = null;
      const g = this.cur.fade.gain;
      g.cancelScheduledValues(now);
      g.setValueAtTime(1, now);
    } else if (!force && !this.nextPending && want === this.wantNext) return;
    this.scheduleNext();
  },

  evict() {
    const keep = new Set([this.cur, this.nxt, ...this.tails].filter(Boolean).map(v => v.id));
    if (this.wantNext) keep.add(this.wantNext);
    if (this.loadingId) keep.add(this.loadingId);
    for (const k of [...this.cache.keys()]) if (!keep.has(k)) this.cache.delete(k);
  },

  displayId() {
    const id = this.cur?.id || this.loadingId || this.cueId;
    return id && S.tracks.has(id) ? id : null;
  },
  pos() {
    const v = this.cur;
    if (!v) return 0;
    let p = v.offset + (this.ctx.currentTime - v.when);
    if (v.loop && p >= v.loop.b) p = v.loop.a + ((p - v.loop.a) % (v.loop.b - v.loop.a));
    return clamp(p, 0, v.dur);
  },
  toggleLoop() {
    const id = this.displayId();
    if (!this.cur || !id) { toast('Play a song first, then tap Loop at the start of the part'); return; }
    if (this.loop) { this.clearLoop(); toast('Loop off', 1200); return; }
    const p = this.pos();
    if (!this.loopA || this.loopA.id !== id) {
      this.loopA = { id, at: p };
      toast(`Loop starts at ${fmtTime(p)}. Tap Loop again at the end of the part.`, 3500);
      UI.sync();
      return;
    }
    let a = this.loopA.at, b = p;
    if (b < a) [a, b] = [b, a];
    if (b - a < 0.5) { toast('Make the loop at least half a second long'); return; }
    this.loopA = null;
    this.loop = { id, a, b };
    toast(`Looping ${fmtTime(a)} to ${fmtTime(b)}`, 1800);
    this.play(this.albumId, id, a, this.playing);
  },
  clearLoop() {
    const had = this.loop, p = this.pos();
    this.loop = null;
    this.loopA = null;
    if (had && this.cur && this.cur.id === had.id) this.play(this.albumId, had.id, p, this.playing);
    else UI.sync();
  },
  duration() { return this.cur ? this.cur.dur : (S.tracks.get(this.displayId())?.duration || 0); },

  togglePlay() {
    if (this.loadingId) return;
    if (this.cur) { this.playing ? this.pause() : this.resume(); return; }
    let albumId = this.albumId, id = this.displayId();
    const viewAlbum = view.name === 'album' ? S.albums.get(view.id) : null;
    if (!id && viewAlbum && viewAlbum.trackIds.length) { albumId = viewAlbum.id; id = viewAlbum.trackIds[0]; }
    if (!id) {
      const a = [...S.albums.values()].find(x => x.trackIds.length);
      if (!a) { toast('Add some tracks to an album first'); return; }
      albumId = a.id; id = a.trackIds[0];
    }
    this.play(albumId, id, 0, true);
  },
  pause() {
    if (!this.playing) return;
    this.playing = false;
    if (this.ctx) this.ctx.suspend().catch(() => {});
    Silent.pause();
    UI.sync();
  },
  resume() {
    this.ensureCtx();
    this.playing = true;
    this.ctx.resume().catch(() => {});
    Silent.play();
    UI.sync();
  },
  seek(t) {
    const id = this.cur?.id || this.displayId();
    if (!id) return;
    if (this.loop && (t < this.loop.a || t >= this.loop.b)) { this.loop = null; toast('Loop off', 1200); }
    this.play(this.albumId, id, Math.max(0, t), this.playing);
  },
  next() {
    const id = this.displayId();
    if (!id) return;
    const n = nextIdOf(this.albumId, id);
    if (n) this.play(this.albumId, n, 0, this.playing);
    else if (this.cur) this.finish();
  },
  prev() {
    const id = this.displayId();
    if (!id) return;
    if (this.pos() > 3) { this.seek(0); return; }
    const a = S.albums.get(this.albumId);
    if (!a) return;
    const i = a.trackIds.indexOf(id);
    const p = i > 0 ? a.trackIds[i - 1] : (Settings.repeat ? a.trackIds[a.trackIds.length - 1] : id);
    this.play(this.albumId, p, 0, this.playing);
  },
  stop() {
    this.token++;
    this.killAll();
    this.loadingId = null;
    this.playing = false;
    if (this.ctx) this.ctx.suspend().catch(() => {});
    Silent.pause();
    UI.sync();
  },
  onTrackRemoved(id) {
    this.cache.delete(id);
    if (this.cur?.id === id || this.loadingId === id || this.nxt?.id === id && this.nxt.when <= (this.ctx?.currentTime || 0) + 0.15) {
      this.stop();
      this.cueId = null;
      remember();
    } else {
      if (this.cueId === id) { this.cueId = null; remember(); }
      this.refreshNext();
    }
    UI.sync();
  },
  setTrim(id, db) {
    if (!this.ctx) return;
    for (const v of [this.cur, this.nxt, ...this.tails]) {
      if (v && v.id === id) v.trim.gain.setTargetAtTime(dbToGain(db), this.ctx.currentTime, 0.02);
    }
  },
  applyVolume() {
    if (this.ctx) this.master.gain.setTargetAtTime(Settings.gain(), this.ctx.currentTime, 0.015);
  },
};

/* A silent looping <audio> keeps phones treating this as music playback
   (lock-screen controls, iPhone silent switch) while Web Audio makes the sound. */
const Silent = {
  el: null,
  make() {
    const sr = 8000, n = sr * 6;
    const b = new ArrayBuffer(44 + n), v = new DataView(b);
    const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); v.setUint32(4, 36 + n, true); w(8, 'WAVE'); w(12, 'fmt ');
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, sr, true); v.setUint32(28, sr, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true);
    w(36, 'data'); v.setUint32(40, n, true);
    new Uint8Array(b, 44).fill(128);
    const el = new Audio();
    el.src = URL.createObjectURL(new Blob([b], { type: 'audio/wav' }));
    el.loop = true;
    el.setAttribute('playsinline', '');
    return el;
  },
  play() {
    if (!this.el) this.el = this.make();
    const p = this.el.play();
    if (p && p.catch) p.catch(() => {});
  },
  pause() { if (this.el) this.el.pause(); },
};

const Media = {
  ok: 'mediaSession' in navigator, lastId: undefined, dirty: false,
  init() {
    if (!this.ok) return;
    const h = (a, f) => { try { navigator.mediaSession.setActionHandler(a, f); } catch { /* unsupported */ } };
    h('play', () => { if (!Engine.playing) Engine.togglePlay(); });
    h('pause', () => Engine.pause());
    h('previoustrack', () => Engine.prev());
    h('nexttrack', () => Engine.next());
    h('seekto', d => Engine.seek(d.seekTime));
    h('stop', () => Engine.pause());
    // no seekbackward / seekforward: on iPhone they replace the previous / next
    // song buttons on the lock screen with 10-second skips
  },
  update() {
    if (!this.ok) return;
    const id = Engine.displayId(), t = id && S.tracks.get(id), a = t && S.albums.get(t.albumId);
    if (id !== this.lastId || this.dirty) {
      this.lastId = id;
      this.dirty = false;
      try {
        const art = coverURL(a);
        navigator.mediaSession.metadata = t ? new MediaMetadata({
          title: t.name, artist: trackPeople(t).join(', ') || a?.artist || 'Demo', album: albumTitle(a),
          artwork: art ? [{ src: art, sizes: '1200x1200', type: a.cover.type || 'image/jpeg' }]
            : [{ src: new URL('icon-512.png', location.href).href, sizes: '512x512', type: 'image/png' }],
        }) : null;
      } catch { /* ignore */ }
    }
    navigator.mediaSession.playbackState = Engine.playing ? 'playing' : (t ? 'paused' : 'none');
    this.pos();
  },
  pos() {
    if (!this.ok || !navigator.mediaSession.setPositionState) return;
    const d = Engine.duration();
    if (!d) return;
    try { navigator.mediaSession.setPositionState({ duration: d, position: clamp(Engine.pos(), 0, d), playbackRate: 1 }); } catch { /* ignore */ }
  },
};

/* ================= player bar ================= */
const UI = {
  seeking: false, lastCur: '', lastDur: '', lastMediaPos: 0,
  init() {
    $('#btnPrev').innerHTML = I.prev;
    $('#btnNext').innerHTML = I.next;
    $('#btnRepeat').innerHTML = I.repeat;
    $('#btnPrev').onclick = () => Engine.prev();
    $('#btnNext').onclick = () => Engine.next();
    $('#btnPlay').onclick = () => Engine.togglePlay();
    $('#btnRepeat').onclick = () => {
      Settings.repeat = !Settings.repeat;
      Settings.save();
      this.syncKnobs();
      Engine.refreshNext();
      toast(Settings.repeat ? 'Repeat album on' : 'Repeat album off', 1400);
    };
    const seek = $('#seek');
    seek.addEventListener('input', () => { this.seeking = true; $('#tCur').textContent = fmtTime(+seek.value); fill(seek); });
    seek.addEventListener('change', () => { this.seeking = false; Engine.seek(+seek.value); });
    seek.addEventListener('pointerup', () => setTimeout(() => { this.seeking = false; }, 60));

    const xf = $('#xfade');
    xf.value = Settings.xfade;
    xf.addEventListener('input', () => { Settings.xfade = +xf.value; this.syncKnobs(); });
    xf.addEventListener('change', () => { Settings.save(); Engine.refreshNext(true); });

    const vol = $('#vol');
    vol.value = Math.round(Settings.vol * 100);
    vol.addEventListener('input', () => {
      Settings.vol = +vol.value / 100;
      Settings.muted = false;
      Engine.applyVolume();
      this.syncKnobs();
    });
    vol.addEventListener('change', () => Settings.save());
    $('#btnMute').onclick = () => {
      Settings.muted = !Settings.muted;
      Settings.save();
      Engine.applyVolume();
      this.syncKnobs();
    };
    this.syncKnobs();
    this.sync();
  },
  syncKnobs() {
    const xf = $('#xfade'), vol = $('#vol');
    $('#xfadeOut').textContent = Settings.xfade > 0 ? Settings.xfade.toFixed(1) + 's' : 'Gapless';
    fill(xf);
    $('#volOut').textContent = Settings.muted ? 'Mute' : Math.round(Settings.vol * 100);
    fill(vol);
    vol.style.opacity = Settings.muted ? .45 : 1;
    $('#btnMute').innerHTML = Settings.muted || Settings.vol === 0 ? I.mute : I.vol;
    $('#btnMute').setAttribute('aria-label', Settings.muted ? 'Unmute' : 'Mute');
    $('#btnRepeat').setAttribute('aria-pressed', String(Settings.repeat));
  },
  sync() {
    const id = Engine.displayId(), t = id && S.tracks.get(id), a = t && S.albums.get(t.albumId);
    $('#plTitle').textContent = t ? t.name : 'Nothing playing';
    const who = t ? trackPeople(t) : [];
    $('#plSub').textContent = a ? albumTitle(a) + (who.length ? ' \u00b7 ' + who.join(', ') : a.artist ? ' \u00b7 ' + a.artist : '') : 'Pick a demo';
    const thumb = a ? coverHTML(a, '', true) : '';
    if (this.lastThumb !== thumb) { $('#plThumb').innerHTML = thumb; $('#plThumb').classList.toggle('idle', !a); this.lastThumb = thumb; }
    const btn = $('#btnPlay');
    const st = Engine.playing ? 'pause' : 'play';
    if (btn.dataset.st !== st) { btn.innerHTML = I[st] + '<i class="pdrip" aria-hidden="true"></i>'; btn.dataset.st = st; }
    btn.setAttribute('aria-label', Engine.playing ? 'Pause' : 'Play');
    btn.classList.toggle('loading', !!Engine.loadingId);
    setStrip($('#plStrip'), t ? t.name + '  †  ' + albumTitle(a) : 'Nothing playing  †  Demo Vault');
    document.body.classList.toggle('is-playing', Engine.playing);
    Blood.sync();
    const lp = Engine.loop && Engine.loop.id === id, la = Engine.loopA && Engine.loopA.id === id;
    $('#btnLoop').textContent = lp ? 'Loop on' : la ? 'Set end' : 'Loop';
    $('#btnLoop').setAttribute('aria-pressed', String(!!(lp || la)));
    Marks.draw();
    Lyrics.render();
    $$('.trk').forEach(r => {
      r.classList.toggle('playing', r.dataset.id === id);
      r.classList.toggle('paused', !Engine.playing);
    });
    this.frame();
    Media.update();
  },
  frame() {
    const d = Engine.duration(), p = Engine.pos();
    const seek = $('#seek');
    if (!this.seeking) {
      const max = String(d || 1);
      if (seek.max !== max) seek.max = max;
      seek.value = p;
      fill(seek);
      const c = fmtTime(p);
      if (c !== this.lastCur) { $('#tCur').textContent = c; this.lastCur = c; }
    }
    const ds = d ? fmtTime(d) : '0:00';
    if (ds !== this.lastDur) { $('#tDur').textContent = ds; this.lastDur = ds; }
    const now = Date.now();
    if (Engine.playing && now - this.lastMediaPos > 5000) { this.lastMediaPos = now; Media.pos(); }
    Marks.draw();
  },
};

/* ================= images ================= */
function loadImg(blob) {
  return new Promise((res, rej) => {
    const u = URL.createObjectURL(blob);
    const im = new Image();
    im.onload = () => { res(im); URL.revokeObjectURL(u); };
    im.onerror = () => { URL.revokeObjectURL(u); rej(new Error('bad image')); };
    im.src = u;
  });
}
async function toCover(blob) {
  const im = await loadImg(blob);
  const s = Math.min(1, 1200 / Math.max(im.naturalWidth, im.naturalHeight));
  const w = Math.max(1, Math.round(im.naturalWidth * s)), h = Math.max(1, Math.round(im.naturalHeight * s));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.fillStyle = '#000';
  g.fillRect(0, 0, w, h);
  g.drawImage(im, 0, 0, w, h);
  return new Promise(r => c.toBlob(b => r(b || blob), 'image/jpeg', 0.9));
}
async function clipboardImage() {
  if (!navigator.clipboard || !navigator.clipboard.read) {
    toast('This browser blocks the paste button. Press Ctrl+V instead, or choose a file.');
    return null;
  }
  try {
    const items = await navigator.clipboard.read();
    for (const it of items) {
      const type = it.types.find(x => x.startsWith('image/'));
      if (type) return await it.getType(type);
    }
    toast('No picture on the clipboard. Copy one first.');
  } catch {
    toast('Paste was blocked. Press Ctrl+V instead, or choose a file.');
  }
  return null;
}
async function setAlbumCover(id, file) {
  const a = S.albums.get(id);
  if (!a) return;
  try {
    a.cover = await toCover(file);
    await saveAlbum(a);
    render();
    UI.sync();
    toast('Cover updated', 1600);
  } catch { toast("Couldn't read that picture"); }
}

/* ================= importing audio ================= */
async function importAudio(albumId, files) {
  const list = files.filter(isAudioFile).sort(byName);
  const skipped = files.length - list.length;
  if (!list.length) { toast('Only MP3 or WAV files can be added'); return; }
  requestPersist();
  let n = 0;
  for (const f of list) {
    const a = S.albums.get(albumId);
    if (!a) break;
    toast(`Saving ${n + 1} of ${list.length}: ${f.name}`, 60000);
    const isWav = /\.wave?$/i.test(f.name) || /wav/i.test(f.type);
    const type = f.type || (isWav ? 'audio/wav' : 'audio/mpeg');
    let duration = null;
    try { duration = isWav ? await wavDuration(f) : null; } catch { /* ignore */ }
    if (!duration) duration = await probeDuration(f);
    const t = {
      id: uid(), albumId, name: f.name.replace(/\.[^.]+$/, '').trim() || 'Untitled',
      file: f.name, type, size: f.size, duration, trimDb: 0, notes: '', added: Date.now(),
    };
    try {
      try { await addTrack(a, t, f); } catch (e) {
        if (e && e.name === 'QuotaExceededError') throw e;
        await addTrack(a, t, new Blob([await f.arrayBuffer()], { type })); // some phones won't store a picked File directly
      }
      n++;
    } catch (e) {
      console.error(e);
      toast(e && e.name === 'QuotaExceededError' ? 'This device is out of space for the app. Could not save more tracks.' : `Could not save ${f.name}`, 6000);
      break;
    }
    if (view.name === 'album' && view.id === albumId) renderAlbum();
    if (!duration) Measure.add(t.id);
  }
  if (n) toast(`${n} track${n === 1 ? '' : 's'} added` + (skipped ? ` \u00b7 ${skipped} skipped (not MP3/WAV)` : ''));
  Engine.refreshNext();
  refreshStorage();
  UI.sync();
}

/* ================= notes: parsing & import ================= */
const NOTE_SEP = /^[ \t]*=== ?NOTE ?===[ \t]*$/m;
const normKey = t => String(t || '').replace(/\s+/g, ' ').trim().toLowerCase();
const noteLines = t => String(t || '').split('\n').map(s => s.trim()).filter(Boolean);
const noteTitle = t => (noteLines(t)[0] || 'New note').slice(0, 90);
const noteSnippet = t => noteLines(t).slice(1, 3).join('  ').slice(0, 140);
// notes have their own name; older notes without one fall back to their first line
const hasContent = n => !!(String(n.title || '').trim() || String(n.text || '').trim());
const nTitle = n => String(n.title || '').trim().slice(0, 120) || noteTitle(n.text);
const nSnippet = n => String(n.title || '').trim() ? noteLines(n.text).slice(0, 2).join('  ').slice(0, 140) : noteSnippet(n.text);
const noteKey = n => normKey(String(n.title || '') + '\n' + String(n.text || ''));

function parseDate(s) {
  s = String(s || '').trim();
  if (!s) return null;
  const tries = [s, s.replace(/\s+at\s+/i, ' '), s.replace(/\s+at\s+/i, ' ').replace(/(\d)\s*([AP]M)/i, '$1 $2'), s.replace(/\u202f/g, ' ').replace(/\s+at\s+/i, ' ')];
  for (const x of tries) { const d = Date.parse(x); if (!isNaN(d)) return d; }
  return null;
}
/* keep the name separate; drop the body's first line when it just repeats the name (iPhone notes do) */
function splitTitle(title, body) {
  title = String(title || '').trim();
  body = String(body || '');
  if (!title) return { title: '', text: body.trim() };
  const lines = body.split('\n');
  const i = lines.findIndex(l => l.trim());
  const n = x => x.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  if (i >= 0 && n(lines[i]) === n(title)) lines.splice(i, 1);
  return { title, text: lines.join('\n').replace(/^\s*\n/, '').trim() };
}
function parseChunk(c) {
  c = c.replace(/^\n+/, '');
  if (!c.trim()) return null;
  const lines = c.split('\n');
  let title = '', created = null, modified = null, body = c;
  const di = lines.findIndex(l => l.trim() === '---');
  if (di >= 0 && di <= 8 && lines.slice(0, di).every(l => !l.trim() || /^(title|name|created|modified|folder|date)\s*:/i.test(l.trim()))) {
    for (const l of lines.slice(0, di)) {
      const m = l.trim().match(/^(\w+)\s*:\s*(.*)$/);
      if (!m) continue;
      const k = m[1].toLowerCase();
      if (k === 'title' || k === 'name') title = m[2];
      else if (k === 'created' || k === 'date') created = parseDate(m[2]);
      else if (k === 'modified') modified = parseDate(m[2]);
    }
    body = lines.slice(di + 1).join('\n');
  }
  body = body.replace(/^\s*\n/, '').replace(/\s+$/, '');
  const t = splitTitle(title, body);
  if (!t.title && !t.text) return null;
  return { title: t.title, text: t.text, created, updated: modified || created };
}
function parseBundle(raw) {
  const txt = String(raw || '').replace(/^\ufeff/, '').replace(/\r\n?/g, '\n').replace(/\u2028|\u2029/g, '\n');
  if (!NOTE_SEP.test(txt)) return txt.trim() ? [{ title: '', text: txt.trim(), created: null, updated: null }] : [];
  return txt.split(/^[ \t]*=== ?NOTE ?===[ \t]*$/m).map(parseChunk).filter(Boolean);
}
function decodeText(bytes) {
  if (bytes[0] === 0xFF && bytes[1] === 0xFE) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes[0] === 0xFE && bytes[1] === 0xFF) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  return new TextDecoder('utf-8').decode(bytes);
}
function htmlToText(html) {
  const s = html
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '\u2022 ')
    .replace(/<\/(p|div|li|h[1-6]|tr|ul|ol|blockquote)>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  const ta = document.createElement('textarea');
  ta.innerHTML = s;
  return ta.value.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
const baseName = p => p.split(/[\\/]/).pop().replace(/\.[^.]+$/, '');

function notesFromText(name, raw, mtime) {
  const isHtml = /\.html?$/i.test(name) || /^\s*<(!doctype|html|div|p)\b/i.test(raw);
  const txt = isHtml ? htmlToText(raw) : raw;
  const list = parseBundle(txt);
  if (list.length === 1 && !NOTE_SEP.test(txt)) {
    const title = baseName(name);
    if (!/^(untitled|new note|note|notes|text|document)\s*\d*$/i.test(title)) Object.assign(list[0], splitTitle(title, list[0].text));
  }
  return list.map(p => ({ ...p, created: p.created || mtime || null, updated: p.updated || p.created || mtime || null }));
}

/* Minimal .zip reader (stored + deflate), enough for an iCloud Notes export. */
async function readZip(file) {
  const buf = new Uint8Array(await file.arrayBuffer());
  const dv = new DataView(buf.buffer);
  let e = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65558); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
  }
  if (e < 0) throw new Error("That .zip file can't be read");
  const count = dv.getUint16(e + 10, true), cdOff = dv.getUint32(e + 16, true);
  if (cdOff === 0xFFFFFFFF) throw new Error('That .zip is too big. Unzip it and pick the .txt files instead.');
  const out = [];
  let p = cdOff;
  const utf8 = new TextDecoder('utf-8');
  for (let k = 0; k < count && p + 46 <= buf.length; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true);
    const t = dv.getUint16(p + 12, true), d = dv.getUint16(p + 14, true);
    const csize = dv.getUint32(p + 20, true);
    const nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true);
    const lho = dv.getUint32(p + 42, true);
    const name = utf8.decode(buf.subarray(p + 46, p + 46 + nl));
    const mtime = new Date((d >> 9) + 1980, ((d >> 5) & 15) - 1, d & 31, t >> 11, (t >> 5) & 63, (t & 31) * 2).getTime();
    out.push({ name, method, csize, lho, mtime });
    p += 46 + nl + xl + cl;
  }
  const read = async en => {
    const nl = dv.getUint16(en.lho + 26, true), xl = dv.getUint16(en.lho + 28, true);
    const start = en.lho + 30 + nl + xl;
    const data = buf.subarray(start, start + en.csize);
    if (en.method === 0) return data;
    if (en.method === 8) {
      if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot open .zip files. Unzip it first.');
      const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      return new Uint8Array(await new Response(stream).arrayBuffer());
    }
    throw new Error('Unsupported zip compression');
  };
  return { entries: out, read };
}

async function readNoteFiles(files) {
  const out = [];
  let skipped = 0;
  for (const f of files) {
    if (/\.zip$/i.test(f.name) || /zip/.test(f.type)) {
      const z = await readZip(f);
      for (const en of z.entries) {
        if (/\/$/.test(en.name) || /(^|\/)(__MACOSX|\.)/.test(en.name)) continue;
        if (!/\.(txt|text|md|html?)$/i.test(en.name)) { skipped++; continue; }
        try { out.push(...notesFromText(en.name, decodeText(await z.read(en)), en.mtime)); } catch { skipped++; }
      }
    } else if (isNoteFile(f)) {
      out.push(...notesFromText(f.name, decodeText(new Uint8Array(await f.arrayBuffer())), f.lastModified));
    } else skipped++;
  }
  return { notes: out, skipped };
}

const Importer = {
  pending: [], dupes: 0, skipped: 0,
  open() { this.reset(); $('#importDlg').showModal(); },
  reset() { this.pending = []; this.dupes = 0; this.skipped = 0; $('#impText').value = ''; this.show(); },
  async addFiles(files) {
    if (!$('#importDlg').open) this.open();
    try {
      const r = await readNoteFiles(files);
      this.skipped += r.skipped;
      this.addParsed(r.notes);
    } catch (e) { toast(e.message || "Couldn't read those files", 5000); }
  },
  addText(txt) { this.addParsed(parseBundle(txt)); },
  addParsed(list) {
    const seen = new Set([...[...S.notes.values()].map(noteKey), ...this.pending.map(noteKey)]);
    for (const p of list) {
      const k = noteKey(p);
      if (!k) continue;
      if (seen.has(k)) { this.dupes++; continue; }
      seen.add(k);
      this.pending.push(p);
    }
    this.show();
  },
  show() {
    const n = this.pending.length, go = $('#impGo');
    go.disabled = !n;
    go.textContent = n ? `Import ${n} note${n === 1 ? '' : 's'}` : 'Import';
    const extra = [
      this.dupes ? `${this.dupes} already saved (skipped)` : '',
      this.skipped ? `${this.skipped} file${this.skipped === 1 ? '' : 's'} weren't notes` : '',
    ].filter(Boolean).join(' \u00b7 ');
    $('#impPreview').innerHTML = n || extra ? `
      <div class="imp-sum"><b>${n}</b> new note${n === 1 ? '' : 's'} found${extra ? ` <span class="hint">\u00b7 ${esc(extra)}</span>` : ''}</div>
      ${n ? `<ul class="imp-list">${this.pending.slice(0, 60).map(p => `<li><span>${esc(nTitle(p))}</span><small>${p.created ? fmtDate(p.created) : ''}</small></li>`).join('')}${n > 60 ? `<li class="more">+ ${n - 60} more</li>` : ''}</ul>` : ''}` : '';
  },
  async go() {
    const now = Date.now();
    const list = this.pending.map((p, i) => {
      const created = p.created || now - i * 1000;
      return { id: uid(), title: p.title || '', text: p.text, created, updated: p.updated || created, pinned: false, source: 'import' };
    });
    try {
      await DB.write(['notes'], o => list.forEach(n => o('notes').put(n)));
    } catch { toast("Couldn't save the notes"); return; }
    requestPersist();
    list.forEach(n => S.notes.set(n.id, n));
    $('#importDlg').close();
    toast(`Imported ${list.length} note${list.length === 1 ? '' : 's'}`);
    if (view.name !== 'notes' || view.id) location.hash = '#/notes'; else render();
  },
};

/* ================= notes: editing ================= */
const Notes = {
  q: '', saveT: 0, dirty: null,
  sorted() { return [...S.notes.values()].sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || b.updated - a.updated); },
  filtered() {
    const q = this.q.trim().toLowerCase();
    const all = this.sorted();
    return q ? all.filter(n => (String(n.title || '') + '\n' + n.text).toLowerCase().includes(q)) : all;
  },
  item(n) {
    const d = new Date(n.updated), now = new Date();
    const mon = d.toLocaleDateString(undefined, { month: 'short' }).toUpperCase() + (d.getFullYear() !== now.getFullYear() ? ` \u2019${String(d.getFullYear()).slice(2)}` : '');
    return `<li><a class="nitem${n.id === view.id ? ' on' : ''}" href="#/n/${n.id}" data-id="${n.id}">
      <time class="nd" datetime="${d.toISOString()}" title="${esc(fmtWhen(n.updated))}"><b>${d.getDate()}</b><small>${esc(mon)}</small></time>
      <span class="nb"><span class="nt">${n.pinned ? I.pin : ''}<span>${esc(nTitle(n))}</span></span>
      <span class="ns">${esc(nSnippet(n) || ' ')}</span></span></a></li>`;
  },
  listHTML() {
    const list = this.filtered();
    if (!list.length) return `<li class="nlist-empty">${this.q ? 'No notes match that.' : 'No notes yet. Hit New, or import your old ones.'}</li>`;
    return list.map(n => this.item(n)).join('');
  },
  renderList() {
    const ul = $('#noteList');
    if (!ul) return;
    ul.innerHTML = this.listHTML();
    $('#noteCount').textContent = `${S.notes.size} note${S.notes.size === 1 ? '' : 's'}`;
  },
  touchItem(n) {
    const a = $(`.nitem[data-id="${n.id}"]`);
    if (!a) return;
    a.querySelector('.nt span').textContent = nTitle(n);
    a.querySelector('.ns').innerHTML = `<time>${esc(fmtWhen(n.updated))}</time>${esc(nSnippet(n) || ' ')}`;
  },
  onInput(el, field = 'text') {
    const n = S.notes.get(view.id);
    if (!n) return;
    n[field] = el.value;
    n.updated = Date.now();
    this.dirty = n;
    clearTimeout(this.saveT);
    this.saveT = setTimeout(() => this.flush(), 450);
    this.touchItem(n);
    const d = $('#neDate');
    if (d) d.textContent = 'Saved on this device';
  },
  flush() {
    clearTimeout(this.saveT);
    const n = this.dirty;
    this.dirty = null;
    if (!n || !S.notes.has(n.id)) return;
    if (!hasContent(n)) return; // empty notes are thrown away when you leave them
    DB.write(['notes'], o => o('notes').put(n)).catch(() => toast("Couldn't save the note"));
  },
  leave(id) {
    this.flush();
    const n = S.notes.get(id);
    if (n && !hasContent(n)) {
      S.notes.delete(id);
      DB.write(['notes'], o => o('notes').delete(id)).catch(() => {});
    }
  },
  create() {
    const now = Date.now();
    const n = { id: uid(), title: '', text: '', created: now, updated: now, pinned: false, source: 'app' };
    S.notes.set(n.id, n);
    this.q = '';
    location.hash = '#/n/' + n.id;
  },
  async togglePin() {
    const n = S.notes.get(view.id);
    if (!n) return;
    n.pinned = !n.pinned;
    if (hasContent(n)) await DB.write(['notes'], o => o('notes').put(n));
    const b = $('[data-act="pin-note"]');
    if (b) {
      b.classList.toggle('on', n.pinned);
      b.setAttribute('aria-pressed', String(n.pinned));
      b.setAttribute('aria-label', n.pinned ? 'Unpin' : 'Pin to top');
      b.innerHTML = n.pinned ? I.pin : I.pinOff;
    }
    this.renderList();
  },
  async remove() {
    const n = S.notes.get(view.id);
    if (!n) return;
    if (hasContent(n) && !confirm(`Delete "${nTitle(n)}"? This can't be undone.`)) return;
    clearTimeout(this.saveT);
    this.dirty = null;
    S.notes.delete(n.id);
    await DB.write(['notes'], o => o('notes').delete(n.id)).catch(() => {});
    location.hash = '#/notes';
  },
  export() {
    const list = this.sorted().filter(hasContent);
    if (!list.length) { toast('No notes to export'); return; }
    const txt = list.map(n => `=== NOTE ===\n${String(n.title || '').trim() ? 'Title: ' + n.title.trim().replace(/\n/g, ' ') + '\n' : ''}Created: ${new Date(n.created).toISOString()}\nModified: ${new Date(n.updated).toISOString()}\n---\n${n.text.trim()}\n`).join('\n');
    downloadFile(new Blob([txt], { type: 'text/plain;charset=utf-8' }), `demo-vault-notes-${new Date().toISOString().slice(0, 10)}.txt`);
  },
};

function downloadFile(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 60000);
}

/* ================= backup file: move albums + notes between devices =================
   One .demovault file: "DVAULT01", 4-byte JSON length, the JSON (albums, tracks,
   notes), then the raw cover/song bytes. Loading reads one song at a time, so
   big WAV albums don't have to fit in memory at once. */
const Backup = {
  MAGIC: 'DVAULT01',
  async build(albumIds, withNotes) {
    const parts = [];
    let off = 0;
    const add = blob => { const ref = { off, len: blob.size, type: blob.type || '' }; parts.push(blob); off += blob.size; return ref; };
    const albums = [];
    for (const id of albumIds) {
      const a = S.albums.get(id);
      if (!a) continue;
      const { cover, ...meta } = a;
      const out = { ...meta, coverRef: cover ? add(cover) : null, tracks: [] };
      for (const tid of a.trackIds) {
        const t = S.tracks.get(tid);
        const blob = await DB.get('blobs', tid);
        if (t && blob) out.tracks.push({ ...t, ref: add(blob) });
      }
      albums.push(out);
    }
    const linked = new Set(albums.flatMap(a => a.tracks.map(t => t.lyricsId).filter(Boolean)));
    const notes = withNotes ? [...S.notes.values()].filter(hasContent) : [...linked].map(id => S.notes.get(id)).filter(Boolean);
    const json = new TextEncoder().encode(JSON.stringify({ app: 'demo-vault', version: 1, exported: Date.now(), albums, notes }));
    const head = new Uint8Array(12);
    head.set(new TextEncoder().encode(this.MAGIC));
    new DataView(head.buffer).setUint32(8, json.length, true);
    return new Blob([head, json, ...parts], { type: 'application/octet-stream' });
  },
  async save(albumIds, withNotes, name) {
    if (!albumIds.length && !(withNotes && S.notes.size)) { toast('Nothing to back up yet'); return; }
    toast('Packing your backup\u2026', 60000);
    let blob;
    try { blob = await this.build(albumIds, withNotes); } catch (e) { console.error(e); toast("Couldn't make the backup"); return; }
    const file = new File([blob], name, { type: 'application/octet-stream' });
    toast(`Backup ready: ${fmtBytes(file.size)}`, 4000);
    const phone = matchMedia('(pointer: coarse)').matches;
    if (phone && navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
    }
    downloadFile(file, name);
  },
  async isBackup(file) {
    if (/\.demovault$/i.test(file.name)) return true;
    try { return new TextDecoder().decode(await file.slice(0, 8).arrayBuffer()) === this.MAGIC; } catch { return false; }
  },
  async load(file) {
    let data;
    try {
      const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
      if (new TextDecoder().decode(head.subarray(0, 8)) !== this.MAGIC) throw new Error('not a backup');
      const len = new DataView(head.buffer).getUint32(8, true);
      data = JSON.parse(new TextDecoder().decode(await file.slice(12, 12 + len).arrayBuffer()));
      data.base = 12 + len;
    } catch { toast("That isn't a Demo Vault backup file"); return; }
    requestPersist();
    const part = async ref => {
      const start = data.base + ref.off;
      return new Blob([await file.slice(start, start + ref.len).arrayBuffer()], { type: ref.type || '' });
    };
    let newAlbums = 0, newTracks = 0, newNotes = 0;
    const total = (data.albums || []).reduce((n, a) => n + a.tracks.length, 0);
    let done = 0;
    try {
      for (const inc of data.albums || []) {
        const { tracks, coverRef, ...meta } = inc;
        let a = S.albums.get(inc.id);
        const wasNew = !a;
        if (!a) {
          a = { ...meta, cover: coverRef ? await part(coverRef) : null, trackIds: [] };
          await DB.write(['albums'], o => o('albums').put(a));
          S.albums.set(a.id, a);
          newAlbums++;
        }
        for (const t of tracks) {
          done++;
          if (S.tracks.has(t.id)) continue;
          toast(`Loading ${done} of ${total}: ${t.name}`, 60000);
          const { ref, ...tm } = t;
          tm.albumId = a.id;
          await addTrack(a, tm, await part(ref));
          newTracks++;
        }
        if (wasNew) { // keep the original's timestamp so later loads compare fairly
          a.updated = meta.updated || a.updated;
          await DB.write(['albums'], o => o('albums').put(a));
        }
        // the newer copy decides the info and the song order
        else if ((inc.updated || 0) > (a.updated || 0)) {
          const order = inc.trackIds.filter(id => S.tracks.has(id));
          const rest = a.trackIds.filter(id => !order.includes(id));
          const next = { ...a, ...meta, trackIds: [...order, ...rest], cover: coverRef ? await part(coverRef) : a.cover };
          await DB.write(['albums'], o => o('albums').put(next));
          Object.assign(a, next);
        }
        if (view.name === 'album' && view.id === a.id) renderAlbum();
      }
      const keys = new Set([...S.notes.values()].map(noteKey));
      const save = [];
      for (const n of data.notes || []) {
        const mine = S.notes.get(n.id);
        if (mine) { if ((n.updated || 0) > (mine.updated || 0)) { Object.assign(mine, n); save.push(mine); } continue; }
        if (keys.has(noteKey(n))) continue;
        S.notes.set(n.id, n); keys.add(noteKey(n)); save.push(n); newNotes++;
      }
      if (save.length) await DB.write(['notes'], o => save.forEach(n => o('notes').put(n)));
    } catch (e) {
      console.error(e);
      toast(e && e.name === 'QuotaExceededError' ? 'This device ran out of space while loading the backup' : "Couldn't finish loading the backup", 6000);
      render();
      return;
    }
    Media.dirty = true;
    render();
    refreshStorage();
    const bits = [];
    if (newAlbums) bits.push(`${newAlbums} album${newAlbums === 1 ? '' : 's'}`);
    if (newTracks) bits.push(`${newTracks} song${newTracks === 1 ? '' : 's'}`);
    if (newNotes) bits.push(`${newNotes} note${newNotes === 1 ? '' : 's'}`);
    toast(bits.length ? 'Added ' + bits.join(', ') : 'Everything in that backup was already here', 5000);
  },
};
const safeName = t => (t || 'album').replace(/[\\/:*?"<>|]+/g, '').trim().slice(0, 60) || 'album';

/* ================= views ================= */
function route() {
  const prev = view;
  const parts = (location.hash.slice(1) || '/').split('/').filter(Boolean);
  if (parts[0] === 'a' && S.albums.has(parts[1])) view = { name: 'album', id: parts[1] };
  else if (parts[0] === 'n' && S.notes.has(parts[1])) view = { name: 'notes', id: parts[1] };
  else if (parts[0] === 'notes' || parts[0] === 'n') view = { name: 'notes', id: null };
  else view = { name: 'home', id: null };
  if (prev.name === 'notes' && prev.id && prev.id !== view.id) Notes.leave(prev.id);
  if (view.name === 'album') lsSet('dv.view', view.id);
  render();
  if (prev.name !== view.name || prev.id !== view.id) {
    if (!(view.name === 'notes' && prev.name === 'notes')) $('#view').scrollTop = 0;
  }
}

function render() {
  document.body.dataset.route = view.name;
  const va = view.name === 'album' ? S.albums.get(view.id) : null;
  setStrip($('#topStrip'), va ? albumTitle(va) + (va.artist ? '  †  ' + va.artist : '')
    : view.name === 'notes' ? 'Notes  †  Lyrics  †  Ideas' : 'Demo Vault  †  Private listening room');
  $$('.tabs a').forEach(a => a.classList.toggle('on', a.dataset.tab === (view.name === 'album' ? 'home' : view.name)));
  if (view.name === 'album') renderAlbum();
  else if (view.name === 'notes') renderNotes();
  else renderHome();
  // fade the page in only when you go somewhere new, not on every refresh
  const key = view.name + ':' + (view.id || '');
  if (key !== render.last) {
    render.last = key;
    const v = $('#view');
    v.classList.remove('enter');
    void v.offsetWidth;
    v.classList.add('enter');
    clearTimeout(render.t);
    render.t = setTimeout(() => v.classList.remove('enter'), 1400);
  }
  UI.sync();
}

function renderHome() {
  const albums = [...S.albums.values()].sort((a, b) => b.created - a.created);
  $('#view').innerHTML = `
  <section class="wrap">
    <div class="pagehead">
      <div><div class="kicker">Private listening room</div><h1>Demos</h1></div>
      <button class="btn red" data-act="new-album">${I.plus} New demo</button>
    </div>
    ${albums.length ? `<div class="grid">${albums.map(a => {
      const n = a.trackIds.length;
      return `<a class="card" href="#/a/${a.id}">
        <div class="cover">${coverHTML(a)}${n ? `<button class="card-play" data-act="play-album" data-id="${a.id}" aria-label="Play ${esc(albumTitle(a))}">${I.play}</button>` : ''}</div>
        <div class="card-title">${esc(albumTitle(a))}</div>
        <div class="card-sub"><b class="kind kind-${kindOf(a)}">${kindLabel(a)}</b> \u00b7 ${esc(a.artist || 'No artist')} \u00b7 ${n} track${n === 1 ? '' : 's'}${n ? ' \u00b7 ' + fmtTime(albumTotal(a)) : ''}</div>
      </a>`;
    }).join('')}</div>` : `
    <div class="empty">
      <h2>No demos yet</h2>
      <p>Make a single, EP or album, then drop your MP3 or WAV files in. ${Sync.on() ? "They sync to your other device too." : "Everything stays on this device."}</p>
      <button class="btn red" data-act="new-album">${I.plus} New demo</button>
    </div>`}
    <div class="move sync">
      <div class="kicker">Phone + PC sync</div>
      ${Sync.panelHTML()}
    </div>
    <div class="move">
      <div class="kicker">Backup file</div>
      <p class="hint">Save one file with every album, song and note, put it on your other device (Files, iCloud Drive, Google Drive, USB), then open it with Load backup there. Nothing gets deleted; only what's missing gets added.</p>
      <div class="move-btns">
        <button class="btn ghost" data-act="backup-save">${I.download} Save backup</button>
        <button class="btn ghost" data-act="backup-load">${I.upload} Load backup</button>
      </div>
    </div>
    <p class="storage" id="storage"></p>
  </section>`;
  refreshStorage();
}

function tagsHTML(t) {
  const out = [];
  if (t.marks && t.marks.length) out.push(`<span class="tg mk-count" title="${t.marks.length} note${t.marks.length === 1 ? '' : 's'} at moments">\u25c6 ${t.marks.length}</span>`);
  if (t.lyricsId && S.notes.has(t.lyricsId)) out.push('<span class="tg lyr-tag" title="Has lyrics">Lyr</span>');
  if (t.trimDb) out.push(`<span class="tg trim">${t.trimDb > 0 ? '+' : ''}${t.trimDb} dB</span>`);
  const a = S.albums.get(t.albumId), al = a && albumLoud(a);
  if (Loud.need(t)) out.push('<span class="tg ld wait" title="Measuring loudness">\u2026</span>');
  else if (t.lufs > -70) {
    const d = al && al.n > 1 ? t.lufs - al.median : 0;
    const cls = d >= 2 ? ' hot' : d <= -2 ? ' quiet' : '';
    out.push(`<span class="tg ld${cls}" title="Loudness ${t.lufs} LUFS \u00b7 peak ${t.peak} dB${cls ? ` \u00b7 ${Math.abs(d).toFixed(1)} dB ${d > 0 ? 'louder' : 'quieter'} than the album` : ''}">${t.lufs}${cls ? ` <b>${d > 0 ? '+' : ''}${d.toFixed(1)}</b>` : ''}</span>`);
  }
  if (t.status) {
    // each song's stamp lands at its own slight angle, the same every time
    let h = 0;
    for (const c of t.id) h = (h * 31 + c.charCodeAt(0)) | 0;
    const rot = ((Math.abs(h) % 9) - 5) * 0.8 + (h & 1 ? 0.4 : -0.4);
    out.push(`<span class="tg st st-${t.status}" style="--rot:${rot.toFixed(1)}deg">${statusLabel(t.status)}</span>`);
  }
  return out.join('');
}

function trackRow(t, i) {
  const ppl = trackPeople(t);
  const note = ppl.length ? '' : ((t.notes || '').split('\n').find(l => l.trim()) || '');
  return `<li class="trk" data-id="${t.id}">
    <button class="handle" data-idx="${i}" aria-label="Move ${esc(t.name)} (drag, or use arrow keys)">${I.grip}</button>
    <span class="num"><span class="n">${i + 1}</span><span class="eq"><i></i><i></i><i></i></span></span>
    <button class="trk-main" data-act="play-track" data-id="${t.id}"><span class="trk-name">${esc(t.name)}</span>${ppl.length ? `<span class="trk-people">${esc(ppl.join(', '))}</span>` : note ? `<span class="trk-note">${esc(note)}</span>` : ''}</button>
    <span class="tags">${tagsHTML(t)}</span>
    <span class="dur">${fmtTime(t.duration)}</span>
    <button class="icon-btn" data-act="edit-track" data-id="${t.id}" aria-label="Edit ${esc(t.name)}">${I.more}</button>
  </li>`;
}

function renderAlbum() {
  const a = S.albums.get(view.id);
  if (!a) { location.hash = '#/'; return; }
  const tracks = a.trackIds.map(id => S.tracks.get(id)).filter(Boolean);
  const n = tracks.length;
  const facts = [
    a.genre,
    a.release ? 'Release ' + new Date(a.release + 'T12:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '',
    `${n} track${n === 1 ? '' : 's'}`,
    n ? fmtTime(albumTotal(a)) : '',
  ].filter(Boolean);
  const al = albumLoud(a);
  if (al) facts.push(`\u2248 ${al.median.toFixed(1)} LUFS` + (al.n > 1 ? ` \u00b7 ${al.spread.toFixed(1)} dB spread` : ''));
  const doneN = tracks.filter(t => t.status === 'done').length, anyStatus = tracks.some(t => t.status);
  const progress = n && anyStatus ? `<div class="prog" title="${doneN} of ${n} songs done"><div class="prog-bar"><i style="width:${(doneN / n * 100).toFixed(1)}%"><b></b></i></div><div class="prog-l">${doneN} of ${n}<small>done</small></div></div>` : '';
  Loud.add(a.trackIds);
  const scroll = $('#view').scrollTop;
  $('#view').innerHTML = `
  <section class="wrap">
    <a class="back" href="#/">${I.back} Albums</a>
    <div class="hero">
      <div class="cover big" data-act="pick-cover" role="button" tabindex="0" aria-label="Change cover">
        ${coverHTML(a, 'Add cover')}
        <div class="cover-hint">Change cover<small>click, drop, or Ctrl+V</small></div>
      </div>
      <div>
        <div class="kicker">Demo ${kindWord(a)}</div>
        <h1>${esc(albumTitle(a))}</h1>
        ${a.artist ? `<div class="artist">${esc(a.artist)}</div>` : ''}
        ${a.people && a.people.length ? `<div class="people">${a.people.map(p => `<span>${esc(p)}</span>`).join('')}</div>` : ''}
        <div class="facts"><span class="fk">${kindLabel(a)}</span>${facts.map(f => `<span>${esc(f)}</span>`).join('')}</div>
        ${progress}
        ${a.notes ? `<p class="album-notes" data-act="toggle-notes">${esc(a.notes)}</p>` : ''}
        <div class="hero-actions">
          ${n ? `<button class="btn red" data-act="play-album" data-id="${a.id}">${I.play} Play</button>` : ''}
          <button class="btn" data-act="add-tracks">${I.plus} Add tracks</button>
          <button class="btn ghost" data-act="paste-cover">${I.paste} Paste cover</button>
          <button class="btn ghost" data-act="edit-album">${I.edit} Edit info</button>
          <button class="btn ghost" data-act="backup-album">${I.download} Export album</button>
        </div>
      </div>
    </div>
    <div class="m-actions">
      <button class="icon-btn" data-act="add-tracks" aria-label="Add songs">${I.plus}</button>
      <button class="icon-btn" data-act="album-menu" aria-label="More">${I.more}</button>
      ${n ? `<button class="diamond-play" data-act="play-album" data-id="${a.id}" aria-label="Play album">${I.play}</button>` : ''}
    </div>
    ${n ? `<ol class="tracks" id="tracks">${tracks.map(trackRow).join('')}</ol>
      <p class="hint list-foot">Drag ${'\u2261'} to change the order. Drop more MP3 / WAV files anywhere on this page to add them.</p>`
    : `<button class="dropzone" data-act="add-tracks">${I.upload}<strong>Add your songs</strong><span>Drop MP3 or WAV files here, or tap to pick them</span></button>`}
  </section>`;
  $('#view').scrollTop = scroll;
  initDrag();
}

function updateDurations() {
  if (view.name === 'album') {
    $$('.trk').forEach(r => { const t = S.tracks.get(r.dataset.id); if (t) r.querySelector('.dur').textContent = fmtTime(t.duration); });
  }
  UI.frame();
}

function renderNotes() {
  const n = view.id ? S.notes.get(view.id) : null;
  const scroll = $('#noteList') ? $('#noteList').scrollTop : 0;
  const wasSameEditor = n && $('#noteText') && $('#noteText').dataset.id === n.id;
  if (wasSameEditor) { // keep the editor (and the cursor) \u2014 just refresh the list
    Notes.renderList();
    $$('.nitem').forEach(x => x.classList.toggle('on', x.dataset.id === view.id));
    return;
  }
  $('#view').innerHTML = `
  <section class="notes${n ? ' has-open' : ''}">
    <aside class="nlist">
      <div class="nlist-head"><h1>Notes</h1><button class="btn red sm" data-act="new-note">${I.plus} New</button></div>
      <label class="search">${I.search}<input id="noteSearch" type="search" placeholder="Search lyrics, ideas\u2026" value="${esc(Notes.q)}" autocomplete="off"></label>
      <div class="nlist-tools">
        <button class="btn ghost sm" data-act="import-notes">${I.upload} Import</button>
        <button class="btn ghost sm" data-act="export-notes">${I.download} Export</button>
        <span class="count" id="noteCount"></span>
      </div>
      <ul class="note-list" id="noteList"></ul>
    </aside>
    <div class="neditor">
      ${n ? `
      <div class="ne-bar">
        <a class="back" href="#/notes">${I.back} Notes</a>
        <span class="ne-date" id="neDate">${hasContent(n) ? 'Edited ' + esc(fmtWhen(n.updated)) : 'New note'}</span>
        <button class="icon-btn${n.pinned ? ' on' : ''}" data-act="pin-note" aria-pressed="${n.pinned}" aria-label="${n.pinned ? 'Unpin' : 'Pin to top'}">${n.pinned ? I.pin : I.pinOff}</button>
        <button class="icon-btn" data-act="delete-note" aria-label="Delete note">${I.trash}</button>
      </div>
      <input class="note-name" id="noteName" placeholder="Name this note" maxlength="120" autocomplete="off" spellcheck="true" aria-label="Note name">
      <textarea class="note-text" id="noteText" data-id="${n.id}" placeholder="Lyrics, hooks, ideas\u2026" spellcheck="true" aria-label="Note"></textarea>`
      : `<div class="ne-empty"><h2>Write it down</h2><p>Lyrics, hooks, ideas. Saved the second you type.</p><button class="btn red" data-act="new-note">${I.plus} New note</button></div>`}
    </div>
  </section>`;
  Notes.renderList();
  $('#noteList').scrollTop = scroll;
  const ta = $('#noteText');
  if (ta) {
    const nm = $('#noteName');
    nm.value = n.title || '';
    ta.value = n.text;
    nm.addEventListener('input', () => Notes.onInput(nm, 'title'));
    nm.addEventListener('blur', () => Notes.flush());
    nm.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); ta.focus(); } });
    ta.addEventListener('input', () => Notes.onInput(ta));
    ta.addEventListener('blur', () => Notes.flush());
    if (!hasContent(n)) nm.focus();
  }
  $('#noteSearch').addEventListener('input', e => { Notes.q = e.target.value; Notes.renderList(); });
}

async function refreshStorage() {
  const el = $('#storage');
  if (!el || !navigator.storage || !navigator.storage.estimate) return;
  try {
    const { usage, quota } = await navigator.storage.estimate();
    const persisted = navigator.storage.persisted ? await navigator.storage.persisted() : false;
    el.textContent = `Saved on this device: ${fmtBytes(usage)}${quota ? ' of ' + fmtBytes(quota) + ' available' : ''}${persisted ? ' \u00b7 protected from clean-up' : ''}`;
  } catch { /* ignore */ }
}

/* ================= track reordering ================= */
function initDrag() {
  const list = $('#tracks');
  if (!list) return;
  list.addEventListener('pointerdown', e => {
    const h = e.target.closest('.handle');
    if (!h || e.button > 0) return;
    e.preventDefault();
    const row = h.closest('.trk'), rows = [...list.children], from = rows.indexOf(row);
    const step = rows.length > 1 ? rows[1].getBoundingClientRect().top - rows[0].getBoundingClientRect().top : row.offsetHeight;
    const scroller = $('#view'), y0 = e.clientY, s0 = scroller.scrollTop;
    let to = from, lastY = y0, raf = 0;
    row.classList.add('dragging');
    list.classList.add('sorting');
    try { h.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    const update = () => {
      const dy = lastY - y0 + scroller.scrollTop - s0;
      row.style.transform = `translateY(${dy}px)`;
      to = clamp(Math.round(from + dy / step), 0, rows.length - 1);
      rows.forEach((r, i) => {
        if (r === row) return;
        let sh = 0;
        if (from < to && i > from && i <= to) sh = -step;
        else if (from > to && i < from && i >= to) sh = step;
        r.style.transform = sh ? `translateY(${sh}px)` : '';
      });
    };
    const auto = () => {
      const r = scroller.getBoundingClientRect();
      const v = lastY < r.top + 60 ? -9 : lastY > r.bottom - 60 ? 9 : 0;
      if (v) { scroller.scrollTop += v; update(); }
      raf = requestAnimationFrame(auto);
    };
    raf = requestAnimationFrame(auto);
    const move = ev => { lastY = ev.clientY; update(); };
    const up = async () => {
      cancelAnimationFrame(raf);
      h.removeEventListener('pointermove', move);
      h.removeEventListener('pointerup', up);
      h.removeEventListener('pointercancel', up);
      rows.forEach(r => { r.style.transform = ''; });
      row.classList.remove('dragging');
      list.classList.remove('sorting');
      if (to !== from) {
        await moveTrack(view.id, from, to);
        renderAlbum();
        UI.sync();
      }
    };
    h.addEventListener('pointermove', move);
    h.addEventListener('pointerup', up);
    h.addEventListener('pointercancel', up);
  });
  list.addEventListener('keydown', async e => {
    const h = e.target.closest('.handle');
    if (!h || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    e.stopPropagation();
    const from = +h.dataset.idx, a = S.albums.get(view.id);
    const to = clamp(from + (e.key === 'ArrowUp' ? -1 : 1), 0, a.trackIds.length - 1);
    if (to === from) return;
    await moveTrack(view.id, from, to);
    renderAlbum();
    UI.sync();
    $(`.handle[data-idx="${to}"]`)?.focus();
  });
}

/* ================= dialogs ================= */
const AlbumDlg = {
  id: null, cover: undefined, url: null,
  open(a) {
    this.id = a ? a.id : null;
    this.cover = undefined;
    this.kind = a ? kindOf(a) : 'album';
    this.kindChips();
    $('#albumDlgTitle').textContent = a ? `Edit ${kindWord(a)} info` : 'New demo';
    $('#adTitle').value = a ? a.title : '';
    $('#adArtist').value = a ? a.artist : (lsGet('dv.artist', ''));
    $('#adGenre').value = a ? a.genre : '';
    $('#adRelease').value = a ? a.release : '';
    $('#adNotes').value = a ? a.notes : '';
    $('#adDelete').hidden = !a;
    this.people = a && a.people ? [...a.people] : [];
    $('#adPersonIn').value = '';
    this.chips();
    this.preview();
    $('#albumDlg').showModal();
    if (!a) $('#adTitle').focus();
  },
  kindChips() {
    $('#adKind').innerHTML = KINDS.map(([v, l]) => `<button type="button" class="chip pick" data-act="ad-kind" data-v="${v}" aria-pressed="${this.kind === v}">${l}</button>`).join('');
  },
  chips() {
    $('#adPeople').innerHTML = this.people.map((p, i) => `<span class="chip">${esc(p)}<button type="button" data-act="ad-person-x" data-i="${i}" aria-label="Remove ${esc(p)}">\u00d7</button></span>`).join('')
      || '<span class="hint">Add the people who make this album. Then pick who is on each song.</span>';
  },
  addPerson() {
    const el = $('#adPersonIn');
    el.value.split(',').forEach(n => addName(this.people, n));
    el.value = '';
    this.chips();
  },
  preview() {
    if (this.url) { URL.revokeObjectURL(this.url); this.url = null; }
    const a = this.id ? S.albums.get(this.id) : null;
    let html;
    if (this.cover) { this.url = URL.createObjectURL(this.cover); html = `<img src="${this.url}" alt="">`; }
    else if (this.cover === null || !a) html = '<div class="nocover"><span>No cover</span></div>';
    else html = coverHTML(a);
    $('#adCover').innerHTML = html;
  },
  async setCover(file) {
    try { this.cover = await toCover(file); this.preview(); } catch { toast("Couldn't read that picture"); }
  },
  async save() {
    const f = {
      title: $('#adTitle').value.trim(), artist: $('#adArtist').value.trim(), genre: $('#adGenre').value.trim(),
      release: $('#adRelease').value, notes: $('#adNotes').value.trim(), kind: this.kind || 'album',
    };
    this.addPerson();
    f.people = [...this.people];
    if (f.artist) lsSet('dv.artist', f.artist);
    try {
      if (this.id) {
        const a = S.albums.get(this.id);
        const gone = (a.people || []).filter(p => !f.people.includes(p));
        Object.assign(a, f);
        if (this.cover !== undefined) a.cover = this.cover;
        await saveAlbum(a);
        if (gone.length) { // take removed people off their songs too
          for (const tid of a.trackIds) {
            const t = S.tracks.get(tid);
            if (t && t.people && t.people.some(p => gone.includes(p))) { t.people = t.people.filter(p => !gone.includes(p)); await saveTrack(t); }
          }
        }
        $('#albumDlg').close();
        render();
      } else {
        const a = await createAlbum({ ...f, cover: this.cover || null });
        $('#albumDlg').close();
        location.hash = '#/a/' + a.id;
      }
    } catch { toast("Couldn't save the album"); }
  },
  async remove() {
    const a = S.albums.get(this.id);
    if (!a) return;
    const n = a.trackIds.length;
    if (!confirm(`Delete "${albumTitle(a)}"${n ? ` and its ${n} track${n === 1 ? '' : 's'}` : ''}? The songs are removed from this app (your original files are not touched). This can't be undone.`)) return;
    await deleteAlbum(a.id);
    $('#albumDlg').close();
    location.hash = '#/';
    render();
  },
};

const TrackDlg = {
  id: null, deleted: false,
  open(id) {
    const t = S.tracks.get(id);
    if (!t) return;
    // the dialog saves on close, but the close event can arrive late (e.g. a
    // busy phone); save the previous song now so its edits never land on this one
    if (this.unsaved) this.save();
    this.id = id;
    this.deleted = false;
    this.unsaved = true;
    $('#tdName').value = t.name;
    $('#tdNotes').value = t.notes || '';
    $('#tdTrim').value = t.trimDb || 0;
    this.trimLabel();
    this.sel = new Set(t.people || []);
    $('#tdPersonIn').value = '';
    this.chips();
    this.status = t.status || '';
    this.statusChips();
    this.marks();
    this.lyricsOptions(t.lyricsId);
    $('#tdInfo').innerHTML = [
      esc(t.file), esc((t.type || '').replace('audio/', '').toUpperCase()), fmtBytes(t.size), fmtTime(t.duration),
      'Added ' + esc(fmtDate(t.added)),
      t.replaced ? `Version ${t.versions || 2}, replaced ${esc(fmtDate(t.replaced))}` : '',
      !Loud.need(t) && t.lufs > -70 ? `Loudness ${t.lufs} LUFS, peak ${t.peak} dB` + (t.trimDb ? ` (${(t.lufs + t.trimDb).toFixed(1)} LUFS with your level)` : '') : '',
    ].filter(Boolean).join(' \u00b7 ');
    if (!$('#trackDlg').open) $('#trackDlg').showModal();
  },
  album() { const t = S.tracks.get(this.id); return t && S.albums.get(t.albumId); },
  statusChips() {
    $('#tdStatus').innerHTML = STATUSES.map(([v, l]) => `<button type="button" class="chip pick st-${v}" data-act="td-status" data-v="${v}" aria-pressed="${this.status === v}">${l}</button>`).join('');
  },
  marks() {
    const t = S.tracks.get(this.id), m = (t && t.marks) || [];
    $('#tdMarks').innerHTML = m.length ? m.map(x => `<li><button type="button" class="mk-at" data-act="play-mark" data-at="${x.at}" title="Play from here">${fmtTime(x.at)}</button><span class="mk-text">${esc(x.text || '(no text)')}</span><button type="button" class="mk-x" data-act="del-mark" data-mid="${x.id}" aria-label="Delete note">\u00d7</button></li>`).join('')
      : '<li class="hint">None yet. While this song plays, tap <b>+ Note</b> in the player (or press M) to note something at that exact moment.</li>';
  },
  lyricsOptions(sel) {
    const ns = [...S.notes.values()].filter(hasContent).sort((a, b) => nTitle(a).localeCompare(nTitle(b)));
    const t = S.tracks.get(this.id);
    if (sel && !S.notes.has(sel)) sel = '';
    $('#tdLyrics').innerHTML = `<option value="">No lyrics linked</option><option value="__new">+ New note for \u201c${esc(t ? t.name : 'this song')}\u201d</option>`
      + ns.map(n => `<option value="${n.id}"${n.id === sel ? ' selected' : ''}>${esc(nTitle(n))}</option>`).join('');
    if (!sel) $('#tdLyrics').value = '';
  },
  async newLyricsNote() {
    const t = S.tracks.get(this.id);
    if (!t) return;
    const now = Date.now();
    const n = { id: uid(), title: t.name, text: '', created: now, updated: now, pinned: false, source: 'app' };
    S.notes.set(n.id, n);
    await DB.write(['notes'], o => o('notes').put(n));
    t.lyricsId = n.id;
    await saveTrack(t);
    this.lyricsOptions(n.id);
    $('#tdLyrics').value = n.id;
    toast('New lyrics note made. Tap Open to write in it.', 3000);
  },
  chips() {
    const a = this.album(), all = a && a.people ? a.people : [];
    $('#tdPeople').innerHTML = all.map((p, i) => `<button type="button" class="chip pick" data-act="td-person" data-i="${i}" aria-pressed="${this.sel.has(p)}">${esc(p)}</button>`).join('')
      || '<span class="hint">No people on this album yet. Type a name below to add one.</span>';
  },
  async addPerson() {
    const el = $('#tdPersonIn'), a = this.album();
    const names = el.value.split(',').map(x => x.trim()).filter(Boolean);
    el.value = '';
    if (!a || !names.length) return;
    a.people = a.people || [];
    for (const nm of names) {
      addName(a.people, nm);
      const real = a.people.find(p => p.toLowerCase() === nm.toLowerCase());
      this.sel.add(real);
    }
    await saveAlbum(a);
    this.chips();
  },
  trimLabel() {
    const v = +$('#tdTrim').value;
    $('#tdTrimOut').textContent = (v > 0 ? '+' : '') + v + ' dB';
    fill($('#tdTrim'));
  },
  async save() {
    if (!this.unsaved) return;
    this.unsaved = false;
    const t = S.tracks.get(this.id);
    if (!t || this.deleted) return;
    t.name = $('#tdName').value.trim() || t.name;
    t.notes = $('#tdNotes').value.trim();
    t.trimDb = +$('#tdTrim').value;
    const a = this.album();
    t.people = (a && a.people ? a.people : []).filter(p => this.sel.has(p));
    t.status = this.status || '';
    const ly = $('#tdLyrics').value;
    if (ly !== '__new') t.lyricsId = ly || '';
    await saveTrack(t).catch(() => toast("Couldn't save the track"));
    Media.dirty = true;
    if (view.name === 'album') renderAlbum();
    UI.sync();
  },
  async remove() {
    const t = S.tracks.get(this.id);
    if (!t) return;
    if (!confirm(`Delete "${t.name}" from this album? Your original file is not touched.`)) return;
    this.deleted = true;
    await deleteTrack(t.id);
    $('#trackDlg').close();
    renderAlbum();
    UI.sync();
    refreshStorage();
  },
};

/* ================= global events ================= */
function pickFiles(input) {
  return new Promise(res => {
    input.value = '';
    input.onchange = () => res([...input.files]);
    input.click();
  });
}

async function act(name, el) {
  switch (name) {
    case 'new-album': AlbumDlg.open(null); break;
    case 'edit-album': AlbumDlg.open(S.albums.get(view.id)); break;
    case 'play-album': {
      const a = S.albums.get(el.dataset.id);
      if (a && a.trackIds.length) Engine.play(a.id, a.trackIds[0], 0, true);
      break;
    }
    case 'play-track': {
      const id = el.dataset.id, t = S.tracks.get(id);
      if (!t) break;
      if (Engine.displayId() === id && (Engine.cur || Engine.loadingId)) Engine.togglePlay();
      else Engine.play(t.albumId, id, 0, true);
      break;
    }
    case 'edit-track': TrackDlg.open(el.dataset.id); break;
    case 'add-tracks': {
      const id = view.id;
      const files = await pickFiles($('#audioPick'));
      if (files.length) importAudio(id, files);
      break;
    }
    case 'pick-cover': {
      const id = view.id;
      const [f] = await pickFiles($('#imgPick'));
      if (f) setAlbumCover(id, f);
      break;
    }
    case 'paste-cover': {
      const id = view.id;
      const b = await clipboardImage();
      if (b) setAlbumCover(id, b);
      break;
    }
    case 'ad-paste': { const b = await clipboardImage(); if (b) AlbumDlg.setCover(b); break; }
    case 'ad-pick': { const [f] = await pickFiles($('#imgPick')); if (f) AlbumDlg.setCover(f); break; }
    case 'ad-clear': AlbumDlg.cover = null; AlbumDlg.preview(); break;
    case 'ad-kind': AlbumDlg.kind = el.dataset.v; AlbumDlg.kindChips(); break;
    case 'ad-cancel': $('#albumDlg').close(); break;
    case 'ad-delete': AlbumDlg.remove(); break;
    case 'td-trim-reset': $('#tdTrim').value = 0; TrackDlg.trimLabel(); Engine.setTrim(TrackDlg.id, 0); break;
    case 'td-delete': TrackDlg.remove(); break;
    case 'td-status': { const v = el.dataset.v; TrackDlg.status = TrackDlg.status === v ? '' : v; TrackDlg.statusChips(); break; }
    case 'play-mark': {
      const t = S.tracks.get(TrackDlg.id);
      if (t) { $('#trackDlg').close(); Engine.play(t.albumId, t.id, Math.max(0, +el.dataset.at - 2), true); }
      break;
    }
    case 'del-mark': {
      const t = S.tracks.get(TrackDlg.id);
      if (!t || !t.marks) break;
      t.marks = t.marks.filter(m => m.id !== el.dataset.mid);
      await saveTrack(t);
      TrackDlg.marks();
      UI.sync();
      break;
    }
    case 'seek-mark': Engine.seek(Math.max(0, +el.dataset.at - 2)); break;
    case 'mark-cancel': $('#markDlg').close(); break;
    case 'td-open-lyrics': {
      const v = $('#tdLyrics').value;
      if (v === '__new') { await TrackDlg.newLyricsNote(); break; }
      if (!v || !S.notes.has(v)) { toast('Pick a note first'); break; }
      $('#trackDlg').close();
      location.hash = '#/n/' + v;
      break;
    }
    case 'lyrics-link': {
      const t = S.tracks.get(Engine.displayId());
      if (t && S.notes.has(el.dataset.id)) { t.lyricsId = el.dataset.id; await saveTrack(t); Lyrics.render(true); if (view.name === 'album') renderAlbum(); }
      break;
    }
    case 'lyrics-edit': { const id = el.dataset.id; if (S.notes.has(id)) location.hash = '#/n/' + id; break; }
    case 'lyrics-close': Lyrics.toggle(false); break;
    case 'td-replace': {
      const t = S.tracks.get(TrackDlg.id);
      if (!t) break;
      const [f] = await pickFiles($('#replacePick'));
      if (!f) break;
      if (!confirm(`Replace "${t.name}" with ${f.name}?\n\nThe old version (${t.file || 'current file'}) is deleted from the app. This can't be undone.`)) break;
      await TrackDlg.save();
      if (await replaceTrackFile(t.id, f)) TrackDlg.open(t.id, true);
      break;
    }
    case 'td-person': {
      const a = TrackDlg.album(), p = a && a.people[+el.dataset.i];
      if (p) { TrackDlg.sel.has(p) ? TrackDlg.sel.delete(p) : TrackDlg.sel.add(p); TrackDlg.chips(); }
      break;
    }
    case 'td-everyone': {
      const a = TrackDlg.album(), all = a && a.people ? a.people : [];
      TrackDlg.sel = all.every(p => TrackDlg.sel.has(p)) ? new Set() : new Set(all);
      TrackDlg.chips();
      break;
    }
    case 'ad-person-x': AlbumDlg.people.splice(+el.dataset.i, 1); AlbumDlg.chips(); break;
    case 'album-menu': {
      const a = S.albums.get(view.id);
      $('#menuTitle').textContent = albumTitle(a);
      $('#menuDlg').showModal();
      break;
    }
    case 'menu-close': $('#menuDlg').close(); break;
    case 'toggle-notes': el.classList.toggle('open'); break;
    case 'new-note': Notes.create(); break;
    case 'pin-note': Notes.togglePin(); break;
    case 'delete-note': Notes.remove(); break;
    case 'export-notes': Notes.export(); break;
    case 'backup-save': Backup.save([...S.albums.keys()], true, `demo-vault-backup-${new Date().toISOString().slice(0, 10)}.demovault`); break;
    case 'backup-album': { const a = S.albums.get(view.id); if (a) Backup.save([a.id], false, `${safeName(albumTitle(a))}.demovault`); break; }
    case 'sync-setup': Sync.openSetup('setup'); break;
    case 'sync-link': Sync.openSetup('link'); break;
    case 'sync-now': Sync.run(); break;
    case 'sync-copy': Sync.copyCode(); break;
    case 'sync-off': Sync.off(); break;
    case 'sd-connect': Sync.connect(); break;
    case 'sd-link': Sync.link(); break;
    case 'sd-cancel': $('#syncDlg').close(); break;
    case 'backup-load': { const [f] = await pickFiles($('#backupPick')); if (f) Backup.load(f); break; }
    case 'import-notes': Importer.open(); break;
    case 'imp-pick': { const files = await pickFiles($('#notePick')); if (files.length) Importer.addFiles(files); break; }
    case 'imp-text': {
      const txt = $('#impText').value;
      if (!txt.trim()) { toast('Paste some text first'); break; }
      Importer.addText(txt);
      $('#impText').value = '';
      break;
    }
    case 'imp-cancel': $('#importDlg').close(); break;
    case 'imp-go': Importer.go(); break;
  }
}

function bindGlobal() {
  document.addEventListener('click', e => {
    const el = e.target.closest('[data-act]');
    if (!el) return;
    e.preventDefault();
    if (el.closest('#menuDlg') && el.dataset.act !== 'menu-close') $('#menuDlg').close();
    act(el.dataset.act, el);
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target.matches && e.target.matches('.cover.big')) { act('pick-cover', e.target); return; }
    const tag = (e.target.tagName || '').toLowerCase();
    if (['input', 'textarea', 'select', 'button'].includes(tag) || e.target.isContentEditable) return;
    if ($$('dialog').some(d => d.open)) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === 'Space') { e.preventDefault(); Engine.togglePlay(); }
    else if (e.key === 'ArrowRight' && Engine.cur) { e.preventDefault(); Engine.seek(Engine.pos() + 5); }
    else if (e.key === 'ArrowLeft' && Engine.cur) { e.preventDefault(); Engine.seek(Engine.pos() - 5); }
    else if (e.key === 'm' || e.key === 'M') { e.preventDefault(); Marks.start(); }
    else if (e.key === 'l' || e.key === 'L') { e.preventDefault(); Engine.toggleLoop(); }
    else if (e.key === 'y' || e.key === 'Y') { e.preventDefault(); Lyrics.toggle(); }
  });

  $('#albumForm').addEventListener('submit', e => { e.preventDefault(); AlbumDlg.save(); });
  $('#adPersonIn').addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); AlbumDlg.addPerson(); } });
  $('#tdPersonIn').addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); TrackDlg.addPerson(); } });
  $('#tdPersonIn').addEventListener('blur', () => TrackDlg.addPerson());
  $('#menuDlg').addEventListener('click', e => { if (e.target === $('#menuDlg')) $('#menuDlg').close(); });
  $('#btnKnobs').innerHTML = I.sliders;
  $('#btnKnobs').addEventListener('click', () => {
    const on = document.body.classList.toggle('knobs-open');
    $('#btnKnobs').setAttribute('aria-expanded', String(on));
  });
  $('#trackDlg').addEventListener('close', () => TrackDlg.save());
  $('#tdLyrics').addEventListener('change', () => { if ($('#tdLyrics').value === '__new') TrackDlg.newLyricsNote(); });
  $('#btnMark').addEventListener('click', () => Marks.start());
  $('#btnLoop').addEventListener('click', () => Engine.toggleLoop());
  $('#btnLyrics').addEventListener('click', () => Lyrics.toggle());
  $('#markForm').addEventListener('submit', e => { e.preventDefault(); Marks.save(); });
  $('#tdTrim').addEventListener('input', () => { TrackDlg.trimLabel(); Engine.setTrim(TrackDlg.id, +$('#tdTrim').value); });
  $('#trackDlg form').addEventListener('submit', e => { e.preventDefault(); $('#trackDlg').close(); });

  // paste: pictures become covers, audio files get added
  document.addEventListener('paste', e => {
    const files = [...(e.clipboardData?.files || [])];
    const img = files.find(isImageFile), audio = files.filter(isAudioFile);
    if ($('#albumDlg').open) { if (img) { e.preventDefault(); AlbumDlg.setCover(img); } return; }
    if ($$('dialog').some(d => d.open)) return;
    const inField = e.target.closest && e.target.closest('input, textarea, [contenteditable]');
    if (inField) return;
    if (view.name === 'album') {
      if (img) { e.preventDefault(); setAlbumCover(view.id, img); }
      else if (audio.length) { e.preventDefault(); importAudio(view.id, audio); }
    }
  });

  // drag & drop files from the computer
  let depth = 0;
  const hasFiles = e => e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files');
  const overlay = $('#dropOverlay');
  window.addEventListener('dragenter', e => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    depth++;
    const dlg = $$('dialog').find(d => d.open);
    $('#dropText').textContent = dlg?.id === 'albumDlg' ? 'Drop picture for the cover'
      : dlg?.id === 'importDlg' || view.name === 'notes' ? 'Drop notes to import'
      : view.name === 'album' ? 'Drop songs or a cover picture' : 'Drop songs to start a new demo album';
    overlay.hidden = false;
  });
  window.addEventListener('dragover', e => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
  window.addEventListener('dragleave', e => { if (!hasFiles(e)) return; depth = Math.max(0, depth - 1); if (!depth) overlay.hidden = true; });
  window.addEventListener('drop', async e => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    depth = 0;
    overlay.hidden = true;
    const files = [...e.dataTransfer.files];
    const bk = files.find(f => /\.demovault$/i.test(f.name));
    if (bk) { Backup.load(bk); return; }
    const audio = files.filter(isAudioFile), img = files.find(isImageFile);
    const dlg = $$('dialog').find(d => d.open);
    if (dlg?.id === 'albumDlg') { if (img) AlbumDlg.setCover(img); return; }
    if (dlg?.id === 'importDlg' || (view.name === 'notes' && !dlg)) { Importer.addFiles(files.filter(isNoteFile)); return; }
    if (dlg) return;
    if (view.name === 'album') {
      if (audio.length) importAudio(view.id, audio);
      else if (img) setAlbumCover(view.id, img);
      else toast('Drop MP3 / WAV files or a picture');
    } else if (audio.length) {
      const a = await createAlbum({ title: 'New demo', artist: lsGet('dv.artist', '') });
      location.hash = '#/a/' + a.id;
      importAudio(a.id, audio);
    } else toast('Drop MP3 or WAV files to start an album');
  });

  window.addEventListener('hashchange', route);
  const flushAll = () => Notes.flush();
  document.addEventListener('visibilitychange', () => { if (document.hidden) flushAll(); });
  window.addEventListener('pagehide', flushAll);
}

/* ================= phone + PC sync through Google Drive =================
   Every album, song, cover and note is copied into the app's own hidden
   folder in the user's Google Drive ("appDataFolder": only this app can see
   it, and it doesn't show up in the Drive file list). Each device keeps its
   own full copy and checks the folder now and then:
   - manifest.json holds every album, song and note record (no audio).
   - a-<song id>-<version> holds a song's audio, c-<album id>-<version> a cover.
   Every saved record carries _m (when it was last changed on any device);
   the newest copy wins. Deleting something leaves a dated marker ("dead"),
   so the delete reaches the other device instead of the song coming back.
   Sign-in: on the PC, Google's normal sign-in page (PKCE + the user's own
   OAuth client). The phone is linked by pasting a code copied on the PC,
   because Google sign-in inside an iPhone home-screen app is unreliable. */
const SYNCED = ['albums', 'tracks', 'notes'];
const fileVer = t => `${t.size || 0}-${t.versions || 1}`;
const coverVer = b => (b ? `${b.size}-${String(b.type || 'img').replace(/\W/g, '')}` : '');
const b64url = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const randKey = n => b64url(crypto.getRandomValues(new Uint8Array(n)));
// JSON with sorted keys, to tell whether two manifests really differ
const stableJSON = v => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map(key => [key, x[key]])) : x));
const formBody = o => Object.entries(o).map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v)).join('&');

// Google's addresses. dv.sync.ep can point them at a local fake for testing.
const EP = Object.assign({
  auth: 'https://accounts.google.com/o/oauth2/v2/auth',
  token: 'https://oauth2.googleapis.com/token',
  drive: 'https://www.googleapis.com/drive/v3',
  upload: 'https://www.googleapis.com/upload/drive/v3',
}, JSON.parse(lsGet('dv.sync.ep', 'null')) || {});

class AuthError extends Error {}

const GAuth = {
  at: null, exp: 0,
  cfg() { try { return JSON.parse(lsGet('dv.sync', 'null')) || {}; } catch { return {}; } },
  save(c) { lsSet('dv.sync', JSON.stringify(c)); },
  redirect() { return location.origin + location.pathname.replace(/index\.html$/, ''); },
  // send the browser to Google's sign-in page; it comes back with ?code=
  async start(cid, sec) {
    this.save({ ...this.cfg(), cid, sec });
    const v = randKey(48), state = randKey(12);
    const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v)));
    lsSet('dv.sync.pkce', JSON.stringify({ v, state }));
    location.href = EP.auth + '?' + formBody({
      client_id: cid, redirect_uri: this.redirect(), response_type: 'code',
      scope: 'https://www.googleapis.com/auth/drive.appdata', access_type: 'offline', prompt: 'consent',
      code_challenge: challenge, code_challenge_method: 'S256', state,
    });
  },
  // back from Google: swap the code for a long-lived key (refresh token)
  async finish() {
    const q = new URLSearchParams(location.search);
    if (!q.has('code') && !q.has('error')) return;
    history.replaceState(null, '', location.pathname + location.hash);
    if (q.has('error')) { toast('Google sign-in was cancelled'); return; }
    let p = null;
    try { p = JSON.parse(lsGet('dv.sync.pkce', 'null')); } catch { /* ignore */ }
    localStorage.removeItem('dv.sync.pkce');
    const c = this.cfg();
    if (!p || p.state !== q.get('state') || !c.cid) { toast("Couldn't finish the Google sign-in. Tap Connect again.", 6000); return; }
    try {
      const r = await fetch(EP.token, {
        method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: formBody({ code: q.get('code'), client_id: c.cid, client_secret: c.sec, code_verifier: p.v, grant_type: 'authorization_code', redirect_uri: this.redirect() }),
      });
      const j = await r.json();
      if (!r.ok || !j.refresh_token) throw new Error(j.error_description || j.error || 'no refresh token');
      this.save({ ...c, rt: j.refresh_token, expired: false });
      this.at = j.access_token; this.exp = Date.now() + ((j.expires_in || 3600) - 60) * 1000;
      toast('Google Drive connected. Syncing…', 4000);
    } catch (e) {
      console.error(e);
      toast(`Google sign-in failed: ${e.message}`, 7000);
    }
  },
  async token() {
    if (this.at && Date.now() < this.exp) return this.at;
    const c = this.cfg();
    if (!c.rt) throw new AuthError('not connected');
    const r = await fetch(EP.token, {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: formBody({ client_id: c.cid, client_secret: c.sec, refresh_token: c.rt, grant_type: 'refresh_token' }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      if (j.error === 'invalid_grant' || j.error === 'invalid_client' || j.error === 'unauthorized_client') {
        this.save({ ...c, expired: true });
        throw new AuthError(j.error);
      }
      throw new Error('token ' + r.status);
    }
    this.at = j.access_token; this.exp = Date.now() + ((j.expires_in || 3600) - 60) * 1000;
    return this.at;
  },
  // the phone gets everything it needs from one pasted code
  linkCode() { const c = this.cfg(); return 'DV1.' + b64url(new TextEncoder().encode(JSON.stringify({ cid: c.cid, sec: c.sec, rt: c.rt }))); },
  useCode(code) {
    const m = String(code || '').trim().match(/^DV1\.([\w-]+)$/);
    if (!m) return false;
    try {
      const s = m[1].replace(/-/g, '+').replace(/_/g, '/');
      const j = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(s + '==='.slice((s.length + 3) % 4)), ch => ch.charCodeAt(0))));
      if (!j.cid || !j.rt) return false;
      this.save({ cid: j.cid, sec: j.sec || '', rt: j.rt, expired: false });
      this.at = null;
      return true;
    } catch { return false; }
  },
};

const Drive = {
  async req(url, opt = {}, again = true) {
    const tok = await GAuth.token();
    const r = await fetch(url, { ...opt, headers: { ...(opt.headers || {}), Authorization: 'Bearer ' + tok } });
    if (r.status === 401 && again) { GAuth.at = null; return this.req(url, opt, false); }
    if (!r.ok) throw new Error(`Drive ${r.status}`);
    return r;
  },
  async list() {
    const m = new Map();
    let pt = '';
    do {
      const r = await this.req(`${EP.drive}/files?spaces=appDataFolder&pageSize=1000&fields=nextPageToken,files(id,name,size)${pt ? '&pageToken=' + encodeURIComponent(pt) : ''}`);
      const j = await r.json();
      (j.files || []).forEach(f => m.set(f.name, f));
      pt = j.nextPageToken || '';
    } while (pt);
    return m;
  },
  async get(id) { return (await this.req(`${EP.drive}/files/${id}?alt=media`)).blob(); },
  del(id) { return this.req(`${EP.drive}/files/${id}`, { method: 'DELETE' }).catch(() => {}); },
  // resumable upload in 8 MB pieces (big WAVs on a phone connection), new file or overwrite
  async put(name, blob, id, onProg) {
    const type = blob.type || 'application/octet-stream';
    const init = await this.req(`${EP.upload}/files${id ? '/' + id : ''}?uploadType=resumable`, {
      method: id ? 'PATCH' : 'POST',
      headers: { 'content-type': 'application/json; charset=UTF-8', 'x-upload-content-type': type, 'x-upload-content-length': String(blob.size) },
      body: JSON.stringify(id ? {} : { name, parents: ['appDataFolder'] }),
    });
    const loc = init.headers.get('location');
    if (!loc) throw new Error('Drive did not give an upload address');
    const CH = 8 * 1024 * 1024, n = blob.size;
    let off = 0;
    for (;;) {
      const end = Math.min(n, off + CH);
      const r = await fetch(loc, { method: 'PUT', headers: { 'content-range': n ? `bytes ${off}-${end - 1}/${n}` : 'bytes */0' }, body: blob.slice(off, end) });
      if (r.ok) { if (onProg) onProg(1); return r.json(); }
      if (r.status !== 308) throw new Error(`upload ${r.status}`);
      off = end;
      if (onProg) onProg(off / n);
    }
  },
};

const Sync = {
  busy: false, again: false, timer: 0, last: 0, state: '', detail: '',
  on() { const c = GAuth.cfg(); return !!(c.rt && !c.expired); },
  setup() { const c = GAuth.cfg(); return c.rt ? (c.expired ? 'expired' : 'on') : 'off'; },
  map(k) { try { return JSON.parse(lsGet(k, '{}')) || {}; } catch { return {}; } },
  // called by DB.write after every normal (not sync) save
  wrote(puts, blobs, dels) {
    if (dels.length) {
      const dead = this.map('dv.sync.dead'), now = Date.now();
      dels.forEach(([s, id]) => { if (SYNCED.includes(s)) dead[s + ':' + id] = now; });
      lsSet('dv.sync.dead', JSON.stringify(dead));
    }
    if (blobs.length || dels.some(d => d[0] === 'blobs')) {
      const have = this.map('dv.sync.have');
      blobs.forEach(id => { const t = puts.get('tracks:' + id); if (t) have[id] = fileVer(t); else delete have[id]; });
      dels.forEach(([s, id]) => { if (s === 'blobs') delete have[id]; });
      lsSet('dv.sync.have', JSON.stringify(have));
    }
    if (puts.size || dels.length) this.soon(5000);
  },
  soon(ms) { if (!this.on()) return; clearTimeout(this.timer); this.timer = setTimeout(() => this.run(), ms); },
  init() {
    addEventListener('online', () => this.soon(1000));
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && Date.now() - this.last > 20000) this.soon(800); });
    setInterval(() => { if (document.visibilityState === 'visible' && !this.busy) this.soon(0); }, 90 * 1000);
    this.soon(1500);
  },
  status(state, detail = '') {
    this.state = state; this.detail = detail;
    const el = $('#syncStatus');
    if (el) el.textContent = this.statusText();
  },
  statusText() {
    if (this.setup() === 'off') return '';
    if (this.setup() === 'expired') return 'Google sign-in ran out. Connect again to keep syncing.';
    if (this.state === 'busy') return this.detail || 'Syncing…';
    if (this.state === 'offline') return 'Offline. It will sync when you are back online.';
    if (this.state === 'error') return `Last sync failed (${this.detail}). It will try again.`;
    return this.last ? `Up to date · checked ${fmtWhen(this.last)}` : 'Connected. Waiting to sync…';
  },

  async run() {
    if (!this.on()) return;
    if (this.busy) { this.again = true; return; }
    if (!navigator.onLine) { this.status('offline'); return; }
    this.busy = true; this.again = false;
    this.status('busy', 'Checking Google Drive…');
    try {
      await this.once();
      this.last = Date.now();
      this.status('ok');
    } catch (e) {
      console.error(e);
      if (e instanceof AuthError) { this.status('expired'); toast('Google sign-in ran out. Open Demos and tap Connect again.', 7000); render(); }
      else this.status(navigator.onLine ? 'error' : 'offline', e.message);
    }
    this.busy = false;
    if (this.again) this.soon(1000);
  },

  async once() {
    Notes.flush();
    const [la, lt, ln, keys] = await Promise.all([DB.all('albums'), DB.all('tracks'), DB.all('notes'), DB.keys('blobs')]);
    const keySet = new Set(keys);
    const have = this.map('dv.sync.have');
    for (const t of lt) if (keySet.has(t.id) && have[t.id] == null) have[t.id] = fileVer(t); // songs from before sync existed
    for (const id of Object.keys(have)) if (!keySet.has(id)) delete have[id];
    const localCover = new Map(la.map(a => [a.id, a.cover || null]));
    const L = {
      albums: Object.fromEntries(la.map(a => { const r = { ...a, cv: coverVer(a.cover) }; delete r.cover; return [a.id, r]; })),
      tracks: Object.fromEntries(lt.map(t => [t.id, { ...t, fv: have[t.id] || fileVer(t) }])),
      notes: Object.fromEntries(ln.map(n => [n.id, n])),
    };

    const files = await Drive.list();
    const mf = files.get('manifest.json');
    const R = mf ? JSON.parse(await (await Drive.get(mf.id)).text()) : {};
    for (const s of SYNCED) R[s] = R[s] || {};

    // deletions from both sides; forget markers older than 120 days
    const dead = { ...(R.dead || {}) }, old = Date.now() - 120 * 864e5;
    for (const [k, v] of Object.entries(this.map('dv.sync.dead'))) if (!(dead[k] >= v)) dead[k] = v;
    for (const k of Object.keys(dead)) if (dead[k] < old) delete dead[k];

    // newest copy of every record wins (a tie keeps this device's copy)
    const M = { albums: {}, tracks: {}, notes: {} }, fromR = { albums: [], tracks: [], notes: [] }, kill = { albums: [], tracks: [], notes: [] };
    for (const s of SYNCED) {
      for (const id of new Set([...Object.keys(L[s]), ...Object.keys(R[s])])) {
        const l = L[s][id], r = R[s][id], d = dead[s + ':' + id] || 0;
        const lm = l ? l._m || 0 : -1, rm = r ? r._m || 0 : -1;
        if (d && d >= Math.max(lm, rm)) { if (l) kill[s].push(id); continue; }
        if (l && lm >= rm) M[s][id] = l;
        else { M[s][id] = r; fromR[s].push(id); }
      }
    }
    // keep albums and their song lists consistent (two devices adding songs at once)
    for (const [id, t] of Object.entries(M.tracks)) {
      if (!M.albums[t.albumId]) { delete M.tracks[id]; if (L.tracks[id] && !kill.tracks.includes(id)) kill.tracks.push(id); fromR.tracks = fromR.tracks.filter(x => x !== id); }
    }
    for (const [id, a] of Object.entries(M.albums)) {
      const ids = (a.trackIds || []).filter(x => M.tracks[x]);
      const extra = Object.values(M.tracks).filter(t => t.albumId === id && !ids.includes(t.id)).sort((x, y) => (x.added || 0) - (y.added || 0)).map(t => t.id);
      if (extra.length || ids.length !== (a.trackIds || []).length) {
        M.albums[id] = { ...a, trackIds: [...ids, ...extra], _m: Date.now() };
        if (!fromR.albums.includes(id)) fromR.albums.push(id); // write the fixed list here too
      }
    }

    // 1. send up what only this device has
    const want = new Set(['manifest.json']);
    const up = [];
    for (const t of Object.values(M.tracks)) {
      const name = `a-${t.id}-${t.fv}`;
      want.add(name);
      if (!files.has(name) && have[t.id] === t.fv) up.push({ name, get: () => DB.get('blobs', t.id), label: t.name });
    }
    for (const a of Object.values(M.albums)) {
      if (!a.cv) continue;
      const name = `c-${a.id}-${a.cv}`;
      want.add(name);
      const lc = localCover.get(a.id);
      if (!files.has(name) && lc && coverVer(lc) === a.cv) up.push({ name, get: async () => lc, label: 'cover' });
    }
    let i = 0;
    for (const u of up) {
      i++;
      const blob = await u.get();
      if (!blob) continue;
      const songs = up.filter(x => x.label !== 'cover').length;
      await Drive.put(u.name, blob, null, f => this.status('busy', u.label === 'cover' ? 'Uploading covers…' : `Uploading ${i} of ${songs} songs · ${Math.round(f * 100)}%`));
    }
    const next = { v: 1, at: 0, albums: M.albums, tracks: M.tracks, notes: M.notes, dead };
    if (!mf || stableJSON({ ...R, at: 0 }) !== stableJSON(next)) {
      await Drive.put('manifest.json', new Blob([JSON.stringify({ ...next, at: Date.now() })], { type: 'application/json' }), mf && mf.id);
    }
    lsSet('dv.sync.dead', JSON.stringify(dead));

    // 2. bring down what the other device changed
    const openNote = view.name === 'notes' ? view.id : null;
    const playing = Engine.displayId();
    const wroteAlbums = [], wroteTracks = [], wroteNotes = [];
    for (const id of fromR.albums) {
      const a = { ...M.albums[id] }, cv = a.cv;
      delete a.cv;
      let cover = localCover.get(id) || null;
      if (coverVer(cover) !== cv) {
        const f = cv && files.get(`c-${id}-${cv}`);
        if (f) cover = await Drive.get(f.id); else if (!cv) cover = null;
      }
      a.cover = cover;
      wroteAlbums.push(a);
    }
    for (const id of fromR.tracks) { const t = { ...M.tracks[id] }; delete t.fv; wroteTracks.push(t); }
    for (const id of fromR.notes) if (id !== openNote) wroteNotes.push(M.notes[id]);
    if (wroteAlbums.length || wroteTracks.length || wroteNotes.length || SYNCED.some(s => kill[s].length)) {
      await DB.write(['albums', 'tracks', 'notes', 'blobs'], o => {
        wroteAlbums.forEach(a => o('albums').put(a));
        wroteTracks.forEach(t => o('tracks').put(t));
        wroteNotes.forEach(n => o('notes').put(n));
        kill.albums.forEach(id => o('albums').delete(id));
        kill.tracks.forEach(id => { o('tracks').delete(id); o('blobs').delete(id); delete have[id]; });
        kill.notes.forEach(id => { if (id !== openNote) o('notes').delete(id); });
      }, true);
    }
    lsSet('dv.sync.have', JSON.stringify(have));
    const changed = wroteAlbums.length + wroteTracks.length + wroteNotes.length + SYNCED.reduce((n, s) => n + kill[s].length, 0);
    if (changed) this.show(wroteAlbums, wroteTracks, wroteNotes, kill, openNote);
    const down = Object.values(M.tracks).filter(t => have[t.id] !== t.fv && files.has(`a-${t.id}-${t.fv}`) && t.id !== playing);
    let got = 0;
    for (const t of down) {
      this.status('busy', `Downloading ${got + 1} of ${down.length} songs · ${t.name}`);
      const blob = await Drive.get(files.get(`a-${t.id}-${t.fv}`).id);
      const typed = blob.type ? blob : new Blob([blob], { type: t.type || 'audio/mpeg' });
      await DB.write(['blobs'], o => o('blobs').put(typed, t.id), true);
      have[t.id] = t.fv;
      lsSet('dv.sync.have', JSON.stringify(have));
      Engine.cache.delete(t.id);
      got++;
    }

    // 3. tidy the Drive folder: old song versions, deleted songs, old covers
    for (const [name, f] of files) if (!want.has(name) && /^[ac]-/.test(name)) await Drive.del(f.id);

    if (got) { refreshStorage(); if (view.name === 'album' && !$$('dialog').some(d => d.open)) renderAlbum(); }
    if (got || wroteTracks.length) toast(`Synced from your other device${got ? ` · ${got} song${got === 1 ? '' : 's'} downloaded` : ''}`, 3500);
  },

  // put changes from the other device on screen
  show(wroteAlbums, wroteTracks, wroteNotes, kill, openNote) {
    const mem = (store, rec) => {
      const m = S[store], cur = m.get(rec.id);
      if (cur) { for (const k of Object.keys(cur)) if (!(k in rec)) delete cur[k]; Object.assign(cur, rec); } else m.set(rec.id, rec);
    };
    wroteAlbums.forEach(a => mem('albums', a));
    wroteTracks.forEach(t => mem('tracks', t));
    wroteNotes.forEach(n => mem('notes', n));
    kill.tracks.forEach(id => { if (S.tracks.has(id)) { S.tracks.delete(id); Engine.onTrackRemoved(id); } });
    kill.albums.forEach(id => { if (Engine.albumId === id) { Engine.stop(); Engine.cueId = null; Engine.albumId = null; } S.albums.delete(id); });
    kill.notes.forEach(id => { if (id !== openNote) S.notes.delete(id); });
    Media.dirty = true;
    Engine.refreshNext && Engine.refreshNext();
    if (!$$('dialog').some(d => d.open)) {
      if (view.name === 'notes' && view.id && S.notes.has(view.id)) Notes.renderList();
      else route();
    }
    UI.sync();
    refreshStorage();
  },

  /* ---------- the panel on the Demos page ---------- */
  panelHTML() {
    const st = this.setup();
    if (st === 'off') return `
      <p class="hint">Keep every song, cover and note the same on your phone and PC, automatically. It uses free space in your own Google Drive, in a hidden folder only this app can see.</p>
      <div class="move-btns">
        <button class="btn ghost" data-act="sync-setup">${I.upload} Set up on this PC</button>
        <button class="btn ghost" data-act="sync-link">Link with a code</button>
      </div>`;
    return `
      <p class="hint" id="syncStatus">${esc(this.statusText())}</p>
      <div class="move-btns">
        ${st === 'expired' ? `<button class="btn ghost" data-act="sync-setup">Connect again</button><button class="btn ghost" data-act="sync-link">Link with a code</button>`
          : `<button class="btn ghost" data-act="sync-now">Sync now</button><button class="btn ghost" data-act="sync-copy">Copy link code</button>`}
        <button class="btn ghost danger" data-act="sync-off">Disconnect</button>
      </div>`;
  },
  openSetup(mode) {
    const c = GAuth.cfg();
    $('#syncDlg').dataset.mode = mode;
    $('#sdCid').value = c.cid || '';
    $('#sdSec').value = c.sec || '';
    $('#sdCode').value = '';
    $('#sdRedirect').textContent = GAuth.redirect();
    $('#sdOrigin').textContent = location.origin;
    $('#syncDlg').showModal();
  },
  async connect() {
    const cid = $('#sdCid').value.trim(), sec = $('#sdSec').value.trim();
    if (!/\.apps\.googleusercontent\.com$/.test(cid) && !lsGet('dv.sync.ep', '')) { toast('That Client ID should end in .apps.googleusercontent.com', 5000); return; }
    if (!sec) { toast('Paste the Client secret too', 4000); return; }
    await GAuth.start(cid, sec);
  },
  link() {
    if (!GAuth.useCode($('#sdCode').value)) { toast("That code didn't work. Copy it again on the PC (Demos → Copy link code).", 6000); return; }
    $('#syncDlg').close();
    toast('Linked. Syncing…', 3000);
    render();
    this.soon(300);
  },
  async copyCode() {
    const code = GAuth.linkCode();
    try { await navigator.clipboard.writeText(code); toast('Link code copied. Send it to your phone, then open Demos there and tap Link with a code. Treat it like a password and delete the message after.', 9000); }
    catch { prompt('Copy this code and paste it on your phone:', code); }
  },
  off() {
    if (!confirm('Stop syncing on this device? Everything stays on this device and in your Google Drive.')) return;
    localStorage.removeItem('dv.sync');
    GAuth.at = null;
    render();
  },
};

/* ================= start ================= */
async function boot() {
  try {
    const [albums, tracks, notes] = await Promise.all([DB.all('albums'), DB.all('tracks'), DB.all('notes')]);
    albums.forEach(a => S.albums.set(a.id, a));
    tracks.forEach(t => S.tracks.set(t.id, t));
    notes.forEach(n => S.notes.set(n.id, n));
  } catch (e) {
    console.error(e);
    $('#view').innerHTML = `<section class="wrap"><div class="kicker">Storage blocked</div><h1>Can't save here</h1><p class="hint">This browser won't let the app keep files (private browsing?). Open it in a normal window.</p></section>`;
    return;
  }
  for (const a of S.albums.values()) a.trackIds = (a.trackIds || []).filter(id => S.tracks.has(id));
  // songs whose album is gone (e.g. saved by a closing dialog just as the album was deleted)
  const orphans = [...S.tracks.values()].filter(t => !S.albums.has(t.albumId)).map(t => t.id);
  if (orphans.length) {
    orphans.forEach(id => S.tracks.delete(id));
    DB.write(['tracks', 'blobs'], o => orphans.forEach(id => { o('tracks').delete(id); o('blobs').delete(id); })).catch(() => {});
  }
  try {
    const last = JSON.parse(lsGet('dv.last', 'null'));
    if (last && S.albums.has(last.albumId) && S.tracks.has(last.id)) { Engine.albumId = last.albumId; Engine.cueId = last.id; }
  } catch { /* ignore */ }
  const rootStyle = document.documentElement.style;
  rootStyle.setProperty('--thorns-down', thornTile(false));
  rootStyle.setProperty('--thorns-up', thornTile(true, 'demo-vault-player'));
  rootStyle.setProperty('--thorns-small', thornTile(false, 'demo-vault-divider'));
  rootStyle.setProperty('--thorns-glow', thornTile(false, 'demo-vault', true));
  rootStyle.setProperty('--blade-red', bladeImg({ fill: '#b8111b', stroke: '#f1e7e5', seed: 'red' }));
  rootStyle.setProperty('--blade-red-hi', bladeImg({ fill: '#e01f2b', stroke: '#ffffff', seed: 'red' }));
  rootStyle.setProperty('--blade-blk', bladeImg({ fill: '#070303', stroke: '#e01f2b', seed: 'blk', bottom: false }));
  rootStyle.setProperty('--blade-blk-hi', bladeImg({ fill: '#1c0507', stroke: '#ff3a44', seed: 'blk', bottom: false }));
  rootStyle.setProperty('--thorn-line', thornLine('#c4111b'));
  rootStyle.setProperty('--thorn-line-hi', thornLine('#ff3a44'));
  rootStyle.setProperty('--star', starClip(8, 0.52));
  rootStyle.setProperty('--diamond', diamondImg(false));
  rootStyle.setProperty('--vine-dim', vineTile('#4a3533', 'vine'));
  rootStyle.setProperty('--vine-red', vineTile('#ff3a44', 'vine'));
  rootStyle.setProperty('--diamond-hi', diamondImg(true));
  wrapRanges();
  UI.init();
  Blood.init();
  Media.init();
  bindGlobal();
  if (!location.hash) {
    const lastView = lsGet('dv.view', '');
    if (lastView && S.albums.has(lastView)) history.replaceState(null, '', '#/a/' + lastView);
  }
  route();
  setInterval(() => { Engine.tick(); UI.frame(); }, 100);
  GAuth.finish().then(() => { if (view.name === 'home') render(); Sync.init(); });
  for (const t of S.tracks.values()) if (!t.duration) Measure.add(t.id);
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    // Updates: the browser always asks for a fresh sw.js, and checks again
    // whenever the app comes back on screen (a phone app usually resumes
    // instead of reopening). When a new version takes over, the page reloads
    // itself, unless music is playing; then it waits until you pause.
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(reg => {
      const check = () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); };
      document.addEventListener('visibilitychange', check);
      setInterval(check, 30 * 60 * 1000);
    }).catch(() => {});
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloading) return;
      const go = () => { if (reloading) return; reloading = true; location.reload(); };
      if (!Engine.playing) { go(); return; }
      toast('Update ready: it loads when you pause', 5000);
      const wait = setInterval(() => { if (!Engine.playing) { clearInterval(wait); go(); } }, 1000);
    });
  }
}
/* ---------- load-up: glitch curtain ----------
   Static over two black halves, DV glitches in with DEMO VAULT under it, a red
   flash, blood hangs off the thorn edges, then the curtain splits open onto
   the app. Waits (max 0.7 s) for the Eater font so DV never shows in a
   fallback font; tap or any key skips it; "reduce motion" skips it entirely. */
(function intro() {
  const el = $('#boot');
  if (!el) return;
  const done = () => el.remove();
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { done(); return; }
  const root = document.documentElement.style;
  root.setProperty('--thorns-down', thornTile(false));
  root.setProperty('--thorns-up', thornTile(true, 'demo-vault-player'));
  let started = false;
  const start = () => {
    if (started) return;
    started = true;
    el.classList.remove('wait');
    setTimeout(done, 2200);
  };
  (document.fonts && document.fonts.load ? document.fonts.load('60px Eater') : Promise.resolve()).then(start, start);
  setTimeout(start, 700);
  const skip = () => { el.classList.add('skip'); setTimeout(done, 250); };
  el.addEventListener('pointerdown', skip, { once: true });
  addEventListener('keydown', skip, { once: true });
})();

boot();
