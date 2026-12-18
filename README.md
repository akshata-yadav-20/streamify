# Streamify

Free video calling and real-time chat in the browser - no installs.

**Stack:** vanilla HTML/CSS/JS frontend · Node.js + Express + Socket.io backend · MongoDB/Mongoose · WebRTC for calls.

## Features

MVP (in progress):

- [ ] Auth (register / login / logout, JWT httpOnly cookie)
- [ ] Onboarding profile
- [ ] Friends, requests, blocking
- [ ] Presence (online / offline / last seen)
- [ ] 1:1 chat with typing indicators, receipts, unread counts, pagination
- [ ] 1:1 video calls with device picker, mute, camera toggle, call history
- [ ] Settings: profile, avatar, theme, password

## Getting started

Requirements: Node.js >= 20, npm, and (for full functionality) a MongoDB instance.

```bash
npm install
cp .env.example .env   # fill in the values
npm run dev
```

Open http://localhost:3000.

Without `MONGODB_URI` the server still boots and serves the frontend; the health route reports the database as disconnected.

## Scripts

| Script | Purpose |
| --- | --- |
| `npm run dev` | Start with auto-restart (`node --watch`) |
| `npm start` | Start the server |
| `npm run lint` | ESLint |
| `npm run format` | Prettier |
| `npm test` | Tests (Node test runner / Jest in later phases) |

## Environment variables

See [`.env.example`](.env.example). Secrets are never committed.

## Architecture

```
Browser ── REST /api/* ──┐
   │                    ├── Express (serves /public too)
   └── Socket.io ───────┤
        (chat, presence,│── MongoDB (Mongoose)
         call signaling)│
                        └── WebRTC media: peer-to-peer (STUN/TURN)
```

- Socket events: [docs/SOCKET_EVENTS.md](docs/SOCKET_EVENTS.md)
- Deployment: docs/DEPLOYMENT.md (added in Phase 7)

## Decisions

Ambiguous requirements are resolved with the simplest sensible option and recorded here.

- **Consistent ESM backend** (`"type": "module"`) as allowed by the spec.
- **No bundler:** multi-page vanilla frontend with ES modules and hash routing inside the app shell.
- **Dev without MongoDB installed:** the server starts even when `MONGODB_URI` is empty, so the frontend can be developed independently; the health endpoint reports DB status.

## License

MIT
