// Photos: compress in the browser, upload with progress, show through signed URLs.
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, MEDIA_BUCKET, PHOTO } from '../config.js';
import { sb, accessToken, AppError } from '../core/supa.js';
import { h, iconBtn } from '../core/ui.js';

// ===========================================================================
// 1. Compression
// ===========================================================================
const ACCEPT = /^image\/(jpeg|png|webp|gif|bmp|avif|heic|heif)$/i;
export const ACCEPT_ATTR = 'image/*';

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
const ext = (blob) => (blob.type === 'image/webp' ? 'webp' : 'jpg');
export const newPath = (folder, blob, suffix = '') => `${folder}/${crypto.randomUUID()}${suffix}.${ext(blob)}`;

/** Uploads one blob to a path in the media bucket. onProgress(0..1). */
export async function uploadBlob(path, blob, onProgress) {
  const token = await accessToken();
  if (!token) throw new AppError('Please log in again.');
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `${SUPABASE_URL}/storage/v1/object/${MEDIA_BUCKET}/${path.split('/').map(encodeURIComponent).join('/')}`);
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.setRequestHeader('apikey', SUPABASE_PUBLISHABLE_KEY);
    xhr.setRequestHeader('Content-Type', blob.type);
    xhr.setRequestHeader('cache-control', 'max-age=31536000');
    xhr.setRequestHeader('x-upsert', 'false');
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) { onProgress?.(1); resolve(path); }
      else {
        let msg = 'Upload failed.';
        try { const j = JSON.parse(xhr.responseText); msg = j.message || j.error || msg; } catch {}
        if (/size/i.test(msg)) msg = 'That photo is too large.';
        if (/security|policy|Unauthorized/i.test(msg)) msg = "You can't upload here.";
        reject(new AppError(msg));
      }
    };
    xhr.onerror = () => reject(new AppError('Upload failed. Check your connection and try again.'));
    xhr.ontimeout = () => reject(new AppError('Upload timed out. Please try again.'));
    xhr.timeout = 120_000;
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
      const thumbPath = path.replace(/\.(\w+)$/, '_t.$1');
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

/** Deletes files (best effort; never throws). */
export async function removeFiles(paths) {
  const list = (paths || []).filter(Boolean);
  if (!list.length) return;
  try { await sb.storage.from(MEDIA_BUCKET).remove(list); } catch (e) { console.warn('cleanup failed', e); }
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
async function flush() {
  const batch = queue; queue = new Map(); flushTimer = null;
  const paths = [...batch.keys()];
  for (let i = 0; i < paths.length; i += 100) {
    const chunk = paths.slice(i, i + 100);
    try {
      const { data, error } = await sb.storage.from(MEDIA_BUCKET).createSignedUrls(chunk, TTL);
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
      // Show the thumbnail first for big photos, then swap to the full one.
      if (!preferThumb && thumb && !signedCache.get(path)) {
        const t = await signedUrl(thumb);
        if (!img.src) img.src = t;
      }
      const url = await signedUrl(src);
      img.src = url;
    } catch {
      box.append(h('div', { class: 'media-err' }, 'Photo unavailable'));
    }
  };
  img.addEventListener('load', () => img.classList.add('loaded'));
  if (eager || !io) box._load(); else io.observe(box);
  return box;
}

/** Round avatar from a storage path (initial letter while loading / if none). */
export function avatar(profile, size = 40) {
  const name = profile?.display_name || '?';
  const el = h('span', { class: 'avatar', style: { '--s': `${size}px` }, 'aria-hidden': 'true' }, [...name.trim()][0]?.toUpperCase() || '♡');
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
  const close = () => { box.remove(); document.removeEventListener('keydown', onKey); prev?.focus?.(); };
  const onKey = (e) => e.key === 'Escape' && close();
  const box = h('div', { class: 'lightbox', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Photo', onclick: (e) => { if (e.target === box || e.target.classList.contains('media')) close(); } },
    iconBtn('close', 'Close photo', close),
    mediaImg({ ...photo, alt, eager: true, contain: true }));
  document.body.append(box);
  document.addEventListener('keydown', onKey);
  box.querySelector('.icon-btn').focus();
}

/** Opens the file picker. Resolves an array of Files (empty if cancelled). */
export function pickFiles({ multiple = false, capture } = {}) {
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', accept: ACCEPT_ATTR, multiple, style: { display: 'none' } });
    if (capture) input.setAttribute('capture', capture);
    input.addEventListener('change', () => { resolve([...input.files]); input.remove(); });
    input.addEventListener('cancel', () => { resolve([]); input.remove(); });
    document.body.append(input);
    input.click();
  });
}

