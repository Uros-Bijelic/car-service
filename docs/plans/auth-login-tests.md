# Login endpoint tests (Vitest + supertest)

## Goal

`POST /api/auth/login` has no automated tests. This branch adds `apps/api/tests/auth/login.test.ts`. It reuses the register branch's setup (Docker test DB, mocks, `resetDatabase`) and changes no production code.

- The suite locks in what login does today: the 200 response shape, the refresh cookie, one identical 401 for every wrong credential, and validation.
- It adds `createTestUser()`, the first helper that puts a user straight into the DB. The refresh and logout suites will need it too.
- Known gaps are recorded as `it.todo`; this branch doesn't fix them.

How we work (learning mode), as in the register plan: for each step Claude gives a hint first and waits. You write the code. Claude runs the step's check and reviews the code, then the box is ticked. The basics (Vitest, supertest, mocks, the test DB) are explained in `docs/plans/auth-register-tests.md`. "Learning notes" at the end of this file covers what's new in the login suite.

## Current flow

### Request path

1. `apps/api/src/app.ts:24-25`: `generalLimiter` on `/api`, `authLimiter` on `/api/auth/login`. In tests both are pass-through mocks (`tests/setup.ts:14-20`).
2. `src/routes/auth-routes.ts:8` → `validateBody(loginSchema)` (`src/middleware/validation.ts:11-26`). On failure: 400 `{ message: 'Validation fails!', errorDetails: [{ field, message }] }`. On success: `req.body` is replaced by the parsed data, so unknown keys are dropped.
3. `packages/types/auth.ts:9-12`: `email` is `z.email('Invalid email!')`, `password` is `z.string().min(6, 'Password must be at least 6 characters long!')`. No trimming, no lowercasing, no max length.
4. `src/controllers/auth-controller.ts:25-38`: passes `email` and `password` to the service, sets the `refreshToken` cookie with `refreshCookieOptions` (`src/utils/cookie.ts:6-11`, the same options as register) and returns **200** `{ user, accessToken }`.
5. `src/services/auth-service.ts:61-92`:
   - `findByEmailWithPassword(email)`. No user → 401 `UnauthorizedError('Invalid credentials')` (line 65). It returns before bcrypt runs.
   - `comparePasswords` (`src/utils/password.ts:11-16`, `bcrypt.compare`). No match → the same 401 and message (line 74).
   - Removes `password` from the row with a rest destructure (line 77), then signs access and refresh JWTs with `{ id, email, username }` (`src/utils/jwt.ts:36-54`).
6. `src/repositories/user-repository.ts:90-94`: `findFirst` where `email` equals the input exactly (case-sensitive). There's no `columns` list, so the row comes back with every column, including the `password` hash.
7. `src/errors/error-handler.ts:106-110`: an `AppError` becomes `res.status(statusCode).json({ message })`, so a 401 body is exactly `{ message: 'Invalid credentials' }`.

Login never touches Redis; only `refresh-token`, `logout` and `authenticateToken` do. The expectations in this plan were checked once against the test DB on 2026-12-06 with a throwaway test outside the repo.

### How login differs from register

| | Register | Login |
|---|---|---|
| Success | 201, inserts a row | 200, reads a row |
| Arrange step | Usually none: the request itself creates the user | Every test first needs a user in the DB |
| How `user` loses `password` | The insert's `returning` names the columns to send: an allowlist (`user-repository.ts:31-41`) | The full row is read, then `password` is removed: a denylist (`auth-service.ts:77`). A new secret column would be sent automatically |
| Endpoint-specific failure | 409 when the email or username is taken | 401, identical for an unknown email and a wrong password |

Both send `user` with the same nine keys: `id`, `username`, `email`, `firstName`, `lastName`, `phone`, `role`, `createdAt`, `updatedAt`.

### Reused from the register branch, unchanged

- `tests/setup.ts`: test env values; Redis and rate-limiter mocks.
- `tests/global-setup.ts`: migrates the test DB once per run.
- `tests/helpers/db.ts`: `resetDatabase()` (with the `_test` guard) and `closeDatabase()`.
- `tests/helpers/auth.ts`: `buildRegisterPayload()` and `postRegister()`, used by J1.
- `vitest.config.ts`: `tests/**/*.test.ts` already matches `tests/auth/login.test.ts`. `fileParallelism: false` runs the register and login files one after the other, so they never use the DB at the same time.
- `docker-compose.test.yml` with the `test:db:up` and `test:db:down` scripts.

