// Help: report a problem, or report a person / post. Reports go to the admin panel.
import { sb, q } from '../core/supa.js';
import { h, sheet, toast, busy } from '../core/ui.js';

const REASONS = {
  person: ['Pretending to be someone', 'Bullying or harassment', 'Spam', 'Something else'],
  post: ['Hurtful or unkind', 'Nudity or violence', 'Spam', 'Something else'],
  comment: ['Hurtful or unkind', 'Spam', 'Something else'],
  message: ['Hurtful or unkind', 'Spam', 'Something else'],
  story: ['Hurtful or unkind', 'Nudity or violence', 'Spam', 'Something else'],
};

/**
 * Report dialog.
 * kind: 'problem' | 'person' | 'post' | 'comment' | 'message'; optional target_user, post_id.
 */
export function reportDialog({ kind = 'problem', target_user = null, post_id = null, target_story = null, target_comment = null, target_message = null } = {}) {
  sheet((close) => {
    const reasons = REASONS[kind];
    let reason = reasons?.[0] || '';
    const details = h('textarea', { class: 'input', rows: 4, maxLength: 2000, id: 'report-details',
      placeholder: kind === 'problem' ? 'What happened? What did you expect? (e.g. "Posting a photo shows nothing")' : 'Anything that helps the admins understand (optional)' });
    const pick = reasons ? h('div', { class: 'radio-list', role: 'radiogroup', 'aria-label': 'Reason' }, reasons.map((r, i) => {
      const id = `rr-${i}`;
      const input = h('input', { type: 'radio', name: 'report-reason', id, checked: i === 0, onchange: () => { reason = r; } });
      return h('label', { class: 'radio-row', for: id }, input, h('span', null, r));
    })) : null;
    const send = h('button', { type: 'button', class: 'btn primary block' }, 'Send report');
    send.onclick = async () => {
      const text = [reason, details.value.trim()].filter(Boolean).join(' — ');
      if (text.trim().length < 3) { details.focus(); return toast('Please describe the problem in a few words.'); }
      const extra = kind === 'problem' ? `\n\n[${navigator.userAgent} · ${innerWidth}×${innerHeight} · ${location.hash}]` : '';
      const ok = await busy(send, async () => {
        await q(() => sb.from('reports').insert({ kind, target_user, target_post: post_id, target_story, target_comment, target_message, details: (text + extra).slice(0, 2000) }));
        return true;
      });
      if (ok) { close(); toast(kind === 'problem' ? 'Thanks — the admins will look at it.' : "Thanks for telling us. We won't tell them you reported it.", { type: 'ok', ms: 4500 }); }
    };
    return h('div', { class: 'sheet-body' },
      kind !== 'problem' ? h('p', { class: 'hint', style: { marginTop: 0 } }, 'Reports are private. Only the admins see who sent them.') : null,
      pick, h('label', { for: 'report-details', class: 'label' }, kind === 'problem' ? 'Describe the problem' : 'Details'), details,
      h('div', { style: { marginTop: '12px' } }, send));
  }, { title: kind === 'problem' ? 'Report a problem' : kind === 'person' ? 'Report this account' : `Report this ${kind}`, wide: true });
}
