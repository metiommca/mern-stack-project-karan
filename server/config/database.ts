import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import mongoose, { type ClientSession } from 'mongoose';
import { env } from './env';
import { logger } from './logger';

let memoryReplSet: { getUri: () => string; stop: () => Promise<boolean> } | null = null;
let connectPromise: Promise<typeof mongoose> | null = null;

function findCachedMongodBinary(): string | undefined {
  const candidates = [
    process.env.MONGOMS_SYSTEM_BINARY,
    path.join(os.homedir(), '.cache', 'mongodb-binaries', 'mongod-win32-x64-5.0.26.exe'),
  ].filter((p): p is string => Boolean(p));

  return candidates.find((p) => fs.existsSync(p));
}

function redactMongoError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.replace(/(mongodb(?:\+srv)?:\/\/)([^@/]+)@/gi, '$1***:***@');
}

export async function connectDatabase(): Promise<typeof mongoose> {
  if (mongoose.connection.readyState === 1) {
    return mongoose;
  }
  if (connectPromise) {
    return connectPromise;
  }

  connectPromise = (async () => {
    // Test mode isolates onto an ephemeral replica set unless TEST_MONGODB_URI is explicitly provided
    let uri =
      env.nodeEnv === 'test'
        ? process.env.TEST_MONGODB_URI?.trim() || undefined
        : env.mongoUri;

    if (!uri) {
      if (env.nodeEnv === 'production') {
        throw new Error(
          'MONGODB_URI environment variable is required in production. Embedded MongoDB fallback is disabled in production.'
        );
      }

      logger.info('Starting embedded MongoMemoryReplSet for local dev/test', {
        nodeEnv: env.nodeEnv,
      });

      const { MongoMemoryReplSet } = await import('mongodb-memory-server');
      const systemBinary = findCachedMongodBinary();
      const binaryOpts = systemBinary
        ? { systemBinary }
        : process.env.MONGOMS_VERSION
        ? { version: process.env.MONGOMS_VERSION }
        : {};

      const replSet = await MongoMemoryReplSet.create({
        binary: binaryOpts,
        replSet: {
          count: 1,
          storageEngine: 'wiredTiger',
          args: ['--wiredTigerCacheSizeGB', '0.25'],
        },
      });
      memoryReplSet = replSet;
      uri = replSet.getUri();
    }

    mongoose.set('strictQuery', true);
    try {
      await mongoose.connect(uri, {
        maxPoolSize: 20,
        serverSelectionTimeoutMS: 10_000,
      });
    } catch (err) {
      const safeError = redactMongoError(err);
      logger.error('MongoDB connection failed', { error: safeError });
      throw new Error(`MongoDB connection failed: ${safeError}`);
    }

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
