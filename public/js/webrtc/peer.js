/**
 * RTCPeerConnection wrapper implementing the "perfect negotiation" pattern:
 * one peer is polite (callee), the other impolite (caller). Rolls back on
 * offer collisions, queues ICE candidates safely and supports ICE restart.
 */
export class PeerConnection {
  constructor({
    iceServers = [],
    polite = false,
    onDescription,
    onIceCandidate,
    onTrack,
    onStateChange,
  }) {
    this.polite = polite;
    this.makingOffer = false;
    this.ignoreOffer = false;
    this.isSettingRemoteAnswerPending = false;

    this.onDescription = onDescription;
    this.onIceCandidate = onIceCandidate;
    this.onTrack = onTrack;
    this.onStateChange = onStateChange;

    this.senders = new Map(); // kind -> RTCRtpSender
    this.pc = new RTCPeerConnection({ iceServers });

    this.pc.onnegotiationneeded = async () => {
      try {
        this.makingOffer = true;
        await this.pc.setLocalDescription();
        this.onDescription?.(this.pc.localDescription);
      } catch (error) {
        console.error('[webrtc] negotiation failed', error);
      } finally {
        this.makingOffer = false;
      }
    };

    this.pc.onicecandidate = ({ candidate }) => {
      if (candidate) this.onIceCandidate?.(candidate);
    };

    this.pc.ontrack = ({ track, streams }) => {
      this.onTrack?.(streams[0] ?? new MediaStream([track]));
    };

    this.pc.onconnectionstatechange = () => {
      this.onStateChange?.(this.pc.connectionState);
    };
  }

  addTrack(track, stream) {
    const sender = this.pc.addTrack(track, stream);
    this.senders.set(track.kind, sender);
    return sender;
  }

  async replaceTrack(kind, track) {
    const sender = this.senders.get(kind);
    if (sender) await sender.replaceTrack(track);
  }

  /** Swap the outgoing video track (screen share) even if none existed yet. */
  async setVideoTrack(track, stream) {
    const sender = this.senders.get('video');
    if (sender) await sender.replaceTrack(track);
    else this.addTrack(track, stream);
  }

  /** Handle an incoming SDP offer/answer ({ type, sdp }). */
  async handleDescription({ type, sdp }) {
    const readyForOffer =
      !this.makingOffer &&
      (this.pc.signalingState === 'stable' || this.isSettingRemoteAnswerPending);
    const offerCollision = type === 'offer' && !readyForOffer;

    this.ignoreOffer = !this.polite && offerCollision;
    if (this.ignoreOffer) return;

    this.isSettingRemoteAnswerPending = type === 'answer';
    await this.pc.setRemoteDescription({ type, sdp });
    this.isSettingRemoteAnswerPending = false;

    if (type === 'offer') {
      await this.pc.setLocalDescription();
      this.onDescription?.(this.pc.localDescription);
    }
  }

  async handleCandidate(candidate) {
    try {
      await this.pc.addIceCandidate(candidate);
    } catch (error) {
      // Candidates for an ignored offer are expected to fail.
      if (!this.ignoreOffer) console.error('[webrtc] failed to add ICE candidate', error);
    }
  }

  /** Called when the connection fails - triggers a fresh ICE round. */
  restartIce() {
    try {
      this.pc.restartIce();
    } catch {
      /* Some browsers need an explicit offer; onnegotiationneeded handles it. */
    }
  }

  close() {
    this.pc.close();
  }
}
