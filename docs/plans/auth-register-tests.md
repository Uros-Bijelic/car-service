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

- [ ] `pnpm --filter backend add -D vitest vite supertest @types/supertest`. Vitest 5 lists `vite` as a peer dependency, so it has to be installed too. Add the scripts `"test": "vitest run"` and `"test:watch": "vitest"`. Check: `pnpm --filter backend exec vitest --version` prints 5.x.
- [ ] Add `apps/api/vitest.config.ts` with:
  - `resolve: { tsconfigPaths: true }`, as in `apps/web/vite.config.ts`;
  - `test.include: ['tests/**/*.test.ts']`;
  - `test.fileParallelism: false`, because all test files share one DB.

  Add `"vitest.config.ts"` and `"tests/**/*"` to `include` in `apps/api/tsconfig.json`. ESLint's typed linting rejects files that aren't in it, which is why `drizzle.config.ts` is listed there. Check: `typecheck` and `lint` pass.

### 3. Test env, mocks and a smoke test (no DB yet)

- [ ] `tests/test-env.ts` exports `testEnv`, with fake, test-only values for every key in `env.ts`:
  - `NODE_ENV=test` and `PORT=0`
  - `DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5433/car_service_test`
  - two made-up JWT secrets of at least 44 chars, and both expiry values
  - `SALT_ROUNDS=10`, the lowest value `env.ts` allows, so bcrypt is fastest
  - `REDIS_URL=rediss://127.0.0.1:6380`, which is never contacted

  The file also exports `assertTestDatabase(url)`. It throws unless the host is `127.0.0.1` or `localhost` and the database name ends in `_test`.
- [ ] `tests/setup.ts`, registered as `test.setupFiles` so it runs before each test file:
  - copy `testEnv` into `process.env`;
  - `vi.mock('@/lib/redis.js')` with `get` and `set` stubs;
  - `vi.mock('@/middleware/rate-limiter.js')` with pass-through `authLimiter` and `generalLimiter`.
- [ ] `tests/health.test.ts` (H1). Check: `pnpm --filter backend test` → 1 passed, and "Redis connected" doesn't appear in the output.
- Hint: `vi.mock` factories are hoisted above all imports, so they can't use variables declared in the file. Build the pass-through handler inside the factory. `import type { RequestHandler } from 'express'` is fine, because type imports are erased. Keep `src/` imports out of `setup.ts`; otherwise `env.ts` runs before the values are set.

### 4. Test database in Docker

- [ ] Add `apps/api/docker-compose.test.yml` with a service `postgres-test`:
  - image `postgres:17-alpine`. Pin version 17, because the data path below changed in 18;
  - `POSTGRES_DB=car_service_test`, with user and password `postgres`;
  - ports `5433:5432`;
  - `tmpfs` on `/var/lib/postgresql/data`, so data lives in memory and the DB is empty on every start;
  - a healthcheck with `pg_isready`.

  Add the scripts `"test:db:up": "docker compose -f docker-compose.test.yml up -d --wait"` and `"test:db:down": "docker compose -f docker-compose.test.yml down"`. Check (you): `pnpm --filter backend test:db:up` exits with 0, and `docker compose -f apps/api/docker-compose.test.yml ps` shows `healthy`.

### 5. Restore migration 0002

- [ ] Restore the migration in three moves:
  1. Remove the `0002_purple_famine` entry from `drizzle/meta/_journal.json`, keeping the JSON valid (mind the comma). Note its `when` value: `1779280689694`.
  2. Run `pnpm --filter backend db:generate --name purple_famine`.
  3. Set the new entry's `when` back to `1779280689694`.

  Keeping the same `when` matters. drizzle's migrator only applies migrations newer than the last one recorded in the database, so a DB that already ran the original `0002` skips it.

  Check: `0002_purple_famine.sql` holds only `CREATE TYPE "public"."user_roles" …` and `ALTER TABLE "users" ADD COLUMN "role" …`. `git diff apps/api/drizzle/meta/_journal.json` is empty. Running `db:generate` again reports no schema changes.
