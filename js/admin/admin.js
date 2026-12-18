// Admin panel — only the owner and admins the owner chose (every action is also checked in the database).
// Requests to join, reports, members (the owner also sets roles), declined people, quiz.
// For everyone else this page isn't registered at all (see app.js).
import { sb, q, rpc, read } from '../core/supa.js';
import { state, isOwner, on } from '../core/store.js';
import { h, icon, topbar, sheet, spinner, empty, errorBox, confirmDialog, toast, toastError, busy, timeAgo, personLink } from '../core/ui.js';
import { avatar } from '../storage/media.js';

const ROLE_LABEL = { owner: 'Owner', partner: 'Partner', friend: 'Member' };
const STAFF_LABEL = { admin: 'Admin', moderator: 'Moderator' };

export default async function render(root) {
  root.append(topbar({ title: 'Admin panel', back: '#/settings' }));
  if (!state.me?.is_admin) { root.append(empty('lock', 'Not available', 'This page does not exist.')); return; }

  const tabs = [['requests', 'Join requests'], ['reports', 'Reports'], ['members', 'Members'], ['declined', 'Declined'], ['quiz', 'Quiz']];
  const panel = h('div', { role: 'tabpanel', id: 'admin-panel' });
  const bar = h('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Admin sections' }, tabs.map(([k, label]) =>
    h('button', { type: 'button', role: 'tab', id: `at-${k}`, 'aria-controls': 'admin-panel', 'aria-selected': 'false', onclick: () => show(k) }, label)));
  root.append(bar, panel);

  let members = [];
  let staff = {};
  let currentTab = 'requests';
  async function loadMembers() {
    [members, staff] = await Promise.all([read('admin_list_members'), read('admin_staff_roles').catch(() => ({}))]);
  }

  async function show(tab) {
    currentTab = tab;
    bar.querySelectorAll('[role=tab]').forEach(b => b.setAttribute('aria-selected', String(b.id === `at-${tab}`)));
    panel.replaceChildren(spinner());
    try {
      if (tab === 'quiz') return await quizPanel();
      if (tab === 'reports') return await reportsPanel();
      await loadMembers();
      const rows = tab === 'requests' ? members.filter(m => m.status === 'review' || m.status === 'pending')
        : tab === 'members' ? members.filter(m => m.status === 'approved')
        : members.filter(m => m.status === 'rejected');
      if (!rows.length) {
        panel.replaceChildren(tab === 'requests' ? empty('userPlus', 'No requests', 'New sign-ups that need approval show up here.')
          : tab === 'members' ? empty('users', 'Just you so far', 'Share the app link with your friends.')
          : empty('users', 'Nobody here', 'Declined or removed people appear here.'));
        return;
      }
      panel.replaceChildren(...rows.map(m => memberCard(m, tab)));
    } catch (e) { panel.replaceChildren(errorBox(e, () => show(tab))); }
  }

  function memberCard(m, tab) {
    const act = (label, cls, fn) => { const b = h('button', { type: 'button', class: `btn small ${cls}` }, label); b.onclick = () => busy(b, fn); return b; };
    const statusPill = m.status === 'review' ? h('span', { class: 'pill' }, 'Waiting for you')
      : m.status === 'pending' ? h('span', { class: 'pill gray' }, `Doing the quiz · ${m.correct_count} right, ${m.wrong_count} wrong`)
      : m.status === 'approved' ? h('span', { class: 'row', style: { gap: '6px', flexWrap: 'wrap' } }, h('span', { class: 'pill gray' }, ROLE_LABEL[m.role]),
          staff[m.id] ? h('span', { class: 'pill leaf' }, STAFF_LABEL[staff[m.id]]) : null) : h('span', { class: 'pill gray' }, 'Declined');
    const actions = [];
    if (tab === 'requests') {
      actions.push(act('Approve', 'primary', async () => { await rpc('admin_set_status', { p_user: m.id, p_status: 'approved' }); toast(`${m.display_name} is in`, { type: 'ok' }); show('requests'); }));
      actions.push(act('Decline', 'danger', async () => {
        if (!(await confirmDialog(`Decline ${m.display_name}?`, { ok: 'Decline', danger: true }))) return;
        await rpc('admin_set_status', { p_user: m.id, p_status: 'rejected' }); toast('Declined'); show('requests');
      }));
    } else if (tab === 'members' && m.role !== 'owner') {
      if (isOwner()) {
        actions.push(m.role === 'partner'
          ? act('Make member', '', async () => { await rpc('admin_set_role', { p_user: m.id, p_role: 'friend' }); toast('Role changed'); show('members'); })
          : act('Make partner', '', async () => {
              if (!(await confirmDialog(`Make ${m.display_name} your partner?`, { ok: 'Yes', detail: 'Partners see "Our Little Home" and can open the private Us space. If someone else is partner now, they become a member.' }))) return;
              await rpc('admin_set_role', { p_user: m.id, p_role: 'partner' }); toast(`${m.display_name} is now your partner`, { type: 'ok' }); show('members');
            }));
        // Staff role: admin / moderator / none. People are not told.
        const sel = h('select', { class: 'input small-select', 'aria-label': `Staff role for ${m.display_name}` },
          [['none', 'No staff role'], ['moderator', 'Moderator'], ['admin', 'Admin']].map(([v, l]) => h('option', { value: v }, l)));
        sel.value = staff[m.id] || 'none';
        sel.onchange = async () => {
          const v = sel.value;
          if (v === 'admin' && !(await confirmDialog(`Make ${m.display_name} an admin?`, { ok: 'Make admin', detail: 'Admins can approve and remove members, handle reports and edit the quiz. Only you can change roles.' }))) { sel.value = staff[m.id] || 'none'; return; }
          try { await rpc('admin_set_staff_role', { p_user: m.id, p_role: v }); toast(v === 'none' ? 'Role removed' : `${m.display_name} is now ${STAFF_LABEL[v].toLowerCase()}`); show('members'); }
          catch (e) { sel.value = staff[m.id] || 'none'; toastError(e); }
        };
        actions.push(sel);
      }
      actions.push(act('Remove', 'danger', async () => {
        if (!(await confirmDialog(`Remove ${m.display_name}?`, { ok: 'Remove', danger: true, detail: 'They lose access to everything right away and leave all groups. You can approve them again later.' }))) return;
        await rpc('admin_set_status', { p_user: m.id, p_status: 'rejected' }); toast('Removed'); show('members');
      }));
    } else if (tab === 'declined') {
      actions.push(act('Approve', 'primary', async () => { await rpc('admin_set_status', { p_user: m.id, p_status: 'approved' }); toast(`${m.display_name} is in`); show('declined'); }));
      actions.push(act('Let them retry the quiz', '', async () => { await rpc('admin_reset_quiz', { p_user: m.id }); toast('Quiz reset'); show('declined'); }));
    }
    return h('article', { class: 'member-card' },
      h('div', { class: 'row' }, m.status === 'approved' ? personLink(m.id, avatar(m, 46), { label: `${m.display_name}'s profile` }) : avatar(m, 46),
        h('div', { class: 'grow' }, h('div', { class: 'name', style: { fontWeight: 700 } }, m.display_name),
          h('div', { class: 'hint ellipsis' }, m.email), h('div', { class: 'hint' }, `Signed up ${timeAgo(m.created_at)}`))),
      h('div', { style: { marginTop: '8px' } }, statusPill),
      m.note ? h('div', { class: 'note-text' }, icon('note'), ' ', m.note) : null,
      actions.length ? h('div', { class: 'actions' }, actions) : null);
  }

  // ---------- quiz ----------
  async function quizPanel() {
    const [questions, settings] = await Promise.all([
      read('admin_list_questions'),
      q(() => sb.from('app_settings').select('*').maybeSingle(), { retry: true }),
    ]);
    const add = h('button', { type: 'button', class: 'btn primary small' }, icon('plus'), 'Add question');
    add.onclick = () => editQuestion(null);

    const req = h('select', { class: 'input', id: 'qs-req' }, [1, 2, 3, 4, 5].map(n => h('option', { value: n }, `${n} right answer${n > 1 ? 's' : ''}`)));
    req.value = String(settings?.questions_required ?? 2);
    const wrong = h('select', { class: 'input', id: 'qs-wrong' }, [1, 2, 3, 4, 5, 6, 8, 10].map(n => h('option', { value: n }, `${n} wrong tr${n > 1 ? 'ies' : 'y'}`)));
    wrong.value = String(settings?.max_wrong ?? 3);
    const saveSettings = async () => {
      try { await q(() => sb.from('app_settings').update({ questions_required: +req.value, max_wrong: +wrong.value }).eq('id', true)); toast('Quiz settings saved'); }
      catch (e) { toastError(e); }
    };
    req.onchange = saveSettings; wrong.onchange = saveSettings;

    const active = questions.filter(x => x.active).length;
    panel.replaceChildren(
      h('div', { class: 'section' },
        h('p', { class: 'hint', style: { marginTop: 0 } }, "New people answer these to get in automatically. Answers are stored as secure hashes and compared ignoring capital letters and extra spaces — so once saved, an answer can't be shown again, only replaced."),
        active < 2 ? h('div', { class: 'form-msg err' }, `You have ${active} active question${active === 1 ? '' : 's'}. Add at least ${Math.max(2, +req.value)} so the quiz can ask different ones. With none, everyone goes straight to you.`) : null,
        h('div', { class: 'row' },
          h('div', { class: 'field grow' }, h('label', { for: 'qs-req' }, 'To get in'), req),
          h('div', { class: 'field grow' }, h('label', { for: 'qs-wrong' }, 'Then to you after'), wrong)),
        h('div', { class: 'row between' }, h('b', null, `${questions.length} question${questions.length === 1 ? '' : 's'}`), add)),
      ...questions.map(qq => h('article', { class: 'q-card' },
        h('div', { class: 'row between' }, h('b', { class: 'grow' }, qq.question), h('span', { class: `pill ${qq.active ? '' : 'gray'}` }, qq.active ? 'Active' : 'Off')),
        qq.hint ? h('div', { class: 'hint' }, `Hint: ${qq.hint}`) : null,
        h('div', { class: 'actions row', style: { marginTop: '8px' } },
          h('button', { type: 'button', class: 'btn small', onclick: () => editQuestion(qq) }, icon('edit'), 'Edit'),
          h('button', { type: 'button', class: 'btn small danger', onclick: async () => {
            if (!(await confirmDialog('Delete this question?', { ok: 'Delete', danger: true }))) return;
            try { await rpc('admin_delete_question', { p_id: qq.id }); quizPanel(); } catch (e) { toastError(e); }
          } }, icon('trash'), 'Delete')))));
  }

  function editQuestion(qq) {
    sheet((close) => {
      const question = h('input', { class: 'input', id: 'q-q', maxLength: 200, value: qq?.question || '', placeholder: "What's our special place called?", required: true });
      const answer = h('input', { class: 'input', id: 'q-a', maxLength: 200, autocomplete: 'off', placeholder: qq ? 'Leave empty to keep the current answer' : 'The answer' });
      const hint = h('input', { class: 'input', id: 'q-h', maxLength: 120, value: qq?.hint || '', placeholder: 'Optional small hint' });
      const activeCb = h('input', { type: 'checkbox', class: 'switch', id: 'q-act', checked: qq ? qq.active : true });
      const save = h('button', { type: 'submit', class: 'btn primary block' }, 'Save question');
      return h('form', { class: 'sheet-body', noValidate: true, onsubmit: (e) => { e.preventDefault(); busy(save, async () => {
        if (question.value.trim().length < 3) { toast('Please write the question.', { type: 'err' }); question.focus(); return; }
        if (!qq && !answer.value.trim()) { toast('Please write the answer.', { type: 'err' }); answer.focus(); return; }
        await rpc('admin_save_question', { p_id: qq?.id ?? null, p_question: question.value, p_answer: answer.value, p_hint: hint.value, p_active: activeCb.checked, p_position: qq?.qposition ?? 0 });
        close(); toast('Question saved', { type: 'ok' }); quizPanel();
      }); } },
        h('div', { class: 'field' }, h('label', { for: 'q-q' }, 'Question'), question),
        h('div', { class: 'field' }, h('label', { for: 'q-a' }, 'Answer'), answer, h('span', { class: 'hint' }, 'Capital letters and extra spaces are ignored.')),
        h('div', { class: 'field' }, h('label', { for: 'q-h' }, 'Hint (optional)'), hint),
        h('label', { class: 'row between', for: 'q-act', style: { margin: '6px 0 14px' } }, h('span', null, 'Active'), activeCb),
        save);
    }, { title: qq ? 'Edit question' : 'New question' });
  }

  // ---------- reports ----------
  let reportFilter = 'open';
  async function reportsPanel() {
    const rows = await read('admin_list_reports', { p_status: reportFilter });
    const filter = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Show' },
      [['open', 'Open'], ['resolved', 'Done'], ['all', 'All']].map(([k, l]) => h('button', { type: 'button', role: 'radio', 'aria-checked': String(k === reportFilter), onclick: () => { reportFilter = k; show('reports'); } }, l)));
    const KIND = { problem: 'Problem', person: 'Account', post: 'Post', comment: 'Comment', message: 'Message' };
    panel.replaceChildren(h('div', { class: 'section', style: { paddingBottom: 0 } }, filter),
      ...(rows.length ? rows.map(r => {
        const act = (label, cls, fn) => { const b = h('button', { type: 'button', class: `btn small ${cls}` }, label); b.onclick = () => busy(b, fn); return b; };
        return h('article', { class: 'member-card report-card' },
          h('div', { class: 'row between' }, h('span', { class: `pill ${r.status === 'open' ? '' : 'gray'}` }, KIND[r.kind] || r.kind), h('span', { class: 'hint' }, timeAgo(r.created_at))),
          h('p', { class: 'report-text' }, r.details),
          h('div', { class: 'hint' }, 'From ', personLink(r.reporter.id, h('b', null, r.reporter.display_name)),
            r.target_user ? [' about ', personLink(r.target_user.id, h('b', null, r.target_user.display_name))] : null),
          h('div', { class: 'actions' },
            r.target_post ? h('a', { class: 'btn small soft', href: `#/post/${r.target_post}` }, 'Open post') : null,
            r.target_user ? h('a', { class: 'btn small soft', href: `#/profile/${r.target_user.id}` }, 'Open profile') : null,
            r.status === 'open' ? act('Mark as done', 'primary', async () => { await rpc('admin_resolve_report', { p_report: r.id, p_resolved: true }); toast('Marked as done'); show('reports'); })
              : act('Reopen', '', async () => { await rpc('admin_resolve_report', { p_report: r.id, p_resolved: false }); show('reports'); }),
            r.target_user && r.target_user.id !== state.me.id ? act('Remove member', 'danger', async () => {
              if (!(await confirmDialog(`Remove ${r.target_user.display_name}?`, { ok: 'Remove', danger: true, detail: 'They lose access right away. You can approve them again later from Declined.' }))) return;
              await rpc('admin_set_status', { p_user: r.target_user.id, p_status: 'rejected' });
              await rpc('admin_resolve_report', { p_report: r.id, p_resolved: true });
              toast('Removed'); show('reports');
            }) : null));
      }) : [empty('flag', reportFilter === 'open' ? 'No open reports' : 'No reports', 'Problems and reports people send from Help show up here.')]));
  }

  show('requests');
  // New join requests or reports arrive while this page is open → refresh.
  return on('notification', (n) => {
    if (n?.type === 'request' && currentTab === 'requests') show('requests');
    if (n?.type === 'report' && currentTab === 'reports') show('reports');
  });
}
