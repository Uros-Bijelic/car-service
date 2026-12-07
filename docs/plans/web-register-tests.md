# Register page tests (Vitest + React Testing Library)

## Goal

The web app has no tests (`apps/web/CLAUDE.md`: "No test suite"). This branch adds its first suite, for the Register page. The component tests render the real Register page in jsdom, type and click like a user with user-event, and answer API calls with MSW. Nothing talks to the real API.

- You learn frontend testing on a real page. The suite locks in what the Register page does today: the form, client-side validation, the request it sends, the pending state, the toasts, and where the user ends up.
- The first real test fails for a real reason: `RHFInput` doesn't link its label to its input, so neither screen readers nor Testing Library can find the fields by name. Fixing that is this branch's only production change (Open decision 2).
- Known gaps are recorded as `it.todo`; this branch doesn't fix them.
- This branch builds the web test setup (jsdom, MSW, the render helper, the resets, the label fix). `docs/plans/web-login-tests.md` describes the same setup for the Login page. This branch goes first, and the login page branch reuses its setup (Open decision 1).

How we work (learning mode), as in the other plans: for each step Claude gives a hint first and waits. You write the code. Claude runs the step's check and reviews the code, then the box is ticked. The hints are in "Learning notes → Hints per step". Where a setup file is identical to the login page plan, the hint points to that plan's code instead of copying it.

Every behavior, error message and test count in this plan was checked on 2026-12-06 in a throwaway copy of `apps/web` outside the repo, with the versions listed in `web-login-tests.md` ("Hints per step → Step 2").

## Current flow

### Render and submit path

1. `apps/web/src/router/Router.tsx:24-35`: `/register` renders `Register` inside `PublicRoute`, which sends a signed-in user to `/` (`PublicRoute.tsx:12-14`).
2. `src/pages/Register.tsx:11-18`: `useForm` with `zodResolver(registerSchema)` and empty defaults. The schema comes from `@packages/types/auth` (line 7), the same object the API validates with (`apps/api/src/routes/auth-routes.ts:12`). react-hook-form validates on submit, then re-validates a field on every change.
3. `packages/types/auth.ts:3-7`: `username` is `z.string().min(3, 'Username must be at least 3 characters long')`, with no `!` unlike the other two messages. `email` is `z.email('Invalid email!')`, `password` is `z.string().min(6, 'Password must be at least 6 characters long!')`. No trimming, no maximum lengths.
4. `Register.tsx:33-36`: the `<form>` has no `noValidate`, and the email input has `type="email"` (lines 42-47). The browser's own email check runs before `handleSubmit`, as on the Login page.
5. `src/components/RHFComponents/RHFInput.tsx:18-28`: the label (line 19) has no `htmlFor` and the input has no `id`, so they aren't linked. The input gets `aria-invalid`. `FieldError` renders `role="alert"` (`src/components/ui/field.tsx:215`).
6. `src/features/auth/hooks/use-register-user.ts:13-29`: the mutation calls `apiFetch(authApi.register, { method: 'POST', body: JSON.stringify(data) })`.
   - On success (lines 20-25): `setAccessToken`, then `queryClient.setQueryData(authQueryKeys.refresh, data)` on the module-level client, then the toast "Account created successfully!", then `navigate('/')`.
   - On error (lines 26-28): `toast.error(error.message)`.
7. `src/lib/apiFetch.ts`:
   - `:12`: the base URL is `import.meta.env.VITE_BASE_API_URL`, from the git-ignored `.env`.
   - `:14-28`: `fetch` with `Content-Type: application/json` and `credentials: 'include'`.
   - `:30-38`: `parseError` throws the body's `message`, else its `error`, else "Something went wrong!" (also when the body isn't JSON).
   - `:50-54`: a 401 from register is never retried through `/api/auth/refresh-token`. Register never answers 401, so this suite can't reach that branch (see "Why E1 has no refresh check").
   - A network failure rejects `fetch` itself, and that raw error message reaches the toast.
8. `Register.tsx:62-74`: while the mutation is pending, the button is disabled and shows `LoadingSpinner variant="button"`: a `status` named "Loading" plus a hidden "Loading" text.
9. `Register.tsx:55-60`: the link "Have an account? Go to Login page." opens `/login`.
10. Toasts come from sonner's `Toaster` (`src/providers/Providers.tsx:20`). After register, `AuthProvider.tsx:11-13` reads the user from the `authQueryKeys.refresh` cache, and the route guards read it through `useAuth()`.

### How Register differs from Login

| | Login page | Register page |
|---|---|---|
| Fields | Email, Password | Username, Email, Password |
| Schema | Local copy in `features/auth/auth-schemas.ts` | Shared `@packages/types/auth`, the object the API validates with |
| Focus after an empty submit | Email | Username |
| Success | 200, toast "You have logged in successfully" | 201, toast "Account created successfully!" |
| Typical failure | 401 `Invalid credentials` | 409 `Account already exists` |
| Can a failure reach the refresh branch? | Yes, a 401 would without `isAuthMutation` | No, register never answers 401 |
| Link | to `/register` | to `/login` |

Everything else is shared code: `RHFInput`, `apiFetch`, the toasts, the pending button and the redirect after success. That's why both pages fail the same way before the label fix, and why the bounce after login (login plan G3) happens after register too (G5 here).

### What makes testing harder today

The same blockers as on the Login page. `web-login-tests.md` → "What makes testing harder today" explains each one. On this page:

- Node has no DOM, so components need jsdom and a Vitest config for it.
- The labels aren't linked. Verified: `getByRole('textbox', { name: 'Username' })` throws `Unable to find an accessible element with the role "textbox" and name "Username"`.
- The access token (`apiFetch.ts:6`) and `queryClient` (`lib/query-client.ts:3`) live in modules, so tests in one file share them.
- The API URL comes from your `.env`; tests need a fixed, fake URL.
- jsdom has no `window.matchMedia`. Verified: the first render crashes with `TypeError: window.matchMedia is not a function`, thrown from sonner.
- Rendering the whole app loads two copies of `react-router`, so J1 needs `resolve.conditions` in `vite.config.ts`.

