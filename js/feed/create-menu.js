// "Create" pop-up: Photos · Videos · Reel · Story. Each opens its own posting page.
import { h, icon, popover } from '../core/ui.js';
import { go } from '../core/router.js';

const ITEMS = [
  { id: 'photos', label: 'Photos', sub: 'Up to 10, with crop', icon: 'image', tint: 't-rose' },
  { id: 'videos', label: 'Videos', sub: 'A post with clips', icon: 'video', tint: 't-sky' },
  { id: 'reel', label: 'Reel', sub: 'One vertical video', icon: 'reels', tint: 't-violet' },
  { id: 'story', label: 'Story', sub: '24 hours, stickers', icon: 'sticker', tint: 't-amber' },
];

/** Opens the Create pop-up next to an element (or a point). */
export function openCreate(anchor, { onStory } = {}) {
  return popover(anchor, (close) => h('div', { class: 'create-pop', role: 'menu', 'aria-label': 'Create' },
    h('div', { class: 'create-head' }, h('b', null, 'Create')),
    h('div', { class: 'create-grid' }, ITEMS.map(it => h('button', {
      type: 'button', role: 'menuitem', class: `create-tile ${it.tint}`,
      onclick: async () => {
        close();
        if (it.id === 'story') {
          const { addStory } = await import('../stories/stories.js');
          addStory(anchor instanceof Element && anchor.isConnected ? anchor : document.querySelector('.tab-new') || document.body, onStory || (() => {}));
        } else go(`/new/${it.id}`);
      },
    }, h('span', { class: 'ct-ic' }, icon(it.icon)), h('span', { class: 'ct-label' }, it.label), h('span', { class: 'ct-sub' }, it.sub))))),
  { label: 'Create', className: 'create-popover' });
}

/** Tab bar "+" and side menu "Create" open the pop-up instead of a page. */
export function bindCreateButtons() {
  for (const a of document.querySelectorAll('.tabbar a[data-tab="new"], .sidenav a[data-tab="new"]')) {
    if (a._create) continue;
    a._create = true;
    a.addEventListener('click', (e) => { e.preventDefault(); openCreate(a); });
  }
}
