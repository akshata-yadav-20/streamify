/**
 * Safe text rendering for user content.
 * Everything returns DOM nodes built with textContent - never innerHTML.
 */

const URL_PATTERN = /(https?:\/\/[^\s<>"']+)/gi;

/**
 * Turn plain text into a fragment where URLs become safe links.
 * Only http(s) URLs are linked; everything else stays text.
 */
export function linkify(text) {
  const fragment = document.createDocumentFragment();
  const source = String(text ?? '');
  let lastIndex = 0;

  for (const match of source.matchAll(URL_PATTERN)) {
    const url = match[0];
    const index = match.index ?? 0;

    if (index > lastIndex) fragment.append(source.slice(lastIndex, index));

    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.textContent = url;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    fragment.append(anchor);

    lastIndex = index + url.length;
  }

  if (lastIndex < source.length) fragment.append(source.slice(lastIndex));
  return fragment;
}

/** Escape text for places where a string (not a node) is unavoidable. */
export function escapeHtml(text) {
  return String(text ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
