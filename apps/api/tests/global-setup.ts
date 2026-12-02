import { assertTestDatabase, testEnv } from './test-env.js';
import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';

const initGlobalSetup = async () => {
    assertTestDatabase(testEnv.DATABASE_URL);

    const pool = new Pool({
        connectionString: testEnv.DATABASE_URL
    });

    const db = drizzle({ client: pool });

    try {
        await migrate(db, { migrationsFolder: './drizzle' });
    } finally {
        await pool.end();
    }
};

export default initGlobalSetup;
