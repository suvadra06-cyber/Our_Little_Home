// Photos: compress in the browser, upload with progress, show through signed URLs.
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, MEDIA_BUCKET, PHOTO } from '../config.js';
import * as CONFIG from '../config.js';
import { sb, accessToken, AppError } from '../core/supa.js';
import { h, icon, iconBtn } from '../core/ui.js';

// ===========================================================================
// 1. Compression
// ===========================================================================
const ACCEPT = /^image\/(jpeg|png|webp|gif|bmp|avif|heic|heif)$/i;
export const ACCEPT_ATTR = 'image/*';
export const ACCEPT_MEDIA = 'image/*,video/mp4,video/webm,video/quicktime';
export const VIDEO_MAX_BYTES = 50 * 1024 * 1024;           // 50 MB (the storage limit per file)
export const isVideoFile = (f) => /^video\//i.test(f?.type || '') || /\.(mp4|webm|mov|m4v)$/i.test(f?.name || '');

async function decode(file) {
  if (!ACCEPT.test(file.type) && !/\.(jpe?g|png|webp|gif|bmp|avif|heic|heif)$/i.test(file.name || '')) {
    throw new AppError('Please choose a photo (JPG, PNG, WebP…).');
  }
  if (file.size > PHOTO.maxInputBytes) throw new AppError('That photo is too big (over 40 MB).');
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    // Fallback for browsers without createImageBitmap options
    const url = URL.createObjectURL(file);
    try {
      const img = new Image(); img.decoding = 'async'; img.src = url;
      await img.decode();
      return img;
    } catch {
      throw new AppError("This photo format isn't supported on this device. Try a JPG or PNG.");
    } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
  }
}

function draw(src, maxSide) {
  const sw = src.width || src.naturalWidth, sh = src.height || src.naturalHeight;
  const scale = Math.min(1, maxSide / Math.max(sw, sh));
  const w = Math.max(1, Math.round(sw * scale)), hgt = Math.max(1, Math.round(sh * scale));
  const c = document.createElement('canvas'); c.width = w; c.height = hgt;
  const ctx = c.getContext('2d', { alpha: false });
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, hgt);     // flatten transparency
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, w, hgt);
  return c;
}

const toBlob = (canvas, type, quality) => new Promise((res) => canvas.toBlob(res, type, quality));

/** Encodes as WebP near the byte target (JPEG if the browser can't make WebP). */
async function encode(canvas, targetBytes) {
  let type = 'image/webp';
  let quality = 0.86, blob = await toBlob(canvas, type, quality);
  if (!blob || blob.type !== 'image/webp') { type = 'image/jpeg'; blob = await toBlob(canvas, type, quality); }
  while (blob && blob.size > targetBytes && quality > 0.5) {
    quality -= 0.08;
    blob = await toBlob(canvas, type, quality);
  }
  if (!blob) throw new AppError('Could not process this photo.');
  return blob;
}

/**
 * Makes { full, thumb, blur, width, height } from a picked file.
 * full ≈ 1600px / ~300 KB WebP, thumb ≈ 480px, blur = tiny data URL placeholder.
 */
export async function compressPhoto(file, { maxSide = PHOTO.maxSide, targetBytes = PHOTO.targetBytes } = {}) {
  const src = await decode(file);
  const big = draw(src, maxSide);
  const full = await encode(big, targetBytes);
  const thumb = await encode(draw(big, PHOTO.thumbSide), 45_000);
  const tiny = draw(big, 20);
  const blur = tiny.toDataURL('image/jpeg', 0.5);
  src.close?.();
  return { full, thumb, blur, width: big.width, height: big.height };
}

