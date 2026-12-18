import { api } from '../api.js';
import { getSocket, whenConnected } from '../socket.js';
import { store } from '../store.js';
import { toast } from '../ui/toast.js';
import * as roomView from '../ui/roomView.js';
import { PeerConnection } from './peer.js';
import { getLocalMedia, stopStream, friendlyMediaError } from './media.js';

/**
 * Mesh group-call controller (max 4 participants).
 * Each pair of participants has its own RTCPeerConnection; the server only
 * relays signaling inside the room. Perfect negotiation decides polite sides
 * deterministically from the two user ids.
 */

const state = {
  roomKey: null,
  localStream: null,
  iceServers: [],
  peers: new Map(), // userId -> PeerConnection
  pendingCandidates: new Map(), // userId -> RTCIceCandidateInit[]
};

let meId = null;

const politeFor = (otherId) => String(meId) > String(otherId);

function createPeer(userId) {
  if (state.peers.has(userId)) return state.peers.get(userId);

  const peer = new PeerConnection({
    iceServers: state.iceServers,
    polite: politeFor(userId),
    onDescription: (description) => {
      getSocket()?.emit(description.type === 'offer' ? 'room:offer' : 'room:answer', {
        roomKey: state.roomKey,
        toUserId: userId,
        sdp: description.sdp,
      });
    },
    onIceCandidate: (candidate) => {
      getSocket()?.emit('room:ice-candidate', {
        roomKey: state.roomKey,
        toUserId: userId,
        candidate,
      });
    },
    onTrack: (stream) => roomView.setRemoteStream(userId, stream),
    onStateChange: (connectionState) => roomView.setPeerState(userId, connectionState),
  });

  for (const track of state.localStream?.getTracks() ?? []) {
    peer.addTrack(track, state.localStream);
  }

  // Flush ICE candidates that arrived before this peer existed.
  const queued = state.pendingCandidates.get(userId) ?? [];
  state.pendingCandidates.delete(userId);
  for (const candidate of queued) peer.handleCandidate(candidate);

  state.peers.set(userId, peer);
  return peer;
}

function closePeer(userId) {
  state.peers.get(userId)?.close();
  state.peers.delete(userId);
  roomView.removeTile(userId);
}

/* ---------------- Socket handlers ---------------- */

async function onOffer({ roomKey, fromUserId, sdp }) {
  if (roomKey !== state.roomKey) return;
  const peer = createPeer(fromUserId);
  await peer.handleDescription({ type: 'offer', sdp }).catch(() => {});
}

function onAnswer({ roomKey, fromUserId, sdp }) {
  if (roomKey !== state.roomKey) return;
  state.peers
    .get(fromUserId)
    ?.handleDescription({ type: 'answer', sdp })
    .catch(() => {});
}

function onCandidate({ roomKey, fromUserId, candidate }) {
  if (roomKey !== state.roomKey || !candidate) return;
  const peer = state.peers.get(fromUserId);
  if (peer) peer.handleCandidate(candidate).catch(() => {});
  else {
    const queued = state.pendingCandidates.get(fromUserId) ?? [];
    queued.push(candidate);
    state.pendingCandidates.set(fromUserId, queued);
  }
}

function onMembers({ roomKey, members }) {
  if (roomKey !== state.roomKey) return;
  roomView.setMembers(members);

  const ids = new Set(members.map((m) => m.id));
  for (const userId of [...state.peers.keys()]) {
    if (!ids.has(userId)) closePeer(userId);
  }
}

function onMedia({ roomKey, fromUserId, kind, enabled }) {
  if (roomKey !== state.roomKey) return;
  roomView.setPeerMedia(fromUserId, { kind, enabled });
}

/* ---------------- Controls ---------------- */

function toggleMic() {
  const track = state.localStream?.getAudioTracks()[0];
  if (!track) return;
  track.enabled = !track.enabled;
  roomView.setMicEnabled(track.enabled);
  getSocket()?.emit('room:media', {
    roomKey: state.roomKey,
    kind: 'audio',
    enabled: track.enabled,
  });
}

function toggleCamera() {
  const track = state.localStream?.getVideoTracks()[0];
  if (!track) return;
  track.enabled = !track.enabled;
  roomView.setCamEnabled(track.enabled);
  getSocket()?.emit('room:media', {
    roomKey: state.roomKey,
    kind: 'video',
    enabled: track.enabled,
  });
}

export function leaveRoom() {
  if (state.roomKey) getSocket()?.emit('room:leave', { roomKey: state.roomKey });
  for (const userId of [...state.peers.keys()]) closePeer(userId);
  stopStream(state.localStream);
  state.localStream = null;
  state.roomKey = null;
  roomView.hideRoom(); // always hide, even if we were not fully joined
}

/* ---------------- Join ---------------- */

export async function startRoom({ roomKey, title }) {
  if (state.roomKey) {
    toast('You are already in a call', { type: 'error' });
    return false;
  }

  try {
    await whenConnected();
  } catch {
    toast('You are offline', { type: 'error' });
    return false;
  }

  try {
    state.localStream = await getLocalMedia({ video: true, audio: true });
  } catch (error) {
    toast(friendlyMediaError(error), { type: 'error' });
    return false;
  }

  state.iceServers = await api
    .get('/webrtc/ice-servers')
    .then((data) => data.iceServers)
    .catch(() => []);

  const ack = await new Promise((resolve) => getSocket().emit('room:join', { roomKey }, resolve));

  if (!ack?.ok) {
    toast(ack?.error ?? 'Could not join the room', { type: 'error' });
    stopStream(state.localStream);
    state.localStream = null;
    return false;
  }

  state.roomKey = roomKey;
  roomView.showRoom({ title, localStream: state.localStream });
  roomView.setMembers(ack.members);

  // Offer to everyone already in the room - they answer.
  for (const member of ack.members) {
    if (member.id === meId) continue;
    createPeer(member.id); // adding tracks triggers negotiationneeded
  }

  return true;
}

/* ---------------- Init ---------------- */

export function initRoomController() {
  const socket = getSocket();
  if (!socket) return;

  meId = store.get('user')?.id ?? null;

  roomView.configure({
    onLeave: leaveRoom,
    onToggleMic: toggleMic,
    onToggleCam: toggleCamera,
  });

  socket.on('room:members', onMembers);
  socket.on('room:offer', onOffer);
  socket.on('room:answer', onAnswer);
  socket.on('room:ice-candidate', onCandidate);
  socket.on('room:media', onMedia);

  window.addEventListener('beforeunload', () => {
    stopStream(state.localStream);
  });
}
