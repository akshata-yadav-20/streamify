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

| Event               | Direction       | Payload                                         | Notes                                                                      |
| ------------------- | --------------- | ----------------------------------------------- | -------------------------------------------------------------------------- |
| `message:send`      | client → server | `{ conversationId, text }` + ack                | Ack: `{ ok: true, message }` or `{ ok: false, error }`. Text 1-2000 chars. |
| `message:new`       | server → client | serialized message                              | Sent to every other participant.                                           |
| `message:delivered` | server → client | `{ conversationId, by: [userId] }`              | Recipient was online (or fetched history) - shows the second check mark.   |
| `message:read`      | client → server | `{ conversationId }` + ack                      | Marks all messages in the conversation as read by me.                      |
| `message:read`      | server → client | `{ conversationId, by: [userId] }`              | Read receipt to the sender.                                                |
| `message:edit`      | client → server | `{ messageId, text }` + ack                     | Only the sender can edit.                                                  |
| `message:edited`    | server → client | `{ messageId, conversationId, text, editedAt }` | Broadcast to other participants.                                           |
| `message:delete`    | client → server | `{ messageId }` + ack                           | Only the sender can delete (soft delete).                                  |
| `message:deleted`   | server → client | `{ messageId, conversationId }`                 | Broadcast to other participants.                                           |
| `typing:start`      | client → server | `{ conversationId }`                            | Relayed as `typing:start` with `{ conversationId, userId, name }`.         |
| `typing:stop`       | client → server | `{ conversationId }`                            | Same relay shape as above.                                                 |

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

## Calls

1:1 call signaling. The server owns the call lifecycle: it generates call ids,
only relays between participants of an active call, reports busy users, times
out unanswered calls after 30s, and writes a `CallLog` for every finished call.
Media itself never touches the server - it flows peer-to-peer over WebRTC.

| Event                | Direction                | Payload                                           | Notes                                                                |
| -------------------- | ------------------------ | ------------------------------------------------- | -------------------------------------------------------------------- |
| `call:invite`        | client → server          | `{ toUserId, type }` + ack                        | Ack: `{ ok: true, callId }` or `{ ok: false, error }`. Friends only. |
| `call:invite`        | server → client          | `{ callId, from: { id, name, avatarUrl }, type }` | Rings the callee.                                                    |
| `call:ringing`       | client → server → client | `{ callId }`                                      | Callee's device is ringing.                                          |
| `call:accept`        | client → server → client | `{ callId }`                                      | Callee picked up - caller starts the WebRTC offer.                   |
| `call:decline`       | client → server → client | `{ callId }`                                      | Callee refused.                                                      |
| `call:cancel`        | client → server → client | `{ callId }`                                      | Caller hung up before pickup.                                        |
| `call:busy`          | server → client          | `{ toUserId }`                                    | Callee is already in a call.                                         |
| `call:offer`         | client → server → client | `{ callId, sdp }`                                 | WebRTC SDP offer (perfect negotiation).                              |
| `call:answer`        | client → server → client | `{ callId, sdp }`                                 | WebRTC SDP answer.                                                   |
| `call:ice-candidate` | client → server → client | `{ callId, candidate }`                           | Trickled ICE candidate.                                              |
| `call:toggle-media`  | client → server → client | `{ callId, kind, enabled }`                       | Mic/camera state for the "peer muted" hint.                          |
| `call:end`           | client → server → client | `{ callId }` / `{ callId, reason }`               | `reason` is `hangup` or `timeout` (30s ring limit).                  |
| `call:chat`          | client → server → client | `{ callId, text }` → `{ callId, text, from }`     | Ephemeral in-call chat (max 500 chars).                              |
| `call:reaction`      | client → server → client | `{ callId, emoji }` → `{ callId, emoji, from }`   | Floating emoji reactions.                                            |

Call history is available over REST at `GET /api/calls`.

WebRTC details on the client: perfect negotiation (caller impolite, callee polite),
ICE candidates queued until the peer exists, ICE restart on connection failure,
and every track stopped / peer closed when the call ends or the page unloads.

## Mesh rooms (group calls & meeting links)

Rooms hold up to **4 participants**. A room is keyed by:

- `meeting:<roomCode>` - anyone with the meeting link (guests included)
- `conversation:<id>` - members of a group conversation

Each pair of participants gets its own WebRTC connection (mesh); the server only
relays SDP/ICE to a specific member of the same room and always stamps the sender
id itself (`fromUserId`).

| Event                | Direction                | Payload                                                                   | Notes                                                                     |
| -------------------- | ------------------------ | ------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `room:join`          | client → server          | `{ roomKey }` + ack                                                       | Ack: `{ ok, roomKey, members }` or `{ ok: false, error }`. Max 4 members. |
| `room:leave`         | client → server          | `{ roomKey }`                                                             | Also happens automatically on disconnect.                                 |
| `room:members`       | server → client          | `{ roomKey, members: [{ id, name, avatarUrl }] }`                         | Roster broadcast on every join/leave.                                     |
| `room:offer`         | client → server → client | `{ roomKey, toUserId, sdp }` → `{ roomKey, fromUserId, sdp }`             | WebRTC offer between two room members.                                    |
| `room:answer`        | client → server → client | `{ roomKey, toUserId, sdp }` → `{ roomKey, fromUserId, sdp }`             | WebRTC answer.                                                            |
| `room:ice-candidate` | client → server → client | `{ roomKey, toUserId, candidate }` → `{ roomKey, fromUserId, candidate }` | Trickled ICE.                                                             |
| `room:media`         | client → server → client | `{ roomKey, kind, enabled }` → `{ roomKey, fromUserId, kind, enabled }`   | Mic/camera state badges.                                                  |