### What the API sends back

The MSW handlers copy these shapes. They come from the API register suite (`docs/plans/auth-register-tests.md`) and the API code:

| Case | Status and body | Source |
|---|---|---|
| Account created | 201 `{ user, accessToken }`, `user` with nine keys | API plan S1 |
| Email or username taken | 409 `{ message: 'Account already exists' }` | `apps/api/src/services/auth-service.ts:28-36`, API plan C1–C2 |
| Two identical requests at once | 409 `{ message: 'Resource already exists' }` for the second | `error-handler.ts:19`, API plan C3 |
| Username over 50 characters | 422 `{ message: 'Value exceeds maximum length' }` | `error-handler.ts:59-62`, API plan G2 |
| Rate limited (10 per 15 minutes, shared with login) | 429 `{ error: 'Too many login attempts. Please wait 15 minutes.' }` | `rate-limiter.ts:22` |
| Unexpected server error | 500 `{ message: 'Internal server error' }` | `error-handler.ts:113-115` |
| Server-side validation | 400 `{ message: 'Validation fails!', errorDetails }` | Only if the page's rules and the API's ever differ |
| No refresh cookie (J1) | `refresh-token`: 401 `{ message: 'Refresh token is missing' }` | `auth-service.ts:96` |

### Callers and tests

- `RHFInput` is used by `Register.tsx` (3 fields) and `Login.tsx` (2 fields). The label fix changes both pages in the same way.
- `useRegisterUser` is used only by `Register.tsx`.
- The API side of register is locked in by `apps/api/tests/auth/register.test.ts`. `apps/web` has no tests.

### Review scope

Branch `feature/fe/registers-test`, base `main` (which already has the API register suite and Vitest in `pnpm-lock.yaml`).

