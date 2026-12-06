import { it, describe, beforeEach, expect, afterAll } from 'vitest';
import bcrypt from 'bcrypt';
import request from 'supertest';
import { closeDatabase, resetDatabase } from '../helpers/db.js';
import { buildRegisterPayload, postRegister } from '../helpers/auth.js';
import jwt from 'jsonwebtoken';
import { env } from '@/env.js';
import { UserRepository } from '@/repositories/user-repository.js';
import { app } from '@/app.js';
import { db } from '@/db/db.js';
import { users } from '@/db/schema.js';

const jwtAccessSecret = env.JWT_ACCESS_SECRET;
const jwtRefreshSecret = env.JWT_REFRESH_SECRET;

const uuidRegex =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

describe('POST /api/auth/register', () => {
    beforeEach(resetDatabase);
    afterAll(closeDatabase);

    describe('success (201)', () => {
        it('returns user and accessToken', async () => {
            const payload = buildRegisterPayload();

            const res = await postRegister(payload);

            expect(res.status, JSON.stringify(res.body)).toBe(201);
            expect(res.body.accessToken).toEqual(expect.any(String));
            expect(res.body.user).toMatchObject({
                id: expect.stringMatching(uuidRegex),
                username: payload.username,
                email: payload.email,
                role: 'customer',
                createdAt: expect.any(String),
                updatedAt: expect.any(String),
                firstName: null,
                lastName: null,
                phone: null
            });
        });

        it('does not return the password', async () => {
            const payload = buildRegisterPayload();

            const res = await postRegister(payload);

            expect(res.status, JSON.stringify(res.body)).toBe(201);
            expect(res.body.user).not.toHaveProperty('password');

            const bodyAsString = JSON.stringify(res.body);

            expect(bodyAsString).not.toContain(payload.password);
            expect(bodyAsString).not.toContain('$2b$');
        });

        it('returns an access token that verifies and identifies the new user', async () => {
            const payload = buildRegisterPayload();

            const res = await postRegister(payload);

            expect(res.status, JSON.stringify(res.body)).toBe(201);

            const decodedToken = jwt.verify(
                res.body.accessToken,
                jwtAccessSecret
            );

            expect(decodedToken).toMatchObject({
                id: res.body.user.id,
                username: payload.username,
                email: payload.email
            });
        });

        it('sets a refresh token cookie with the right flags', async () => {
            const payload = buildRegisterPayload();

            const res = await postRegister(payload);

            expect(res.status, JSON.stringify(res.body)).toBe(201);

            const cookies = res.get('Set-Cookie') ?? [];

            expect(res.body).not.toHaveProperty('refreshToken');

            const refreshCookie = cookies.find((cookie) =>
                cookie.startsWith('refreshToken=')
            );

            if (!refreshCookie) {
                throw new Error('Refresh cookie does not exist!');
            }

            expect(refreshCookie).toContain('Max-Age=604800');
            expect(refreshCookie).toContain('HttpOnly');
            expect(refreshCookie).toContain('SameSite=Lax');
            expect(refreshCookie).not.toContain('Secure');

            const refreshToken = refreshCookie.split(';')[0];

            if (!refreshToken) {
                throw new Error('Refresh token does not exist!');
            }

            const refreshTokenValue = refreshToken.split('=')[1];

            if (!refreshTokenValue) {
                throw new Error('Refresh token does not have value');
            }

            const decodedToken = jwt.verify(
                refreshTokenValue,
                jwtRefreshSecret
            );

            expect(decodedToken).toMatchObject({
                id: res.body.user.id,
                email: payload.email,
                username: payload.username
            });
        });

        it('DB stores a bcrypt hash, not the plain password', async () => {
            const payload = buildRegisterPayload();

            const res = await postRegister(payload);

            expect(res.status, JSON.stringify(res.body)).toBe(201);

            const userRepository = new UserRepository(db);

            const user = await userRepository.findByEmailWithPassword(
                payload.email
            );

            if (!user) {
                throw new Error('User not found');
            }

            expect(await bcrypt.compare(payload.password, user.password)).toBe(
                true
            );
            expect(payload.password).not.toEqual(user.password);
        });

        it('ignores a role sent by the client', async () => {
            const payload = buildRegisterPayload();

            const res = await postRegister({ ...payload, role: 'admin' });

            expect(res.status, JSON.stringify(res.body)).toBe(201);
            expect(res.body.user.role).toBe('customer');

            const userRepository = new UserRepository(db);

            const user = await userRepository.findByEmailWithPassword(
                payload.email
            );

            if (!user) {
                throw new Error('User not found');
            }

            expect(user.role).toBe('customer');
        });

        it.each([
            ['a 3-character username', { username: 'abc' }],
            ['a 50-character username', { username: 'a'.repeat(50) }],
            ['a 6-character password', { password: '123456' }]
        ])('accepts %s', async (_name, overrides) => {
            const payload = buildRegisterPayload(overrides);

            const res = await postRegister(payload);

            expect(res.status, JSON.stringify(res.body)).toBe(201);
            expect(res.body.user.username).toBe(payload.username);
        });
    });

    describe('validation (400)', () => {
        it('returns one error per field for an empty body', async () => {
            const res = await postRegister({});

            expect(res.status, JSON.stringify(res.body)).toBe(400);

            expect(res.body.message).toBe('Validation fails!');

            expect(res.body.errorDetails).toHaveLength(3);
            expect(res.body.errorDetails).toContainEqual(
                expect.objectContaining({ field: 'username' })
            );
            expect(res.body.errorDetails).toContainEqual({
                field: 'email',
                message: 'Invalid email!'
            });
            expect(res.body.errorDetails).toContainEqual(
                expect.objectContaining({ field: 'password' })
            );

            const usersCount = await db.$count(users);

            expect(usersCount).toBe(0);
        });

        const { email: _email, ...withoutEmail } = buildRegisterPayload();

        it.each([
            [
                'a 2-character username',
                buildRegisterPayload({ username: 'ab' }),
                {
                    field: 'username',
                    message: 'Username must be at least 3 characters long'
                }
            ],
            [
                'an invalid email',
                buildRegisterPayload({ email: 'abc123.com' }),
                {
                    field: 'email',
                    message: 'Invalid email!'
                }
            ],
            [
                'a 5-character password',
                buildRegisterPayload({ password: '12345' }),
                {
                    field: 'password',
                    message: 'Password must be at least 6 characters long!'
                }
            ],
            [
                'a numeric username',
                { ...buildRegisterPayload(), username: 12345 },
                {
                    field: 'username'
                }
            ],
            [
                'a missing email',
                withoutEmail,
                {
                    field: 'email'
                }
            ]
        ])('rejects %s', async (_label, body, expected) => {
            const res = await postRegister(body);

            expect(res.status, JSON.stringify(res.body)).toBe(400);

            expect(res.body.errorDetails).toContainEqual(
                expect.objectContaining(expected)
            );
        });

        it('returns 400 for a non-JSON body', async () => {
            const res = await request(app)
                .post('/api/auth/register')
                .set('Content-Type', 'text/plain')
                .send('non-json');

            expect(res.status).toBe(400);
            expect(res.body.message).toBe('Validation fails!');

            const usersCount = await db.$count(users);
            expect(usersCount).toBe(0);
        });
    });

    describe('conflicts (409)', () => {
        it('returns 409 when the email is already taken', async () => {
            const payload = buildRegisterPayload();

            const res = await postRegister(payload);

            expect(res.status, JSON.stringify(res.body)).toBe(201);

            const conflictPayload = buildRegisterPayload({
                username: 'other-username'
            });

            const conflictRes = await postRegister(conflictPayload);

            expect(conflictRes.status, JSON.stringify(conflictRes.body)).toBe(
                409
            );
            expect(conflictRes.body.message).toBe('Account already exists');
            expect(await db.$count(users)).toBe(1);
        });

        it('returns 409 when the username is already taken', async () => {
            const payload = buildRegisterPayload();

            const res = await postRegister(payload);

            expect(res.status, JSON.stringify(res.body)).toBe(201);

            const conflictPayload = buildRegisterPayload({
                email: 'test@test.com'
            });

            const conflictRes = await postRegister(conflictPayload);

            expect(conflictRes.status, JSON.stringify(conflictRes.body)).toBe(
                409
            );
            expect(conflictRes.body.message).toBe('Account already exists');
            expect(await db.$count(users)).toBe(1);
        });

        it('creates one account when two identical requests arrive at once', async () => {
            const payload = buildRegisterPayload();

            const responses = await Promise.all([
                postRegister(payload),
                postRegister(payload)
            ]);

            const statuses = responses.map((r) => r.status).sort();

            expect(
                statuses,
                JSON.stringify(responses.map((r) => r.body))
            ).toEqual([201, 409]);
            expect(await db.$count(users)).toBe(1);
        });
    });
});
// Validation, 400 { message: 'Validation fails!', errorDetails } (step 8)

