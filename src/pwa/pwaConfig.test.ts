import { describe, expect, it } from 'vitest';
import projectDoc from '../../docs/agents/project.md?raw';
import indexHtml from '../../index.html?raw';
import manifestRaw from '../../public/manifest.webmanifest?raw';
import serviceWorkerRaw from '../../public/sw.js?raw';
import vercelConfigRaw from '../../vercel.json?raw';

interface ManifestIcon {
  src: string;
  sizes: string;
  type: string;
  purpose?: string;
}

interface WebAppManifest {
  id: string;
  name: string;
  short_name: string;
  description: string;
  lang: string;
  start_url: string;
  scope: string;
  display: string;
  background_color: string;
  theme_color: string;
  icons: ManifestIcon[];
}

interface VercelConfig {
  framework: string;
  buildCommand: string;
  outputDirectory: string;
  headers: Array<{
    source: string;
    headers: Array<{ key: string; value: string }>;
  }>;
  rewrites: Array<{ source: string; destination: string }>;
}

describe('PWA manifest, Vercel deploy config, and project docs', () => {
  it('defines a valid Spanish PWA manifest linked from index.html', () => {
    const manifest = JSON.parse(manifestRaw) as WebAppManifest;

    expect(manifest.name).toBe('Contacts Tree');
    expect(manifest.short_name).toBe('Contacts Tree');
    expect(manifest.lang).toBe('es');
    expect(manifest.display).toBe('standalone');
    expect(manifest.start_url).toBe('/');
    expect(manifest.scope).toBe('/');
    expect(manifest.theme_color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(manifest.background_color).toMatch(/^#[0-9a-f]{6}$/i);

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
  });

  it('configures Vercel Hobby static Vite deploy with SPA rewrite and PWA headers', () => {
    const vercelConfig = JSON.parse(vercelConfigRaw) as VercelConfig;

    expect(vercelConfig.framework).toBe('vite');
    expect(vercelConfig.buildCommand).toBe('npm run build');
    expect(vercelConfig.outputDirectory).toBe('dist');

    const serviceWorkerHeader = vercelConfig.headers.find((entry) => entry.source === '/sw.js');
    expect(serviceWorkerHeader?.headers).toContainEqual({
      key: 'Cache-Control',
      value: 'no-cache',
    });

    const manifestHeader = vercelConfig.headers.find(
      (entry) => entry.source === '/manifest.webmanifest',
    );
    expect(manifestHeader?.headers).toContainEqual({
      key: 'Content-Type',
      value: 'application/manifest+json; charset=utf-8',
    });

    expect(vercelConfig.rewrites).toContainEqual({
      source: '/(.*)',
      destination: '/index.html',
    });
  });

  it('restricts the service worker cache to same-origin GET requests and basic responses', () => {
    expect(serviceWorkerRaw).toContain("request.method !== 'GET'");
    expect(serviceWorkerRaw).toContain('requestUrl.origin !== self.location.origin');
    expect(serviceWorkerRaw).toContain("response.type === 'basic'");
    expect(serviceWorkerRaw).toContain('/manifest.webmanifest');
    expect(serviceWorkerRaw).toContain('/index.html');
  });

  it('documents the required eng-flow commands in docs/agents/project.md', () => {
    expect(projectDoc).toContain('Checks: npm run check');
    expect(projectDoc).toContain('Fast checks: npm run typecheck && npm run lint && npm test');
    expect(projectDoc).toContain('Worktree install: npm ci');
    expect(projectDoc).toContain('Run: npm run dev');
  });
});
