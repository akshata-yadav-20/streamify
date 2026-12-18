import { api } from '../api.js';
import { fetchMe } from '../auth.js';
import { connectSocket } from '../socket.js';
import { store } from '../store.js';
import { mount as mountRoomView } from '../ui/roomView.js';
import { startRoom, initRoomController } from '../webrtc/room.js';
import { toast } from '../ui/toast.js';
import { initials } from '../utils/dom.js';

/** Meeting link page: guests enter a name, get a temporary session, join the mesh room. */

const roomCode = new URLSearchParams(location.search).get('room') ?? '';
const card = document.getElementById('meeting-card');
const errorBox = document.getElementById('meeting-error');
const form = document.getElementById('join-form');
const nameField = document.getElementById('guest-name-field');
const joinButton = document.getElementById('join-button');

let meeting = null;
let roomReady = false;

function showError(text) {
  card.hidden = true;
  errorBox.hidden = false;
  document.getElementById('meeting-error-text').textContent = text;
}

async function init() {
  if (!roomCode) {
    showError('This link is missing a meeting code.');
    return;
  }

  try {
    const data = await api.get(`/meetings/${encodeURIComponent(roomCode)}`);
    meeting = data.meeting;
  } catch (error) {
    showError(error.message);
    return;
  }

  document.getElementById('room-code').textContent = meeting.roomCode;
  document.getElementById('meeting-title').textContent =
    `Join ${meeting.host?.name ?? 'the host'}'s meeting`;
  document.getElementById('meeting-avatar').textContent = initials(meeting.host?.name ?? '');

  const user = await fetchMe().catch(() => null);
  if (user) {
    nameField.hidden = true;
    joinButton.textContent = `Join as ${user.name}`;
  }

  card.hidden = false;
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  joinButton.disabled = true;
  joinButton.textContent = 'Joining…';

  try {
    const guestName = document.getElementById('guest-name').value.trim();
    const data = await api.post(
      `/meetings/${encodeURIComponent(roomCode)}/join`,
      guestName ? { guestName } : {}
    );
    store.set('user', data.user);

    connectSocket();
    if (!roomReady) {
      initRoomController();
      mountRoomView(document.getElementById('room-root'));
      roomReady = true;
    }

    const joined = await startRoom({
      roomKey: `meeting:${roomCode}`,
      title: `${meeting?.host?.name ?? 'Streamify'}'s meeting`,
    });
    if (joined) card.hidden = true;
  } catch (error) {
    toast(error.message, { type: 'error' });
  } finally {
    joinButton.disabled = false;
    joinButton.textContent = 'Join meeting';
  }
});

init();
