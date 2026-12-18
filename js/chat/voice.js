// Voice messages: microphone permission, recorder (with a live level → waveform)
// and a small player with waveform + play/pause.
import { h, icon, popover, toast } from '../core/ui.js';
import { permissionState, showBlocked } from '../storage/camera.js';
import { signedUrl } from '../storage/media.js';

export const MAX_SECONDS = 300;      // 5 minutes per voice message
const BARS = 40;

// ---------------------------------------------------------------------------
// Permission
// ---------------------------------------------------------------------------
/** Explains, then asks for the microphone. Resolves a MediaStream or null. */
export async function ensureMic(anchor) {
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    toast("Voice messages aren't supported in this browser.", { type: 'err' });
    return null;
  }
  const st = await permissionState('microphone');
  if (st === 'denied') { showBlocked(anchor, 'microphone'); return null; }
  if (st !== 'granted' && localStorage.getItem('olh-mic-ok') !== '1') {
    const yes = await new Promise((resolve) => {
      let answered = false;
      popover(anchor, (close) => h('div', { class: 'permission-card' },
        h('p', null, h('b', null, 'Send voice messages')),
        h('p', { class: 'muted small' }, 'To record, your browser will ask to use your microphone. It is only used while you record a message.'),
        h('div', { class: 'row' },
          h('button', { type: 'button', class: 'btn small', onclick: () => { answered = true; close(); resolve(false); } }, 'Not now'),
          h('button', { type: 'button', class: 'btn small primary', onclick: () => { answered = true; close(); resolve(true); } }, 'Continue'))),
      { label: 'Microphone permission', onClose: () => { if (!answered) resolve(false); } });
    });
    if (!yes) return null;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1, sampleRate: 24000 } });
    localStorage.setItem('olh-mic-ok', '1');
    return stream;
  } catch (e) {
    if (e.name === 'NotAllowedError' || e.name === 'SecurityError') showBlocked(anchor, 'microphone');
    else if (e.name === 'NotFoundError') toast('No microphone found on this device.', { type: 'err' });
    else toast("Couldn't start the microphone. Is another app using it?", { type: 'err' });
    return null;
  }
}

// ---------------------------------------------------------------------------
// Recorder
// ---------------------------------------------------------------------------
const TYPES = [['audio/webm;codecs=opus', 'webm'], ['audio/webm', 'webm'], ['audio/mp4', 'm4a'], ['audio/ogg;codecs=opus', 'ogg'], ['audio/aac', 'aac']];

export class Recorder {
  constructor(stream) {
    this.stream = stream;
    const t = TYPES.find(([m]) => MediaRecorder.isTypeSupported?.(m));
    this.mime = t?.[0] || '';
    this.ext = t?.[1] || 'webm';
    this.rec = new MediaRecorder(stream, { ...(this.mime ? { mimeType: this.mime } : {}), audioBitsPerSecond: 16000 });   // speech-quality Opus, mono: ~120 KB a minute
    this.chunks = [];
    this.levels = [];
    this.rec.ondataavailable = (e) => e.data.size && this.chunks.push(e.data);
    // Level meter for the waveform
    try {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      const src = this.ctx.createMediaStreamSource(stream);
      this.analyser = this.ctx.createAnalyser(); this.analyser.fftSize = 512;
      src.connect(this.analyser);
      this.buf = new Uint8Array(this.analyser.fftSize);
    } catch { this.analyser = null; }
  }
  start() {
    this.rec.start(250);
    this.t0 = performance.now();
    this.meter = setInterval(() => {
      if (!this.analyser) return;
      this.analyser.getByteTimeDomainData(this.buf);
      let sum = 0; for (const v of this.buf) { const x = (v - 128) / 128; sum += x * x; }
      this.levels.push(Math.sqrt(sum / this.buf.length));
    }, 80);
  }
  get seconds() { return this.t0 ? (performance.now() - this.t0) / 1000 : 0; }
  _cleanup() {
    clearInterval(this.meter);
    this.stream.getTracks().forEach(t => t.stop());
    this.ctx?.close?.().catch(() => {});
  }
  /** Stops and resolves { blob, duration, peaks, ext }. */
  stop() {
    const duration = Math.min(MAX_SECONDS, this.seconds);
    return new Promise((resolve) => {
      this.rec.onstop = () => {
        this._cleanup();
        const base = (this.rec.mimeType || this.mime || 'audio/webm').split(';')[0];
        resolve({ blob: new Blob(this.chunks, { type: base }), duration: Math.round(duration * 10) / 10, peaks: toPeaks(this.levels), ext: this.ext });
      };
      if (this.rec.state !== 'inactive') this.rec.stop(); else this.rec.onstop();
    });
  }
  cancel() { this.rec.onstop = null; try { if (this.rec.state !== 'inactive') this.rec.stop(); } catch {} this._cleanup(); }
}

