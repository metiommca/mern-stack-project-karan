import dotenv from 'dotenv';

dotenv.config();

export interface EnvConfig {
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  logLevel: 'debug' | 'info' | 'warn' | 'error';
  mongoUri: string | undefined;
  sessionSecret: string;
  sessionTtlHours: number;
  corsOrigins: string[];
  seedDemoData: boolean;
}

const rawEnv = process.env.NODE_ENV;
const nodeEnv: EnvConfig['nodeEnv'] =
  rawEnv === 'production' ? 'production' : rawEnv === 'test' ? 'test' : 'development';

if (nodeEnv === 'production' && !process.env.SESSION_SECRET) {
  throw new Error('SESSION_SECRET environment variable is required in production.');
}

if (nodeEnv === 'production' && !process.env.MONGODB_URI) {
  throw new Error('MONGODB_URI environment variable is required in production.');
}

const rawCors = process.env.CORS_ORIGIN || '';
const corsOrigins = rawCors
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

export const env: EnvConfig = {
  nodeEnv,
  port: Number(process.env.PORT || 3000),
  logLevel: (process.env.LOG_LEVEL as EnvConfig['logLevel']) || 'info',
  mongoUri: process.env.MONGODB_URI?.trim() || undefined,
  sessionSecret:
    process.env.SESSION_SECRET?.trim() ||
    'medistock-dev-ephemeral-secret-change-in-production',
  sessionTtlHours: Math.max(1, Number(process.env.SESSION_TTL_HOURS || 12)),
  corsOrigins,
  seedDemoData: process.env.SEED_DEMO_DATA !== 'false',
};
