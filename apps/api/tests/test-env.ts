export const testEnv = {
    NODE_ENV: 'test',
    PORT: '0',
    DATABASE_URL:
        'postgresql://postgres:postgres@127.0.0.1:5433/car_service_test',
    JWT_ACCESS_SECRET: 'a8F3kL9pQ2vX7mN4rT6wB1yH5cD8eJ3sG9zP2qR7abc1',
    JWT_REFRESH_SECRET: 'b8F3kL9pQ2vX7mM4rT6wB1yH5cD8eJ3sG9zP2qR1dfg2',
    JWT_ACCESS_EXPIRY: '15m',
    JWT_REFRESH_EXPIRY: '7d',
    SALT_ROUNDS: '10',
    REDIS_URL: 'rediss://127.0.0.1:6380'
};

export const assertTestDatabase = (url: string) => {
    const { hostname, pathname } = new URL(url);

    const dbName = pathname.slice(1);

    if (hostname !== 'localhost' && hostname !== '127.0.0.1') {
        throw new Error(`Refusing to run: "${hostname}" is not a local host`);
    }

    if (!dbName.endsWith('_test')) {
        throw new Error(
            `Refusing to run: database "${dbName}" does not end with "_test"`
        );
    }
};
