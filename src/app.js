import express from 'express';
import helmet from 'helmet';
import compression from 'compression';
import morgan from 'morgan';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import { rateLimit } from 'express-rate-limit';
import { env, isProduction, isTest } from './config/env.js';
import { dbStatus } from './config/db.js';
import { publicDir } from './config/paths.js';
import { apiRoutes } from './routes/index.js';
import { mongoSanitizeMiddleware } from './utils/sanitize.js';
import { notFound, errorHandler } from './middleware/errorHandler.js';

export function createApp() {
  const app = express();

  app.disable('x-powered-by');
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          ...helmet.contentSecurityPolicy.getDefaultDirectives(),
          // Socket.io upgrades to a WebSocket on the same origin.
          'connect-src': ["'self'", 'ws:', 'wss:'],
        },
      },
    })
  );
  app.use(compression());
  app.use(morgan(isProduction ? 'combined' : 'dev', { skip: () => isTest }));

  // Uploads may carry up to 10 MB files (base64) - everything else stays small.
  const jsonSmall = express.json({ limit: '1mb' });
  const jsonLarge = express.json({ limit: '14mb' });
  app.use((req, res, next) =>
    (req.path === '/api/uploads' ? jsonLarge : jsonSmall)(req, res, next)
  );
  app.use(express.urlencoded({ extended: false }));
  app.use(cookieParser());
  app.use(mongoSanitizeMiddleware);

  // Same origin in production - CORS is only needed during local development
  // when a separate dev origin is used.
  if (!isProduction) {
    app.use(cors({ origin: env.clientOrigin, credentials: true }));
  }

  app.use(
    rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: isProduction ? 300 : 10_000,
      standardHeaders: 'draft-7',
      legacyHeaders: false,
      message: { success: false, message: 'Too many requests, please try again later' },
    })
  );

  app.get('/api/health', (_req, res) => {
    res.json({
      success: true,
      status: 'ok',
      uptime: Math.round(process.uptime()),
      db: dbStatus(),
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api', apiRoutes);

  // Static frontend - one origin serves API, sockets and the app.
  app.use(express.static(publicDir, { index: 'index.html' }));

  app.use(notFound);
  app.use(errorHandler);

  return app;
}
