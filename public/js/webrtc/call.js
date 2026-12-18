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
  stopStream(state.localStream);
  state.localStream = null;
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
    if (result?.ok) state.call.id = result.callId;
    else {
      toast(result?.error ?? 'Could not start the call', { type: 'error' });
      cleanup();
    }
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
  if (!state.call) return;
  socket()?.emit('call:end', { callId: state.call.id });
  cleanup();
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

  // Never leak camera/mic when the tab closes mid-call.
  window.addEventListener('beforeunload', () => {
    if (state.call) s.emit('call:end', { callId: state.call.id });
    stopStream(state.localStream);
  });
}

export { startCall };
