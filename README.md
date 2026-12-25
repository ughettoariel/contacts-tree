# Contacts Tree

Interactive visual graph and tree editor for Google Contacts and Apple vCard files, built as a browser PWA with Firebase Spark cloud persistence.

## Features

- Graph and focused tree views for family, work, and social connections.
- Bidirectional relationship editing that updates both contact cards at once with matching inverse labels and queues both contacts for Google Contacts sync.
- Client-side `512x512` JPEG square photo cropping from file uploads, mobile camera capture, or clipboard paste (`Ctrl+V` / `Cmd+V`), archived in the user's Google Drive (`drive.file`) through `PhotoStore` and uploaded to Google Contacts via `people.updateContactPhoto`.
- Direct Google Contacts sync through Google Identity Services (`initTokenClient`) and the Google People API, with OAuth access tokens kept strictly in memory and `etag` conflict detection.
- vCard 3.0 (`.vcf`) import and export preserving Apple `X-ABRELATEDNAMES` labels and embedded photos.

## Google Contacts and Drive setup

1. Open Google Cloud Console and enable **Google People API** and **Google Drive API**.
2. Configure the OAuth consent screen as **External** in **Testing** mode (up to 100 testers at $0) and add your Gmail address as a test user.
3. Add these scopes to the consent screen:
   - `https://www.googleapis.com/auth/contacts` (Sensitive scope, free standard OAuth verification, no CASA security audit required).
   - `https://www.googleapis.com/auth/drive.file` (non-sensitive scope, limits access to files created by Contacts Tree for `512x512` JPEG avatar archival at $0).
4. Create an OAuth 2.0 Client ID of type **Web application** and add your app origins under **Authorized JavaScript origins** (`http://localhost:5173` for local development and `https://contacts-tree-ughetto.web.app` for production).
5. Set `VITE_GOOGLE_CLIENT_ID` in `.env.local` before building so the manual Client ID input is hidden for end users, or paste the public Client ID directly into the Google Contacts connection form during local development.

## Firebase Hosting deployment

Contacts Tree deploys statically to Firebase Hosting on the Spark plan ($0) using the default project `contacts-tree-ughetto` in `.firebaserc` (`https://contacts-tree-ughetto.web.app`). Deploys run manually from a developer machine with Firebase CLI:

1. Authenticate with Firebase CLI once: `npx firebase-tools login`.
2. Ensure `VITE_GOOGLE_CLIENT_ID` is set in `.env.local` (or `.env.production.local`) before building so end users see the one-click Google Contacts connect button without a Client ID field.
3. Run `npm run deploy` (`npm run build && npx firebase-tools deploy --only hosting,firestore:rules`) to publish the Vite bundle, security headers, and `firestore.rules`.

On Firebase Hosting, the app loads its Firebase web config from `/__/firebase/init.json` automatically when `VITE_FIREBASE_*` build variables are omitted. Setting `VITE_FIREBASE_*` in `.env.local` still takes precedence for local development and tests.

## Opening access beyond 100 testers

When ready for public users beyond Google OAuth Testing mode:

1. Host a public Privacy Policy and Homepage on a verified domain in Google Search Console.
2. Submit the consent screen for standard Google OAuth verification covering `https://www.googleapis.com/auth/contacts`. Because `contacts` is classified as Sensitive (not Restricted) and `drive.file` is non-sensitive, no paid CASA security assessment is required.