- Production code: only `src/components/RHFComponents/RHFInput.tsx` (the label is linked to the input). `git diff main...HEAD -- apps/web/src packages` shows only that file.
- Changed: `apps/web/package.json` (scripts and seven dev dependencies), `pnpm-lock.yaml`, `apps/web/vite.config.ts` (a `test` block and `resolve.conditions`), `apps/web/tsconfig.app.json` (`include`), `apps/web/CLAUDE.md`, and this plan.
- New: `apps/web/tests/` with `setup.ts`, `msw/server.ts`, `fixtures/auth.ts`, `helpers/render.tsx`, `smoke.test.tsx`, `pages/register.test.tsx` and `journeys/register-journey.test.tsx`.
- Unchanged: `apps/api`, `packages`, and `docs/plans/web-login-tests.md` (it's updated when the login page branch starts; Open decision 1).

### Found while tracing, left for later branches

- **Two `RegisterSchema` types.** The page imports the type from `@packages/types/auth`, but `use-register-user.ts:5` imports it from the local copy in `features/auth/auth-schemas.ts`. They're identical today. Root `CLAUDE.md` says not to duplicate schemas; the login plan found the same copy for `loginSchema`.
- **Password managers.** `RHFInput` sets `autoComplete="off"` on every input. A sign-up password field should have `autoComplete="new-password"`, so password managers offer to generate and save a password. A page can already override it, because `{...rest}` comes after.
- **The 429 says "login".** The API's register and login share one limiter and one message, so a rate-limited register shows "Too many login attempts. Please wait 15 minutes." That belongs to the rate-limit branch.
- **The pending button's name** is `LoadingLoadingRegister` (checked): the spinner's `aria-label` and the hidden text both count. The fix belongs in `LoadingSpinner`'s button variant, as noted in the login plan.
- **Errors aren't tied to their field** (no `aria-describedby`), as on the Login page.
- **The `User` type** has 7 of the 9 keys the API sends (no `role`, no `phone`). The fixtures copy the API's response, not this type.

## Acceptance criteria

### Expected behavior

`pnpm --filter frontend test` passes without the API, Docker or a network. MSW answers every request. Each test starts with an empty page, no MSW handlers, no access token and an empty query cache. The IDs let the review refer to each case.

- **Smoke**
  - H1 `LoadingSpinner` renders an element with role `status` and name "Loading". It proves that jsdom, Testing Library, the jest-dom matchers, the `@/` alias and the React Compiler transform work together.
- **Render**
  - R1 The page shows the heading "Register", text boxes named "Username" and "Email", a field named "Password" with `type="password"`, and an enabled "Register" button. The fields are found by their labels.
  - R2 Clicking "Have an account? Go to Login page." opens `/login`.
- **Validation (nothing is sent)**
  - V1 Submitting the empty form shows exactly three alerts: "Username must be at least 3 characters long", "Invalid email!" and "Password must be at least 6 characters long!". All three fields have `aria-invalid="true"`, focus moves to Username, and no request is sent.
  - V2 (`it.each`) One bad field, with the other two valid, shows exactly one alert with that field's message and sends no request: a 2-character username (`ab`); `user@localhost`, which passes the browser's email check but fails Zod's; a 5-character password (`12345`).
  - V3 After V1's errors, typing a valid username removes its message and sets its `aria-invalid` to `"false"`. The email and password messages stay.
  - V4 An address the browser rejects (`not-an-email`) is never sent. The field is invalid; after the user corrects it and submits again, exactly one request goes out, with the corrected address. Today the browser stops the bad address before Zod runs, so "Invalid email!" doesn't appear (G1).
- **Success (201).** The register handler answers 201 with `buildAuthResponse()`.
  - S1 Exactly one `POST http://api.test/api/auth/register`, with `Content-Type: application/json` and the JSON body exactly `{ username, email, password }`.
  - S2 The user lands on `/` (a stub page) and sees "Account created successfully!".
  - S3 The access token stays in memory only: `getAccessToken()` returns it, and neither `localStorage` nor `sessionStorage` contains it.
  - S4 Pressing Enter in the password field submits the form: one request, then `/`.
  - S5 The shortest values the API accepts are sent unchanged: a 3-character username (`abc`) and a 6-character password (`123456`). If the page's rules ever became stricter than the API's, these people couldn't sign up.
- **Pending**
  - P1 While the response is held back, the button is disabled and contains a `status` named "Loading". Another click and another Enter send nothing. Once the response arrives, exactly one request was made and the user is on `/`.
- **Errors (the user stays on the register page)**
  - E1 409 `{ message: 'Account already exists' }` → the toast "Account already exists". The "Register" heading is still there, all three fields keep what was typed, the button is enabled again, and `getAccessToken()` is `null`.
  - E2 (`it.each`) The toast shows the right text:
    - 429 `{ error: 'Too many login attempts. Please wait 15 minutes.' }` → that text;
    - 422 `{ message: 'Value exceeds maximum length' }` → that text;
    - 500 with a plain-text body → "Something went wrong!".
  - E3 Recovering from a 409: the first email is taken, the user changes only the email and submits again, gets 201 and lands on `/`. Two requests were sent: the first with the taken email, the second with the new one.
- **Journey**
  - J1 The whole app (`<AppProviders />` with the real routes, guards and `AuthProvider`). The visitor starts at `/`, `refresh-token` answers 401, and the guard sends them to `/login`. They follow "Don't have an account? Register now." to `/register`, create an account and end on `/` with the "Home Page" heading and the "Open menu" button. It's the only test that proves the route guards see the user that register stores.
- **Known gaps (`it.todo`; fix in a follow-up branch)**
  - G1 An address the browser rejects shows the app's "Invalid email!" under the field. Today the browser shows its own bubble, because `noValidate` is missing. Same as login plan G1; one change per page fixes it.
  - G2 A network failure shows a friendly message. Today the toast shows the raw `fetch` error: "fetch failed" in tests, "Failed to fetch" in Chrome. Same as login plan G2; the fix is in `apiFetch`.
  - G3 A username of only spaces is rejected before it's sent. Today `'   '` passes `min(3)`, is sent, and the API creates the account (API plan G4). Adding `.trim()` in the shared schema fixes both sides.
  - G4 A username over 50 characters gets a field error before it's sent. Today it's sent, the API answers 422, and the toast says "Value exceeds maximum length" without naming the field (API plan G2). Adding `.max(50)` in the shared schema (and `.max(255)` for the email) fixes both sides.
  - G5 After register, the user never passes through `/login`. Today it sometimes goes `/` → `/login` → `/` (3 of 12 runs in jsdom), the same race as login plan G3. See "The bounce after register (G5)".

### Failure or edge case

- A request without a handler never reaches a server. MSW blocks it and prints `[MSW] Error: intercepted a request without a matching request handler`, and `api.test` isn't a real host (`.test` is a reserved domain). The app then shows the toast "fetch failed", and the test fails at its next assertion.
- The tests never use the URL in your `.env`, because `test.env` in `vite.config.ts` overrides it.

### Existing behavior to verify

- `pnpm --filter frontend build` and `pnpm --filter frontend lint` pass. `build` now type-checks `tests/` too.
- The config change doesn't change the production bundle: after step 2, `ls apps/web/dist/assets` prints the same file names as in step 1. (Checked in the copy: every built file was byte-identical.)
- The only visible change is in forms: on `/register` and `/login`, clicking a label puts the cursor in its field.
- (you) In the browser, a new account can be registered, the same email a second time shows "Account already exists", and logging in still works.

## Implementation steps

Run commands from the repo root. "(you)" marks checks only you can run. The hints for each step are in "Learning notes → Hints per step".

### 1. Branch and baseline

- [x] Work on `feature/fe/registers-test`, already created from `main`. Check: `pnpm --filter frontend build` and `pnpm --filter frontend lint` pass. Save the output of `ls apps/web/dist/assets` for step 2.

### 2. Install and configure Vitest

- [x] `pnpm --filter frontend add -D vitest jsdom @testing-library/react @testing-library/dom @testing-library/user-event @testing-library/jest-dom msw`. Add the scripts `"test": "vitest run"` and `"test:watch": "vitest"`. Check: `pnpm --filter frontend exec vitest --version` prints 5.x.
- [x] In `apps/web/vite.config.ts`:
  - import `defineConfig` from `vitest/config` instead of `vite`;
  - add a `test` block: `environment: 'jsdom'`, `include: ['tests/**/*.test.{ts,tsx}']`, `setupFiles: ['tests/setup.ts']` and `env: { VITE_BASE_API_URL: 'http://api.test' }`;
  - add `conditions: [...defaultClientConditions]` (imported from `vite`) to `resolve`. J1 needs it.

  Add `"tests"` to `include` in `tsconfig.app.json`. Check: `build` and `lint` pass, and `ls apps/web/dist/assets` prints the same names as in step 1.

### 3. Setup file and smoke test (H1)

- [x] `tests/setup.ts` imports `@testing-library/jest-dom/vitest` and calls `cleanup()` in `afterEach`. `tests/smoke.test.tsx` holds H1. Check: `pnpm --filter frontend test` → 1 file, 1 passed. Then change `'Loading'` to `'Loadin'` in the test, read the failure and revert.

### 4. Render helper, the label fix, R1–R2

- [x] `tests/helpers/render.tsx` exports `renderRegisterPage()`. It renders the real `Register` at `/register` in a memory router, with stub pages at `/` and `/login`, inside the app's `queryClient`, next to the app's `Toaster`. It returns `{ user }` from `userEvent.setup()`.
- [x] `tests/pages/register.test.tsx` with R1. Run it before you touch `RHFInput`. It fails twice, in this order:
  1. `TypeError: window.matchMedia is not a function`: add the `matchMedia` stub to `tests/setup.ts`.
  2. `Unable to find an accessible element with the role "textbox" and name "Username"`: this one is the real bug.
- [x] Fix `RHFInput` (Open decision 2) in its own commit: give the input an id from `useId()` and the label a matching `htmlFor`; a caller's own `id` wins. Then add R2. Check: 2 files, 3 passed. (you) On `/register` and `/login`, clicking a label puts the cursor in its field.

### 5. MSW and validation (V1–V4)

- [ ] `tests/msw/server.ts` exports `server = setupServer()`, with no handlers. `tests/setup.ts` starts it in `beforeAll` with `{ onUnhandledFrame: 'error' }`, calls `server.resetHandlers()` in `afterEach` and `server.close()` in `afterAll`. `tests/fixtures/auth.ts` exports `REGISTER_URL`, `REFRESH_URL` and `buildAuthResponse()`.
- [ ] V1–V4, with `it.each` for V2. V1 and V2 register a handler made with `vi.fn` and expect it not to be called. Check: 2 files, 9 passed.
- Optional: add `noValidate` to the `<form>` in `Register.tsx`. V4 still passes, because Zod now blocks the address instead. Revert.

### 6. Success (S1–S5)

- [ ] `tests/setup.ts` also resets app state in `afterEach`: `setAccessToken(null)` and `queryClient.clear()`. Then write S1–S5. Check: 14 passed. Then delete `setAccessToken(data.accessToken);` in `use-register-user.ts`: only S3 fails. Revert.
- Optional: in `packages/types/auth.ts`, change the username's `min(3,` to `min(4,`: only S5 fails. Revert at once, because the API validates with the same schema.

### 7. Pending (P1)

- [ ] P1, with a handler that waits for a promise the test resolves. Check: 15 passed. Then delete `disabled={isPending}` from the button in `Register.tsx`: P1 fails. Revert.

### 8. Errors (E1–E3)

- [ ] E1, E2 with `it.each`, and E3. Check: 20 passed. Then delete the `onError` handler in `use-register-user.ts`: E1, the three E2 rows and E3 fail (5 tests). Revert.

### 9. Journey (J1)

- [ ] `tests/journeys/register-journey.test.tsx` with J1. Check: 3 files, 21 passed, in five runs in a row. Then delete the `conditions` line from `vite.config.ts`: J1 fails, and `<Navigate> may be used only in the context of a <Router> component.` is printed. Revert.

### 10. Known gaps (G1–G5)

- [ ] A `describe('known gaps')` with one `it.todo` each for G1–G4 in `register.test.tsx`, and for G5 in the journey file. Check: 21 passed, 5 todo, 0 failed.

### 11. Docs

- [ ] Update `apps/web/CLAUDE.md`:
  - Commands: add `pnpm test` and `pnpm test:watch`.
  - Replace "No test suite. A web change is done when `pnpm build` and `pnpm lint` pass" with: done when `build`, `lint` and `test` pass. Keep the manual check.
  - Layout: add `../tests/` (outside `src/`). Vitest + Testing Library in jsdom; MSW answers every API call; `setup.ts` holds jest-dom, the `matchMedia` stub, the MSW server and the resets; `helpers/` and `fixtures/` hold the render helper and the API response builders.

  Check: every command the file names exists in `apps/web/package.json`.

### Verification (end to end)

1. `pnpm --filter frontend test`: 3 files, 21 passed, 5 todo.
2. `pnpm --filter frontend build` and `pnpm --filter frontend lint`.
3. `git diff main...HEAD -- apps/web/src packages` shows only `RHFInput.tsx`, and `git status` shows no mutation-check edits left in `apps/web/src` or `packages`.
4. (you) Start the API and web dev servers. Register a new account with made-up data, try the same email again, log in with the new account, and click each label on `/register` and `/login`.

## Learning notes

A reference for you. It isn't part of the review checklist: `code-reviewer` should judge the checkboxes and acceptance criteria above. The frontend basics are explained in `web-login-tests.md` → "Learning notes"; the table below says where. This section covers what's specific to the Register page. After each step passes, its final code goes into "Step notes".

### Where to read about each idea

All sections are in `web-login-tests.md` → "Learning notes".

| Idea | Section | Used in step |
|---|---|---|
| DOM, jsdom, RTL, user-event, role, accessible name, MSW, stub, flaky test | "Words you'll meet" | all |
| How page tests differ from the API tests | "How these tests differ from the API tests" | all |
| `getBy`, `queryBy`, `findBy`, and which query to prefer | "Finding elements the way users do" | 4–10 |
| Why a missing label is a bug, not a test problem | "Why the label fix comes first (step 4)" | 4 |
| `user.type` instead of `fireEvent` | "user-event, not fireEvent" | 4–9 |
| `findBy`, `waitFor`, proving that nothing happened | "Waiting for things that happen later" | 5–9 |
| MSW instead of mocking the hook or stubbing `fetch` | "Why MSW answers at the network" | 5–9 |
| `type="email"` and the browser's own check | "The browser checks the email before Zod" | 5 (V2, V4) |
| The token and `queryClient` shared between tests | "State that outlives a test" | 6 |
| `resolve.conditions` and the two copies of `react-router` | "Why the journey needs `resolve.conditions`" | 2, 9 |
| The race after login | "A flaky test that found a bug (G3)" | 9 (G5) |

### Shape of a register test

```
register page test
├─ Arrange: server.use(http.post(REGISTER_URL, …))    what the "API" will answer
│           renderRegisterPage()                        Register in a memory router, in jsdom
├─ Act:     fillAndSubmit(user, { username: 'ab' })    types the three fields, clicks Register
│             └─ react-hook-form + registerSchema → useRegisterUser → apiFetch → fetch ──▶ MSW handler
└─ Assert:  what's on screen (alerts, toast, next page) and what was sent (spy calls, saved bodies)
```

### One schema, two places

`Register.tsx` validates with the same `registerSchema` object as the API's `validateBody`. That changes what some tests mean:

- The messages in V1 and V2 are the API's messages too. The API register suite's V2 asserts them on the server side.
- S5 checks the shortest values from the page's side: `abc` and `123456` reach the network. The API register suite's S7 checks that the API accepts them. Together they show that someone with the shortest allowed values can sign up.
- G3 and G4 are the API plan's G4 and G2 seen from the browser. One change in `packages/types/auth.ts` fixes both sides, and the `it.todo` in both suites become real tests then.
- The optional mutation check in step 6 (`min(4,`) shows the coupling: one line in `packages/` changes the page and the API at once.

The Login page uses a local copy of `loginSchema` instead (login plan, "Found while tracing").

### Three fields: focus and counting alerts

- On an empty submit, react-hook-form focuses the first invalid field, in the order the fields were registered. Here that's Username.
- V1 counts the alerts (`getAllByRole('alert')` has length 3) and V2 expects exactly one. Counting proves there's no extra message. A bug that checked the wrong field, or two fields against one rule, would show up as a wrong count.
- Each V2 row breaks one field and keeps the other two valid. That's what makes "exactly one alert" meaningful.

### A form helper with defaults and overrides

Every test types the same three fields. A helper at the top of `register.test.tsx` keeps each test short and shows what it's about:

```ts
type RegisterBody = { username: string; email: string; password: string };

const fillAndSubmit = async (user: UserEvent, overrides: Partial<RegisterBody> = {}) => {
    const values = {
        username: 'test-user',
        email: 'test.user@example.com',
        password: 'password123',
        ...overrides // an override replaces its default
    };
    const form = getForm();

    await user.type(form.username, values.username);
    await user.type(form.email, values.email);
    await user.type(form.password, values.password);
    await user.click(form.submit);

    return form;
};
```

- It's the same idea as `buildRegisterPayload(overrides)` in the API register tests and `createTestUser(overrides)` in the API login plan: the defaults make a valid case, and each test changes only what it's about. `fillAndSubmit(user, { email: 'user@localhost' })` reads as "everything valid except the email".
- `Partial<RegisterBody>` makes every key optional, so a row can override one field or none.
- It returns the elements, so a test can check them afterwards (`form.email`, `form.submit`).

### Why E1 has no refresh check

The login page's E1 has a spy on the refresh handler, because a 401 is exactly when `apiFetch` would try a refresh, and `isAuthMutation` (`apiFetch.ts:50-52`) is what stops it. The register endpoint answers 201, 400, 409, 422, 429 or 500, never 401. For those statuses the refresh branch can't run, so a refresh spy could never fail. A check that can't fail isn't testing anything (API login plan, "A test that can't fail isn't testing anything"). Whether `isAuthMutation` covers register belongs in a later `apiFetch` suite, which can send a 401 to any URL.

### Why the 409 can't point at a field

The API sends the same "Account already exists" for a taken email and a taken username (API plan C2), so nobody can try emails one by one and learn who has an account. The page therefore can't say which field to change; a toast is the right place for the message. That's not a gap. E3 checks what matters instead: after the 409 the user can change a value and try again without retyping everything.

### A handler that answers differently per request (E3)

A handler is an ordinary function, so it can read the body and decide. Here it acts like a tiny API that already has one user:

```ts
const emails: string[] = [];
server.use(
    http.post(REGISTER_URL, async ({ request }) => {
        const body = (await request.json()) as RegisterBody;
        emails.push(body.email);

        if (body.email === 'taken@example.com') {
            return HttpResponse.json({ message: 'Account already exists' }, { status: 409 });
        }

        return HttpResponse.json(buildAuthResponse(), { status: 201 });
    })
);
```

- Wait for the 409 toast before you change the email. Until the first response arrives, the button is disabled, and user-event ignores clicks on a disabled button.
- `emails` proves both requests were sent and the second carried the new address. The test doesn't retype the username and password, so a second request that succeeds also proves the form kept them.
- The handler reads the body at once, so it doesn't need `request.clone()`. S1 saves the request and reads it later, so it clones (see the hints for step 6).

### The bounce after register (G5)

`useRegisterUser` updates the cache, then calls `navigate('/')`, exactly like `useLoginUser`. A throwaway test that recorded every navigation of the app's router (`router.subscribe((state) => log.push(`${state.historyAction} ${state.location.pathname}`))`) showed, after the click on Register, in 12 runs:

```
9 runs:  PUSH /   REPLACE /
3 runs:  PUSH /   REPLACE /login   REPLACE /
```

- `PUSH /` is `navigate('/')` in the hook.
- In the 9 good runs, `REPLACE /` comes from `PublicRoute`: it still showed `/register`, saw the user and redirected to `/` too. Harmless, because it's the same place.
- In the 3 bad runs, `ProtectedRoute` rendered `/` before the cache update reached it, saw `user = null` and sent the user to `/login`. A moment later `PublicRoute` saw the user and sent them back. Home and the header mount twice.

The cause is the timing difference explained in the login plan's "A flaky test that found a bug (G3)". J1 waits for the final screen inside one `waitFor`, so it passes whichever way the race goes: 10 full runs in a row passed in the copy. One fix in the follow-up branch covers both hooks.

`router.subscribe` is a useful debugging tool in general: when a test lands somewhere unexpected, it tells you every stop along the way.

### Hints per step

#### Step 2: install and configure

Identical to the login page plan: `web-login-tests.md` → "Hints per step" → "Step 2". The package table, the versions and the whole `vite.config.ts` are there, and nothing in them is login-specific.

#### Step 3: setup file and smoke test

Identical: `web-login-tests.md` → "Hints per step" → "Step 3". It also explains why `cleanup()` is called by hand.

#### Step 4: render helper, the label fix, R1–R2

The helper, with one gap:

```tsx
// tests/helpers/render.tsx
import { render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { queryClient } from '@/lib/query-client';
import { Toaster } from '@/components/ui/sonner';
import Register from '@/pages/Register';

export const renderRegisterPage = () => {
    const router = createMemoryRouter(
        [
            { path: '/register', element: <Register /> }
            // gap: stub pages for '/' and '/login', e.g. <h1>Home page stub</h1>,
            // so a test can see where the user landed
        ],
        { initialEntries: ['/register'] } // where the router starts
    );
    const user = userEvent.setup(); // before render, as user-event recommends

    render(
        <QueryClientProvider client={queryClient}>
            <RouterProvider router={router} />
            <Toaster />
        </QueryClientProvider>
    );

    return { user };
};
```

- A memory router keeps the URL in memory, and `initialEntries` says where it starts.
- The stub pages answer "where did the user go?" without the real Home page, which needs the guards and `AuthProvider` (that's J1's job).
- The app's own `queryClient` and `Toaster`; why: login plan → "State that outlives a test".
- The login page branch later adds `renderLoginPage()` next to it in this file.

The `matchMedia` stub and the `RHFInput` fix are in `web-login-tests.md` → "Hints per step" → "Step 4": the stub whole, the fix with two lines left to you. Both are the same for this page.

Most tests need the four form elements. Put a small helper at the top of `register.test.tsx`:

```ts
const getForm = () => ({
    username: screen.getByRole('textbox', { name: 'Username' }),
    email: screen.getByRole('textbox', { name: 'Email' }),
    password: screen.getByLabelText('Password'), // type="password" has no role
    submit: screen.getByRole('button', { name: 'Register' })
});
```

R1 as a worked example:

```tsx
// tests/pages/register.test.tsx
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderRegisterPage } from '../helpers/render';

describe('Register page', () => {
    describe('render', () => {
        it('shows the username, email and password fields and the register button', () => {
            renderRegisterPage();

            expect(screen.getByRole('heading', { name: 'Register' })).toBeInTheDocument();
            expect(screen.getByRole('textbox', { name: 'Username' })).toBeInTheDocument();
            expect(screen.getByRole('textbox', { name: 'Email' })).toBeInTheDocument();
            expect(screen.getByLabelText('Password')).toHaveAttribute('type', 'password');
            expect(screen.getByRole('button', { name: 'Register' })).toBeEnabled();
        });
    });
});
```

- The heading and the button are both named "Register". They don't clash, because the role is part of the query.
- R1 spells the queries out, because it's the test that fails before the label fix. Later tests use `getForm()`.
- R2: click `screen.getByRole('link', { name: 'Have an account? Go to Login page.' })`, then `await screen.findByRole('heading', { name: 'Login page stub' })`. Use `findBy`, because the new page renders after the click.

#### Step 5: MSW and validation

`tests/msw/server.ts` and the server's `beforeAll` / `afterEach` / `afterAll` in `tests/setup.ts` are identical to `web-login-tests.md` → "Hints per step" → "Step 5". The fixtures differ by one URL:

```ts
// tests/fixtures/auth.ts
const apiUrl = (path: string) => `${import.meta.env.VITE_BASE_API_URL}${path}`;

export const REGISTER_URL = apiUrl('/api/auth/register');
export const REFRESH_URL = apiUrl('/api/auth/refresh-token'); // used by J1

// The body the API sends on 201 (docs/plans/auth-register-tests.md, S1). Made-up values only.
export const buildAuthResponse = () => ({
    user: {
        id: '6f1c1f9e-3f0a-4c55-9a43-2b4d9a8f0c11',
        username: 'test-user',
        email: 'test.user@example.com',
        firstName: null,
        lastName: null,
        phone: null,
        role: 'customer',
        createdAt: '2026-12-06T10:00:00.000Z',
        updatedAt: '2026-12-06T10:00:00.000Z'
    },
    accessToken: 'test-access-token'
});
```

Register answers **201**, so every success handler passes the status: `HttpResponse.json(buildAuthResponse(), { status: 201 })`. Without it MSW sends 200. The page would still work, because `response.ok` is true for both, but the fake would no longer match the real API.

V1 as a worked example. The messages are written out once, at the top of the file:

```tsx
import { http, HttpResponse } from 'msw';
import { vi } from 'vitest';
import { server } from '../msw/server';
import { buildAuthResponse, REGISTER_URL } from '../fixtures/auth';

const MESSAGES = {
    username: 'Username must be at least 3 characters long', // no "!"
    email: 'Invalid email!',
    password: 'Password must be at least 6 characters long!'
};

describe('validation', () => {
    it('shows all three messages and sends nothing when the form is empty', async () => {
        // Arrange
        const register = vi.fn(() => HttpResponse.json(buildAuthResponse(), { status: 201 }));
        server.use(http.post(REGISTER_URL, register));
        const { user } = renderRegisterPage();
        const form = getForm();

        // Act
        await user.click(form.submit);

        // Assert
        expect(await screen.findByText(MESSAGES.username)).toBeInTheDocument();
        expect(screen.getByText(MESSAGES.email)).toBeInTheDocument();
        expect(screen.getByText(MESSAGES.password)).toBeInTheDocument();
        expect(screen.getAllByRole('alert')).toHaveLength(3);
        expect(form.username).toHaveAttribute('aria-invalid', 'true');
        // gap: the email and password fields are aria-invalid too
        expect(form.username).toHaveFocus();
        expect(register).not.toHaveBeenCalled();
    });
});
```

- `findByText` first: `zodResolver` validates asynchronously, so the messages appear a tick later. After that, `getBy…` is enough.
- `MESSAGES` is copied text, not imported from the schema. If the test imported the schema's messages, a wrong message would be copied into the test and hidden. It's the same reason the fixtures write the URLs out.

V2 as a table, using `fillAndSubmit` from "A form helper with defaults and overrides":

```tsx
it.each([
    ['a 2-character username', { username: 'ab' }, MESSAGES.username],
    ['an email without a dot in the domain', { email: 'user@localhost' }, MESSAGES.email],
    ['a 5-character password', { password: '12345' }, MESSAGES.password]
])('shows only the message for %s', async (_label, overrides, message) => {
    // Arrange: the register spy, renderRegisterPage()
    // Act: await fillAndSubmit(user, overrides)
    // Assert:
    //   expect(await screen.findByRole('alert')).toHaveTextContent(message);
    //   expect(screen.getAllByRole('alert')).toHaveLength(1);
    //   expect(register).not.toHaveBeenCalled();
});
```

- V3: start like V1, then `await user.type(form.username, 'test-user')`. Prove the message is gone with `queryByText(MESSAGES.username)` and `.not.toBeInTheDocument()`, check `form.username` has `aria-invalid="false"`, and find the other two messages with `getByText`.
- V4: the same as the login plan's V4. Save each request's email in an array (`emails.push(((await request.json()) as RegisterBody).email)` inside the handler), call `fillAndSubmit(user, { email: 'not-an-email' })` and expect `form.email` `toBeInvalid()`. Then `await user.clear(form.email)`, type `test.user@example.com`, click Register, wait for the Home stub, and expect `emails` to equal `['test.user@example.com']`.

#### Step 6: success

The app-state reset in `tests/setup.ts` is identical to `web-login-tests.md` → "Hints per step" → "Step 6".

S1, saving the request and checking it after the page has settled:

```tsx
it('sends one POST with the username, email and password as JSON', async () => {
    const requests: Request[] = [];
    server.use(
        http.post(REGISTER_URL, ({ request }) => {
            requests.push(request.clone()); // keep a copy, read it later
            return HttpResponse.json(buildAuthResponse(), { status: 201 });
        })
    );
    const { user } = renderRegisterPage();

    await fillAndSubmit(user);
    await screen.findByRole('heading', { name: 'Home page stub' }); // wait until it's over

    expect(requests).toHaveLength(1);
    const [request] = requests;
    expect(request.headers.get('Content-Type')).toBe('application/json');
    // gap: the JSON body is exactly the three default values
});
```

- `request.clone()`: a body can be read only once. Reading the saved request again without the clone fails with `TypeError: Body is unusable: Body has already been read` (checked).
- `toEqual` on the body, not `toMatchObject`: an extra key (say, a `role` the page started sending) must fail S1.
- S2: `findByRole` for the Home stub, then `findByText('Account created successfully!')`. Mind the `!`.
- S3: as in the login plan. After landing on `/`, `expect(getAccessToken()).toBe('test-access-token')`, and `JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage })` doesn't contain the token.
- S4: type the username and the email, then `await user.type(form.password, 'password123{Enter}')`. Expect the Home stub and one call.
- S5: save each body (`bodies.push(await request.json())`), call `fillAndSubmit(user, { username: 'abc', password: '123456' })`, wait for the Home stub and expect `bodies` to equal `[{ username: 'abc', email: 'test.user@example.com', password: '123456' }]`.

#### Step 7: pending

`web-login-tests.md` → "Hints per step" → "Step 7" applies as is, with `REGISTER_URL` and `{ status: 201 }`. Here the pending button's name is `LoadingLoadingRegister`, so keep `form.submit` from before the click (`fillAndSubmit` returns it).

#### Step 8: errors

- E1: one handler that answers 409 `{ message: 'Account already exists' }`. Wait for the toast text, then check the "Register" heading, `toHaveValue(...)` on all three fields, `toBeEnabled()` on the button and `expect(getAccessToken()).toBeNull()`. No refresh handler; see "Why E1 has no refresh check".
- E2 as a table of resolvers:

```tsx
it.each([
    [
        'a 429 with an error field',
        () => HttpResponse.json({ error: 'Too many login attempts. Please wait 15 minutes.' }, { status: 429 }),
        'Too many login attempts. Please wait 15 minutes.'
    ],
    // gap: the 422 row ({ message: 'Value exceeds maximum length' })
    [
        'a 500 with a plain-text body',
        () => new HttpResponse('Internal Server Error', { status: 500 }),
        'Something went wrong!'
    ]
])('shows the toast for %s', async (_label, resolver, message) => {
    server.use(http.post(REGISTER_URL, resolver));
    // Act: fillAndSubmit, then: the toast text, and the "Register" heading is still there
});
```

- E3: the handler from "A handler that answers differently per request". Then `fillAndSubmit(user, { email: 'taken@example.com' })`, `await screen.findByText('Account already exists')`, `user.clear(form.email)`, type `test.user@example.com`, click Register, wait for the Home stub, and expect `emails` to equal `['taken@example.com', 'test.user@example.com']`.

#### Step 9: journey

```tsx
// tests/journeys/register-journey.test.tsx
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import AppProviders from '@/providers/Providers';
import { server } from '../msw/server';
import { buildAuthResponse, REFRESH_URL, REGISTER_URL } from '../fixtures/auth';

describe('register journey', () => {
    it('lets a new visitor create an account and reach Home', async () => {
        server.use(
            http.post(REFRESH_URL, () =>
                HttpResponse.json({ message: 'Refresh token is missing' }, { status: 401 })
            ),
            http.post(REGISTER_URL, () => HttpResponse.json(buildAuthResponse(), { status: 201 }))
        );
        const user = userEvent.setup();
        render(<AppProviders />); // the real app: theme, query client, auth, router, toaster

        // the guard sent the visitor from / to /login
        const link = await screen.findByRole('link', { name: "Don't have an account? Register now." });
        expect(window.location.pathname).toBe('/login');
        await user.click(link);

        const username = await screen.findByRole('textbox', { name: 'Username' });
        expect(window.location.pathname).toBe('/register');
        // gap: type the three fields, click Register

        await waitFor(() => {
            expect(window.location.pathname).toBe('/');
            // gap: the "Home Page" heading and the "Open menu" button are both on screen
        });
    });
});
```

- Why it starts at `/` and not at `/register`: the app's router is created from `window.location` when `Router.tsx` is imported, before any test code runs, and jsdom starts every test file at `/`. Starting at `/` is also how a new visitor really arrives: guard, Login page, link, Register page.
- Why one `waitFor` with every check inside: see "The bounce after register (G5)". During a bounce, Home mounts, unmounts and mounts again.
- J1 lives in its own file, so the app's router and `queryClient` start clean, and the page tests never share them.

#### Step 10: known gaps

```tsx
// tests/pages/register.test.tsx
describe('known gaps', () => {
    it.todo('shows "Invalid email!" for an address the browser rejects');
    it.todo('shows a friendly message when the network fails');
    it.todo('rejects a username of only spaces before sending it');
    it.todo('shows a field error for a username over 50 characters before sending it');
});

// tests/journeys/register-journey.test.tsx
describe('known gaps', () => {
    it.todo('never passes through /login after register');
});
```

### Step notes

Filled in after each step passes its check: the final code and anything that went wrong.

- **Step 2.** The config is in `apps/web/vite.config.ts`. The built asset names didn't change.
- **Step 3.** The code is in `tests/setup.ts` and `tests/smoke.test.tsx`. A test with JSX must be named `.tsx`; in a `.ts` file TypeScript reads `<LoadingSpinner />` as a type assertion.
- **Step 4.** The code is in `tests/helpers/render.tsx`, `tests/pages/register.test.tsx` and `RHFInput.tsx`. In `{ name: 'Username' }`, `name` is the accessible name (here the label text), not the input's `name` attribute.

### Mistakes caught so far

- `getAllByRole` returns an array, so it doesn't work with `toBeInTheDocument()`. Use `getByRole` for one element.
- `getByRole('button')` without a name passes only while the page has one button.
- A `Spinner` file move slipped into the branch and was undone: unrelated changes go in their own branch.

## Tips for the register suite

The general tips are in `web-login-tests.md` → "Tips for page tests": query like a user, always `await`, wait for the end before counting, assert what the user sees. For this page:

- Success handlers answer `{ status: 201 }`, like the real API.
- Copy messages exactly. The username message has no `!`; the success toast has one.
- Change one thing per test. Use `fillAndSubmit` overrides rather than typing values by hand.
- G3 and G4 are fixed in `packages/types/auth.ts`. When you fix them, turn the `it.todo` in both the API suite and this suite into real tests.
- Use made-up data only: `@example.com` emails, invented usernames, made-up ids and tokens.

| You see | Usual cause |
|---|---|
| `Unable to find an accessible element with the role "textbox" and name "Username"` | The label fix (step 4) isn't done |
| `Unable to find an element with the text: Username must be at least 3 characters long!` | The username message has no `!` |
| `Found multiple elements with the role "alert"` in V2 | Another field is invalid too. Check the row's override and the defaults in `fillAndSubmit` |
| `Unable to find role="button" and name "Register"` in P1 | The pending button's name is `LoadingLoadingRegister`. Keep the element from before the click |
| E3 saw only one request | The second click came before the 409 arrived, while the button was disabled. Wait for the toast first |
| `TypeError: Body is unusable: Body has already been read` | The body was read twice. Save `request.clone()`, or read it once inside the handler |
| J1: `Unable to find role="link"`, with `<Navigate> may be used only in the context of a <Router> component.` above it | `resolve.conditions` is missing from `vite.config.ts` |
| Anything else | `web-login-tests.md` → "Tips for page tests" has the general table (`matchMedia`, `cleanup`, jest-dom, MSW option names) |

## Open decision

1. **Order of the two web branches.** `web-login-tests.md` also adds the web test setup, and its steps aren't started. You're on `feature/fe/registers-test`, created from `main`.
   - a. Register first, with this plan. This branch adds the setup and the label fix. Before the login page branch starts, `web-login-tests.md` is updated: its steps 2 and 3, the setup parts of steps 4–6 and the label fix are already done; it adds `renderLoginPage()` and `LOGIN_URL` to the existing files; and its expected counts change. **Recommended:** the branch already exists, and the review diff holds only web work.
   - b. Login page first. Then this branch is recreated from `main` after the login branch merges, the shared setup steps here are skipped, and the counts here change.
2. **The label fix in `RHFInput`.** The same choice as the login plan's Open decision 2. **Recommended:** fix it in this branch, as its own commit (step 4). Without it, 19 of the 21 tests can't find the fields by label.
3. **How to fake the API and where the tests live.** The same choices as the login plan's Open decisions 3 and 4. **Recommended:** MSW at the network, and `apps/web/tests/`, like `apps/api/tests/`.
4. **E3 (retry after a 409).** It overlaps with E1, which also checks that the fields keep their values, and no mutation check fails E3 alone. **Recommended:** keep it. It's the most common real register failure, and it's the suite's first test where one handler answers two requests differently.
5. **Gaps G1–G5.** Record all five as `it.todo` here and fix them test-first in a follow-up branch, as in the other plans? G1, G2 and G5 share their fix with the login plan's G1–G3. G3 and G4 are fixed in the shared schema together with the API plan's G4 and G2. **Recommended:** yes. G5 is the one users can notice.
