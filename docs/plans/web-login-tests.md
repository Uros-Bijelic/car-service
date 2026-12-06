# Login page tests (Vitest + React Testing Library)

## Goal

The web app has no tests (`apps/web/CLAUDE.md`: "No test suite"). This branch adds its first suite. The component tests render the real Login page in jsdom, type and click like a user with user-event, and answer API calls with MSW. Nothing talks to the real API.

- You learn frontend testing on a real page. The suite locks in what the Login page does today: the form, client-side validation, the request it sends, the pending state, the toasts, and where the user ends up.
- The first real test fails for a real reason: `RHFInput` doesn't link its label to its input, so neither screen readers nor Testing Library can find the fields by name. Fixing that is this branch's only production change (Open decision 2).
- Known gaps are recorded as `it.todo`; this branch doesn't fix them. One of them (G3) is a race in the app that the journey test found.
- The setup (jsdom, MSW, the render helper, the resets) can be reused later for the Register page, the route guards, `apiFetch`'s refresh logic and the user menu.

How we work (learning mode), as in the API plans: for each step Claude gives a hint first and waits. You write the code. Claude runs the step's check and reviews the code, then the box is ticked. "Learning notes" at the end explains what's new compared with the API tests. The hints for each step are in "Learning notes → Hints per step".

Every behavior, error message and test count in this plan was checked on 2026-12-06 in a throwaway copy of `apps/web` outside the repo, with the versions listed in step 2.

## Current flow

### Render and submit path

1. `apps/web/src/router/Router.tsx:24-35`: `/login` renders `Login` inside `PublicRoute`, which sends a signed-in user to `/` (`PublicRoute.tsx:12-14`).
2. `src/pages/Login.tsx:11-17`: `useForm` with `zodResolver(loginSchema)` and empty defaults. react-hook-form validates on submit, then re-validates a field on every change. `loginSchema` comes from the local `src/features/auth/auth-schemas.ts:16-19`, which has the same rules and messages as `packages/types/auth.ts:9-12`: `email` is `z.email('Invalid email!')`, `password` is `z.string().min(6, 'Password must be at least 6 characters long!')`.
3. `Login.tsx:32-35`: the `<form>` has no `noValidate`, and the email input has `type="email"`. The browser's own email check runs before `handleSubmit`, so some addresses never reach Zod (see "The browser checks the email before Zod").
4. `src/components/RHFComponents/RHFInput.tsx:18-28`: a `Field` holds a `FieldLabel` (line 19), the `Input` and, when invalid, a `FieldError`. The label has no `htmlFor` and the input has no `id`, so they aren't linked. The input gets `aria-invalid`. `FieldError` renders `role="alert"` (`src/components/ui/field.tsx:215`).
5. `src/features/auth/hooks/use-login-user.ts:13-29`: the mutation calls `apiFetch(authApi.login, { method: 'POST', body: JSON.stringify(data) })`.
   - On success: `setAccessToken`, then `queryClient.setQueryData(authQueryKeys.refresh, data)` on the module-level client from `src/lib/query-client.ts`, then the toast "You have logged in successfully", then `navigate('/')`.
   - On error: `toast.error(error.message)`.
6. `src/lib/apiFetch.ts`:
   - `:12`: the base URL is `import.meta.env.VITE_BASE_API_URL`, from the git-ignored `.env`.
   - `:14-28`: `fetch` with `Content-Type: application/json` and `credentials: 'include'`. `Authorization` is sent only when a token is set.
   - `:50-54`: a failed login or register is never retried through `/api/auth/refresh-token`.
   - `:30-38`: `parseError` throws the body's `message`, else its `error`, else "Something went wrong!" (also when the body isn't JSON).
   - A network failure rejects `fetch` itself, and that raw error message reaches the toast.
7. `Login.tsx:55-67`: while the mutation is pending, the button is disabled and shows `LoadingSpinner variant="button"`. That is a `Spinner` with `role="status"` and `aria-label="Loading"` (`src/components/ui/spinner.tsx:20-21`) plus a hidden "Loading" text (`LoadingSpinner.tsx:19`).
8. Toasts come from sonner's `Toaster` in `src/providers/Providers.tsx:20`, through the wrapper in `src/components/ui/sonner.tsx`.
9. After login, `AuthProvider.tsx:11-13` reads the user from the `authQueryKeys.refresh` cache (`useRefetchToken`). `ProtectedRoute` and `PublicRoute` read it through `useAuth()`.

### What makes testing harder today

- Node has no DOM. Components need a fake browser (jsdom) and a test runner set up for it.
- The labels aren't linked (point 4), so the queries Testing Library recommends can't find the fields. Verified: `getByLabelText('Email')` throws "Found a label with the text of: Email, however no form control was found associated to that label."
- Some state lives in modules, not in components: the access token (`apiFetch.ts:6`) and `queryClient` (`lib/query-client.ts:3`). Tests in one file share them. The hooks write to that imported `queryClient`, not to the client from `<QueryClientProvider>`, so tests must render with the same instance and clear it after each test.
- The API URL comes from your `.env`. Tests need a fixed, fake URL.
- jsdom has no `window.matchMedia`. Sonner's `Toaster` (theme `system`) and `next-themes` call it, and the render crashes with `TypeError: window.matchMedia is not a function`.
- Rendering the whole app (`<AppProviders />`) in Vitest loads two copies of `react-router`. The route guards then crash with `<Navigate> may be used only in the context of a <Router> component.` One line in `vite.config.ts` fixes it (step 2; explained in the learning notes).

### Callers and tests

- `RHFInput` is used by `Login.tsx` (2 fields) and `Register.tsx` (3 fields). The label fix changes both pages in the same way.
- The API side of the contract is locked in by `docs/plans/auth-login-tests.md`: 200 `{ user, accessToken }` with nine user keys, 401 `{ message: 'Invalid credentials' }`, 400 `{ message: 'Validation fails!', errorDetails }`, and the rate limiter's 429 `{ error: 'Too many login attempts. Please wait 15 minutes.' }`. With no refresh cookie, `refresh-token` answers 401 `{ message: 'Refresh token is missing' }` (`apps/api/src/services/auth-service.ts:96`). The MSW handlers in this suite copy those shapes.
- `apps/web` has no tests. The API suites in `apps/api/tests/` are separate and stay unchanged.

### Review scope

Branch `feature/fe/login-page-tests`. Base: `main` once the register branch is merged (Open decision 1).

