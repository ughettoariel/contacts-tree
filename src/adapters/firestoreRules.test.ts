import { describe, expect, it } from 'vitest';
import firestoreRulesRaw from '../../firestore.rules?raw';

interface AuthContext {
  uid: string;
}

type FirestoreOperation = 'read' | 'create' | 'update' | 'delete';

const REQUIRED_GRAPH_KEYS = [
  'schemaVersion',
  'contacts',
  'edges',
  'positions',
  'socialLinks',
  'updatedAt',
] as const;

function createValidGraphPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: 1,
    contacts: [],
    edges: [],
    positions: {},
    socialLinks: {},
    updatedAt: '2026-12-16T21:00:00.000Z',
    ...overrides,
  };
}

function extractAllowStatements(rulesText: string): string[] {
  const withoutLineComments = rulesText.replace(/\/\/[^\n]*/g, '');
  const withoutBlockComments = withoutLineComments.replace(/\/\*[\s\S]*?\*\//g, '');
  return (withoutBlockComments.match(/allow\s+[^;]+;/g) ?? []).map((statement) =>
    statement.replace(/\s+/g, ' ').trim(),
  );
}

function validateGraphDocumentForRules(data: Record<string, unknown> | undefined): boolean {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return false;
  }
  const keys = Object.keys(data);
  if (
    keys.length !== REQUIRED_GRAPH_KEYS.length ||
    !keys.every((key) => (REQUIRED_GRAPH_KEYS as readonly string[]).includes(key)) ||
    !REQUIRED_GRAPH_KEYS.every((key) => key in data)
  ) {
    return false;
  }
  if (typeof data.schemaVersion !== 'number' || !Number.isInteger(data.schemaVersion) || data.schemaVersion !== 1) {
    return false;
  }
  if (!Array.isArray(data.contacts) || data.contacts.length > 5000) {
    return false;
  }
  if (!Array.isArray(data.edges) || data.edges.length > 10000) {
    return false;
  }
  if (
    !data.positions ||
    typeof data.positions !== 'object' ||
    Array.isArray(data.positions) ||
    Object.keys(data.positions as Record<string, unknown>).length > 5000
  ) {
    return false;
  }
  if (
    !data.socialLinks ||
    typeof data.socialLinks !== 'object' ||
    Array.isArray(data.socialLinks) ||
    Object.keys(data.socialLinks as Record<string, unknown>).length > 5000
  ) {
    return false;
  }
  if (
    typeof data.updatedAt !== 'string' ||
    data.updatedAt.length < 10 ||
    data.updatedAt.length > 64
  ) {
    return false;
  }
  return true;
}

