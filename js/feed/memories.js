// "On this day": my posts (and posts I'm tagged in) from this date in earlier years.
import { read } from '../core/supa.js';
import { h, topbar, spinner, empty, errorBox } from '../core/ui.js';
import { postCard } from './post-card.js';

export default async function render(root) {
  const today = new Date();
  root.append(topbar({ title: 'On this day', back: true }));
  const body = h('div', null, spinner());
  root.append(body);
  try {
    const posts = await read('on_this_day', { p_month: today.getMonth() + 1, p_day: today.getDate() });
    if (!posts.length) {
      body.replaceChildren(empty('history', 'No memories today', `Posts you shared on ${today.toLocaleDateString(undefined, { day: 'numeric', month: 'long' })} in earlier years will show up here.`));
      return;
    }
    // Grouped by year, newest first.
    const byYear = new Map();
    posts.forEach(p => { const y = new Date(p.created_at).getFullYear(); if (!byYear.has(y)) byYear.set(y, []); byYear.get(y).push(p); });
    body.replaceChildren(...[...byYear].flatMap(([y, list]) => {
      const ago = today.getFullYear() - y;
      return [h('h2', { class: 'memory-year' }, `${ago} year${ago === 1 ? '' : 's'} ago`, h('span', { class: 'muted' }, ` · ${y}`)),
        ...list.map((p, i) => postCard(p, { eagerFirst: i === 0 }))];
    }));
  } catch (e) { body.replaceChildren(errorBox(e, () => { root.replaceChildren(); render(root); })); }
}