### Callers and tests

- `apps/web/src/features/auth/hooks/use-login-user.ts:14-25` posts `{ email, password }`, keeps `accessToken` in memory (`setAccessToken`) and caches the whole body under `authQueryKeys.refresh`.
- `apps/web/src/lib/apiFetch.ts:50-53`: a 401 from login isn't retried through refresh. `parseError` (lines 30-38) shows the body's `message` (or `error`, which the 429 uses) in a toast, so the web relies on the 401 body having `message`.
- `apps/api/tests/` has the health and register suites. No login tests.

### Review scope

Branch `feature/be/auth-login-tests`. Base: `main` once the register branch is merged (Open decision 1).

- Production code: none. `git diff <base>...HEAD -- apps/api/src packages` must be empty.
- New: `apps/api/tests/auth/login.test.ts`, `apps/api/tests/helpers/users.ts`.
- Changed: `apps/api/tests/helpers/auth.ts` (adds `postLogin`, `getRefreshCookie` and `expectNoTokens`), one line in `apps/api/CLAUDE.md`, and this plan.
- Unchanged: `tests/auth/register.test.ts`, `tests/setup.ts`, `vitest.config.ts`, `docker-compose.test.yml`.

### Found while tracing, left for later branches

- **Rate limiting** goes in the rate-limit branch (register plan, Open decision 7). Note for that branch: login and register share one budget of 10 requests per 15 minutes per IP (one limiter, keyed by IP only: `rl:auth:<ip>`), and successful logins count too.
- **Malformed JSON** returns 500 on login as well. It's the register plan's G1; the cause is in `error-handler.ts`, so one fix covers every route.
- **Refresh suite:** `refresh-token` returns a smaller `user` than login (no `role`, `createdAt` or `updatedAt`; `findById`, `user-repository.ts:62-74`), and the web caches both in the same entry (`use-login-user.ts:22`, `use-refetch-token.ts:9`).
- **Logout suite:** tokens have no unique ID (`jti`), so two logins of one user within the same second get identical tokens. Logging out, then back in within that second, returns tokens that are already blacklisted.

## Acceptance criteria

### Expected behavior

With the test DB running (`pnpm --filter backend test:db:up`), `pnpm --filter backend test` passes. Every test starts with an empty `users` table and creates the users it needs. The IDs let the review refer to each case.

- **Success (200).** The test creates a user with `createTestUser()`, then logs in with its email and plain password.
  - S1 The body is exactly `{ user, accessToken }`. `user` equals the stored row without `password`: its `id`, `username` and `email`, `role: 'customer'`, `firstName`, `lastName` and `phone` `null`, and `createdAt` and `updatedAt` as the row's ISO strings. It's asserted with `toEqual`, so any extra key fails.
  - S2 No password leak: `user` has no `password` key, and neither the plain password nor the stored hash appears anywhere in the body. This matters more than in register: login reads the hash from the DB and has to remove it itself.
  - S3 `accessToken` verifies with `JWT_ACCESS_SECRET`, using `jsonwebtoken` directly. Its payload holds the user's `id`, `email` and `username`, and `exp - iat` is 900 (15 minutes, from `JWT_ACCESS_EXPIRY` in `testEnv`).
  - S4 A `refreshToken` cookie is set with `HttpOnly`, `SameSite=Lax`, `Path=/`, `Max-Age=604800` and no `Secure`. Its value verifies with `JWT_REFRESH_SECRET` and holds the same `id`, `email` and `username`. Its `exp - iat` is 604800, equal to the cookie's `Max-Age`. The body has no `refreshToken`.
  - S5 Stored values come back: a user created with `role: 'mechanic'` and a first name, last name and phone gets exactly those. In S1 these fields are `null`, so a bug that dropped them would still pass S1.
  - S6 With two users in the table, each one logs in as itself: `user.id` belongs to the user whose email was sent. With one row, a lookup that ignored the email would still pass every other test.
  - S7 A 6-character password, the shortest register accepts, logs in. If login's minimum were ever raised above register's, those users would be locked out.