// ===========================================================================
// 2. Upload (XHR so we can report progress)
// ===========================================================================
const VIDEO_EXT = { 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'video/x-m4v': 'mp4' };
const AUDIO_EXT = { webm: 'webm', ogg: 'ogg', mp4: 'm4a', aac: 'aac', mpeg: 'mp3' };
const ext = (blob) => {
  const t = (blob.type || '').split(';')[0];
  if (t === 'image/webp') return 'webp';
  if (VIDEO_EXT[t]) return VIDEO_EXT[t];
  if (/^video\//.test(t)) return 'mp4';
  if (/^audio\//.test(t)) return AUDIO_EXT[t.split('/')[1]] || 'webm';
  return 'jpg';
};
// ---- Where a new file goes: Supabase Storage, or Cloudflare R2 (paths start with "r2/") ----
const R2_URL = (CONFIG.R2_WORKER_URL || '').replace(/\/+$/, '');
const useR2 = (blob) => !!R2_URL && (CONFIG.R2_USE === 'all' || /^(video|audio)\//.test(blob?.type || ''));
export const isR2 = (path) => typeof path === 'string' && path.startsWith('r2/');
export const newPath = (folder, blob, suffix = '') => `${useR2(blob) ? 'r2/' : ''}${folder}/${crypto.randomUUID()}${suffix}.${ext(blob)}`;
/** Same storage as another file (thumbnails and posters sit next to their photo or video). */
const sibling = (path, suffix, blob) => path.replace(/\.(\w+)$/, `${suffix}.${ext(blob)}`);

/** Uploads one blob to a path in the media bucket. onProgress(0..1). */
export async function uploadBlob(path, blob, onProgress) {
  const token = await accessToken();
  if (!token) throw new AppError('Please log in again.');
  if (isR2(path) && !R2_URL) throw new AppError('Extra storage is not set up.');
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
    if (isR2(path)) {
      xhr.open('PUT', `${R2_URL}/o/${enc(path.slice(3))}`);
      xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      xhr.setRequestHeader('Content-Type', blob.type);
    } else {
      xhr.open('POST', `${SUPABASE_URL}/storage/v1/object/${MEDIA_BUCKET}/${enc(path)}`);
      xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      xhr.setRequestHeader('apikey', SUPABASE_PUBLISHABLE_KEY);
      xhr.setRequestHeader('Content-Type', blob.type);
      xhr.setRequestHeader('cache-control', 'max-age=31536000');
      xhr.setRequestHeader('x-upsert', 'false');
    }
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) { onProgress?.(1); resolve(path); }
      else {
        let msg = 'Upload failed.';
        try { const j = JSON.parse(xhr.responseText); msg = j.message || j.error || msg; } catch {}
        if (/size|too large|exceeded/i.test(msg)) msg = /^video\//.test(blob.type) ? 'That video is too large (50 MB at most).' : 'That photo is too large.';
        if (/mime|type/i.test(msg) && !/size/i.test(msg)) msg = "This file type can't be uploaded here.";
        if (/security|policy|Unauthorized/i.test(msg)) msg = "You can't upload here.";
        reject(new AppError(msg));
      }
    };
    xhr.onerror = () => reject(new AppError('Upload failed. Check your connection and try again.'));
    xhr.ontimeout = () => reject(new AppError('Upload timed out. Please try again.'));
    xhr.timeout = /^video\//.test(blob.type) ? 600_000 : 120_000;
    xhr.send(blob);
  });
}

/**
 * Compresses and uploads photos (full + thumbnail) into `folder`.
 * onProgress(fraction 0..1, label). Returns [{ path, thumb_path, blur, width, height }].
 * If anything fails, files already uploaded are removed again.
 */
export async function uploadPhotos(files, folder, onProgress = () => {}) {
  const prepared = [];
  for (let i = 0; i < files.length; i++) {
    onProgress((i / files.length) * 0.25, `Preparing photo ${i + 1} of ${files.length}…`);
    prepared.push(await compressPhoto(files[i]));
  }
  const total = prepared.reduce((n, p) => n + p.full.size + p.thumb.size, 0) || 1;
  let done = 0;
  const results = [], uploaded = [];
  try {
    for (let i = 0; i < prepared.length; i++) {
      const p = prepared[i];
      const path = newPath(folder, p.full);
      const thumbPath = sibling(path, '_t', p.thumb);
      onProgress(0.25 + (done / total) * 0.75, `Uploading ${i + 1} of ${prepared.length}…`);
      await uploadBlob(path, p.full, (f) => onProgress(0.25 + ((done + f * p.full.size) / total) * 0.75, `Uploading ${i + 1} of ${prepared.length}…`));
      uploaded.push(path); done += p.full.size;
      await uploadBlob(thumbPath, p.thumb);
      uploaded.push(thumbPath); done += p.thumb.size;
      results.push({ path, thumb_path: thumbPath, blur: p.blur, width: p.width, height: p.height });
    }
  } catch (e) {
    removeFiles(uploaded);
    throw e;
  }
  onProgress(1, 'Done');
  return results;
}

