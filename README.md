# Streamify

Free video calling and real-time chat in the browser - no installs.

**Stack:** vanilla HTML/CSS/JS frontend · Node.js + Express + Socket.io backend · MongoDB/Mongoose · WebRTC for calls.

## Features

MVP (in progress):

- [x] Auth (register / login / logout, JWT httpOnly cookie)
- [x] Onboarding profile
- [x] Friends, requests, blocking
- [x] Presence (online / offline / last seen)
- [x] 1:1 chat with typing indicators, receipts, unread counts, pagination
- [x] 1:1 video calls with device picker, mute, camera toggle, call history
- [x] Settings: profile, theme, password change (avatar upload when Cloudinary is configured)

## Getting started

Requirements: Node.js >= 20 and npm. MongoDB is optional for local development.

```bash
npm install
cp .env.example .env   # fill in the values
npm run dev
```

Open http://localhost:3000.

If `MONGODB_URI` is empty, the server runs an embedded MongoDB for local development
(via `mongodb-memory-server`, data persisted in `.data/db`) - zero setup, no credentials.
Set `MONGODB_URI` to use MongoDB Atlas or a local MongoDB server instead.

## API

All responses use the envelope `{ success: true, data }` or `{ success: false, message }`.
Authentication is a JWT in an httpOnly `streamify_token` cookie.

| Method | Route                               | Description                                                   |
| ------ | ----------------------------------- | ------------------------------------------------------------- |
| GET    | `/api/health`                       | Health check (uptime, DB status)                              |
| POST   | `/api/auth/register`                | Create account (email, password) and log in                   |
| POST   | `/api/auth/login`                   | Log in (email, password)                                      |
| POST   | `/api/auth/logout`                  | Clear the session cookie                                      |
| GET    | `/api/auth/me`                      | Current user (requires auth)                                  |
| PATCH  | `/api/users/me`                     | Update own profile / finish onboarding                        |
| GET    | `/api/users/search?q=`              | Search people by display name                                 |
| POST   | `/api/users/me/avatar`              | Upload avatar `{ dataUrl }` (PNG/JPEG/WebP, ≤ ~500 KB)        |
| PUT    | `/api/users/me/password`            | Change password `{ currentPassword, newPassword }`            |
| POST   | `/api/users/:userId/block`          | Block a user (removes friendship)                             |
| DELETE | `/api/users/:userId/block`          | Unblock a user                                                |
| GET    | `/api/friends`                      | Friends list with live presence                               |
| GET    | `/api/friends/requests`             | Pending incoming + outgoing requests                          |
| POST   | `/api/friends/requests`             | Send request `{ userId }` (accepts if they already asked you) |
| POST   | `/api/friends/requests/:id/accept`  | Accept a request                                              |
| POST   | `/api/friends/requests/:id/decline` | Decline a request                                             |
| DELETE | `/api/friends/requests/:id`         | Cancel your outgoing request                                  |
| DELETE | `/api/friends/:userId`              | Unfriend                                                      |
| GET    | `/api/conversations`                | My conversations with unread counts                           |
| POST   | `/api/conversations`                | Open/create a direct chat `{ userId }` (friends only)         |
| GET    | `/api/conversations/:id/messages`   | History, cursor-paginated (`before`, `limit`)                 |
| GET    | `/api/webrtc/ice-servers`           | STUN/TURN config for WebRTC (auth required)                   |
| GET    | `/api/calls`                        | Call history                                                  |

## Scripts

| Script           | Purpose                                         |
| ---------------- | ----------------------------------------------- |
| `npm run dev`    | Start with auto-restart (`node --watch`)        |
| `npm start`      | Start the server                                |
| `npm run lint`   | ESLint                                          |
| `npm run format` | Prettier                                        |
| `npm test`       | Tests (Node test runner / Jest in later phases) |

## Environment variables

See [`.env.example`](.env.example). Secrets are never committed.

## Security

- JWT in an httpOnly, SameSite=Lax cookie (Secure in production); bcrypt (cost 12) password hashing.
- Every REST route and socket event enforces authorization server-side; user ids always come from the session, never from client payloads.
- Input validation middleware on all request bodies; NoSQL operator-injection keys stripped from body, params and query.
- Helmet (CSP, etc.), rate limiting (global + stricter on auth and uploads), 1 MB JSON body cap.
- Message length caps, MIME whitelist + size cap for avatars, and no secrets in frontend code (TURN credentials are handed out through an authenticated endpoint).
- User content is never rendered with `innerHTML` - text nodes and safe linkification only.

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
- **Embedded MongoDB for local dev:** when `MONGODB_URI` is empty, `mongodb-memory-server` runs a real MongoDB with data persisted in `.data/db` - the app works with zero setup while production uses Atlas.
- **Generated avatar by default:** the avatar is rendered from the user's initials; photo upload (Cloudinary) arrives in Phase 5.
- **Registration asks only for email + password;** display name, bio and languages are collected on the onboarding page.

## License

MIT
