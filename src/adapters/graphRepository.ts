import type { Firestore } from 'firebase/firestore';
import type { Contact, EdgeOrigin, NodePositionMap, RelationshipEdge } from '../core/types';
import { isValidContactGender } from './contactGenderStorage';
import {
  assertSafeIdentifier,
  sanitizeContactPhotoBase64,
  sanitizeContactPhotoUrl,
  sanitizeExternalHttpUrl,
} from './photoStore';

export const GRAPH_SCHEMA_VERSION = 1 as const;
export const FIRESTORE_GRAPH_COLLECTION = 'graph';
export const FIRESTORE_GRAPH_DOCUMENT_ID = 'main';

export type SocialPlatform =
  | 'instagram'
  | 'facebook'
  | 'linkedin'
  | 'x'
  | 'github'
  | 'bluesky'
  | 'other';

export interface VerifiedSocialLink {
  platform: SocialPlatform;
  handle: string;
  url: string;
  verifiedAt: string;
}

export type VerifiedSocialLinksMap = Record<string, VerifiedSocialLink[]>;

export interface StoredContactGraph {
  schemaVersion: typeof GRAPH_SCHEMA_VERSION;
  contacts: Contact[];
  edges: RelationshipEdge[];
  positions: NodePositionMap;
  socialLinks: VerifiedSocialLinksMap;
  updatedAt: string;
}

export interface LoadOrInitializeResult {
  graph: StoredContactGraph;
  initialized: boolean;
}

export interface GraphRepository {
  readonly kind: 'firestore' | 'memory';
  load(userId: string): Promise<StoredContactGraph | null>;
  loadOrInitialize(userId: string): Promise<LoadOrInitializeResult>;
  save(userId: string, graph: StoredContactGraph): Promise<void>;
  subscribe(
    userId: string,
    onGraph: (graph: StoredContactGraph) => void,
    onError?: (error: Error) => void,
  ): () => void;
  clear(userId: string): Promise<void>;
}

export interface FirestoreDocumentDriver {
  read(pathSegments: readonly [string, ...string[]]): Promise<Record<string, unknown> | null>;
  write(pathSegments: readonly [string, ...string[]], data: Record<string, unknown>): Promise<void>;
  remove(pathSegments: readonly [string, ...string[]]): Promise<void>;
  listen(
    pathSegments: readonly [string, ...string[]],
    onData: (data: Record<string, unknown> | null) => void,
    onError?: (error: Error) => void,
  ): () => void;
}

export function createEmptyStoredGraph(updatedAt = new Date().toISOString()): StoredContactGraph {
  return {
    schemaVersion: GRAPH_SCHEMA_VERSION,
    contacts: [],
    edges: [],
    positions: {},
    socialLinks: {},
    updatedAt,
  };
}

export function buildUserGraphPath(userId: string): [string, string, string, string] {
  const safeUserId = assertSafeIdentifier(userId, 'userId');
  return ['users', safeUserId, FIRESTORE_GRAPH_COLLECTION, FIRESTORE_GRAPH_DOCUMENT_ID];
}

