# Project Guide

## Project Overview

- This is Car Service full stack project built with React.js and Node.js

## Monorepo Structure

- `apps/web` contains the frontend application.
- `apps/api` contains the backend Node.js application.
- `packages/` contains shared code used by frontend and backend.

## Monorepo Architecture

- This repository uses pnpm workspaces.
- Workspace packages are defined in `pnpm-workspace.yaml`.
- Applications are located in `apps/*`.
- Shared packages are located in `packages/*`.
- Use `workspace:*` when referencing local workspace packages.
- Do not duplicate shared functionality between applications.
- Before creating a new shared package, inspect existing packages.
- Keep dependencies scoped to the workspace package that needs them.

## Shared Packages

- Shared Zod schemas should live in `packages/`.
- Shared TypeScript types should live in `packages/`.
- Avoid duplicating types and validation schemas across applications.
- Before creating a new type or schema, check whether an existing shared definition can be reused.

## Package Manager

- This project uses pnpm.
- Always use pnpm for package management.
- Never use npm or yarn.
- Run package scripts with `pnpm --filter backend <script>` or `pnpm --filter frontend <script>`. The root has no real scripts.

## Development Guidelines

- Before implementing a feature, inspect the existing code.
- Look for similar implementations before creating new ones.
- Before proposing a change, trace the current flow and find a similar feature.
  If an API contract changes, check its callers and the relevant tests.
- In learning mode, give me a hint first and wait before writing code.
- Keep changes focused and avoid unrelated refactoring.
- Follow existing naming conventions and project architecture.
- Use TypeScript types instead of `any` whenever possible.

## Code Review

- When I request a code review, use the `code-reviewer` agent.
- Follow the review instructions defined in `.claude/agents/code-reviewer.md`.
- Pass it the goal, the review scope, the base ref (for a branch review) and the plan path if there is one.

## Security

- Never expose secrets, API keys or credentials.
- Never include production data in test fixtures or logs.

## Package Naming

- Use `@packages/*` as the namespace for internal workspace packages.
- Do not use `@repo/*` for internal packages.
- Keep package names consistent across package.json files and imports.

## Feature plans

- When I ask for a feature plan, use the sections in
  `docs/plans/_template.md`.
- After I approve the plan, save it as `docs/plans/<feature-name>.md`.
- Implement one step at a time and tick its checkbox once its check passes.
- When I ask for a review, pass that plan's path to `code-reviewer`.
