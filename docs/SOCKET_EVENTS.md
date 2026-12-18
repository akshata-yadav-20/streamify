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

## Planned events

### Chat (Phase 3)

- Client → server: `message:send`, `typing:start`, `typing:stop`
- Server → client: `message:new`, `message:delivered`, `message:read`

### Calls (Phase 4)

- `call:invite`, `call:ringing`, `call:accept`, `call:decline`, `call:cancel`, `call:busy`,
  `call:offer`, `call:answer`, `call:ice-candidate`, `call:end`, `call:toggle-media`

Relaying is only allowed between friends (or conversation participants), enforced server-side.