/** Squeezes the level samples into BARS values between 4 and 100. */
function toPeaks(levels) {
  if (!levels.length) return Array(BARS).fill(20);
  const out = [];
  for (let i = 0; i < BARS; i++) {
    const a = Math.floor(i * levels.length / BARS), b = Math.max(a + 1, Math.floor((i + 1) * levels.length / BARS));
    out.push(Math.max(...levels.slice(a, b)));
  }
  const max = Math.max(...out, 0.02);
  return out.map(v => Math.max(4, Math.round((v / max) * 100)));
}

export const fmt = (s) => { s = Math.max(0, Math.round(s || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

// ---------------------------------------------------------------------------
// Player
// ---------------------------------------------------------------------------
let playing = null;   // only one voice note plays at a time
const SPEEDS = [1, 1.5, 2];
let speed = (() => { try { return Number(localStorage.getItem('orbi-voice-speed')) || 1; } catch { return 1; } })();

/** { path | localUrl, duration, peaks } → element */
export function voicePlayer({ path, localUrl, duration, peaks }) {
  const bars = (Array.isArray(peaks) && peaks.length ? peaks : Array(BARS).fill(30));
  const wave = h('div', { class: 'wave', role: 'slider', 'aria-label': 'Voice message position', 'aria-valuemin': '0', 'aria-valuemax': String(Math.round(duration || 0)), 'aria-valuenow': '0', tabindex: '0' },
    bars.map(v => { const i = h('i'); i.style.height = `${Math.max(12, v)}%`; return i; }));
  const time = h('span', { class: 'vtime' }, fmt(duration));
  const btn = h('button', { type: 'button', class: 'vplay', 'aria-label': 'Play voice message' }, icon('play'));
  const speedBtn = h('button', { type: 'button', class: 'vspeed', 'aria-label': `Playback speed ${speed}x` }, `${speed}x`);
  const el = h('div', { class: 'voice' }, btn, wave, time, speedBtn);
  speedBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    speed = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
    try { localStorage.setItem('orbi-voice-speed', String(speed)); } catch {}
    document.querySelectorAll('.vspeed').forEach(b => { b.textContent = `${speed}x`; b.setAttribute('aria-label', `Playback speed ${speed}x`); });
    if (audio) audio.playbackRate = speed;
    if (playing?._setRate) playing._setRate(speed);
  });
  el._setRate = (r) => { if (audio) audio.playbackRate = r; };
  let audio = null, url = localUrl || null, raf = 0;

  async function ensureAudio() {
    if (audio) return audio;
    if (!url) {
      // Download once as a file (works everywhere, and the app's cache keeps it).
      const signed = await signedUrl(path);
      const blob = await (await fetch(signed)).blob();
      url = URL.createObjectURL(blob);
    }
    audio = new Audio(url);
    audio.preload = 'auto';
    audio.addEventListener('ended', () => { stopUi(); draw(0); time.textContent = fmt(duration); });
    audio.addEventListener('pause', stopUi);
    return audio;
  }
  const total = () => (Number.isFinite(audio?.duration) && audio.duration > 0 ? audio.duration : duration || 1);
  function draw(frac) {
    const n = Math.round(frac * bars.length);
    [...wave.children].forEach((b, i) => b.classList.toggle('on', i < n));
    wave.setAttribute('aria-valuenow', String(Math.round(frac * total())));
  }
  function loop() {
    if (!audio || audio.paused) return;
    draw(Math.min(1, audio.currentTime / total()));
    time.textContent = fmt(audio.currentTime);
    raf = requestAnimationFrame(loop);
  }
  function stopUi() {
    cancelAnimationFrame(raf);
    btn.replaceChildren(icon('play')); btn.setAttribute('aria-label', 'Play voice message');
    if (playing === el) playing = null;
  }
  async function toggle() {
    try {
      const a = await ensureAudio();
      if (!a.paused) { a.pause(); return; }
      if (playing && playing !== el) playing._pause?.();
      playing = el;
      a.playbackRate = speed;
      await a.play();
      btn.replaceChildren(icon('pause')); btn.setAttribute('aria-label', 'Pause voice message');
      loop();
    } catch { toast("Couldn't play this voice message.", { type: 'err' }); }
  }
  el._pause = () => audio?.pause();
  btn.addEventListener('click', (e) => { e.stopPropagation(); toggle(); });
  wave.addEventListener('click', async (e) => {
    e.stopPropagation();
    const a = await ensureAudio();
    const r = wave.getBoundingClientRect();
    a.currentTime = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * total();
    draw(a.currentTime / total());
    if (a.paused) toggle();
  });
  wave.addEventListener('keydown', async (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const a = await ensureAudio();
    a.currentTime = Math.max(0, Math.min(total(), a.currentTime + (e.key === 'ArrowRight' ? 2 : -2)));
    draw(a.currentTime / total());
  });
  el._dispose = () => { audio?.pause(); if (url && !localUrl) URL.revokeObjectURL(url); };
  return el;
}
