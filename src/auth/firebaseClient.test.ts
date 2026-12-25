import type { Auth, UserCredential } from 'firebase/auth';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  GOOGLE_DRIVE_FILE_SCOPE,
  GOOGLE_PEOPLE_SCOPE,
  hasActiveGoogleToken,
  resetGoogleSessionForTests,
  seedGoogleAccessToken,
} from '../integrations/googleContacts';
import { createFirebaseAuthService } from './firebaseClient';

const mockSignInWithPopup = vi.fn();
const mockSignOut = vi.fn();
const mockCredentialFromResult = vi.fn();
const mockAddScope = vi.fn();
const mockSetCustomParameters = vi.fn();

class MockGoogleAuthProvider {
  addScope = mockAddScope;
  setCustomParameters = mockSetCustomParameters;
  static credentialFromResult = mockCredentialFromResult;
}

vi.mock('firebase/auth', () => ({
  GoogleAuthProvider: MockGoogleAuthProvider,
  signInWithPopup: (...args: unknown[]) => mockSignInWithPopup(...args),
  signOut: (...args: unknown[]) => mockSignOut(...args),
  onAuthStateChanged: vi.fn(() => () => {}),
}));

describe('createFirebaseAuthService unified Google Sign-In', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    resetGoogleSessionForTests();
    mockSignInWithPopup.mockReset();
    mockSignOut.mockReset();
    mockCredentialFromResult.mockReset();
    mockAddScope.mockReset();
    mockSetCustomParameters.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('requests contacts and drive.file scopes and extracts the OAuth access token without storing it on AuthUser or web storage', async () => {
    const fakeCredential = {
      user: {
        uid: 'uid-unified-1',
        displayName: 'Ariel Ughetto',
        email: 'ariel@example.com',
        photoURL: 'https://lh3.googleusercontent.com/avatar.jpg',
      },
    } as unknown as UserCredential;

    mockSignInWithPopup.mockResolvedValueOnce(fakeCredential);
    mockCredentialFromResult.mockReturnValueOnce({
      accessToken: 'oauth-token-from-firebase-popup',
    });

    const authService = createFirebaseAuthService({} as Auth);
    const result = await authService.signInWithGoogle();

    expect(mockAddScope).toHaveBeenCalledWith(GOOGLE_PEOPLE_SCOPE);
    expect(mockAddScope).toHaveBeenCalledWith(GOOGLE_DRIVE_FILE_SCOPE);
    expect(mockSetCustomParameters).toHaveBeenCalledWith({ prompt: 'select_account' });
    expect(mockCredentialFromResult).toHaveBeenCalledWith(fakeCredential);

    expect(result).toEqual({
      user: {
        uid: 'uid-unified-1',
        displayName: 'Ariel Ughetto',
        email: 'ariel@example.com',
        photoURL: 'https://lh3.googleusercontent.com/avatar.jpg',
      },
      accessToken: 'oauth-token-from-firebase-popup',
    });
    expect('accessToken' in result.user).toBe(false);
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
  });

  it('forwards consent prompt and loginHint when refreshing an expired Google OAuth token', async () => {
    mockSignInWithPopup.mockResolvedValueOnce({
      user: {
        uid: 'uid-unified-1',
        displayName: 'Ariel',
        email: 'ariel@example.com',
        photoURL: null,
      },
    } as unknown as UserCredential);
    mockCredentialFromResult.mockReturnValueOnce({ accessToken: 'refreshed-oauth-token' });

    const authService = createFirebaseAuthService({} as Auth);
    const result = await authService.signInWithGoogle({
      prompt: 'consent',
      loginHint: 'ariel@example.com',
    });

    expect(mockSetCustomParameters).toHaveBeenCalledWith({
      prompt: 'consent',
      login_hint: 'ariel@example.com',
    });
    expect(result.accessToken).toBe('refreshed-oauth-token');
  });

  it('clears the in-memory Google access token during signOut even if Firebase signOut rejects', async () => {
    seedGoogleAccessToken('active-in-memory-token');
    expect(hasActiveGoogleToken()).toBe(true);

    mockSignOut.mockRejectedValueOnce(new Error('network failure'));
    const authService = createFirebaseAuthService({} as Auth);

    await expect(authService.signOut()).rejects.toThrow('network failure');
    expect(hasActiveGoogleToken()).toBe(false);
  });
});
