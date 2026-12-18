# Socket events

This document is the source of truth for the Socket.io protocol between the Streamify client and server.
It is filled in as the corresponding phases are implemented (presence and chat in Phases 2-3, call signaling in Phase 4).

All events are exchanged on the default namespace over an authenticated connection
(the handshake reuses the httpOnly JWT cookie). Every payload is validated on the server and
user IDs are always taken from the authenticated socket - never from the client payload.

## Conventions

- Client-to-server events are prefixed by domain (`message:`, `typing:`, `call:`).
- Acknowledgements follow `{ ok: true, data }` / `{ ok: false, error }`.