- **Wrong credentials (401 `{ message: 'Invalid credentials' }`)**
  - U1 An unknown email → 401, even with an existing user's correct password.
  - U2 (`it.each`) An existing email with a wrong password, with the right password in upper case, and with the right password plus a trailing space → 401. Passwords are compared exactly: case matters and nothing is trimmed.
  - U3 An unknown email and a wrong password get identical responses (status and body), so a caller can't tell which emails have accounts. U3 compares the two responses with each other, not with a fixed string.
- **Validation (400 `{ message: 'Validation fails!', errorDetails }`)**
  - V1 An empty body `{}` → exactly two entries: `{ field: 'email', message: 'Invalid email!' }` and one with `field: 'password'`.
  - V2 (`it.each`) An invalid email → `{ field: 'email', message: 'Invalid email!' }`. A 5-character password → `{ field: 'password', message: 'Password must be at least 6 characters long!' }`. A numeric password and a missing password → `field: 'password'`.
  - V3 A non-JSON body (`Content-Type: text/plain`) → 400.
- **No tokens on failure**
  - N1 U1, U2 and V1–V3 each call `expectNoTokens(res)`, which checks that there's no `Set-Cookie` header and no `accessToken` in the body.
- **Journey**
  - J1 Register through `POST /api/auth/register`, then log in with the same email and password → 200 with the same `user.id`. It's the only test that proves login accepts the hash register stores, because every other login test makes its own hash.
- **Known gaps (`it.todo`; fix in a follow-up branch)**
  - G1 Emails are case-insensitive at login: a user stored as `login.user@example.com` can log in as `Login.User@Example.com`. Today that gets 401. The cause (no lowercasing) is the same as the register plan's G3, so both are fixed together.
  - G2 An unknown email takes as long as a wrong password. Today the service returns before bcrypt runs, so an unknown email answers about 20 times faster (≈2 ms against ≈40 ms), and the response time reveals which emails have accounts.
  - G3 A password that matches the stored one only in its first 72 bytes is rejected. Today bcrypt ignores everything after byte 72, so it logs in.

### Failure or edge case

- If register breaks, the login suite shows it in J1 only, because every other login test creates its user without register. Step 6 checks this by breaking register on purpose.
- The `_test` guard, and the `ECONNREFUSED 127.0.0.1:5433` failure when the DB isn't running, work as in the register plan.

### Existing behavior to verify

- The health and register suites still pass. Before the login file: 2 files, 20 passed, 4 todo. After the last step: 3 files, 39 passed, 7 todo. Login adds 19 tests (S1–S7, U1, 3 U2 rows, U3, V1, 4 V2 rows, V3, J1) and 3 todo.
- `pnpm --filter backend typecheck` and `lint` pass.
- No production code changed (see Review scope), so login responses are unchanged.
- (you) In the web app, an existing account logs in, and a wrong password shows "Invalid credentials".

## Implementation steps

Run commands from the repo root. "(you)" marks checks only you can run. The hints for each step are in "Learning notes → Hints per step".

### 1. Branch and baseline

- [ ] Create `feature/be/auth-login-tests` from the base chosen in Open decision 1. Check: `pnpm --filter backend test:db:up`, then `pnpm --filter backend test` → 2 files, 20 passed, 4 todo.

### 2. Helpers

- [ ] `tests/helpers/users.ts` exports `createTestUser(overrides?)`. It inserts one user with `db.insert(users)` and returns `{ user, password }`: the full row and the plain password. Defaults: a fixed username, an `@example.com` email and the password `password123`. `overrides` can set any column, such as `role`. It hashes with `bcrypt.hash(password, env.SALT_ROUNDS)` from the `bcrypt` package, not with the app's `hashPassword`.
- [ ] `tests/helpers/auth.ts` gains three exports:
  - `postLogin(body)` returns `request(app).post('/api/auth/login').send(body)`;
  - `getRefreshCookie(res)` returns `{ header, value }` for the `refreshToken` cookie, and throws if there's none;
  - `expectNoTokens(res)` expects no `Set-Cookie` header and no `accessToken` in the body.

  Check: `typecheck` and `lint` pass.

### 3. Happy path (S1–S7)

