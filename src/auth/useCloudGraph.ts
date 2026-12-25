import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  createEmptyStoredGraph,
  InMemoryGraphRepository,
  type GraphRepository,
  type StoredContactGraph,
  type VerifiedSocialLinksMap,
} from '../adapters/graphRepository';
import type { Contact, NodePositionMap, RelationshipEdge } from '../core/types';
import {
  formatFirebaseAuthError,
  formatFirebaseError,
  getFirebaseRuntimeServices,
  LocalizedFirebaseError,
  type AuthService,
  type AuthUser,
  type FirebaseRuntimeServices,
  type GoogleSignInOptions,
} from './firebaseClient';
import {
  readFirebaseConfig,
  resolveFirebaseConfig,
  type FirebaseConfigResult,
  type FirebaseEnvKey,
} from './firebaseConfig';
import { seedGoogleAccessToken, signOutGoogle } from '../integrations/googleContacts';

export type CloudSyncState =
  | 'unconfigured'
  | 'signed-out'
  | 'signing-in'
  | 'loading'
  | 'ready'
  | 'saving'
  | 'error';

export interface CloudGraphSnapshotInput {
  contacts: Contact[];
  edges: RelationshipEdge[];
  positions: NodePositionMap;
  socialLinks?: VerifiedSocialLinksMap;
}

export interface UseCloudGraphOptions {
  env?: Record<string, unknown>;
  authService?: AuthService | null;
  graphRepository?: GraphRepository;
  fetchFirebaseInit?: typeof fetch;
  allowHostingInitFallback?: boolean;
  onRemoteGraphLoaded?: (graph: StoredContactGraph, meta: { initialized: boolean }) => void;
  onAccountChanged?: (previousUid: string | null, nextUid: string | null) => void;
}

export interface CloudSignInOutcome {
  user: AuthUser;
  hasGoogleAccessToken: boolean;
  remoteGraph: StoredContactGraph | null;
}

export interface SaveGraphOptions {
  requireSignedIn?: boolean;
}

export interface CloudGraphController {
  isConfigured: boolean;
  isResolvingConfig?: boolean;
  isInitializingAuth?: boolean;
  missingEnvKeys: FirebaseEnvKey[];
  user: AuthUser | null;
  syncState: CloudSyncState;
  lastSyncedAt: string | null;
  cloudError: string;
  repositoryKind: GraphRepository['kind'];
  clearCloudError: () => void;
  signInWithGoogle: (options?: GoogleSignInOptions) => Promise<CloudSignInOutcome | null>;
  refreshGoogleAccessToken: () => Promise<boolean>;
  signOut: () => Promise<void>;
  saveGraph: (snapshot: CloudGraphSnapshotInput, options?: SaveGraphOptions) => Promise<boolean>;
}

const LOCAL_FALLBACK_USER_ID = 'local-session';

