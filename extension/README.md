# Contacts Tree browser extension (Manifest V3)

Local Manifest V3 browser extension for manual one-click profile and 512x512 JPEG avatar capture on open Instagram, LinkedIn, X, and Facebook profile tabs.

## Privacy and security boundaries

- **Manual click only.** No background service worker, no timers, no automatic navigation, and no follower or batch scraping.
- **Minimal permissions.** Uses only `activeTab` plus narrow `host_permissions` for Instagram, LinkedIn, X, Facebook, and Contacts Tree origins (`https://contacts-tree.vercel.app`, `http://localhost:5173`, `http://127.0.0.1:5173`).
- **No external CDN hotlinks.** Expiring CDN URLs (`licdn.com`, `cdninstagram.com`, `twimg.com`, `fbcdn.net`) never leave the active tab. The extension crops the profile picture locally to a 512x512 JPEG under 512 KB and sends only the JPEG bytes to Contacts Tree.

## Load unpacked in Developer Mode ($0)

1. Open your browser's extensions page:
   - **Chrome:** `chrome://extensions`
   - **Brave:** `brave://extensions`
   - **Arc:** `arc://extensions`
   - **Edge:** `edge://extensions`
2. Turn on **Developer mode**.
3. Click **Load unpacked** and select this `extension/` directory.
4. Pin **Contacts Tree — Captura de perfil** to the toolbar.

## Usage

1. Open Contacts Tree (for example `http://localhost:5173` during local development or `https://contacts-tree.vercel.app`).
2. Open an individual profile tab on Instagram, LinkedIn (`/in/...`), X, or Facebook.
3. Click the extension toolbar icon and click **Capturar perfil**.
4. Review the extracted name, handle, canonical URL, and cropped 512x512 JPEG preview.
5. Click **Enviar a Contacts Tree** (or **Copiar captura (JSON)** as a manual fallback), then link the profile and save or apply the candidate photo to Google Contacts in one click.

## Verification

Run `npm run verify:extension` (included in `npm run check`) to validate `extension/manifest.json`, permissions, referenced assets, JavaScript syntax, and static security rules.
