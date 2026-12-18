// "Us" — the couple space (owner + partner only; enforced by the database).
// Days-together counter, shared memories (photos + notes), a private album and a love-notes wall.
import { sb, q } from '../core/supa.js';
import { state, isUsMember, getProfiles, cachedProfile } from '../core/store.js';
import { h, icon, topbar, sheet, spinner, empty, errorBox, menu, confirmDialog, promptDialog, toast, toastError, timeAgo, busy } from '../core/ui.js';
import { mediaImg, lightbox, pickFiles, uploadPhotos, removeFiles } from '../storage/media.js';
import { floatHearts } from '../core/fx.js';
import { US_MARK } from '../core/brand.js';

/** A date from the database ('2026-12-18' or a full timestamp) as a local day, or null. */
function dayOf(v) {
  if (!v) return null;
  const t = String(v);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  const d = m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(t);
  if (Number.isNaN(+d)) return null;
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}
const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const COLORS = ['pink', 'rose', 'lilac', 'peach', 'mint'];
const COLOR_HEX = { pink: '#ffd3e6', rose: '#ffc0cf', lilac: '#e5d4ff', peach: '#ffe0c7', mint: '#cff3e3' };

export default async function render(root, params) {
  if (!isUsMember()) {
    root.append(topbar({ title: 'Us', back: true }),
      empty('lock', 'Just for the two of them', 'This little corner belongs to the owner and their partner.'));
    return;
  }
  root.append(topbar({ title: 'Us', back: true }));
  const body = h('div', null, spinner());
  root.append(body);

  let space;
  try { space = await q(() => sb.from('us_space').select('*').maybeSingle(), { retry: true }); }
  catch (e) { body.replaceChildren(errorBox(e, () => location.reload())); return; }
  if (!space) { body.replaceChildren(errorBox(new Error('The Us space is not set up. Run supabase.sql again.'))); return; }

  // ---------- hero: days together ----------
  const hero = h('section', { class: 'us-hero', 'aria-live': 'polite' });
  function drawHero() {
    const hearts = '';
    let main;
    if (space.together_since) {
      const start = dayOf(space.together_since) || new Date();
      const today = dayOf(new Date().toISOString()) || new Date();
      const days = Math.round((today - start) / 86400000) + 1;
      main = [h('div', { class: 'us-days' }, days > 0 ? days.toLocaleString() : '0'),
        h('div', { class: 'sub' }, days > 0 ? `day${days === 1 ? '' : 's'} together since ${start.toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}` : 'Counting down to our day'),
        milestone(days)];
    } else main = [h('p', { class: 'sub' }, 'Set the day your story began to start the counter.')];
    const mark = h('div', { class: 'us-mark-wrap' }); mark.innerHTML = US_MARK;        // static SVG
    const people = h('div', { class: 'us-pair' }, ...(state.usPair || []).map(p => h('span', { class: 'us-av' }, p)));
    hero.replaceChildren(hearts, mark, h('h2', { class: 'us-title' }, space.title || 'Us'), people, ...main,
      h('button', { type: 'button', class: 'us-edit', onclick: editSpace }, icon('edit'), 'Edit'));
  }
  function milestone(days) {
    const next = [100, 365, 500, 730, 1000, 1095, 1461, 1826, 2000, 2500, 3000, 3650, 5000].find(m => m > days);
    if (!next) return null;
    return h('div', { class: 'sub small', style: { marginTop: '6px' } }, `${(next - days).toLocaleString()} days until day ${next.toLocaleString()}`);
  }
  function editSpace() {
    sheet((close) => {
      const title = h('input', { class: 'input', id: 'us-title', maxLength: 40, value: space.title || 'Us' });
      const date = h('input', { class: 'input', id: 'us-date', type: 'date', value: dayOf(space.together_since) ? isoDay(dayOf(space.together_since)) : '', max: isoDay(new Date()) });
      const save = h('button', { type: 'submit', class: 'btn primary block' }, 'Save');
      return h('form', { class: 'sheet-body', onsubmit: (e) => { e.preventDefault(); busy(save, async () => {
        const t = title.value.trim() || 'Us';
        await q(() => sb.from('us_space').update({ title: t, together_since: date.value || null }).eq('id', true));
        space.title = t; space.together_since = date.value || null;
        close(); drawHero(); toast('Saved', { type: 'ok' });
      }); } },
        h('div', { class: 'field' }, h('label', { for: 'us-title' }, 'Title'), title),
        h('div', { class: 'field' }, h('label', { for: 'us-date' }, 'Together since'), date),
        save);
    }, { title: 'Our space' });
  }
  drawHero();

  // ---------- tabs ----------
  const TABS = [['memories', 'Memories', 'memories'], ['album', 'Album', 'image'], ['notes', 'Love notes', 'heart']];
  const panel = h('div', { id: 'panel-us', role: 'tabpanel' });
  const tabBtns = TABS.map(([k, l, ic]) => h('button', { type: 'button', role: 'tab', 'aria-selected': 'false', id: `tab-${k}`, 'aria-controls': 'panel-us', onclick: () => select(k) }, icon(ic), h('span', null, l)));
  const select = (which) => {
    tabBtns.forEach(b => b.setAttribute('aria-selected', String(b.id === `tab-${which}`)));
    ({ memories, album, notes })[which]();
  };
  body.replaceChildren(hero, h('div', { class: 'tabs us-tabs', role: 'tablist', 'aria-label': 'Us space' }, tabBtns), panel);

  // ---------- shared memories: a timeline of moments with photos and a note ----------
  async function memories() {
    panel.replaceChildren(spinner());
    const addBtn = h('button', { type: 'button', class: 'btn soft small', onclick: () => editMemory(null) }, icon('plus'), 'New memory');
    try {
      const rows = await q(() => sb.from('us_memories').select('*').order('happened_on', { ascending: false, nullsFirst: false }).order('created_at', { ascending: false }).limit(200), { retry: true });
      await getProfiles(rows.map(r => r.created_by)).catch(() => {});
      const head = h('div', { class: 'section row between' }, h('span', { class: 'muted' }, rows.length ? `${rows.length} ${rows.length === 1 ? 'memory' : 'memories'}` : 'Our story, one moment at a time'), addBtn);
      if (!rows.length) { panel.replaceChildren(head, empty('memories', 'Start your story', 'Save a moment: a few photos, a date and a note about it. Only the two of you can see it.')); return; }
      let lastYear = null;
      panel.replaceChildren(head, h('div', { class: 'mem-timeline' }, rows.flatMap(m => {
        const d = dayOf(m.happened_on) || dayOf(m.created_at) || new Date();
        const yr = d.getFullYear();
        const sep = yr !== lastYear ? h('div', { class: 'mem-year' }, String(yr)) : null;
        lastYear = yr;
        const photos = (m.photos || []).slice(0, 4);
        const card = h('article', { class: 'mem-card' },
          h('span', { class: 'mem-dot', 'aria-hidden': 'true' }),
          h('div', { class: 'mem-date' }, d.toLocaleDateString(undefined, { day: 'numeric', month: 'long' })),
          h('h3', null, m.title),
          photos.length ? h('div', { class: `mem-photos n${photos.length}` }, photos.map((ph, i) => {
            const b = h('button', { type: 'button', class: 'mem-ph', 'aria-label': `Photo ${i + 1}` }, mediaImg({ path: ph.path, thumb: ph.thumb_path, blur: ph.blur, preferThumb: true, alt: '' }));
            b.onclick = () => lightbox(ph, m.title);
            if (i === 3 && m.photos.length > 4) b.append(h('span', { class: 'mem-more' }, `+${m.photos.length - 4}`));
            return b;
          })) : null,
          m.note ? h('p', { class: 'mem-note' }, m.note) : null,
          h('div', { class: 'mem-meta' }, h('span', null, `added by ${cachedProfile(m.created_by)?.display_name || 'you'}`),
            h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Memory options', onclick: (e) => menu([
              { label: 'Edit', icon: 'edit', onClick: () => editMemory(m) },
              { label: 'Delete', icon: 'trash', danger: true, onClick: async () => {
                if (!(await confirmDialog('Delete this memory?', { ok: 'Delete', danger: true, detail: 'Its photos are deleted too.' }))) return;
                try { await q(() => sb.from('us_memories').delete().eq('id', m.id)); removeFiles((m.photos || []).flatMap(p => [p.path, p.thumb_path])); memories(); } catch (er) { toastError(er); }
              } }], { anchor: e.currentTarget }) }, icon('more'))));
        return [sep, card];
      }).filter(Boolean)));
    } catch (e) { panel.replaceChildren(errorBox(e, memories)); }
  }

  function editMemory(m) {
    let photos = [...(m?.photos || [])];
    const added = [];
    sheet((close) => {
      const title = h('input', { class: 'input', id: 'mem-title', maxLength: 80, value: m?.title || '', placeholder: 'Our first rainy walk', required: true });
      const date = h('input', { class: 'input', id: 'mem-date', type: 'date', value: isoDay(dayOf(m?.happened_on) || new Date()) });
      const note = h('textarea', { class: 'input', id: 'mem-note', rows: 4, maxLength: 4000, value: m?.note || '', placeholder: 'What happened, how it felt…' });
      const strip = h('div', { class: 'mem-edit-strip' });
      const drawStrip = () => strip.replaceChildren(...photos.map((p, i) => h('div', { class: 'mem-edit-ph' },
        mediaImg({ path: p.thumb_path || p.path, blur: p.blur, preferThumb: true, alt: '' }),
        h('button', { type: 'button', class: 'rm', 'aria-label': 'Remove photo', onclick: () => { photos.splice(i, 1); drawStrip(); } }, icon('close')))),
        photos.length < 10 ? h('button', { type: 'button', class: 'strip-add', 'aria-label': 'Add photos', onclick: addPhotos }, icon('plus')) : '');
      const prog = h('p', { class: 'hint', 'aria-live': 'polite' });
      async function addPhotos() {
        const files = (await pickFiles({ multiple: true })).slice(0, 10 - photos.length);
        if (!files.length) return;
        try {
          const up = await uploadPhotos(files, `us/${state.me.id}`, (f, t) => { prog.textContent = t; });
          up.forEach(u => { const p = { path: u.path, thumb_path: u.thumb_path, blur: u.blur, w: u.width, h: u.height }; photos.push(p); added.push(p); });
          prog.textContent = ''; drawStrip();
        } catch (e) { prog.textContent = ''; toastError(e); }
      }
      drawStrip();
      const save = h('button', { type: 'submit', class: 'btn primary block' }, m ? 'Save' : 'Save memory');
      return h('form', { class: 'sheet-body', onsubmit: (e) => { e.preventDefault(); if (!title.value.trim()) return title.focus(); busy(save, async () => {
        const row = { title: title.value.trim(), note: note.value.trim(), happened_on: date.value || null, photos };
        if (m) await q(() => sb.from('us_memories').update(row).eq('id', m.id));
        else await q(() => sb.from('us_memories').insert(row));
        const removed = (m?.photos || []).filter(p => !photos.some(x => x.path === p.path));
        if (removed.length) removeFiles(removed.flatMap(p => [p.path, p.thumb_path]));
        added.length = 0;
        close(); toast('Memory saved', { type: 'ok' }); memories();
      }); } },
        h('div', { class: 'field' }, h('label', { for: 'mem-title' }, 'Title'), title),
        h('div', { class: 'field' }, h('label', { for: 'mem-date' }, 'When'), date),
        h('div', { class: 'field' }, h('span', { class: 'label' }, 'Photos'), strip, prog),
        h('div', { class: 'field' }, h('label', { for: 'mem-note' }, 'Note'), note),
        save);
    }, { title: m ? 'Edit memory' : 'New memory', wide: true, onClose: () => { if (added.length) removeFiles(added.flatMap(p => [p.path, p.thumb_path])); } });
  }

  // ---------- album ----------
  async function album() {
    panel.replaceChildren(spinner());
    const addBtn = h('button', { type: 'button', class: 'btn primary small' }, icon('plus'), 'Add photos');
    const bar = h('i'); const prog = h('div', { class: 'progress', hidden: true, role: 'progressbar', 'aria-label': 'Upload progress' }, bar);
    const progText = h('span', { class: 'hint', 'aria-live': 'polite' });
    addBtn.onclick = async () => {
      const files = (await pickFiles({ multiple: true })).slice(0, 20);
      if (!files.length) return;
      addBtn.disabled = true; prog.hidden = false;
      let up = [];
      try {
        up = await uploadPhotos(files, `us/${state.me.id}`, (f, t) => { bar.style.transform = `scaleX(${f})`; progText.textContent = t; });
        await q(() => sb.from('us_photos').insert(up.map(u => ({ path: u.path, thumb_path: u.thumb_path, blur: u.blur, width: u.width, height: u.height }))));
        toast(`Added ${up.length} photo${up.length > 1 ? 's' : ''}`, { type: 'ok' });
        album();
      } catch (e) { removeFiles(up.flatMap(u => [u.path, u.thumb_path])); toastError(e); addBtn.disabled = false; prog.hidden = true; progText.textContent = ''; }
    };
    try {
      const photos = await q(() => sb.from('us_photos').select('*').order('created_at', { ascending: false }).limit(300), { retry: true });
      const head = h('div', { class: 'section row between' }, h('span', { class: 'muted' }, `${photos.length} memories`), addBtn);
      if (!photos.length) { panel.replaceChildren(head, h('div', { class: 'section' }, prog, progText), empty('image', 'Our album is waiting', 'Add the photos that only the two of you should see.')); return; }
      panel.replaceChildren(head, h('div', { class: 'section', style: { paddingTop: 0 } }, prog, progText),
        h('div', { class: 'grid' }, photos.map(p => {
          const tile = h('button', { type: 'button', class: 'media-tile', style: { padding: 0, border: 0, aspectRatio: '1', display: 'block', width: '100%' }, 'aria-label': p.caption || 'Open photo' },
            mediaImg({ path: p.path, thumb: p.thumb_path, blur: p.blur, preferThumb: true, alt: p.caption || '' }));
          tile.firstChild.style.height = '100%';
          tile.onclick = () => lightbox(p, p.caption);
          tile.oncontextmenu = (e) => { e.preventDefault(); photoMenu(p, tile); };
          let t; tile.onpointerdown = () => { t = setTimeout(() => photoMenu(p, tile), 500); };
          tile.onpointerup = tile.onpointerleave = () => clearTimeout(t);
          return tile;
        })),
        h('p', { class: 'hint center', style: { padding: '10px' } }, 'Long-press a photo to add a caption or delete it.'));
    } catch (e) { panel.replaceChildren(errorBox(e, album)); }
  }
  function photoMenu(p, anchor) {
    menu([
      { label: 'Edit caption', icon: 'edit', onClick: async () => {
        const c = await promptDialog('Caption', { value: p.caption, maxLength: 300 });
        if (c == null) return;
        try { await q(() => sb.from('us_photos').update({ caption: c.trim() }).eq('id', p.id)); toast('Saved'); album(); } catch (e) { toastError(e); }
      } },
      { label: 'Delete photo', icon: 'trash', danger: true, onClick: async () => {
        if (!(await confirmDialog('Delete this photo?', { ok: 'Delete', danger: true }))) return;
        try { await q(() => sb.from('us_photos').delete().eq('id', p.id)); removeFiles([p.path, p.thumb_path]); album(); } catch (e) { toastError(e); }
      } },
    ], { anchor, title: 'Photo options' });
  }

  // ---------- love notes ----------
  async function notes() {
    panel.replaceChildren(spinner());
    const ta = h('textarea', { class: 'input', id: 'note-body', maxLength: 500, rows: 3, placeholder: 'Write something sweet…' });
    const picks = h('div', { class: 'color-pick', role: 'radiogroup', 'aria-label': 'Note colour' }, COLORS.map((c, i) => [
      h('input', { type: 'radio', name: 'note-color', id: `nc-${c}`, value: c, checked: i === 0 }),
      h('label', { for: `nc-${c}`, style: { background: COLOR_HEX[c] }, title: c }, h('span', { class: 'sr-only' }, c))]));
    const post = h('button', { type: 'submit', class: 'btn primary' }, 'Pin note');
    const form = h('form', { class: 'section', onsubmit: (e) => { e.preventDefault(); busy(post, async () => {
      const text = ta.value.trim();
      if (!text) { ta.focus(); return; }
      const color = picks.querySelector('input:checked')?.value || 'pink';
      await q(() => sb.from('love_notes').insert({ body: text, color }));
      ta.value = ''; floatHearts(post, 8); drawNotes();
    }); } }, h('label', { class: 'label', for: 'note-body' }, 'New love note'), ta,
      h('div', { class: 'row between', style: { marginTop: '10px' } }, picks, post));
    const wall = h('div', { class: 'notes', 'aria-live': 'polite' });
    panel.replaceChildren(form, wall);

    async function drawNotes() {
      try {
        const rows = await q(() => sb.from('love_notes').select('*').order('created_at', { ascending: false }).limit(200), { retry: true });
        await getProfiles(rows.map(r => r.author_id)).catch(() => {});
        if (!rows.length) { wall.replaceChildren(h('p', { class: 'center muted', style: { columnSpan: 'all' } }, 'No notes yet. Leave the first one.')); return; }
        wall.replaceChildren(...rows.map((n, i) => {
          const el = h('article', { class: `note ${n.color}` },
            h('p', null, n.body),
            h('div', { class: 'meta' }, h('span', null, `— ${cachedProfile(n.author_id)?.display_name || 'Love'}, ${timeAgo(n.created_at)}`),
              n.author_id === state.me.id ? h('button', { type: 'button', 'aria-label': 'Delete note', onclick: async () => {
                if (!(await confirmDialog('Delete this note?', { ok: 'Delete', danger: true }))) return;
                try { await q(() => sb.from('love_notes').delete().eq('id', n.id)); drawNotes(); } catch (e) { toastError(e); }
              } }, icon('trash')) : null));
          el.style.setProperty('--rot', `${((i * 37) % 5) - 2}deg`);
          return el;
        }));
      } catch (e) { wall.replaceChildren(errorBox(e, drawNotes)); }
    }
    drawNotes();
  }

  // the two of us, for the hero
  try {
    const pair = await q(() => sb.from('profiles').select('id,display_name,avatar_path').in('role', ['owner', 'partner']));
    const { avatar } = await import('../storage/media.js');
    state.usPair = pair.map(p => avatar(p, 46));
    drawHero();
  } catch {}
  select(['notes', 'album', 'memories'].includes(params?.tab) ? params.tab : 'memories');
}
