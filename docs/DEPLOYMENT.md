# Deployment

Streamify deploys as a **single service** on free tiers - Express serves the API, Socket.io and the static frontend from one origin.

## Free-tier stack

| Piece    | Service                                                                                | Free tier     |
| -------- | -------------------------------------------------------------------------------------- | ------------- |
| App      | [Render](https://render.com) web service (or Railway)                                  | Free instance |
| Database | [MongoDB Atlas](https://www.mongodb.com/atlas) M0                                      | 512 MB shared |
| Media    | [Cloudinary](https://cloudinary.com)                                                   | Free plan     |
| STUN     | `stun:stun.l.google.com:19302`                                                         | Free public   |
| TURN     | [Metered/Turn Servers](https://www.metered.ca/stun-turn) free plan, or any coturn host | Free quota    |

## 1. MongoDB Atlas (M0)

1. Create an account at https://www.mongodb.com/atlas and a free **M0** cluster.
2. Database Access → add a database user (username + password).
3. Network Access → allow `0.0.0.0/0` (Render's IPs are dynamic) or your host's IPs.
4. Connect → Drivers → copy the URI, e.g.
   `mongodb+srv://user:pass@cluster0.abcde.mongodb.net/streamify?retryWrites=true&w=majority`

## 2. Cloudinary (uploads)

1. Create a free account at https://cloudinary.com.
2. Dashboard → copy **Cloud name**, **API Key**, **API Secret**.
3. They go into `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`.

Without them the app still runs; avatar/file uploads return a friendly "not configured" error.

## 3. TURN (calls behind strict NATs)

1. Get free TURN credentials (e.g. https://www.metered.ca/stun-turn).
2. Set `TURN_URL`, `TURN_USERNAME`, `TURN_CREDENTIAL` server-side only.
3. `GET /api/webrtc/ice-servers` hands them to authenticated clients - they never appear in frontend code.

## 4. Deploy the app (Render)

1. Push this repository to GitHub.
2. Render → New → Web Service → connect the repo.
3. Settings:
   - Runtime: **Node**
   - Build command: `npm install`
   - Start command: `npm start`
   - Instance type: Free
4. Environment → add:
   ```
   NODE_ENV=production
   MONGODB_URI=<Atlas URI>
   JWT_SECRET=<long random string>
   CLIENT_ORIGIN=https://<your-app>.onrender.com
   CLOUDINARY_CLOUD_NAME=…
   CLOUDINARY_API_KEY=…
   CLOUDINARY_API_SECRET=…
   STUN_URLS=stun:stun.l.google.com:19302
   TURN_URL=…
   TURN_USERNAME=…
   TURN_CREDENTIAL=…
   ```
5. Deploy. Render sets `PORT` automatically - the app reads it from the environment.

Railway is equivalent: `npm start`, same env vars, one service.

## 5. Post-deploy checklist

- `GET /api/health` returns `{ success: true, db: "connected" }`.
- Register + onboard an account, add a second account as a friend, exchange a message.
- Start a video call between two browsers (TURN only matters on restrictive networks).
- The session cookie is `Secure` in production - HTTPS is required (Render provides it).

## Notes

- One instance only: presence and active calls live in memory. Horizontal scaling would need a Socket.io adapter (e.g. Redis) - out of scope for the free tier.
- The service worker caches static assets only; API data is always fresh.
- Never commit `.env` - `JWT_SECRET` and service credentials belong in the hosting dashboard.