// ---- Videos (posts and reels) ---------------------------------------------
/** Reads size, length and a poster frame from a video file (poster may be null if the browser can't decode it). */
export async function probeVideo(file) {
  const url = URL.createObjectURL(file);
  const v = document.createElement('video');
  v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url;
  try {
    await new Promise((res, rej) => { v.onloadedmetadata = res; v.onerror = () => rej(new Error('decode')); setTimeout(() => rej(new Error('timeout')), 15000); });
    const duration = Number.isFinite(v.duration) ? v.duration : null;
    let width = v.videoWidth || 1080, height = v.videoHeight || 1920, poster = null, blur = null;
    try {
      v.currentTime = Math.min(0.2, (duration || 1) / 3);
      await new Promise((res, rej) => { v.onseeked = res; setTimeout(() => rej(new Error('seek')), 8000); });
      const c = draw(v, 720);
      poster = await encode(c, 90_000);
      blur = draw(c, 20).toDataURL('image/jpeg', 0.5);
    } catch { /* no poster: the player shows a plain tile until it loads */ }
    return { duration, width, height, poster, blur };
  } catch {
    throw new AppError("This video can't be read on this device. Try an MP4 file.");
  } finally { v.removeAttribute('src'); v.load(); URL.revokeObjectURL(url); }
}

/** Uploads one video (+ poster) into `folder`. Returns the media item for create_post. */
export async function uploadVideo(file, folder, onProgress = () => {}) {
  if (file.size > VIDEO_MAX_BYTES) throw new AppError('That video is too large (50 MB at most). Try a shorter clip.');
  onProgress(0.02, 'Preparing video…');
  const info = await probeVideo(file);
  const type = file.type || (/\.mov$/i.test(file.name) ? 'video/quicktime' : 'video/mp4');
  const blob = file.type ? file : new Blob([file], { type });
  const path = newPath(folder, blob);
  const posterPath = info.poster ? sibling(path, '_p', info.poster) : null;
  const done = [];
  try {
    await uploadBlob(path, blob, (f) => onProgress(0.05 + f * 0.9, 'Uploading video…'));
    done.push(path);
    if (posterPath) { await uploadBlob(posterPath, info.poster); done.push(posterPath); }
  } catch (e) { removeFiles(done); throw e; }
  onProgress(1, 'Done');
  return { path, thumb_path: posterPath, poster_path: posterPath, blur: info.blur, width: info.width, height: info.height,
           media_type: 'video', duration: info.duration ? Math.round(info.duration * 10) / 10 : null };
}

/** Deletes files (best effort; never throws). */
export async function removeFiles(paths) {
  const list = (paths || []).filter(Boolean);
  if (!list.length) return;
  const r2 = list.filter(isR2), local = list.filter(p => !isR2(p));
  try { if (local.length) await sb.storage.from(MEDIA_BUCKET).remove(local); } catch (e) { console.warn('cleanup failed', e); }
  if (r2.length && R2_URL) {
    try {
      const token = await accessToken();
      await fetch(`${R2_URL}/delete`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ keys: r2.map(p => p.slice(3)) }) });
    } catch (e) { console.warn('cleanup failed', e); }
  }
  list.forEach(p => signedCache.delete(p));
}

// ===========================================================================
// 3. Signed URLs (batched + cached for ~55 minutes)
// ===========================================================================
const TTL = 3600;                       // seconds a signed URL is valid
const signedCache = new Map();          // path -> { url, exp }
const SS_KEY = 'olh-signed';
try {
  const saved = JSON.parse(sessionStorage.getItem(SS_KEY) || '{}');
  for (const [k, v] of Object.entries(saved)) if (v.exp > Date.now() + 60_000) signedCache.set(k, v);
} catch {}
let persistTimer;
function persist() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    try {
      const obj = {}; let n = 0;
      for (const [k, v] of signedCache) { if (v.exp > Date.now() + 60_000 && n++ < 600) obj[k] = v; }
      sessionStorage.setItem(SS_KEY, JSON.stringify(obj));
    } catch {}
  }, 500);
}

let queue = new Map();                  // path -> [resolve, reject][]
let flushTimer;
/** Signed addresses for files on R2, from the Worker (it checks my login and the same folder rules). */
async function signR2(chunk) {
  if (!R2_URL) return { data: chunk.map(p => ({ path: p, error: 'Extra storage is not set up' })) };
  const token = await accessToken();
  const res = await fetch(`${R2_URL}/sign`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ keys: chunk.map(p => p.slice(3)), ttl: TTL }) });
  if (!res.ok) throw new Error(`R2 ${res.status}`);
  const { urls = {} } = await res.json();
  return { data: chunk.map(p => ({ path: p, signedUrl: urls[p.slice(3)] || null, error: urls[p.slice(3)] ? null : 'not found' })) };
}

