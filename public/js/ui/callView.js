import { el, clear, initials } from '../utils/dom.js';
import { formatDuration } from '../utils/time.js';
import { listDevices } from '../webrtc/media.js';

/**
 * Call UI: incoming-call modal (with ringtone) and the full-screen call view
 * (remote video, draggable local picture-in-picture, media controls,
 * device picker, in-call chat, emoji reactions, live captions,
 * status + duration).
 */

let root = null;
let incomingEl = null;
let callEl = null;

let remoteVideo = null;
let localVideo = null;
let localWrap = null;
let remotePlaceholder = null;
let incomingName = null;
let incomingAvatar = null;
let callerName = null;
let statusEl = null;
let durationEl = null;
let micButton = null;
let camButton = null;
let screenButton = null;
let captionButton = null;
let micSelect = null;
let camSelect = null;
let chatPanel = null;
let chatList = null;
let chatForm = null;
let chatInput = null;
let reactionBar = null;
let reactionsLayer = null;
let captionEl = null;

let handlers = {};
let ringtone = null;
let drag = null;
let captionTimer = null;

/* ---------------- Ringtone (Web Audio, no asset needed) ---------------- */

function startRingtone() {
  stopRingtone();
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const ctx = new AudioCtx();
    const beep = () => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0, ctx.currentTime);
      gain.gain.linearRampToValueAtTime(0.06, ctx.currentTime + 0.05);
      gain.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.5);
      osc.connect(gain).connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.55);
    };
    beep();
    ringtone = { ctx, interval: setInterval(beep, 1500) };
  } catch {
    /* Audio unavailable - the visual modal still works. */
  }
}

function stopRingtone() {
  if (!ringtone) return;
  clearInterval(ringtone.interval);
  ringtone.ctx.close().catch(() => {});
  ringtone = null;
}

/* ---------------- Build: incoming call ---------------- */

function buildIncoming() {
  incomingAvatar = el('span', { class: 'avatar avatar--lg', 'aria-hidden': 'true' }, '?');
  incomingName = el('h2', { class: 'incoming__name' }, '');

  incomingEl = el(
    'div',
    {
      class: 'call-incoming',
      hidden: true,
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': 'Incoming call',
    },
    el(
      'div',
      { class: 'call-incoming__card card' },
      incomingAvatar,
      incomingName,
      el('p', { class: 'incoming__hint' }, 'Incoming video call'),
      el(
        'div',
        { class: 'incoming__actions' },
        el(
          'button',
          { class: 'btn btn--danger', type: 'button', onClick: () => handlers.onDecline?.() },
          '📞 Decline'
        ),
        el(
          'button',
          { class: 'btn', type: 'button', onClick: () => handlers.onAccept?.() },
          '🎥 Accept'
        )
      )
    )
  );
}

/* ---------------- Build: call view ---------------- */

function control(emoji, label, onClick) {
  return el(
    'button',
    { class: 'call-control', type: 'button', 'aria-label': label, title: label, onClick },
    emoji
  );
}

