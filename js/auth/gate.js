// Screens for people who are not approved yet: the quiz, "waiting for the
// owner" and "not approved". Answers are checked by the database (quiz_answer).
import { sb, rpc, read } from '../core/supa.js';
import { h, mount, toastError, emptyIcon } from '../core/ui.js';
import { authShell } from './auth.js';
import { logo } from '../core/brand.js';

/**
 * Shows the right waiting screen for `me.status`.
 * onApproved() is called as soon as the account is approved.
 */
export async function renderGate(root, me, { onApproved, onSignOut }) {
  let channel = null;
  const cleanup = () => { if (channel) sb.removeChannel(channel); channel = null; };

  // Listen for the owner approving us while we wait.
  channel = sb.channel(`gate:${me.id}`)
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'profiles', filter: `id=eq.${me.id}` },
      (p) => { if (p.new.status === 'approved') { cleanup(); onApproved(); } else if (p.new.status !== me.status) { me.status = p.new.status; show(); } })
    .subscribe();

  const signOutBtn = () => h('button', { type: 'button', class: 'linklike', style: { marginTop: '14px' }, onclick: () => { cleanup(); onSignOut(); } }, 'Log out');

  async function checkAgain(btn) {
    btn.disabled = true;
    try {
      const fresh = await read('me');
      if (fresh.status === 'approved') { cleanup(); onApproved(); return; }
      me.status = fresh.status; show();
    } catch (e) { toastError(e); btn.disabled = false; }
  }

  async function show() {
    const card = authShell(root);
    card.append(h('div', { class: 'auth-logo' }, logo({ size: 'lg', forceBrand: 'orbi' })), emptyIcon(me.status === 'rejected' ? 'help' : 'clock'));
    const body = h('div', { class: 'gate', 'aria-live': 'polite' });
    card.append(body);

    if (me.status === 'pending') {
      mount(body, h('div', { class: 'loading' }, h('div', { class: 'spinner' })));
      try {
        const st = await rpc('quiz_state');
        if (st.status !== 'pending') { me.status = st.status; return show(); }
        quiz(body, st);
      } catch (e) { mount(body, h('p', null, e.message), h('button', { type: 'button', class: 'btn', onclick: show }, 'Try again'), signOutBtn()); }
    }

    else if (me.status === 'review') {
      const note = h('textarea', { class: 'input', maxLength: 300, placeholder: 'Say hi, or tell them who you are (optional)', value: me.note || '', 'aria-label': 'Message to the owner' });
      const saveBtn = h('button', { type: 'button', class: 'btn small' }, 'Send note');
      saveBtn.onclick = async () => {
        saveBtn.disabled = true;
        try { await rpc('request_owner_review', { p_note: note.value }); me.note = note.value; saveBtn.textContent = 'Sent'; }
        catch (e) { toastError(e); saveBtn.disabled = false; }
      };
      const again = h('button', { type: 'button', class: 'btn primary block' }, 'Check again');
      again.onclick = () => checkAgain(again);
      mount(body,
        h('h2', null, 'Waiting for approval'),
        h('p', { class: 'muted' }, "Your request is with the owner. You'll get in as soon as they approve it — this page updates by itself."),
        h('div', { class: 'field', style: { textAlign: 'left' } }, note, h('div', { class: 'row', style: { justifyContent: 'flex-end' } }, saveBtn)),
        again, signOutBtn());
    }

    else {
      mount(body,
        h('h2', null, 'Not this time'),
        h('p', { class: 'muted' }, "Your request wasn't approved. If you think this is a mistake, please message the owner directly."),
        signOutBtn());
    }
  }

  function quiz(body, st) {
    const answer = h('input', { class: 'input', id: 'quiz-answer', autocomplete: 'off', maxLength: 200, required: true, 'aria-describedby': 'quiz-feedback' });
    const feedback = h('div', { id: 'quiz-feedback', class: 'hint', 'aria-live': 'assertive' },
      st.hint ? `Hint: ${st.hint}` : '');
    const btn = h('button', { type: 'submit', class: 'btn primary block glow-btn' }, 'Answer');
    const steps = h('div', { class: 'quiz-step', 'aria-label': `Question ${st.step} of ${st.total}` },
      Array.from({ length: st.total }, (_, i) => h('i', { class: i < st.step ? 'on' : '' })));

    const form = h('form', {
      noValidate: true,
      onsubmit: async (e) => {
        e.preventDefault();
        if (!answer.value.trim()) { answer.focus(); return; }
        btn.disabled = true;
        try {
          const r = await rpc('quiz_answer', { p_answer: answer.value });
          if (r.result === 'approved') { cleanup(); onApproved(); return; }
          if (r.result === 'review') { me.status = 'review'; return show(); }
          if (r.result === 'correct') { quiz(body, r); feedbackPulse('Correct! One more.'); return; }
          // wrong
          form.classList.remove('shake'); void form.offsetWidth; form.classList.add('shake');
          feedback.textContent = `Not quite. ${r.tries_left} ${r.tries_left === 1 ? 'try' : 'tries'} left — or ask the owner instead.`;
          answer.select();
          if (r.question !== st.question) quiz(body, r);
        } catch (err) { toastError(err); }
        finally { btn.disabled = false; }
      },
    },
      steps,
      h('p', { class: 'muted small' }, 'A short question to check that you know us.'),
      h('label', { class: 'quiz-q', for: 'quiz-answer', style: { display: 'block' } }, st.question),
      h('div', { class: 'field' }, answer, feedback),
      btn,
      h('p', { class: 'muted small', style: { marginTop: '10px' } }, `${st.tries_left} ${st.tries_left === 1 ? 'try' : 'tries'} left`),
      h('button', { type: 'button', class: 'linklike', onclick: askOwner }, 'Ask the owner instead'),
      h('br'), signOutBtn());
    mount(body, form);
    answer.focus();

    function feedbackPulse(t) { const f = document.getElementById('quiz-feedback'); if (f) f.textContent = t; }
  }

  async function askOwner() {
    try { await rpc('request_owner_review', { p_note: null }); me.status = 'review'; show(); }
    catch (e) { toastError(e); }
  }

  await show();
  return cleanup;
}
