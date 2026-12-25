import { describe, expect, it } from 'vitest';
import firebasercRaw from '../../.firebaserc?raw';
import projectDoc from '../../docs/agents/project.md?raw';
import productDecisionsDoc from '../../docs/product-decisions.md?raw';
import firebaseConfigRaw from '../../firebase.json?raw';
import indexHtml from '../../index.html?raw';
import packageJsonRaw from '../../package.json?raw';
import manifestRaw from '../../public/manifest.webmanifest?raw';
import serviceWorkerRaw from '../../public/sw.js?raw';
import readmeDoc from '../../README.md?raw';

interface ManifestIcon {
  src: string;
  sizes: string;
  type: string;
  purpose?: string;
}

interface ManifestShortcut {
  name: string;
  short_name?: string;
  description?: string;
  url: string;
  icons?: ManifestIcon[];
}

interface WebAppManifest {
  id: string;
  name: string;
  short_name: string;
  description: string;
  lang: string;
  dir?: string;
  start_url: string;
  scope: string;
  display: string;
  orientation?: string;
  background_color: string;
  theme_color: string;
  categories?: string[];
  icons: ManifestIcon[];
  shortcuts?: ManifestShortcut[];
}

interface FirebaseHostingConfig {
  firestore: {
    rules: string;
  };
  hosting: {
    public: string;
    ignore?: string[];
    headers: Array<{
      source: string;
      headers: Array<{ key: string; value: string }>;
    }>;
    rewrites: Array<{ source: string; destination: string }>;
  };
}

interface FirebaseRcConfig {
  projects: {
    default: string;
  };
}

function parseCspDirectives(cspValue: string): Map<string, string[]> {
  const directives = new Map<string, string[]>();
  for (const rawPart of cspValue.split(';')) {
    const trimmed = rawPart.trim();
    if (!trimmed) {
      continue;
    }
    const [directiveName, ...tokens] = trimmed.split(/\s+/);
    if (directives.has(directiveName)) {
      throw new Error(`Duplicate CSP directive: ${directiveName}`);
    }
    directives.set(directiveName, tokens);
  }
  return directives;
}

