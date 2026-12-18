import { api } from '../api.js';
import { store } from '../store.js';
import { getSocket } from '../socket.js';
import { toast } from './toast.js';
import { avatarNode } from './avatar.js';
import { el, clear } from '../utils/dom.js';
import { clockTime, dayLabel, relativeTime, formatDuration } from '../utils/time.js';
import { linkify } from '../utils/sanitize.js';
import { startCall } from '../webrtc/call.js';
import { startRoom } from '../webrtc/room.js';
import { notify } from '../notifications.js';

/**
 * Chat pane: conversation header (direct or group), message history with
 * upward pagination, composer with attachments / reply / edit,
 * typing indicator, delivery & read receipts, message deletion.
 * Exports mount(container) / unmount().
 */

let root = null;
let meId = null;
let conversation = null; // active conversation object
let messages = [];
let hasMore = false;
let nextCursor = null;
let loadingOlder = false;
let lastDayLabel = null;
let typingHideTimer = null;
let typingSent = false;
let typingResetTimer = null;
let cleanups = [];

let pendingAttachments = [];
let replyTo = null;
let editing = null;

// DOM references
let headerEl = null;
let emptyEl = null;
let listEl = null;
let formEl = null;
let inputEl = null;
let statusEl = null;
let typingEl = null;
let composerExtras = null;
let attachInput = null;
let attachChips = null;

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const ALLOWED_FILE_TYPES = /^(image\/(png|jpeg|webp|gif)|application\/pdf|text\/plain)$/;

/* ---------------- Header ---------------- */

function friendPresenceText(other) {
  if (!other) return '';
  const friend = (store.get('friends') ?? []).find((f) => f.id === other.id);
  if (!friend) return other.lastSeen ? `Last seen ${relativeTime(other.lastSeen)}` : '';
  if (friend.online) return 'Online';
  return friend.lastSeen ? `Last seen ${relativeTime(friend.lastSeen)}` : 'Offline';
}

function renderHeader() {
  clear(headerEl);
  if (!conversation) {
    headerEl.hidden = true;
    return;
  }

  headerEl.hidden = false;
  const isGroup = conversation.type === 'group';

  statusEl = el(
    'span',
    { class: 'chat__status' },
    isGroup
      ? `${conversation.participants.length} members`
      : friendPresenceText(conversation.otherUser)
  );
  typingEl = el('span', { class: 'chat__typing', hidden: true }, 'typing…');

  const peer = isGroup ? { name: conversation.name } : conversation.otherUser;

  headerEl.append(
    el(
      'button',
      { class: 'chat__back', type: 'button', 'aria-label': 'Back to friends', onClick: closeChat },
      '←'
    ),
    avatarNode(peer),
    el(
      'div',
      { class: 'chat__title' },
      el('span', { class: 'chat__name' }, peer.name),
      statusEl,
      typingEl
    ),
    ...(isGroup
      ? [
          el(
            'button',
            {
              class: 'btn btn--ghost',
              type: 'button',
              onClick: () =>
                startRoom({
                  roomKey: `conversation:${conversation.id}`,
                  title: conversation.name,
                }),
            },
            '📞 Call'
          ),
          el(
            'button',
            {
              class: 'btn btn--ghost',
              type: 'button',
              onClick: leaveGroup,
              title: 'Leave this group',
            },
            'Leave'
          ),
        ]
      : [
          el(
            'button',
            {
              class: 'btn btn--ghost chat__call',
              type: 'button',
              onClick: () => startCall(conversation.otherUser),
            },
            '📞 Call'
          ),
        ])
  );
}

function refreshStatus() {
  if (!conversation || conversation.type === 'group' || !statusEl) return;
  statusEl.textContent = friendPresenceText(conversation.otherUser);
}

async function leaveGroup() {
  if (!conversation) return;
  if (!confirm(`Leave "${conversation.name}"?`)) return;
  try {
    await api.delete(`/conversations/${conversation.id}/participants/me`);
    toast('You left the group', { type: 'success' });
    closeChat();
    refreshConversations();
  } catch (error) {
    toast(error.message, { type: 'error' });
  }
}

