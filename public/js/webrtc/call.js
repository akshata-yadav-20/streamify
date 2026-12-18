import { api } from '../api.js';
import { getSocket } from '../socket.js';
import { toast } from '../ui/toast.js';
import * as callView from '../ui/callView.js';
import { PeerConnection } from './peer.js';
import { getLocalMedia, stopStream, friendlyMediaError } from './media.js';

/**
 * 1:1 call controller: owns call state, local media and the peer connection;
 * delegates all rendering to ui/callView.js.
 */

const state = {
  call: null, // { id, friend, role, type, status }
  incoming: null, // { callId, from, type }
  peer: null,
  localStream: null,
  iceServers: null,
  startedAt: null,
  timer: null,
  pendingSignals: [],
  cameraTrack: null,
  screenStream: null,
  captions: null, // SpeechRecognition instance
};

const socket = () => getSocket();

async function ensureIceServers() {
  if (!state.iceServers) {
    const data = await api.get('/webrtc/ice-servers');
    state.iceServers = data.iceServers;
  }
  return state.iceServers;
}

function startTimer() {
  state.startedAt = Date.now();
  clearInterval(state.timer);
  state.timer = setInterval(() => {
    callView.setDuration(Math.floor((Date.now() - state.startedAt) / 1000));
  }, 1000);
}

function withPeer(fn) {
  if (state.peer) fn(state.peer);
  else state.pendingSignals.push(fn);
}

function createPeer(polite) {
  const peer = new PeerConnection({
    iceServers: state.iceServers ?? [],
    polite,
    onDescription: (description) => {
      socket()?.emit(description.type === 'offer' ? 'call:offer' : 'call:answer', {
        callId: state.call?.id,
        sdp: description.sdp,
      });
    },
    onIceCandidate: (candidate) => {
      socket()?.emit('call:ice-candidate', { callId: state.call?.id, candidate });
    },
    onTrack: (stream) => callView.setRemoteStream(stream),
    onStateChange: (connectionState) => {
      if (connectionState === 'connected') callView.setStatus('Connected');
      else if (connectionState === 'disconnected') callView.setStatus('Reconnecting…');
      else if (connectionState === 'failed') {
        callView.setStatus('Reconnecting…');
        peer.restartIce();
      }
    },
  });

  state.peer = peer;
  for (const fn of state.pendingSignals.splice(0)) fn(peer);
  return peer;
}

function addLocalTracks() {
  if (!state.localStream || !state.peer) return;
  for (const track of state.localStream.getTracks()) {
    state.peer.addTrack(track, state.localStream);
  }
}

function cleanup() {
  clearInterval(state.timer);
  state.timer = null;
  state.startedAt = null;
  stopScreenShare({ silent: true });
  stopCaptions();
  stopStream(state.localStream);
  state.localStream = null;
  state.cameraTrack = null;
  state.peer?.close();
  state.peer = null;
  state.pendingSignals = [];
  state.call = null;
  callView.hideCall();
  callView.hideIncoming();
}

/* ---------------- Outgoing ---------------- */

async function startCall(friend, type = 'video') {
  if (state.call) {
    toast('You are already in a call', { type: 'error' });
    return;
  }
  if (!socket()?.connected) {
    toast('You are offline', { type: 'error' });
    return;
  }

  try {
    state.localStream = await getLocalMedia({ video: type === 'video', audio: true });
  } catch (error) {
    toast(friendlyMediaError(error), { type: 'error' });
    return;
  }
  await ensureIceServers().catch(() => {
    toast('Could not fetch call configuration', { type: 'error' });
  });

  state.call = { id: null, friend, role: 'caller', type, status: 'ringing' };
  callView.showCall({ friend, direction: 'outgoing' });
  callView.setLocalStream(state.localStream);
  callView.setStatus('Calling…');

  socket().emit('call:invite', { toUserId: friend.id, type }, (result) => {
    if (!result?.ok) {
      toast(result?.error ?? 'Could not start the call', { type: 'error' });
      cleanup();
      return;
    }
    if (state.call) state.call.id = result.callId;
    // The user hung up before the server answered - cancel the ring.
    else socket()?.emit('call:cancel', { callId: result.callId });
  });
}

/* ---------------- Incoming ---------------- */

function onInvite({ callId, from, type }) {
  if (state.call || state.incoming) {
    socket()?.emit('call:decline', { callId });
    return;
  }
  state.incoming = { callId, from, type };
  callView.showIncoming(from);
  socket()?.emit('call:ringing', { callId });
}