function evaluateContactsTreeFirestoreRules(
  rulesText: string,
  path: string,
  operation: FirestoreOperation,
  auth: AuthContext | null,
  resourceData?: Record<string, unknown>,
): boolean {
  const allowStatements = extractAllowStatements(rulesText);
  const expectedAllowStatements = [
    'allow read, delete: if isOwner(userId);',
    'allow create, update: if isOwner(userId) && isValidGraphDocument(request.resource.data);',
    'allow read, write: if false;',
  ];

  const hasExactAllowStatements =
    allowStatements.length === expectedAllowStatements.length &&
    allowStatements.every((statement, index) => statement === expectedAllowStatements[index]);

  const hasOwnerHelper =
    /function\s+isOwner\s*\(\s*userId\s*\)\s*\{\s*return\s+request\.auth\s*!=\s*null\s*&&\s*request\.auth\.uid\s*==\s*userId\s*;\s*\}/m.test(
      rulesText,
    );
  const hasSchemaHelper =
    /function\s+isValidGraphDocument\s*\(\s*data\s*\)/m.test(rulesText) &&
    rulesText.includes('data.keys().hasOnly([') &&
    rulesText.includes('data.keys().hasAll([') &&
    rulesText.includes('data.schemaVersion is int') &&
    rulesText.includes('data.schemaVersion == 1') &&
    rulesText.includes('data.contacts is list') &&
    rulesText.includes('data.contacts.size() <= 5000') &&
    rulesText.includes('data.edges is list') &&
    rulesText.includes('data.edges.size() <= 10000') &&
    rulesText.includes('data.positions is map') &&
    rulesText.includes('data.positions.size() <= 5000') &&
    rulesText.includes('data.socialLinks is map') &&
    rulesText.includes('data.socialLinks.size() <= 5000') &&
    rulesText.includes('data.updatedAt is string') &&
    rulesText.includes('data.updatedAt.size() >= 10') &&
    rulesText.includes('data.updatedAt.size() <= 64');
  const hasGraphMainMatch =
    /match\s+\/users\/\{userId\}\/graph\/main\s*\{\s*allow\s+read,\s*delete:\s*if\s+isOwner\(userId\);\s*allow\s+create,\s*update:\s*if\s+isOwner\(userId\)\s*&&\s*isValidGraphDocument\(request\.resource\.data\);\s*\}/m.test(
      rulesText,
    );
  const hasDefaultDeny =
    /match\s+\/\{document=\*\*\}\s*\{\s*allow\s+read,\s*write:\s*if\s+false;\s*\}/m.test(rulesText);

  if (
    !hasExactAllowStatements ||
    !hasOwnerHelper ||
    !hasSchemaHelper ||
    !hasGraphMainMatch ||
    !hasDefaultDeny
  ) {
    throw new Error('firestore.rules does not match the strict owner-only schema policy.');
  }

  const normalizedSegments = path.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean);
  const isGraphMainPath =
    normalizedSegments.length === 4 &&
    normalizedSegments[0] === 'users' &&
    normalizedSegments[2] === 'graph' &&
    normalizedSegments[3] === 'main';

  if (!isGraphMainPath) {
    return false;
  }

  const targetUserId = normalizedSegments[1];
  const isOwner = auth !== null && auth.uid === targetUserId;
  if (!isOwner) {
    return false;
  }

  if (operation === 'read' || operation === 'delete') {
    return true;
  }

  return validateGraphDocumentForRules(resourceData);
}

