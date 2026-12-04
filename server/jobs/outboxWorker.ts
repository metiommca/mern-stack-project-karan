import crypto from 'node:crypto';
import { isDatabaseConnected } from '../config/database';
import { logger } from '../config/logger';
import { expireStaleHolds, processPendingOutboxJobs } from '../services/outboxService';

export class OutboxWorker {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private readonly workerId = `worker_${crypto.randomBytes(4).toString('hex')}`;

  start(intervalMs = 30_000): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.tick();
    }, intervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async tick(): Promise<void> {
    if (this.running || !isDatabaseConnected()) return;
    this.running = true;
    try {
      await expireStaleHolds();
      await processPendingOutboxJobs(this.workerId, 10);
    } catch (err) {
      logger.error('Outbox worker tick failed', {
        workerId: this.workerId,
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      this.running = false;
    }
  }
}

export const outboxWorker = new OutboxWorker();
