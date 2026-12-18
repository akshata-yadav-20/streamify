import http from 'node:http';
import { Server } from 'socket.io';
import { createApp } from './app.js';
import { env, assertEnv } from './config/env.js';
import { connectDB, disconnectDB } from './config/db.js';
import { initSockets } from './sockets/index.js';

async function main() {
  assertEnv();
  await connectDB();

  const app = createApp();
  const server = http.createServer(app);
  const io = new Server(server, {
    // Socket.io will only accept same-origin connections in production.
    cors:
      env.nodeEnv === 'production' ? undefined : { origin: env.clientOrigin, credentials: true },
  });

  initSockets(io);

  server.listen(env.port, () => {
    console.log(`[server] Streamify running at http://localhost:${env.port} (${env.nodeEnv})`);
  });

  /** Graceful shutdown: stop accepting connections, close sockets and Mongo. */
  const shutdown = async (signal) => {
    console.log(`[server] ${signal} received - shutting down gracefully`);
    io.close();
    server.close(async () => {
      await disconnectDB();
      process.exit(0);
    });
    // Do not hang forever if a connection refuses to close.
    setTimeout(() => process.exit(1), 10_000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  console.error('[server] Fatal startup error:', err);
  process.exit(1);
});
