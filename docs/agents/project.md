# Project

Checks: npm run check
Fast checks: npm run typecheck && npm run lint && npm test
Worktree install: npm ci
UI paths: src/, index.html, public/
Tickets: github
Sensitive paths: .github/workflows, firestore.rules, src/adapters/, src/auth/, extension/manifest.json, package.json, AGENTS.md, docs/agents/project.md, docs/product-decisions.md
Run: npm run dev
Route: remote
Default delivery: full-stop
Max concurrent workers: 2

## Known behaviors

- `npm run check` runs TypeScript typechecking (`tsc`), `oxlint`, `verify:extension`, Vitest unit tests, and `vite build`.
- User-facing UI text is written in Spanish; code, tests, docs, commits, and GitHub issues are written in English.
- Contact sync uses Google People API (`https://www.googleapis.com/auth/contacts`, Sensitive scope, no CASA audit) and archives profile photos via `PhotoStore` (defaulting to Google Drive `drive.file`) so external social CDN URLs are never hotlinked.

## PR rules

Template: .github/PULL_REQUEST_TEMPLATE.md
Titles: plain-language conventional title (`type(scope): summary`, for example `feat(auth): add Firebase Spark auth and Firestore graph sync`)
Title pattern: ^(feat|fix|chore|docs|refactor|test|ci|build|perf|style|revert)(\([a-zA-Z0-9._/-]+\))?!?: \S+
Body: `## Problem`, `## Fix`, `## Verification`, optional `## Notes`, `Closes #`, and `Created with <model> in <tool>.`
