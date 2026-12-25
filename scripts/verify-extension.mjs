import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..');
const EXTENSION_DIR = path.join(REPO_ROOT, 'extension');

export const ALLOWED_EXTENSION_PERMISSIONS = ['activeTab'];

export const ALLOWED_HOST_PERMISSIONS = new Set([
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

const FORBIDDEN_HOST_PATTERNS = [
  '<all_urls>',
  '*://*/*',
  'http://*/*',
  'https://*/*',
  'file:///*',
];

const FORBIDDEN_CODE_PATTERNS = [
  { label: 'innerHTML assignment', pattern: /\.innerHTML\s*=/ },
  { label: 'outerHTML assignment', pattern: /\.outerHTML\s*=/ },
  { label: 'document.write call', pattern: /\bdocument\.write\s*\(/ },
  { label: 'eval call', pattern: /\beval\s*\(/ },
  { label: 'new Function constructor', pattern: /\bnew\s+Function\s*\(/ },
  { label: 'setInterval background loop', pattern: /\bsetInterval\s*\(/ },
  { label: 'all_urls wildcard', pattern: /<all_urls>/ },
];

function collectFilesRecursive(directory) {
  const results = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFilesRecursive(fullPath));
    } else {
      results.push(fullPath);
    }
  }
  return results;
}

export function validateExtensionPackage(extensionDir = EXTENSION_DIR) {
  const errors = [];
  const manifestPath = path.join(extensionDir, 'manifest.json');

  if (!fs.existsSync(manifestPath)) {
    return { ok: false, errors: ['Missing extension/manifest.json.'] };
  }

  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (error) {
    return {
      ok: false,
      errors: [`Invalid JSON in extension/manifest.json: ${error instanceof Error ? error.message : String(error)}`],
    };
  }

  if (manifest.manifest_version !== 3) {
    errors.push(`manifest_version must be 3 (received ${String(manifest.manifest_version)}).`);
  }

  if (!Array.isArray(manifest.permissions)) {
    errors.push('permissions must be an array.');
  } else {
    const permissionsSorted = [...manifest.permissions].sort();
    const expectedSorted = [...ALLOWED_EXTENSION_PERMISSIONS].sort();
    if (JSON.stringify(permissionsSorted) !== JSON.stringify(expectedSorted)) {
      errors.push(
        `permissions must strictly be ${JSON.stringify(expectedSorted)} (received ${JSON.stringify(manifest.permissions)}).`,
      );
    }
  }

  if (Array.isArray(manifest.optional_permissions) && manifest.optional_permissions.length > 0) {
    errors.push('optional_permissions must not be declared.');
  }

  if ('background' in manifest) {
    errors.push('background service worker must not be declared (manual click capture only).');
  }

  if ('web_accessible_resources' in manifest) {
    errors.push('web_accessible_resources must not be declared.');
  }

  const csp = manifest.content_security_policy?.extension_pages;
  if (typeof csp !== 'string' || !csp.includes("script-src 'self'") || !csp.includes("object-src 'none'")) {
    errors.push("content_security_policy.extension_pages must enforce script-src 'self' and object-src 'none'.");
  }

  if (!Array.isArray(manifest.host_permissions) || manifest.host_permissions.length === 0) {
    errors.push('host_permissions must be a non-empty allowlist.');
  } else {
    for (const host of manifest.host_permissions) {
      if (typeof host !== 'string') {
        errors.push(`Invalid host_permissions entry: ${String(host)}`);
        continue;
      }
      if (FORBIDDEN_HOST_PATTERNS.includes(host) || host.includes('*.')) {
        errors.push(`Forbidden wildcard host permission: ${host}`);
        continue;
      }
      if (!ALLOWED_HOST_PERMISSIONS.has(host)) {
        errors.push(`Unexpected host permission outside allowlist: ${host}`);
      }
    }
  }

  const referencedAssets = new Set();
  if (manifest.action?.default_popup) {
    referencedAssets.add(manifest.action.default_popup);
  } else {
    errors.push('action.default_popup must be defined.');
  }

  for (const iconPath of Object.values(manifest.icons ?? {})) {
    if (typeof iconPath === 'string') {
      referencedAssets.add(iconPath);
    }
  }
  for (const iconPath of Object.values(manifest.action?.default_icon ?? {})) {
    if (typeof iconPath === 'string') {
      referencedAssets.add(iconPath);
    }
  }

  if (!Array.isArray(manifest.content_scripts) || manifest.content_scripts.length === 0) {
    errors.push('content_scripts must be declared.');
  } else {
    for (const scriptEntry of manifest.content_scripts) {
      for (const match of scriptEntry.matches ?? []) {
        if (!ALLOWED_HOST_PERMISSIONS.has(match)) {
          errors.push(`content_scripts match outside host allowlist: ${match}`);
        }
      }
      for (const jsFile of scriptEntry.js ?? []) {
        referencedAssets.add(jsFile);
      }
    }
  }

  for (const relativeAsset of referencedAssets) {
    const resolved = path.resolve(extensionDir, relativeAsset);
    if (!resolved.startsWith(`${extensionDir}${path.sep}`)) {
      errors.push(`Referenced asset escapes extension directory: ${relativeAsset}`);
      continue;
    }
    if (!fs.existsSync(resolved)) {
      errors.push(`Missing referenced asset in extension/: ${relativeAsset}`);
    }
  }

  const allFiles = collectFilesRecursive(extensionDir);
  for (const filePath of allFiles) {
    if (!filePath.endsWith('.js')) {
      continue;
    }
    const relativePath = path.relative(extensionDir, filePath);
    try {
      execFileSync(process.execPath, ['--check', filePath], { stdio: 'pipe' });
    } catch (error) {
      errors.push(`JavaScript syntax error in extension/${relativePath}: ${String(error)}`);
    }

    const content = fs.readFileSync(filePath, 'utf8');
    for (const check of FORBIDDEN_CODE_PATTERNS) {
      if (check.pattern.test(content)) {
        errors.push(`Forbidden pattern (${check.label}) found in extension/${relativePath}.`);
      }
    }
  }

  const popupCssPath = path.join(extensionDir, 'popup', 'popup.css');
  if (fs.existsSync(popupCssPath)) {
    const popupCss = fs.readFileSync(popupCssPath, 'utf8');
    if (!/\[hidden\]\s*\{\s*display:\s*none\s*!important;\s*\}/.test(popupCss)) {
      errors.push('extension/popup/popup.css must enforce [hidden] { display: none !important; } so flex containers stay hidden.');
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    manifest,
    checkedFiles: allFiles.length,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = validateExtensionPackage();
  if (!result.ok) {
    for (const error of result.errors) {
      console.error(`[verify-extension] ${error}`);
    }
    process.exit(1);
  }
  console.log(
    `[verify-extension] OK: Manifest V3 verified (${result.checkedFiles} files checked, permissions=${JSON.stringify(result.manifest.permissions)}).`,
  );
}