- [ ] `tests/auth/login.test.ts` with `beforeEach(resetDatabase)`, `afterAll(closeDatabase)`, one `describe` per group, and S1–S7. Check: all pass. Then, at `auth-service.ts:88`, change `user: noPasswordUser,` to `user,` so the full row is sent: S1 and S2 must fail. Revert.
- Optional: delete the `where` line in `findByEmailWithPassword` (`user-repository.ts:92`). S6 fails while S1 still passes, which shows why S6 needs two users. Revert.

### 4. Wrong credentials (U1–U3)

- [ ] U1–U3, with `it.each` for U2. Check: all pass. Then change the message at `auth-service.ts:74` to `'Wrong password'`: U2 and U3 must fail while U1 still passes. Revert.

### 5. Validation (V1–V3)

- [ ] V1–V3, with `it.each` for V2. Check: all pass, and every test calls `expectNoTokens`.

### 6. Journey (J1)

- [ ] J1 in its own `describe`. Check: it passes. Then change `res.status(201)` to `res.status(200)` at `auth-controller.ts:18`: in `login.test.ts` only J1 fails (the register suite fails too, as expected). Revert.

### 7. Known gaps (G1–G3)

- [ ] `describe('known gaps')` with one `it.todo` per gap. Check: the summary shows 7 todo and 0 failed.

### 8. Docs

- [ ] In `apps/api/CLAUDE.md`, the `../tests/` line names `createTestUser` among the helpers. Check: the line matches the files in `tests/helpers/`.

### Verification (end to end)

1. `pnpm --filter backend test:db:up`
2. `pnpm --filter backend test`: 3 files, 39 passed, 7 todo.
3. `pnpm --filter backend typecheck` and `pnpm --filter backend lint`.
4. `git diff <base>...HEAD -- apps/api/src packages` is empty, and `git status` shows no mutation-check edits left in `apps/api/src`.
5. (you) Start the API and web dev servers. Log in with an existing account, then try a wrong password.
6. `pnpm --filter backend test:db:down`

## Learning notes

A reference for you. It isn't part of the review checklist: `code-reviewer` should judge the checkboxes and acceptance criteria above. The register plan explains the basics; this section covers what's new in the login suite. After each step passes, its final code goes into "Step notes".

### Words you'll meet

| Word | Meaning |
|---|---|
| Arrange | The first part of a test: put the world in the state the test needs. Here: create a user. |
| Factory | A function that builds test data from defaults plus overrides. `buildRegisterPayload` builds a request body; `createTestUser` writes a real row. |
| User enumeration | Finding out which emails have accounts from differences between responses: message, status or timing. |
| Timing attack | Learning a secret from how long a response takes rather than from what it says. |
| Allowlist / denylist | An allowlist names what may pass, and everything else is blocked. A denylist names what must be blocked, and everything else passes. |
| `iat`, `exp` | JWT claims: "issued at" and "expires at", in seconds since 1970. `jsonwebtoken` adds both, so `exp - iat` is the token's lifetime. |
| Mutation check | Breaking the code on purpose to prove that a test notices, then reverting. |
| Journey test | A test that calls several endpoints in order, as a user would: register, then log in. |

### Shape of a login test

```
login test
├─ Arrange: createTestUser() ─────────── insert ──▶ test DB (users)
├─ Act:     postLogin({ email, password })
│             └─ supertest ─▶ app: limiter mock → validateBody → controller → service → repository ──▶ test DB
└─ Assert:  status, body, Set-Cookie header, token claims
```

Validation tests (V1–V3) skip Arrange: the request is rejected before the service runs, so no user is needed.

### Why most tests create the user in the DB, not through register

There are two ways to arrange "a user exists":

| | Through `POST /api/auth/register` | Straight into the DB (`createTestUser`) |
|---|---|---|
| If register breaks | Every login test fails, and the failures point at login | Only J1 fails |
| What you can create | Only what register allows: always `customer`, names always `null` | Any column: `role: 'mechanic'`, names, phone |
| What the test covers | Register and login together | Login alone |

Rule of thumb: a test should fail only when the thing it tests breaks. So the login tests arrange through the DB, and exactly one test (J1) goes through register to prove the two endpoints fit together.