function sanitizeContactForStorage(contact: Contact): Contact {
  const sanitized: Contact = {
    id: String(contact.id ?? ''),
    containerName: String(contact.containerName ?? ''),
    givenName: String(contact.givenName ?? ''),
    familyName: String(contact.familyName ?? ''),
    nickname: String(contact.nickname ?? ''),
    organizationName: String(contact.organizationName ?? ''),
    jobTitle: String(contact.jobTitle ?? ''),
    birthday: String(contact.birthday ?? ''),
    phones: Array.isArray(contact.phones)
      ? contact.phones.map((phone) => ({
          label: String(phone.label ?? ''),
          value: String(phone.value ?? ''),
        }))
      : [],
    emails: Array.isArray(contact.emails)
      ? contact.emails.map((email) => ({
          label: String(email.label ?? ''),
          value: String(email.value ?? ''),
        }))
      : [],
    relations: Array.isArray(contact.relations)
      ? contact.relations.map((relation) => {
          const cleanRelation: Contact['relations'][number] = {
            label: String(relation.label ?? ''),
            value: String(relation.value ?? ''),
          };
          if (relation.linkedId) {
            cleanRelation.linkedId = String(relation.linkedId);
          }
          if (relation.edgeId) {
            cleanRelation.edgeId = String(relation.edgeId);
          }
          return cleanRelation;
        })
      : [],
    photoUrl: sanitizeContactPhotoUrl(contact.photoUrl),
    photoBase64: sanitizeContactPhotoBase64(contact.photoBase64),
    photoRemoved: Boolean(contact.photoRemoved),
    notes: String(contact.notes ?? ''),
  };

  if (isValidContactGender(contact.gender)) {
    sanitized.gender = contact.gender;
  }
  if (typeof contact.photoRef === 'string' && contact.photoRef.trim()) {
    sanitized.photoRef = contact.photoRef.trim();
  }
  if (contact.photoSource === 'contact' || contact.photoSource === 'profile') {
    sanitized.photoSource = contact.photoSource;
  }
  if (contact.etag) {
    sanitized.etag = String(contact.etag);
  }
  if (contact.resourceName) {
    sanitized.resourceName = String(contact.resourceName);
  }

  return sanitized;
}

function sanitizePositions(rawPositions: unknown): NodePositionMap {
  if (!rawPositions || typeof rawPositions !== 'object') {
    return {};
  }
  const positions: NodePositionMap = {};
  for (const [contactId, value] of Object.entries(rawPositions as Record<string, unknown>)) {
    if (!value || typeof value !== 'object') {
      continue;
    }
    const candidate = value as { x?: unknown; y?: unknown };
    if (
      typeof candidate.x === 'number' &&
      Number.isFinite(candidate.x) &&
      typeof candidate.y === 'number' &&
      Number.isFinite(candidate.y)
    ) {
      positions[contactId] = { x: candidate.x, y: candidate.y };
    }
  }
  return positions;
}

const VALID_EDGE_ORIGINS = new Set<EdgeOrigin>(['manual', 'inferred']);

function sanitizeEdges(rawEdges: unknown): RelationshipEdge[] {
  if (!Array.isArray(rawEdges)) {
    return [];
  }
  const edges: RelationshipEdge[] = [];
  for (const item of rawEdges) {
    if (!item || typeof item !== 'object') {
      continue;
    }
    const candidate = item as Partial<RelationshipEdge>;
    if (!candidate.id || !candidate.fromId || !candidate.toId) {
      continue;
    }
    const sanitizedEdge: RelationshipEdge = {
      id: String(candidate.id),
      fromId: String(candidate.fromId),
      toId: String(candidate.toId),
      fromLabel: String(candidate.fromLabel ?? ''),
      toLabel: String(candidate.toLabel ?? ''),
    };
    if (
      typeof candidate.origin === 'string' &&
      VALID_EDGE_ORIGINS.has(candidate.origin as EdgeOrigin)
    ) {
      sanitizedEdge.origin = candidate.origin as EdgeOrigin;
    }
    edges.push(sanitizedEdge);
  }
  return edges;
}

const VALID_SOCIAL_PLATFORMS = new Set<SocialPlatform>([
  'instagram',
  'facebook',
  'linkedin',
  'x',
  'github',
  'bluesky',
  'other',
]);

function sanitizeSocialLinks(rawSocialLinks: unknown): VerifiedSocialLinksMap {
  if (!rawSocialLinks || typeof rawSocialLinks !== 'object') {
    return {};
  }
  const result: VerifiedSocialLinksMap = {};
  for (const [contactId, rawList] of Object.entries(rawSocialLinks as Record<string, unknown>)) {
    if (!Array.isArray(rawList)) {
      continue;
    }
    const links: VerifiedSocialLink[] = [];
    for (const entry of rawList) {
      if (!entry || typeof entry !== 'object') {
        continue;
      }
      const candidate = entry as Partial<VerifiedSocialLink>;
      const platform = VALID_SOCIAL_PLATFORMS.has(candidate.platform as SocialPlatform)
        ? (candidate.platform as SocialPlatform)
        : 'other';
      const handle = String(candidate.handle ?? '').trim();
      const url = sanitizeExternalHttpUrl(candidate.url);
      if (!handle && !url) {
        continue;
      }
      links.push({
        platform,
        handle,
        url,
        verifiedAt:
          typeof candidate.verifiedAt === 'string' && candidate.verifiedAt
            ? candidate.verifiedAt
            : new Date().toISOString(),
      });
    }
    if (links.length > 0) {
      result[contactId] = links;
    }
  }
  return result;
}

