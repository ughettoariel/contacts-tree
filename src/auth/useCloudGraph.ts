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
  type AuthService,
  type AuthUser,
  type FirebaseRuntimeServices,
} from './firebaseClient';
import {
  readFirebaseConfig,
  resolveFirebaseConfig,
  type FirebaseConfigResult,
  type FirebaseEnvKey,
} from './firebaseConfig';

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
}

export interface CloudGraphController {
  isConfigured: boolean;
  isResolvingConfig?: boolean;
  missingEnvKeys: FirebaseEnvKey[];
  user: AuthUser | null;
  syncState: CloudSyncState;
  lastSyncedAt: string | null;
  cloudError: string;
  repositoryKind: GraphRepository['kind'];
  clearCloudError: () => void;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
  saveGraph: (snapshot: CloudGraphSnapshotInput) => Promise<boolean>;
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
  const [runtimeServices, setRuntimeServices] = useState<FirebaseRuntimeServices | null>(null);

  const configResult = envConfigResult.configured
    ? envConfigResult
    : (hostingConfigResult ?? envConfigResult);

  useEffect(() => {
    if (injectedAuthService !== undefined) {
      setHostingConfigResult(null);
      setIsResolvingConfig(false);
      setRuntimeServices(null);
      return;
    }

    if (envConfigResult.configured && envConfigResult.config) {
      setHostingConfigResult(null);
      setIsResolvingConfig(false);

      let active = true;
      void getFirebaseRuntimeServices(envRef.current, {
        config: envConfigResult.config,
        allowHostingInitFallback: false,
      })
        .then((services) => {
          if (active) {
            setRuntimeServices(services);
          }
        })
        .catch(() => {
          if (active) {
            setRuntimeServices(null);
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
      return;
    }

    let active = true;
    setIsResolvingConfig(true);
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
          return;
        }

        const services = await getFirebaseRuntimeServices(envRef.current, {
          config: resolved.config,
          allowHostingInitFallback: false,
        });
        if (active) {
          setRuntimeServices(services);
        }
      })
      .catch(() => {
        if (active) {
          setIsResolvingConfig(false);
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

  const sessionGenerationRef = useRef(0);
  const activeUidRef = useRef<string | null>(null);
  const inFlightUidRef = useRef<string | null>(null);
  const lastWrittenTimestampRef = useRef<string>('');

  useEffect(() => {
    return () => {
      sessionGenerationRef.current += 1;
      activeUidRef.current = null;
      inFlightUidRef.current = null;
      lastWrittenTimestampRef.current = '';
    };
  }, []);

  const loadUserGraph = useCallback(
    async (
      signedInUser: AuthUser,
      generation: number,
      repositoryOverride?: GraphRepository | null,
    ) => {
      const targetRepository = repositoryOverride ?? cloudRepository ?? fallbackRepository;
      if (inFlightUidRef.current === signedInUser.uid) {
        return;
      }
      inFlightUidRef.current = signedInUser.uid;
      setSyncState('loading');
      setCloudError('');

      try {
        const result = await targetRepository.loadOrInitialize(signedInUser.uid);
        if (
          sessionGenerationRef.current !== generation ||
          activeUidRef.current !== signedInUser.uid
        ) {
          return;
        }
        lastWrittenTimestampRef.current = result.graph.updatedAt;
        setLastSyncedAt(result.graph.updatedAt);
        setLoadedUid(signedInUser.uid);
        setSyncState('ready');
        onRemoteGraphLoadedRef.current?.(result.graph, { initialized: result.initialized });
      } catch (error) {
        if (
          sessionGenerationRef.current !== generation ||
          activeUidRef.current !== signedInUser.uid
        ) {
          return;
        }
        inFlightUidRef.current = null;
        setLoadedUid(null);
        setSyncState('error');
        setCloudError(
          formatFirebaseError(error, 'No se pudo cargar tu grafo desde Firestore.'),
        );
      }
    },
    [cloudRepository, fallbackRepository],
  );

  useEffect(() => {
    if (!isConfigured) {
      sessionGenerationRef.current += 1;
      activeUidRef.current = null;
      inFlightUidRef.current = null;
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

    const unsubscribe = activeAuthService.onAuthStateChanged((nextUser) => {
      if (nextUser && nextUser.uid === activeUidRef.current) {
        setUser(nextUser);
        return;
      }

      sessionGenerationRef.current += 1;
      const currentGeneration = sessionGenerationRef.current;
      activeUidRef.current = nextUser?.uid ?? null;
      inFlightUidRef.current = null;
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

  const signInWithGoogle = useCallback(async () => {
    if (!isConfigured) {
      setCloudError(
        'Falta configurar las variables VITE_FIREBASE_* para iniciar sesión con Google.',
      );
      return;
    }

    setCloudError('');
    setSyncState('signing-in');
    try {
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
        injectedRepository ?? resolvedServices?.graphRepository ?? cloudRepository;
      if (!resolvedAuthService) {
        throw new Error('Firebase Auth unavailable');
      }
      const signedInUser = await resolvedAuthService.signInWithGoogle();
      if (activeUidRef.current !== signedInUser.uid) {
        sessionGenerationRef.current += 1;
        activeUidRef.current = signedInUser.uid;
        inFlightUidRef.current = null;
        lastWrittenTimestampRef.current = '';
        setLoadedUid(null);
      }
      const currentGeneration = sessionGenerationRef.current;
      setUser(signedInUser);
      await loadUserGraph(signedInUser, currentGeneration, resolvedRepository);
    } catch (error) {
      setSyncState('signed-out');
      setCloudError(formatFirebaseAuthError(error));
    }
  }, [
    activeAuthService,
    cloudRepository,
    configResult.config,
    fetchFirebaseInit,
    injectedRepository,
    isConfigured,
    loadUserGraph,
    shouldLoadHostingInit,
    stableEnv,
  ]);

  const signOutUser = useCallback(async () => {
    if (!activeAuthService) {
      setSyncState((current) => (current === 'unconfigured' ? 'signed-out' : current));
      return;
    }
    setCloudError('');
    sessionGenerationRef.current += 1;
    activeUidRef.current = null;
    inFlightUidRef.current = null;
    lastWrittenTimestampRef.current = '';
    try {
      await activeAuthService.signOut();
      setUser(null);
      setLoadedUid(null);
      setLastSyncedAt(null);
      setSyncState(isConfigured ? 'signed-out' : 'unconfigured');
    } catch (error) {
      setCloudError(formatFirebaseError(error, 'No se pudo cerrar sesión en Firebase.'));
    }
  }, [activeAuthService, isConfigured]);

  const saveGraph = useCallback(
    async (snapshot: CloudGraphSnapshotInput): Promise<boolean> => {
      const updatedAt = new Date().toISOString();
      const payload: StoredContactGraph = {
        ...createEmptyStoredGraph(updatedAt),
        contacts: snapshot.contacts,
        edges: snapshot.edges,
        positions: snapshot.positions,
        socialLinks: snapshot.socialLinks ?? {},
      };

      // Signed-out saves stay strictly in the local in-memory fallback and never touch Firestore.
      if (!user) {
        try {
          await fallbackRepository.save(LOCAL_FALLBACK_USER_ID, payload);
          return true;
        } catch {
          return false;
        }
      }

      const targetRepository = cloudRepository ?? fallbackRepository;
      const saveGeneration = sessionGenerationRef.current;
      const targetUid = user.uid;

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
    [cloudRepository, fallbackRepository, user],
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
      missingEnvKeys,
      user,
      syncState,
      lastSyncedAt,
      cloudError,
      repositoryKind: user && cloudRepository ? cloudRepository.kind : fallbackRepository.kind,
      clearCloudError,
      signInWithGoogle,
      signOut: signOutUser,
      saveGraph,
    }),
    [
      clearCloudError,
      cloudError,
      cloudRepository,
      fallbackRepository.kind,
      isConfigured,
      isResolvingConfig,
      lastSyncedAt,
      missingEnvKeys,
      saveGraph,
      signInWithGoogle,
      signOutUser,
      syncState,
      user,
    ],
  );
}
