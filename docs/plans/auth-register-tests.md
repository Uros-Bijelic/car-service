# Register endpoint tests (Vitest + supertest)

## Goal

`POST /api/auth/register` has no automated tests, and the API has none at all (`apps/api/CLAUDE.md`: "No test suite"). This branch adds the API's first test suite. Its integration tests send real HTTP requests to the Express app with supertest. They run on Vitest against a throwaway Postgres in Docker.

- You learn to write tests on a real endpoint. The suite locks in what register does today: the 201 response shape, the refresh cookie, password hashing, validation, and duplicate email/username.
- Known gaps are recorded as `it.todo`; this branch doesn't fix them.
- The setup (test DB, mocks, helpers) can be reused later for login, refresh and logout tests.

How we work (learning mode): for each step Claude gives a hint first and waits. You write the code. Claude runs the step's check and reviews the code, then the box is ticked. General tips and a troubleshooting table are at the end.

## Current flow

### Request path

1. `apps/api/src/app.ts:26-28`: `generalLimiter` on `/api`, `authLimiter` (10 requests per 15 min per IP) on `/api/auth/register`. Both store their counts in Redis.
2. `src/routes/auth-routes.ts:10-14` → `validateBody(registerSchema)` (`src/middleware/validation.ts:11-26`). On failure: 400 `{ message: 'Validation fails!', errorDetails: [{ field, message }] }`. On success: `req.body` is replaced by the parsed data, so keys outside the schema (`role`, `firstName`, …) are dropped.
3. `packages/types/auth.ts:3-7`: `username` min 3, `email` (`z.email`), `password` min 6. No max lengths, no trimming or lowercasing.
4. `src/services/auth-service.ts:19-59`: if the email is taken → 409 `ConflictError('Account already exists')`. If the username is taken → the same 409 and message. Then: bcrypt hash with `SALT_ROUNDS`, insert, and access and refresh JWTs signed with `{ id, email, username }` (`src/utils/jwt.ts:36-54`).
5. `src/repositories/user-repository.ts:11-46`: insert … `returning` every column except `password`.
6. `src/controllers/auth-controller.ts:12-23`: sets the `refreshToken` cookie and returns 201 `{ user, accessToken }`. Cookie options (`src/utils/cookie.ts:6-11`): httpOnly, 7 days, `SameSite=lax`. Only in production: `secure` and `SameSite=none`.
7. `src/errors/error-handler.ts:91-116`: maps Postgres error codes from `DrizzleQueryError` (`23505` → 409 'Resource already exists', `22001` → 422 'Value exceeds maximum length'). Every other error that isn't an `AppError` becomes a 500. That includes body-parser's 400 (malformed JSON) and 413 (body over 100 kB).
8. `src/db/schema.ts:27-38`: `username` varchar(50) unique, `email` varchar(255) unique, `role` enum with default `customer`.

### What blocks testing today

- `src/app.ts:45-47` calls `app.listen()` as soon as the file is imported. supertest needs the app without a running server.
- On import, `src/lib/redis.ts:11` connects to Redis (top-level `await`), and `src/middleware/rate-limiter.ts:5-13` builds its Redis stores. Register itself never uses Redis.
- `env.ts:28-41` validates `process.env` on import and calls `process.exit(1)` on any problem. JWT secrets must be at least 44 chars, and `REDIS_URL` must start with `rediss://`.
- `src/db/db.ts` connects to `env.DATABASE_URL`, so the test env decides which database gets wiped. It also imports `dotenv/config`, which loads `.env` but never overrides values that are already set.
- `drizzle/meta/_journal.json:19-25` lists `0002_purple_famine`, but its `.sql` file and `meta/0002_snapshot.json` were never committed. That migration adds the `user_roles` enum and `users.role` (both missing from `0001_snapshot.json`). On an empty DB, drizzle's `migrate()` throws `No file … found`.

### Callers and tests

- `apps/web/src/features/auth/hooks/use-register-user.ts:14-25` posts `{ username, email, password }` and uses `accessToken` and `user` from the 201 body. `apps/web/src/lib/apiFetch.ts:35-36` shows the `message` (or `error`) field of error bodies.
- The repo has no tests yet.

### Review scope

Branch `feature/be/auth-register-tests`, base `main`.

- Production code: only the `app.ts` → `server.ts` split.
- Also changed: `apps/api/package.json` (scripts, dev dependencies), `apps/api/tsconfig.json` (`include`) and `apps/api/CLAUDE.md`.
- Restored: `drizzle/0002_purple_famine.sql` and `drizzle/meta/0002_snapshot.json`.
- New: `apps/api/tests/`, `apps/api/vitest.config.ts` and `apps/api/docker-compose.test.yml`.

## Acceptance criteria

### Expected behavior

With the test DB running (`pnpm --filter backend test:db:up`), `pnpm --filter backend test` passes. Every test starts with an empty `users` table. The dev DB and real Redis are never contacted. The cases below have IDs so the review can refer to them.

