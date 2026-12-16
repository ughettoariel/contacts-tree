import { describe, expect, it } from 'vitest';
import firestoreRulesRaw from '../../firestore.rules?raw';

interface AuthContext {
  uid: string;
}

function evaluateContactsTreeFirestoreRules(
  rulesText: string,
  path: string,
  operation: 'read' | 'write',
  auth: AuthContext | null,
): boolean {
  const hasOwnerHelper =
    /function\s+isOwner\s*\(\s*userId\s*\)\s*\{\s*return\s+request\.auth\s*!=\s*null\s*&&\s*request\.auth\.uid\s*==\s*userId\s*;\s*\}/m.test(
      rulesText,
    );
  const hasUserDocMatch =
    /match\s+\/users\/\{userId\}\s*\{[\s\S]*allow\s+read,\s*write:\s*if\s+isOwner\(userId\);/m.test(
      rulesText,
    );
  const hasUserSubtreeMatch =
    /match\s+\/users\/\{userId\}\s*\{[\s\S]*match\s+\/\{document=\*\*\}\s*\{\s*allow\s+read,\s*write:\s*if\s+isOwner\(userId\);\s*\}/m.test(
      rulesText,
    );
  const hasDefaultDeny =
    /match\s+\/\{document=\*\*\}\s*\{\s*allow\s+read,\s*write:\s*if\s+false;\s*\}/m.test(rulesText);

  if (!hasOwnerHelper || !hasUserDocMatch || !hasUserSubtreeMatch || !hasDefaultDeny) {
    throw new Error('firestore.rules does not contain the expected owner-scoped rule structure.');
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
  it('uses rules_version 2, scopes access to users/{userId}, and never allows unconditional access', () => {
    expect(firestoreRulesRaw).toContain("rules_version = '2';");
    expect(firestoreRulesRaw).toContain('service cloud.firestore');
    expect(firestoreRulesRaw).toMatch(
      /request\.auth\s*!=\s*null\s*&&\s*request\.auth\.uid\s*==\s*userId/,
    );
    expect(firestoreRulesRaw).toMatch(/allow\s+read,\s*write:\s*if\s+false;/);
    expect(firestoreRulesRaw).not.toMatch(/allow\s+[^;]*if\s+true/);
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
