# Socket events

Source of truth for the Socket.io protocol between the Streamify client and server.
Presence and friend hints are implemented (Phase 2); chat events arrive in Phase 3 and call
signaling in Phase 4.

## Authentication

The socket handshake reuses the httpOnly JWT cookie from the REST session
(`streamify_token`). Unauthenticated sockets are rejected with
`connect_error: "unauthorized"`.

Every authenticated socket joins its personal room `user:<id>`. The server always uses the
user id from the authenticated socket - never user ids sent by the client.

## Conventions

- Server-to-client event payloads are plain objects.
- Presence and friend events are only delivered to users with a relationship to the subject.

## Events (implemented)

### Presence

| Event             | Direction       | Payload                        | Notes                                                                                                                              |
| ----------------- | --------------- | ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| `presence:update` | server → client | `{ userId, online, lastSeen }` | Sent to friends when a user's first socket connects (`online: true`) or last socket disconnects (`online: false`, `lastSeen` set). |

### Friends

| Event           | Direction       | Payload    | Notes                                                                                                                       |
| --------------- | --------------- | ---------- | --------------------------------------------------------------------------------------------------------------------------- |
| `friend:update` | server → client | `{ type }` | Hint to refresh friends/requests UI. `type` is one of `request`, `accepted`, `declined`, `cancelled`, `removed`, `blocked`. |

### Chat

All chat events are addressed to each participant's personal room `user:<id>`.
The server verifies that the socket user belongs to the conversation before
relaying anything, and the sender is always the authenticated socket user.

| Event               | Direction       | Payload                            | Notes                                                                      |
| ------------------- | --------------- | ---------------------------------- | -------------------------------------------------------------------------- |
| `message:send`      | client → server | `{ conversationId, text }` + ack   | Ack: `{ ok: true, message }` or `{ ok: false, error }`. Text 1-2000 chars. |
| `message:new`       | server → client | serialized message                 | Sent to every other participant.                                           |
| `message:delivered` | server → client | `{ conversationId, by: [userId] }` | Recipient was online (or fetched history) - shows the second check mark.   |
| `message:read`      | client → server | `{ conversationId }` + ack         | Marks all messages in the conversation as read by me.                      |
| `message:read`      | server → client | `{ conversationId, by: [userId] }` | Read receipt to the sender.                                                |
| `typing:start`      | client → server | `{ conversationId }`               | Relayed as `typing:start` with `{ conversationId, userId, name }`.         |
| `typing:stop`       | client → server | `{ conversationId }`               | Same relay shape as above.                                                 |

Message shape:

```json
{
  "id": "…",
  "conversationId": "…",
  "sender": { "id": "…", "name": "Ada", "avatarUrl": "" },
  "text": "Hello!",
  "attachments": [],
  "replyTo": null,
  "readBy": ["userId"],
  "deliveredTo": ["userId"],
  "createdAt": "2026-01-01T00:00:00.000Z",
  "editedAt": null,
  "deletedAt": null
}
```

## Planned events

### Calls (Phase 4)

- `call:invite`, `call:ringing`, `call:accept`, `call:decline`, `call:cancel`, `call:busy`,
  `call:offer`, `call:answer`, `call:ice-candidate`, `call:end`, `call:toggle-media`

Relaying is only allowed between friends (or conversation participants), enforced server-side.
