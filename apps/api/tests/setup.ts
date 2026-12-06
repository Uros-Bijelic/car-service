import { vi } from 'vitest';
import { testEnv } from './test-env.js';
import type { NextFunction, Request, Response } from 'express';

Object.assign(process.env, testEnv);

vi.mock('@/lib/redis.js', () => ({
    redis: {
        get: vi.fn().mockResolvedValue(null),
        set: vi.fn().mockResolvedValue('OK')
    }
}));

vi.mock('@/middleware/rate-limiter.js', () => {
    const passThrough = (_req: Request, _res: Response, next: NextFunction) => {
        next();
    };

    return { authLimiter: passThrough, generalLimiter: passThrough };
});
