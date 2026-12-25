import { describe, expect, it } from 'vitest';
import { reconcileInferredFamilyEdges } from './familyInference';
import {
  computeAutoPositions,
  computeCoupleBranchGeometry,
  computeTreeLayout,
  filterVisibleCanvasEdges,
  findCoupleBranches,
  getHiddenRedundantInferredEdgeIds,
} from './layout';
import type { Contact, NodePositionMap, RelationshipEdge } from './types';

function makeContact(id: string, givenName: string, familyName = 'Test'): Contact {
  return {
    id,
    containerName: 'Apple vCard',
    givenName,
    familyName,
    nickname: '',
    organizationName: '',
    jobTitle: '',
    birthday: '',
    phones: [],
    emails: [],
    relations: [],
    photoUrl: null,
    photoBase64: null,
    photoRemoved: false,
    notes: '',
  };
}

function assertNoOverlaps(positions: NodePositionMap, minGapX = 210, minGapY = 92) {
  const entries = Object.entries(positions);
  for (let left = 0; left < entries.length; left += 1) {
    const [leftId, leftPos] = entries[left];
    expect(Number.isFinite(leftPos.x), `${leftId}.x must be finite`).toBe(true);
    expect(Number.isFinite(leftPos.y), `${leftId}.y must be finite`).toBe(true);
    for (let right = left + 1; right < entries.length; right += 1) {
      const [rightId, rightPos] = entries[right];
      const separated =
        Math.abs(leftPos.x - rightPos.x) >= minGapX ||
        Math.abs(leftPos.y - rightPos.y) >= minGapY;
      expect(
        separated,
        `Overlap between ${leftId} (${leftPos.x},${leftPos.y}) and ${rightId} (${rightPos.x},${rightPos.y})`,
      ).toBe(true);
    }
  }
}