function buildCallView() {
  remoteVideo = el('video', { class: 'call__remote-video', autoplay: true, playsinline: true });
  localVideo = el('video', {
    class: 'call__local-video',
    autoplay: true,
    playsinline: true,
    muted: true,
  });

  remotePlaceholder = el(
    'div',
    { class: 'call__remote-placeholder' },
    el('span', { class: 'avatar avatar--lg call__remote-avatar', 'aria-hidden': 'true' }, '?'),
    el('span', { class: 'call__remote-name' }, '')
  );

  callerName = el('span', { class: 'call__peer-name' });
  statusEl = el('span', { class: 'call__status' }, 'Calling…');
  durationEl = el('span', { class: 'call__duration' }, '00:00');

  micButton = el(
    'button',
    {
      class: 'call-control',
      type: 'button',
      'aria-label': 'Mute microphone',
      'aria-pressed': 'false',
      onClick: () => handlers.onToggleMic?.(),
    },
    '🎤'
  );

  camButton = el(
    'button',
    {
      class: 'call-control',
      type: 'button',
      'aria-label': 'Turn camera off',
      'aria-pressed': 'false',
      onClick: () => handlers.onToggleCam?.(),
    },
    '📷'
  );

  screenButton = control('🖥️', 'Share your screen', () => handlers.onToggleScreen?.());
  captionButton = control('CC', 'Toggle live captions', () => handlers.onToggleCaptions?.());

  micSelect = el('select', { class: 'select', 'aria-label': 'Microphone' });
  camSelect = el('select', { class: 'select', 'aria-label': 'Camera' });
  micSelect.addEventListener('change', () => handlers.onSwitchDevice?.('audio', micSelect.value));
  camSelect.addEventListener('change', () => handlers.onSwitchDevice?.('video', camSelect.value));

  localWrap = el('div', { class: 'call__local' }, localVideo);
  wireDrag(localWrap);

  // In-call chat
  chatList = el('ul', { class: 'call-chat__list', 'aria-label': 'In-call messages' });
  chatInput = el('input', {
    class: 'input call-chat__input',
    type: 'text',
    maxlength: '500',
    placeholder: 'Message the call…',
    'aria-label': 'Message the call',
  });
  chatForm = el(
    'form',
    { class: 'call-chat__form' },
    chatInput,
    el('button', { class: 'btn btn--small', type: 'submit' }, 'Send')
  );
  chatForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const text = chatInput.value.trim();
    if (!text) return;
    chatInput.value = '';
    handlers.onSendChat?.(text);
  });

  chatPanel = el(
    'aside',
    { class: 'call-chat', hidden: true, 'aria-label': 'In-call chat' },
    el('h3', { class: 'call-chat__title' }, 'In-call chat'),
    chatList,
    chatForm
  );

  // Emoji reactions
  reactionBar = el(
    'div',
    { class: 'call-reactions', hidden: true, role: 'group', 'aria-label': 'Send a reaction' },
    ['👍', '❤️', '😂', '🎉', '😮'].map((emoji) =>
      el(
        'button',
        {
          class: 'call-reactions__button',
          type: 'button',
          'aria-label': `React with ${emoji}`,
          onClick: () => {
            handlers.onReaction?.(emoji);
            reactionBar.hidden = true;
          },
        },
        emoji
      )
    )
  );

  reactionsLayer = el('div', { class: 'call-reactions-layer', 'aria-hidden': 'true' });
  captionEl = el('div', {
    class: 'call-captions',
    hidden: true,
    role: 'status',
    'aria-live': 'polite',
  });

  callEl = el(
    'div',
    {
      class: 'call-overlay',
      hidden: true,
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': 'Video call',
    },
    remoteVideo,
    remotePlaceholder,
    el(
      'div',
      { class: 'call__header' },
      el('div', { class: 'call__peer' }, callerName, statusEl),
      durationEl
    ),
    localWrap,
    chatPanel,
    reactionsLayer,
    captionEl,
    reactionBar,
    el(
      'div',
      { class: 'call__controls' },
      micButton,
      camButton,
      screenButton,
      control('💬', 'Open in-call chat', () => {
        chatPanel.hidden = !chatPanel.hidden;
        if (!chatPanel.hidden) chatInput.focus();
      }),
      control('😀', 'Send a reaction', () => {
        reactionBar.hidden = !reactionBar.hidden;
      }),
      captionButton,
      el(
        'details',
        { class: 'call__devices' },
        el(
          'summary',
          { class: 'call-control', 'aria-label': 'Device settings', title: 'Devices' },
          '⚙️'
        ),
        el('div', { class: 'call__devices-panel card' }, micSelect, camSelect)
      ),
      el(
        'button',
        {
          class: 'call-control call-control--end',
          type: 'button',
          'aria-label': 'End call',
          onClick: () => handlers.onEnd?.(),
        },
        '📞'
      )
    )
  );
}

/** Drag the local PiP anywhere inside the call overlay. */
function wireDrag(wrap) {
  wrap.addEventListener('pointerdown', (event) => {
    const rect = wrap.getBoundingClientRect();
    drag = { offsetX: event.clientX - rect.left, offsetY: event.clientY - rect.top };
    wrap.setPointerCapture(event.pointerId);
  });

  wrap.addEventListener('pointermove', (event) => {
    if (!drag || !callEl) return;
    const parent = callEl.getBoundingClientRect();
    const left = Math.max(
      8,
      Math.min(event.clientX - parent.left - drag.offsetX, parent.width - wrap.offsetWidth - 8)
    );
    const top = Math.max(
      8,
      Math.min(event.clientY - parent.top - drag.offsetY, parent.height - wrap.offsetHeight - 8)
    );
    wrap.style.left = `${left}px`;
    wrap.style.top = `${top}px`;
    wrap.style.right = 'auto';
    wrap.style.bottom = 'auto';
  });

  const endDrag = () => {
    drag = null;
  };
  wrap.addEventListener('pointerup', endDrag);
  wrap.addEventListener('pointercancel', endDrag);
}

async function populateDevices() {
  try {
    const { microphones, cameras } = await listDevices();
    for (const [select, devices, fallback] of [
      [micSelect, microphones, 'Microphone'],
      [camSelect, cameras, 'Camera'],
    ]) {
      clear(select);
      devices.forEach((device, index) => {
        select.append(
          el('option', { value: device.deviceId }, device.label || `${fallback} ${index + 1}`)
        );
      });
    }
  } catch {
    /* Device labels need permission - we are in a call, so this rarely fails. */
  }
}

/* ---------------- Public API ---------------- */

export function configure(nextHandlers) {
  handlers = { ...handlers, ...nextHandlers };
}

