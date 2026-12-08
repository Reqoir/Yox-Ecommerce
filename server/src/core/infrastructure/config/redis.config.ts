/**
 * @file redis.config.ts
 * @layer Infrastructure › Config
 *
 * Redis connection configuration for ioredis.
 */

import type { RedisOptions } from 'ioredis';

import { env } from './env';

export interface RedisConfig {
  options: RedisOptions;
}

export const redisConfig: RedisConfig = {
  options: {
    host: env.REDIS_HOST,
    port: env.REDIS_PORT,
    password: env.REDIS_PASSWORD ?? undefined,
    db: env.REDIS_DB,
    lazyConnect: true,         // Connect explicitly, not on instantiation
    commandTimeout: 5000,
    retryStrategy(times: number): number {
      // Bounded exponential backoff (never permanently give up so Redis restarts self-heal)
      return Math.min(times * 500, 15_000);
    },
    reconnectOnError(err: Error): boolean {
      const targetError = 'READONLY';
      return err.message.includes(targetError);
    },
    maxRetriesPerRequest: 3,
    enableReadyCheck: true,
    keepAlive: 10_000,
  },
};