async function acceptIncoming() {
  const incoming = state.incoming;
  if (!incoming) return;

  try {
    state.localStream = await getLocalMedia({ video: incoming.type === 'video', audio: true });
  } catch (error) {
    toast(friendlyMediaError(error), { type: 'error' });
    socket()?.emit('call:decline', { callId: incoming.callId });
    state.incoming = null;
    callView.hideIncoming();
    return;
  }

  await ensureIceServers().catch(() => {});
  state.call = {
    id: incoming.callId,
    friend: incoming.from,
    role: 'callee',
    type: incoming.type,
    status: 'accepted',
  };
  state.incoming = null;

  callView.hideIncoming();
  callView.showCall({ friend: state.call.friend, direction: 'incoming' });
  callView.setLocalStream(state.localStream);

  createPeer(true); // callee is the polite peer
  addLocalTracks();
  socket()?.emit('call:accept', { callId: state.call.id });

  startTimer();
  callView.setStatus('Connected');
}

function declineIncoming() {
  if (!state.incoming) return;
  socket()?.emit('call:decline', { callId: state.incoming.callId });
  state.incoming = null;
  callView.hideIncoming();
}

/* ---------------- In-call ---------------- */

function onAccepted({ callId }) {
  if (!state.call || state.call.id !== callId || state.call.role !== 'caller') return;
  state.call.status = 'accepted';
  createPeer(false); // caller is the impolite peer
  addLocalTracks();
  startTimer();
  callView.setStatus('Connected');
}

function onOffer({ callId, sdp }) {
  if (!state.call || state.call.id !== callId) return;
  withPeer((peer) => peer.handleDescription({ type: 'offer', sdp }));
}

function onAnswer({ callId, sdp }) {
  if (!state.call || state.call.id !== callId) return;
  withPeer((peer) => peer.handleDescription({ type: 'answer', sdp }));
}

function onCandidate({ callId, candidate }) {
  if (!state.call || state.call.id !== callId || !candidate) return;
  withPeer((peer) => peer.handleCandidate(candidate));
}

function onRemoteMediaToggle({ callId, kind, enabled }) {
  if (!state.call || state.call.id !== callId) return;
  callView.setRemoteMediaState({ kind, enabled });
}

function onEnd({ callId, reason }) {
  if (state.incoming?.callId === callId) {
    state.incoming = null;
    callView.hideIncoming();
    return;
  }
  if (!state.call || state.call.id !== callId) return;

  if (reason === 'timeout') toast('No answer', { type: 'error' });
  else if (reason === 'peer-disconnected')
    toast('The other person left the call', { type: 'info' });
  cleanup();
}

function onDecline({ callId }) {
  if (state.incoming?.callId === callId) {
    state.incoming = null;
    callView.hideIncoming();
    return;
  }
  if (!state.call || state.call.id !== callId) return;
  toast('Call declined', { type: 'info' });
  cleanup();
}

function onCancel({ callId }) {
  if (state.incoming?.callId === callId) {
    state.incoming = null;
    callView.hideIncoming();
    return;
  }
  if (!state.call || state.call.id !== callId) return;
  toast('Call cancelled', { type: 'info' });
  cleanup();
}

function onBusy() {
  toast('User is busy - try again later', { type: 'error' });
  cleanup();
}

function endCall() {
  if (state.call?.id) socket()?.emit('call:end', { callId: state.call.id });
  cleanup(); // always closes the overlay, even from an inconsistent state
}

/* ---------------- Media controls ---------------- */

function toggleMic() {
  const track = state.localStream?.getAudioTracks()[0];
  if (!track) return;
  track.enabled = !track.enabled;
  callView.setMicEnabled(track.enabled);
  socket()?.emit('call:toggle-media', {
    callId: state.call?.id,
    kind: 'audio',
    enabled: track.enabled,
  });
}

function toggleCamera() {
  const track = state.localStream?.getVideoTracks()[0];
  if (!track) return;
  track.enabled = !track.enabled;
  callView.setCamEnabled(track.enabled);
  socket()?.emit('call:toggle-media', {
    callId: state.call?.id,
    kind: 'video',
    enabled: track.enabled,
  });
}

/* ---------------- Screen sharing ---------------- */

async function toggleScreenShare() {
  if (!state.call || !state.peer) return;
  if (state.screenStream) {
    stopScreenShare();
    return;
  }

  try {
    const screenStream = await navigator.mediaDevices.getDisplayMedia({ video: true });
    const screenTrack = screenStream.getVideoTracks()[0];

    state.cameraTrack = state.localStream?.getVideoTracks()[0] ?? null;
    state.screenStream = screenStream;

    await state.peer.setVideoTrack(screenTrack, screenStream);
    callView.setLocalStream(screenStream);
    callView.setScreenSharing(true);
    socket()?.emit('call:toggle-media', {
      callId: state.call.id,
      kind: 'screen',
      enabled: true,
    });

    // The browser's own "Stop sharing" button ends the track.
    screenTrack.addEventListener('ended', () => stopScreenShare());
  } catch (error) {
    if (error?.name !== 'NotAllowedError') {
      toast('Could not share your screen', { type: 'error' });
    }
  }
}