export function mount(container) {
  root = container;
  buildIncoming();
  buildCallView();
  clear(root);
  root.append(incomingEl, callEl);
}

export function showIncoming(from) {
  incomingName.textContent = `${from.name} is calling`;
  incomingAvatar.textContent = initials(from.name);
  incomingEl.hidden = false;
  startRingtone();
}

export function hideIncoming() {
  incomingEl.hidden = true;
  stopRingtone();
}

export function showCall({ friend }) {
  callerName.textContent = friend.name;
  remotePlaceholder.querySelector('.call__remote-name').textContent = friend.name;
  remotePlaceholder.querySelector('.call__remote-avatar').textContent = initials(friend.name);
  remotePlaceholder.hidden = false;
  remoteVideo.hidden = true;
  durationEl.textContent = '00:00';
  callEl.hidden = false;
  localVideo.hidden = false;
  localWrap.classList.remove('call__local--screen');
  localWrap.style.left = '';
  localWrap.style.top = '';
  localWrap.style.right = '';
  localWrap.style.bottom = '';
  clear(chatList);
  chatPanel.hidden = true;
  reactionBar.hidden = true;
  captionEl.hidden = true;
  captionEl.textContent = '';
  setScreenSharing(false);
  populateDevices();
}

export function hideCall() {
  callEl.hidden = true;
  remoteVideo.srcObject = null;
  localVideo.srcObject = null;
}

export function setStatus(text) {
  statusEl.textContent = text;
}

export function setDuration(seconds) {
  durationEl.textContent = formatDuration(seconds);
}

export function setLocalStream(stream) {
  localVideo.srcObject = stream;
}

export function setRemoteStream(stream) {
  remoteVideo.srcObject = stream;
  remoteVideo.hidden = false;
  remotePlaceholder.hidden = true;
}

export function setMicEnabled(enabled) {
  micButton.textContent = enabled ? '🎤' : '🔇';
  micButton.classList.toggle('call-control--off', !enabled);
  micButton.setAttribute('aria-pressed', String(!enabled));
  micButton.setAttribute('aria-label', enabled ? 'Mute microphone' : 'Unmute microphone');
}

export function setCamEnabled(enabled) {
  camButton.textContent = enabled ? '📷' : '🚫';
  camButton.classList.toggle('call-control--off', !enabled);
  camButton.setAttribute('aria-pressed', String(!enabled));
  camButton.setAttribute('aria-label', enabled ? 'Turn camera off' : 'Turn camera on');
}

export function setScreenSharing(active) {
  screenButton.classList.toggle('call-control--off', active);
  screenButton.setAttribute('aria-pressed', String(active));
  screenButton.setAttribute(
    'aria-label',
    active ? 'Stop sharing your screen' : 'Share your screen'
  );
  localWrap.classList.toggle('call__local--screen', active);
}

export function setRemoteMediaState({ kind, enabled }) {
  if (kind === 'audio') {
    setStatus(enabled ? 'Connected' : 'Peer muted their microphone');
  } else if (kind === 'video') {
    setStatus(enabled ? 'Connected' : 'Peer turned off their camera');
  } else if (kind === 'screen') {
    // Show the whole shared screen instead of cropping it like a camera feed.
    remoteVideo.classList.toggle('call__remote-video--screen', enabled);
    setStatus(enabled ? 'Peer is sharing their screen' : 'Connected');
  }
}

/* ---------------- In-call chat ---------------- */

export function appendCallChat({ from, text, mine }) {
  if (!chatList) return;
  chatList.append(
    el(
      'li',
      { class: `call-chat__item${mine ? ' call-chat__item--mine' : ''}` },
      el('span', { class: 'call-chat__author' }, mine ? 'You' : from.name),
      el('span', { class: 'call-chat__text' }, text)
    )
  );
  chatList.scrollTop = chatList.scrollHeight;
}

/* ---------------- Reactions ---------------- */

export function showReaction({ emoji, mine }) {
  if (!reactionsLayer) return;
  const node = el('span', { class: `call-reaction${mine ? ' call-reaction--mine' : ''}` }, emoji);
  node.style.left = `${40 + Math.random() * 20}%`;
  reactionsLayer.append(node);
  setTimeout(() => node.remove(), 2500);
}

/* ---------------- Captions ---------------- */

export function setCaptionsEnabled(enabled) {
  captionButton.classList.toggle('call-control--off', enabled);
  captionButton.setAttribute('aria-pressed', String(enabled));
  if (!enabled) {
    captionEl.hidden = true;
    captionEl.textContent = '';
  }
}

export function setCaption(text) {
  if (!text) return;
  captionEl.hidden = false;
  captionEl.textContent = text;
  clearTimeout(captionTimer);
  captionTimer = setTimeout(() => {
    captionEl.hidden = true;
  }, 6000);
}

export function unmount() {
  stopRingtone();
  clearTimeout(captionTimer);
  clear(root);
  root = null;
}