/* ---------------- Messages ---------------- */

function participantName(userId) {
  const participant = (conversation?.participants ?? []).find((p) => p.id === userId);
  return participant?.name ?? 'Someone';
}

function daySeparator(date) {
  const label = dayLabel(date);
  if (label === lastDayLabel) return null;
  lastDayLabel = label;
  return el('div', { class: 'day-separator', role: 'separator' }, label);
}

function receiptFor(message) {
  if (message.type === 'call') return null;
  if (message.sender.id !== meId) return null;

  const others = (conversation?.participants ?? []).filter((p) => p.id !== meId).map((p) => p.id);
  if (others.length === 0) return null;

  if (others.some((id) => message.readBy.includes(id))) {
    return el('span', { class: 'receipt receipt--read', 'aria-label': 'Read' }, '✓✓');
  }
  if (others.some((id) => message.deliveredTo.includes(id))) {
    return el('span', { class: 'receipt', 'aria-label': 'Delivered' }, '✓✓');
  }
  return el('span', { class: 'receipt', 'aria-label': 'Sent' }, '✓');
}

function attachmentNode(attachment) {
  if (attachment.type.startsWith('image/')) {
    return el('img', {
      class: 'message__image',
      src: attachment.url,
      alt: attachment.name || 'Shared image',
      loading: 'lazy',
    });
  }
  return el(
    'a',
    {
      class: 'message__file',
      href: attachment.url,
      target: '_blank',
      rel: 'noopener noreferrer',
    },
    el('span', { 'aria-hidden': 'true' }, '📄'),
    attachment.name || 'File'
  );
}

function messageNode(message) {
  if (message.type === 'call') return callLogNode(message);

  const mine = message.sender.id === meId;
  const deleted = Boolean(message.deletedAt);

  const bubble = el('div', {
    class: `message__bubble${deleted ? ' message__bubble--deleted' : ''}`,
  });

  if (message.replyTo && !deleted) {
    bubble.append(
      el(
        'div',
        { class: 'message__reply' },
        el('span', { class: 'message__reply-author' }, participantName(message.replyTo.senderId)),
        el('span', { class: 'message__reply-text' }, message.replyTo.text || 'Attachment')
      )
    );
  }

  if (deleted) {
    bubble.append(el('em', {}, 'This message was deleted'));
  } else {
    if (message.text) bubble.append(linkify(message.text));
    for (const attachment of message.attachments ?? []) {
      bubble.append(attachmentNode(attachment));
    }
  }

  const meta = el('div', { class: 'message__meta' }, clockTime(message.createdAt));
  if (message.editedAt && !deleted) meta.append(el('span', {}, '(edited)'));
  const receipt = receiptFor(message);
  if (receipt) meta.append(receipt);

  const actions = el(
    'div',
    { class: 'message__actions' },
    deleted
      ? null
      : el(
          'button',
          {
            class: 'message__action',
            type: 'button',
            'aria-label': 'Reply',
            title: 'Reply',
            onClick: () => setReply(message),
          },
          '↩'
        ),
    mine && !deleted
      ? el(
          'button',
          {
            class: 'message__action',
            type: 'button',
            'aria-label': 'Edit',
            title: 'Edit',
            onClick: () => startEdit(message),
          },
          '✏'
        )
      : null,
    mine && !deleted
      ? el(
          'button',
          {
            class: 'message__action',
            type: 'button',
            'aria-label': 'Delete',
            title: 'Delete',
            onClick: () => deleteMessage(message),
          },
          '🗑'
        )
      : null
  );

  const wrapper = el(
    'div',
    {
      class: `message ${mine ? 'message--mine' : 'message--theirs'}`,
      dataset: { messageId: message.id },
    },
    el(
      'div',
      { class: 'message__row' },
      actions,
      el(
        'div',
        { class: 'message__body' },
        !mine && conversation?.type === 'group'
          ? el('span', { class: 'message__sender' }, message.sender.name)
          : null,
        bubble,
        meta
      )
    )
  );
  return wrapper;
}

