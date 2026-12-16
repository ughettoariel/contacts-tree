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
  getFirebaseRuntimeServices,
  type AuthService,
  type AuthUser,
  type FirebaseRuntimeServices,
} from './firebaseClient';
import { readFirebaseConfig, type FirebaseEnvKey } from './firebaseConfig';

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
  onRemoteGraphLoaded?: (graph: StoredContactGraph, meta: { initialized: boolean }) => void;
}

export interface CloudGraphController {
  isConfigured: boolean;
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
  const { env, authService: injectedAuthService, graphRepository: injectedRepository } = options;

  const configResult = useMemo(() => readFirebaseConfig(env), [env]);
  const fallbackRepository = useMemo(() => new InMemoryGraphRepository(), []);
  const [runtimeServices, setRuntimeServices] = useState<FirebaseRuntimeServices | null>(null);

  useEffect(() => {
    if (injectedAuthService !== undefined || !configResult.configured) {
      setRuntimeServices(null);
      return;
    }

    let active = true;
    void getFirebaseRuntimeServices(env)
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
  }, [configResult.configured, env, injectedAuthService]);

  const activeAuthService: AuthService | null =
    injectedAuthService !== undefined
      ? injectedAuthService
      : (runtimeServices?.authService ?? null);

  const isConfigured =
    injectedAuthService !== undefined ? Boolean(injectedAuthService) : configResult.configured;

  const activeRepository: GraphRepository =
    injectedRepository ?? runtimeServices?.graphRepository ?? fallbackRepository;

  const [user, setUser] = useState<AuthUser | null>(null);
  const [syncState, setSyncState] = useState<CloudSyncState>(() =>
    isConfigured ? 'signed-out' : 'unconfigured',
  );
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [cloudError, setCloudError] = useState('');

  const onRemoteGraphLoadedRef = useRef(options.onRemoteGraphLoaded);
  onRemoteGraphLoadedRef.current = options.onRemoteGraphLoaded;

  const loadedUidRef = useRef<string | null>(null);
  const lastWrittenTimestampRef = useRef<string>('');

  const loadUserGraph = useCallback(
    async (signedInUser: AuthUser, repositoryOverride?: GraphRepository) => {
      if (loadedUidRef.current === signedInUser.uid) {
        return;
      }
      const repository = repositoryOverride ?? activeRepository;
      loadedUidRef.current = signedInUser.uid;
      setSyncState('loading');
      setCloudError('');

      try {
        const result = await repository.loadOrInitialize(signedInUser.uid);
        lastWrittenTimestampRef.current = result.graph.updatedAt;
        setLastSyncedAt(result.graph.updatedAt);
        setSyncState('ready');
        onRemoteGraphLoadedRef.current?.(result.graph, { initialized: result.initialized });
      } catch (error) {
        loadedUidRef.current = null;
        setSyncState('error');
        setCloudError(
          error instanceof Error && error.message
            ? error.message
            : 'No se pudo cargar tu grafo desde Firestore.',
        );
      }
    },
    [activeRepository],
  );

  useEffect(() => {
    if (!isConfigured) {
      setUser(null);
      setSyncState('unconfigured');
      loadedUidRef.current = null;
      return;
    }

    if (!activeAuthService) {
      return;
    }

    const unsubscribe = activeAuthService.onAuthStateChanged((nextUser) => {
      setUser(nextUser);
      if (nextUser) {
        void loadUserGraph(nextUser);
      } else {
        loadedUidRef.current = null;
        setLastSyncedAt(null);
        setSyncState('signed-out');
      }
    });

    return () => {
      unsubscribe();
    };
  }, [activeAuthService, isConfigured, loadUserGraph]);

  useEffect(() => {
    if (!user || !isConfigured) {
      return;
    }

    const unsubscribe = activeRepository.subscribe(
      user.uid,
      (remoteGraph) => {
        if (remoteGraph.updatedAt && remoteGraph.updatedAt === lastWrittenTimestampRef.current) {
          return;
        }
        lastWrittenTimestampRef.current = remoteGraph.updatedAt;
        setLastSyncedAt(remoteGraph.updatedAt);
        setSyncState('ready');
        onRemoteGraphLoadedRef.current?.(remoteGraph, { initialized: false });
      },
      () => {
        setSyncState('error');
        setCloudError('Se perdió la sincronización en tiempo real con Firestore.');
      },
    );

    return () => {
      unsubscribe();
    };
  }, [activeRepository, isConfigured, user]);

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
        activeAuthService === null ? await getFirebaseRuntimeServices(env) : null;
      if (resolvedServices) {
        setRuntimeServices(resolvedServices);
      }
      const resolvedAuthService = activeAuthService ?? resolvedServices?.authService ?? null;
      const resolvedRepository =
        injectedRepository ?? resolvedServices?.graphRepository ?? activeRepository;
      if (!resolvedAuthService) {
        throw new Error('No se pudo inicializar Firebase Auth.');
      }
      const signedInUser = await resolvedAuthService.signInWithGoogle();
      setUser(signedInUser);
      await loadUserGraph(signedInUser, resolvedRepository);
    } catch (error) {
      setSyncState('signed-out');
      setCloudError(
        error instanceof Error && error.message
          ? error.message
          : formatFirebaseAuthError(error),
      );
    }
  }, [activeAuthService, activeRepository, env, injectedRepository, isConfigured, loadUserGraph]);

  const signOutUser = useCallback(async () => {
    if (!activeAuthService) {
      return;
    }
    setCloudError('');
    try {
      await activeAuthService.signOut();
      loadedUidRef.current = null;
      setUser(null);
      setLastSyncedAt(null);
      setSyncState(isConfigured ? 'signed-out' : 'unconfigured');
    } catch {
      setCloudError('No se pudo cerrar sesión en Firebase.');
    }
  }, [activeAuthService, isConfigured]);

  const saveGraph = useCallback(
    async (snapshot: CloudGraphSnapshotInput): Promise<boolean> => {
      const targetUserId = user?.uid ?? LOCAL_FALLBACK_USER_ID;
      const updatedAt = new Date().toISOString();
      const payload: StoredContactGraph = {
        ...createEmptyStoredGraph(updatedAt),
        contacts: snapshot.contacts,
        edges: snapshot.edges,
        positions: snapshot.positions,
        socialLinks: snapshot.socialLinks ?? {},
      };

      if (user) {
        setSyncState('saving');
      }
      setCloudError('');

      try {
        lastWrittenTimestampRef.current = updatedAt;
        await activeRepository.save(targetUserId, payload);
        if (user) {
          setLastSyncedAt(updatedAt);
          setSyncState('ready');
        }
        return true;
      } catch (error) {
        if (user) {
          setSyncState('error');
          setCloudError(
            error instanceof Error && error.message
              ? error.message
              : 'No se pudo guardar el grafo en Firestore.',
          );
        }
        return false;
      }
    },
    [activeRepository, user],
  );

  const clearCloudError = useCallback(() => {
    setCloudError('');
  }, []);

  return {
    isConfigured,
    missingEnvKeys: isConfigured ? [] : configResult.missingKeys,
    user,
    syncState,
    lastSyncedAt,
    cloudError,
    repositoryKind: activeRepository.kind,
    clearCloudError,
    signInWithGoogle,
    signOut: signOutUser,
    saveGraph,
  };
}
