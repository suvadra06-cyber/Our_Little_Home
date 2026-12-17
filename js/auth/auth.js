// Login, sign-up, forgot-password and reset-password screens.
import { sb, friendlyError } from '../core/supa.js';
import { h, mount, icon } from '../core/ui.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const FLOATERS = ['💖', '✨', '♡', '🌸', '🥰', '💕'];

/** Romantic background + frosted card. Returns the card element. */
export function authShell(root) {
  const floaters = h('div', { class: 'floaters', 'aria-hidden': 'true' });
  const n = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 16;
  for (let i = 0; i < n; i++) {
    const s = h('span', null, FLOATERS[i % FLOATERS.length]);
    s.style.left = `${Math.random() * 100}%`;
    s.style.setProperty('--fs', `${16 + Math.random() * 18}px`);
    s.style.setProperty('--dur', `${11 + Math.random() * 10}s`);
    s.style.setProperty('--delay', `${-Math.random() * 20}s`);
    s.style.setProperty('--dx', `${(Math.random() - 0.5) * 120}px`);
    floaters.append(s);
  }
  const card = h('section', { class: 'glass' });
  mount(root, h('div', { class: 'auth' },
    h('div', { class: 'orb o1' }), h('div', { class: 'orb o2' }), h('div', { class: 'orb o3' }),
    floaters, card));
  return card;
}

function brand(card, tagline) {
  card.append(
    h('div', { class: 'heart-badge', 'aria-hidden': 'true' }, '💖'),
    h('h1', { class: 'app-name' }, 'Our Little Home'),
    h('p', { class: 'tagline' }, tagline));
}

function field(label, input, errId) {
  input.id ||= `f-${Math.random().toString(36).slice(2, 8)}`;
  if (errId) input.setAttribute('aria-describedby', errId);
  return h('div', { class: 'field' }, h('label', { for: input.id }, label), input,
    errId ? h('div', { class: 'field-error', id: errId, 'aria-live': 'polite' }) : null);
}

function passwordInput(opts) {
  const input = h('input', { class: 'input', type: 'password', required: true, minLength: 8, maxLength: 72, ...opts });
  const toggle = h('button', { type: 'button', class: 'icon-btn pw-toggle', 'aria-label': 'Show password', 'aria-pressed': 'false' }, icon('eye'));
  toggle.onclick = () => {
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    toggle.setAttribute('aria-pressed', String(show));
    toggle.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    toggle.replaceChildren(icon(show ? 'eyeOff' : 'eye'));
  };
  return { input, wrap: h('div', { class: 'pw-wrap' }, input, toggle) };
}

function message(card) {
  const box = h('div', { class: 'form-msg', role: 'alert', hidden: true });
  card.append(box);
  return {
    err(t) { box.hidden = false; box.className = 'form-msg err'; box.textContent = t; },
    ok(t) { box.hidden = false; box.className = 'form-msg ok'; box.textContent = t; },
    clear() { box.hidden = true; },
  };
}

function submitBtn(label) {
  return h('button', { type: 'submit', class: 'btn primary block glow-btn' }, label);
}
async function withBusy(btn, fn) {
  const label = btn.textContent;
  btn.disabled = true; btn.replaceChildren(h('span', { class: 'spinner', 'aria-hidden': 'true' }), ' Please wait…');
  try { await fn(); } finally { if (btn.isConnected) { btn.disabled = false; btn.textContent = label; } }
}

