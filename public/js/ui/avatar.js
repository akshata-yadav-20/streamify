import { el, initials } from '../utils/dom.js';

/**
 * Avatar node: uploaded image when present, otherwise generated initials.
 * @param {{ name: string, avatarUrl?: string }} user
 * @param {string} [extraClass]
 */
export function avatarNode(user, extraClass = '') {
  const node = el('span', { class: `avatar ${extraClass}`.trim(), 'aria-hidden': 'true' });
  if (user.avatarUrl) node.append(el('img', { src: user.avatarUrl, alt: '' }));
  else node.textContent = initials(user.name);
  return node;
}
