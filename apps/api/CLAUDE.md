# CLAUDE.md — apps/api

Express 5 + Drizzle ORM (Postgres) + Redis, TypeScript run via `tsx`. Package name: `backend`.

## Commands

Run inside `apps/api`, or from the repo root with `pnpm --filter backend <script>`.

- `pnpm typecheck`: type-check without emitting
- `pnpm lint`: run after every change
- Fix formatting only in files you changed:
  `pnpm --filter backend exec eslint --fix <files>` and `pnpm --filter backend exec prettier --write <files>`. Paths are relative to `apps/api`.
  Never run `lint:fix` or `format` on the whole app.
- `pnpm db:generate`: create a migration in `drizzle/` from `src/db/schema.ts`
- `pnpm db:migrate`: apply migrations. Ask me first; it changes the real database.
- Don't use `db:push`; it skips migration files.
- `pnpm test`: run the tests once (needs the test DB, see below). `pnpm test:watch` re-runs on save.
- `pnpm test:db:up` / `pnpm test:db:down`: start / remove the throwaway Postgres in Docker (`docker-compose.test.yml`, port 5433, in-memory). Start it before `pnpm test`.
- `pnpm dev` and `pnpm db:studio` are long-running. I run them myself.

`start`, `db:seed` and `db:migrate:debug` are broken: their target files don't exist. Don't use them.

An API change is done when `typecheck`, `lint` and `test` pass.

## Layout (`src/`)

- `server.ts` — starts the server (`app.listen`); the `dev` script runs it
- `app.ts` — builds and exports `app`: middleware order and route mounting (order matters, see below). It never listens, so tests can import it
- `di.ts` — manual wiring: repository(`db`) → service → controller
- `routes/` → `controllers/` → `services/` → `repositories/`
- `db/schema.ts` (Drizzle schema), `db/db.ts`
- `middleware/` — `auth.ts` (`authenticateToken`), `validation.ts`, `rate-limiter.ts`, `async-handler.ts`
- `errors/` — `AppError.ts` subclasses and the global `error-handler.ts`
- `lib/` — `redis.ts`, `redis-keys.ts`; `utils/` — `jwt.ts`, `password.ts`, `cookie.ts`
- `types/express.d.ts` — augments `req.user`
- `../env.ts` (outside `src/`) — Zod-validated env, imported as `@/env.js`; process exits if invalid
- `docs/` — background write-ups on auth flow, error flow, rate limiting
- `../tests/` (outside `src/`) — Vitest + supertest integration tests against the real Postgres in `docker-compose.test.yml`. `setup.ts` sets the test env and mocks Redis and the rate limiters; `global-setup.ts` migrates the test DB once per run; `helpers/` has `resetDatabase` and request builders; `test-env.ts` holds the fake env and the guard that refuses any DB that isn't local and named `*_test`

## Adding a feature

1. Table in `db/schema.ts`, then `pnpm db:generate`; ask me before `pnpm db:migrate`.
2. Repository class taking `db`; service class taking the repository; controller class taking the service.
3. Controller handlers are arrow-function properties wrapped in `asyncHandler`.
4. Register instances in `di.ts`, create the router in `routes/`.
5. Mount the router in `app.ts` **after** `authenticateToken` and **before** the 404 handler, unless it must be public (only `/api/auth/*` is).
6. Validate input with `validateBody` / `validateParams`; put schemas in `@packages/types` if the web app needs them too.
7. Throw `AppError` subclasses; never send error responses by hand. The error handler also maps Postgres codes from `DrizzleQueryError`.

## Conventions and gotchas

- ESM + `nodenext`: relative and `@/` imports need the `.js` extension (`@/services/auth-service.js`).
- `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`, `verbatimModuleSyntax` are on — use `import type`, handle `undefined` from indexed access, don't pass `undefined` to optional props.
- Redis must be `rediss://` (TLS). Token blacklist keys: `REDIS_KEYS.blacklist(hashToken(token))` — always hash first, TTL = token expiry.
- Rate limiters are Redis-backed (`express-rate-limit`): general on `/api`, stricter on login/register.
- Refresh token lives in an httpOnly cookie; access token only in the response body.
