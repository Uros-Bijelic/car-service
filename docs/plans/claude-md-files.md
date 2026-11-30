# CLAUDE.md initial setup

## Goal

Claude Code sessions in this repo need correct, consistent instructions from the three CLAUDE.md files: which commands to run and from where, which commands to leave to the developer, and how to follow the plan → implement → review workflow.

This is the initial setup of those files. The deliverable is the full content of `CLAUDE.md`, `apps/web/CLAUDE.md` and `apps/api/CLAUDE.md`, plus the `.gitignore` change for plan docs. Review the whole files, not only the changed hunks.

## Current flow

### Review scope

- Branch `feature/claude-md-files` has no commits yet: HEAD and `main` are both `8bca63c`. The change is the unstaged working tree (`git diff`); nothing is staged.
- Changed tracked files: `.gitignore`, `CLAUDE.md`, `apps/api/CLAUDE.md`, `apps/web/CLAUDE.md`.
- Files the workflow depends on: `.claude/agents/code-reviewer.md`, `docs/plans/_template.md` and this plan. They were git-ignored when this plan was written; they are now untracked but not ignored, so they can be committed (see Open decision 4).
- Docs only, plus one `package.json` change: `apps/api/package.json` gained a `typecheck` script. The runtime checklists in step 3 of `code-reviewer.md` don't apply to the rest. The runtime checklists in step 3 of `code-reviewer.md` don't apply. Check each statement against the code instead, and grade a finding by what Claude would do wrong by following the text.

### How Claude loads these files

- Root `CLAUDE.md` loads in every session. `apps/*/CLAUDE.md` loads when Claude reads files in that app.
- HTML comments are dropped on load. Observed while writing this plan: the loaded root `CLAUDE.md` began at line 27 (`# Project Guide`), so nothing in lines 1-25 (`<!-- … -->`) reached Claude.

### Where to check claims

- Scripts: root `package.json` (only a `test` script that exits 1), `apps/api/package.json`, `apps/web/package.json`.
- Binaries for `pnpm exec` (verified 2026-11-30; `node_modules` is ignored): eslint, prettier and tsc are in `apps/api/node_modules/.bin`. There is no root `node_modules/.bin`, and prettier is not a dependency of `apps/web`.
- Packages: `pnpm-workspace.yaml`; `packages/types/package.json` (`@packages/types`, the only shared package); `packages/shared/` holds only a `tsconfig.json`.
- API facts: `apps/api/tsconfig.json`, `apps/api/drizzle.config.ts`, `apps/api/env.ts`, `apps/api/src/app.ts`, `apps/api/src/db/db.ts`.
- Web facts: `apps/web/vite.config.ts`, `apps/web/tsconfig.paths.json`, `apps/web/src/lib/apiFetch.ts`, `apps/web/src/providers/Providers.tsx`.
- Ignore rules: `.gitignore:85` (`.claude/`) and `.gitignore:170-172`. `git ls-files apps/web/docs` lists 2 tracked files.

## Acceptance criteria

### Expected behavior

- Every command a CLAUDE.md file tells Claude to run exists as a script in the package it targets, and works from where Claude runs it. Claude's shell starts at the repo root.
- Every path, package name and config fact in the three files matches the repo.
- Every rule meant for Claude sits outside HTML comments.
- Commands that change the real database or never exit are gated everywhere they appear: `db:migrate` only after asking, `db:push` never, `pnpm dev` and `pnpm db:studio` run by the developer.
- The plan/review workflow resolves: the template that root `CLAUDE.md` points to exists, its checkbox steps fit the tick-when-done rule, and an active rule tells Claude to give `code-reviewer` the base ref (branch reviews) and plan path that its steps 2 and 5 use.
- Both app files answer the same questions in the same shape: where to run commands, how to verify a change, and which commands Claude must not run itself.

### Failure or edge case

- Fresh clone: the tracked root `CLAUDE.md` depends on `docs/plans/_template.md` and `.claude/agents/code-reviewer.md`. Both must be committed (Open decision 4); `.claude/settings.local.json` must stay ignored.
- The new ignore rule hides only what's intended. Check with `git check-ignore -v docs/plans/x.md apps/web/docs/new.md packages/types/docs/x.md`.

### Existing behavior to verify

- `git diff --stat` lists only the four files above.
- Guidance that is still true wasn't dropped (see the broken-scripts step).
- `apps/api/docs/` stays ignored, and the tracked files in `apps/web/docs/` stay tracked.

## Implementation steps

Written on 2026-11-30, after the edits were made. Each step is one change already in the working tree, with the check that confirms it. Tick a box once the review confirms its check.

### Root `CLAUDE.md`

- [x] Add `## Project Overview` (lines 29-31). Check: the stack it names matches the app files.
- [x] Add `## Feature plans` and the final newline. Check: `docs/plans/_template.md` exists with Goal, Current flow, Acceptance criteria, Implementation steps (checkboxes) and Open decision; an active rule (outside the comment) tells Claude what to pass `code-reviewer`. Result: the Code Review section now tells Claude to pass the goal, review scope, base ref (branch reviews) and plan path.
- [x] Edit the commented-out block (lines 1-25): `learn:` trigger for learning mode (line 14), "Tests" command (line 25), trailing space (line 5). Check: each rule meant to be active is outside `<!-- -->`, and every command listed exists. Result: the block was deleted. The base-ref rule moved into the active Code Review section; the "Verified commands" list was dropped because the root has no scripts. The learning-mode and "trace the current flow" rules were restored under Development Guidelines (Open decision 1).