- Production code: only `src/components/RHFComponents/RHFInput.tsx` (the label is linked to the input). `git diff <base>...HEAD -- apps/web/src` shows only that file.
- Changed: `apps/web/package.json` (scripts and seven dev dependencies), `pnpm-lock.yaml`, `apps/web/vite.config.ts` (a `test` block and `resolve.conditions`), `apps/web/tsconfig.app.json` (`include`), `apps/web/CLAUDE.md`, and this plan.
- New: `apps/web/tests/` with `setup.ts`, `msw/server.ts`, `fixtures/auth.ts`, `helpers/render.tsx`, `smoke.test.tsx`, `pages/login.test.tsx` and `journeys/login-journey.test.tsx`.
- Unchanged: `apps/api` and `packages`.

### Found while tracing, left for later branches

- **Duplicate schemas.** `Login.tsx` imports `loginSchema` from the local `features/auth/auth-schemas.ts`, a copy that imports `zod/v4`. `Register.tsx` uses `@packages/types/auth`. Root `CLAUDE.md` says not to duplicate schemas. The messages are identical today, and V1–V2 will catch a drift when Login switches to the shared schema.
- **`User` type.** `features/user/types.ts` has 7 of the 9 keys the API sends (no `role`, no `phone`). The fixtures copy the API's response, not this type.
- **Errors aren't tied to their field.** The error text has no `aria-describedby` link to its input. `role="alert"` makes a screen reader announce it once when it appears, but a screen reader that later focuses Email doesn't read it.
- **The pending button's name.** While pending, Testing Library computes the button's accessible name as `LoadingLoadingLogin`: the spinner's `aria-label` and the hidden "Loading" text both count, so "Loading" is read twice. The fix belongs in `LoadingSpinner`'s button variant.
- **Next suites:** the Register page (same pattern), the route guards, `apiFetch`'s refresh, retry and redirect (the most logic in the web app, no tests), and the user menu (name fallback, logout).

## Acceptance criteria

### Expected behavior

`pnpm --filter frontend test` passes without the API, Docker or a network. MSW answers every request. Each test starts with an empty page, no MSW handlers, no access token and an empty query cache. The IDs let the review refer to each case.

- **Smoke**
  - H1 `LoadingSpinner` renders an element with role `status` and name "Loading". It proves that jsdom, Testing Library, the jest-dom matchers, the `@/` alias and the React Compiler transform work together.
- **Render**
  - R1 The page shows the heading "Login", a text box named "Email", a field named "Password" with `type="password"`, and an enabled "Login" button. The fields are found by their labels.
  - R2 Clicking "Don't have an account? Register now." opens `/register`.
- **Validation (nothing is sent)**
  - V1 Submitting the empty form shows "Invalid email!" and "Password must be at least 6 characters long!", sets `aria-invalid="true"` on both fields, moves focus to Email and sends no request.
  - V2 (`it.each`) One bad field, with the other one valid, shows exactly one alert and sends no request: `user@localhost` → "Invalid email!"; `12345` → "Password must be at least 6 characters long!". `user@localhost` passes the browser's email check but fails Zod's.
  - V3 After V1's errors, typing a valid email removes "Invalid email!", and the password message stays.
  - V4 An address the browser rejects (`not-an-email`) is never sent. The field is invalid; after the user corrects it and submits again, exactly one request goes out, with the corrected address. Today the browser stops the bad address before Zod runs, so "Invalid email!" doesn't appear (G1).
- **Success (200).** The login handler answers with `buildAuthResponse()`.
  - S1 Exactly one `POST http://api.test/api/auth/login`, with `Content-Type: application/json` and the JSON body exactly `{ email, password }`.
  - S2 The user lands on `/` (a stub page) and sees "You have logged in successfully".
  - S3 The access token stays in memory only: `getAccessToken()` returns it, and neither `localStorage` nor `sessionStorage` contains it.
  - S4 Pressing Enter in the password field submits the form: one request, then `/`.
- **Pending**
  - P1 While the response is held back, the button is disabled and contains a `status` named "Loading". Another click and another Enter send nothing. Once the response arrives, exactly one request was made and the user is on `/`.
- **Errors (the user stays on the login page)**
  - E1 401 `{ message: 'Invalid credentials' }` → the toast "Invalid credentials". The "Login" heading is still there, both fields keep what was typed, the button is enabled again, `getAccessToken()` is `null`, and no request goes to `/api/auth/refresh-token`.
  - E2 (`it.each`) The toast shows the right text:
    - 429 `{ error: 'Too many login attempts. Please wait 15 minutes.' }` → that text;
    - 400 `{ message: 'Validation fails!', errorDetails: [] }` → "Validation fails!";
    - 500 with a plain-text body → "Something went wrong!".
- **Journey**
  - J1 The whole app (`<AppProviders />` with the real routes, guards and `AuthProvider`). The visitor starts at `/`, `refresh-token` answers 401, and the guard sends them to `/login`. They log in and end on `/` with the "Home Page" heading and the "Open menu" button. It's the only test that proves the route guards see the user that login stores.
- **Known gaps (`it.todo`; fix in a follow-up branch)**
  - G1 An address the browser rejects shows the app's "Invalid email!" under the field. Today the browser shows its own bubble, in its own words and style, because `noValidate` is missing.
  - G2 A network failure shows a friendly message. Today the toast shows the raw `fetch` error: "fetch failed" in tests, "Failed to fetch" in Chrome.
  - G3 After login, the router moves from `/login` to `/` once. Today it sometimes goes `/` → `/login` → `/` (2 of 10 runs in jsdom), and the Home page and header mount twice. See "A flaky test that found a bug".

### Failure or edge case

- A request without a handler never reaches a server. MSW blocks it and prints `[MSW] Error: intercepted a request without a matching request handler`, and `api.test` isn't a real host (`.test` is a reserved domain). The app then shows the toast "fetch failed", and the test fails at its next assertion.
- The tests never use the URL in your `.env`, because `test.env` overrides it. Checked: `import.meta.env.VITE_BASE_API_URL` was `http://api.test` while `.env` held another URL.

### Existing behavior to verify

- `pnpm --filter frontend build` and `pnpm --filter frontend lint` pass. `build` now type-checks `tests/` too.
- The production bundle doesn't change. After step 2, `ls apps/web/dist/assets` prints the same file names as in step 1. (Checked in the copy: every built file was byte-identical.)
- The only visible change is in forms: on `/login` and `/register`, clicking a label puts the cursor in its field.
- (you) In the browser, an existing account logs in, a wrong password shows "Invalid credentials", and registering still works.