async function flush() {
  const batch = queue; queue = new Map(); flushTimer = null;
  const all = [...batch.keys()];
  const groups = [all.filter(p => !isR2(p)), all.filter(isR2)];
  for (const paths of groups) for (let i = 0; i < paths.length; i += 100) {
    const chunk = paths.slice(i, i + 100);
    try {
      const { data, error } = isR2(chunk[0]) ? await signR2(chunk) : await sb.storage.from(MEDIA_BUCKET).createSignedUrls(chunk, TTL);
      if (error) throw error;
      const byPath = new Map((data || []).map(d => [d.path, d]));
      for (const p of chunk) {
        const d = byPath.get(p);
        if (d?.signedUrl) {
          const entry = { url: d.signedUrl, exp: Date.now() + (TTL - 300) * 1000 };
          signedCache.set(p, entry);
          batch.get(p).forEach(([res]) => res(entry.url));
        } else batch.get(p).forEach(([, rej]) => rej(new Error(d?.error || 'not found')));
      }
    } catch (e) {
      chunk.forEach(p => batch.get(p).forEach(([, rej]) => rej(e)));
    }
  }
  persist();
}

/** Resolves a signed URL for a storage path (requests are batched). */
export function signedUrl(path) {
  if (!path) return Promise.reject(new Error('no path'));
  const hit = signedCache.get(path);
  if (hit && hit.exp > Date.now()) return Promise.resolve(hit.url);
  return new Promise((res, rej) => {
    if (!queue.has(path)) queue.set(path, []);
    queue.get(path).push([res, rej]);
    if (!flushTimer) flushTimer = setTimeout(flush, 25);
  });
}

// ===========================================================================
// 4. Image elements (blur placeholder + lazy loading)
// ===========================================================================
const io = 'IntersectionObserver' in window
  ? new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) { io.unobserve(e.target); e.target._load?.(); }
    }, { rootMargin: '600px 0px' })
  : null;
// Full-size photos load only when they are (almost) on screen, and when the browser is idle,
// so scrolling stays smooth: the small thumbnail is shown until then.
const idle = window.requestIdleCallback ? (fn) => requestIdleCallback(fn, { timeout: 400 }) : (fn) => setTimeout(fn, 60);
const fullIo = 'IntersectionObserver' in window
  ? new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) { fullIo.unobserve(e.target); const f = e.target._full; e.target._full = null; if (f) idle(f); }
    }, { rootMargin: '120px 0px' })
  : null;

/**
 * <div class="media"> with a blurred placeholder that fades into the real photo.
 * opts: { path, thumb, blur, alt, ratio, eager, contain, preferThumb }
 */
export function mediaImg({ path, thumb, blur, alt = '', ratio, eager = false, contain = false, preferThumb = false, cls = '' }) {
  const box = h('div', { class: `media ${contain ? 'contain' : ''} ${cls}` });
  if (ratio) box.style.setProperty('--ar', ratio);
  if (blur && blur.startsWith('data:image/')) box.append(h('img', { class: 'ph', src: blur, alt: '', 'aria-hidden': 'true' }));
  const img = h('img', { class: 'real', alt, decoding: 'async', draggable: false });
  box.append(img);
  const src = preferThumb ? (thumb || path) : path;
  box._load = async () => {
    try {
      // Show the small thumbnail first, then swap to the full photo once it is on screen.
      if (!preferThumb && thumb && !signedCache.get(path)) {
        const t = await signedUrl(thumb);
        if (!img.src) img.src = t;
        if (!eager && fullIo) {
          box._full = async () => {
            try {
              const url = await signedUrl(src);
              const pre = new Image(); pre.decoding = 'async'; pre.src = url;
              await pre.decode().catch(() => {});
              img.src = url;
            } catch {}
          };
          fullIo.observe(box);
          return;
        }
      }
      const url = await signedUrl(src);
      img.src = url;
    } catch (e) {
      console.warn('[photo]', src, e?.message || e);
      if (box.querySelector('.media-err')) return;
      const err = h('div', { class: 'media-err', role: 'status' }, h('span', null, "Couldn't load this photo"),
        h('button', { type: 'button', class: 'btn small soft', onclick: (ev) => { ev.stopPropagation(); err.remove(); signedCache.delete(src); signedCache.delete(thumb); box._load(); } }, 'Retry'));
      box.append(err);
    }
  };
  img.addEventListener('load', () => img.classList.add('loaded'));
  if (eager || !io) box._load(); else io.observe(box);
  return box;
}

/** Plays videos only while they are on screen (one at a time). */
const playing = new Set();
const vio = 'IntersectionObserver' in window ? new IntersectionObserver((entries) => {
  for (const e of entries) {
    const v = e.target;
    if (e.isIntersecting && e.intersectionRatio >= 0.6) { if (!v._paused && !document.documentElement.classList.contains('no-autoplay')) v.play?.().catch(() => {}); }
    else v.pause?.();
  }
}, { threshold: [0, 0.6] }) : null;