async function stopScreenShare({ silent = false } = {}) {
  if (!state.screenStream) return;

  for (const track of state.screenStream.getTracks()) track.stop();
  state.screenStream = null;

  if (state.cameraTrack && state.peer) {
    await state.peer.setVideoTrack(state.cameraTrack, state.localStream).catch(() => {});
    if (state.localStream) callView.setLocalStream(state.localStream);
  }

  callView.setScreenSharing(false);
  if (!silent && state.call) {
    socket()?.emit('call:toggle-media', {
      callId: state.call.id,
      kind: 'screen',
      enabled: false,
    });
  }
}

/* ---------------- In-call chat & reactions ---------------- */

function sendCallChat(text) {
  if (!state.call) return;
  socket()?.emit('call:chat', { callId: state.call.id, text });
  callView.appendCallChat({
    from: { id: state.call.friend.id, name: 'You' },
    text,
    mine: true,
  });
}

function sendReaction(emoji) {
  if (!state.call) return;
  socket()?.emit('call:reaction', { callId: state.call.id, emoji });
  callView.showReaction({ emoji, mine: true });
}

function onCallChat({ callId, text, from }) {
  if (!state.call || state.call.id !== callId) return;
  callView.appendCallChat({ from, text, mine: false });
}

function onCallReaction({ callId, emoji }) {
  if (!state.call || state.call.id !== callId) return;
  callView.showReaction({ emoji, mine: false });
}

/* ---------------- Live captions (Web Speech API, where supported) ---------------- */

function toggleCaptions() {
  if (state.captions) {
    stopCaptions();
    return;
  }

  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    toast('Live captions are not supported in this browser', { type: 'error' });
    return;
  }

  const recognition = new SpeechRecognition();
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.lang = navigator.language || 'en-US';

  recognition.onresult = (event) => {
    let text = '';
    for (let i = event.resultIndex; i < event.results.length; i += 1) {
      text += event.results[i][0].transcript;
    }
    callView.setCaption(text.trim());
  };
  recognition.onerror = () => stopCaptions();
  recognition.onend = () => {
    // Chrome stops after silence - restart while captions are on.
    if (state.captions === recognition) {
      try {
        recognition.start();
      } catch {
        /* ignore */
      }
    }
  };

  try {
    recognition.start();
    state.captions = recognition;
    callView.setCaptionsEnabled(true);
  } catch {
    toast('Could not start captions', { type: 'error' });
  }
}

function stopCaptions() {
  const recognition = state.captions;
  state.captions = null;
  try {
    recognition?.stop();
  } catch {
    /* ignore */
  }
  callView.setCaptionsEnabled(false);
}

async function switchDevice(kind, deviceId) {
  if (!state.localStream || !state.call || !deviceId) return;

  try {
    const newStream = await navigator.mediaDevices.getUserMedia(
      kind === 'audio'
        ? { audio: { deviceId: { exact: deviceId } }, video: false }
        : { audio: false, video: { deviceId: { exact: deviceId } } }
    );
    const newTrack =
      kind === 'audio' ? newStream.getAudioTracks()[0] : newStream.getVideoTracks()[0];
    const oldTrack =
      kind === 'audio'
        ? state.localStream.getAudioTracks()[0]
        : state.localStream.getVideoTracks()[0];

    if (oldTrack) {
      state.localStream.removeTrack(oldTrack);
      oldTrack.stop();
    }
    state.localStream.addTrack(newTrack);
    await state.peer?.replaceTrack(kind, newTrack);
    callView.setLocalStream(state.localStream);
    callView.setMicEnabled(state.localStream.getAudioTracks()[0]?.enabled ?? true);
    callView.setCamEnabled(state.localStream.getVideoTracks()[0]?.enabled ?? true);
  } catch (error) {
    toast(friendlyMediaError(error), { type: 'error' });
  }
}

/* ---------------- Init ---------------- */

export function initCallController() {
  const s = socket();
  if (!s) return;

  callView.configure({
    onEnd: endCall,
    onToggleMic: toggleMic,
    onToggleCam: toggleCamera,
    onToggleScreen: toggleScreenShare,
    onSendChat: sendCallChat,
    onReaction: sendReaction,
    onToggleCaptions: toggleCaptions,
    onSwitchDevice: switchDevice,
    onAccept: acceptIncoming,
    onDecline: declineIncoming,
  });

  s.on('call:invite', onInvite);
  s.on('call:ringing', () => callView.setStatus('Ringing…'));
  s.on('call:accept', onAccepted);
  s.on('call:offer', onOffer);
  s.on('call:answer', onAnswer);
  s.on('call:ice-candidate', onCandidate);
  s.on('call:toggle-media', onRemoteMediaToggle);
  s.on('call:end', onEnd);
  s.on('call:decline', onDecline);
  s.on('call:cancel', onCancel);
  s.on('call:busy', onBusy);
  s.on('call:chat', onCallChat);
  s.on('call:reaction', onCallReaction);

  // Never leak camera/mic when the tab closes mid-call.
  window.addEventListener('beforeunload', () => {
    if (state.call) s.emit('call:end', { callId: state.call.id });
    stopStream(state.localStream);
  });
}

export { startCall };
