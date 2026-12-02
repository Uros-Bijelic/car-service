import { db } from '@/db/db.js';
import { users } from '@/db/schema.js';
import { env } from '@/env.js';
import { assertTestDatabase } from '../test-env.js';

export const resetDatabase = async () => {
    assertTestDatabase(env.DATABASE_URL);
    await db.delete(users);
};

export const closeDatabase = async () => {
    await db.$client.end();
};