`createTestUser` hashes with the `bcrypt` package itself, not with the app's `hashPassword`. It's the same reason the register tests verify tokens with `jsonwebtoken` and not with `verifyAccessJWT`: a bug in the app's helper can't hide itself.

It returns the plain password because the DB only has the hash, and a hash can't be turned back into the password (that's the point of hashing). The test needs the plain one to log in.

### Why every wrong credential gets the same 401

If the API answered "No account with this email" in one case and "Wrong password" in the other, anyone could try emails one by one and learn who has an account. That's user enumeration. The service throws the same `UnauthorizedError('Invalid credentials')` in both places (`auth-service.ts:65` and `:74`).

Measured on 2026-12-06 with `SALT_ROUNDS=10`:

| Request | Response |
|---|---|
| Unknown email | 401 `{ message: 'Invalid credentials' }`, ≈2 ms |
| Known email, wrong password | 401 `{ message: 'Invalid credentials' }`, ≈40 ms |

The bodies are identical, and U3 locks that in. The times aren't: an unknown email skips bcrypt. That's G2. The usual fix runs `bcrypt.compare` against a fixed dummy hash when no user is found, so both paths cost the same. Each extra salt round doubles bcrypt's time, so the gap grows with `SALT_ROUNDS`. Don't assert times in tests, because they change with every machine and run. The fix branch can spy on `bcrypt.compare` (`vi.spyOn`) and expect one call for an unknown email.

U3 compares the two responses with each other instead of with the string `'Invalid credentials'`. If one message changes later, someone will update U1 or U2 to match, but U3 still fails, because it tests the rule ("you can't tell them apart"), not the current wording.

### Allowlist, denylist, and `toEqual` vs `toMatchObject`

```ts
// register (allowlist): the query names every column to send back
.returning({ id: users.id, username: users.username /* , … */ })

// login (denylist): read every column, then remove the one secret we know about
const { password, ...noPasswordUser } = user;
```

With the denylist, a future secret column (say `resetToken`) would go to the browser on its own. On the test side, S1's exact match catches that:

