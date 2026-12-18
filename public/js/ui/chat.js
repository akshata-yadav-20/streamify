import { api } from '../api.js';
import { store } from '../store.js';
import { getSocket } from '../socket.js';
import { toast } from './toast.js';
import { avatarNode } from './avatar.js';
import { el, clear } from '../utils/dom.js';
import { clockTime, dayLabel, relativeTime } from '../utils/time.js';
import { linkify } from '../utils/sanitize.js';
import { startCall } from '../webrtc/call.js';

/**
 * Chat pane: conversation header, message history with upward pagination,
 * composer, typing indicator and delivery/read receipts.
 * Exports mount(container) / unmount().
 */

let root = null;
let meId = null;
let conversation = null;
let messages = [];
let hasMore = false;
let nextCursor = null;
let loadingOlder = false;
let lastDayLabel = null;
let typingHideTimer = null;
let typingSent = false;
let typingResetTimer = null;
let cleanups = [];

// DOM references
let headerEl = null;
let emptyEl = null;
let listEl = null;
let formEl = null;
let inputEl = null;
let statusEl = null;
let typingEl = null;

/* ---------------- Header ---------------- */

function friendPresenceText(other) {
  const friend = (store.get('friends') ?? []).find((f) => f.id === other.id);
  if (!friend) return '';
  if (friend.online) return 'Online';
  return friend.lastSeen ? `Last seen ${relativeTime(friend.lastSeen)}` : 'Offline';
}

function renderHeader() {
  clear(headerEl);

  if (!conversation) {
    headerEl.hidden = true;
    return;
  }

  const other = conversation.otherUser;
  statusEl = el('span', { class: 'chat__status' }, friendPresenceText(other));
  typingEl = el('span', { class: 'chat__typing', hidden: true }, 'typing…');

  headerEl.hidden = false;
  headerEl.append(
    el(
      'button',
      {
        class: 'chat__back',
        type: 'button',
        'aria-label': 'Back to friends',
        onClick: closeChat,
      },
      '←'
    ),
    avatarNode(other),
    el(
      'div',
      { class: 'chat__title' },
      el('span', { class: 'chat__name' }, other.name),
      statusEl,
      typingEl
    ),
    el(
      'button',
      {
        class: 'btn btn--ghost chat__call',
        type: 'button',
        onClick: () => startCall(other),
      },
      '📞 Call'
    )
  );
}

function refreshStatus() {
  if (!conversation || !statusEl) return;
  statusEl.textContent = friendPresenceText(conversation.otherUser);
}

/* ---------------- Messages ---------------- */

function daySeparator(date) {
  const label = dayLabel(date);
  if (label === lastDayLabel) return null;
  lastDayLabel = label;
  return el('div', { class: 'day-separator', role: 'separator' }, label);
}

function receiptFor(message) {
  const recipientId = conversation?.otherUser?.id;
  if (!recipientId || message.sender.id !== meId) return null;
  if (message.readBy.includes(recipientId)) {
    return el('span', { class: 'receipt receipt--read', 'aria-label': 'Read' }, '✓✓');
  }
  if (message.deliveredTo.includes(recipientId)) {
    return el('span', { class: 'receipt', 'aria-label': 'Delivered' }, '✓✓');
  }
  return el('span', { class: 'receipt', 'aria-label': 'Sent' }, '✓');
}

function messageNode(message) {
  const mine = message.sender.id === meId;
  const meta = el('div', { class: 'message__meta' }, clockTime(message.createdAt));
  const receipt = receiptFor(message);
  if (receipt) meta.append(receipt);

  const bubble = el('div', { class: 'message__bubble' }, linkify(message.text));

  return el(
    'div',
    {
      class: `message ${mine ? 'message--mine' : 'message--theirs'}`,
      dataset: { messageId: message.id },
    },
    bubble,
    meta
  );
}

function isNearBottom() {
  return listEl.scrollHeight - listEl.scrollTop - listEl.clientHeight < 120;
}

function scrollToBottom() {
  listEl.scrollTop = listEl.scrollHeight;
}

function renderAll({ keepScroll = false, prevHeight = 0, prevTop = 0 } = {}) {
  clear(listEl);
  lastDayLabel = null;

  for (const message of messages) {
    const separator = daySeparator(message.createdAt);
    if (separator) listEl.append(separator);
    listEl.append(messageNode(message));
  }

  if (keepScroll) listEl.scrollTop = listEl.scrollHeight - prevHeight + prevTop;
  else scrollToBottom();
}

