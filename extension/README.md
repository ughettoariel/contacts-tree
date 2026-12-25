# Contacts Tree browser extension (Manifest V3)

Local Manifest V3 browser extension for manual one-click profile capture and assisted bulk list capture with 512x512 JPEG avatar cropping on open Instagram, LinkedIn, X, and Facebook tabs.

## Privacy and security boundaries

- **User-initiated capture only.** No background service worker, no `setInterval` background loops, no automatic navigation, and no stored credentials or cookies. Assisted bulk list capture runs only while the user starts it on an open list tab and can be paused or stopped at any time.
- **Minimal permissions.** Uses only `activeTab` plus narrow `host_permissions` for Instagram, LinkedIn, X, Facebook, and Contacts Tree origins (`https://contacts-tree-ughetto.web.app`, `http://localhost:5173`, `http://127.0.0.1:5173`).
- **No external CDN hotlinks.** Expiring CDN URLs (`licdn.com`, `cdninstagram.com`, `twimg.com`, `fbcdn.net`) never leave the active tab. The extension crops profile pictures locally to 512x512 JPEG under 512 KB and sends only the JPEG bytes to Contacts Tree.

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

### Single profile capture

1. Open Contacts Tree (for example `http://localhost:5173` during local development or `https://contacts-tree-ughetto.web.app`).
2. Open an individual profile tab on Instagram, LinkedIn (`/in/...`), X, or Facebook.
3. Click the extension toolbar icon and click **Capturar perfil**.
4. Review the extracted name, handle, canonical URL, and cropped 512x512 JPEG preview.
5. Click **Enviar a Contacts Tree** (or **Copiar captura (JSON)** as a manual fallback), then link the profile and save or apply the candidate photo to Google Contacts in one click.

### Assisted bulk list capture

1. Open a supported list view on an authenticated tab:
   - Instagram: Seguidos (`/<handle>/following/`) or Seguidores (`/<handle>/followers/`)
   - LinkedIn: Connections (`/mynetwork/invite-connect/connections/`) or Following/Followers (`/mynetwork/network-manager/people-follow/...`)
   - X: Following (`/<handle>/following`) or Followers (`/<handle>/followers`)
   - Facebook: Friends (`/friends/list`, `/<handle>/friends`, or `/profile.php?id=...&sk=friends`)
2. Click the extension toolbar icon and click **Iniciar captura masiva**.
3. Watch the live profile counter and use **Pausar** / **Reanudar** or **Detener** whenever you want.
4. Click **Enviar lote a Contacts Tree** (or **Copiar lote (JSON)**) to open the bulk match review flow in Contacts Tree and apply matched links and 512x512 JPEG photos in one action.

## Verification

Run `npm run verify:extension` (included in `npm run check`) to validate `extension/manifest.json`, permissions, referenced assets, JavaScript syntax, and static security rules.
