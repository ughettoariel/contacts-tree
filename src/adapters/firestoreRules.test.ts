import { describe, expect, it } from 'vitest';
import firestoreRulesRaw from '../../firestore.rules?raw';

interface AuthContext {
  uid: string;
}

function extractAllowStatements(rulesText: string): string[] {
  const withoutLineComments = rulesText.replace(/\/\/[^\n]*/g, '');
  const withoutBlockComments = withoutLineComments.replace(/\/\*[\s\S]*?\*\//g, '');
  return (withoutBlockComments.match(/allow\s+[^;]+;/g) ?? []).map((statement) =>
    statement.replace(/\s+/g, ' ').trim(),
  );
}

function evaluateContactsTreeFirestoreRules(
  rulesText: string,
  path: string,
  operation: 'read' | 'write',
  auth: AuthContext | null,
): boolean {
  const allowStatements = extractAllowStatements(rulesText);
  const expectedAllowStatements = [
    'allow read, write: if isOwner(userId);',
    'allow read, write: if isOwner(userId);',
    'allow read, write: if false;',
  ];

  const hasExactAllowStatements =
    allowStatements.length === expectedAllowStatements.length &&
    allowStatements.every((statement, index) => statement === expectedAllowStatements[index]);

  const hasOwnerHelper =
    /function\s+isOwner\s*\(\s*userId\s*\)\s*\{\s*return\s+request\.auth\s*!=\s*null\s*&&\s*request\.auth\.uid\s*==\s*userId\s*;\s*\}/m.test(
      rulesText,
    );
  const hasUserDocMatch =
    /match\s+\/users\/\{userId\}\s*\{\s*allow\s+read,\s*write:\s*if\s+isOwner\(userId\);\s*match\s+\/\{document=\*\*\}\s*\{\s*allow\s+read,\s*write:\s*if\s+isOwner\(userId\);\s*\}\s*\}/m.test(
      rulesText,
    );
  const hasDefaultDeny =
    /match\s+\/\{document=\*\*\}\s*\{\s*allow\s+read,\s*write:\s*if\s+false;\s*\}/m.test(rulesText);

  if (!hasExactAllowStatements || !hasOwnerHelper || !hasUserDocMatch || !hasDefaultDeny) {
    throw new Error('firestore.rules does not match the strict owner-only allow policy.');
  }

  void operation;
  const normalizedSegments = path.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean);
  if (normalizedSegments.length >= 2 && normalizedSegments[0] === 'users') {
    const targetUserId = normalizedSegments[1];
    return auth !== null && auth.uid === targetUserId;
  }

  return false;
}

describe('firestore.rules security invariants', () => {
  it('uses rules_version 2 and contains only owner-scoped allows plus root default deny', () => {
    expect(firestoreRulesRaw).toContain("rules_version = '2';");
    expect(firestoreRulesRaw).toContain('service cloud.firestore');
    expect(extractAllowStatements(firestoreRulesRaw)).toEqual([
      'allow read, write: if isOwner(userId);',
      'allow read, write: if isOwner(userId);',
      'allow read, write: if false;',
    ]);
  });

  it('rejects any modified ruleset that adds an extra permissive allow clause', () => {
    const tamperedRules = firestoreRulesRaw.replace(
      'allow read, write: if false;',
      'allow read: if request.auth != null;\n      allow read, write: if false;',
    );

    expect(() =>
      evaluateContactsTreeFirestoreRules(tamperedRules, 'users/alice', 'read', { uid: 'alice' }),
    ).toThrow(/strict owner-only allow policy/);
  });

  it('allows reads and writes only when authenticated uid matches users/{userId}', () => {
    expect(
      evaluateContactsTreeFirestoreRules(firestoreRulesRaw, 'users/alice', 'read', {
        uid: 'alice',
      }),
    ).toBe(true);
    expect(
      evaluateContactsTreeFirestoreRules(firestoreRulesRaw, 'users/alice', 'write', {
        uid: 'alice',
      }),
    ).toBe(true);
    expect(
      evaluateContactsTreeFirestoreRules(firestoreRulesRaw, 'users/alice/graph/main', 'read', {
        uid: 'alice',
      }),
    ).toBe(true);
    expect(
      evaluateContactsTreeFirestoreRules(firestoreRulesRaw, 'users/alice/graph/main', 'write', {
        uid: 'alice',
      }),
    ).toBe(true);
    expect(
      evaluateContactsTreeFirestoreRules(firestoreRulesRaw, 'users/alice/photos/contact-1', 'write', {
        uid: 'alice',
      }),
    ).toBe(true);
  });

  it('denies unauthenticated users, cross-user access, and paths outside users/{userId}', () => {
    expect(evaluateContactsTreeFirestoreRules(firestoreRulesRaw, 'users/alice', 'read', null)).toBe(
      false,
    );
    expect(
      evaluateContactsTreeFirestoreRules(firestoreRulesRaw, 'users/alice/graph/main', 'write', null),
    ).toBe(false);
    expect(
      evaluateContactsTreeFirestoreRules(firestoreRulesRaw, 'users/alice', 'read', { uid: 'bob' }),
    ).toBe(false);
    expect(
      evaluateContactsTreeFirestoreRules(firestoreRulesRaw, 'users/alice/graph/main', 'write', {
        uid: 'bob',
      }),
    ).toBe(false);
    expect(
      evaluateContactsTreeFirestoreRules(firestoreRulesRaw, 'graphs/main', 'read', {
        uid: 'alice',
      }),
    ).toBe(false);
    expect(
      evaluateContactsTreeFirestoreRules(firestoreRulesRaw, 'public/contacts', 'write', {
        uid: 'alice',
      }),
    ).toBe(false);
    expect(
      evaluateContactsTreeFirestoreRules(firestoreRulesRaw, 'public/contacts', 'read', null),
    ).toBe(false);
  });
});