- **H1** `GET /health` → 200 `{ message: 'API works' }`. A smoke test that proves the setup works.
- **Success (201)**
  - S1 The body is `{ user, accessToken }`. `user` has `id` (a UUID), `username`, `email`, `role: 'customer'`, `createdAt` and `updatedAt`; `firstName`, `lastName` and `phone` are `null`.
  - S2 No password leak: `user` has no `password` key. Neither the plain password nor a bcrypt hash (`$2b$`) appears anywhere in the body.
  - S3 `accessToken` verifies with `JWT_ACCESS_SECRET`. Its payload holds the new user's `id`, `email` and `username`.
  - S4 A `refreshToken` cookie is set with `HttpOnly`, `SameSite=Lax`, `Path=/`, `Max-Age=604800` and no `Secure` (tests don't run as production). Its value verifies with `JWT_REFRESH_SECRET`. The body has no `refreshToken`.
  - S5 The DB stores a bcrypt hash, not the plain password: `bcrypt.compare` returns `true`.
  - S6 Sending `role: 'admin'` still creates a `customer`, in both the response and the DB. Users can't choose their own role.
  - S7 Boundary values are accepted: 3- and 50-character usernames, a 6-character password.
- **Validation (400 `{ message: 'Validation fails!', errorDetails }`)**
  - V1 An empty body `{}` → one `errorDetails` entry each for `username`, `email` and `password`.
  - V2 (`it.each`) A 2-char username, an invalid email and a 5-char password → the exact messages from `registerSchema`. A numeric username and a missing email → the right `field`.
  - V3 A non-JSON body (`Content-Type: text/plain`) → 400.
  - V4 A rejected request writes nothing: `users` stays empty.
- **Conflicts (409 `{ message: 'Account already exists' }`)**
  - C1 Same email, different username → 409; there is still 1 user.
  - C2 Same username, different email → 409 with the same message, so the response doesn't reveal which field is taken; still 1 user.
  - C3 Two identical requests sent at the same time → one 201 and one 409; 1 user. This usually goes through the DB unique constraint (`23505` → 409 in `error-handler.ts`).
- **Known gaps (`it.todo`; fix in a follow-up branch)**
  - G1 Malformed JSON → 400, and a body over 100 kB → 413. Today both return 500.
  - G2 A username over 50 chars or an email over 255 chars → 400 from validation. Today validation passes and Postgres rejects it with 422.
  - G3 Emails are case-insensitive. Today `Ana@example.com` and `ana@example.com` become two accounts.
  - G4 A whitespace-only username is rejected. Today `'   '` returns 201.
- **Stretch:** RL1 The 11th register request from one IP within 15 minutes → 429 `{ error: 'Too many login attempts. Please wait 15 minutes.' }`.

### Failure or edge case

- If the test DB URL isn't a local database whose name ends in `_test`, the run stops before it touches any data. A guard checks this in global setup and before every cleanup.
- If the test DB isn't running, the run fails fast with `ECONNREFUSED 127.0.0.1:5433`.

### Existing behavior to verify

- `pnpm --filter backend dev` still starts the API, and `GET /health` answers (you run it).
- `pnpm --filter backend typecheck` and `lint` pass, now also covering `tests/` and `vitest.config.ts`.
- Register responses are unchanged.
- After step 5, `git diff apps/api/drizzle/meta/_journal.json` is empty and `db:generate` reports no schema changes.

## Implementation steps

Run commands from the repo root. "(you)" marks checks only you can run.

### 1. Make the app importable

- [x] Move `PORT` and `app.listen(...)` from `src/app.ts` into a new `src/server.ts`. `app.ts` exports `app` and drops its `env` import, which is no longer used. Point the `dev` script at `src/server.ts`. Check: `typecheck` and `lint` pass; (you) run `pnpm --filter backend dev`, then `GET /health` returns `{"message":"API works"}`.

### 2. Install and configure Vitest

- [x] `pnpm --filter backend add -D vitest vite supertest @types/supertest`. Vitest 5 lists `vite` as a peer dependency, so it has to be installed too. Add the scripts `"test": "vitest run"` and `"test:watch": "vitest"`. Check: `pnpm --filter backend exec vitest --version` prints 5.x.
- [x] Add `apps/api/vitest.config.ts` with:
  - `resolve: { tsconfigPaths: true }`, as in `apps/web/vite.config.ts`;
  - `test.include: ['tests/**/*.test.ts']`;
  - `test.fileParallelism: false`, because all test files share one DB.

  Add `"vitest.config.ts"` and `"tests/**/*"` to `include` in `apps/api/tsconfig.json`. ESLint's typed linting rejects files that aren't in it, which is why `drizzle.config.ts` is listed there. Check: `typecheck` and `lint` pass.

### 3. Test env, mocks and a smoke test (no DB yet)

- [x] `tests/test-env.ts` exports `testEnv`, with fake, test-only values for every key in `env.ts`:
  - `NODE_ENV=test` and `PORT=0`
  - `DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5433/car_service_test`
  - two made-up JWT secrets of at least 44 chars, and both expiry values
  - `SALT_ROUNDS=10`, the lowest value `env.ts` allows, so bcrypt is fastest
  - `REDIS_URL=rediss://127.0.0.1:6380`, which is never contacted

  The file also exports `assertTestDatabase(url)`. It throws unless the host is `127.0.0.1` or `localhost` and the database name ends in `_test`.
- [x] `tests/setup.ts`, registered as `test.setupFiles` so it runs before each test file:
  - copy `testEnv` into `process.env`;
  - `vi.mock('@/lib/redis.js')` with `get` and `set` stubs;
  - `vi.mock('@/middleware/rate-limiter.js')` with pass-through `authLimiter` and `generalLimiter`.
- [x] `tests/health.test.ts` (H1). Check: `pnpm --filter backend test` → 1 passed, and "Redis connected" doesn't appear in the output.
- Hint: `vi.mock` factories are hoisted above all imports, so they can't use variables declared in the file. Build the pass-through handler inside the factory. `import type { RequestHandler } from 'express'` is fine, because type imports are erased. Keep `src/` imports out of `setup.ts`; otherwise `env.ts` runs before the values are set.

### 4. Test database in Docker

- [x] Add `apps/api/docker-compose.test.yml` with a service `postgres-test`:
  - image `postgres:17-alpine`. Pin version 17, because the data path below changed in 18;
  - `POSTGRES_DB=car_service_test`, with user and password `postgres`;
  - ports `127.0.0.1:5433:5432`, so the DB is reachable only from your own machine;
  - `tmpfs` on `/var/lib/postgresql/data`, so data lives in memory and the DB is empty on every start;
  - a healthcheck with `pg_isready`.

  Add the scripts `"test:db:up": "docker compose -f docker-compose.test.yml up -d --wait"` and `"test:db:down": "docker compose -f docker-compose.test.yml down"`. Check (you): `pnpm --filter backend test:db:up` exits with 0, and `docker compose -f apps/api/docker-compose.test.yml ps` shows `healthy`.

### 5. Restore migration 0002

- [x] Restore the migration in three moves:
  1. Remove the `0002_purple_famine` entry from `drizzle/meta/_journal.json`, keeping the JSON valid (mind the comma). Note its `when` value: `1779280689694`.
  2. Run `pnpm --filter backend db:generate --name purple_famine`.
  3. Set the new entry's `when` back to `1779280689694`.

  Keeping the same `when` matters. drizzle's migrator only applies migrations newer than the last one recorded in the database, so a DB that already ran the original `0002` skips it.

  Check: `0002_purple_famine.sql` holds only `CREATE TYPE "public"."user_roles" …` and `ALTER TABLE "users" ADD COLUMN "role" …`. `git diff apps/api/drizzle/meta/_journal.json` is empty. Running `db:generate` again reports no schema changes.
- [x] Check (you, read-only, in the dev DB's SQL console): `select id, created_at from drizzle.__drizzle_migrations order by created_at;` returns 3 rows, and the last one has `created_at = 1779280689694`. If there are only 2 rows, stop and see Open decision 5.

### 6. Migrate once per run, reset before each test

- [x] `tests/global-setup.ts`, registered as `test.globalSetup`. It runs once, in the main Vitest process. It calls `assertTestDatabase(testEnv.DATABASE_URL)`, then `migrate()` from `drizzle-orm/node-postgres/migrator` with `migrationsFolder: './drizzle'`, and then closes its pool. It must import `testEnv` itself: `setup.ts` runs in the test workers, so the `process.env` values it sets never reach this process. Check: the run passes, and `docker compose -f apps/api/docker-compose.test.yml exec postgres-test psql -U postgres -d car_service_test -c '\d users'` lists `role`.
- [x] `tests/helpers/db.ts` exports two helpers:
  - `resetDatabase()` calls `assertTestDatabase(env.DATABASE_URL)`, then `db.delete(users)`; foreign-key cascades clear the other tables.
  - `closeDatabase()` calls `db.$client.end()`.

  Check: change the database name in `testEnv` to `car_service_dev`, and the run aborts with the guard's message. Then change it back.

### 7. Happy path (S1–S7)

- [x] `tests/helpers/auth.ts` exports two helpers:
  - `buildRegisterPayload(overrides?)`, typed with `RegisterSchema` from `@packages/types/auth`. Fixed defaults such as `test.user@example.com` are fine, because every test starts with an empty table.
  - `postRegister(body)`, which returns `request(app).post('/api/auth/register').send(body)`.
- [x] `tests/auth/register.test.ts`: `beforeEach(resetDatabase)`, `afterAll(closeDatabase)`, one `describe` per group, and tests S1–S7. Check: all pass. Then temporarily change `res.status(201)` to `200` in `auth-controller.ts`, watch S1 fail, and revert.
- Hint: cookies come from `res.get('Set-Cookie')`, which is an array. Verify tokens with `jwt.verify` from `jsonwebtoken` and the secret from `@/env.js`, not with the app's own `verifyAccessJWT`. That way a bug in the app's helper can't hide itself. For S5, read the row with `UserRepository.findByEmailWithPassword` (`src/repositories/user-repository.ts:90-94`).

### 8. Validation (V1–V4)

- [x] Write V1–V4, using `it.each` for V2. Check: all pass, and V4 asserts that `await db.$count(users)` is `0`.
- Hint: to leave a field out, destructure it away: `const { email, ...withoutEmail } = buildRegisterPayload()`.

### 9. Conflicts (C1–C3)

- [x] Write C1–C3. Check: all pass, and three runs in a row give the same result (C3 depends on timing).
- Hint: for C3, run two `postRegister` calls with `Promise.all`, and sort the two status codes before comparing them. Assert only the status codes. Depending on timing, the 409 comes either from the service ('Account already exists') or from the DB constraint ('Resource already exists').

### 10. Known gaps (G1–G4)

- [x] Add `describe('known gaps')` with one `it.todo` for each gap. Check: the summary shows 4 todo and 0 failed.

### 11. Stretch: rate limit (RL1)

- [ ] `tests/auth/register-rate-limit.test.ts`:
  - call `vi.unmock('@/middleware/rate-limiter.js')`, so this file uses the real limiters;
  - mock `rate-limit-redis` with a subclass of express-rate-limit's `MemoryStore` whose constructor takes no arguments. `MemoryStore`'s constructor expects `validations`, not RedisStore's options;
  - send 10 empty bodies (each gets a 400 and writes nothing), then expect a 429 with the RL1 message.

  Check: the test passes, and `register.test.ts` still gets no 429s.

### 12. Docs

- [x] Update `apps/api/CLAUDE.md`:
  - Commands: add `test`, `test:watch`, `test:db:up` and `test:db:down`.
  - Replace "No test suite…" with: done when `typecheck`, `lint` and `test` pass.
  - Layout: add `server.ts` (starts the server), `app.ts` (builds and exports the app) and `tests/` (mocks in `tests/setup.ts`, test DB in `docker-compose.test.yml`).

  Check: every command the file names exists in `apps/api/package.json`.

### Verification (end to end)

1. `pnpm --filter backend test:db:up`
2. `pnpm --filter backend test`: everything passes, with 4 todo.
3. `pnpm --filter backend typecheck` and `pnpm --filter backend lint`.
4. (you) Start the API and web dev servers and register one account in the browser.
5. `pnpm --filter backend test:db:down`

## Learning notes (steps done so far)

A reference for you, written while working through the steps. It isn't part of the review checklist: `code-reviewer` should judge the checkboxes and acceptance criteria above. Each finished step gets a section here.

### Words you'll meet

| Word | Meaning |
|---|---|
| Test runner | Vitest. It finds test files, runs them and prints the results. |
| Integration test | Runs several real layers together. Here: validation → service → repository → real Postgres. The opposite is a unit test, which checks one function in isolation. |
| Mock | A fake that replaces a real module during tests. Here: Redis and the rate limiters. |
| Spy | A function that records how it was called, made with `vi.fn()`. It can also return a fixed value. |
| Setup file | Runs before **every** test file (`test.setupFiles`). Used for env values and mocks. |
| Global setup | Runs **once per run**, in the main process (`test.globalSetup`). Used in step 6 to migrate the DB. |
| Glob | A file pattern such as `tests/**/*.test.ts`. |
| Hoisting | Vitest moves `vi.mock(...)` calls to the top of the file, above the imports. |

### Step 1: build the app, don't start it

Importing a file must not start anything. Tests import the app, so building it and starting it live in two files.

```ts
// src/app.ts: builds the app and exports it. It never listens.
const app: Express = express();
// ... middleware and routes ...
export { app };

// src/server.ts: the only file that starts listening.
import { env } from '@/env.js';
import { app } from './app.js';

const PORT = env.PORT || 8080;

app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
});
```

- `pnpm dev` runs `server.ts` (`"dev": "tsx watch --env-file=.env src/server.ts"`).
- Tests import `app` from `app.ts`. supertest starts it on a random free port for each request, so a test never clashes with your running dev server.
- In a project that compiles to ES modules, imports need the `.js` extension even though the files are `.ts`.

### Step 2: tools and config

| Package | What it does |
|---|---|
| `vitest` | The test runner. |
| `vite` | Peer dependency of Vitest 5. Vitest uses it to load your TypeScript files. |
| `supertest` | Sends HTTP requests to your `app` object without a running server. |
| `@types/supertest` | TypeScript types for supertest. |

All four are dev dependencies (`-D`), because only development and testing need them. Scripts: `"test": "vitest run"` runs once and exits, `"test:watch": "vitest"` stays open and re-runs on save.

```ts
// apps/api/vitest.config.ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
    resolve: {
        tsconfigPaths: true // makes "@/..." imports work in tests
    },
    test: {
        include: ['tests/**/*.test.ts'], // which files are tests
        fileParallelism: false, // test files run one after another (shared DB)
        setupFiles: ['tests/setup.ts'] // runs before every test file
    }
});
```

**Glob syntax.** `*` matches any characters inside one path segment (never across a `/`). `**` matches any number of folders, including none. `?` matches one character.

| Path | `tests/*/*.test.ts` | `tests/**/*.test.ts` |
|---|---|---|
| `tests/health.test.ts` | no | yes |
| `tests/auth/register.test.ts` | yes | yes |
| `tests/auth/deep/x.test.ts` | no | yes |
| `tests/helpers/db.ts` | no | no (not `.test.ts`) |

Helper files like `tests/helpers/db.ts` aren't named `.test.ts`, so Vitest never tries to run them as tests.

**Why tsconfig `include` lists `tests/**/*` and `vitest.config.ts`.** ESLint's typed linting only accepts files that the tsconfig includes. Otherwise lint fails with `The file was not found in any of the provided project(s)`.

### Step 3: env values, mocks and the first test

**Why this step exists.** Importing `app.ts` pulls in three things that don't belong in a test:

1. `env.ts` reads `process.env` on import and calls `process.exit(1)` if a value is missing or invalid.
2. `lib/redis.ts` connects to a real Redis at import time.
3. `middleware/rate-limiter.ts` builds stores on that Redis and allows only 10 register requests per 15 minutes.

So the tests need fake env values, a fake Redis and limiters that let everything through.

#### `tests/test-env.ts`: fake env values and the safety guard

```ts
export const testEnv = {
    NODE_ENV: 'test',
    PORT: '0',
    DATABASE_URL:
        'postgresql://postgres:postgres@127.0.0.1:5433/car_service_test',
    JWT_ACCESS_SECRET: '<fake, at least 44 characters>',
    JWT_REFRESH_SECRET: '<a different fake, at least 44 characters>',
    JWT_ACCESS_EXPIRY: '15m',
    JWT_REFRESH_EXPIRY: '7d',
    SALT_ROUNDS: '10',
    REDIS_URL: 'rediss://127.0.0.1:6380'
};

export const assertTestDatabase = (url: string) => {
    const { hostname, pathname } = new URL(url);
    const dbName = pathname.slice(1); // "/car_service_test" -> "car_service_test"

    if (hostname !== 'localhost' && hostname !== '127.0.0.1') {
        throw new Error(`Refusing to run: "${hostname}" is not a local host`);
    }

    if (!dbName.endsWith('_test')) {
        throw new Error(
            `Refusing to run: database "${dbName}" does not end with "_test"`
        );
    }
};
```

- Every value in `process.env` is a string, which is why `PORT` is `'0'` and not `0`.
- `env.ts` requires the JWT secrets to be at least 44 characters. The fake values only need to be long enough.
- `SALT_ROUNDS: '10'` is the lowest value `env.ts` accepts. bcrypt is deliberately slow, so the lowest value keeps the suite fast.

**Anatomy of a connection string:**

```
postgresql://postgres:postgres@127.0.0.1:5433/car_service_test
│            │        │        │         │    └─ database name   (pathname without the leading "/")
│            │        │        │         └─ port
│            │        │        └─ hostname: which machine
│            │        └─ password
│            └─ user
└─ protocol
```

- `new URL(url).hostname` is only the machine (`127.0.0.1`). `host` also includes the port, so `host` would be `127.0.0.1:5433`. Use `hostname`.
- `env.ts` checks that the **whole string** starts with `postgresql://`. That is a different check from the hostname one.
- `?sslmode=...` at the end isn't part of `pathname`, so it never affects the guard.

**Why the guard exists.** `resetDatabase()` (step 6) deletes every user before each test. The guard refuses to run unless the database is local **and** its name ends in `_test`. Each check catches a different mistake: the host check catches a remote database such as a hosted dev one, and the name check catches another local database that isn't the test one.

| URL | Result |
|---|---|
| `postgresql://postgres:postgres@127.0.0.1:5433/car_service_test` | passes |
| `postgresql://postgres:postgres@localhost:5433/car_service_test` | passes |
| `postgresql://postgres:postgres@127.0.0.1:5433/car_service` | throws (name doesn't end in `_test`) |
| `postgresql://user:pw@some-host.example.com:5432/car_service_test` | throws (host isn't local) |

**Your dev database is never touched.** The tests use the URL hardcoded in `test-env.ts`, not the one in `.env`. If a connection string from `.env` ever reached the guard, it would throw. Never paste a connection string into chat, a doc or a commit. To check a URL without printing the password, run `node --env-file=.env -e "const u = new URL(process.env.DATABASE_URL); console.log(u.hostname, u.pathname.slice(1))"` in `apps/api`.

#### `tests/setup.ts`: env values and mocks

```ts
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
```

- **`Object.assign(process.env, testEnv)`** copies every test value into `process.env`. It runs before the test file's imports, so `env.ts` finds everything it needs. The `dotenv/config` import in `db.ts` loads `.env` but never overrides values that are already set, so your real values stay unused.
- **Don't import anything from `src/` in this file.** It would run `env.ts` before the values are copied.
- **`vi.mock(path, factory)`** replaces the module at `path` with whatever `factory` returns. The returned object must have the same export names as the real module.
- **Redis mock.** `vi.fn()` makes a spy function and `.mockResolvedValue(null)` makes it return a promise of `null`. For `get`, `null` means "key not found", which is what the real Redis returns for a token that isn't blacklisted. Register never reads from Redis, so these stubs are enough.
- **Limiter mock.** An Express middleware is `(req, res, next) => ...`. Calling `next()` lets the request through. Both names must be exported, because `app.ts` imports both. A missing one makes `app.use(undefined)` throw.
- **Hoisting.** Vitest moves `vi.mock` calls above the imports so the fake is registered before any real module loads. A factory therefore can't use variables from the rest of the file, which is why `passThrough` is created inside it. The `import type` line is fine, because type imports are erased.
- **`setupFiles` vs `globalSetup`.** `setup.ts` runs in the test workers before each test file. It's the right place for mocks and `process.env`. Step 6's `global-setup.ts` runs once in the main process and can't see these values, so it imports `testEnv` itself.
- **Exception.** The optional rate-limit test (step 11) brings the real limiters back for one file with `vi.unmock('@/middleware/rate-limiter.js')`.

#### `tests/health.test.ts`: the smoke test

```ts
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { app } from '@/app.js';

describe('GET /health', () => {
    it('returns 200 and the message: API works', async () => {
        const response = await request(app).get('/health');

        expect(response.status).toBe(200);
        expect(response.body).toEqual({ message: 'API works' });
    });
});
```

The test proves the setup works. It sends `GET /health` to `app` and expects `200` with `{ message: 'API works' }`. A passing run with no "Redis connected" line in the output means the mocks work.

- **Arrange, Act, Assert.** A test prepares what it needs (nothing here), does one thing (`request(app).get('/health')`) and checks the result (`expect(...)`).
- **`describe`** groups tests under a label. **`it`** is one test, named as a sentence about behavior.
- **`request(app)`** is supertest. It starts the app on a random port and returns a promise, so you `await` it. You don't run `pnpm dev`.
- **`toBe` vs `toEqual`.** `toBe` compares with `===`, which suits numbers and strings such as a status code. `toEqual` compares objects by content, which suits `response.body`. Two separate objects with the same content are never `===`.
- **See it fail once.** Change `200` to `201`, run the test and read the failure message, which shows the expected and the received value. Then change it back.

### Step 4: a throwaway Postgres in Docker

**Why the tests need their own database.** The register tests write real rows, and `resetDatabase()` (step 6) deletes all users before each test. That can never happen on the hosted dev database. A local, disposable database also gives every run a clean start, works offline, costs nothing and is fast, because there's no network round trip.

**What Docker is.**

| Term | Meaning |
|---|---|
| Image | A read-only package: a program plus everything it needs. Here it's Postgres 17 on Alpine Linux. It's downloaded once from Docker Hub and cached on your machine. |
| Container | A running instance of an image: an isolated process with its own filesystem and network. It starts in seconds and is much lighter than a virtual machine, because it shares your computer's kernel. Think of the image as the installer and the container as the running program. |
| Docker Compose | A YAML file that describes containers, so one command starts or stops them. `docker-compose.test.yml` is the recipe for the test database. |

**How the pieces fit together:**

```
your machine
├─ pnpm test  (Vitest + supertest + your app code)
│     │  connects to postgresql://postgres:postgres@127.0.0.1:5433/car_service_test
│     ▼
│  127.0.0.1:5433 ──port mapping──▶ container "postgres-test"
│                                    Postgres listens on 5432 inside it
│                                    its files live in RAM (tmpfs)
└─ hosted dev database: never contacted by the tests
```

**The compose file, line by line** (`apps/api/docker-compose.test.yml`):

```yaml
services:
    postgres-test:
        image: postgres:17-alpine
        environment:
            POSTGRES_USER: postgres
            POSTGRES_PASSWORD: postgres
            POSTGRES_DB: car_service_test
        ports:
            - '127.0.0.1:5433:5432'
        tmpfs:
            - /var/lib/postgresql/data
        healthcheck:
            test: ['CMD-SHELL', 'pg_isready -U postgres -d car_service_test']
            interval: 2s
            timeout: 3s
            retries: 15
```

| Setting | What it does | Why |
|---|---|---|
| `image: postgres:17-alpine` | The official Postgres image, small Alpine variant | Pinned to 17, because version 18 moved the data folder and the `tmpfs` line depends on it |
| `environment` | On first start the image creates this user, password and database | They match `DATABASE_URL` in `tests/test-env.ts`. They are throwaway credentials for a container that exists only on your machine, so committing them is fine |
| `ports: '127.0.0.1:5433:5432'` | `host-address:host-port:container-port` | Postgres always listens on 5432 inside the container. Host port 5433 avoids clashing with a Postgres on 5432. The `127.0.0.1` prefix keeps it unreachable from the network. Keep the quotes, because YAML can misread bare `a:b` numbers |
| `tmpfs` | The database files live in RAM instead of on disk | When the container is removed, the data is gone, so every start is an empty database. It's also faster |
| `healthcheck` | Runs `pg_isready` every 2 seconds | Postgres needs a few seconds to start. The healthcheck tells Docker when it accepts connections, so tests don't start too early and fail with `ECONNREFUSED` |

**Commands.** Scripts run inside `apps/api`, so the `-f` path has no folder prefix. From the repo root, use `apps/api/docker-compose.test.yml`.

| Command | What it does |
|---|---|
| `pnpm --filter backend test:db:up` | Starts the container in the background (`up -d`). The first time it downloads the image. `--wait` returns only once the healthcheck passes |
| `pnpm --filter backend test:db:down` | Stops and removes the container. All data is gone |
| `docker compose -f apps/api/docker-compose.test.yml ps` | Shows the status. You want `healthy` |
| `docker compose -f apps/api/docker-compose.test.yml exec postgres-test psql -U postgres -d car_service_test` | Opens a SQL shell inside the container |
| `docker compose -f apps/api/docker-compose.test.yml logs postgres-test` | Shows the Postgres log, useful when `up` fails |

**Typical workflow.** Run `test:db:up` once when you start working. Run `pnpm test` as often as you like. The container keeps running between runs, and the tests clear their own data (step 6). Run `test:db:down` when you finish.

**Verified on 2026-12-02.** Created a table, ran `test:db:down` then `test:db:up`, and the table was gone. The status showed `Up ... (healthy)` and the port mapping `127.0.0.1:5433->5432/tcp`.

| You see | Usual cause |
|---|---|
| `permission denied while trying to connect to the Docker daemon` | Docker isn't running, or your user isn't allowed to use it |
| `port is already allocated` or `address already in use` | Something else uses port 5433. Stop it, or change the host port in both the compose file and `testEnv.DATABASE_URL` |
| `ECONNREFUSED 127.0.0.1:5433` in a test run | The container isn't running. Run `test:db:up` |
| `up --wait` fails with `unhealthy` | Read `logs postgres-test` |

The container is named `api-postgres-test-1`, from the folder name (`api`), the service name and a counter.

### Step 5: restore the missing migration

**How drizzle decides what to run.** Migrations live in three places that have to agree:

| Place | What it holds |
|---|---|
| `drizzle/000N_name.sql` | The SQL to run |
| `drizzle/meta/_journal.json` | The ordered list of migrations. Each entry has a `tag` (the file name) and a `when` (a timestamp in milliseconds) |
| `drizzle/meta/000N_snapshot.json` | A picture of the schema after that migration. `db:generate` compares it with `schema.ts` to work out what's new |

The database records every applied migration in `drizzle.__drizzle_migrations`, with `created_at` equal to the journal's `when`. `migrate()` applies every journal entry whose `when` is **newer than the latest `created_at` in the database**. It compares only timestamps, not names or hashes.

**The problem.** The journal listed `0002_purple_famine` (the `user_roles` enum and `users.role`), but its `.sql` and snapshot were never committed. On an empty database, `migrate()` throws `No file ./drizzle/0002_purple_famine.sql found`, so the test database couldn't be built.

**The fix.**

1. Check the dev database first (read-only, in the SQL editor of the hosted database):

   ```sql
   select id, created_at from drizzle.__drizzle_migrations order by created_at;
   ```

   Expected: 3 rows, and the last `created_at` is `1779280689694`.
2. Delete the `"idx": 2` entry from `_journal.json`. Remove the comma after the previous `}` as well, or the JSON is invalid.
3. Rebuild the files from `schema.ts`. This command doesn't connect to any database:

   ```bash
   pnpm --filter backend db:generate --name purple_famine
   ```

   It creates `drizzle/0002_purple_famine.sql` and `drizzle/meta/0002_snapshot.json`, and adds a new journal entry. The SQL must be exactly:

   ```sql
   CREATE TYPE "public"."user_roles" AS ENUM('admin', 'customer', 'mechanic');--> statement-breakpoint
   ALTER TABLE "users" ADD COLUMN "role" "user_roles" DEFAULT 'customer' NOT NULL;
   ```
4. Set the new entry's `when` back to the original value:

   ```json
   "when": 1779280689694,
   ```

**Why `when` must be restored.** The new entry gets the current time, which is newer than what the dev database has applied. The next migrate on dev would then try to run `CREATE TYPE "user_roles"` again and fail, because it already exists. With the original `when`, dev sees nothing new and skips it, while an empty database (the test one) applies it normally.

**Checks:**
- `git diff apps/api/drizzle/meta/_journal.json` is empty.
- `git status` shows only two new files: the `.sql` and `0002_snapshot.json`.
- Running `pnpm --filter backend db:generate` again prints `No schema changes, nothing to migrate`.

**Rules:** never run `db:migrate` on the dev database for this plan (ask first), and never use `db:push`, which skips migration files. Step 6 applies the migrations only to the throwaway Docker database.

**Gotcha: format on save.** After your edit, the journal differed from the committed one only in indentation (4 spaces instead of 2), because the editor ran Prettier with the repo's `tabWidth: 4`. The content was identical. `git restore apps/api/drizzle/meta/_journal.json` brought back the committed formatting. If it happens again, check with `git diff -w`, which ignores whitespace: if that diff is empty, only formatting changed. To stop it for good, you could list `apps/api/drizzle/meta` in a `.prettierignore`.

### Step 6: migrate once per run, reset before each test

**Why this step exists.** The Docker database from step 4 starts empty: it has no tables. The register tests need the `users` table, and each test needs it to hold no rows. Two jobs, two different moments:

| Job | How often | Where it runs | File |
|---|---|---|---|
| Build the tables (apply migrations) | Once per `pnpm test` run | Main Vitest process (`globalSetup`) | `tests/global-setup.ts` |
| Empty the `users` table | Before every single test | Test worker (`beforeEach`) | `tests/helpers/db.ts` |

Migrating before every test would be slow and pointless: the tables don't change between tests. Emptying only once per run would let one test's data leak into the next (C1 creates a user, S1 would then fail with 409). That is why the plan keeps both jobs apart.

**Where each file runs (the part that confuses most people).** Vitest has two kinds of processes:

```
main process                         test worker(s)
├─ globalSetup (runs once)           ├─ setupFiles: tests/setup.ts  (sets process.env, mocks)
│   process.env has NOT been         ├─ your test file + its imports
│   touched by setup.ts              │   (@/app.js, @/db/db.js, @/env.js ...)
```

`setup.ts` fills `process.env` inside the workers only. The main process never sees those values. So `global-setup.ts` cannot use `@/env.js` or `@/db/db.js` (both read `process.env.DATABASE_URL`; `env.ts` would call `process.exit(1)`). It imports `testEnv` and builds its own connection from it.

#### 6a. `tests/global-setup.ts`

What it must do, in order:

1. `assertTestDatabase(testEnv.DATABASE_URL)`. The guard runs first, so a wrong URL aborts before any connection is opened.
2. Create its own `Pool` from `pg` with `connectionString: testEnv.DATABASE_URL`, and wrap it with `drizzle({ client: pool })`. No `schema` needed: migrating only runs SQL files.
3. `await migrate(db, { migrationsFolder: './drizzle' })`, with `migrate` imported from `drizzle-orm/node-postgres/migrator`.
4. `await pool.end()` so the process doesn't hang. Put it in a `finally`, so the pool closes even when `migrate` throws.

Shape (fill in the bodies yourself):

```ts
export default async function setup() {
    // 1. guard
    // 2. pool + drizzle
    try {
        // 3. migrate
    } finally {
        // 4. close pool
    }
}
```

Notes:
- Vitest calls the **default export** of a global setup file. A function (async is fine) is the simplest form.
- `'./drizzle'` is relative to the folder you run Vitest from. `pnpm --filter backend test` runs inside `apps/api`, so it resolves to `apps/api/drizzle`. Running `vitest` from the repo root would break it.
- `migrate()` applies every journal entry newer than the latest one recorded in `drizzle.__drizzle_migrations`. On a fresh DB that is all three. On a second run against the same container it does nothing, so it is safe to run on every `pnpm test`. This is where step 5 pays off: without the restored `0002` file, `migrate()` throws `No file ... found`.
- Register it in `vitest.config.ts`, next to the other test options: `globalSetup: ['tests/global-setup.ts']`.

**Check:** `pnpm --filter backend test:db:up`, then `pnpm --filter backend test` (health test still passes), then:

```bash
docker compose -f apps/api/docker-compose.test.yml exec postgres-test psql -U postgres -d car_service_test -c '\d users'
```

The table list must include a `role` column. If you see `Did not find any relation named "users"`, `globalSetup` isn't registered or didn't run.

#### 6b. `tests/helpers/db.ts`

Two small functions. These run in the **workers**, so here you can import the app's own `db` and `env`:

| Helper | Does | Why |
|---|---|---|
| `resetDatabase()` | `assertTestDatabase(env.DATABASE_URL)`, then `await db.delete(users)` | Empties `users` before each test. The guard runs on every call, a second line of defence in case the env were ever wrong |
| `closeDatabase()` | `await db.$client.end()` | Closes the connection pool, otherwise the run never ends (see the troubleshooting table) |

Hints:
- Imports you need: `db` from `@/db/db.js`, `users` from `@/db/schema.js`, `env` from `@/env.js`, and `assertTestDatabase` from `../test-env.js`.
- `db.delete(users)` with no `.where(...)` deletes **every row**. That is normally dangerous, and exactly why the guard comes first. Drizzle allows it.
- Other tables (`cars`, appointments, ...) reference `users` with `onDelete: 'cascade'` in `schema.ts`, so deleting users clears them as well. You don't need to list them.
- Why delete rows instead of dropping tables: much faster, and the tables stay in place for the next test.
- Why `db.$client`: drizzle keeps the `pg` pool it was built with there, so the helper doesn't need a second reference to the pool.
- Each test file gets a fresh module registry, so each file opens its own pool. That's why every file that touches the DB calls `closeDatabase()` in `afterAll` (you will do that in step 7).

Nothing calls these helpers yet. Step 7 wires them in with `beforeEach(resetDatabase)` and `afterAll(closeDatabase)`.

**Check (guard test):** in `test-env.ts`, change the database name in `DATABASE_URL` to `car_service_dev` and run `pnpm --filter backend test`. The run must stop with `Refusing to run: database "car_service_dev" does not end with "_test"`, thrown from `global-setup.ts`, before any connection. Change it back to `car_service_test`.

**Possible errors in this step:**

| You see | Usual cause |
|---|---|
| `process.exit unexpectedly called with "1"` from `global-setup.ts` | It imported `@/db/db.js` or `@/env.js`. Use `testEnv` and its own `Pool` |
| `No file ./drizzle/0002_purple_famine.sql found` | Step 5 files missing, or the wrong working directory |
| `ECONNREFUSED 127.0.0.1:5433` | `pnpm --filter backend test:db:up` wasn't run |
| `type "user_roles" already exists` | The Postgres container has old state from a manual attempt. `test:db:down`, then `test:db:up`, for a clean DB |
| The run hangs after the tests finish | A pool is still open: `pool.end()` missing in global setup, or `closeDatabase()` not called yet |

### Mistakes caught so far

| What happened | Cause | Fix |
|---|---|---|
| Lint: `The file was not found in any of the provided project(s)` | `vitest.config.ts` wasn't in tsconfig `include` | Add `"vitest.config.ts"` and `"tests/**/*"` to `include` |
| Vitest wouldn't find `tests/health.test.ts` | Glob `tests/*/*.test.ts` allows exactly one folder level | Use `tests/**/*.test.ts` |
| Guard rejected every URL | `host` includes the port (`127.0.0.1:5433`) | Use `hostname` |
| Guard rejected the correct database | The `_test` check was missing its `!` | `if (!dbName.endsWith('_test'))` |
| Error message printed `${hostname}` literally | Single quotes don't fill in `${...}` | Use backticks |
| `Invalid URL` | `DATABASE_URL` had no protocol, user or password | Use the full `postgresql://...` string |
| `env.ts` would exit with "Must be 44 chars long" | The fake secrets had 40 characters | Make them at least 44 |
| `No test suite found in file` | The test file was empty, with no `it(...)` | Write at least one test |
| `git diff` on `_journal.json` showed 59 lines | The editor's Prettier re-indented the JSON to 4 spaces. `git diff -w` was empty | `git restore` the file |

## Tips for your first tests

- **Shape of a test.** `describe` groups tests, `it` checks one behavior, and `expect` asserts. Each `it` has three parts: Arrange (payload, an existing user), Act (one request), Assert (status, body, cookie, DB).
- **What supertest does.** `request(app)` starts the Express app on a random port inside the test process, so you don't run `pnpm dev`.
- **Name tests as sentences** about behavior, such as `it('returns 409 when the email is taken')`. The test output then reads like a spec.
- **See every test fail once** before you trust it: use a wrong expected value or add a temporary bug. A test you've never seen fail may not be testing anything.
- **Keep tests isolated.** A test never relies on another test's data or on test order; `beforeEach` empties `users`. The `it` blocks in a file run one at a time. Keep it that way (no `.concurrent`) while the tests share a DB.
- **Mock the edges, not the code under test.** Redis and the rate limiter are mocked because register doesn't need them. Validation, service, repository, bcrypt, JWT and Postgres stay real, and that's what makes these integration tests.
- **Assert the contract.** Check status, body shape, cookie flags and DB state. Assert exact messages only where you wrote them yourself (`registerSchema`, `ConflictError`). For Zod's built-in messages, assert the `field` instead.
- **Matchers you'll use:** `toBe`, `toEqual`, `toMatchObject` (partial object), `toContainEqual` (the array contains an item), `toHaveProperty` / `not.toHaveProperty`, `expect.any(String)`.
- **Debugging.** `expect(res.status, JSON.stringify(res.body)).toBe(201)` prints the body when the status is wrong. To run one test, use `pnpm --filter backend test -t "email is taken"`, or temporarily use `it.only` (never commit it).
- **Fake data only.** Use `@example.com` emails and made-up names. The root `CLAUDE.md` forbids production data in fixtures.

| You see | Usual cause |
|---|---|
| `process.exit unexpectedly called with "1"` | `env.ts` rejected the env: a key is missing from `testEnv`, or a secret is under 44 chars |
| `ECONNREFUSED 127.0.0.1:5433` | The test DB isn't running: `pnpm --filter backend test:db:up` |
| `No file ./drizzle/0002_purple_famine.sql found` | Step 5 isn't done |
| An error resolving an `@/…` import | `resolve.tsconfigPaths` is missing, or the file isn't in tsconfig `include` |
| Tests pass but the run never ends | A DB pool is still open: call `closeDatabase()` in `afterAll` |
| `[dotenv@17…] injecting env … from .env` | Harmless. `db.ts` imports `dotenv/config`, which doesn't override values `tests/setup.ts` already set |

## Open decision

1. Where the test DB runs. **Resolved:** Docker Compose, Postgres 17 on port 5433, database `car_service_test`, in-memory storage.
2. The missing `0002_purple_famine` migration. **Resolved:** restore it under the same tag and `when` (step 5). Global setup builds the test DB with `migrate()`.
3. Who writes the code. **Resolved:** learning mode. Claude gives a hint first, you write the code, and Claude runs the checks.
4. Gaps found while tracing (G1–G4). **Resolved:** `it.todo` in this branch. The fixes go test-first in a follow-up branch.
5. **Resolved (2026-12-06):** the dev DB's `drizzle.__drizzle_migrations` has 3 rows, and the last has `created_at = 1779280689694`, so the restored `0002` matches what dev already ran. Nothing to fix. Original question: if its `drizzle.__drizzle_migrations` table has only 2 rows (because the `role` column was added another way), the next `pnpm db:migrate` on dev would try to create `user_roles` again and fail. Should we add the missing history row by hand, or fix it another way? This only matters before the next migration on dev; the tests don't depend on it.
6. **Resolved (2026-12-06):** leave it for later. Add a `tsconfig.build.json` (only `src/**/*`, used by the `build` script) when `build`/`start` are actually used, e.g. before a deploy. Question was: `tests/` and `vitest.config.ts` join tsconfig `include` so that `typecheck` and `lint` cover them. As a side effect, `pnpm build` now also emits them into `dist/`. That's fine while `build` and `start` are unused. Should we add a `tsconfig.build.json` later?
7. **Resolved (2026-12-06):** step 11 (the rate-limit test, RL1) goes in a follow-up branch, not this one. It stays unticked here.
