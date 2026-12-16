import type { FirebaseApp, FirebaseOptions } from 'firebase/app';
import type { Auth, User } from 'firebase/auth';
import type { Firestore } from 'firebase/firestore';
import { createFirestoreGraphRepository, type GraphRepository } from '../adapters/graphRepository';
import { readFirebaseConfig } from './firebaseConfig';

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
  firestore: Firestore;
  authService: AuthService;
  graphRepository: GraphRepository;
}

const FIREBASE_APP_NAME = 'contacts-tree-spark';

function toAuthUser(user: User): AuthUser {
  return {
    uid: user.uid,
    displayName: user.displayName,
    email: user.email,
    photoURL: user.photoURL,
  };
}

export function formatFirebaseAuthError(error: unknown): string {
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
      return 'No tenés permisos para acceder a este documento en Firestore.';
    default:
      return 'No se pudo completar el inicio de sesión con Google en Firebase.';
  }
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
        throw new Error(formatFirebaseAuthError(error));
      }
    },
    async signOut() {
      const { signOut } = await import('firebase/auth');
      await signOut(auth);
    },
    onAuthStateChanged(callback) {
      let active = true;
      let unsubscribe: (() => void) | null = null;

      void import('firebase/auth').then(({ onAuthStateChanged }) => {
        if (!active) {
          return;
        }
        unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
          callback(firebaseUser ? toAuthUser(firebaseUser) : null);
        });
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
  const [{ getApps, initializeApp }, { getAuth }, { getFirestore }] = await Promise.all([
    import('firebase/app'),
    import('firebase/auth'),
    import('firebase/firestore'),
  ]);

  const existing = getApps().find((app) => app.name === FIREBASE_APP_NAME);
  const app = existing ?? initializeApp(config, FIREBASE_APP_NAME);
  const auth = getAuth(app);
  const firestore = getFirestore(app);
  const authService = createFirebaseAuthService(auth);
  const graphRepository = createFirestoreGraphRepository(firestore);

  return { app, auth, firestore, authService, graphRepository };
}

export async function getFirebaseRuntimeServices(
  env?: Record<string, unknown>,
): Promise<FirebaseRuntimeServices | null> {
  const result = readFirebaseConfig(env);
  if (!result.configured || !result.config) {
    return null;
  }

  const projectKey = `${result.config.projectId ?? ''}:${result.config.appId ?? ''}`;
  if (cachedServicesPromise && cachedProjectKey === projectKey) {
    return cachedServicesPromise;
  }

  cachedProjectKey = projectKey;
  cachedServicesPromise = createRuntimeServices(result.config).catch((error) => {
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
