import mongoose from 'mongoose';
import { env } from './env.js';

/**
 * Connect to MongoDB.
 * Dev-friendly: when MONGODB_URI is empty the server still boots,
 * the health route simply reports the database as disconnected.
 */
export async function connectDB() {
  if (!env.mongoUri) {
    console.warn('[db] MONGODB_URI is not set - starting without a database connection');
    return null;
  }

  mongoose.set('strictQuery', true);
  await mongoose.connect(env.mongoUri);
  console.log('[db] MongoDB connected');
  return mongoose.connection;
}

export async function disconnectDB() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
    console.log('[db] MongoDB disconnected');
  }
}

/** Human-readable connection state for the health route. */
export function dbStatus() {
  const states = ['disconnected', 'connected', 'connecting', 'disconnecting'];
  return states[mongoose.connection.readyState] ?? 'unknown';
}