function appendMessage(message, { scroll = false } = {}) {
  if (messages.some((m) => m.id === message.id)) return;
  messages.push(message);

  const stick = scroll || isNearBottom();
  const separator = daySeparator(message.createdAt);
  if (separator) listEl.append(separator);
  listEl.append(messageNode(message));
  if (stick) scrollToBottom();
}

function updateReceipts(mutator) {
  for (const message of messages) mutator(message);
  for (const message of messages) {
    const node = listEl.querySelector(`[data-message-id="${CSS.escape(message.id)}"] .receipt`);
    const fresh = receiptFor(message);
    if (node && fresh) node.replaceWith(fresh);
    else if (node && !fresh) node.remove();
  }
}

async function loadOlder() {
  if (!hasMore || loadingOlder || !nextCursor || !conversation) return;
  loadingOlder = true;

  const prevHeight = listEl.scrollHeight;
  const prevTop = listEl.scrollTop;

  try {
    const page = await api.get(`/conversations/${conversation.id}/messages?before=${nextCursor}`);
    hasMore = page.hasMore;
    nextCursor = page.nextCursor;
    messages = [...page.messages, ...messages];
    renderAll({ keepScroll: true, prevHeight, prevTop });
  } catch (error) {
    toast(error.message, { type: 'error' });
  } finally {
    loadingOlder = false;
  }
}

/* ---------------- Conversations ---------------- */

function updateConversations(updater) {
  const conversations = store.get('conversations') ?? [];
  store.set('conversations', updater(conversations));
}

function markConversationRead(conversationId) {
  updateConversations((list) =>
    list.map((c) => (c.id === conversationId ? { ...c, unreadCount: 0 } : c))
  );
}

function bumpConversation(message) {
  updateConversations((list) => {
    const index = list.findIndex((c) => c.id === message.conversationId);
    if (index === -1) {
      // A conversation we did not know about yet - refetch quietly.
      refreshConversations();
      return list;
    }
    const next = list.slice();
    next[index] = {
      ...next[index],
      unreadCount: (next[index].unreadCount ?? 0) + 1,
      lastMessage: {
        text: message.text.slice(0, 120),
        sender: message.sender.id,
        createdAt: message.createdAt,
      },
      updatedAt: message.createdAt,
    };
    return next;
  });
}

async function refreshConversations() {
  try {
    const { conversations } = await api.get('/conversations');
    store.set('conversations', conversations);
  } catch {
    /* Non-critical - sidebar will retry on next event. */
  }
}

async function openChat(friend) {
  try {
    const { conversation: conv } = await api.post('/conversations', { userId: friend.id });
    conversation = conv;
    messages = [];
    hasMore = false;
    nextCursor = null;

    emptyEl.hidden = true;
    listEl.hidden = false;
    formEl.hidden = false;
    renderHeader();
    clear(listEl);
    listEl.append(
      el('div', { class: 'chat__loading' }, el('span', { class: 'spinner' }), 'Loading messages…')
    );

    const page = await api.get(`/conversations/${conversation.id}/messages`);
    messages = page.messages;
    hasMore = page.hasMore;
    nextCursor = page.nextCursor;
    renderAll();

    getSocket()?.emit('message:read', { conversationId: conversation.id });
    markConversationRead(conversation.id);

    document.querySelector('.app-layout')?.classList.add('app-layout--chat-active');
    inputEl.focus();
  } catch (error) {
    toast(error.message, { type: 'error' });
  }
}

function closeChat() {
  conversation = null;
  messages = [];
  store.set('activeFriend', null);
  document.querySelector('.app-layout')?.classList.remove('app-layout--chat-active');
  renderHeader();
  listEl.hidden = true;
  formEl.hidden = true;
  emptyEl.hidden = false;
  clear(listEl);
}

/* ---------------- Typing ---------------- */

function showTyping() {
  if (!typingEl) return;
  typingEl.hidden = false;
  clearTimeout(typingHideTimer);
  typingHideTimer = setTimeout(() => {
    if (typingEl) typingEl.hidden = true;
  }, 3000);
}

function hideTyping() {
  clearTimeout(typingHideTimer);
  if (typingEl) typingEl.hidden = true;
}

function signalTyping() {
  if (!conversation) return;
  const socket = getSocket();
  if (!socket) return;

  if (!typingSent) {
    socket.emit('typing:start', { conversationId: conversation.id });
    typingSent = true;
  }
  clearTimeout(typingResetTimer);
  typingResetTimer = setTimeout(() => {
    typingSent = false;
    socket.emit('typing:stop', { conversationId: conversation.id });
  }, 1500);
}

/* ---------------- Composer ---------------- */

