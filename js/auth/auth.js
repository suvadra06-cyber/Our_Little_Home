// Login, sign-up, forgot-password and reset-password screens.
import { sb, friendlyError } from '../core/supa.js';
import { h, mount, icon } from '../core/ui.js';
import { logo, footer } from '../core/brand.js';
import { avatar } from '../storage/media.js';
import { savedAccounts, switchTo } from './accounts.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const ART = `<svg viewBox="0 0 420 420" aria-hidden="true" class="auth-art-svg">
  <g class="art-orbits" fill="none" stroke="var(--line)" stroke-width="1.6">
    <ellipse cx="210" cy="210" rx="190" ry="72" transform="rotate(-24 210 210)"/>
    <ellipse cx="210" cy="210" rx="140" ry="140" stroke-dasharray="3 8"/>
    <ellipse cx="210" cy="210" rx="190" ry="72" transform="rotate(36 210 210)"/>
  </g>
  <circle cx="210" cy="210" r="58" fill="var(--accent)"/>
  <circle cx="190" cy="190" r="16" fill="#fff" opacity=".25"/>
  <g>
    <rect x="44" y="96" width="78" height="96" rx="14" class="art-card" fill="var(--surface)" stroke="var(--line)"/>
    <rect x="52" y="104" width="62" height="60" rx="9" fill="var(--accent-soft)"/>
    <path d="m56 158 18-18 12 12 10-8 14 14" fill="none" stroke="var(--accent-text)" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
    <rect x="52" y="172" width="40" height="6" rx="3" fill="var(--surface-3)"/>
  </g>
  <g>
    <rect x="292" y="250" width="96" height="58" rx="16" class="art-card" fill="var(--surface)" stroke="var(--line)"/>
    <circle cx="316" cy="279" r="12" fill="var(--leaf-soft)" stroke="var(--leaf)"/>
    <rect x="336" y="268" width="40" height="7" rx="3.5" fill="var(--surface-3)"/>
    <rect x="336" y="282" width="28" height="7" rx="3.5" fill="var(--accent-soft)"/>
  </g>
  <g>
    <circle cx="330" cy="92" r="24" class="art-card" fill="var(--surface)" stroke="var(--line)"/>
    <path d="M330 101s-9-5.4-9-11c0-3 2.2-5 4.8-5 1.8 0 3.3 1 4.2 2.6.9-1.6 2.4-2.6 4.2-2.6 2.6 0 4.8 2 4.8 5 0 5.6-9 11-9 11z" fill="var(--accent)"/>
  </g>
  <g fill="var(--leaf)">
    <path d="M112 330c-14-2-24 6-25 19 14 1 24-6 25-19z"/>
    <path d="M86 352 104 336" stroke="var(--surface)" stroke-width="1.6" stroke-linecap="round"/>
    <path d="M388 160c-10-1-17 4-18 13 10 1 17-4 18-13z" opacity=".8"/>
  </g>
  <circle cx="150" cy="356" r="10" fill="var(--accent-soft)"/>
  <circle cx="64" cy="250" r="6" fill="var(--leaf-soft)" stroke="var(--leaf)"/>