## Implementation steps

Run commands from the repo root. "(you)" marks checks only you can run. The hints for each step are in "Learning notes → Hints per step".

### 1. Branch and baseline

- [ ] Create `feature/fe/login-page-tests` from the base chosen in Open decision 1. Check: `pnpm --filter frontend build` and `pnpm --filter frontend lint` pass. Save the output of `ls apps/web/dist/assets` for step 2.

### 2. Install and configure Vitest

- [ ] `pnpm --filter frontend add -D vitest jsdom @testing-library/react @testing-library/dom @testing-library/user-event @testing-library/jest-dom msw`. Add the scripts `"test": "vitest run"` and `"test:watch": "vitest"`. Check: `pnpm --filter frontend exec vitest --version` prints 5.x.
- [ ] In `apps/web/vite.config.ts`:
  - import `defineConfig` from `vitest/config` instead of `vite`;
  - add a `test` block: `environment: 'jsdom'`, `include: ['tests/**/*.test.{ts,tsx}']`, `setupFiles: ['tests/setup.ts']` and `env: { VITE_BASE_API_URL: 'http://api.test' }`;
  - add `conditions: [...defaultClientConditions]` (imported from `vite`) to `resolve`. J1 needs it.

  Add `"tests"` to `include` in `tsconfig.app.json`. Check: `build` and `lint` pass, and `ls apps/web/dist/assets` prints the same names as in step 1.

### 3. Setup file and smoke test (H1)

- [ ] `tests/setup.ts` imports `@testing-library/jest-dom/vitest` and calls `cleanup()` in `afterEach`. `tests/smoke.test.tsx` holds H1. Check: `pnpm --filter frontend test` → 1 file, 1 passed. Then change `'Loading'` to `'Loadin'` in the test, read the failure and revert.

### 4. Render helper, the label fix, R1–R2

- [ ] `tests/helpers/render.tsx` exports `renderLoginPage()`. It renders the real `Login` at `/login` in a memory router, with stub pages at `/` and `/register`, inside the app's `queryClient`, next to the app's `Toaster`. It returns `{ user }` from `userEvent.setup()`.
- [ ] `tests/pages/login.test.tsx` with R1. Run it before you touch `RHFInput`. It fails twice, in this order:
  1. `TypeError: window.matchMedia is not a function`: add the `matchMedia` stub to `tests/setup.ts`.
  2. `Unable to find an accessible element with the role "textbox" and name "Email"`: this one is the real bug.
- [ ] Fix `RHFInput` (Open decision 2): give the input an id from `useId()` and the label a matching `htmlFor`. Then add R2. Check: 2 files, 3 passed. (you) On `/login` and `/register`, clicking a label puts the cursor in its field.

### 5. MSW and validation (V1–V4)

- [ ] `tests/msw/server.ts` exports `server = setupServer()`, with no handlers. `tests/setup.ts` starts it in `beforeAll` with `{ onUnhandledFrame: 'error' }`, calls `server.resetHandlers()` in `afterEach` and `server.close()` in `afterAll`. `tests/fixtures/auth.ts` exports `LOGIN_URL`, `REFRESH_URL` and `buildAuthResponse()`.
- [ ] V1–V4, with `it.each` for V2. V1–V3 register a login handler made with `vi.fn` and expect it not to be called. Check: 2 files, 8 passed.
- Optional: add `noValidate` to the `<form>` in `Login.tsx`. V4 still passes, because Zod now blocks the address instead. Revert.

### 6. Success (S1–S4)

- [ ] `tests/setup.ts` also resets app state in `afterEach`: `setAccessToken(null)` and `queryClient.clear()`. Then write S1–S4. Check: 12 passed. Then delete `setAccessToken(data.accessToken);` in `use-login-user.ts`: only S3 fails. Revert.

### 7. Pending (P1)

- [ ] P1, with a handler that waits for a promise the test resolves. Check: 13 passed. Then delete `disabled={isPending}` from the button in `Login.tsx`: P1 fails. Revert.

### 8. Errors (E1–E2)

- [ ] E1, and E2 with `it.each`. Check: 17 passed. Then in `apiFetch.ts:52` delete `|| isAuthMutation`: E1 fails, because the 401 now goes through refresh. Revert.

### 9. Journey (J1)

- [ ] `tests/journeys/login-journey.test.tsx` with J1. Check: 3 files, 18 passed, in five runs in a row. Then delete the `conditions` line from `vite.config.ts`: J1 fails with `<Navigate> may be used only in the context of a <Router> component.` Revert.

### 10. Known gaps (G1–G3)

- [ ] A `describe('known gaps')` with one `it.todo` each for G1 and G2 in `login.test.tsx`, and for G3 in the journey file. Check: 18 passed, 3 todo, 0 failed.

### 11. Docs

- [ ] Update `apps/web/CLAUDE.md`:
  - Commands: add `pnpm test` and `pnpm test:watch`.
  - Replace "No test suite. A web change is done when `pnpm build` and `pnpm lint` pass" with: done when `build`, `lint` and `test` pass. Keep the manual check.
  - Layout: add `../tests/` (outside `src/`). Vitest + Testing Library in jsdom; MSW answers every API call; `setup.ts` holds jest-dom, the `matchMedia` stub, the MSW server and the resets; `helpers/` and `fixtures/` hold the render helper and the API response builders.

  Check: every command the file names exists in `apps/web/package.json`.

### Verification (end to end)

1. `pnpm --filter frontend test`: 3 files, 18 passed, 3 todo.
2. `pnpm --filter frontend build` and `pnpm --filter frontend lint`.
3. `git diff <base>...HEAD -- apps/web/src` shows only `RHFInput.tsx`, and `git status` shows no mutation-check edits left in `apps/web/src`.
4. (you) Start the API and web dev servers. Log in with an existing account, try a wrong password, open `/register` and click each label.

## Learning notes

A reference for you. It isn't part of the review checklist: `code-reviewer` should judge the checkboxes and acceptance criteria above. The API plans (`auth-register-tests.md`, `auth-login-tests.md`) explain Vitest itself, `describe`/`it`/`expect`, Arrange-Act-Assert and mutation checks; this section covers what's new on the frontend. After each step passes, its final code goes into "Step notes".

### Words you'll meet

