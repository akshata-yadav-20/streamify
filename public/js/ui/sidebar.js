import { api } from '../api.js';
import { store } from '../store.js';
import { getSocket } from '../socket.js';
import { toast } from './toast.js';
import { avatarNode } from './avatar.js';
import { el, clear } from '../utils/dom.js';
import { relativeTime, formatDuration } from '../utils/time.js';

/**
 * Sidebar: friends list with live presence and unread badges, request inbox,
 * groups, call history and user search. Exports mount(container) / unmount().
 */

let root = null;
let friendsListEl = null;
let groupsListEl = null;
let incomingEl = null;
let outgoingEl = null;
let callsListEl = null;
let searchResultsEl = null;
let searchInput = null;
let requestsBadge = null;
let groupDialog = null;
let groupNameInput = null;
let groupMembersEl = null;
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
  store.set('activeChat', { mode: 'direct', friend });
}

function selectGroup(conversation) {
  store.set('activeChat', { mode: 'group', conversation });
}

/* ---------------- Friends ---------------- */

function renderFriends() {
  if (!friendsListEl) return;
  const friends = store.get('friends') ?? [];
  const activeChat = store.get('activeChat');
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
    const isActive = activeChat?.mode === 'direct' && activeChat.friend.id === friend.id;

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

/* ---------------- Groups ---------------- */

function renderGroups() {
  if (!groupsListEl) return;
  const groups = (store.get('conversations') ?? []).filter((c) => c.type === 'group');
  const activeChat = store.get('activeChat');
  clear(groupsListEl);

  if (groups.length === 0) {
    groupsListEl.append(
      el('li', { class: 'empty-state empty-state--sm' }, 'No groups yet - create one!')
    );
    return;
  }

  for (const group of groups) {
    const isActive = activeChat?.mode === 'group' && activeChat.conversation.id === group.id;
    groupsListEl.append(
      el(
        'li',
        { class: `friend-item${isActive ? ' friend-item--active' : ''}` },
        el(
          'button',
          {
            class: 'friend-item__open',
            type: 'button',
            'aria-current': isActive ? 'true' : 'false',
            onClick: () => selectGroup(group),
          },
          avatarNode({ name: group.name }),
          el(
            'span',
            { class: 'friend-item__info' },
            el('span', { class: 'friend-item__name' }, group.name),
            el('span', { class: 'friend-item__status' }, `${group.participants.length} members`)
          ),
          group.unreadCount > 0
            ? el(
                'span',
                { class: 'badge' },
                group.unreadCount > 99 ? '99+' : String(group.unreadCount)
              )
            : null
        )
      )
    );
  }
}

function openGroupDialog() {
  clear(groupMembersEl);
  const friends = store.get('friends') ?? [];

  if (friends.length === 0) {
    groupMembersEl.append(el('p', { class: 'field__hint' }, 'Add some friends first.'));
  }
  for (const friend of friends) {
    groupMembersEl.append(
      el(
        'label',
        { class: 'group-members__item' },
        el('input', { type: 'checkbox', value: friend.id }),
        friend.name
      )
    );
  }

  groupNameInput.value = '';
  groupDialog.showModal();
  groupNameInput.focus();
}

async function createGroup(event) {
  event.preventDefault();

  const name = groupNameInput.value.trim();
  const participantIds = [...groupMembersEl.querySelectorAll('input:checked')].map(
    (input) => input.value
  );

  if (name.length < 2) return toast('Give the group a name (2+ characters)', { type: 'error' });
  if (participantIds.length === 0) return toast('Pick at least one friend', { type: 'error' });

  try {
    const { conversation } = await api.post('/conversations/group', { name, participantIds });
    groupDialog.close();

    const { conversations } = await api.get('/conversations');
    store.set('conversations', conversations);
    store.set('activeChat', { mode: 'group', conversation });
    toast(`Group "${name}" created`, { type: 'success' });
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

/** Create a shareable meeting link and copy it to the clipboard. */
async function createMeetingLink() {
  try {
    const { url } = await api.post('/meetings');
    const absolute = `${location.origin}${url}`;
    try {
      await navigator.clipboard.writeText(absolute);
      toast('Meeting link copied to clipboard', { type: 'success' });
    } catch {
      toast(`Meeting link: ${absolute}`, { type: 'info', timeout: 8000 });
    }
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

  const tab = (id, label, extra = null) =>
    el(
      'button',
      {
        type: 'button',
        class: 'sidebar__tab',
        dataset: { tab: id },
        role: 'tab',
        'aria-selected': String(id === 'friends'),
        onClick: () => switchTab(id),
      },
      label,
      extra
    );

  requestsBadge = el('span', { class: 'badge', hidden: true });

  friendsListEl = el('ul', { class: 'friend-list', 'aria-label': 'Friends' });
  groupsListEl = el('ul', { class: 'friend-list', 'aria-label': 'Groups' });
  incomingEl = el('ul', { class: 'friend-list', 'aria-label': 'Incoming requests' });
  outgoingEl = el('ul', { class: 'friend-list', 'aria-label': 'Sent requests' });
  callsListEl = el('ul', { class: 'friend-list', 'aria-label': 'Call history' });

  // ---- New group dialog ----
  groupNameInput = el('input', {
    class: 'input',
    id: 'group-name',
    type: 'text',
    maxlength: '60',
    placeholder: 'e.g. Study buddies',
  });
  groupMembersEl = el('div', { class: 'group-members' });

  groupDialog = el(
    'dialog',
    { class: 'group-dialog card', 'aria-labelledby': 'group-dialog-title' },
    el(
      'form',
      { id: 'group-form' },
      el('h2', { id: 'group-dialog-title' }, 'New group'),
      el(
        'div',
        { class: 'field' },
        el('label', { for: 'group-name' }, 'Group name'),
        groupNameInput
      ),
      el(
        'fieldset',
        { class: 'field group-members-field' },
        el('legend', { class: 'field__hint' }, 'Add friends'),
        groupMembersEl
      ),
      el(
        'div',
        { class: 'group-dialog__actions' },
        el(
          'button',
          { class: 'btn btn--ghost', type: 'button', onClick: () => groupDialog.close() },
          'Cancel'
        ),
        el('button', { class: 'btn', type: 'submit' }, 'Create group')
      )
    )
  );
  groupDialog.querySelector('form').addEventListener('submit', createGroup);

  root.append(
    el(
      'div',
      { class: 'sidebar__header' },
      el('h2', { class: 'sidebar__title' }, 'Friends'),
      searchInput,
      searchResultsEl
    ),
    el(
      'div',
      { class: 'sidebar__tabs', role: 'tablist' },
      tab('friends', 'Friends'),
      tab('requests', 'Requests', requestsBadge),
      tab('calls', 'Calls')
    ),
    el(
      'div',
      { class: 'sidebar__body' },
      el(
        'div',
        { id: 'friends-panel' },
        friendsListEl,
        el(
          'div',
          { class: 'sidebar__section-title-row' },
          el('h3', { class: 'sidebar__section-title' }, 'Groups'),
          el(
            'button',
            { class: 'sidebar__new-group', type: 'button', onClick: openGroupDialog },
            '+ New'
          )
        ),
        groupsListEl
      ),
      el(
        'div',
        { id: 'requests-panel', hidden: true },
        el('h3', { class: 'sidebar__section-title' }, 'Incoming'),
        incomingEl,
        el('h3', { class: 'sidebar__section-title' }, 'Sent'),
        outgoingEl
      ),
      el(
        'div',
        { id: 'calls-panel', hidden: true },
        el(
          'div',
          { class: 'sidebar__section-title-row' },
          el('h3', { class: 'sidebar__section-title' }, 'Calls'),
          el(
            'button',
            { class: 'sidebar__new-group', type: 'button', onClick: createMeetingLink },
            'Meeting link'
          )
        ),
        callsListEl
      )
    ),
    groupDialog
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
  const unsubConversations = store.subscribe('conversations', () => {
    renderFriends();
    renderGroups();
  });
  const unsubActive = store.subscribe('activeChat', () => {
    renderFriends();
    renderGroups();
  });

  cleanups = [
    () => socket?.off('friend:update', onFriendUpdate),
    () => socket?.off('presence:update', onPresenceUpdate),
    unsubFriends,
    unsubRequests,
    unsubConversations,
    unsubActive,
  ];

  loadAll().catch((error) => toast(error.message, { type: 'error' }));
  renderGroups();
}

export function unmount() {
  for (const cleanup of cleanups) cleanup();
  cleanups = [];
  clearTimeout(searchTimer);
  root = null;
}