### `apps/api/CLAUDE.md`

- [x] Drop the "See the root CLAUDE.md…" pointer (line 3). Check: root loads in every session and has no "style" or "auth flow overview" section, so nothing is lost.
- [x] Rewrite `## Commands`. Check: every script named exists in `apps/api/package.json`; the eslint/prettier lines work from where Claude runs them (see the binaries note); "Adding a feature" step 1 agrees with the ask-before-`db:migrate` rule. Result: the lines now use `pnpm --filter backend exec …` so they work from the repo root (not run, only the binaries were confirmed to exist); step 1 says "ask me before `pnpm db:migrate`".
- [x] Keep the note that `start`, `db:seed` and `db:migrate:debug` point at missing files. Check: do their targets `dist/index.js`, `src/db/seed.ts` and `scripts/debug-migrate.ts` exist? Result: none exist, so the note was still true and is restored in `apps/api/CLAUDE.md`.
- [x] Define done as `typecheck` and `lint` passing (line 19). Check: both scripts exist. Result: `typecheck` (`tsc --noEmit`) was added to `apps/api/package.json`.

### `apps/web/CLAUDE.md`

- [x] Drop the "See the root CLAUDE.md…" pointer (line 3). Check: as for the API file.
- [x] Add the where-to-run line. Check: the package name is `frontend`, and the line is formatted like the API one (code spans, plain sentence under Commands). Result: done.
- [x] Verify with `pnpm build`, `pnpm lint` and a manual check on localhost:5173. Check: both scripts exist, and the file says who starts the dev server for the manual check. Result: the `pnpm dev` line now says "Long-running: I run it myself."

### `.gitignore`

- [x] Ignore rules. Check: run `git check-ignore -v` on the paths from the acceptance criteria; does the file end with a newline? Result: the broad `docs` rule was removed, so `docs/`, `apps/web/docs/` and `packages/types/docs/` are not ignored. `apps/api/docs/` stays ignored (its own line). `.claude/` became `.claude/*` + `!.claude/agents/`, so `code-reviewer.md` can be committed and `.claude/settings.local.json` stays ignored. The file ends with a newline.

### Unchanged lines

- [x] Unchanged lines in both app files still match the code (checked 2026-11-30: CORS origin, `@/` alias and React Compiler, `@/env.js` alias, tsconfig flags, `rediss://` in `env.ts`, mount order, route layout, Redis-backed rate limiters, httpOnly cookies, the Redis blacklist key, the `ssl` removal, the paths in both Layout lists). Two small imprecisions were left as they are: the web providers chain omits the outer `ThemeProvider`, and `Header.tsx` uses a `ThemeToggle` from `components/common`. Checked at least: web line 7 (CORS origin) against `apps/api/src/app.ts`; web line 29 (`@/` alias via `vite-tsconfig-paths`, React Compiler) against `apps/web/vite.config.ts` and `apps/web/package.json`; API line 26 (`ssl: true`) against `apps/api/src/db/db.ts`; API line 31 (`@/env.js`) and lines 46-47 against `apps/api/tsconfig.json`; API line 40 against the mount order in `apps/api/src/app.ts`.

## Open decision

1. Root `CLAUDE.md` lines 1-25 are an HTML comment, so Claude never sees them. They hold:
   - the `learn:` learning-mode rule edited in this change
   - "pass goal, scope, base ref and plan path to `code-reviewer`"
   - "trace the current flow; if an API contract changes, check callers and tests"
   - a "Verified commands" list naming root scripts that don't exist

   Move the wanted rules into the active part and delete the block, delete it outright, or keep it as a note for people only?

   **Resolved:** the block was deleted. The base-ref rule is active in the Code Review section. The learning-mode rule and the "trace the current flow; check callers and tests" rule are restored under Development Guidelines.
2. `apps/api/CLAUDE.md` names `pnpm typecheck` as the type-check and as part of "done", but `apps/api/package.json` has no `typecheck` script (`build` runs `tsc` and writes to `dist/`). Add `"typecheck": "tsc --noEmit"` (a `package.json` change, beyond docs), or point the doc at a command that exists? Should `apps/web` get the same script for parity?

   **Resolved:** `"typecheck": "tsc --noEmit"` was added to `apps/api/package.json`. `apps/web` has no such script; its file uses `pnpm build` as the type-check.
3. `docs` in `.gitignore` matches every folder named `docs`, not only the root one. That includes `apps/web/docs/`, where 2 files are tracked and new files would be silently ignored. Anchor it as `/docs/` (root only), or ignore every `docs` folder on purpose?

   **Resolved:** the `docs` rule was removed. Only `apps/api/docs/` (working notes) stays ignored, on its own line.
4. Commit `docs/plans/_template.md` and `.claude/agents/code-reviewer.md` so the workflow in root `CLAUDE.md` works on a fresh clone, or keep them local-only?

   **Resolved: track both.** `.gitignore` now has `.claude/*` + `!.claude/agents/`, so `code-reviewer.md` is no longer ignored. Both files are still untracked: they need to be committed with the branch.
