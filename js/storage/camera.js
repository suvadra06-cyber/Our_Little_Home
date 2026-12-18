// Quick camera: opens the device camera inside the app.
// takePhoto() → Promise<File | null>. Explains the permission first, shows how to
// allow it if blocked, and falls back to the normal file picker when there is no camera.
import { h, icon, iconBtn, popover } from '../core/ui.js';
import { animate } from '../core/anim.js';
import { pickFiles } from './media.js';

/** 'granted' | 'denied' | 'prompt' (unknown counts as 'prompt'). */
export async function permissionState(name) {
  try { return (await navigator.permissions.query({ name })).state; } catch { return 'prompt'; }
}

export const HOW_TO_ALLOW = {
  camera: 'To allow it: tap the lock (or ⓘ) icon next to the web address → Permissions / Site settings → Camera → Allow, then try again. On iPhone: Settings → Safari → Camera → Allow.',
  microphone: 'To allow it: tap the lock (or ⓘ) icon next to the web address → Permissions / Site settings → Microphone → Allow, then try again. On iPhone: Settings → Safari → Microphone → Allow.',
};

/** Small pop-up that explains a blocked permission. */
export function showBlocked(anchor, kind) {
  return popover(anchor, (close) => h('div', { class: 'permission-card' },
    h('p', null, h('b', null, kind === 'camera' ? 'Camera is blocked' : 'Microphone is blocked')),
    h('p', { class: 'muted small' }, HOW_TO_ALLOW[kind]),
    h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn small primary', onclick: close }, 'OK'))), { label: 'Permission blocked' });
}

const hasCamera = () => !!navigator.mediaDevices?.getUserMedia && window.isSecureContext;

/**
 * opts.viewChoice: after taking a photo, choose View once / View twice / Keep in chat.
 * The choice is put on the File as file.views (1, 2 or 0). Photos from the gallery never get it.
 */
export function takePhoto(opts = {}) {
  if (!hasCamera()) return pickFiles({ capture: 'environment' }).then(f => f[0] || null);

  return new Promise((resolve) => {
    let stream = null, facing = 'environment', shot = null, done = false;
    const prevFocus = document.activeElement;
    const video = h('video', { playsInline: true, muted: true, autoplay: true, 'aria-label': 'Camera preview' });
    video.setAttribute('playsinline', '');
    const stage = h('div', { class: 'cam-stage' });
    const bottom = h('div', { class: 'cam-bottom' });
    const flipBtn = h('button', { type: 'button', class: 'cam-round', 'aria-label': 'Switch camera', hidden: true, onclick: flip }, icon('flip'));
    const top = h('div', { class: 'cam-top' }, iconBtn('close', 'Close camera', () => finish(null)), flipBtn);
    const root = h('div', { class: 'camera', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Camera' }, top, stage, bottom);
    document.body.append(root);
    animate(root, [{ opacity: 0 }, { opacity: 1 }], { duration: 180 });

    const onKey = (e) => { if (e.key === 'Escape') finish(null); };
    const onNav = () => finish(null);
    document.addEventListener('keydown', onKey);
    window.addEventListener('olh:navigate', onNav);

    const galleryBtn = () => h('button', { type: 'button', class: 'cam-round', 'aria-label': 'Choose from gallery', onclick: gallery }, icon('image'));

    function message(title, text, actions) {
      stage.replaceChildren(h('div', { class: 'cam-msg' },
        h('div', { class: 'em-ic', 'aria-hidden': 'true' }, icon('camera')),
        h('h2', { style: { margin: '0 0 6px', fontSize: '19px' } }, title), h('p', null, text), ...actions));
      bottom.replaceChildren();
      flipBtn.hidden = true;
    }

    async function begin() {
      const st = await permissionState('camera');
      if (st === 'granted') return start();
      if (st === 'denied') return blocked();
      message('Take a photo right here', 'To use the camera inside the app, your browser will ask for permission. Photos are only shared when you choose to post them.', [
        h('button', { type: 'button', class: 'btn primary', autofocus: true, onclick: start }, 'Allow camera'),
        h('button', { type: 'button', class: 'btn', onclick: gallery }, 'Choose from gallery')]);
      root.querySelector('[autofocus]')?.focus();
    }

    function blocked() {
      message('Camera is blocked', HOW_TO_ALLOW.camera, [
        h('button', { type: 'button', class: 'btn primary', onclick: start }, 'Try again'),
        h('button', { type: 'button', class: 'btn', onclick: gallery }, 'Choose from gallery')]);
    }

    async function start() {
      stopStream();
      stage.replaceChildren(h('div', { class: 'spinner', role: 'status', 'aria-label': 'Starting camera' }));
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: facing }, width: { ideal: 1920 }, height: { ideal: 1440 } }, audio: false });
        if (done) return stopStream();
        video.srcObject = stream;
        video.classList.toggle('mirror', facing === 'user');
        stage.replaceChildren(video);
        await video.play().catch(() => {});
        const cams = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput');
        flipBtn.hidden = cams.length < 2;
        const shutter = h('button', { type: 'button', class: 'shutter', 'aria-label': 'Take photo', onclick: capture });
        bottom.replaceChildren(galleryBtn(), shutter, h('span', { style: { width: '46px' }, 'aria-hidden': 'true' }));
        shutter.focus();
      } catch (e) {
        if (e.name === 'NotAllowedError' || e.name === 'SecurityError') blocked();
        else if (e.name === 'NotFoundError' || e.name === 'OverconstrainedError') {
          message('No camera found', "This device doesn't seem to have a camera we can use.", [h('button', { type: 'button', class: 'btn primary', onclick: gallery }, 'Choose from gallery')]);
        } else {
          message("Couldn't start the camera", 'It may be in use by another app. Close it and try again.', [
            h('button', { type: 'button', class: 'btn primary', onclick: start }, 'Try again'),
            h('button', { type: 'button', class: 'btn', onclick: gallery }, 'Choose from gallery')]);
        }
      }
    }

    function flip() { facing = facing === 'user' ? 'environment' : 'user'; start(); }

    function capture() {
      const w = video.videoWidth, hgt = video.videoHeight;
      if (!w || !hgt) return;
      // Freeze the frame instantly; the JPEG is made in the background.
      const c = document.createElement('canvas'); c.width = w; c.height = hgt;
      c.className = 'cam-shot'; c.setAttribute('role', 'img'); c.setAttribute('aria-label', 'Your photo');
      const ctx = c.getContext('2d');
      if (facing === 'user') { ctx.translate(w, 0); ctx.scale(-1, 1); }   // keep what you saw (mirror)
      ctx.drawImage(video, 0, 0, w, hgt);
      const blobReady = new Promise(r => c.toBlob(r, 'image/jpeg', 0.92));
      video.pause();
      stage.replaceChildren(c);
      animate(c, [{ opacity: .4, transform: 'scale(.98)' }, { opacity: 1, transform: 'none' }], { duration: 180 });
      flipBtn.hidden = true;
      let views = 0;
      const use = h('button', { type: 'button', class: 'btn primary' }, opts.viewChoice ? 'Send' : 'Use photo');
      use.onclick = async () => {
        use.disabled = true;
        const blob = await blobReady;
        if (!blob) { use.disabled = false; return; }
        shot = new File([blob], `camera-${Date.now()}.jpg`, { type: 'image/jpeg' });
        shot.views = views;
        finish(shot);
      };
      const retake = h('button', { type: 'button', class: 'btn', onclick: () => { shot = null; start(); } }, 'Retake');
      if (opts.viewChoice) {
        // 1 = view once · 2 = view twice · 0 = keep in chat (a normal photo)
        const choices = [[1, 'once', 'View once'], [2, 'twice', 'View twice'], [0, 'infinity', 'Keep in chat']];
        const seg = h('div', { class: 'view-choice', role: 'radiogroup', 'aria-label': 'How many times it can be opened' },
          choices.map(([n, ic, label]) => {
            const b = h('button', { type: 'button', role: 'radio', 'aria-checked': String(n === views), class: 'vc', dataset: { n } },
              n === 2 ? h('span', { class: 'vc-two', 'aria-hidden': 'true' }, '2') : icon(ic), h('span', null, label));
            b.onclick = () => { views = n; seg.querySelectorAll('.vc').forEach(x => x.setAttribute('aria-checked', String(Number(x.dataset.n) === n))); };
            return b;
          }));
        bottom.classList.add('with-choice');
        bottom.replaceChildren(seg, h('div', { class: 'cam-actions' }, retake, use));
      } else {
        bottom.replaceChildren(retake, use);
      }
      use.focus();
    }

    async function gallery() {
      const [f] = await pickFiles();
      if (f) finish(f);
    }

    function stopStream() { stream?.getTracks().forEach(t => t.stop()); stream = null; }

    async function finish(file) {
      if (done) return; done = true;
      stopStream();
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('olh:navigate', onNav);
      await animate(root, [{ opacity: 1 }, { opacity: 0 }], { duration: 150, fill: 'forwards' });
      root.remove();
      prevFocus?.focus?.();
      bottom.classList.remove('with-choice');
      resolve(file);
    }

    begin();
  });
}
