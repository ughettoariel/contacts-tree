import type { FirebaseOptions } from 'firebase/app';

export const REQUIRED_FIREBASE_ENV_KEYS = [
  'VITE_FIREBASE_API_KEY',
  'VITE_FIREBASE_AUTH_DOMAIN',
  'VITE_FIREBASE_PROJECT_ID',
  'VITE_FIREBASE_STORAGE_BUCKET',
  'VITE_FIREBASE_MESSAGING_SENDER_ID',
  'VITE_FIREBASE_APP_ID',
] as const;

export type FirebaseEnvKey = (typeof REQUIRED_FIREBASE_ENV_KEYS)[number];

export interface FirebaseConfigResult {
  configured: boolean;
  config: FirebaseOptions | null;
  missingKeys: FirebaseEnvKey[];
}

function readTrimmedEnvValue(
  env: Record<string, unknown>,
  key: FirebaseEnvKey,
): string {
  const rawValue = env[key];
  return typeof rawValue === 'string' ? rawValue.trim() : '';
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
  };
}