describe('firestore.rules red-team security invariants', () => {
  it('uses rules_version 2 and restricts access strictly to users/{userId}/graph/main plus root default deny', () => {
    expect(firestoreRulesRaw).toContain("rules_version = '2';");
    expect(firestoreRulesRaw).toContain('service cloud.firestore');
    expect(extractAllowStatements(firestoreRulesRaw)).toEqual([
      'allow read, delete: if isOwner(userId);',
      'allow create, update: if isOwner(userId) && isValidGraphDocument(request.resource.data);',
      'allow read, write: if false;',
    ]);
  });

  it('rejects any modified ruleset that adds an extra permissive allow clause', () => {
    const tamperedRules = firestoreRulesRaw.replace(
      'allow read, write: if false;',
      'allow read: if request.auth != null;\n      allow read, write: if false;',
    );

    expect(() =>
      evaluateContactsTreeFirestoreRules(tamperedRules, 'users/alice/graph/main', 'read', {
        uid: 'alice',
      }),
    ).toThrow(/strict owner-only schema policy/);
  });

  it('allows owner read, delete, and schema-valid create/update on users/{userId}/graph/main', () => {
    const validPayload = createValidGraphPayload();

    expect(
      evaluateContactsTreeFirestoreRules(firestoreRulesRaw, 'users/alice/graph/main', 'read', {
        uid: 'alice',
      }),
    ).toBe(true);
    expect(
      evaluateContactsTreeFirestoreRules(
        firestoreRulesRaw,
        'users/alice/graph/main',
        'create',
        { uid: 'alice' },
        validPayload,
      ),
    ).toBe(true);
    expect(
      evaluateContactsTreeFirestoreRules(
        firestoreRulesRaw,
        'users/alice/graph/main',
        'update',
        { uid: 'alice' },
        validPayload,
      ),
    ).toBe(true);
    expect(
      evaluateContactsTreeFirestoreRules(firestoreRulesRaw, 'users/alice/graph/main', 'delete', {
        uid: 'alice',
      }),
    ).toBe(true);
  });

  it('denies unauthenticated users, cross-user access, and arbitrary wildcard subcollections', () => {
    const validPayload = createValidGraphPayload();

    expect(
      evaluateContactsTreeFirestoreRules(firestoreRulesRaw, 'users/alice/graph/main', 'read', null),
    ).toBe(false);
    expect(
      evaluateContactsTreeFirestoreRules(
        firestoreRulesRaw,
        'users/alice/graph/main',
        'create',
        null,
        validPayload,
      ),
    ).toBe(false);
    expect(
      evaluateContactsTreeFirestoreRules(firestoreRulesRaw, 'users/alice/graph/main', 'read', {
        uid: 'bob',
      }),
    ).toBe(false);
    expect(
      evaluateContactsTreeFirestoreRules(
        firestoreRulesRaw,
        'users/alice/graph/main',
        'update',
        { uid: 'bob' },
        validPayload,
      ),
    ).toBe(false);
    expect(
      evaluateContactsTreeFirestoreRules(
        firestoreRulesRaw,
        'users/alice',
        'create',
        { uid: 'alice' },
        validPayload,
      ),
    ).toBe(false);
    expect(
      evaluateContactsTreeFirestoreRules(
        firestoreRulesRaw,
        'users/alice/photos/contact-1',
        'create',
        { uid: 'alice' },
        validPayload,
      ),
    ).toBe(false);
    expect(
      evaluateContactsTreeFirestoreRules(
        firestoreRulesRaw,
        'users/alice/graph/other',
        'create',
        { uid: 'alice' },
        validPayload,
      ),
    ).toBe(false);
    expect(
      evaluateContactsTreeFirestoreRules(firestoreRulesRaw, 'graphs/main', 'read', {
        uid: 'alice',
      }),
    ).toBe(false);
  });

  it('blocks schema bypasses, role injection, type corruption, and oversized payloads on both create and update', () => {
    const invalidPayloads: Array<[string, Record<string, unknown>]> = [
      ['injected role field', createValidGraphPayload({ role: 'admin' })],
      ['missing socialLinks key', { schemaVersion: 1, contacts: [], edges: [], positions: {}, updatedAt: '2026-12-16T21:00:00.000Z' }],
      ['wrong schemaVersion int', createValidGraphPayload({ schemaVersion: 2 })],
      ['wrong schemaVersion type', createValidGraphPayload({ schemaVersion: '1' })],
      ['contacts not list', createValidGraphPayload({ contacts: {} })],
      ['edges not list', createValidGraphPayload({ edges: 'not-a-list' })],
      ['positions not map', createValidGraphPayload({ positions: [] })],
      ['socialLinks not map', createValidGraphPayload({ socialLinks: [] })],
      ['updatedAt too short', createValidGraphPayload({ updatedAt: '2026' })],
      ['updatedAt too long', createValidGraphPayload({ updatedAt: 'x'.repeat(65) })],
      ['oversized contacts list', createValidGraphPayload({ contacts: new Array(5001).fill({}) })],
      ['oversized edges list', createValidGraphPayload({ edges: new Array(10001).fill({}) })],
    ];

    for (const [label, payload] of invalidPayloads) {
      expect(
        evaluateContactsTreeFirestoreRules(
          firestoreRulesRaw,
          'users/alice/graph/main',
          'create',
          { uid: 'alice' },
          payload,
        ),
        `create should reject ${label}`,
      ).toBe(false);

      expect(
        evaluateContactsTreeFirestoreRules(
          firestoreRulesRaw,
          'users/alice/graph/main',
          'update',
          { uid: 'alice' },
          payload,
        ),
        `update should reject ${label}`,
      ).toBe(false);
    }
  });
});
