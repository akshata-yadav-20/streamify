import { el, clear } from '../utils/dom.js';

/**
 * Full-screen mesh call UI: a grid of participant tiles, local preview,
 * media controls. Used by group calls and meeting links.
 * Exports mount(container) / unmount().
 */

let root = null;
let overlay = null;
let gridEl = null;
let titleEl = null;
let countEl = null;
let micButton = null;
let camButton = null;
let localVideo = null;
let localTile = null;

let tiles = new Map(); // userId -> { tile, video, nameEl, statusEl }
let memberNames = new Map(); // userId -> name
let handlers = {};

function control(emoji, label, onClick) {
  return el(
    'button',
    { class: 'call-control', type: 'button', 'aria-label': label, title: label, onClick },
    emoji
  );
}

function build() {
  localVideo = el('video', {
    class: 'room-tile__video',
    autoplay: true,
    playsinline: true,
    muted: true,
  });
  localTile = el(
    'div',
    { class: 'room-tile room-tile--local' },
    localVideo,
    el('span', { class: 'room-tile__name' }, 'You')
  );

  gridEl = el('div', { class: 'room-grid', 'aria-label': 'Call participants' }, localTile);

  titleEl = el('h2', { class: 'room-title' }, 'Call');
  countEl = el('span', { class: 'room-count' }, '');

  micButton = control('🎤', 'Mute microphone', () => handlers.onToggleMic?.());
  camButton = control('📷', 'Turn camera off', () => handlers.onToggleCam?.());

  overlay = el(
    'div',
    {
      class: 'room-overlay',
      hidden: true,
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': 'Group call',
    },
    el('header', { class: 'room-header' }, el('div', {}, titleEl, countEl)),
    gridEl,
    el(
      'div',
      { class: 'room-controls' },
      micButton,
      camButton,
      el(
        'button',
        {
          class: 'call-control call-control--end',
          type: 'button',
          'aria-label': 'Leave call',
          onClick: () => handlers.onLeave?.(),
        },
        '📞'
      )
    )
  );
}

/* ---------------- Tiles ---------------- */

function ensureTile(userId) {
  if (tiles.has(userId)) return tiles.get(userId);

  const video = el('video', { class: 'room-tile__video', autoplay: true, playsinline: true });
  const nameEl = el('span', { class: 'room-tile__name' }, memberNames.get(userId) ?? '');
  const statusEl = el('span', { class: 'room-tile__status' });
  const tile = el('div', { class: 'room-tile' }, video, nameEl, statusEl);

  gridEl.append(tile);
  const entry = { tile, video, nameEl, statusEl };
  tiles.set(userId, entry);
  return entry;
}

export function setRemoteStream(userId, stream) {
  ensureTile(userId).video.srcObject = stream;
}

export function setPeerState(userId, connectionState) {
  const entry = tiles.get(userId);
  if (!entry) return;
  entry.statusEl.textContent =
    connectionState === 'connected'
      ? ''
      : connectionState === 'failed'
        ? 'connection failed'
        : connectionState;
}

export function setPeerMedia(userId, { kind, enabled }) {
  const entry = tiles.get(userId);
  if (!entry) return;
  const icon = kind === 'audio' ? (enabled ? '' : '🔇') : enabled ? '' : '🚫';
  entry.statusEl.textContent = icon;
}

export function removeTile(userId) {
  const entry = tiles.get(userId);
  if (!entry) return;
  entry.tile.remove();
  tiles.delete(userId);
  memberNames.delete(userId);
}

export function setMembers(members) {
  memberNames = new Map(members.map((m) => [m.id, m.name]));
  countEl.textContent = `${members.length} participant${members.length === 1 ? '' : 's'}`;
  for (const [userId, entry] of tiles) {
    entry.nameEl.textContent = memberNames.get(userId) ?? '';
  }
}

/* ---------------- Room lifecycle ---------------- */

export function configure(nextHandlers) {
  handlers = { ...handlers, ...nextHandlers };
}

export function mount(container) {
  root = container;
  build();
  clear(root);
  root.append(overlay);
}

export function showRoom({ title, localStream }) {
  titleEl.textContent = title;
  localVideo.srcObject = localStream;
  for (const entry of tiles.values()) entry.tile.remove();
  tiles.clear();
  overlay.hidden = false;
}

export function hideRoom() {
  overlay.hidden = true;
  localVideo.srcObject = null;
  for (const entry of tiles.values()) entry.tile.remove();
  tiles.clear();
  countEl.textContent = '';
}

export function setMicEnabled(enabled) {
  micButton.textContent = enabled ? '🎤' : '🔇';
  micButton.classList.toggle('call-control--off', !enabled);
  micButton.setAttribute('aria-pressed', String(!enabled));
}

export function setCamEnabled(enabled) {
  camButton.textContent = enabled ? '📷' : '🚫';
  camButton.classList.toggle('call-control--off', !enabled);
  camButton.setAttribute('aria-pressed', String(!enabled));
}

export function unmount() {
  clear(root);
  root = null;
}