/** Centered pill entry for a call within the chat history. */
function callLogNode(message) {
  const call = message.call ?? {};
  const label =
    call.status === 'completed'
      ? `${call.callType === 'video' ? 'Video' : 'Audio'} call · ${formatDuration(call.duration)}`
      : call.status === 'missed'
        ? 'Missed call'
        : call.status === 'declined'
          ? 'Call declined'
          : 'Call cancelled';

  return el(
    'div',
    {
      class: `call-log${call.status === 'missed' ? ' call-log--missed' : ''}`,
      dataset: { messageId: message.id },
    },
    el('span', { class: 'call-log__icon', 'aria-hidden': 'true' }, '📞'),
    el('span', {}, `${label} · ${clockTime(message.createdAt)}`)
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

function rerenderMessage(messageId) {
  const message = messages.find((m) => m.id === messageId);
  const node = listEl?.querySelector(`[data-message-id="${CSS.escape(messageId)}"]`);
  if (message && node) node.replaceWith(messageNode(message));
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

/* ---------------- Composer extras (reply / edit / attachments) ---------------- */

function renderComposerExtras() {
  clear(composerExtras);
  composerExtras.hidden = !(replyTo || editing || pendingAttachments.length > 0);

  if (editing) {
    composerExtras.append(
      el(
        'div',
        { class: 'composer-note' },
        el('span', {}, `Editing: ${editing.text.slice(0, 80)}`),
        el(
          'button',
          {
            type: 'button',
            class: 'composer-note__close',
            'aria-label': 'Cancel editing',
            onClick: cancelComposer,
          },
          '×'
        )
      )
    );
  } else if (replyTo) {
    composerExtras.append(
      el(
        'div',
        { class: 'composer-note' },
        el(
          'span',
          {},
          `Replying to ${participantName(replyTo.sender.id)}: ${replyTo.text.slice(0, 80) || 'Attachment'}`
        ),
        el(
          'button',
          {
            type: 'button',
            class: 'composer-note__close',
            'aria-label': 'Cancel reply',
            onClick: cancelComposer,
          },
          '×'
        )
      )
    );
  }

  clear(attachChips);
  pendingAttachments.forEach((attachment, index) => {
    attachChips.append(
      el(
        'span',
        { class: 'attach-chip' },
        attachment.type.startsWith('image/') ? '🖼' : '📄',
        attachment.name.slice(0, 24),
        el(
          'button',
          {
            type: 'button',
            class: 'attach-chip__remove',
            'aria-label': `Remove ${attachment.name}`,
            onClick: () => {
              pendingAttachments.splice(index, 1);
              renderComposerExtras();
            },
          },
          '×'
        )
      )
    );
  });
}

function setReply(message) {
  editing = null;
  replyTo = message;
  inputEl.focus();
  renderComposerExtras();
}

function startEdit(message) {
  replyTo = null;
  editing = message;
  inputEl.value = message.text;
  autoGrow();
  inputEl.focus();
  renderComposerExtras();
}

function cancelComposer() {
  if (editing) inputEl.value = '';
  editing = null;
  replyTo = null;
  renderComposerExtras();
}

async function attachFile(file) {
  if (!file) return;
  if (!ALLOWED_FILE_TYPES.test(file.type)) {
    toast('Only images, PDF or plain text files are allowed', { type: 'error' });
    return;
  }
  if (file.size > MAX_FILE_BYTES) {
    toast('File is too large (max 10 MB)', { type: 'error' });
    return;
  }

  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Could not read the file'));
    reader.readAsDataURL(file);
  }).catch((error) => {
    toast(error.message, { type: 'error' });
    return null;
  });
  if (!dataUrl) return;

  try {
    const data = await api.post('/uploads', { dataUrl, name: file.name });
    pendingAttachments.push(data.attachment);
    renderComposerExtras();
  } catch (error) {
    toast(error.message, { type: 'error' });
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
    /* Non-critical - sidebar retries on the next event. */
  }
}

async function openDirect(friend) {
  try {
    const { conversation: conv } = await api.post('/conversations', { userId: friend.id });
    await openConversation(conv);
  } catch (error) {
    toast(error.message, { type: 'error' });
  }
}

async function openConversation(conv) {
  conversation = conv;
  messages = [];
  hasMore = false;
  nextCursor = null;
  pendingAttachments = [];
  replyTo = null;
  editing = null;
  inputEl.value = '';
  renderComposerExtras();

  emptyEl.hidden = true;
  listEl.hidden = false;
  formEl.hidden = false;
  renderHeader();
  clear(listEl);
  listEl.append(
    el('div', { class: 'chat__loading' }, el('span', { class: 'spinner' }), 'Loading messages…')
  );

  try {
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
  pendingAttachments = [];
  replyTo = null;
  editing = null;
  store.set('activeChat', null);
  document.querySelector('.app-layout')?.classList.remove('app-layout--chat-active');
  renderHeader();
  listEl.hidden = true;
  formEl.hidden = true;
  emptyEl.hidden = false;
  composerExtras.hidden = true;
  clear(listEl);
}

/* ---------------- Typing ---------------- */

function showTyping(name) {
  if (!typingEl) return;
  typingEl.textContent = conversation?.type === 'group' ? `${name} is typing…` : 'typing…';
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
  if (!conversation) return;
  if (!text && pendingAttachments.length === 0 && !editing) return;

  const socket = getSocket();

  if (editing) {
    if (!socket?.connected) return toast('You are offline', { type: 'error' });
    socket.emit('message:edit', { messageId: editing.id, text }, (result) => {
      if (result?.ok) {
        const message = messages.find((m) => m.id === editing.id);
        if (message) {
          message.text = text;
          message.editedAt = new Date().toISOString();
          rerenderMessage(message.id);
        }
        cancelComposer();
      } else {
        toast(result?.error ?? 'Could not edit the message', { type: 'error' });
      }
    });
    return;
  }

  if (!socket?.connected) {
    toast('You are offline - message not sent', { type: 'error' });
    return;
  }

  const payload = { conversationId: conversation.id, text };
  if (pendingAttachments.length > 0) payload.attachments = pendingAttachments;
  if (replyTo) payload.replyTo = replyTo.id;

  inputEl.value = '';
  autoGrow();
  typingSent = false;
  socket.emit('typing:stop', { conversationId: conversation.id });

  socket.emit('message:send', payload, (result) => {
    if (result?.ok) {
      appendMessage(result.message, { scroll: true });
      pendingAttachments = [];
      replyTo = null;
      renderComposerExtras();
    } else {
      toast(result?.error ?? 'Message could not be sent', { type: 'error' });
      inputEl.value = text;
    }
  });
}

function deleteMessage(message) {
  if (!confirm('Delete this message?')) return;
  getSocket()?.emit('message:delete', { messageId: message.id }, (result) => {
    if (!result?.ok) toast(result?.error ?? 'Could not delete the message', { type: 'error' });
    else {
      message.deletedAt = new Date().toISOString();
      message.text = '';
      message.attachments = [];
      rerenderMessage(message.id);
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
  } else {
    appendMessage(message, { scroll: message.sender.id !== meId });
    getSocket()?.emit('message:read', { conversationId: conversation.id });
  }

  if (message.sender.id !== meId) {
    notify(message.sender.name, {
      body: message.text || 'Sent an attachment',
      tag: `conv-${message.conversationId}`,
    });
  }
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

function onEdited({ messageId, conversationId, text, editedAt }) {
  if (!conversation || conversationId !== conversation.id) return;
  const message = messages.find((m) => m.id === messageId);
  if (!message) return;
  message.text = text;
  message.editedAt = editedAt;
  rerenderMessage(messageId);
}

function onDeleted({ messageId, conversationId }) {
  if (!conversation || conversationId !== conversation.id) return;
  const message = messages.find((m) => m.id === messageId);
  if (!message) return;
  message.deletedAt = new Date().toISOString();
  message.text = '';
  message.attachments = [];
  rerenderMessage(messageId);
}

function onTypingStart({ conversationId, userId, name }) {
  if (!conversation || conversationId !== conversation.id || userId === meId) return;
  showTyping(name);
}

function onTypingStop({ conversationId, userId }) {
  if (!conversation || conversationId !== conversation.id || userId === meId) return;
  hideTyping();
}

function onConversationUpdate() {
  refreshConversations(); // a group was created/changed/left - refresh the list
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
    el('p', {}, 'Select a friend or group to start chatting'),
    el('p', { class: 'empty-state__hint' }, 'Your messages are delivered in real time.')
  );

  listEl = el('div', {
    class: 'chat__messages',
    role: 'log',
    'aria-label': 'Messages',
    hidden: true,
  });

  composerExtras = el('div', { class: 'composer-extras', hidden: true });
  attachChips = el('div', { class: 'attach-chips' });
  composerExtras.append(attachChips);

  inputEl = el('textarea', {
    class: 'chat__input',
    rows: '1',
    maxlength: '2000',
    placeholder: 'Write a message…',
    'aria-label': 'Message',
  });

  attachInput = el('input', {
    type: 'file',
    class: 'visually-hidden',
    accept: 'image/png,image/jpeg,image/webp,image/gif,application/pdf,text/plain',
    'aria-label': 'Attach a file',
  });
  attachInput.addEventListener('change', async () => {
    await attachFile(attachInput.files?.[0]);
    attachInput.value = '';
  });

  formEl = el(
    'form',
    { class: 'chat__composer-wrap', hidden: true },
    composerExtras,
    el(
      'div',
      { class: 'chat__composer' },
      el(
        'button',
        {
          class: 'chat__attach',
          type: 'button',
          'aria-label': 'Attach a file',
          title: 'Attach a file',
          onClick: () => attachInput.click(),
        },
        '📎'
      ),
      attachInput,
      inputEl,
      el(
        'button',
        { class: 'btn chat__send', type: 'submit', 'aria-label': 'Send message' },
        'Send'
      )
    )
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
    if (event.key === 'Escape' && (replyTo || editing)) cancelComposer();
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
  socket?.on('message:edited', onEdited);
  socket?.on('message:deleted', onDeleted);
  socket?.on('typing:start', onTypingStart);
  socket?.on('typing:stop', onTypingStop);
  socket?.on('conversation:update', onConversationUpdate);

  const unsubActive = store.subscribe('activeChat', (payload) => {
    if (!payload) closeChat();
    else if (payload.mode === 'direct') openDirect(payload.friend);
    else if (payload.mode === 'group') openConversation(payload.conversation);
  });
  const unsubPresence = store.subscribe('friends', refreshStatus);
  const unsubConversations = store.subscribe('conversations', (list) => {
    // Keep the active group's member data fresh.
    if (conversation?.type === 'group') {
      const fresh = list.find((c) => c.id === conversation.id);
      if (fresh) {
        conversation = fresh;
        refreshStatus();
      }
    }
  });

  cleanups = [
    () => socket?.off('message:new', onMessageNew),
    () => socket?.off('message:delivered', onDelivered),
    () => socket?.off('message:read', onRead),
    () => socket?.off('message:edited', onEdited),
    () => socket?.off('message:deleted', onDeleted),
    () => socket?.off('typing:start', onTypingStart),
    () => socket?.off('typing:stop', onTypingStop),
    () => socket?.off('conversation:update', onConversationUpdate),
    unsubActive,
    unsubPresence,
    unsubConversations,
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
