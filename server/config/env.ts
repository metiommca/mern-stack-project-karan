import dotenv from 'dotenv';

dotenv.config({ quiet: true });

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

const DEFAULT_PROD_ORIGINS = ['https://mern-stack-project-karan.vercel.app'];

const rawEnv = process.env.NODE_ENV;
const nodeEnv: EnvConfig['nodeEnv'] =
  rawEnv === 'production' ? 'production' : rawEnv === 'test' ? 'test' : 'development';

const sessionSecret =
  process.env.SESSION_SECRET?.trim() ||
  (nodeEnv === 'production' ? '' : 'medistock-dev-ephemeral-secret-change-in-production');

const mongoUri = process.env.MONGODB_URI?.trim() || undefined;

if (nodeEnv === 'production') {
  if (!sessionSecret) {
    throw new Error('SESSION_SECRET environment variable is required in production.');
  }
  if (!mongoUri) {
    throw new Error('MONGODB_URI environment variable is required in production.');
  }
}

const configuredOrigins = (process.env.CORS_ORIGIN || '')
  .split(',')
  .map((o) => o.trim().replace(/\/+$/, ''))
  .filter(Boolean);

const corsOrigins = Array.from(new Set([...DEFAULT_PROD_ORIGINS, ...configuredOrigins]));

export const env: EnvConfig = {
  nodeEnv,
  port: Number(process.env.PORT || 3000),
  logLevel: (process.env.LOG_LEVEL as EnvConfig['logLevel']) || 'info',
  mongoUri,
  sessionSecret,
  sessionTtlHours: Math.max(1, Number(process.env.SESSION_TTL_HOURS || 12)),
  corsOrigins,
  seedDemoData: process.env.SEED_DEMO_DATA !== 'false',
};
