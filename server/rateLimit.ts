import type { NextFunction, Request, Response } from 'express';

interface BucketEntry {
  timestamps: number[];
}

export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  name: string;
}) {
  const buckets = new Map<string, BucketEntry>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const clientIp = req.ip || req.socket.remoteAddress || 'local';
    const key = `${options.name}:${clientIp}`;
    const now = Date.now();
    const windowStart = now - options.windowMs;

    const entry = buckets.get(key) ?? { timestamps: [] };
    entry.timestamps = entry.timestamps.filter((ts) => ts > windowStart);

    const remaining = Math.max(0, options.maxRequests - entry.timestamps.length - 1);
    const resetSec = Math.ceil(options.windowMs / 1000);

    res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    res.setHeader('X-RateLimit-Reset', String(resetSec));

    if (entry.timestamps.length >= options.maxRequests) {
      res.setHeader('Retry-After', String(resetSec));
      res.status(429).json({
        error: `Превышен лимит запросов (${options.maxRequests} за ${resetSec}с). Повторите позже.`,
      });
      return;
    }

    entry.timestamps.push(now);
    buckets.set(key, entry);
    next();
  };
}