| Word | Meaning |
|---|---|
| DOM | The tree of elements a browser builds from HTML. React renders into it. |
| jsdom | A browser DOM written in JavaScript that runs in Node. It has elements, events and forms, but no layout, no painting and no real network. |
| Component test | Renders real components into jsdom and drives them like a user. It sits between a unit test (one function) and an end-to-end test (a real browser against a real server). |
| React Testing Library (RTL) | `render()` plus queries (`screen.getByRole(...)`). It finds elements the way users and screen readers do. |
| user-event | Acts like a person: `user.type` fires the key and input events for every character, and `user.click` the pointer and mouse events. It respects `disabled`. |
| jest-dom | Extra matchers for DOM elements: `toBeInTheDocument`, `toBeDisabled`, `toHaveFocus`, `toHaveAttribute`… |
| Role | What an element is for assistive technology: `button`, `textbox`, `heading`, `link`, `status`, `alert`. |
| Accessible name | What a screen reader announces for an element: its label for an input, its text for a button, or its `aria-label`. |
| MSW (Mock Service Worker) | Intercepts `fetch` and answers with handlers you write. In Node it hooks into the request modules; no service worker is involved. |
| Request handler | `http.post(url, resolver)`: which request to answer, and with what. |
| Stub | A stand-in that returns fixed answers, like the `matchMedia` stub or the stub pages in the render helper. |
| Constraint validation | The browser's own form checks (`type="email"`, `required`), which run before the `submit` event. |
| Race condition | Two things happen in an order nobody controls, and the result depends on which finishes first. |
| Flaky test | A test that passes and fails without any code change. The cause is a race, either in the test or in the app. |

### How these tests differ from the API tests

| | API (supertest) | Web (Testing Library) |
|---|---|---|
| What runs | The Express app in Node | React components in jsdom |
| Act | One HTTP request | Typing and clicking with user-event |
| Assert | Status, body, cookies, DB rows | What's on screen, and what was sent over the network |
| Real | Validation, service, repository, Postgres | The form, Zod, react-hook-form, TanStack Query, `apiFetch`, the router |
| Faked | Redis, the rate limiters | The API (MSW), `matchMedia` |
| Isolation | `resetDatabase()` before each test | `cleanup()`, `resetHandlers()`, token and cache reset after each test |
| Config | `vitest.config.ts` | the `test` block in `vite.config.ts`, so tests run through the app's plugins (React, React Compiler) |

### Shape of a page test

```
page test
├─ Arrange: server.use(http.post(LOGIN_URL, …))    what the "API" will answer
│           renderLoginPage()                        Login in a memory router, in jsdom
├─ Act:     await user.type(email, …)               like a person at the keyboard
│           await user.click(loginButton)
│             └─ react-hook-form + Zod → useLoginUser → apiFetch → fetch ──▶ MSW handler
└─ Assert:  what's on screen (findByText, toHaveFocus, …) and what was sent (the handler's calls)
```

Validation tests have the same shape. The difference is that the request must never arrive.

### Finding elements the way users do

Testing Library's order of preference, and where this suite uses each query:

| Query | Finds by | Used here for |
|---|---|---|
| `getByRole('button', { name: 'Login' })` | role + accessible name | buttons, links, headings, the Email text box, error alerts |
| `getByLabelText('Password')` | label text | the password field: `<input type="password">` has no role, so `getByRole` can't find it |
| `getByPlaceholderText('E-mail')` | placeholder | not used: a placeholder isn't a label, and screen readers may skip it |
| `getByText('Invalid credentials')` | visible text | toasts and messages |
| `getByTestId(...)` | `data-testid` | last resort; users never see it |

If an element can't be found by role or label, that's often an accessibility bug, not a test problem. Step 4 is an example.

Each query comes in three variants:

| Variant | Not found | Several found | Use it for |
|---|---|---|---|
| `getBy…` | throws | throws | something that's on screen now |
| `queryBy…` | returns `null` | throws | proving absence: `expect(screen.queryByText('Invalid email!')).not.toBeInTheDocument()` |
| `findBy…` | rejects after 1000 ms | rejects | something that appears later: toasts, messages after validation, the next page |

`getAllBy…`, `queryAllBy…` and `findAllBy…` return arrays, for example to count alerts.

### Why the label fix comes first (step 4)

A `<label>` has to say which input it names. It does that with `htmlFor` matching the input's `id`, or by wrapping the input. `RHFInput` renders the label and the input side by side with neither, which causes three problems:

- a screen reader announces an unnamed field;
- clicking "Email" doesn't put the cursor in the field;
- `getByLabelText('Email')` and `getByRole('textbox', { name: 'Email' })` find nothing.

`useId()` gives an id that is unique on the page and stays the same across renders, so two `RHFInput`s never clash. The red-then-green order matters: you watch R1 fail for the real reason, then pass after the fix. Without the fix, 16 of the 18 tests fail on that query.

### user-event, not fireEvent

`fireEvent.change(input, { target: { value: 'x' } })` sets the value in one go and fires one event. `await user.type(input, 'x')` focuses the field, then fires the key and input events for each character, as a keyboard does. It also refuses to click a disabled button, which P1 relies on. Every user-event call returns a promise, so always `await` it. Create the `user` with `userEvent.setup()` before rendering; `renderLoginPage()` does that for you.

### Waiting for things that happen later

- Anything that follows a response (toasts, navigation, the button re-enabling) appears after a few ticks. `findBy…` retries until the element appears, for up to 1000 ms.
- `await waitFor(() => { …expects… })` retries the whole callback until every `expect` in it passes at the same moment. Put only assertions inside, never `user.click`.
- Don't wrap calls in `act()` yourself. Testing Library and user-event already do it.
- **Proving that nothing happened** is harder than proving that something did, because there's no event to wait for. Wait for something that would come after, then check the count. In V1–V3 the error messages are that marker: they appear only after validation has run. V4 has no marker on screen, so it submits a corrected address and expects exactly one request, carrying the corrected one.

### Why MSW answers at the network

There are three common ways to fake the API:

| | Mock the hook (`vi.mock('…/use-login-user')`) | Stub `fetch` (`vi.spyOn(globalThis, 'fetch')`) | MSW |
|---|---|---|---|
| What stays real | Only the page | Page, hook, `apiFetch` | Page, hook, `apiFetch`, `fetch`, URL building, headers, body |
| A wrong URL or body in `apiFetch` | not noticed | noticed only if you check the call's arguments | a wrong URL matches no handler; S1 checks the body |
| Writing responses | return a fake mutation object | build `Response` objects by hand | `HttpResponse.json(body, { status })` |
| Breaks when you refactor `apiFetch` | no | often | no |