/** mode: 'login' | 'signup' | 'forgot' | 'reset' | 'check-email' */
export function renderAuth(root, mode = 'login', extra = {}) {
  const card = authShell(root);
  const show = (m, x) => renderAuth(root, m, x);

  if (mode === 'login') {
    brand(card, 'Welcome back, love 💕');
    const msg = message(card);
    if (extra.notice) msg.ok(extra.notice);
    if (extra.error) msg.err(extra.error);
    const email = h('input', { class: 'input', type: 'email', autocomplete: 'email', required: true, maxLength: 254, inputMode: 'email', value: extra.email || '' });
    const pw = passwordInput({ autocomplete: 'current-password', minLength: 6 });
    const btn = submitBtn('Log in');
    card.append(h('form', {
      noValidate: true,
      onsubmit: async (e) => {
        e.preventDefault(); msg.clear();
        if (!EMAIL_RE.test(email.value.trim())) { msg.err('Please enter a valid email.'); email.focus(); return; }
        if (!pw.input.value) { msg.err('Please enter your password.'); pw.input.focus(); return; }
        await withBusy(btn, async () => {
          const { error } = await sb.auth.signInWithPassword({ email: email.value.trim(), password: pw.input.value });
          if (error) msg.err(friendlyError(error));
          // success → app.js reacts to the SIGNED_IN event
        });
      },
    },
      field('Email', email),
      h('div', { class: 'field' }, h('label', { for: (pw.input.id = 'login-pw') }, 'Password'), pw.wrap),
      btn,
      h('div', { class: 'auth-links' },
        h('button', { type: 'button', class: 'linklike', onclick: () => show('forgot', { email: email.value }) }, 'Forgot password?'),
        h('button', { type: 'button', class: 'linklike', onclick: () => show('signup', { email: email.value }) }, 'Create account ✨'))));
    (email.value ? pw.input : email).focus();
  }

  else if (mode === 'signup') {
    brand(card, 'Make yourself at home 🌸');
    const msg = message(card);
    const name = h('input', { class: 'input', autocomplete: 'nickname', required: true, maxLength: 40, placeholder: 'What should we call you?' });
    const email = h('input', { class: 'input', type: 'email', autocomplete: 'email', required: true, maxLength: 254, inputMode: 'email', value: extra.email || '' });
    const pw = passwordInput({ autocomplete: 'new-password' });
    const pw2 = passwordInput({ autocomplete: 'new-password' });
    const btn = submitBtn('Create account');
    card.append(h('form', {
      noValidate: true,
      onsubmit: async (e) => {
        e.preventDefault(); msg.clear();
        const n = name.value.trim();
        if (!n) { msg.err('Please tell us your name.'); name.focus(); return; }
        if (!EMAIL_RE.test(email.value.trim())) { msg.err('Please enter a valid email.'); email.focus(); return; }
        if (pw.input.value.length < 8) { msg.err('Your password needs at least 8 characters.'); pw.input.focus(); return; }
        if (pw.input.value !== pw2.input.value) { msg.err("The two passwords don't match."); pw2.input.focus(); return; }
        await withBusy(btn, async () => {
          const { data, error } = await sb.auth.signUp({
            email: email.value.trim(), password: pw.input.value,
            options: { data: { display_name: n }, emailRedirectTo: appBaseUrl() },
          });
          if (error) return msg.err(friendlyError(error));
          // With "Confirm email" on, there is no session yet.
          if (!data.session) show('check-email', { email: email.value.trim() });
        });
      },
    },
      field('Your name', name),
      field('Email', email),
      h('div', { class: 'field' }, h('label', { for: (pw.input.id = 'su-pw') }, 'Password (8+ characters)'), pw.wrap),
      h('div', { class: 'field' }, h('label', { for: (pw2.input.id = 'su-pw2') }, 'Password again'), pw2.wrap),
      btn,
      h('div', { class: 'auth-links' },
        h('span', { class: 'muted' }, 'Already have an account?'),
        h('button', { type: 'button', class: 'linklike', onclick: () => show('login', { email: email.value }) }, 'Log in'))));
    name.focus();
  }

  else if (mode === 'check-email') {
    brand(card, 'One tiny step left 💌');
    card.append(h('div', { class: 'gate' },
      h('p', null, 'We sent a confirmation link to ', h('b', null, extra.email || 'your email'), '.'),
      h('p', { class: 'muted' }, 'Open it on any device, then come back here and log in. (Check spam too!)'),
      h('button', { type: 'button', class: 'btn primary block', onclick: () => show('login', { email: extra.email }) }, 'Back to login'),
      h('button', { type: 'button', class: 'linklike', style: { marginTop: '10px' }, onclick: async (e) => {
        e.target.disabled = true;
        const { error } = await sb.auth.resend({ type: 'signup', email: extra.email, options: { emailRedirectTo: appBaseUrl() } });
        e.target.textContent = error ? friendlyError(error) : 'Sent again ✓';
      } }, 'Send the link again')));
  }

  else if (mode === 'forgot') {
    brand(card, 'It happens to all of us 🌷');
    const msg = message(card);
    const email = h('input', { class: 'input', type: 'email', autocomplete: 'email', required: true, maxLength: 254, value: extra.email || '' });
    const btn = submitBtn('Send reset link');
    card.append(h('form', {
      noValidate: true,
      onsubmit: async (e) => {
        e.preventDefault(); msg.clear();
        if (!EMAIL_RE.test(email.value.trim())) { msg.err('Please enter a valid email.'); return; }
        await withBusy(btn, async () => {
          const { error } = await sb.auth.resetPasswordForEmail(email.value.trim(), { redirectTo: appBaseUrl() });
          if (error) msg.err(friendlyError(error));
          else msg.ok('If that email has an account, a reset link is on its way. 💌');
        });
      },
    },
      field('Email', email), btn,
      h('div', { class: 'auth-links' }, h('button', { type: 'button', class: 'linklike', onclick: () => show('login', { email: email.value }) }, '← Back to login'))));
    email.focus();
  }

  else if (mode === 'reset') {
    brand(card, 'Choose a new password 🔐');
    const msg = message(card);
    const pw = passwordInput({ autocomplete: 'new-password' });
    const pw2 = passwordInput({ autocomplete: 'new-password' });
    const btn = submitBtn('Save new password');
    card.append(h('form', {
      noValidate: true,
      onsubmit: async (e) => {
        e.preventDefault(); msg.clear();
        if (pw.input.value.length < 8) return msg.err('Your password needs at least 8 characters.');
        if (pw.input.value !== pw2.input.value) return msg.err("The two passwords don't match.");
        await withBusy(btn, async () => {
          const { error } = await sb.auth.updateUser({ password: pw.input.value });
          if (error) return msg.err(friendlyError(error));
          extra.onDone?.();
        });
      },
    },
      h('div', { class: 'field' }, h('label', { for: (pw.input.id = 'rs-pw') }, 'New password'), pw.wrap),
      h('div', { class: 'field' }, h('label', { for: (pw2.input.id = 'rs-pw2') }, 'New password again'), pw2.wrap),
      btn));
    pw.input.focus();
  }
}

/** The site's own address without the #… part (used for email links). */
export function appBaseUrl() {
  return location.origin + location.pathname;
}
