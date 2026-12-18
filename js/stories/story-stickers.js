// Interactive story stickers (Orbi's own designs): poll, question box, quiz, emoji slider,
// countdown, @mention and location. They are saved with the story (stories.stickers) and
// drawn on top of the photo, so viewers can tap them. Answers go through respond_story();
// the owner sees everything through story_results().
// Decorative stickers (text, emoji, clock, drawing, filters) are painted into the photo instead.
import { rpc, read } from '../core/supa.js';
import { h, icon, sheet, toast, toastError, personLink, timeAgo } from '../core/ui.js';
import { avatar } from '../storage/media.js';
import { memberPicker } from '../groups/member-picker.js';

export const INTERACTIVE = new Set(['poll', 'question', 'quiz', 'slider', 'countdown', 'mention', 'location']);
export const STICKER_TILES = [
  { type: 'time', label: 'Clock', icon: 'clock' },
  { type: 'countdown', label: 'Countdown', icon: 'calendar' },
  { type: 'poll', label: 'Poll', icon: 'chart' },
  { type: 'question', label: 'Questions', icon: 'help' },
  { type: 'quiz', label: 'Quiz', icon: 'check' },
  { type: 'slider', label: 'Emoji slider', icon: 'heart' },
  { type: 'mention', label: 'Mention', icon: 'at' },
  { type: 'location', label: 'Location', icon: 'globe' },
  { type: 'emoji', label: 'Emoji', icon: 'smile' },
];

const pct = (n, total) => (total ? Math.round((n / total) * 100) : 0);
function remaining(at) {
  const ms = new Date(at) - Date.now();
  if (ms <= 0) return 'Now!';
  const d = Math.floor(ms / 864e5), hh = Math.floor(ms / 36e5) % 24, mm = Math.floor(ms / 6e4) % 60;
  return d ? `${d}d ${hh}h ${mm}m` : hh ? `${hh}h ${mm}m` : `${mm}m ${Math.floor(ms / 1000) % 60}s`;
}

