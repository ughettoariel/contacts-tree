# Product decisions

## Target architecture ($0 launch, personal-first public web app)

- **Distribution.** Web app and installable PWA built with React, TypeScript, and Vite, deployed on Vercel Hobby ($0, non-commercial while free).
- **Authentication and cloud graph.** Firebase Spark ($0, no credit card) using Firebase Auth (Google Sign-In) and Cloud Firestore with strict per-user security rules (`users/{uid}`) for the contact graph, bidirectional edges, node positions, and verified social links.
- **Storage adapter boundary.** Keep graph persistence behind `GraphRepository` and photo archival behind `PhotoStore` so the app can later move to Firebase Blaze, Cloudflare D1/R2, or another provider without rewriting graph or UI code.
- **Contacts sync.** Direct Google Contacts sync through Google People API (`https://www.googleapis.com/auth/contacts`, a Sensitive scope with free standard OAuth verification and no CASA audit). Users start in Google OAuth Testing mode (up to 100 testers at $0) and can submit free OAuth verification for public access. Because iPhone contacts backed by Google sync automatically, edits pushed to Google Contacts appear in Apple Contacts on iPhone.
- **Apple iCloud fallback.** Contacts stored exclusively in Apple iCloud use vCard `.vcf` import and export with `X-ABRELATEDNAMES` and `X-ABLabel` preservation. Native iOS `CNContactStore` sync is deferred until an Apple Developer account ($99/year) is warranted.
- **Contact photo archival.** Uploaded, pasted, or extension-captured profile photos are cropped to 512x512 JPEG on the client, archived via `PhotoStore` (defaulting to the user's own Google Drive through the non-sensitive `drive.file` scope at $0), and pushed to Google Contacts through `updateContactPhoto`. External social CDN URLs are never hotlinked.
- **Social matching and browser extension.** Bulk social lists are imported locally in the browser from official privacy exports (Instagram `following.json`, Facebook `friends.json`, LinkedIn `Connections.csv`, X `following.js`) plus public APIs (GitHub, Bluesky). A Manifest V3 browser extension lives in `extension/` for free Developer Mode testing and one-click manual profile and photo capture without automated scraping.
- **App localization.** All UI copy is in Rioplatense/Spanish; code, docs, tests, commits, and GitHub issues are in English.