| Matcher | Passes when the object… | Use it for |
|---|---|---|
| `toMatchObject(expected)` | has at least these keys and values | "these fields are right; I don't care about the rest" |
| `toEqual(expected)` | has exactly these keys and values (order doesn't matter) | contracts where an extra key is a bug |

S1 lists every key. The token changes on every run, so it's `expect.any(String)`. The timestamps come from the row `createTestUser` returned: `user.createdAt.toISOString()`. JSON has no date type, so Express sends a `Date` as its ISO string.

### A test that can't fail isn't testing anything

With one user in the table, a lookup that ignored the email (no `WHERE`) still returns the right user, so S1 passes. S6 puts two users in the table and logs in as each, so that bug has nowhere to hide. The mutation checks in steps 3, 4 and 6 practice the habit: break the code, watch the right test go red, revert. Before you commit, `git diff apps/api/src` must be empty.

### Reading `exp` and `iat`

`jwt.verify` returns `string | JwtPayload`, and `exp` and `iat` are optional on `JwtPayload`. TypeScript makes you check before you subtract, with the same throw-if-missing pattern as the cookie code in `register.test.ts`:

```ts
const decoded = jwt.verify(res.body.accessToken, env.JWT_ACCESS_SECRET);

if (typeof decoded === 'string' || decoded.exp === undefined || decoded.iat === undefined) {
    throw new Error('The access token has no exp or iat');
}

expect(decoded.exp - decoded.iat).toBe(15 * 60); // JWT_ACCESS_EXPIRY is '15m' in testEnv
```

S4 compares the refresh token's lifetime with the cookie's `Max-Age` because the two are set in different places (`JWT_REFRESH_EXPIRY` and `cookie.ts`), and nothing else keeps them in step.

### bcrypt reads only 72 bytes (G3)

bcrypt uses at most 72 bytes of a password, and the `bcrypt` package silently ignores the rest. Verified with bcrypt 6.0.0:

```ts
const hash = await bcrypt.hash('a'.repeat(72) + 'X', 10);
await bcrypt.compare('a'.repeat(72) + 'Y', hash); // true
```

Only passwords longer than 72 bytes are affected, and an attacker still needs the first 72, so the risk is low. The usual fix is a maximum length in the shared schemas. Count bytes, not characters: `'š'.length` is 1, but `new TextEncoder().encode('š').length` is 2.

### Hints per step

#### Step 2: helpers

`tests/helpers/users.ts`. The shape, with one gap for you to fill:

```ts
import bcrypt from 'bcrypt';
import { db } from '@/db/db.js';
import { users, type NewUser } from '@/db/schema.js';
import { env } from '@/env.js';

// overrides.password is the PLAIN password; this helper hashes it.
export const createTestUser = async (overrides: Partial<NewUser> = {}) => {
    const { password = 'password123', ...fields } = overrides;

    const [user] = await db
        .insert(users)
        .values({
            username: 'login-user',
            email: 'login.user@example.com',
            ...fields, // overrides replace the defaults above
            password: await bcrypt.hash(password, env.SALT_ROUNDS)
        })
        .returning(); // no argument: every column

    // gap: `user` is `User | undefined` (noUncheckedIndexedAccess). Throw a clear error if it's missing.

    return { user, password };
};
```

- `const { password = 'password123', ...fields } = overrides` does two things: it takes out the plain password (with a default), and it leaves every other override in `fields`.
- `env.SALT_ROUNDS` is 10 in tests, the lowest `env.ts` allows, so hashing stays fast.
- `.returning()` with no argument gives back every column, including the `id` and timestamps that S1 compares with.

`tests/helpers/auth.ts` additions. Change the supertest import to `import request, { type Response } from 'supertest';` and add `import { expect } from 'vitest';`:

```ts
export const postLogin = (body: object) => {
    return request(app).post('/api/auth/login').send(body);
};

export const getRefreshCookie = (res: Response) => {
    const cookies = res.get('Set-Cookie') ?? [];
    const header = cookies.find((cookie) => cookie.startsWith('refreshToken='));
    // no header → throw
    // value = the text between 'refreshToken=' and the first ';':
    //   header.split(';')[0]?.slice('refreshToken='.length)
    // empty value → throw
    return { header, value };
};

export const expectNoTokens = (res: Response) => {
    expect(res.get('Set-Cookie'), 'a failed login must not set a cookie').toBeUndefined();
    // and: the body has no accessToken (not.toHaveProperty)
};
```

- `Response` is the type of `await postLogin(...)`.
- The second argument of `expect(value, message)` is printed when the check fails, so the output says why the rule matters.
- An assertion helper keeps one rule (N1) in one place. If the rule changes, you change one function.
- `getRefreshCookie` replaces about 25 lines of cookie parsing. `register.test.ts` keeps its own copy, because changing it isn't part of this branch.

#### Step 3: happy path

A worked example, S1. Write S2–S7 the same way.

```ts
describe('POST /api/auth/login', () => {
    beforeEach(resetDatabase);
    afterAll(closeDatabase);

    describe('success (200)', () => {
        it('returns the stored user and an access token', async () => {
            // Arrange
            const { user, password } = await createTestUser();

            // Act
            const res = await postLogin({ email: user.email, password });

            // Assert
            expect(res.status, JSON.stringify(res.body)).toBe(200);
            expect(res.body).toEqual({
                user: {
                    id: user.id,
                    username: user.username,
                    email: user.email,
                    role: 'customer',
                    firstName: null,
                    lastName: null,
                    phone: null,
                    createdAt: user.createdAt.toISOString(),
                    updatedAt: user.updatedAt.toISOString()
                },
                accessToken: expect.any(String)
            });
        });
    });
});
```

- S2: like register's S2. The row you got back holds the real hash, so you can check for it exactly: `expect(bodyAsString).not.toContain(user.password)`.
- S4: `const { header, value } = getRefreshCookie(res);`, then register's flag checks on `header` and the lifetime check on `value`.
- S5: `createTestUser({ role: 'mechanic', firstName: 'Mila', lastName: 'Test', phone: '555-0100' })`. Made-up values only.
- S6: the second user needs its own `username` and `email` (both columns are unique) and its own password. Log in as each and compare ids.
- S7: `createTestUser({ password: '123456' })`.

#### Step 4: wrong credentials

U2 as a table. Create the user with an explicit password, so the rows visibly relate to it:

```ts
it.each([
    ['a wrong password', 'wrong-password'],
    ['the right password in upper case', 'PASSWORD123'],
    ['the right password plus a trailing space', 'password123 ']
])('returns 401 for %s', async (_label, attempt) => {
    const { user } = await createTestUser({ password: 'password123' });

    const res = await postLogin({ email: user.email, password: attempt });

    expect(res.status, JSON.stringify(res.body)).toBe(401);
    expect(res.body).toEqual({ message: 'Invalid credentials' });
    expectNoTokens(res);
});
```

U3 sends two requests in one test and compares them:

```ts
expect(wrongPassword.status).toBe(unknownEmail.status);
expect(wrongPassword.body).toEqual(unknownEmail.body);
```

#### Step 5: validation

The same pattern as register's V1–V3, with three differences: login has two fields instead of three, there's no `db.$count` check (login writes nothing), and every test calls `expectNoTokens(res)`. Login has no payload builder, so write the bodies out: `{ email: 'test.user@example.com' }` is the "missing password" case.

#### Step 6: journey

```ts
const payload = buildRegisterPayload();
const registerRes = await postRegister(payload);
expect(registerRes.status, JSON.stringify(registerRes.body)).toBe(201);
// then log in with payload.email and payload.password,
// and compare the login's user.id with registerRes.body.user.id
```

Assert the register status first. If register breaks, J1 then fails with a clear "expected 201" instead of a confusing 401 from the login.

#### Step 7: known gaps

```ts
describe('known gaps', () => {
    it.todo('treats the email as case-insensitive');
    it.todo('takes as long for an unknown email as for a wrong password');
    it.todo('rejects a password that matches the stored one only in its first 72 bytes');
});
```

### Step notes

Filled in after each step passes its check: the final code and anything that went wrong. Nothing yet.

### Mistakes caught so far

None yet.

## Tips for the login suite

The general tips are in the register plan ("Tips for your first tests"). For login:

- Create users inside each test. A user created in `beforeAll` is deleted by `beforeEach(resetDatabase)` before the first test runs. If several tests share a user, create it in a `beforeEach` written after the reset; hooks run in the order they're written.
- Log in with the plain `password` that `createTestUser` returns, never with `user.password`, which is the hash.
- In a failure test, the important part is what's missing: no cookie and no token. `expectNoTokens(res)` checks both.
- Use made-up data only: `@example.com` emails, invented names, `555-01xx` phone numbers.

| You see | Usual cause |
|---|---|
| 401 in a success test | The test sent `user.password` (the hash) instead of the plain `password`, or the user was created in `beforeAll` and the reset deleted it |
| `duplicate key value violates unique constraint "users_email_unique"` (or `users_username_unique`) | Two `createTestUser()` calls with the defaults in one test. Give the second its own `email` and `username` |
| S1 fails on `createdAt`: expected a `Date`, received a string | The expected object has `user.createdAt`. Use `user.createdAt.toISOString()` |
| `Property 'exp' does not exist on type 'string \| JwtPayload'` | Check `typeof decoded === 'string'` first (see "Reading `exp` and `iat`") |
| `'user' is possibly 'undefined'` | `const [user] = …` may be empty under `noUncheckedIndexedAccess`. Throw if `!user` |
| `expectNoTokens` fails: `Set-Cookie` is an array | The request succeeded. Check the body the test sent |
| A test still passes during a mutation check | It doesn't test what you think. Read its assertions again |

## Open decision

1. **Branch base.** The login tests need the register branch's setup, which isn't in `main` yet: on 2026-12-06 `feature/be/auth-register-tests` is 11 commits ahead of `main` and pushed. Options:
   - a. Merge the register branch first, then create `feature/be/auth-login-tests` from `main`. The review diff then holds only the login work. **Recommended.**
   - b. Create the branch from `feature/be/auth-register-tests` now, review it against that branch (`git diff feature/be/auth-register-tests...HEAD`), and rebase onto `main` after register merges.
2. **Gaps G1–G3.** Record all three as `it.todo` here and fix them test-first in a follow-up branch, as with register (register plan, Open decision 4)? G1's fix belongs with the register plan's G3. G3 is low risk, so it can be dropped if you'd rather keep the list short. **Recommended:** record all three.
