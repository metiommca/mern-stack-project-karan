import mongoose, { type ClientSession } from 'mongoose';
import { env } from './env';
import { logger } from './logger';

let memoryReplSet: { getUri: () => string; stop: () => Promise<boolean> } | null = null;
let connectPromise: Promise<typeof mongoose> | null = null;

export async function connectDatabase(): Promise<typeof mongoose> {
  if (mongoose.connection.readyState === 1) {
    return mongoose;
  }
  if (connectPromise) {
    return connectPromise;
  }

  connectPromise = (async () => {
    let uri = env.mongoUri;

    if (!uri) {
      if (env.nodeEnv === 'production') {
        throw new Error('MONGODB_URI is required in production.');
      }
      logger.info('MONGODB_URI not set; starting embedded MongoMemoryReplSet for local dev/test');
      const { MongoMemoryReplSet } = await import('mongodb-memory-server');
      const replSet = await MongoMemoryReplSet.create({
        binary: { version: process.env.MONGOMS_VERSION || '5.0.26' },
        replSet: { count: 1, storageEngine: 'wiredTiger' },
      });
      memoryReplSet = replSet;
      uri = replSet.getUri();
    }

    mongoose.set('strictQuery', true);
    await mongoose.connect(uri, {
      maxPoolSize: 20,
      serverSelectionTimeoutMS: 10_000,
    });

    logger.info('MongoDB connected', {
      readyState: mongoose.connection.readyState,
      embedded: Boolean(memoryReplSet),
    });

    return mongoose;
  })();

  try {
    return await connectPromise;
  } catch (err) {
    connectPromise = null;
    throw err;
  }
}

export async function disconnectDatabase(): Promise<void> {
  connectPromise = null;
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
  if (memoryReplSet) {
    await memoryReplSet.stop();
    memoryReplSet = null;
  }
}

export function isDatabaseConnected(): boolean {
  return mongoose.connection.readyState === 1;
}

/**
 * Executes a callback inside a MongoDB replica-set ACID transaction.
 * All writes passed the Mongoose ClientSession commit or abort atomically.
 */
export async function withDbTransaction<T>(fn: (session: ClientSession) => Promise<T>): Promise<T> {
  const session = await mongoose.startSession();
  let result!: T;
  try {
    await session.withTransaction(async () => {
      result = await fn(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}