// ---------------------------------------------------------------------------
// The sticker's face. mode: 'edit' (in the editor), 'view' (a viewer), 'owner' (my own story)
// ctx: { story, results, onAnswered, pause, resume, close }
// ---------------------------------------------------------------------------
export function stickerFace(st, mode = 'edit', ctx = {}) {
  const live = mode === 'view' || mode === 'owner';
  const mine = ctx.story?.my_responses?.[st.id];
  const box = h('div', { class: `isticker is-${st.type}`, dataset: { sid: st.id } });
  const stop = (e) => e.stopPropagation();

  if (st.type === 'poll' || st.type === 'quiz') {
    box.append(h('div', { class: 'is-q' }, st.question));
    const opts = h('div', { class: 'is-opts' });
    const drawOpts = (summary) => {
      const total = summary?.count || 0;
      const chosen = summary?.mine?.option ?? mine?.option;
      const answered = chosen != null || mode === 'owner';
      opts.replaceChildren(...st.options.map((o, i) => {
        const n = Number(summary?.options?.[i] || 0);
        const b = h('button', { type: 'button', class: 'is-opt', disabled: !live || mode === 'owner' || (st.type === 'quiz' && chosen != null) });
        if (st.type === 'quiz' && answered) {
          if (i === st.answer) b.classList.add('right');
          else if (i === chosen) b.classList.add('wrong');
        }
        if (i === chosen) b.classList.add('chosen');
        b.append(h('span', { class: 'is-otext' }, st.type === 'quiz' ? `${'ABCD'[i]}  ${o}` : o));
        if (answered && st.type === 'poll' && summary) {
          b.style.setProperty('--p', `${pct(n, total)}%`);
          b.classList.add('show-p');
          b.append(h('span', { class: 'is-pct' }, `${pct(n, total)}%`));
        }
        b.onpointerdown = stop;
        b.onclick = async (e) => { e.stopPropagation(); if (!live || mode === 'owner') return; await answer({ option: i }, (s) => drawOpts(s)); };
        return b;
      }));
    };
    box.append(opts);
    drawOpts(mine ? { mine: { option: mine.option } } : null);
    if (live && (mine || mode === 'owner')) loadSummary((s) => drawOpts(s));
  } else if (st.type === 'question') {
    box.append(h('div', { class: 'is-q' }, st.prompt || 'Ask me a question'),
      h('div', { class: 'is-input' }, mode === 'owner' ? 'See answers' : live ? 'Tap to answer' : 'Viewers type here'));
    if (live) box.onclick = (e) => { e.stopPropagation(); mode === 'owner' ? ownerSheet() : askSheet(); };
  } else if (st.type === 'slider') {
    const range = h('input', { type: 'range', min: '0', max: '100', value: String(Math.round((mine?.value ?? 0.5) * 100)), class: 'is-range', 'aria-label': st.prompt || 'Slider', disabled: !live || mode === 'owner' });
    const thumb = h('span', { class: 'is-thumb', 'aria-hidden': 'true' }, st.emoji || '😍');
    const placeThumb = () => { thumb.style.left = `${range.value}%`; };
    range.addEventListener('input', placeThumb); placeThumb();
    const avg = h('i', { class: 'is-avg', hidden: true });
    const track = h('div', { class: 'is-track' }, range, avg, thumb);
    if (st.prompt) box.append(h('div', { class: 'is-q' }, st.prompt));
    box.append(track);
    const showAvg = (s) => { if (s?.average == null) return; avg.hidden = false; avg.style.left = `${s.average * 100}%`; };
    if (live) {
      range.onpointerdown = (e) => { e.stopPropagation(); ctx.pause?.(); };
      range.onchange = async () => { await answer({ value: Number(range.value) / 100 }, showAvg); ctx.resume?.(); };
      if (mine || mode === 'owner') loadSummary(showAvg);
    }
  } else if (st.type === 'countdown') {
    const left = h('div', { class: 'is-time' }, remaining(st.at));
    box.append(h('div', { class: 'is-q' }, st.title || 'Countdown'), left,
      h('div', { class: 'is-sub' }, new Date(st.at).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })));
    const t = setInterval(() => { if (!box.isConnected) clearInterval(t); else left.textContent = remaining(st.at); }, 1000);
    if (live && mode !== 'owner') {
      const going = h('button', { type: 'button', class: 'is-going', 'aria-pressed': String(!!mine) }, mine ? "You're in" : "I'll be there");
      going.onpointerdown = stop;
      going.onclick = async (e) => { e.stopPropagation(); if (going.getAttribute('aria-pressed') === 'true') return; await answer({ remind: true }, () => { going.setAttribute('aria-pressed', 'true'); going.textContent = "You're in"; }); };
      box.append(going);
    } else if (mode === 'owner') {
      box.onclick = (e) => { e.stopPropagation(); ownerSheet(); };
    }
  } else if (st.type === 'mention') {
    box.append(h('span', { class: 'is-at' }, '@'), h('span', null, st.name || 'someone'));
    if (live && st.user_id) box.onclick = (e) => { e.stopPropagation(); ctx.close?.(); location.hash = `#/profile/${st.user_id}`; };
  } else if (st.type === 'location') {
    box.append(icon('globe'), h('span', null, st.name || 'Somewhere'));
    if (live) box.onclick = (e) => { e.stopPropagation(); window.open(`https://www.google.com/maps/search/${encodeURIComponent(st.name || '')}`, '_blank', 'noopener'); };
  }
  if (mode === 'owner' && ['poll', 'quiz', 'slider'].includes(st.type)) {
    box.append(h('button', { type: 'button', class: 'is-results', onpointerdown: stop, onclick: (e) => { e.stopPropagation(); ownerSheet(); } }, 'See results'));
  }
  return box;

  async function answer(value, then) {
    try {
      const s = await rpc('respond_story', { p_story: ctx.story.id, p_sticker: st.id, p_value: value });
      ctx.story.my_responses = { ...(ctx.story.my_responses || {}), [st.id]: s.mine || value };
      then?.(s);
      if (st.type === 'quiz') toast(value.option === st.answer ? 'Correct!' : 'Not quite');
    } catch (e) { toastError(e); }
  }
  async function loadSummary(then) {
    try { then(await read('story_sticker_summary', { p_story: ctx.story.id, p_sticker: st.id })); } catch {}
  }
  function askSheet() {
    ctx.pause?.();
    sheet((close) => {
      const ta = h('textarea', { class: 'input', rows: 3, maxLength: 300, placeholder: 'Type your answer…', autofocus: true, 'aria-label': 'Your answer' });
      const send = h('button', { type: 'button', class: 'btn primary block', style: { marginTop: '10px' } }, 'Send');
      send.onclick = async () => {
        if (!ta.value.trim()) return ta.focus();
        send.disabled = true;
        await answer({ text: ta.value.trim() }, () => { close(); toast('Sent — only they can see your answer'); });
        send.disabled = false;
      };
      return h('div', { class: 'sheet-body' }, h('p', { class: 'is-sheet-q' }, st.prompt || 'Ask me a question'), ta, send);
    }, { title: 'Answer', onClose: () => ctx.resume?.() });
  }
  async function ownerSheet() {
    ctx.pause?.();
    const body = h('div', { class: 'sheet-body' }, h('div', { class: 'loading' }, h('div', { class: 'spinner' })));
    sheet(body, { title: { poll: 'Poll results', quiz: 'Quiz answers', slider: 'Slider answers', question: 'Answers', countdown: 'Who is coming' }[st.type] || 'Results', onClose: () => ctx.resume?.(), wide: true });
    try {
      const all = (await read('story_results', { p_story: ctx.story.id }))[st.id];
      const answers = all?.answers || [];
      if (!answers.length) { body.replaceChildren(h('p', { class: 'muted center' }, 'No answers yet.')); return; }
      const label = (v) => (st.type === 'poll' || st.type === 'quiz') ? st.options[v.option] + (st.type === 'quiz' ? (v.option === st.answer ? ' ✓' : ' ✗') : '')
        : st.type === 'slider' ? `${Math.round(v.value * 100)}%` : st.type === 'question' ? v.text : "I'll be there";
      body.replaceChildren(h('p', { class: 'muted small', style: { marginTop: 0 } }, `${answers.length} ${answers.length === 1 ? 'answer' : 'answers'}`),
        ...answers.map(a => h('div', { class: 'list-item' },
          personLink(a.user.id, avatar(a.user, 36), { label: a.user.display_name, onclick: () => ctx.close?.() }),
          h('div', { class: 'grow' }, h('div', { class: 'name' }, a.user.display_name), h('div', { class: st.type === 'question' ? '' : 'sub' }, label(a.value))),
          h('span', { class: 'muted small' }, timeAgo(a.at)))));
    } catch (e) { body.replaceChildren(h('p', { class: 'center' }, e.message)); }
  }
}

