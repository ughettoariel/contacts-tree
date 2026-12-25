import type { FirebaseApp, FirebaseOptions } from 'firebase/app';
import type { Auth, User } from 'firebase/auth';
import type { Firestore } from 'firebase/firestore';
import { createFirestoreGraphRepository, type GraphRepository } from '../adapters/graphRepository';
import { resolveFirebaseConfig } from './firebaseConfig';

export interface AuthUser {
  uid: string;
  displayName: string | null;
  email: string | null;
  photoURL: string | null;
}

export interface AuthService {
  signInWithGoogle(): Promise<AuthUser>;
  signOut(): Promise<void>;
  onAuthStateChanged(callback: (user: AuthUser | null) => void): () => void;
}

export interface FirebaseRuntimeServices {
  app: FirebaseApp;
  auth: Auth;
  getFirestore: () => Promise<Firestore>;
  authService: AuthService;
  graphRepository: GraphRepository;
}

const FIREBASE_APP_NAME = 'contacts-tree-spark';

export class LocalizedFirebaseError extends Error {
  readonly code: string;

  constructor(message: string, code = '') {
    super(message);
    this.name = 'LocalizedFirebaseError';
    this.code = code;
  }
}

function toAuthUser(user: User): AuthUser {
  return {
    uid: user.uid,
    displayName: user.displayName,
    email: user.email,
    photoURL: user.photoURL,
  };
}

export function formatFirebaseError(error: unknown, fallbackMessage: string): string {
  if (error instanceof LocalizedFirebaseError) {
    return error.message;
  }

  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code ?? '')
      : '';

  switch (code) {
    case 'auth/popup-closed-by-user':
      return 'Se cerró la ventana de inicio de sesión con Google antes de terminar.';
    case 'auth/popup-blocked':
      return 'El navegador bloqueó la ventana emergente de Google. Habilitá ventanas emergentes y volvé a intentar.';
    case 'auth/cancelled-popup-request':
      return 'Ya hay un intento de inicio de sesión en curso.';
    case 'auth/network-request-failed':
      return 'No se pudo conectar con Firebase. Revisá tu conexión a internet.';
    case 'auth/unauthorized-domain':
      return 'Este dominio no está autorizado en Firebase Authentication.';
    case 'permission-denied':
    case 'firestore/permission-denied':
      return 'No tenés permisos para acceder a este documento en Firestore.';
    case 'unavailable':
    case 'firestore/unavailable':
      return 'Firestore no está disponible temporalmente. Volvé a intentar en unos segundos.';
    case 'unauthenticated':
    case 'firestore/unauthenticated':
      return 'Tu sesión expiró. Volvé a iniciar sesión con Google.';
    default:
      return fallbackMessage;
  }
}

export function formatFirebaseAuthError(error: unknown): string {
  return formatFirebaseError(
    error,
    'No se pudo completar el inicio de sesión con Google en Firebase.',
  );
}

export function createFirebaseAuthService(auth: Auth): AuthService {
  return {
    async signInWithGoogle() {
      const { GoogleAuthProvider, signInWithPopup } = await import('firebase/auth');
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      try {
        const credential = await signInWithPopup(auth, provider);
        return toAuthUser(credential.user);
      } catch (error) {
        const code =
          typeof error === 'object' && error !== null && 'code' in error
            ? String((error as { code?: unknown }).code ?? '')
            : '';
        throw new LocalizedFirebaseError(formatFirebaseAuthError(error), code);
      }
    },
    async signOut() {
      const { signOut } = await import('firebase/auth');
      await signOut(auth);
    },
    onAuthStateChanged(callback) {
      let active = true;
      let unsubscribe: (() => void) | null = null;

      void import('firebase/auth')
        .then(({ onAuthStateChanged }) => {
          if (!active) {
            return;
          }
          unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
            callback(firebaseUser ? toAuthUser(firebaseUser) : null);
          });
        })
        .catch(() => {
          if (active) {
            callback(null);
          }
        });

      return () => {
        active = false;
        unsubscribe?.();
      };
    },
  };
}

let cachedServicesPromise: Promise<FirebaseRuntimeServices> | null = null;
let cachedProjectKey = '';

async function createRuntimeServices(config: FirebaseOptions): Promise<FirebaseRuntimeServices> {
  const [{ getApps, initializeApp }, { getAuth }] = await Promise.all([
    import('firebase/app'),
    import('firebase/auth'),
  ]);

  const existing = getApps().find((app) => app.name === FIREBASE_APP_NAME);
  const app = existing ?? initializeApp(config, FIREBASE_APP_NAME);
  const auth = getAuth(app);
  const authService = createFirebaseAuthService(auth);

  // Defer loading the Firestore SDK chunk until an authenticated user actually reads or writes their graph.
  let firestorePromise: Promise<Firestore> | null = null;
  const loadFirestore = () => {
    if (!firestorePromise) {
      firestorePromise = import('firebase/firestore')
        .then(({ getFirestore }) => getFirestore(app))
        .catch((error) => {
          firestorePromise = null;
          throw error;
        });
    }
    return firestorePromise;
  };
  const graphRepository = createFirestoreGraphRepository(loadFirestore);

  return { app, auth, getFirestore: loadFirestore, authService, graphRepository };
}

export interface FirebaseRuntimeServiceOptions {
  config?: FirebaseOptions | null;
  fetchImpl?: typeof fetch;
  allowHostingInitFallback?: boolean;
}

export async function getFirebaseRuntimeServices(
  env?: Record<string, unknown>,
  options: FirebaseRuntimeServiceOptions = {},
): Promise<FirebaseRuntimeServices | null> {
  const resolvedConfig =
    options.config ??
    (
      await resolveFirebaseConfig({
        env,
        fetchImpl: options.fetchImpl,
        allowHostingInitFallback: options.allowHostingInitFallback,
      })
    ).config;

  if (!resolvedConfig) {
    return null;
  }

  const projectKey = `${resolvedConfig.projectId ?? ''}:${resolvedConfig.appId ?? ''}`;
  if (cachedServicesPromise && cachedProjectKey === projectKey) {
    return cachedServicesPromise;
  }

  cachedProjectKey = projectKey;
  cachedServicesPromise = createRuntimeServices(resolvedConfig).catch((error) => {
    cachedServicesPromise = null;
    cachedProjectKey = '';
    throw error;
  });
  return cachedServicesPromise;
}

export function resetFirebaseRuntimeServicesForTests(): void {
  cachedServicesPromise = null;
  cachedProjectKey = '';
}