- [ ] Check (you, read-only, in the dev DB's SQL console): `select id, created_at from drizzle.__drizzle_migrations order by created_at;` returns 3 rows, and the last one has `created_at = 1779280689694`. If there are only 2 rows, stop and see Open decision 5.

### 6. Migrate once per run, reset before each test

- [ ] `tests/global-setup.ts`, registered as `test.globalSetup`. It runs once, in the main Vitest process. It calls `assertTestDatabase(testEnv.DATABASE_URL)`, then `migrate()` from `drizzle-orm/node-postgres/migrator` with `migrationsFolder: './drizzle'`, and then closes its pool. It must import `testEnv` itself: `setup.ts` runs in the test workers, so the `process.env` values it sets never reach this process. Check: the run passes, and `docker compose -f apps/api/docker-compose.test.yml exec postgres-test psql -U postgres -d car_service_test -c '\d users'` lists `role`.
- [ ] `tests/helpers/db.ts` exports two helpers:
  - `resetDatabase()` calls `assertTestDatabase(env.DATABASE_URL)`, then `db.delete(users)`; foreign-key cascades clear the other tables.
  - `closeDatabase()` calls `db.$client.end()`.

  Check: change the database name in `testEnv` to `car_service_dev`, and the run aborts with the guard's message. Then change it back.

### 7. Happy path (S1–S7)

- [ ] `tests/helpers/auth.ts` exports two helpers:
  - `buildRegisterPayload(overrides?)`, typed with `RegisterSchema` from `@packages/types/auth`. Fixed defaults such as `test.user@example.com` are fine, because every test starts with an empty table.
  - `postRegister(body)`, which returns `request(app).post('/api/auth/register').send(body)`.
- [ ] `tests/auth/register.test.ts`: `beforeEach(resetDatabase)`, `afterAll(closeDatabase)`, one `describe` per group, and tests S1–S7. Check: all pass. Then temporarily change `res.status(201)` to `200` in `auth-controller.ts`, watch S1 fail, and revert.
- Hint: cookies come from `res.get('Set-Cookie')`, which is an array. Verify tokens with `jwt.verify` from `jsonwebtoken` and the secret from `@/env.js`, not with the app's own `verifyAccessJWT`. That way a bug in the app's helper can't hide itself. For S5, read the row with `UserRepository.findByEmailWithPassword` (`src/repositories/user-repository.ts:90-94`).

### 8. Validation (V1–V4)

- [ ] Write V1–V4, using `it.each` for V2. Check: all pass, and V4 asserts that `await db.$count(users)` is `0`.
- Hint: to leave a field out, destructure it away: `const { email, ...withoutEmail } = buildRegisterPayload()`.

### 9. Conflicts (C1–C3)

- [ ] Write C1–C3. Check: all pass, and three runs in a row give the same result (C3 depends on timing).
- Hint: for C3, run two `postRegister` calls with `Promise.all`, and sort the two status codes before comparing them. Assert only the status codes. Depending on timing, the 409 comes either from the service ('Account already exists') or from the DB constraint ('Resource already exists').

### 10. Known gaps (G1–G4)

- [ ] Add `describe('known gaps')` with one `it.todo` for each gap. Check: the summary shows 4 todo and 0 failed.

### 11. Stretch: rate limit (RL1)

- [ ] `tests/auth/register-rate-limit.test.ts`:
  - call `vi.unmock('@/middleware/rate-limiter.js')`, so this file uses the real limiters;
  - mock `rate-limit-redis` with a subclass of express-rate-limit's `MemoryStore` whose constructor takes no arguments. `MemoryStore`'s constructor expects `validations`, not RedisStore's options;
  - send 10 empty bodies (each gets a 400 and writes nothing), then expect a 429 with the RL1 message.

  Check: the test passes, and `register.test.ts` still gets no 429s.

### 12. Docs

- [ ] Update `apps/api/CLAUDE.md`:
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
5. The dev DB's migration history. If its `drizzle.__drizzle_migrations` table has only 2 rows (because the `role` column was added another way), the next `pnpm db:migrate` on dev would try to create `user_roles` again and fail. Should we add the missing history row by hand, or fix it another way? This only matters before the next migration on dev; the tests don't depend on it.
6. `tests/` and `vitest.config.ts` join tsconfig `include` so that `typecheck` and `lint` cover them. As a side effect, `pnpm build` now also emits them into `dist/`. That's fine while `build` and `start` are unused. Should we add a `tsconfig.build.json` later?
7. Step 11 (the rate-limit test): do it in this branch or in the follow-up?
