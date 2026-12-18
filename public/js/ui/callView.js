import { el, clear, initials } from '../utils/dom.js';
import { formatDuration } from '../utils/time.js';
import { listDevices } from '../webrtc/media.js';

/**
 * Call UI: incoming-call modal (with ringtone) and the full-screen call view
 * (remote video, draggable local picture-in-picture, media controls,
 * device picker, status + duration).
 */

let root = null;
let incomingEl = null;
let callEl = null;

let remoteVideo = null;
let localVideo = null;
let remotePlaceholder = null;
let incomingName = null;
let incomingAvatar = null;
let callerName = null;
let statusEl = null;
let durationEl = null;
let micButton = null;
let camButton = null;
let micSelect = null;
let camSelect = null;

let handlers = {};
let ringtone = null;
let drag = null;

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

/* ---------------- Build ---------------- */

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

  micSelect = el('select', { class: 'select', 'aria-label': 'Microphone' });
  camSelect = el('select', { class: 'select', 'aria-label': 'Camera' });
  micSelect.addEventListener('change', () => handlers.onSwitchDevice?.('audio', micSelect.value));
  camSelect.addEventListener('change', () => handlers.onSwitchDevice?.('video', camSelect.value));

  const localWrap = el('div', { class: 'call__local' }, localVideo);
  wireDrag(localWrap);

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
    el(
      'div',
      { class: 'call__controls' },
      micButton,
      camButton,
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
function wireDrag(localWrap) {
  localWrap.addEventListener('pointerdown', (event) => {
    const rect = localWrap.getBoundingClientRect();
    drag = { offsetX: event.clientX - rect.left, offsetY: event.clientY - rect.top };
    localWrap.setPointerCapture(event.pointerId);
  });

  localWrap.addEventListener('pointermove', (event) => {
    if (!drag || !callEl) return;
    const parent = callEl.getBoundingClientRect();
    const width = localWrap.offsetWidth;
    const height = localWrap.offsetHeight;

    const left = Math.max(
      8,
      Math.min(event.clientX - parent.left - drag.offsetX, parent.width - width - 8)
    );
    const top = Math.max(
      8,
      Math.min(event.clientY - parent.top - drag.offsetY, parent.height - height - 8)
    );

    localWrap.style.left = `${left}px`;
    localWrap.style.top = `${top}px`;
    localWrap.style.right = 'auto';
    localWrap.style.bottom = 'auto';
  });

  const endDrag = () => {
    drag = null;
  };
  localWrap.addEventListener('pointerup', endDrag);
  localWrap.addEventListener('pointercancel', endDrag);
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

export function setRemoteMediaState({ kind, enabled }) {
  const note =
    kind === 'audio'
      ? enabled
        ? ''
        : 'Peer muted their microphone'
      : enabled
        ? ''
        : 'Peer turned off their camera';
  if (note) setStatus(note);
}

export function unmount() {
  stopRingtone();
  clear(root);
  root = null;
}
