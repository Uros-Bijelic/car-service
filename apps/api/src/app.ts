import express, { type Express } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { authRoutes } from '@/routes/auth-routes.js';
import { authenticateToken } from '@/middleware/auth.js';
import { errorHandler } from './errors/error-handler.js';
import { authLimiter, generalLimiter } from './middleware/rate-limiter.js';
import type { Request, Response } from 'express';

const app: Express = express();

app.use(
    cors({
        origin: ['http://localhost:5173'],
        credentials: true
    })
);
app.use(express.json());
app.use(helmet());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

app.use('/api', generalLimiter);
app.use('/api/auth/login', authLimiter);
app.use('/api/auth/register', authLimiter);

app.get('/health', (_, res) => {
    res.json({
        message: 'API works'
    });
});

app.use('/api/auth', authRoutes);
app.use(authenticateToken);

app.use((_req: Request, res: Response) => {
    res.status(404).json({ message: 'Route not found' });
});

app.use(errorHandler);

export { app };