// ---------------------------------------------------------------------------
// Overlay for the viewer: places every sticker where its maker put it.
// ---------------------------------------------------------------------------
export function stickerOverlay(story, mode, ctx) {
  const list = (story.stickers || []).filter(s => INTERACTIVE.has(s.type));
  if (!list.length) return null;
  const layer = h('div', { class: 'story-overlay' });
  for (const st of list) {
    const face = stickerFace(st, mode, { ...ctx, story });
    const wrap = h('div', { class: 'is-wrap', style: { left: `${st.x * 100}%`, top: `${st.y * 100}%`, transform: `translate(-50%, -50%) rotate(${st.rot || 0}rad) scale(${st.scale || 1})` } }, face);
    layer.append(wrap);
  }
  return layer;
}

// ---------------------------------------------------------------------------
// Editor forms. Each returns the sticker's data, or null when cancelled.
// They open as a panel inside the editor (host), never over another pop-up.
// ---------------------------------------------------------------------------
export function stickerForm(host, type, existing = {}) {
  return new Promise((resolve) => {
    let result = null;
    const close = () => { panel.remove(); resolve(result); };
    const field = (props) => h('input', { class: 'se-in', ...props });
    let body, read2;
    if (type === 'poll' || type === 'quiz') {
      const q = field({ maxLength: 80, placeholder: type === 'quiz' ? 'Ask a quiz question…' : 'Ask a question…', value: existing.question || '', 'aria-label': 'Question' });
      let answer = existing.answer ?? 0;
      const opts = h('div', { class: 'se-opts' });
      const addOpt = (v = '') => {
        if (opts.children.length >= 4) return;
        const i = opts.children.length;
        const inp = field({ maxLength: 40, placeholder: type === 'poll' ? ['Yes', 'No', 'Maybe', 'Other'][i] : `Answer ${'ABCD'[i]}`, value: v, 'aria-label': `Option ${i + 1}` });
        const row = h('div', { class: 'se-opt-row' }, inp);
        if (type === 'quiz') {
          const mark = h('button', { type: 'button', class: 'se-right', 'aria-label': `Mark answer ${'ABCD'[i]} as correct`, 'aria-pressed': String(i === answer) }, icon('check'));
          mark.onclick = () => { answer = i; opts.querySelectorAll('.se-right').forEach((b, j) => b.setAttribute('aria-pressed', String(j === answer))); };
          row.append(mark);
        }
        opts.append(row);
      };
      (existing.options?.length ? existing.options : ['', '']).forEach(addOpt);
      body = [q, opts, h('button', { type: 'button', class: 'se-link', onclick: () => addOpt() }, '+ Add option'),
        type === 'quiz' ? h('p', { class: 'se-hint' }, 'Tap ✓ next to the right answer.') : ''];
      read2 = () => {
        const options = [...opts.querySelectorAll('input')].map((x, i) => x.value.trim() || (type === 'poll' && i < 2 ? ['Yes', 'No'][i] : '')).filter(Boolean);
        if (!q.value.trim()) { q.focus(); return null; }
        if (options.length < 2) { toast('Add at least two options.'); return null; }
        return { question: q.value.trim(), options, ...(type === 'quiz' ? { answer: Math.min(answer, options.length - 1) } : {}) };
      };
    } else if (type === 'question') {
      const p = field({ maxLength: 80, placeholder: 'Ask me a question', value: existing.prompt || '', 'aria-label': 'Prompt' });
      body = [p]; read2 = () => ({ prompt: p.value.trim() || 'Ask me a question' });
    } else if (type === 'slider') {
      const p = field({ maxLength: 60, placeholder: 'Ask something… (optional)', value: existing.prompt || '', 'aria-label': 'Question' });
      let emoji = existing.emoji || '😍';
      const picks = h('div', { class: 'se-emojis' }, ['😍', '🔥', '😂', '🥹', '💯', '🎉', '❤️', '😮'].map(e => {
        const b = h('button', { type: 'button', 'aria-pressed': String(e === emoji), onclick: () => { emoji = e; picks.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x.textContent === e))); } }, e);
        return b;
      }));
      body = [p, picks]; read2 = () => ({ prompt: p.value.trim(), emoji });
    } else if (type === 'countdown') {
      const t = field({ maxLength: 40, placeholder: 'Countdown name', value: existing.title || '', 'aria-label': 'Countdown name' });
      const d = new Date(Date.now() + 864e5); d.setMinutes(0, 0, 0);
      const local = (x) => new Date(x - x.getTimezoneOffset() * 6e4).toISOString().slice(0, 16);
      const when = field({ type: 'datetime-local', value: existing.at ? local(new Date(existing.at)) : local(d), 'aria-label': 'Ends at' });
      body = [t, when];
      read2 = () => {
        const at = new Date(when.value);
        if (!when.value || Number.isNaN(+at) || at < Date.now()) { toast('Pick a time in the future.'); return null; }
        return { title: t.value.trim() || 'Countdown', at: at.toISOString() };
      };
    } else if (type === 'location') {
      const p = field({ maxLength: 60, placeholder: 'Place name (e.g. Cox’s Bazar beach)', value: existing.name || '', 'aria-label': 'Place' });
      body = [p]; read2 = () => (p.value.trim() ? { name: p.value.trim() } : (p.focus(), null));
    } else if (type === 'mention') {
      const pick = memberPicker({ single: true, onPick: ([p]) => { result = { user_id: p.id, name: p.display_name }; close(); } });
      body = [pick]; read2 = null;
    }
    const done = h('button', { type: 'button', class: 'btn primary small', hidden: !read2 }, 'Done');
    done.onclick = () => { const v = read2?.(); if (v) { result = v; close(); } };
    const panel = h('div', { class: `se-text-panel se-form se-form-${type}`, role: 'dialog', 'aria-label': `${type} sticker` },
      h('div', { class: 'row between' }, h('button', { type: 'button', class: 'btn small', onclick: close }, 'Cancel'),
        h('b', { class: 'se-form-title' }, STICKER_TILES.find(t => t.type === type)?.label || ''), done),
      h('div', { class: 'se-form-body' }, body));
    host.append(panel);
    panel.querySelector('input, textarea')?.focus();
  });
}
