import type { FirebaseOptions } from 'firebase/app';

export const REQUIRED_FIREBASE_ENV_KEYS = [
  'VITE_FIREBASE_API_KEY',
  'VITE_FIREBASE_AUTH_DOMAIN',
  'VITE_FIREBASE_PROJECT_ID',
  'VITE_FIREBASE_STORAGE_BUCKET',
  'VITE_FIREBASE_MESSAGING_SENDER_ID',
  'VITE_FIREBASE_APP_ID',
] as const;

export const FIREBASE_HOSTING_INIT_PATH = '/__/firebase/init.json';

const MAX_INIT_RESPONSE_BYTES = 16_384;
const MAX_CONFIG_FIELD_LENGTH = 256;
const INVALID_FIELD = Symbol('invalid-firebase-config-field');

export type FirebaseEnvKey = (typeof REQUIRED_FIREBASE_ENV_KEYS)[number];
export type FirebaseConfigSource = 'env' | 'hosting-init' | 'none';

export interface FirebaseConfigResult {
  configured: boolean;
  config: FirebaseOptions | null;
  missingKeys: FirebaseEnvKey[];
  source: FirebaseConfigSource;
}

export interface ResolveFirebaseConfigOptions {
  env?: Record<string, unknown>;
  fetchImpl?: typeof fetch;
  allowHostingInitFallback?: boolean;
}

function readTrimmedEnvValue(
  env: Record<string, unknown>,
  key: FirebaseEnvKey,
): string {
  const rawValue = env[key];
  return typeof rawValue === 'string' ? rawValue.trim() : '';
}

function hasControlChars(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

function readSafeConfigField(
  record: Record<string, unknown>,
  key: string,
  options: { allowEmpty?: boolean } = {},
): string | null | typeof INVALID_FIELD {
  const rawValue = record[key];
  if (rawValue === undefined || rawValue === null) {
    return null;
  }
  if (typeof rawValue !== 'string') {
    return INVALID_FIELD;
  }
  const trimmed = rawValue.trim();
  if (trimmed.length === 0) {
    return options.allowEmpty ? null : INVALID_FIELD;
  }
  if (trimmed.length > MAX_CONFIG_FIELD_LENGTH || hasControlChars(trimmed)) {
    return INVALID_FIELD;
  }
  return trimmed;
}

const SAFE_HOSTNAME_PATTERN =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

function isSafeAuthDomain(authDomain: string): boolean {
  return authDomain.length <= 253 && SAFE_HOSTNAME_PATTERN.test(authDomain);
}

export function parseFirebaseHostingInitConfig(payload: unknown): FirebaseOptions | null {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    return null;
  }
  const record = payload as Record<string, unknown>;

  const apiKey = readSafeConfigField(record, 'apiKey');
  const authDomain = readSafeConfigField(record, 'authDomain');
  const projectId = readSafeConfigField(record, 'projectId');
  const messagingSenderId = readSafeConfigField(record, 'messagingSenderId');
  const appId = readSafeConfigField(record, 'appId');
  const storageBucket = readSafeConfigField(record, 'storageBucket', { allowEmpty: true });

  if (
    typeof apiKey !== 'string' ||
    typeof authDomain !== 'string' ||
    typeof projectId !== 'string' ||
    typeof messagingSenderId !== 'string' ||
    typeof appId !== 'string' ||
    storageBucket === INVALID_FIELD
  ) {
    return null;
  }

  if (!isSafeAuthDomain(authDomain)) {
    return null;
  }

  const config: FirebaseOptions = {
    apiKey,
    authDomain,
    projectId,
    messagingSenderId,
    appId,
  };

  if (typeof storageBucket === 'string') {
    config.storageBucket = storageBucket;
  }

  return config;
}

export function readFirebaseConfig(
  env: Record<string, unknown> = import.meta.env as unknown as Record<string, unknown>,
): FirebaseConfigResult {
  const values: Record<FirebaseEnvKey, string> = {
    VITE_FIREBASE_API_KEY: readTrimmedEnvValue(env, 'VITE_FIREBASE_API_KEY'),
    VITE_FIREBASE_AUTH_DOMAIN: readTrimmedEnvValue(env, 'VITE_FIREBASE_AUTH_DOMAIN'),
    VITE_FIREBASE_PROJECT_ID: readTrimmedEnvValue(env, 'VITE_FIREBASE_PROJECT_ID'),
    VITE_FIREBASE_STORAGE_BUCKET: readTrimmedEnvValue(env, 'VITE_FIREBASE_STORAGE_BUCKET'),
    VITE_FIREBASE_MESSAGING_SENDER_ID: readTrimmedEnvValue(
      env,
      'VITE_FIREBASE_MESSAGING_SENDER_ID',
    ),
    VITE_FIREBASE_APP_ID: readTrimmedEnvValue(env, 'VITE_FIREBASE_APP_ID'),
  };

  const missingKeys = REQUIRED_FIREBASE_ENV_KEYS.filter((key) => values[key].length === 0);

  if (missingKeys.length > 0) {
    return {
      configured: false,
      config: null,
      missingKeys,
      source: 'none',
    };
  }

  return {
    configured: true,
    config: {
      apiKey: values.VITE_FIREBASE_API_KEY,
      authDomain: values.VITE_FIREBASE_AUTH_DOMAIN,
      projectId: values.VITE_FIREBASE_PROJECT_ID,
      storageBucket: values.VITE_FIREBASE_STORAGE_BUCKET,
      messagingSenderId: values.VITE_FIREBASE_MESSAGING_SENDER_ID,
      appId: values.VITE_FIREBASE_APP_ID,
    },
    missingKeys: [],
    source: 'env',
  };
}

export async function resolveFirebaseConfig(
  options: ResolveFirebaseConfigOptions = {},
): Promise<FirebaseConfigResult> {
  const envResult = readFirebaseConfig(options.env);
  if (envResult.configured) {
    return envResult;
  }

  if (options.allowHostingInitFallback === false) {
    return envResult;
  }

  const fetchFn =
    options.fetchImpl ??
    (typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null);
  if (!fetchFn) {
    return envResult;
  }

  try {
    const response = await fetchFn(FIREBASE_HOSTING_INIT_PATH, {
      cache: 'no-store',
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json',
      },
    });
    if (!response.ok) {
      return envResult;
    }

    const contentType = response.headers?.get('content-type')?.toLowerCase() ?? '';
    if (contentType.includes('text/html') || contentType.includes('application/xhtml+xml')) {
      return envResult;
    }

    const bodyText = await response.text();
    if (bodyText.length === 0 || bodyText.length > MAX_INIT_RESPONSE_BYTES) {
      return envResult;
    }

    const parsedPayload: unknown = JSON.parse(bodyText);
    const hostingConfig = parseFirebaseHostingInitConfig(parsedPayload);
    if (!hostingConfig) {
      return envResult;
    }

    return {
      configured: true,
      config: hostingConfig,
      missingKeys: [],
      source: 'hosting-init',
    };
  } catch {
    return envResult;
  }
}
