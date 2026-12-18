// Web push: notifications that arrive even when the app is closed.
// Needs: VAPID_PUBLIC_KEY in js/config.js and the "send-push" Edge Function (see README).
import { sb, q } from '../core/supa.js';
import { state } from '../core/store.js';
import { VAPID_PUBLIC_KEY } from '../config.js';
import { AppError } from '../core/supa.js';

export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
export const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

function keyBytes(b64) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function registration() {
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) throw new AppError('The app isn’t fully installed yet. Reload the page and try again.');
  return reg;
}

/** 'on' | 'off' | 'blocked' | 'unsupported' | 'not-configured' */
export async function pushState() {
  if (!pushSupported()) return 'unsupported';
  if (!VAPID_PUBLIC_KEY) return 'not-configured';
  if (Notification.permission === 'denied') return 'blocked';
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    return sub && Notification.permission === 'granted' ? 'on' : 'off';
  } catch { return 'off'; }
}

async function save(sub) {
  const j = sub.toJSON();
  await q(() => sb.from('push_subscriptions').upsert({
    user_id: state.me.id, endpoint: sub.endpoint,
    p256dh: j.keys?.p256dh || b64(sub.getKey('p256dh')), auth: j.keys?.auth || b64(sub.getKey('auth')),
    user_agent: navigator.userAgent.slice(0, 300),
  }, { onConflict: 'endpoint' }));
}

export async function enablePush() {
  if (!pushSupported()) throw new AppError('This browser can’t receive push notifications.');
  if (!VAPID_PUBLIC_KEY) throw new AppError('Push isn’t set up yet (VAPID key missing in config.js).');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new AppError('Notifications were not allowed. You can allow them in your browser’s site settings.');
  const reg = await registration();
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(VAPID_PUBLIC_KEY) });
  await save(sub);
  try { localStorage.setItem('orbi-push', 'on'); localStorage.setItem('olh-browser-notify', 'on'); } catch {}
}

export async function disablePush() {
  try {
    const reg = await registration();
    const sub = await reg.pushManager.getSubscription();
    if (sub) {
      await q(() => sb.from('push_subscriptions').delete().eq('endpoint', sub.endpoint)).catch(() => {});
      await sub.unsubscribe();
    }
  } finally { try { localStorage.setItem('orbi-push', 'off'); } catch {} }
}

/** At start-up: keep this device's subscription saved for the signed-in account. */
export async function resyncPush() {
  if (!pushSupported() || !VAPID_PUBLIC_KEY || Notification.permission !== 'granted') return;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (sub) await save(sub);
  } catch { /* best effort */ }
}