It's the same rule as in the API tests: mock the edges, not the code under test. There, the edge was Redis. In the browser, the edge is the network.

How the suite uses MSW:

- `setupServer()` starts with no handlers. Each test says what the API answers with `server.use(...)`, and `server.resetHandlers()` removes those handlers after the test.
- `onUnhandledFrame: 'error'` makes MSW block any request no handler matches. MSW 3 renamed this option: older tutorials call it `onUnhandledRequest`. MSW 3 ignores that name, keeps its default "warn" mode, and lets the request go out to the real network. The fake `api.test` host is a second safety net.
- `'error'` doesn't fail the test by itself. The app catches the failed `fetch` and shows a toast, so the test fails at its next assertion. When a test fails strangely, look for `[MSW] Error` higher up in the output.
- `vi.fn(() => HttpResponse.json(...))` is a handler and a spy at once: MSW calls it, and the test can ask how often it was called.
- To check what was sent, save `request.clone()` in an array and assert after the page has settled. An `expect` that fails inside a handler doesn't fail the test there: verified, the test then fails later with "Unable to find role="heading" and name "Home page stub"", and the real mismatch is printed further up.
- The URLs are written out in `fixtures/auth.ts` instead of reusing the app's `authApi`. A typo in `authApi` would otherwise be copied into the test and hidden. It's the same reason the API tests verify tokens with `jsonwebtoken` and not with the app's own helper.

### The browser checks the email before Zod

The email input has `type="email"`, and the form has no `noValidate`, so the browser checks the address before `submit` fires. jsdom does the same: for `not-an-email`, `validity.typeMismatch` is `true` and the submit event never fires.

| Typed | Browser check | Zod check | What the user sees |
|---|---|---|---|
| (empty) | passes (no `required`) | fails | "Invalid email!" |
| `not-an-email` | fails | never runs | the browser's own bubble (jsdom shows nothing) |
| `user@localhost` | passes | fails: Zod wants a dot in the domain | "Invalid email!" |
| `test.user@example.com` | passes | passes | the request is sent |

That's why V2 uses `user@localhost`, why V4 asserts only that nothing is sent, and why G1 exists. Adding `noValidate` would make the app's message appear in every case; V4 passes either way (checked).

### State that outlives a test

Vitest gives each test file fresh modules, but tests inside one file share them:

- `let accessToken` in `apiFetch.ts:6`;
- `queryClient` in `lib/query-client.ts:3`.

The hooks call `queryClient.setQueryData` on the imported client, not on the client passed to `<QueryClientProvider>` (which `useQueryClient()` would return). If the render helper made its own `new QueryClient()`, login would write to a client the page doesn't read. So the helper passes the app's `queryClient`, and `setup.ts` clears it and the token after each test. Without the reset, S3's token would still be set when E1 checks for `null`.

### Why the journey needs `resolve.conditions`

`Providers.tsx:2` imports `RouterProvider` from `react-router/dom`, while the route guards import `Navigate` from `react-router`. In the browser bundle both come from one copy of React Router. In Vitest, without the setting, they didn't:

```
ProtectedRoute: import { Navigate } from 'react-router'
    → Vitest loads dist/development/index.js            (CommonJS copy)
Providers:      import { RouterProvider } from 'react-router/dom'
    → Vitest loads dist/development/dom-export.js
        → require('react-router')
            → Node 24 loads dist/development/index.mjs  (ESM copy, the package's "module-sync" export)
```

Each copy has its own React context. `RouterProvider` fills the ESM copy's context, and `Navigate` looks in the CommonJS copy's, finds nothing and throws. Setting `resolve.conditions`, even to Vite's own default list (`defaultClientConditions`), made Vitest load `index.mjs` and `dom-export.mjs` instead. Those two share one chunk, so there's one context again. The production build already uses that list, so its output doesn't change (checked: the built files were byte-identical with and without the line).

`renderLoginPage()` imports `RouterProvider` from `react-router` itself, so the page tests never hit this. Only J1, which renders `<AppProviders />`, needs the line.

### A flaky test that found a bug (G3)

The first version of J1 also opened the user menu and looked for the username. In the copy, it failed in 1 of 8 full runs. A trace of the router and the query cache explained why (milliseconds since render):

```
190  LOGIN request
193  query ["auth","refresh"] success     ← setQueryData in useLoginUser
194  router /       PUSH                   ← navigate('/') in useLoginUser
196  router /login  REPLACE                ← ProtectedRoute rendered with user = null
211  router /       REPLACE                ← PublicRoute rendered with the user set
```

The cache is updated before `navigate('/')`, but React doesn't hear about the two changes at the same moment:

