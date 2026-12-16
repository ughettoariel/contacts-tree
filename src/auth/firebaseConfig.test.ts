import { describe, expect, it } from 'vitest';
import {
  formatFirebaseAuthError,
  getFirebaseRuntimeServices,
  resetFirebaseRuntimeServicesForTests,
} from './firebaseClient';
import { readFirebaseConfig, REQUIRED_FIREBASE_ENV_KEYS } from './firebaseConfig';

describe('readFirebaseConfig', () => {
  it('lists all missing VITE_FIREBASE_* keys when environment is empty', () => {
    const result = readFirebaseConfig({});

    expect(result.configured).toBe(false);
    expect(result.config).toBeNull();
    expect(result.missingKeys).toEqual([...REQUIRED_FIREBASE_ENV_KEYS]);
  });

  it('lists only the missing or whitespace-only keys when partially configured', () => {
    const result = readFirebaseConfig({
      VITE_FIREBASE_API_KEY: 'api-key-value',
      VITE_FIREBASE_AUTH_DOMAIN: '   ',
      VITE_FIREBASE_PROJECT_ID: 'contacts-tree-demo',
    });

    expect(result.configured).toBe(false);
    expect(result.config).toBeNull();
    expect(result.missingKeys).toEqual([
      'VITE_FIREBASE_AUTH_DOMAIN',
      'VITE_FIREBASE_STORAGE_BUCKET',
      'VITE_FIREBASE_MESSAGING_SENDER_ID',
      'VITE_FIREBASE_APP_ID',
    ]);
  });

  it('returns trimmed FirebaseOptions when every required variable is present', () => {
    const result = readFirebaseConfig({
      VITE_FIREBASE_API_KEY: ' key-123 ',
      VITE_FIREBASE_AUTH_DOMAIN: ' contacts-tree.firebaseapp.com ',
      VITE_FIREBASE_PROJECT_ID: ' contacts-tree ',
      VITE_FIREBASE_STORAGE_BUCKET: ' contacts-tree.appspot.com ',
      VITE_FIREBASE_MESSAGING_SENDER_ID: ' 987654321 ',
      VITE_FIREBASE_APP_ID: ' 1:987654321:web:abc ',
    });

    expect(result.configured).toBe(true);
    expect(result.missingKeys).toEqual([]);
    expect(result.config).toEqual({
      apiKey: 'key-123',
      authDomain: 'contacts-tree.firebaseapp.com',
      projectId: 'contacts-tree',
      storageBucket: 'contacts-tree.appspot.com',
      messagingSenderId: '987654321',
      appId: '1:987654321:web:abc',
    });
  });
});

describe('firebaseClient helpers', () => {
  it('returns null runtime services safely when config is missing', async () => {
    resetFirebaseRuntimeServicesForTests();
    expect(await getFirebaseRuntimeServices({})).toBeNull();
  });

  it('maps Firebase error codes to Spanish messages without exposing internal details', () => {
    expect(formatFirebaseAuthError({ code: 'auth/popup-closed-by-user' })).toContain(
      'Se cerró la ventana',
    );
    expect(formatFirebaseAuthError({ code: 'auth/popup-blocked' })).toContain(
      'ventana emergente',
    );
    expect(formatFirebaseAuthError({ code: 'permission-denied' })).toContain('permisos');
    expect(formatFirebaseAuthError(new Error('internal stack detail'))).toBe(
      'No se pudo completar el inicio de sesión con Google en Firebase.',
    );
  });
});
