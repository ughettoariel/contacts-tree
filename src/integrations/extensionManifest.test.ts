import { describe, expect, it } from 'vitest';
import appBridgeSource from '../../extension/content/app-bridge.js?raw';
import extractorSource from '../../extension/content/extractor.js?raw';
import manifestRaw from '../../extension/manifest.json?raw';
import popupHtml from '../../extension/popup/popup.html?raw';
import popupSource from '../../extension/popup/popup.js?raw';
import extensionReadme from '../../extension/README.md?raw';

interface ExtensionManifest {
  manifest_version: number;
  name: string;
  version: string;
  description: string;
  permissions: string[];
  optional_permissions?: string[];
  host_permissions: string[];
  background?: unknown;
  web_accessible_resources?: unknown;
  content_security_policy?: { extension_pages?: string };
  action?: {
    default_title?: string;
    default_popup?: string;
    default_icon?: Record<string, string>;
  };
  content_scripts: Array<{
    matches: string[];
    js: string[];
    run_at?: string;
  }>;
}

const ALLOWED_HOSTS = new Set([
  'https://www.instagram.com/*',
  'https://instagram.com/*',
  'https://www.linkedin.com/*',
  'https://linkedin.com/*',
  'https://x.com/*',
  'https://twitter.com/*',
  'https://www.facebook.com/*',
  'https://facebook.com/*',
  'https://m.facebook.com/*',
  'https://contacts-tree-ughetto.web.app/*',
  'http://localhost:5173/*',
  'http://127.0.0.1:5173/*',
]);

function validateManifestSecurity(manifest: ExtensionManifest): string[] {
  const errors: string[] = [];
  if (manifest.manifest_version !== 3) {
    errors.push('manifest_version must be 3');
  }
  if (JSON.stringify(manifest.permissions) !== JSON.stringify(['activeTab'])) {
    errors.push('permissions must be strictly ["activeTab"]');
  }
  if (manifest.optional_permissions && manifest.optional_permissions.length > 0) {
    errors.push('optional_permissions must not be declared');
  }
  if ('background' in manifest) {
    errors.push('background service worker must not be declared');
  }
  if ('web_accessible_resources' in manifest) {
    errors.push('web_accessible_resources must not be declared');
  }
  const csp = manifest.content_security_policy?.extension_pages ?? '';
  if (!csp.includes("script-src 'self'") || !csp.includes("object-src 'none'")) {
    errors.push('extension_pages CSP must enforce script-src self and object-src none');
  }
  for (const host of manifest.host_permissions) {
    if (host === '<all_urls>' || host.includes('*://*') || host.includes('*.')) {
      errors.push(`forbidden wildcard host permission: ${host}`);
    } else if (!ALLOWED_HOSTS.has(host)) {
      errors.push(`unexpected host permission: ${host}`);
    }
  }
  return errors;
}

describe('extension/manifest.json permission and Manifest V3 validation', () => {
  it('enforces Manifest V3, activeTab-only permissions, narrow host allowlist, and no background crawling', () => {
    const manifest = JSON.parse(manifestRaw) as ExtensionManifest;

    expect(validateManifestSecurity(manifest)).toEqual([]);
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.permissions).toEqual(['activeTab']);
    expect(manifest.background).toBeUndefined();
    expect(manifest.web_accessible_resources).toBeUndefined();
    expect(manifest.action?.default_popup).toBe('popup/popup.html');

    expect(manifest.host_permissions).toEqual(
      expect.arrayContaining([
        'https://www.instagram.com/*',
        'https://www.linkedin.com/*',
        'https://x.com/*',
        'https://www.facebook.com/*',
        'https://contacts-tree-ughetto.web.app/*',
        'http://localhost:5173/*',
        'http://127.0.0.1:5173/*',
      ]),
    );

    for (const contentScript of manifest.content_scripts) {
      for (const match of contentScript.matches) {
        expect(manifest.host_permissions).toContain(match);
      }
    }
  });

  it('rejects tampered manifests that add <all_urls>, extra permissions, or a background worker', () => {
    const original = JSON.parse(manifestRaw) as ExtensionManifest;
    const tampered: ExtensionManifest = {
      ...original,
      permissions: ['activeTab', 'tabs', 'storage'],
      host_permissions: ['<all_urls>', 'https://*.vercel.app/*'],
      background: { service_worker: 'background.js' },
    };

    const errors = validateManifestSecurity(tampered);
    expect(errors).toEqual(
      expect.arrayContaining([
        'permissions must be strictly ["activeTab"]',
        'background service worker must not be declared',
        'forbidden wildcard host permission: <all_urls>',
        'forbidden wildcard host permission: https://*.vercel.app/*',
      ]),
    );
  });

  it('keeps popup and content scripts free of innerHTML, eval, background loops, and CDN URL leakage', () => {
    for (const source of [extractorSource, appBridgeSource, popupSource]) {
      expect(source).not.toMatch(/\.innerHTML\s*=/);
      expect(source).not.toMatch(/\.outerHTML\s*=/);
      expect(source).not.toMatch(/\beval\s*\(/);
      expect(source).not.toMatch(/\bsetInterval\s*\(/);
      expect(source).not.toContain('<all_urls>');
    }

    expect(extractorSource).toContain('sender.id !== chrome.runtime.id');
    expect(appBridgeSource).toContain('sender.id !== chrome.runtime.id');
    expect(appBridgeSource).toContain('window.location.origin');
    expect(popupHtml).toContain('lang="es"');
    expect(popupHtml).toContain('Capturar perfil');
    expect(popupHtml).toContain('Iniciar captura masiva');
    expect(popupHtml).toContain('Enviar a Contacts Tree');
    expect(popupHtml).toContain('https://contacts-tree-ughetto.web.app');
    expect(popupHtml).not.toContain('contacts-tree.vercel.app');
    expect(popupSource).not.toContain('contacts-tree.vercel.app');
    expect(appBridgeSource).not.toContain('contacts-tree.vercel.app');
    expect(extensionReadme).not.toContain('contacts-tree.vercel.app');
    expect(extensionReadme).toContain('chrome://extensions');
    expect(extensionReadme).toContain('brave://extensions');
    expect(extensionReadme).toContain('arc://extensions');
    expect(extensionReadme).toContain('edge://extensions');
  });
});