describe('PWA manifest, Firebase Hosting security headers & CSP, and project docs', () => {
  it('defines a valid Spanish PWA manifest with shortcuts and icons linked from index.html', () => {
    const manifest = JSON.parse(manifestRaw) as WebAppManifest;

    expect(manifest.name).toBe('Contacts Tree');
    expect(manifest.short_name).toBe('Contacts Tree');
    expect(manifest.lang).toBe('es');
    expect(manifest.dir).toBe('ltr');
    expect(manifest.display).toBe('standalone');
    expect(manifest.start_url).toBe('/');
    expect(manifest.scope).toBe('/');
    expect(manifest.theme_color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(manifest.background_color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(manifest.categories).toEqual(expect.arrayContaining(['productivity', 'social']));
    expect(manifest.shortcuts?.length).toBeGreaterThanOrEqual(1);
    expect(manifest.shortcuts?.[0]?.url).toBe('/');

    expect(manifest.icons).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          src: '/icons/icon-192.png',
          sizes: '192x192',
          type: 'image/png',
        }),
        expect.objectContaining({
          src: '/icons/icon-512.png',
          sizes: '512x512',
          type: 'image/png',
        }),
        expect.objectContaining({
          src: '/icons/icon-maskable-512.png',
          sizes: '512x512',
          type: 'image/png',
          purpose: 'maskable',
        }),
      ]),
    );

    expect(indexHtml).toContain('<html lang="es">');
    expect(indexHtml).toContain('viewport-fit=cover');
    expect(indexHtml).toContain('<meta name="apple-mobile-web-app-capable" content="yes" />');
    expect(indexHtml).toContain(
      '<meta name="apple-mobile-web-app-status-bar-style" content="default" />',
    );
    expect(indexHtml).toContain(
      '<meta name="apple-mobile-web-app-title" content="Contacts Tree" />',
    );
    expect(indexHtml).not.toContain('user-scalable=no');
    expect(indexHtml).not.toContain('maximum-scale=1');
    expect(indexHtml).toContain('<link rel="manifest" href="/manifest.webmanifest" />');
    expect(indexHtml).toContain(`<meta name="theme-color" content="${manifest.theme_color}" />`);
    expect(indexHtml).toContain('<script type="module" src="/src/main.tsx"></script>');
    expect(indexHtml).toContain('<script src="https://accounts.google.com/gsi/client" defer></script>');
  });

  it('configures Firebase Hosting static Vite deploy with SPA rewrite, cache policies, Firestore rules, and hardened HTTP security headers', () => {
    expect(Object.keys(import.meta.glob('../../vercel.json'))).toEqual([]);

    const firebaseRc = JSON.parse(firebasercRaw) as FirebaseRcConfig;
    expect(firebaseRc.projects.default).toBe('contacts-tree-ughetto');

    const firebaseConfig = JSON.parse(firebaseConfigRaw) as FirebaseHostingConfig;
    expect(firebaseConfig.firestore.rules).toBe('firestore.rules');
    expect(firebaseConfig.hosting.public).toBe('dist');

    const globalHeadersEntry = firebaseConfig.hosting.headers.find(
      (entry) => entry.source === '**',
    );
    expect(globalHeadersEntry).toBeDefined();
    const globalHeaderMap = new Map(
      (globalHeadersEntry?.headers ?? []).map((header) => [header.key, header.value]),
    );

    expect(globalHeaderMap.get('X-Content-Type-Options')).toBe('nosniff');
    expect(globalHeaderMap.get('X-Frame-Options')).toBe('DENY');
    expect(globalHeaderMap.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(globalHeaderMap.get('Cross-Origin-Opener-Policy')).toBe('same-origin-allow-popups');
    expect(globalHeaderMap.get('Cross-Origin-Resource-Policy')).toBe('same-origin');
    expect(globalHeaderMap.get('Strict-Transport-Security')).toBe(
      'max-age=31536000; includeSubDomains',
    );

    const permissionsPolicy = globalHeaderMap.get('Permissions-Policy') ?? '';
    expect(permissionsPolicy).toBe(
      'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    );

    const cspRaw = globalHeaderMap.get('Content-Security-Policy') ?? '';
    expect(cspRaw.length).toBeGreaterThan(50);
    const directives = parseCspDirectives(cspRaw);

    expect(directives.get('default-src')).toEqual(["'self'"]);
    expect(directives.get('base-uri')).toEqual(["'none'"]);
    expect(directives.get('object-src')).toEqual(["'none'"]);
    expect(directives.get('frame-ancestors')).toEqual(["'none'"]);
    expect(directives.get('form-action')).toEqual(["'self'"]);
    expect(directives.get('manifest-src')).toEqual(["'self'"]);
    expect(directives.get('worker-src')).toEqual(["'self'"]);
    expect(directives.has('upgrade-insecure-requests')).toBe(true);

    const scriptSrc = directives.get('script-src') ?? [];
    expect(scriptSrc).toContain("'self'");
    expect(scriptSrc).toContain('https://accounts.google.com/gsi/');
    expect(scriptSrc).toContain('https://apis.google.com/js/');
    expect(scriptSrc).toContain('https://apis.google.com/_/scs/');
    expect(scriptSrc).not.toContain('https://apis.google.com');
    expect(scriptSrc).not.toContain("'unsafe-inline'");
    expect(scriptSrc).not.toContain("'unsafe-eval'");
    expect(scriptSrc).not.toContain('*');

    const styleSrc = directives.get('style-src') ?? [];
    expect(styleSrc).toEqual(
      expect.arrayContaining([
        "'self'",
        'https://fonts.googleapis.com',
        'https://accounts.google.com/gsi/style',
      ]),
    );

    expect(directives.get('font-src')).toEqual(["'self'", 'https://fonts.gstatic.com']);

    const imgSrc = directives.get('img-src') ?? [];
    expect(imgSrc).toEqual(
      expect.arrayContaining([
        "'self'",
        'data:',
        'blob:',
        'https://lh3.googleusercontent.com',
        'https://*.googleusercontent.com',
      ]),
    );
    expect(imgSrc).not.toContain('*');
    expect(imgSrc.join(' ')).not.toMatch(/licdn\.com|cdninstagram\.com|twimg\.com|fbcdn\.net/);

    const connectSrc = directives.get('connect-src') ?? [];
    expect(connectSrc).toEqual(
      expect.arrayContaining([
        "'self'",
        'https://accounts.google.com',
        'https://oauth2.googleapis.com',
        'https://people.googleapis.com',
        'https://www.googleapis.com',
        'https://firestore.googleapis.com',
        'https://identitytoolkit.googleapis.com',
        'https://securetoken.googleapis.com',
        'https://*.googleapis.com',
        'https://*.firebaseapp.com',
        'https://api.github.com',
        'https://public.api.bsky.app',
        'https://avatars.githubusercontent.com',
        'https://cdn.bsky.app',
      ]),
    );

    const frameSrc = directives.get('frame-src') ?? [];
    expect(frameSrc).toEqual(
      expect.arrayContaining([
        "'self'",
        'https://accounts.google.com',
        'https://*.firebaseapp.com',
      ]),
    );
    expect(frameSrc).not.toContain('*');

    const assetsHeader = firebaseConfig.hosting.headers.find(
      (entry) => entry.source === '/assets/**',
    );
    expect(assetsHeader?.headers).toContainEqual({
      key: 'Cache-Control',
      value: 'public, max-age=31536000, immutable',
    });

    const serviceWorkerHeader = firebaseConfig.hosting.headers.find(
      (entry) => entry.source === '/sw.js',
    );
    expect(serviceWorkerHeader?.headers).toContainEqual({
      key: 'Cache-Control',
      value: 'no-cache',
    });

    const manifestHeader = firebaseConfig.hosting.headers.find(
      (entry) => entry.source === '/manifest.webmanifest',
    );
    expect(manifestHeader?.headers).toContainEqual({
      key: 'Content-Type',
      value: 'application/manifest+json; charset=utf-8',
    });
    expect(manifestHeader?.headers).toContainEqual({
      key: 'Cache-Control',
      value: 'no-cache',
    });

    expect(firebaseConfig.hosting.rewrites).toContainEqual({
      source: '**',
      destination: '/index.html',
    });
  });

  it('restricts the service worker cache to same-origin GET static assets and bypasses API/auth hosts', () => {
    expect(serviceWorkerRaw).toContain("request.method !== 'GET'");
    expect(serviceWorkerRaw).toContain('requestUrl.origin !== self.location.origin');
    expect(serviceWorkerRaw).toContain("response.type !== 'basic'");
    expect(serviceWorkerRaw).toContain('/manifest.webmanifest');
    expect(serviceWorkerRaw).toContain('/index.html');
    expect(serviceWorkerRaw).toContain('googleapis.com');
    expect(serviceWorkerRaw).toContain('firebaseio.com');
    expect(serviceWorkerRaw).toContain('api.github.com');
    expect(serviceWorkerRaw).toContain('bsky.app');
  });

  it('documents the required agy-flow commands in docs/agents/project.md', () => {
    expect(projectDoc).toContain('Checks: npm run check');
    expect(projectDoc).toContain('Fast checks: npm run typecheck && npm run lint && npm test');
    expect(projectDoc).toContain('Worktree install: npm ci');
    expect(projectDoc).toContain('Run: npm run dev');
  });

  it('defines the manual Firebase Hosting deploy script and documents the web.app origin', () => {
    const pkg = JSON.parse(packageJsonRaw) as { scripts: Record<string, string> };
    expect(pkg.scripts.deploy).toBe(
      'npm run build && npx firebase-tools deploy --only hosting,firestore:rules',
    );
    expect(productDecisionsDoc).toContain('Firebase Hosting');
    expect(productDecisionsDoc).toContain('https://contacts-tree-ughetto.web.app');
    expect(productDecisionsDoc).not.toMatch(/\bVercel\b/i);
    expect(readmeDoc).toContain('Firebase Hosting');
    expect(readmeDoc).toContain('https://contacts-tree-ughetto.web.app');
    expect(readmeDoc).toContain('npm run deploy');
    expect(readmeDoc).not.toMatch(/\bVercel\b/i);
  });
});