- TanStack Query tells its observers about new data on a `setTimeout(0)` (`notifyManager`'s default scheduler);
- React Router renders navigations inside `React.startTransition`.

When the router renders first, `ProtectedRoute` still sees `user = null` and redirects to `/login`. A moment later `PublicRoute` sees the user and redirects back to `/`. Home and the header mount twice, and a menu opened in between closes. With the unchanged code this happened in 2 of 10 runs. It wasn't checked in a real browser, where the order of those two callbacks may differ.

What was done about it:

- J1 waits for the final screen inside one `waitFor` (the path is `/`, and the heading and the menu button are there), so it passes whichever way the race goes. 15 full runs in a row passed.
- G3 records the bug. One possible fix is to drop `navigate('/')` from the hook and let `PublicRoute` redirect once the user is set; the fix branch decides.
- The lesson: never "fix" a flaky test by adding a sleep. Find out what moves, because sometimes it's the app.

### Hints per step

#### Step 2: install and configure

| Package | What it does |
|---|---|
| `vitest` | The test runner. The same major version (5) as the API. |
| `jsdom` | The fake browser DOM. |
| `@testing-library/react` | `render`, `screen`, `cleanup`, `waitFor`, `within`. |
| `@testing-library/dom` | The queries themselves. RTL 16 lists it as a peer dependency, so you install it yourself. |
| `@testing-library/user-event` | Typing and clicking like a user. |
| `@testing-library/jest-dom` | The DOM matchers. Version 8 requires Vitest 5. |
| `msw` | Answers `fetch` calls in tests. |

Versions checked on 2026-12-06: vitest 5.1.2, jsdom 31.0.1, @testing-library/react 16.3.3, @testing-library/dom 10.4.2, @testing-library/user-event 14.6.14, @testing-library/jest-dom 8.0.0, msw 3.0.9 (needs Node 22.12 or later; you have 24). The lockfile already contains msw 2.14.6, which the `shadcn` CLI uses. The two versions don't interact.

`apps/web/vite.config.ts` after this step:

```ts
import { defaultClientConditions } from 'vite';
import { defineConfig } from 'vitest/config';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import babel from '@rolldown/plugin-babel';
import tailwindcss from '@tailwindcss/vite';

// https://vite.dev/config/
export default defineConfig({
    resolve: {
        tsconfigPaths: true,
        // Vite's default list, written out so Vitest loads react-router once.
        // See docs/plans/web-login-tests.md ("Why the journey needs resolve.conditions").
        conditions: [...defaultClientConditions]
    },
    plugins: [
        react(),
        babel({ presets: [reactCompilerPreset()] }),
        tailwindcss()
    ],
    test: {
        environment: 'jsdom', // a fake browser DOM in Node
        include: ['tests/**/*.test.{ts,tsx}'],
        setupFiles: ['tests/setup.ts'], // runs before every test file
        env: {
            VITE_BASE_API_URL: 'http://api.test' // overrides .env; .test never resolves
        }
    }
});
```

- `defineConfig` from `vitest/config` is Vite's `defineConfig` plus the types for the `test` block.
- `[...defaultClientConditions]` copies the list. Passing `defaultClientConditions` directly fails `tsc` with "The type 'readonly string[]' is 'readonly' and cannot be assigned to the mutable type 'string[]'".
- `tests/**/*.test.{ts,tsx}`: `{ts,tsx}` matches either extension. Component tests are `.tsx` because they contain JSX.
- `"tests"` in `tsconfig.app.json`'s `include` lets `tsc -b` (part of `build`) and ESLint check the test files. Without it, lint fails with "The file was not found in any of the provided project(s)", as it did in the API plan.

#### Step 3: setup file and smoke test

```ts
// tests/setup.ts
import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

afterEach(() => {
    cleanup(); // unmount whatever the test rendered
});
```

- The jest-dom import adds its matchers to Vitest's `expect`, and their types to TypeScript.
- **Why call `cleanup()` yourself.** Testing Library registers `afterEach(cleanup)` on its own only when `afterEach` is a global, which needs Vitest's `globals: true`. This repo imports `describe`, `it` and `expect` explicitly, like the API tests, so nothing is global. Checked: without the call, the second test in a file found two spinners.

```tsx
// tests/smoke.test.tsx
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import LoadingSpinner from '@/components/common/LoadingSpinner';

describe('test setup', () => {
    it('renders a component into jsdom', () => {
        render(<LoadingSpinner />);

        expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument();
    });
});
```

`render()` mounts the component into jsdom's `document.body`. `screen` searches the whole body. The name "Loading" comes from the spinner's `aria-label`.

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
import Login from '@/pages/Login';

export const renderLoginPage = () => {
    const router = createMemoryRouter(
        [
            { path: '/login', element: <Login /> }
            // gap: stub pages for '/' and '/register', e.g. <h1>Home page stub</h1>,
            // so a test can see where the user landed
        ],
        { initialEntries: ['/login'] } // where the router starts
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

- A memory router keeps the URL in memory instead of in the address bar, and `initialEntries` says where it starts.
- Stub pages answer "where did the user go?" without the real Home page, which needs the guards and `AuthProvider` (that's J1's job).
- The app's own `queryClient`, not `new QueryClient()`; see "State that outlives a test".
- The app's own `Toaster`, so toasts render as they do in the app.

The `matchMedia` stub for `tests/setup.ts`. It's boilerplate, so here it is whole:

```ts
// jsdom has no matchMedia; sonner's Toaster and next-themes call it.
Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string): MediaQueryList => ({
        matches: false, // "the user doesn't prefer a dark theme"
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false
    })
});
```

R1 as a worked example:

```tsx
// tests/pages/login.test.tsx
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderLoginPage } from '../helpers/render';

describe('Login page', () => {
    describe('render', () => {
        it('shows the email and password fields and the login button', () => {
            renderLoginPage();

            expect(screen.getByRole('heading', { name: 'Login' })).toBeInTheDocument();
            expect(screen.getByRole('textbox', { name: 'Email' })).toBeInTheDocument();
            expect(screen.getByLabelText('Password')).toHaveAttribute('type', 'password');
            expect(screen.getByRole('button', { name: 'Login' })).toBeEnabled();
        });
    });
});
```

The `RHFInput` fix, with the last two lines left to you:

```tsx
import { useId } from 'react';
// …

export default function RHFInput({ label, name, id, ...rest }: Props) {
    const { control } = useFormContext();
    const generatedId = useId();
    const inputId = id ?? generatedId; // a caller's own id wins

    // gap: <FieldLabel htmlFor={…}> and <Input id={…}> both use inputId
}
```

- `htmlFor` is React's name for the HTML `for` attribute.
- `id` is taken out of the props on purpose. Left inside `rest`, a caller's `id` would override the input's id through `{...rest}`, but not the label's `htmlFor`, and the two would no longer match.

R2: click `screen.getByRole('link', { name: "Don't have an account? Register now." })`, then `await screen.findByRole('heading', { name: 'Register page stub' })`. Use `findBy`, because the new page renders after the click.

#### Step 5: MSW and validation

```ts
// tests/msw/server.ts
import { setupServer } from 'msw/node';

export const server = setupServer(); // no default handlers: each test says what the API answers
```

`tests/setup.ts` gains the server's lifecycle:

```ts
beforeAll(() => {
    server.listen({ onUnhandledFrame: 'error' }); // block requests no handler matches
});

afterEach(() => {
    cleanup();
    server.resetHandlers(); // drop the handlers this test added
});

afterAll(() => {
    server.close();
});
```

```ts
// tests/fixtures/auth.ts
const apiUrl = (path: string) => `${import.meta.env.VITE_BASE_API_URL}${path}`;

export const LOGIN_URL = apiUrl('/api/auth/login');
export const REFRESH_URL = apiUrl('/api/auth/refresh-token');

// The body the API sends on success (docs/plans/auth-login-tests.md, S1). Made-up values only.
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

`buildAuthResponse` is a function, so each test gets a fresh object that no other test has changed.

V1 as a worked example:

```tsx
import { http, HttpResponse } from 'msw';
import { vi } from 'vitest';
import { server } from '../msw/server';
import { buildAuthResponse, LOGIN_URL } from '../fixtures/auth';

describe('validation', () => {
    it('shows both messages and sends nothing when the form is empty', async () => {
        // Arrange
        const login = vi.fn(() => HttpResponse.json(buildAuthResponse()));
        server.use(http.post(LOGIN_URL, login));
        const { user } = renderLoginPage();
        const email = screen.getByRole('textbox', { name: 'Email' });

        // Act
        await user.click(screen.getByRole('button', { name: 'Login' }));

        // Assert
        expect(await screen.findByText('Invalid email!')).toBeInTheDocument();
        expect(screen.getByText('Password must be at least 6 characters long!')).toBeInTheDocument();
        expect(email).toHaveAttribute('aria-invalid', 'true');
        // gap: the password field is aria-invalid too
        expect(email).toHaveFocus();
        expect(login).not.toHaveBeenCalled();
    });
});
```

- `findByText` first: `zodResolver` validates asynchronously, so the messages appear a tick later. After that, `getBy…` is enough.
- Focus moves to Email because react-hook-form focuses the first invalid field (`shouldFocusError`), through the `ref` that `RHFInput` passes to the input.
- Why register a handler in a test that expects no request: without it, a wrong request would only print an MSW error. With the spy, the test fails on the right line.

V2 as a table:

```tsx
it.each([
    ['an email without a dot in the domain', 'user@localhost', 'password123', 'Invalid email!'],
    ['a 5-character password', 'test.user@example.com', '12345', 'Password must be at least 6 characters long!']
])('shows only the message for %s', async (_label, email, password, message) => {
    // Arrange: the login spy, renderLoginPage()
    // Act: type email and password, click Login
    // Assert:
    //   expect(await screen.findByRole('alert')).toHaveTextContent(message);
    //   expect(screen.getAllByRole('alert')).toHaveLength(1);
    //   expect(login).not.toHaveBeenCalled();
});
```

`FieldError` has `role="alert"`, so `findByRole('alert')` finds the message. If there were two alerts, `findByRole` would throw "Found multiple elements", which also fails the test.

Typing and clicking repeats in many tests. A small helper inside `login.test.tsx` keeps them short, for example `fillAndSubmit(user, email = 'test.user@example.com', password = 'password123')`, which types both fields, clicks Login and returns the three elements.

- V3: start like V1, then `await user.type(email, 'test.user@example.com')`. Prove the message is gone with `queryByText(...)` and `.not.toBeInTheDocument()`; the password message is still found with `getByText`.
- V4: save every request's email in an array (`emails.push((await request.json()).email)` inside the handler). Submit `not-an-email` and expect `email` to be invalid: `toBeInvalid()` passes when `aria-invalid="true"` or the browser's own check fails. Then `await user.clear(email)`, type `test.user@example.com`, click Login, wait for the Home stub, and expect `emails` to equal `['test.user@example.com']`.

#### Step 6: success

`tests/setup.ts` gains the app-state reset (import `setAccessToken` from `@/lib/apiFetch` and `queryClient` from `@/lib/query-client`):

```ts
afterEach(() => {
    cleanup();
    server.resetHandlers();
    setAccessToken(null);
    queryClient.clear();
});
```

S1, capturing the request and checking it after the page has settled:

```tsx
it('sends one POST with the email and password as JSON', async () => {
    const requests: Request[] = [];
    server.use(
        http.post(LOGIN_URL, ({ request }) => {
            requests.push(request.clone()); // keep a copy, read it later
            return HttpResponse.json(buildAuthResponse());
        })
    );
    const { user } = renderLoginPage();

    // Act: type test.user@example.com and password123, click Login
    await screen.findByRole('heading', { name: 'Home page stub' }); // wait until it's over

    expect(requests).toHaveLength(1);
    const [request] = requests;
    expect(request.headers.get('Content-Type')).toBe('application/json');
    expect(await request.json()).toEqual({ email: 'test.user@example.com', password: 'password123' });
});
```

- S2: `findByRole` for the Home stub, then `findByText('You have logged in successfully')`.
- S3: after landing on `/`, `expect(getAccessToken()).toBe('test-access-token')`. For storage, turn both into one string and check it doesn't contain the token: `JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage })`.
- S4: `await user.type(password, 'password123{Enter}')`. `{Enter}` presses the key, and a form with a submit button submits.

#### Step 7: pending

Hold the response back until the test lets it go:

```tsx
let release!: () => void; // "!" tells TypeScript it's assigned before use
const gate = new Promise<void>((resolve) => {
    release = resolve;
});

const login = vi.fn(async () => {
    await gate; // the request hangs here until release() is called
    return HttpResponse.json(buildAuthResponse());
});
server.use(http.post(LOGIN_URL, login));
```

- Get the button before the click: `const submit = screen.getByRole('button', { name: 'Login' })`. While the request is pending, its accessible name is `LoadingLoadingLogin`, so the same query wouldn't find it.
- `await waitFor(() => expect(submit).toBeDisabled())`, then `expect(within(submit).getByRole('status', { name: 'Loading' })).toBeInTheDocument()`. `within(element)` searches inside one element only.
- Click again and press Enter in the password field, then `release()`, wait for the Home stub, and expect `login` to have been called once.

#### Step 8: errors

- E1: two handlers in one `server.use`: login answers 401 `{ message: 'Invalid credentials' }`, and refresh is a `vi.fn` that answers 401 `{ message: 'Refresh token is missing' }`. Wait for the toast text, then check the heading, `toHaveValue(...)` on both fields, `toBeEnabled()` on the button, `getAccessToken()` and `expect(refresh).not.toHaveBeenCalled()`. The refresh handler is there so the test fails clearly if `apiFetch` ever tries a refresh.
- E2 as a table of resolvers:

```tsx
it.each([
    [
        'a 429 with an error field',
        () => HttpResponse.json({ error: 'Too many login attempts. Please wait 15 minutes.' }, { status: 429 }),
        'Too many login attempts. Please wait 15 minutes.'
    ],
    // gap: the 400 row ({ message: 'Validation fails!', errorDetails: [] })
    [
        'a 500 with a plain-text body',
        () => new HttpResponse('Internal Server Error', { status: 500 }),
        'Something went wrong!'
    ]
])('shows the toast for %s', async (_label, resolver, message) => {
    server.use(http.post(LOGIN_URL, resolver));
    // Act, then: the toast text, and the "Login" heading is still there
});
```

#### Step 9: journey

```tsx
// tests/journeys/login-journey.test.tsx
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AppProviders from '@/providers/Providers';
// + http, HttpResponse, server, the fixtures

it('lets a signed-out visitor log in and reach Home', async () => {
    server.use(
        http.post(REFRESH_URL, () => HttpResponse.json({ message: 'Refresh token is missing' }, { status: 401 })),
        http.post(LOGIN_URL, () => HttpResponse.json(buildAuthResponse()))
    );
    const user = userEvent.setup();
    render(<AppProviders />); // the real app: theme, query client, auth, router, toaster

    const email = await screen.findByRole('textbox', { name: 'Email' }); // the guard redirected
    expect(window.location.pathname).toBe('/login');
    // type, click Login

    await waitFor(() => {
        expect(window.location.pathname).toBe('/');
        // gap: the "Home Page" heading and the "Open menu" button are both on screen
    });
});
```

- The app's router is a real browser router created when `Router.tsx` is imported, so `window.location` changes with it. jsdom starts every test file at `/`.
- J1 lives in its own file. Vitest gives each file fresh modules, so the app's router and `queryClient` start clean, and the page tests never share them.
- Why one `waitFor` with every check inside, and not several `findBy…` calls in a row: see G3. During the bounce, Home mounts, unmounts and mounts again, and a heading found a moment earlier can already be detached.

#### Step 10: known gaps

```tsx
// tests/pages/login.test.tsx
describe('known gaps', () => {
    it.todo('shows "Invalid email!" for an address the browser rejects');
    it.todo('shows a friendly message when the network fails');
});

// tests/journeys/login-journey.test.tsx
describe('known gaps', () => {
    it.todo('goes from /login to / once after login');
});
```

### Step notes

Filled in after each step passes its check: the final code and anything that went wrong. Nothing yet.

### Mistakes caught so far

None yet.

## Tips for page tests

- **Query like a user.** Use role and name first, then the label. If neither finds the element, suspect the markup before the test.
- **Always `await`** user-event calls and `findBy…` queries. A missing `await` makes a test pass or fail at random.
- **Wait for the end before counting.** Wait for the last visible effect (the next page, a toast, a message), then check `toHaveBeenCalledTimes`.
- **Assert what the user sees,** not component state. Don't read react-hook-form's internals or `isPending`. The access token (S3) is the exception, because the rest of the app reads it through `getAccessToken()`.
- **Debugging.** `screen.debug()` prints the current DOM. `logRoles(document.body)` (from `@testing-library/react`) lists every role with its accessible name. To run one test, use `pnpm --filter frontend test -t "Enter"`, or `it.only` for a while (never commit it).
- **See each test fail once,** as in the API plans. Steps 4 and 6–9 name a change that must make a specific test fail.
- **Fake data only:** `@example.com` emails, made-up ids and tokens.

| You see | Usual cause |
|---|---|
| `TypeError: window.matchMedia is not a function` | The `matchMedia` stub is missing from `tests/setup.ts` |
| `Found a label with the text of: Email, however no form control was found associated to that label.` | The label isn't linked to its input: the step 4 fix |
| `Unable to find an accessible element with the role "textbox" and name "Email"` | The same cause, seen through `getByRole` |
| `Found multiple elements with the role "textbox" and name "Email"` | `cleanup()` isn't called in `afterEach`, so the previous test's page is still there |
| `Invalid Chai property: toBeInTheDocument` (TypeScript: `Property 'toBeInTheDocument' does not exist`) | `@testing-library/jest-dom/vitest` isn't imported in `setup.ts`, or `setupFiles` doesn't list it |
| `ReferenceError: window is not defined` | `test.environment` isn't `'jsdom'` |
| `<Navigate> may be used only in the context of a <Router> component.` | `resolve.conditions` is missing from `vite.config.ts` |
| `[MSW] Error: intercepted a request without a matching request handler`, and a "fetch failed" toast | No handler for that URL or method. Compare the printed URL with the one in `server.use` |
| `[MSW] Warning: intercepted a request …` | `listen` got MSW 2's option name `onUnhandledRequest`; MSW 3 needs `onUnhandledFrame` |
| `Unable to find role="button" and name "Login"` in P1 | The pending button's name is `LoadingLoadingLogin`. Keep the element from before the click |
| A test fails at `findByRole(...)` and an `AssertionError` is printed above it | An `expect` failed inside an MSW handler. Save the request and assert after the page settles |
| `Unable to find an element with the text: …` for a toast or message | `getBy…` was used for something that appears later. Use `findBy…` |
| `The type 'readonly string[]' is 'readonly' …` in `vite.config.ts` | Pass `[...defaultClientConditions]`, not the list itself |
| A test passes alone but fails in the full run, or only sometimes | Shared state wasn't reset (token, cache), or there's a race. Read "A flaky test that found a bug" |

## Open decision

1. **Branch base.** The register branch and this one both add Vitest to `pnpm-lock.yaml`.
   - a. Merge `feature/be/auth-register-tests` first, then create `feature/fe/login-page-tests` from `main`. The lockfile then already has Vitest, and the review diff holds only the web work. **Recommended.**
   - b. Create the branch from `main` now, and resolve the `pnpm-lock.yaml` conflict at merge time by running `pnpm install`.
2. **The label fix in `RHFInput`.**
   - a. Fix it in this branch, as its own commit (step 4). It's a few lines, it fixes Register too, and the tests then query the fields the way users find them. **Recommended.**
   - b. Leave it, query by placeholder (`getByPlaceholderText('E-mail')`), and record a gap. The tests then don't follow the recommended queries, and the later fix has to change every query.
3. **How to fake the API.**
   - a. MSW at the network, as described in "Why MSW answers at the network". **Recommended.**
   - b. `vi.spyOn(globalThis, 'fetch')`: no extra package, but tests depend on how `apiFetch` calls `fetch`, and every response is built by hand.
4. **Where the tests live.**
   - a. `apps/web/tests/`, like `apps/api/tests/`. **Recommended:** the same layout in both apps.
   - b. Next to the code (`src/pages/Login.test.tsx`), which is common in React projects. Then `tsconfig.app.json` keeps `include: ["src"]`, and `test.include` becomes `src/**/*.test.{ts,tsx}`.
5. **Gaps G1–G3.** Record all three as `it.todo` here and fix them test-first in a follow-up branch, as in the API plans? **Recommended:** yes. G3 (the bounce after login) is the one users can notice, so it could be the first fix.