export function normalizeStoredContactGraph(raw: unknown): StoredContactGraph {
  if (!raw || typeof raw !== 'object') {
    return createEmptyStoredGraph();
  }
  const record = raw as Record<string, unknown>;
  const rawContacts = Array.isArray(record.contacts) ? (record.contacts as Contact[]) : [];
  return {
    schemaVersion: GRAPH_SCHEMA_VERSION,
    contacts: rawContacts
      .filter((item): item is Contact => Boolean(item && typeof item === 'object' && item.id))
      .map(sanitizeContactForStorage),
    edges: sanitizeEdges(record.edges),
    positions: sanitizePositions(record.positions),
    socialLinks: sanitizeSocialLinks(record.socialLinks),
    updatedAt:
      typeof record.updatedAt === 'string' && record.updatedAt
        ? record.updatedAt
        : new Date().toISOString(),
  };
}

function serializeStoredGraph(graph: StoredContactGraph): Record<string, unknown> {
  const normalized = normalizeStoredContactGraph({
    ...graph,
    updatedAt: graph.updatedAt || new Date().toISOString(),
  });
  return {
    schemaVersion: normalized.schemaVersion,
    contacts: normalized.contacts,
    edges: normalized.edges,
    positions: normalized.positions,
    socialLinks: normalized.socialLinks,
    updatedAt: normalized.updatedAt,
  };
}

export class InMemoryGraphRepository implements GraphRepository {
  readonly kind = 'memory' as const;
  private readonly store = new Map<string, StoredContactGraph>();
  private readonly listeners = new Map<string, Set<(graph: StoredContactGraph) => void>>();

  async load(userId: string): Promise<StoredContactGraph | null> {
    const safeUserId = assertSafeIdentifier(userId, 'userId');
    const existing = this.store.get(safeUserId);
    return existing ? structuredClone(existing) : null;
  }

  async loadOrInitialize(userId: string): Promise<LoadOrInitializeResult> {
    const existing = await this.load(userId);
    if (existing) {
      return { graph: existing, initialized: false };
    }
    const emptyGraph = createEmptyStoredGraph();
    await this.save(userId, emptyGraph);
    return { graph: structuredClone(emptyGraph), initialized: true };
  }

  async save(userId: string, graph: StoredContactGraph): Promise<void> {
    const safeUserId = assertSafeIdentifier(userId, 'userId');
    const normalized = normalizeStoredContactGraph({
      ...graph,
      updatedAt: graph.updatedAt || new Date().toISOString(),
    });
    this.store.set(safeUserId, structuredClone(normalized));
    const userListeners = this.listeners.get(safeUserId);
    if (userListeners) {
      for (const listener of userListeners) {
        listener(structuredClone(normalized));
      }
    }
  }

  subscribe(
    userId: string,
    onGraph: (graph: StoredContactGraph) => void,
  ): () => void {
    const safeUserId = assertSafeIdentifier(userId, 'userId');
    let userListeners = this.listeners.get(safeUserId);
    if (!userListeners) {
      userListeners = new Set();
      this.listeners.set(safeUserId, userListeners);
    }
    userListeners.add(onGraph);

    const current = this.store.get(safeUserId);
    if (current) {
      onGraph(structuredClone(current));
    }

    return () => {
      userListeners?.delete(onGraph);
      if (userListeners && userListeners.size === 0) {
        this.listeners.delete(safeUserId);
      }
    };
  }

  async clear(userId: string): Promise<void> {
    const safeUserId = assertSafeIdentifier(userId, 'userId');
    this.store.delete(safeUserId);
  }
}

