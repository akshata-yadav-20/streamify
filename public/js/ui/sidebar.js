import { api } from '../api.js';
import { store } from '../store.js';
import { getSocket } from '../socket.js';
import { toast } from './toast.js';
import { avatarNode } from './avatar.js';
import { el, clear } from '../utils/dom.js';
import { relativeTime, formatDuration } from '../utils/time.js';

/**
 * Sidebar: friends list with live presence and unread badges, request inbox
 * and user search. Exports mount(container) / unmount().
 */

let root = null;
let friendsListEl = null;
let incomingEl = null;
let outgoingEl = null;
let callsListEl = null;
let searchResultsEl = null;
let searchInput = null;
let requestsBadge = null;
let searchTimer = null;
let cleanups = [];

function statusText(friend) {
  if (friend.online) return 'Online';
  if (!friend.lastSeen) return 'Offline';
  return `Last seen ${relativeTime(friend.lastSeen)}`;
}

function unreadFor(friendId) {
  const conversations = store.get('conversations') ?? [];
  const conversation = conversations.find((c) => c.otherUser?.id === friendId);
  return conversation?.unreadCount ?? 0;
}

function selectFriend(friend) {
  store.set('activeFriend', friend);
}

/* ---------------- Friends ---------------- */

function renderFriends() {
  if (!friendsListEl) return;
  const friends = store.get('friends') ?? [];
  const activeFriend = store.get('activeFriend');
  clear(friendsListEl);

  if (friends.length === 0) {
    friendsListEl.append(
      el(
        'li',
        { class: 'empty-state empty-state--sm' },
        el('div', { class: 'empty-state__icon', 'aria-hidden': 'true' }, '👋'),
        el('p', {}, 'No friends yet.'),
        el('p', { class: 'empty-state__hint' }, 'Search for people by name above.')
      )
    );
    return;
  }

  for (const friend of friends) {
    const unread = unreadFor(friend.id);
    const isActive = activeFriend?.id === friend.id;

    friendsListEl.append(
      el(
        'li',
        { class: `friend-item${isActive ? ' friend-item--active' : ''}` },
        el(
          'button',
          {
            class: 'friend-item__open',
            type: 'button',
            'aria-current': isActive ? 'true' : 'false',
            onClick: () => selectFriend(friend),
          },
          el('span', {
            class: `presence-dot${friend.online ? ' presence-dot--online' : ''}`,
            'aria-label': friend.online ? 'Online' : 'Offline',
          }),
          avatarNode(friend),
          el(
            'span',
            { class: 'friend-item__info' },
            el('span', { class: 'friend-item__name' }, friend.name),
            el('span', { class: 'friend-item__status' }, statusText(friend))
          ),
          unread > 0
            ? el(
                'span',
                { class: 'badge', 'aria-label': `${unread} unread messages` },
                unread > 99 ? '99+' : String(unread)
              )
            : null
        ),
        el(
          'details',
          { class: 'menu' },
          el('summary', { 'aria-label': `Actions for ${friend.name}` }, '⋯'),
          el(
            'button',
            { type: 'button', class: 'menu__item', onClick: () => blockFriend(friend) },
            'Block'
          ),
          el(
            'button',
            {
              type: 'button',
              class: 'menu__item menu__item--danger',
              onClick: () => removeFriend(friend),
            },
            'Remove friend'
          )
        )
      )
    );
  }
}

async function removeFriend(friend) {
  if (!confirm(`Remove ${friend.name} from your friends?`)) return;
  try {
    await api.delete(`/friends/${friend.id}`);
    toast(`Removed ${friend.name}`, { type: 'success' });
    await loadAll();
  } catch (error) {
    toast(error.message, { type: 'error' });
  }
}

async function blockFriend(friend) {
  if (!confirm(`Block ${friend.name}? They will be removed from your friends.`)) return;
  try {
    await api.post(`/users/${friend.id}/block`);
    toast(`Blocked ${friend.name}`, { type: 'success' });
    await loadAll();
  } catch (error) {
    toast(error.message, { type: 'error' });
  }
}

/* ---------------- Requests ---------------- */

function requestRow(request, direction) {
  const user = request.user;
  return el(
    'li',
    { class: 'friend-item' },
    avatarNode(user),
    el(
      'div',
      { class: 'friend-item__info' },
      el('span', { class: 'friend-item__name' }, user.name),
      el(
        'span',
        { class: 'friend-item__status' },
        direction === 'incoming' ? 'Wants to be friends' : 'Request sent'
      )
    ),
    el(
      'div',
      { class: 'friend-item__actions' },
      direction === 'incoming'
        ? [
            el(
              'button',
              {
                type: 'button',
                class: 'btn btn--small',
                onClick: () => actOnRequest(request.id, 'accept'),
              },
              'Accept'
            ),
            el(
              'button',
              {
                type: 'button',
                class: 'btn btn--small btn--ghost',
                onClick: () => actOnRequest(request.id, 'decline'),
              },
              'Decline'
            ),
          ]
        : el(
            'button',
            {
              type: 'button',
              class: 'btn btn--small btn--ghost',
              onClick: () => cancelRequest(request.id),
            },
            'Cancel'
          )
    )
  );
}