describe('Zero-context verification edge cases for generational layout and inferred edge visibility', () => {
  it('does not corrupt partner union-find groups when rolling back a conflicting partner edge', () => {
    // Acyclic parent-child DAG: A -> B, A -> C.
    // Valid partner edge: B <-> C.
    // Conflicting partner edge: A <-> B (cannot merge A with its child B).
    // Rolling back A <-> B must not leave C merged into A via path compression.
    const contacts = [makeContact('A', 'Parent'), makeContact('B', 'ChildB'), makeContact('C', 'ChildC')];
    const edges: RelationshipEdge[] = [
      { id: 'e-ab', fromId: 'A', toId: 'B', fromLabel: 'Hijo', toLabel: 'father' },
      { id: 'e-ac', fromId: 'A', toId: 'C', fromLabel: 'Hija', toLabel: 'father' },
      { id: 'e-bc-partner', fromId: 'B', toId: 'C', fromLabel: 'spouse', toLabel: 'spouse' },
      { id: 'e-ab-conflict', fromId: 'A', toId: 'B', fromLabel: 'partner', toLabel: 'partner' },
    ];

    for (const positions of [
      computeAutoPositions(contacts, edges, {}),
      computeTreeLayout(contacts, edges, 'A'),
    ]) {
      assertNoOverlaps(positions);
      expect(positions.B.y, 'B must be strictly below parent A').toBeGreaterThan(positions.A.y);
      expect(positions.C.y, 'C must be strictly below parent A').toBeGreaterThan(positions.A.y);
      expect(positions.B.y, 'Valid partner pair B and C should remain on the same row').toBe(
        positions.C.y,
      );
    }
  });

  it('preserves strict parent-child Y order in partially positioned components even when an unplaced descendant has a non-parent edge to a placed ancestor', () => {
    const contacts = [
      makeContact('gp', 'Abuelo'),
      makeContact('c', 'Nieto'),
      makeContact('p', 'Padre'),
    ];
    const edges: RelationshipEdge[] = [
      { id: 'e-gp-c-friend', fromId: 'gp', toId: 'c', fromLabel: 'friend', toLabel: 'friend' },
      { id: 'e-gp-p', fromId: 'gp', toId: 'p', fromLabel: 'Hijo', toLabel: 'father' },
      { id: 'e-p-c', fromId: 'p', toId: 'c', fromLabel: 'Hijo', toLabel: 'father' },
    ];

    const positions = computeAutoPositions(contacts, edges, {
      gp: { x: 400, y: 100 },
    });

    assertNoOverlaps(positions);
    expect(positions.gp).toEqual({ x: 400, y: 100 });
    expect(positions.p.y, 'Padre must sit strictly below Abuelo').toBeGreaterThan(positions.gp.y);
    expect(positions.c.y, 'Nieto must sit strictly below Padre').toBeGreaterThan(positions.p.y);
  });

  it('handles prototype-property contact IDs safely without skipping placement or producing NaN', () => {
    const contacts = [
      makeContact('toString', 'Parent'),
      makeContact('constructor', 'Child'),
      makeContact('valueOf', 'Spouse'),
    ];
    const edges: RelationshipEdge[] = [
      { id: 'e-1', fromId: 'toString', toId: 'constructor', fromLabel: 'Hijo', toLabel: 'father' },
      { id: 'e-2', fromId: 'toString', toId: 'valueOf', fromLabel: 'spouse', toLabel: 'spouse' },
      { id: 'e-3', fromId: 'valueOf', toId: 'constructor', fromLabel: 'Hijo', toLabel: 'mother' },
    ];

    const autoPositions = computeAutoPositions(contacts, edges, {});
    expect(Object.prototype.hasOwnProperty.call(autoPositions, 'toString')).toBe(true);
    expect(Object.prototype.hasOwnProperty.call(autoPositions, 'constructor')).toBe(true);
    expect(Object.prototype.hasOwnProperty.call(autoPositions, 'valueOf')).toBe(true);
    assertNoOverlaps(autoPositions);
    const parentPos = Object.getOwnPropertyDescriptor(autoPositions, 'toString')?.value as
      | { x: number; y: number }
      | undefined;
    const childPos = Object.getOwnPropertyDescriptor(autoPositions, 'constructor')?.value as
      | { x: number; y: number }
      | undefined;
    const spousePos = Object.getOwnPropertyDescriptor(autoPositions, 'valueOf')?.value as
      | { x: number; y: number }
      | undefined;
    expect(childPos!.y).toBeGreaterThan(parentPos!.y);
    expect(parentPos!.y).toBe(spousePos!.y);

    // Couple branch geometry must return null (not NaN) when partner positions are absent.
    const { branches } = findCoupleBranches(contacts, edges);
    expect(branches).toHaveLength(1);
    expect(computeCoupleBranchGeometry(branches[0], {})).toBeNull();
  });

  it('lays out blended multi-partner families cleanly with both couple branches intact', () => {
    const contacts = [
      makeContact('p-mid', 'Martín'),
      makeContact('sp-1', 'Sofía'),
      makeContact('sp-2', 'Lucía'),
      makeContact('ch-1', 'Mateo'),
      makeContact('ch-2', 'Camila'),
      makeContact('ch-3', 'Tomás'),
    ];
    const edges = reconcileInferredFamilyEdges(contacts, [
      { id: 'e-sp1', fromId: 'p-mid', toId: 'sp-1', fromLabel: 'spouse', toLabel: 'spouse' },
      { id: 'e-sp2', fromId: 'p-mid', toId: 'sp-2', fromLabel: 'partner', toLabel: 'partner' },
      { id: 'e-c1a', fromId: 'p-mid', toId: 'ch-1', fromLabel: 'Hijo', toLabel: 'father' },
      { id: 'e-c1b', fromId: 'sp-1', toId: 'ch-1', fromLabel: 'Hijo', toLabel: 'mother' },
      { id: 'e-c2a', fromId: 'p-mid', toId: 'ch-2', fromLabel: 'Hija', toLabel: 'father' },
      { id: 'e-c2b', fromId: 'sp-1', toId: 'ch-2', fromLabel: 'Hija', toLabel: 'mother' },
      { id: 'e-c3a', fromId: 'p-mid', toId: 'ch-3', fromLabel: 'Hijo', toLabel: 'father' },
      { id: 'e-c3b', fromId: 'sp-2', toId: 'ch-3', fromLabel: 'Hijo', toLabel: 'mother' },
    ]);

    const positions = computeAutoPositions(contacts, edges, {});
    assertNoOverlaps(positions);
    expect(positions['p-mid'].y).toBe(positions['sp-1'].y);
    expect(positions['p-mid'].y).toBe(positions['sp-2'].y);
    for (const childId of ['ch-1', 'ch-2', 'ch-3']) {
      expect(positions[childId].y).toBeGreaterThan(positions['p-mid'].y);
    }

    const { branches } = findCoupleBranches(contacts, edges);
    expect(branches).toHaveLength(2);
    for (const branch of branches) {
      const geometry = computeCoupleBranchGeometry(branch, positions);
      expect(geometry).not.toBeNull();
      expect(geometry!.branchY).toBeGreaterThan(geometry!.hubPoint.y);
    }
  });

  it('hides inferred in-law edge bridged by a manual sibling + partner, and reveals it when the bridge is missing', () => {
    const contacts = [
      makeContact('s1', 'Martín'),
      makeContact('s2', 'Clara'),
      makeContact('sp', 'Sofía'),
    ];
    const edges = reconcileInferredFamilyEdges(contacts, [
      { id: 'e-sib', fromId: 's1', toId: 's2', fromLabel: 'sister', toLabel: 'brother', origin: 'manual' },
      { id: 'e-sp', fromId: 's1', toId: 'sp', fromLabel: 'spouse', toLabel: 'spouse', origin: 'manual' },
    ]);

    const inferredInLaw = edges.find((edge) => edge.origin === 'inferred');
    expect(inferredInLaw).toBeDefined();

    // All three visible -> manual sibling + partner bridge is visible, so inferred in-law is hidden.
    const hiddenAll = getHiddenRedundantInferredEdgeIds(contacts, edges);
    expect(hiddenAll.has(inferredInLaw!.id)).toBe(true);
    expect(hiddenAll.has('e-sib')).toBe(false);

    // Hide s1 (the bridge) -> inferred in-law between Clara and Sofía must be drawn.
    const withoutBridge = contacts.filter((contact) => contact.id !== 's1');
    const visibleWithoutBridge = filterVisibleCanvasEdges(withoutBridge, edges);
    expect(visibleWithoutBridge.some((edge) => edge.id === inferredInLaw!.id)).toBe(true);
  });
});
