// "Us" — the couple space (owner + partner only; enforced by the database).
// Days-together counter, a private shared album and a love-notes wall.
import { sb, q } from '../core/supa.js';
import { state, isUsMember, getProfiles, cachedProfile } from '../core/store.js';
import { h, icon, topbar, sheet, spinner, empty, errorBox, menu, confirmDialog, promptDialog, toast, toastError, timeAgo, busy } from '../core/ui.js';
import { mediaImg, lightbox, pickFiles, uploadPhotos, removeFiles } from '../storage/media.js';
import { floatHearts } from '../core/fx.js';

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
    const hearts = h('div', { class: 'bg-hearts', 'aria-hidden': 'true' }, Array.from({ length: 8 }, (_, i) => {
      const s = h('span', null, icon(i % 2 ? 'heartFill' : 'flower'));
      s.style.left = `${8 + i * 12}%`; s.style.animationDelay = `${-i * 1.1}s`;
      return s;
    }));
    let main;
    if (space.together_since) {
      const start = new Date(space.together_since + 'T00:00:00');
      const days = Math.floor((Date.now() - start) / 86400000) + 1;
      main = [h('div', { class: 'us-days' }, days > 0 ? days.toLocaleString() : '0'),
        h('div', { class: 'sub' }, days > 0 ? `day${days === 1 ? '' : 's'} together since ${start.toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}` : 'Counting down to our day'),
        milestone(days)];
    } else main = [h('p', { class: 'sub' }, 'Set the day your story began to start the counter.')];
    hero.replaceChildren(hearts, h('h2', null, space.title || 'Us'), ...main,
      h('button', { type: 'button', class: 'btn small', style: { marginTop: '14px', background: 'rgba(255,255,255,.22)', color: 'inherit', borderColor: 'rgba(255,255,255,.4)' }, onclick: editSpace }, icon('edit'), 'Edit'));
  }
  function milestone(days) {
    const next = [100, 365, 500, 730, 1000, 1095, 1461, 1826, 2000, 2500, 3000, 3650, 5000].find(m => m > days);
    if (!next) return null;
    return h('div', { class: 'sub small', style: { marginTop: '6px' } }, `${(next - days).toLocaleString()} days until day ${next.toLocaleString()}`);
  }
  function editSpace() {
    sheet((close) => {
      const title = h('input', { class: 'input', id: 'us-title', maxLength: 40, value: space.title || 'Us' });
      const date = h('input', { class: 'input', id: 'us-date', type: 'date', value: space.together_since || '', max: new Date().toISOString().slice(0, 10) });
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
  const tabAlbum = h('button', { type: 'button', role: 'tab', 'aria-selected': 'true', id: 'tab-album', 'aria-controls': 'panel-us' }, 'Album');
  const tabNotes = h('button', { type: 'button', role: 'tab', 'aria-selected': 'false', id: 'tab-notes', 'aria-controls': 'panel-us' }, 'Love notes');
  const panel = h('div', { id: 'panel-us', role: 'tabpanel' });
  const select = (which) => {
    tabAlbum.setAttribute('aria-selected', String(which === 'album'));
    tabNotes.setAttribute('aria-selected', String(which === 'notes'));
    which === 'album' ? album() : notes();
  };
  tabAlbum.onclick = () => select('album'); tabNotes.onclick = () => select('notes');
  body.replaceChildren(hero, h('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Us space' }, tabAlbum, tabNotes), panel);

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

  select(params?.tab === 'notes' ? 'notes' : 'album');
}