/**
 * Video tile/player with poster, muted autoplay while visible, tap to (un)mute.
 * opts: { path, poster, blur, ratio, alt, controls, cls, loop }
 */
export function mediaVideo({ path, poster, blur, ratio, alt = 'Video', cls = '', controls = false, loop = true }) {
  const box = h('div', { class: `media video ${cls}` });
  if (ratio) box.style.setProperty('--ar', ratio);
  if (blur && blur.startsWith('data:image/')) box.append(h('img', { class: 'ph', src: blur, alt: '', 'aria-hidden': 'true' }));
  const v = h('video', { class: 'real', muted: true, playsInline: true, loop, preload: 'none', 'aria-label': alt, controls });
  v.setAttribute('playsinline', ''); v.setAttribute('muted', '');
  const sound = h('button', { type: 'button', class: 'vid-sound', 'aria-label': 'Turn sound on', 'aria-pressed': 'false' }, icon('volumeOff'));
  const playIc = h('span', { class: 'vid-play', 'aria-hidden': 'true' }, icon('play'));
  box.append(v, playIc, sound);
  sound.onclick = (e) => {
    e.stopPropagation();
    v.muted = !v.muted;
    sound.setAttribute('aria-pressed', String(!v.muted));
    sound.setAttribute('aria-label', v.muted ? 'Turn sound on' : 'Turn sound off');
    sound.replaceChildren(icon(v.muted ? 'volumeOff' : 'volume'));
  };
  v.addEventListener('playing', () => { box.classList.add('is-playing'); playing.forEach(o => o !== v && o.pause()); playing.add(v); });
  v.addEventListener('pause', () => { box.classList.remove('is-playing'); playing.delete(v); });
  v.addEventListener('loadeddata', () => v.classList.add('loaded'));
  box.addEventListener('click', (e) => {
    if (e.target.closest('.vid-sound')) return;
    if (v.paused) { v._paused = false; v.play().catch(() => {}); } else { v._paused = true; v.pause(); }
  });
  box._load = async () => {
    try {
      if (poster) { try { v.poster = await signedUrl(poster); } catch {} }
      v.src = await signedUrl(path);
      v.preload = 'metadata';
      vio?.observe(v);
    } catch {
      box.append(h('div', { class: 'media-err' }, h('span', null, "Couldn't load this video"),
        h('button', { type: 'button', class: 'btn small soft', onclick: (ev) => { ev.stopPropagation(); ev.target.parentNode.remove(); signedCache.delete(path); box._load(); } }, 'Retry')));
    }
  };
  if (io) io.observe(box); else box._load();
  return box;
}

/** Round avatar from a storage path (initial letter while loading / if none). */
export function avatar(profile, size = 40) {
  const name = profile?.display_name || '?';
  const el = h('span', { class: 'avatar', style: { '--s': `${size}px` }, 'aria-hidden': 'true' }, [...name.trim()][0]?.toUpperCase() || '?');
  el.style.setProperty('--s', `${size}px`);
  if (profile?.avatar_path) {
    signedUrl(profile.avatar_path).then((u) => {
      const img = h('img', { src: u, alt: '', decoding: 'async', loading: 'lazy' });
      img.onerror = () => img.remove();
      el.append(img);
    }).catch(() => {});
  }
  return el;
}

/** Full-screen photo viewer. */
export function lightbox(photo, alt = '') {
  const prev = document.activeElement;
  const close = () => { box.remove(); document.removeEventListener('keydown', onKey); window.removeEventListener('olh:navigate', close); prev?.focus?.(); };
  window.addEventListener('olh:navigate', close);
  const onKey = (e) => e.key === 'Escape' && close();
  const box = h('div', { class: 'lightbox', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Photo', onclick: (e) => { if (e.target === box || e.target.classList.contains('media')) close(); } },
    iconBtn('close', 'Close photo', close),
    mediaImg({ ...photo, alt, eager: true, contain: true }));
  document.body.append(box);
  document.addEventListener('keydown', onKey);
  box.querySelector('.icon-btn').focus();
}

/** Opens the file picker. Resolves an array of Files (empty if cancelled). */
export function pickFiles({ multiple = false, capture, accept = ACCEPT_ATTR } = {}) {
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', accept, multiple, style: { display: 'none' } });
    if (capture) input.setAttribute('capture', capture);
    input.addEventListener('change', () => { resolve([...input.files]); input.remove(); });
    input.addEventListener('cancel', () => { resolve([]); input.remove(); });
    document.body.append(input);
    input.click();
  });
}