function renderRequests() {
  if (!incomingEl) return;
  const { incoming = [], outgoing = [] } = store.get('requests') ?? {};

  requestsBadge.textContent = incoming.length > 0 ? String(incoming.length) : '';
  requestsBadge.hidden = incoming.length === 0;

  clear(incomingEl);
  clear(outgoingEl);

  if (incoming.length === 0) {
    incomingEl.append(el('li', { class: 'empty-state empty-state--sm' }, 'No incoming requests.'));
  } else {
    for (const request of incoming) incomingEl.append(requestRow(request, 'incoming'));
  }

  if (outgoing.length === 0) {
    outgoingEl.append(el('li', { class: 'empty-state empty-state--sm' }, 'No sent requests.'));
  } else {
    for (const request of outgoing) outgoingEl.append(requestRow(request, 'outgoing'));
  }
}

async function actOnRequest(requestId, action) {
  try {
    await api.post(`/friends/requests/${requestId}/${action}`);
    toast(action === 'accept' ? 'Friend request accepted' : 'Friend request declined', {
      type: 'success',
    });
    await loadAll();
  } catch (error) {
    toast(error.message, { type: 'error' });
  }
}

async function cancelRequest(requestId) {
  try {
    await api.delete(`/friends/requests/${requestId}`);
    await loadAll();
  } catch (error) {
    toast(error.message, { type: 'error' });
  }
}

/* ---------------- Search ---------------- */

const relationActions = {
  none: (user) => addButton(user, 'Add', 'btn'),
  'pending-in': (user) => addButton(user, 'Accept', 'btn'),
  'pending-out': () =>
    el('button', { type: 'button', class: 'btn btn--small btn--ghost', disabled: true }, 'Sent'),
  friend: () =>
    el('button', { type: 'button', class: 'btn btn--small btn--ghost', disabled: true }, 'Friends'),
};

function addButton(user, label, variant) {
  return el(
    'button',
    {
      type: 'button',
      class: `btn btn--small ${variant === 'btn' ? '' : variant}`.trim(),
      onClick: async () => {
        try {
          await api.post('/friends/requests', { userId: user.id });
          toast(`Request sent to ${user.name}`, { type: 'success' });
          await loadAll();
          await runSearch();
        } catch (error) {
          toast(error.message, { type: 'error' });
        }
      },
    },
    label
  );
}

function renderSearchResults(users) {
  clear(searchResultsEl);
  if (users.length === 0) {
    searchResultsEl.append(el('li', { class: 'empty-state empty-state--sm' }, 'No people found.'));
    return;
  }

  for (const user of users) {
    searchResultsEl.append(
      el(
        'li',
        { class: 'friend-item' },
        avatarNode(user),
        el(
          'div',
          { class: 'friend-item__info' },
          el('span', { class: 'friend-item__name' }, user.name),
          el(
            'span',
            { class: 'friend-item__status' },
            user.online ? 'Online' : `Last seen ${relativeTime(user.lastSeen)}`
          )
        ),
        (relationActions[user.relation] ?? relationActions.none)(user)
      )
    );
  }
}

async function runSearch() {
  const q = searchInput.value.trim();
  if (q.length < 2) {
    searchResultsEl.hidden = true;
    return;
  }

  try {
    const { users } = await api.get(`/users/search?q=${encodeURIComponent(q)}`);
    searchResultsEl.hidden = false;
    renderSearchResults(users);
  } catch (error) {
    toast(error.message, { type: 'error' });
  }
}

/* ---------------- Call history ---------------- */

function renderCalls(calls) {
  clear(callsListEl);

  if (calls.length === 0) {
    callsListEl.append(el('li', { class: 'empty-state empty-state--sm' }, 'No calls yet.'));
    return;
  }

  const me = store.get('user');
  for (const call of calls) {
    const outgoing = call.caller?.id === me?.id;
    const other = outgoing ? call.participants.find((p) => p.id !== me?.id) : call.caller;

    let result = 'Cancelled';
    if (call.status === 'missed') result = 'Missed';
    else if (call.status === 'declined') result = 'Declined';
    else if (call.status === 'completed') result = formatDuration(call.duration);

    callsListEl.append(
      el(
        'li',
        { class: `friend-item${call.status === 'missed' ? ' call-item--missed' : ''}` },
        avatarNode(other ?? { name: 'Unknown' }),
        el(
          'div',
          { class: 'friend-item__info' },
          el('span', { class: 'friend-item__name' }, other?.name ?? 'Unknown'),
          el(
            'span',
            { class: 'friend-item__status' },
            `${outgoing ? '↗ Outgoing' : '↙ Incoming'} · ${relativeTime(call.startedAt)}`
          )
        ),
        el('span', { class: 'call-item__result' }, result)
      )
    );
  }
}

