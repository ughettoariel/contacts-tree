# Project

Checks: node --check data-model.js && node --check vcard.js && node --check google-api.js && node --check app.js
Fast checks: node --check data-model.js && node --check vcard.js && node --check google-api.js && node --check app.js
UI paths: src/, index.html, styles.css, app.js
Tickets: github
Sensitive paths: .github/workflows, firestore.rules, src/adapters/, src/auth/, extension/manifest.json, package.json, AGENTS.md, docs/agents/project.md, docs/product-decisions.md
Run: python3 -m http.server 0 --bind 127.0.0.1
Max concurrent workers: 2

## Known behaviors

- Until issue #1 scaffolds the React, TypeScript, Vite, and Vitest project, syntax checks run directly with `node --check` on the root static prototype files. Issue #1 updates `Checks:`, `Fast checks:`, `Worktree install:`, and `Run:` to the npm/Vite toolchain.
- User-facing UI text is written in Spanish; code, tests, docs, commits, and GitHub issues are written in English.
- Contact sync uses Google People API (`https://www.googleapis.com/auth/contacts`, Sensitive scope, no CASA audit) and archives profile photos via `PhotoStore` (defaulting to Google Drive `drive.file`) so external social CDN URLs are never hotlinked.

## PR rules

Template: .github/PULL_REQUEST_TEMPLATE.md
Titles: plain-language conventional title (`type(scope): summary`, for example `feat(auth): add Firebase Spark auth and Firestore graph sync`)
Title pattern: ^(feat|fix|chore|docs|refactor|test|ci|build|perf|style|revert)(\([a-zA-Z0-9._/-]+\))?!?: \S+
Body: `## Problem`, `## Fix`, `## Verification`, optional `## Notes`, `Closes #`, and `Created with <model> in <tool>.`
