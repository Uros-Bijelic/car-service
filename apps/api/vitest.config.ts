import { defineConfig } from 'vitest/config';

export default defineConfig({
    resolve: {
        tsconfigPaths: true
    },
    test: {
        include: ['tests/**/*.test.ts'],
        fileParallelism: false,
        setupFiles: ['tests/setup.ts']
    }
});