</svg>`;

const GOOGLE_G = '<svg viewBox="0 0 24 24" aria-hidden="true" width="18" height="18"><path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.4h6.5a5.6 5.6 0 0 1-2.4 3.6v3h3.9c2.2-2.1 3.5-5.1 3.5-8.7z"/><path fill="#34A853" d="M12 24c3.2 0 6-1.1 8-2.9l-3.9-3c-1.1.7-2.5 1.2-4.1 1.2-3.1 0-5.8-2.1-6.7-5H1.3v3.1A12 12 0 0 0 12 24z"/><path fill="#FBBC05" d="M5.3 14.3a7.2 7.2 0 0 1 0-4.6V6.6h-4a12 12 0 0 0 0 10.8z"/><path fill="#EA4335" d="M12 4.8c1.8 0 3.3.6 4.6 1.8l3.4-3.4A12 12 0 0 0 1.3 6.6l4 3.1c.9-2.8 3.6-4.9 6.7-4.9z"/></svg>';

/** Calm login layout: illustration beside the card on computers, card alone on phones. Returns the card. */
export function authShell(root) {
  const card = h('section', { class: 'auth-card' });
  const art = h('div', { class: 'auth-art', 'aria-hidden': 'true' });
  art.innerHTML = ART;                                            // static, trusted SVG
  art.append(h('p', { class: 'auth-art-text' }, 'Photos, stories and chats with the people who matter — in a small, private place.'));
  mount(root, h('div', { class: 'auth' }, art, h('div', { class: 'auth-side' }, card, footer())));
  return card;
}

function brand(card, tagline) {
  card.append(
    h('div', { class: 'auth-logo' }, logo({ size: 'lg', forceBrand: 'orbi' })),
    h('p', { class: 'tagline' }, tagline));
}

/** "Sign in with Google" (uses Supabase's Google provider; see README for the one-time setup). */
function googleButton(msg) {
  const btn = h('button', { type: 'button', class: 'btn block google-btn' });
  btn.innerHTML = GOOGLE_G;                                       // static, trusted SVG
  btn.append(h('span', null, 'Sign in with Google'));
  btn.onclick = async () => {
    btn.disabled = true;
    const { error } = await sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: appBaseUrl(), queryParams: { prompt: 'select_account' } } });
    if (error) { btn.disabled = false; msg.err(/provider is not enabled|Unsupported provider/i.test(error.message) ? 'Google sign-in is not switched on yet. Please use email for now.' : friendlyError(error)); }
  };
  return h('div', null, btn, h('div', { class: 'or-line' }, h('span', null, 'or')));
}

/** Accounts saved on this device: one tap to continue. */
function savedList(onPick) {
  const list = savedAccounts().filter(a => a.signedIn);
  if (!list.length) return null;
  return h('div', { class: 'saved-accounts' },
    list.map(a => h('button', { type: 'button', class: 'list-item saved-acc', onclick: (e) => onPick(a, e.currentTarget) },
      avatar(a, 40), h('div', { class: 'grow' }, h('div', { class: 'name' }, a.display_name), h('div', { class: 'sub' }, a.email)),
      h('span', { class: 'pill gray' }, 'Continue'))),
    h('div', { class: 'or-line' }, h('span', null, 'or log in')));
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
  return h('button', { type: 'submit', class: 'btn primary block' }, label);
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
    brand(card, 'Welcome back');
    const msg = message(card);
    if (extra.notice) msg.ok(extra.notice);
    if (extra.error) msg.err(extra.error);
    let remembered = '';
    try { remembered = sessionStorage.getItem('orbi-login-email') || ''; sessionStorage.removeItem('orbi-login-email'); } catch {}
    if (remembered) msg.ok('Please log in again to switch to this account.');
    const saved = savedList(async (a, btn) => {
      btn.disabled = true;
      const ok = await switchTo(a.id);
      if (!ok) { btn.disabled = false; email.value = a.email || ''; msg.err('That account needs its password again.'); pw.input.focus(); }
    });
    if (saved) card.append(saved);
    card.append(googleButton(msg));
    const email = h('input', { class: 'input', type: 'email', autocomplete: 'email', required: true, maxLength: 254, inputMode: 'email', value: extra.email || remembered || '' });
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
        h('button', { type: 'button', class: 'linklike', onclick: () => show('signup', { email: email.value }) }, 'Create account'))));
    (email.value ? pw.input : email).focus();
  }

  else if (mode === 'signup') {
    brand(card, 'Create your account');
    const msg = message(card);
    card.append(googleButton(msg));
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
    brand(card, 'One small step left');
    card.append(h('div', { class: 'gate' },
      h('p', null, 'We sent a confirmation link to ', h('b', null, extra.email || 'your email'), '.'),
      h('p', { class: 'muted' }, 'Open it on any device, then come back here and log in. (Check spam too!)'),
      h('button', { type: 'button', class: 'btn primary block', onclick: () => show('login', { email: extra.email }) }, 'Back to login'),
      h('button', { type: 'button', class: 'linklike', style: { marginTop: '10px' }, onclick: async (e) => {
        e.target.disabled = true;
        const { error } = await sb.auth.resend({ type: 'signup', email: extra.email, options: { emailRedirectTo: appBaseUrl() } });
        e.target.textContent = error ? friendlyError(error) : 'Sent again';
      } }, 'Send the link again')));
  }

  else if (mode === 'forgot') {
    brand(card, 'Reset your password');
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
          else msg.ok('If that email has an account, a reset link is on its way.');
        });
      },
    },
      field('Email', email), btn,
      h('div', { class: 'auth-links' }, h('button', { type: 'button', class: 'linklike', onclick: () => show('login', { email: email.value }) }, 'Back to login'))));
    email.focus();
  }

  else if (mode === 'reset') {
    brand(card, 'Choose a new password');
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
