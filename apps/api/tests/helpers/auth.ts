import request from 'supertest';
import type { RegisterSchema } from '@packages/types/auth';
import { app } from '@/app.js';

export const buildRegisterPayload = (
    overrides: Partial<RegisterSchema> = {}
): RegisterSchema => {
    const defaultCredentials = {
        username: 'fake-username',
        email: 'test@example.com',
        password: 'password123'
    };

    return { ...defaultCredentials, ...overrides };
};

export const postRegister = (body: object) => {
    return request(app).post('/api/auth/register').send(body);
};
