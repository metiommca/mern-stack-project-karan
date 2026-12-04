import crypto from 'node:crypto';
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

const rawEnv = process.env.NODE_ENV;
const nodeEnv: EnvConfig['nodeEnv'] =
  rawEnv === 'production' ? 'production' : rawEnv === 'test' ? 'test' : 'development';

let sessionSecret = process.env.SESSION_SECRET?.trim();
if (!sessionSecret) {
  if (nodeEnv === 'production') {
    console.warn(
      '[MediStock] WARNING: SESSION_SECRET is not set in production. Generating an ephemeral secret for this process; active sessions will reset on restart. Set SESSION_SECRET in your environment variables for persistent multi-instance sessions.'
    );
    sessionSecret = crypto.randomBytes(32).toString('hex');
  } else {
    sessionSecret = 'medistock-dev-ephemeral-secret-change-in-production';
  }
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
  sessionSecret,
  sessionTtlHours: Math.max(1, Number(process.env.SESSION_TTL_HOURS || 12)),
  corsOrigins,
  seedDemoData: process.env.SEED_DEMO_DATA !== 'false',
};
