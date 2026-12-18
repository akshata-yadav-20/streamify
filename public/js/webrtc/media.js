/** Camera / microphone helpers with friendly error messages. */

export async function getLocalMedia({ video = true, audio = true } = {}) {
  return navigator.mediaDevices.getUserMedia({
    audio: audio ? { echoCancellation: true, noiseSuppression: true } : false,
    video: video ? { width: { ideal: 1280 }, height: { ideal: 720 } } : false,
  });
}

/** Stop every track - always called when a call ends or the page unloads. */
export function stopStream(stream) {
  for (const track of stream?.getTracks() ?? []) track.stop();
}

export async function listDevices() {
  const devices = await navigator.mediaDevices.enumerateDevices();
  return {
    microphones: devices.filter((d) => d.kind === 'audioinput'),
    cameras: devices.filter((d) => d.kind === 'videoinput'),
  };
}

export function friendlyMediaError(error) {
  switch (error?.name) {
    case 'NotAllowedError':
      return 'Camera/microphone permission was denied. Allow access and try again.';
    case 'NotFoundError':
      return 'No camera or microphone was found on this device.';
    case 'NotReadableError':
      return 'Your camera or microphone is busy in another app.';
    default:
      return 'Could not access your camera or microphone.';
  }
}
