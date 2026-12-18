// Your activity: what you liked, commented, posted, saved and followed — newest first.
import { read } from '../core/supa.js';
import { h, icon, topbar, spinner, empty, errorBox, timeAgo, dayLabel } from '../core/ui.js';

const KIND = {
  like: ['heart', 'You liked a post'],
  comment: ['comment', 'You commented'],
  comment_like: ['heart', 'You liked a comment'],
  post: ['image', 'You shared a post'],
  save: ['bookmark', 'You saved a post'],
  story: ['sticker', 'You shared a story'],
  follow: ['userPlus', 'You followed'],
};
const FILTERS = [['all', 'All'], ['like', 'Likes'], ['comment', 'Comments'], ['post', 'Posts'], ['follow', 'Follows']];

export default async function render(root) {
  root.append(topbar({ title: 'Your activity', back: '#/settings' }));
  let filter = 'all';
  const tabs = h('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Filter activity' });
  const list = h('div', { role: 'list' }, spinner());
  root.append(tabs, list);
  let rows = [];
  try { rows = await read('my_activity', { p_limit: 300 }); }
  catch (e) { list.replaceChildren(errorBox(e)); return; }
  const draw = () => {
    tabs.replaceChildren(...FILTERS.map(([k, l]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(k === filter), onclick: () => { filter = k; draw(); } }, l)));
    const shown = rows.filter(r => filter === 'all' || r.kind === filter || (filter === 'like' && r.kind === 'comment_like'));
    if (!shown.length) { list.replaceChildren(empty('activity', 'Nothing here yet', 'What you do in the app shows up here — only you can see it.')); return; }
    let lastDay = '';
    list.replaceChildren(...shown.flatMap(r => {
      const day = dayLabel(r.at);
      const [ic, label] = KIND[r.kind] || ['activity', r.kind];
      const href = r.post_id ? `#/post/${r.post_id}` : r.user_id ? `#/profile/${r.user_id}` : r.kind === 'story' ? '#/profile' : null;
      const item = h(href ? 'a' : 'div', { class: 'list-item activity-row', href, role: 'listitem' },
        h('span', { class: 'soft-ic' }, icon(ic)),
        h('div', { class: 'grow' }, h('div', null, label, r.kind === 'follow' && r.body ? h('b', null, ' ' + r.body) : null),
          r.body && r.kind !== 'follow' ? h('div', { class: 'sub ellipsis' }, r.body) : null),
        h('time', { class: 'muted small', dateTime: r.at }, timeAgo(r.at)));
      const out = day !== lastDay ? [h('h3', { class: 'section-title' }, day), item] : [item];
      lastDay = day;
      return out;
    }));
  };
  draw();
}