export function useCloudGraph(options: UseCloudGraphOptions = {}): CloudGraphController {
  const {
    env,
    authService: injectedAuthService,
    graphRepository: injectedRepository,
    fetchFirebaseInit,
    allowHostingInitFallback,
  } = options;

  const envSource = env ?? (import.meta.env as unknown as Record<string, unknown>);
  const firebaseApiKey =
    typeof envSource.VITE_FIREBASE_API_KEY === 'string' ? envSource.VITE_FIREBASE_API_KEY : '';
  const firebaseAuthDomain =
    typeof envSource.VITE_FIREBASE_AUTH_DOMAIN === 'string'
      ? envSource.VITE_FIREBASE_AUTH_DOMAIN
      : '';
  const firebaseProjectId =
    typeof envSource.VITE_FIREBASE_PROJECT_ID === 'string'
      ? envSource.VITE_FIREBASE_PROJECT_ID
      : '';
  const firebaseStorageBucket =
    typeof envSource.VITE_FIREBASE_STORAGE_BUCKET === 'string'
      ? envSource.VITE_FIREBASE_STORAGE_BUCKET
      : '';
  const firebaseMessagingSenderId =
    typeof envSource.VITE_FIREBASE_MESSAGING_SENDER_ID === 'string'
      ? envSource.VITE_FIREBASE_MESSAGING_SENDER_ID
      : '';
  const firebaseAppId =
    typeof envSource.VITE_FIREBASE_APP_ID === 'string' ? envSource.VITE_FIREBASE_APP_ID : '';

  const stableEnv = useMemo(
    () => ({
      VITE_FIREBASE_API_KEY: firebaseApiKey,
      VITE_FIREBASE_AUTH_DOMAIN: firebaseAuthDomain,
      VITE_FIREBASE_PROJECT_ID: firebaseProjectId,
      VITE_FIREBASE_STORAGE_BUCKET: firebaseStorageBucket,
      VITE_FIREBASE_MESSAGING_SENDER_ID: firebaseMessagingSenderId,
      VITE_FIREBASE_APP_ID: firebaseAppId,
    }),
    [
      firebaseApiKey,
      firebaseAuthDomain,
      firebaseProjectId,
      firebaseStorageBucket,
      firebaseMessagingSenderId,
      firebaseAppId,
    ],
  );

  const envRef = useRef(env);
  envRef.current = env;

  const envConfigResult = useMemo(() => readFirebaseConfig(stableEnv), [stableEnv]);
  const isTestRuntime = import.meta.env.MODE === 'test';
  const shouldLoadHostingInit =
    injectedAuthService === undefined &&
    !envConfigResult.configured &&
    (allowHostingInitFallback ?? (fetchFirebaseInit !== undefined ? true : !isTestRuntime));

  const fallbackRepository = useMemo(() => new InMemoryGraphRepository(), []);
  const [hostingConfigResult, setHostingConfigResult] = useState<FirebaseConfigResult | null>(null);
  const [isResolvingConfig, setIsResolvingConfig] = useState<boolean>(shouldLoadHostingInit);
  const [isInitializingAuth, setIsInitializingAuth] = useState<boolean>(() =>
    injectedAuthService !== undefined
      ? Boolean(injectedAuthService)
      : envConfigResult.configured || shouldLoadHostingInit,
  );
  const [runtimeServices, setRuntimeServices] = useState<FirebaseRuntimeServices | null>(null);

  const configResult = envConfigResult.configured
    ? envConfigResult
    : (hostingConfigResult ?? envConfigResult);

  useEffect(() => {
    if (injectedAuthService !== undefined) {
      setHostingConfigResult(null);
      setIsResolvingConfig(false);
      setRuntimeServices(null);
      if (!injectedAuthService) {
        setIsInitializingAuth(false);
      }
      return;
    }

    if (envConfigResult.configured && envConfigResult.config) {
      setHostingConfigResult(null);
      setIsResolvingConfig(false);
      setIsInitializingAuth(true);

      let active = true;
      void getFirebaseRuntimeServices(envRef.current, {
        config: envConfigResult.config,
        allowHostingInitFallback: false,
      })
        .then((services) => {
          if (active) {
            setRuntimeServices(services);
            if (!services) {
              setIsInitializingAuth(false);
            }
          }
        })
        .catch(() => {
          if (active) {
            setRuntimeServices(null);
            setIsInitializingAuth(false);
            setSyncState('error');
            setCloudError('No se pudo inicializar Firebase en este navegador.');
          }
        });

      return () => {
        active = false;
      };
    }

    if (!shouldLoadHostingInit) {
      setHostingConfigResult(null);
      setIsResolvingConfig(false);
      setRuntimeServices(null);
      setIsInitializingAuth(false);
      return;
    }

    let active = true;
    setIsResolvingConfig(true);
    setIsInitializingAuth(true);
    void resolveFirebaseConfig({
      env: envRef.current,
      fetchImpl: fetchFirebaseInit,
      allowHostingInitFallback: true,
    })
      .then(async (resolved) => {
        if (!active) {
          return;
        }
        setHostingConfigResult(resolved);
        setIsResolvingConfig(false);

        if (!resolved.configured || !resolved.config) {
          setRuntimeServices(null);
          setIsInitializingAuth(false);
          return;
        }

        const services = await getFirebaseRuntimeServices(envRef.current, {
          config: resolved.config,
          allowHostingInitFallback: false,
        });
        if (active) {
          setRuntimeServices(services);
          if (!services) {
            setIsInitializingAuth(false);
          }
        }
      })
      .catch(() => {
        if (active) {
          setIsResolvingConfig(false);
          setIsInitializingAuth(false);
          setRuntimeServices(null);
          setSyncState('error');
          setCloudError('No se pudo inicializar Firebase en este navegador.');
        }
      });

    return () => {
      active = false;
    };
  }, [
    envConfigResult.config,
    envConfigResult.configured,
    fetchFirebaseInit,
    injectedAuthService,
    shouldLoadHostingInit,
    stableEnv,
  ]);

  const activeAuthService: AuthService | null =
    injectedAuthService !== undefined
      ? injectedAuthService
      : (runtimeServices?.authService ?? null);

  const isConfigured =
    injectedAuthService !== undefined ? Boolean(injectedAuthService) : configResult.configured;

  const cloudRepository: GraphRepository | null =
    injectedRepository ?? runtimeServices?.graphRepository ?? null;

  const [user, setUser] = useState<AuthUser | null>(null);
  const [loadedUid, setLoadedUid] = useState<string | null>(null);
  const [syncState, setSyncState] = useState<CloudSyncState>(() =>
    isConfigured ? 'signed-out' : 'unconfigured',
  );
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [cloudError, setCloudError] = useState('');

  const onRemoteGraphLoadedRef = useRef(options.onRemoteGraphLoaded);
  onRemoteGraphLoadedRef.current = options.onRemoteGraphLoaded;
  const onAccountChangedRef = useRef(options.onAccountChanged);
  onAccountChangedRef.current = options.onAccountChanged;

  const userRef = useRef<AuthUser | null>(user);
  userRef.current = user;
  const cloudRepositoryRef = useRef<GraphRepository | null>(cloudRepository);
  cloudRepositoryRef.current = cloudRepository;

  const sessionGenerationRef = useRef(0);
  const activeUidRef = useRef<string | null>(null);
  const inFlightLoadRef = useRef<{
    uid: string;
    generation: number;
    promise: Promise<StoredContactGraph | null>;
  } | null>(null);
  const lastWrittenTimestampRef = useRef<string>('');

  useEffect(() => {
    return () => {
      sessionGenerationRef.current += 1;
      activeUidRef.current = null;
      inFlightLoadRef.current = null;
      lastWrittenTimestampRef.current = '';
    };
  }, []);

  const loadUserGraph = useCallback(
    (
      signedInUser: AuthUser,
      generation: number,
      repositoryOverride?: GraphRepository | null,
    ): Promise<StoredContactGraph | null> => {
      const targetRepository =
        repositoryOverride ?? cloudRepositoryRef.current ?? fallbackRepository;
      if (
        inFlightLoadRef.current &&
        inFlightLoadRef.current.uid === signedInUser.uid &&
        inFlightLoadRef.current.generation === generation
      ) {
        return inFlightLoadRef.current.promise;
      }

      setSyncState('loading');
      setCloudError('');

      const loadPromise = (async (): Promise<StoredContactGraph | null> => {
        try {
          const result = await targetRepository.loadOrInitialize(signedInUser.uid);
          if (
            sessionGenerationRef.current !== generation ||
            activeUidRef.current !== signedInUser.uid
          ) {
            return null;
          }
          lastWrittenTimestampRef.current = result.graph.updatedAt;
          setLastSyncedAt(result.graph.updatedAt);
          setLoadedUid(signedInUser.uid);
          setSyncState('ready');
          onRemoteGraphLoadedRef.current?.(result.graph, { initialized: result.initialized });
          return result.graph;
        } catch (error) {
          if (
            sessionGenerationRef.current !== generation ||
            activeUidRef.current !== signedInUser.uid
          ) {
            return null;
          }
          setLoadedUid(null);
          setSyncState('error');
          setCloudError(
            formatFirebaseError(error, 'No se pudo cargar tu grafo desde Firestore.'),
          );
          return null;
        } finally {
          if (
            inFlightLoadRef.current?.uid === signedInUser.uid &&
            inFlightLoadRef.current.generation === generation
          ) {
            inFlightLoadRef.current = null;
          }
        }
      })();

      inFlightLoadRef.current = {
        uid: signedInUser.uid,
        generation,
        promise: loadPromise,
      };
      return loadPromise;
    },
    [fallbackRepository],
  );

  useEffect(() => {
    if (!isConfigured) {
      if (activeUidRef.current !== null) {
        signOutGoogle();
      }
      sessionGenerationRef.current += 1;
      activeUidRef.current = null;
      inFlightLoadRef.current = null;
      lastWrittenTimestampRef.current = '';
      setUser(null);
      setLoadedUid(null);
      setLastSyncedAt(null);
      setSyncState('unconfigured');
      return;
    }

    if (!activeAuthService) {
      setSyncState((current) => (current === 'unconfigured' ? 'signed-out' : current));
      return;
    }

    setIsInitializingAuth(true);

    const unsubscribe = activeAuthService.onAuthStateChanged((nextUser) => {
      setIsInitializingAuth(false);

      if (nextUser && nextUser.uid === activeUidRef.current) {
        setUser(nextUser);
        return;
      }

      const previousUid = activeUidRef.current;
      const nextUid = nextUser?.uid ?? null;
      if (previousUid !== null && previousUid !== nextUid) {
        signOutGoogle();
        onAccountChangedRef.current?.(previousUid, nextUid);
      }

      sessionGenerationRef.current += 1;
      const currentGeneration = sessionGenerationRef.current;
      activeUidRef.current = nextUid;
      inFlightLoadRef.current = null;
      lastWrittenTimestampRef.current = '';
      setUser(nextUser);
      setLoadedUid(null);

      if (nextUser) {
        void loadUserGraph(nextUser, currentGeneration);
      } else {
        setLastSyncedAt(null);
        setSyncState('signed-out');
      }
    });

    return () => {
      unsubscribe();
    };
  }, [activeAuthService, isConfigured, loadUserGraph]);

  useEffect(() => {
    if (!user || !isConfigured || !cloudRepository || loadedUid !== user.uid) {
      return;
    }

    const subscriptionGeneration = sessionGenerationRef.current;
    const subscribedUid = user.uid;

    const unsubscribe = cloudRepository.subscribe(
      subscribedUid,
      (remoteGraph) => {
        if (
          sessionGenerationRef.current !== subscriptionGeneration ||
          activeUidRef.current !== subscribedUid
        ) {
          return;
        }
        if (remoteGraph.updatedAt && remoteGraph.updatedAt === lastWrittenTimestampRef.current) {
          return;
        }
        lastWrittenTimestampRef.current = remoteGraph.updatedAt;
        setLastSyncedAt(remoteGraph.updatedAt);
        setSyncState('ready');
        onRemoteGraphLoadedRef.current?.(remoteGraph, { initialized: false });
      },
      (error) => {
        if (
          sessionGenerationRef.current !== subscriptionGeneration ||
          activeUidRef.current !== subscribedUid
        ) {
          return;
        }
        setSyncState('error');
        setCloudError(
          formatFirebaseError(
            error,
            'Se perdió la sincronización en tiempo real con Firestore.',
          ),
        );
      },
    );

    return () => {
      unsubscribe();
    };
  }, [cloudRepository, isConfigured, loadedUid, user]);

  const resolveActiveServices = useCallback(async () => {
    const resolvedServices =
      activeAuthService === null
        ? await getFirebaseRuntimeServices(envRef.current, {
            config: configResult.config,
            fetchImpl: fetchFirebaseInit,
            allowHostingInitFallback: shouldLoadHostingInit,
          })
        : null;
    if (resolvedServices) {
      setRuntimeServices(resolvedServices);
    }
    const resolvedAuthService = activeAuthService ?? resolvedServices?.authService ?? null;
    const resolvedRepository =
      injectedRepository ?? resolvedServices?.graphRepository ?? cloudRepositoryRef.current;
    if (resolvedRepository) {
      cloudRepositoryRef.current = resolvedRepository;
    }
    if (!resolvedAuthService) {
      throw new Error('Firebase Auth unavailable');
    }
    return { resolvedAuthService, resolvedRepository };
  }, [
    activeAuthService,
    configResult.config,
    fetchFirebaseInit,
    injectedRepository,
    shouldLoadHostingInit,
  ]);

  const signInWithGoogle = useCallback(
    async (signInOptions?: GoogleSignInOptions): Promise<CloudSignInOutcome | null> => {
      if (!isConfigured) {
        setCloudError(
          'Falta configurar las variables VITE_FIREBASE_* para iniciar sesión con Google.',
        );
        return null;
      }

      const previousUidBeforeSignIn = activeUidRef.current;
      const wasSignedIn = previousUidBeforeSignIn !== null;
      setCloudError('');
      setSyncState('signing-in');
      try {
        const { resolvedAuthService, resolvedRepository } = await resolveActiveServices();
        const signInResult = await resolvedAuthService.signInWithGoogle(signInOptions);
        const signedInUser = signInResult.user;

        if (activeUidRef.current !== signedInUser.uid) {
          const previousUid = activeUidRef.current;
          if (previousUid !== null) {
            signOutGoogle();
            onAccountChangedRef.current?.(previousUid, signedInUser.uid);
          }
          sessionGenerationRef.current += 1;
          activeUidRef.current = signedInUser.uid;
          inFlightLoadRef.current = null;
          lastWrittenTimestampRef.current = '';
          setLoadedUid(null);
        }

        // Seed the OAuth access token strictly in memory (never in React state, localStorage, or Firestore).
        const hasGoogleAccessToken = seedGoogleAccessToken(signInResult.accessToken);
        const currentGeneration = sessionGenerationRef.current;
        setUser(signedInUser);
        const remoteGraph = await loadUserGraph(
          signedInUser,
          currentGeneration,
          resolvedRepository,
        );
        return {
          user: signedInUser,
          hasGoogleAccessToken,
          remoteGraph,
        };
      } catch (error) {
        setSyncState(wasSignedIn && activeUidRef.current ? 'ready' : 'signed-out');
        setCloudError(formatFirebaseAuthError(error));
        return null;
      }
    },
    [isConfigured, loadUserGraph, resolveActiveServices],
  );

  const refreshGoogleAccessToken = useCallback(async (): Promise<boolean> => {
    if (!isConfigured) {
      return false;
    }

    const previousUidBeforeRefresh = activeUidRef.current;
    setCloudError('');
    try {
      const { resolvedAuthService, resolvedRepository } = await resolveActiveServices();
      const signInResult = await resolvedAuthService.signInWithGoogle({
        prompt: 'consent',
        loginHint: userRef.current?.email ?? undefined,
      });
      const signedInUser = signInResult.user;
      const switchedDuringPopup =
        previousUidBeforeRefresh !== null && previousUidBeforeRefresh !== signedInUser.uid;
      const switchedAfterPopup = activeUidRef.current !== signedInUser.uid;

      if (switchedAfterPopup) {
        if (activeUidRef.current !== null) {
          signOutGoogle();
          onAccountChangedRef.current?.(activeUidRef.current, signedInUser.uid);
        }
        sessionGenerationRef.current += 1;
        activeUidRef.current = signedInUser.uid;
        inFlightLoadRef.current = null;
        lastWrittenTimestampRef.current = '';
        setLoadedUid(null);
      } else if (switchedDuringPopup) {
        onAccountChangedRef.current?.(previousUidBeforeRefresh, signedInUser.uid);
      }

      const seeded = seedGoogleAccessToken(signInResult.accessToken);
      setUser(signedInUser);
      if (switchedDuringPopup || switchedAfterPopup) {
        await loadUserGraph(signedInUser, sessionGenerationRef.current, resolvedRepository);
      }
      if (!seeded) {
        throw new LocalizedFirebaseError(
          'Google no devolvió los permisos necesarios para sincronizar tus contactos y fotos.',
        );
      }
      return true;
    } catch (error) {
      throw new LocalizedFirebaseError(formatFirebaseAuthError(error));
    }
  }, [isConfigured, loadUserGraph, resolveActiveServices]);

  const signOutUser = useCallback(async () => {
    signOutGoogle();
    if (!activeAuthService) {
      activeUidRef.current = null;
      inFlightLoadRef.current = null;
      lastWrittenTimestampRef.current = '';
      setUser(null);
      setLoadedUid(null);
      setLastSyncedAt(null);
      setSyncState((current) => (current === 'unconfigured' ? 'signed-out' : current));
      return;
    }
    setCloudError('');
    sessionGenerationRef.current += 1;
    activeUidRef.current = null;
    inFlightLoadRef.current = null;
    lastWrittenTimestampRef.current = '';
    try {
      await activeAuthService.signOut();
      setUser(null);
      setLoadedUid(null);
      setLastSyncedAt(null);
      setSyncState(isConfigured ? 'signed-out' : 'unconfigured');
    } catch (error) {
      setCloudError(formatFirebaseError(error, 'No se pudo cerrar sesión.'));
    }
  }, [activeAuthService, isConfigured]);

  const saveGraph = useCallback(
    async (
      snapshot: CloudGraphSnapshotInput,
      saveOptions: SaveGraphOptions = {},
    ): Promise<boolean> => {
      const updatedAt = new Date().toISOString();
      const payload: StoredContactGraph = {
        ...createEmptyStoredGraph(updatedAt),
        contacts: snapshot.contacts,
        edges: snapshot.edges,
        positions: snapshot.positions,
        socialLinks: snapshot.socialLinks ?? {},
      };

      const targetUid = activeUidRef.current;
      // Signed-out saves stay strictly in the local in-memory fallback and never touch Firestore.
      if (!targetUid) {
        if (saveOptions.requireSignedIn) {
          return false;
        }
        try {
          await fallbackRepository.save(LOCAL_FALLBACK_USER_ID, payload);
          return true;
        } catch {
          return false;
        }
      }

      const targetRepository = cloudRepositoryRef.current ?? fallbackRepository;
      const saveGeneration = sessionGenerationRef.current;

      setSyncState('saving');
      setCloudError('');

      try {
        lastWrittenTimestampRef.current = updatedAt;
        await targetRepository.save(targetUid, payload);
        if (
          sessionGenerationRef.current === saveGeneration &&
          activeUidRef.current === targetUid
        ) {
          setLastSyncedAt(updatedAt);
          setSyncState('ready');
        }
        return true;
      } catch (error) {
        if (
          sessionGenerationRef.current === saveGeneration &&
          activeUidRef.current === targetUid
        ) {
          setSyncState('error');
          setCloudError(
            formatFirebaseError(error, 'No se pudo guardar el grafo en Firestore.'),
          );
        }
        return false;
      }
    },
    [fallbackRepository],
  );

  const clearCloudError = useCallback(() => {
    setCloudError('');
  }, []);

  const missingEnvKeys = useMemo(
    () => (isConfigured ? [] : configResult.missingKeys),
    [configResult.missingKeys, isConfigured],
  );

  return useMemo(
    () => ({
      isConfigured,
      isResolvingConfig,
      isInitializingAuth,
      missingEnvKeys,
      user,
      syncState,
      lastSyncedAt,
      cloudError,
      repositoryKind: user && cloudRepository ? cloudRepository.kind : fallbackRepository.kind,
      clearCloudError,
      signInWithGoogle,
      refreshGoogleAccessToken,
      signOut: signOutUser,
      saveGraph,
    }),
    [
      clearCloudError,
      cloudError,
      cloudRepository,
      fallbackRepository.kind,
      isConfigured,
      isInitializingAuth,
      isResolvingConfig,
      lastSyncedAt,
      missingEnvKeys,
      refreshGoogleAccessToken,
      saveGraph,
      signInWithGoogle,
      signOutUser,
      syncState,
      user,
    ],
  );
}