export function createFirebaseFirestoreDriver(
  firestoreOrLoader: Firestore | (() => Promise<Firestore>),
): FirestoreDocumentDriver {
  let cachedSdkPromise: Promise<typeof import('firebase/firestore')> | null = null;
  const loadSdk = () => {
    if (!cachedSdkPromise) {
      cachedSdkPromise = import('firebase/firestore').catch((error) => {
        cachedSdkPromise = null;
        throw error;
      });
    }
    return cachedSdkPromise;
  };
  const resolveFirestore =
    typeof firestoreOrLoader === 'function'
      ? firestoreOrLoader
      : () => Promise.resolve(firestoreOrLoader);

  return {
    async read(pathSegments) {
      const [firestore, { doc, getDoc }] = await Promise.all([resolveFirestore(), loadSdk()]);
      const reference = doc(firestore, ...pathSegments);
      const snapshot = await getDoc(reference);
      if (!snapshot.exists()) {
        return null;
      }
      return snapshot.data() as Record<string, unknown>;
    },
    async write(pathSegments, data) {
      const [firestore, { doc, setDoc }] = await Promise.all([resolveFirestore(), loadSdk()]);
      const reference = doc(firestore, ...pathSegments);
      await setDoc(reference, data);
    },
    async remove(pathSegments) {
      const [firestore, { deleteDoc, doc }] = await Promise.all([resolveFirestore(), loadSdk()]);
      const reference = doc(firestore, ...pathSegments);
      await deleteDoc(reference);
    },
    listen(pathSegments, onData, onError) {
      let active = true;
      let unsubscribe: (() => void) | null = null;

      void Promise.all([resolveFirestore(), loadSdk()])
        .then(([firestore, { doc, onSnapshot }]) => {
          if (!active) {
            return;
          }
          const reference = doc(firestore, ...pathSegments);
          unsubscribe = onSnapshot(
            reference,
            (snapshot) => {
              onData(snapshot.exists() ? (snapshot.data() as Record<string, unknown>) : null);
            },
            (error) => {
              onError?.(error instanceof Error ? error : new Error('Firestore listener failed.'));
            },
          );
        })
        .catch((error) => {
          if (active) {
            onError?.(error instanceof Error ? error : new Error('Failed to load Firestore SDK.'));
          }
        });

      return () => {
        active = false;
        unsubscribe?.();
      };
    },
  };
}

export class FirestoreGraphRepository implements GraphRepository {
  readonly kind = 'firestore' as const;
  private readonly driver: FirestoreDocumentDriver;

  constructor(driver: FirestoreDocumentDriver) {
    this.driver = driver;
  }

  async load(userId: string): Promise<StoredContactGraph | null> {
    const path = buildUserGraphPath(userId);
    const data = await this.driver.read(path);
    return data ? normalizeStoredContactGraph(data) : null;
  }

  async loadOrInitialize(userId: string): Promise<LoadOrInitializeResult> {
    const existing = await this.load(userId);
    if (existing) {
      return { graph: existing, initialized: false };
    }
    const emptyGraph = createEmptyStoredGraph();
    await this.save(userId, emptyGraph);
    return { graph: emptyGraph, initialized: true };
  }

  async save(userId: string, graph: StoredContactGraph): Promise<void> {
    const path = buildUserGraphPath(userId);
    await this.driver.write(path, serializeStoredGraph(graph));
  }

  subscribe(
    userId: string,
    onGraph: (graph: StoredContactGraph) => void,
    onError?: (error: Error) => void,
  ): () => void {
    const path = buildUserGraphPath(userId);
    return this.driver.listen(
      path,
      (data) => {
        if (data) {
          onGraph(normalizeStoredContactGraph(data));
        }
      },
      onError,
    );
  }

  async clear(userId: string): Promise<void> {
    const path = buildUserGraphPath(userId);
    await this.driver.remove(path);
  }
}

export function createFirestoreGraphRepository(
  firestoreOrLoader: Firestore | (() => Promise<Firestore>),
): FirestoreGraphRepository {
  return new FirestoreGraphRepository(createFirebaseFirestoreDriver(firestoreOrLoader));
}