// V1 An empty body {} gives one errorDetails entry each for username, email and password.
// V2 (it.each) A 2-character username, an invalid email and a 5-character password give the exact messages from registerSchema. A numeric username and a missing email give the right field.
// V3 A non-JSON body (Content-Type: text/plain) gives 400.
// V4 A rejected request writes nothing: users stays empty (await db.$count(users) is 0).
// Conflicts, 409 { message: 'Account already exists' } (step 9)

// C1 Same email, different username gives 409, and there's still 1 user.
// C2 Same username, different email gives 409 with the same message, so the response doesn't reveal which field is taken. Still 1 user.
// C3 Two identical requests sent at the same time give one 201 and one 409, with 1 user. Use Promise.all and compare the sorted status codes.
// Known gaps, it.todo (step 10)

// G1 Malformed JSON should give 400 and a body over 100 kB should give 413. Today both return 500.
// G2 A username over 50 characters or an email over 255 should give 400 from validation. Today Postgres rejects it with 422.
// G3 Emails should be case-insensitive. Today Ana@example.com and ana@example.com become two accounts.
// G4 A whitespace-only username should be rejected. Today ' ' returns 201.
// Stretch (step 11)

// RL1 The 11th register request from one IP within 15 minutes gives 429 { error: 'Too many login attempts. Please wait 15 minutes.' }.