function sendMessage() {
  const text = inputEl.value.trim();
  if (!text || !conversation) return;

  const socket = getSocket();
  if (!socket?.connected) {
    toast('You are offline - message not sent', { type: 'error' });
    return;
  }

  inputEl.value = '';
  autoGrow();
  typingSent = false;
  socket.emit('typing:stop', { conversationId: conversation.id });

  socket.emit('message:send', { conversationId: conversation.id, text }, (result) => {
    if (result?.ok) appendMessage(result.message, { scroll: true });
    else {
      toast(result?.error ?? 'Message could not be sent', { type: 'error' });
      inputEl.value = text;
    }
  });
}

function autoGrow() {
  inputEl.style.height = 'auto';
  inputEl.style.height = `${Math.min(inputEl.scrollHeight, 120)}px`;
}

/* ---------------- Socket handlers ---------------- */

function onMessageNew(message) {
  if (!conversation || message.conversationId !== conversation.id) {
    bumpConversation(message);
    return;
  }
  appendMessage(message, { scroll: message.sender.id !== meId });
  getSocket()?.emit('message:read', { conversationId: conversation.id });
}

function onDelivered({ conversationId, by }) {
  if (!conversation || conversationId !== conversation.id) return;
  updateReceipts((message) => {
    for (const userId of by) {
      if (!message.deliveredTo.includes(userId)) message.deliveredTo.push(userId);
    }
  });
}

function onRead({ conversationId, by }) {
  if (!conversation || conversationId !== conversation.id) return;
  updateReceipts((message) => {
    for (const userId of by) {
      if (!message.readBy.includes(userId)) message.readBy.push(userId);
      if (!message.deliveredTo.includes(userId)) message.deliveredTo.push(userId);
    }
  });
}

function onTypingStart({ conversationId, userId }) {
  if (!conversation || conversationId !== conversation.id || userId === meId) return;
  showTyping();
}

function onTypingStop({ conversationId, userId }) {
  if (!conversation || conversationId !== conversation.id || userId === meId) return;
  hideTyping();
}

/* ---------------- Build / lifecycle ---------------- */

function build() {
  clear(root);
  root.classList.add('chat');

  headerEl = el('header', { class: 'chat__header', hidden: true });

  emptyEl = el(
    'div',
    { class: 'empty-state chat__empty' },
    el('div', { class: 'empty-state__icon', 'aria-hidden': 'true' }, '💬'),
    el('p', {}, 'Select a friend to start chatting'),
    el('p', { class: 'empty-state__hint' }, 'Your messages are delivered in real time.')
  );

  listEl = el('div', {
    class: 'chat__messages',
    role: 'log',
    'aria-label': 'Messages',
    hidden: true,
  });

  inputEl = el('textarea', {
    class: 'chat__input',
    rows: '1',
    maxlength: '2000',
    placeholder: 'Write a message…',
    'aria-label': 'Message',
  });

  formEl = el(
    'form',
    { class: 'chat__composer', hidden: true },
    inputEl,
    el('button', { class: 'btn chat__send', type: 'submit', 'aria-label': 'Send message' }, 'Send')
  );

  formEl.addEventListener('submit', (event) => {
    event.preventDefault();
    sendMessage();
  });

  inputEl.addEventListener('input', () => {
    autoGrow();
    signalTyping();
  });

  inputEl.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      sendMessage();
    }
  });

  listEl.addEventListener('scroll', () => {
    if (listEl.scrollTop < 80) loadOlder();
  });

  root.append(headerEl, emptyEl, listEl, formEl);
}

export function mount(container, { currentUser } = {}) {
  root = container;
  meId = currentUser?.id ?? store.get('user')?.id ?? null;
  build();

  const socket = getSocket();
  socket?.on('message:new', onMessageNew);
  socket?.on('message:delivered', onDelivered);
  socket?.on('message:read', onRead);
  socket?.on('typing:start', onTypingStart);
  socket?.on('typing:stop', onTypingStop);

  const unsubActive = store.subscribe('activeFriend', (friend) => {
    if (friend) openChat(friend);
    else closeChat();
  });
  const unsubPresence = store.subscribe('friends', refreshStatus);

  cleanups = [
    () => socket?.off('message:new', onMessageNew),
    () => socket?.off('message:delivered', onDelivered),
    () => socket?.off('message:read', onRead),
    () => socket?.off('typing:start', onTypingStart),
    () => socket?.off('typing:stop', onTypingStop),
    unsubActive,
    unsubPresence,
  ];

  refreshConversations();
}

export function unmount() {
  for (const cleanup of cleanups) cleanup();
  cleanups = [];
  clearTimeout(typingHideTimer);
  clearTimeout(typingResetTimer);
  root = null;
}