async function loadCalls() {
  try {
    const { calls } = await api.get('/calls');
    renderCalls(calls);
  } catch (error) {
    toast(error.message, { type: 'error' });
  }
}

/* ---------------- Wiring ---------------- */

async function loadAll() {
  const [{ friends }, requests] = await Promise.all([
    api.get('/friends'),
    api.get('/friends/requests'),
  ]);
  store.set('friends', friends);
  store.set('requests', requests);
}

function onPresenceUpdate({ userId, online, lastSeen }) {
  const friends = store.get('friends');
  if (!friends) return;

  const index = friends.findIndex((f) => f.id === userId);
  if (index === -1) return;

  const next = friends.slice();
  next[index] = { ...next[index], online, lastSeen: lastSeen ?? next[index].lastSeen };
  store.set('friends', next);
}

function switchTab(tab) {
  for (const button of root.querySelectorAll('[data-tab]')) {
    button.setAttribute('aria-selected', String(button.dataset.tab === tab));
  }
  root.querySelector('#friends-panel').hidden = tab !== 'friends';
  root.querySelector('#requests-panel').hidden = tab !== 'requests';
  root.querySelector('#calls-panel').hidden = tab !== 'calls';
  if (tab === 'calls') loadCalls();
}

function build() {
  clear(root);

  searchInput = el('input', {
    class: 'input',
    type: 'search',
    placeholder: 'Search people by name…',
    'aria-label': 'Search people by name',
  });
  searchInput.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(runSearch, 300);
  });

  searchResultsEl = el('ul', { class: 'friend-list search-results', hidden: true });

  const friendsTab = el(
    'button',
    {
      type: 'button',
      class: 'sidebar__tab',
      dataset: { tab: 'friends' },
      role: 'tab',
      'aria-selected': 'true',
      onClick: () => switchTab('friends'),
    },
    'Friends'
  );

  requestsBadge = el('span', { class: 'badge', hidden: true });

  const requestsTab = el(
    'button',
    {
      type: 'button',
      class: 'sidebar__tab',
      dataset: { tab: 'requests' },
      role: 'tab',
      'aria-selected': 'false',
      onClick: () => switchTab('requests'),
    },
    'Requests',
    requestsBadge
  );

  const callsTab = el(
    'button',
    {
      type: 'button',
      class: 'sidebar__tab',
      dataset: { tab: 'calls' },
      role: 'tab',
      'aria-selected': 'false',
      onClick: () => switchTab('calls'),
    },
    'Calls'
  );

  friendsListEl = el('ul', { class: 'friend-list', 'aria-label': 'Friends' });
  incomingEl = el('ul', { class: 'friend-list', 'aria-label': 'Incoming requests' });
  outgoingEl = el('ul', { class: 'friend-list', 'aria-label': 'Sent requests' });
  callsListEl = el('ul', { class: 'friend-list', 'aria-label': 'Call history' });

  root.append(
    el(
      'div',
      { class: 'sidebar__header' },
      el('h2', { class: 'sidebar__title' }, 'Friends'),
      searchInput,
      searchResultsEl
    ),
    el('div', { class: 'sidebar__tabs', role: 'tablist' }, friendsTab, requestsTab, callsTab),
    el(
      'div',
      { class: 'sidebar__body' },
      el('div', { id: 'friends-panel' }, friendsListEl),
      el(
        'div',
        { id: 'requests-panel', hidden: true },
        el('h3', { class: 'sidebar__section-title' }, 'Incoming'),
        incomingEl,
        el('h3', { class: 'sidebar__section-title' }, 'Sent'),
        outgoingEl
      ),
      el('div', { id: 'calls-panel', hidden: true }, callsListEl)
    )
  );
}

export function mount(container) {
  root = container;
  build();

  const socket = getSocket();
  const onFriendUpdate = () => {
    loadAll().catch((error) => toast(error.message, { type: 'error' }));
  };
  socket?.on('friend:update', onFriendUpdate);
  socket?.on('presence:update', onPresenceUpdate);

  const unsubFriends = store.subscribe('friends', renderFriends);
  const unsubRequests = store.subscribe('requests', renderRequests);
  const unsubConversations = store.subscribe('conversations', renderFriends);
  const unsubActive = store.subscribe('activeFriend', renderFriends);

  cleanups = [
    () => socket?.off('friend:update', onFriendUpdate),
    () => socket?.off('presence:update', onPresenceUpdate),
    unsubFriends,
    unsubRequests,
    unsubConversations,
    unsubActive,
  ];

  loadAll().catch((error) => toast(error.message, { type: 'error' }));
}

export function unmount() {
  for (const cleanup of cleanups) cleanup();
  cleanups = [];
  clearTimeout(searchTimer);
  root = null;
}
