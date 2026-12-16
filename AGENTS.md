# Contacts Tree agent guide

- Follow `docs/agents/project.md` for checks, sensitive paths, run instructions, and PR rules.
- Read `docs/product-decisions.md` before changing storage, OAuth scopes, or contact sync behavior.
- Keep graph persistence behind `GraphRepository` and photo archival behind `PhotoStore`.
- Never hotlink external social CDN image URLs (`licdn.com`, `cdninstagram.com`, `twimg.com`). Always archive cropped 512x512 JPEG bytes through `PhotoStore`.
- Keep all code, tests, docs, commit messages, and GitHub issues in English; keep user-facing app UI strings in Spanish.
