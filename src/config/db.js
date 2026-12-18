import mongoose from 'mongoose';
import { mkdir } from 'node:fs/promises';
import { env, isProduction, isTest } from './env.js';

let memoryServer = null;

/**
 * Connect to MongoDB.
 *
 * - Uses MONGODB_URI when provided (Atlas / local install / tests).
 * - Otherwise, outside production, falls back to an embedded MongoDB
 *   (mongodb-memory-server) so the app runs with zero setup. In development
 *   the data is persisted under .data/db so accounts survive restarts.
 */
export async function connectDB() {
  let uri = env.mongoUri;

  if (!uri) {
    if (isProduction) {
      console.warn('[db] MONGODB_URI is not set - starting without a database connection');
      return null;
    }

    const { MongoMemoryServer } = await import('mongodb-memory-server');
    const instance = isTest ? {} : { dbPath: '.data/db', storageEngine: 'wiredTiger' };
    if (instance.dbPath) await mkdir(instance.dbPath, { recursive: true });
    memoryServer = await MongoMemoryServer.create({ instance });
    uri = memoryServer.getUri();
    console.log('[db] Using embedded MongoDB for local development (data in .data/db)');
  }

  mongoose.set('strictQuery', true);
  await mongoose.connect(uri);
  console.log('[db] MongoDB connected');
  return mongoose.connection;
}

export async function disconnectDB() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
    console.log('[db] MongoDB disconnected');
  }
  if (memoryServer) {
    await memoryServer.stop();
    memoryServer = null;
  }
}

/** Human-readable connection state for the health route. */
export function dbStatus() {
  const states = ['disconnected', 'connected', 'connecting', 'disconnecting'];
  return states[mongoose.connection.readyState] ?? 'unknown';
}
