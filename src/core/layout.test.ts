import { describe, expect, it } from 'vitest';
import { createSampleGraphFixture } from '../test/fixtures';
import { reconcileInferredFamilyEdges } from './familyInference';
import {
  computeAutoPositions,
  computeCoupleBranchGeometry,
  computeTreeLayout,
  filterVisibleCanvasEdges,
  findCoupleBranches,
  getHiddenRedundantInferredEdgeIds,
  PARTNER_HORIZONTAL_GAP,
} from './layout';
import type { Contact, NodePositionMap, RelationshipEdge } from './types';

function makeTestContact(id: string, givenName: string, familyName = 'Test'): Contact {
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

function assertNoCardOverlaps(positions: NodePositionMap, minGapX = 210, minGapY = 92) {
  const entries = Object.entries(positions);
  for (let left = 0; left < entries.length; left += 1) {
    const [leftId, leftPos] = entries[left];
    expect(Number.isFinite(leftPos.x)).toBe(true);
    expect(Number.isFinite(leftPos.y)).toBe(true);
    for (let right = left + 1; right < entries.length; right += 1) {
      const [rightId, rightPos] = entries[right];
      const separated =
        Math.abs(leftPos.x - rightPos.x) >= minGapX ||
        Math.abs(leftPos.y - rightPos.y) >= minGapY;
      expect(
        separated,
        `Expected ${leftId} (${leftPos.x},${leftPos.y}) and ${rightId} (${rightPos.x},${rightPos.y}) not to overlap`,
      ).toBe(true);
    }
  }
}

function createFourGenerationFamily() {
  const contacts: Contact[] = [
    makeTestContact('gp-1', 'Carlos', 'Ríos'),
    makeTestContact('gp-2', 'Elena', 'Vega'),
    makeTestContact('mat-1', 'Roberto', 'Méndez'),
    makeTestContact('mat-2', 'Ana', 'Suárez'),
    makeTestContact('p-1', 'Martín', 'Ríos'),
    makeTestContact('p-2', 'Sofía', 'Méndez'),
    makeTestContact('p-3', 'Clara', 'Ríos'),
    makeTestContact('p-4', 'Lucas', 'Silva'),
    makeTestContact('c-1', 'Mateo', 'Ríos'),
    makeTestContact('c-2', 'Camila', 'Ríos'),
    makeTestContact('c-3', 'Nina', 'Silva'),
    makeTestContact('c-4', 'Valentina', 'Paz'),
    makeTestContact('gc-1', 'Lola', 'Ríos'),
  ];

  const manualEdges: RelationshipEdge[] = [
    { id: 'e-gp', fromId: 'gp-1', toId: 'gp-2', fromLabel: 'spouse', toLabel: 'spouse' },
    { id: 'e-mat', fromId: 'mat-1', toId: 'mat-2', fromLabel: 'spouse', toLabel: 'spouse' },
    { id: 'e-gp-p1a', fromId: 'gp-1', toId: 'p-1', fromLabel: 'Hijo', toLabel: 'father' },
    { id: 'e-gp-p1b', fromId: 'gp-2', toId: 'p-1', fromLabel: 'Hijo', toLabel: 'mother' },
    { id: 'e-gp-p3a', fromId: 'gp-1', toId: 'p-3', fromLabel: 'Hija', toLabel: 'father' },
    { id: 'e-gp-p3b', fromId: 'gp-2', toId: 'p-3', fromLabel: 'Hija', toLabel: 'mother' },
    { id: 'e-mat-p2a', fromId: 'mat-1', toId: 'p-2', fromLabel: 'Hija', toLabel: 'father' },
    { id: 'e-mat-p2b', fromId: 'mat-2', toId: 'p-2', fromLabel: 'Hija', toLabel: 'mother' },
    { id: 'e-p1-p2', fromId: 'p-1', toId: 'p-2', fromLabel: 'spouse', toLabel: 'spouse' },
    { id: 'e-p3-p4', fromId: 'p-3', toId: 'p-4', fromLabel: 'spouse', toLabel: 'spouse' },
    { id: 'e-p1-c1', fromId: 'p-1', toId: 'c-1', fromLabel: 'Hijo', toLabel: 'father' },
    { id: 'e-p2-c1', fromId: 'p-2', toId: 'c-1', fromLabel: 'Hijo', toLabel: 'mother' },
    { id: 'e-p1-c2', fromId: 'p-1', toId: 'c-2', fromLabel: 'Hija', toLabel: 'father' },
    { id: 'e-p2-c2', fromId: 'p-2', toId: 'c-2', fromLabel: 'Hija', toLabel: 'mother' },
    { id: 'e-p3-c3', fromId: 'p-3', toId: 'c-3', fromLabel: 'Hija', toLabel: 'mother' },
    { id: 'e-p4-c3', fromId: 'p-4', toId: 'c-3', fromLabel: 'Hija', toLabel: 'father' },
    { id: 'e-c1-c4', fromId: 'c-1', toId: 'c-4', fromLabel: 'partner', toLabel: 'partner' },
    { id: 'e-c1-gc1', fromId: 'c-1', toId: 'gc-1', fromLabel: 'Hija', toLabel: 'father' },
    { id: 'e-c4-gc1', fromId: 'c-4', toId: 'gc-1', fromLabel: 'Hija', toLabel: 'mother' },
  ];

  const edges = reconcileInferredFamilyEdges(contacts, manualEdges);
  const parentChildPairs: Array<[string, string]> = [
    ['gp-1', 'p-1'],
    ['gp-2', 'p-1'],
    ['gp-1', 'p-3'],
    ['gp-2', 'p-3'],
    ['mat-1', 'p-2'],
    ['mat-2', 'p-2'],
    ['p-1', 'c-1'],
    ['p-2', 'c-1'],
    ['p-1', 'c-2'],
    ['p-2', 'c-2'],
    ['p-3', 'c-3'],
    ['p-4', 'c-3'],
    ['c-1', 'gc-1'],
    ['c-4', 'gc-1'],
  ];
  const partnerPairs: Array<[string, string]> = [
    ['gp-1', 'gp-2'],
    ['mat-1', 'mat-2'],
    ['p-1', 'p-2'],
    ['p-3', 'p-4'],
    ['c-1', 'c-4'],
  ];

  return { contacts, edges, parentChildPairs, partnerPairs };
}

describe('couple-branch routing and graph layouts', () => {
  it('detects couples sharing visible children and consumes only partner and shared child edges', () => {
    const dataset = createSampleGraphFixture();
    const { branches, consumedEdgeIds } = findCoupleBranches(dataset.contacts, dataset.edges);

    expect(branches).toHaveLength(2);

    const martinSofiBranch = branches.find(
      (branch) => branch.partnerA === 'contact-1' && branch.partnerB === 'contact-2',
    );
    expect(martinSofiBranch).toBeDefined();
    expect(martinSofiBranch?.childIds).toEqual(['contact-3', 'contact-11']);

    const carlosElenaBranch = branches.find(
      (branch) => branch.partnerA === 'contact-5' && branch.partnerB === 'contact-6',
    );
    expect(carlosElenaBranch).toBeDefined();
    expect(carlosElenaBranch?.childIds).toEqual(['contact-1']);

    // Consumes 2 partner edges + 4 child edges (Mateo & Camila) + 2 child edges (Martín) = 8 edges.
    expect(consumedEdgeIds.size).toBe(8);
    // Clara -> Carlos (edge-8) is only connected to one parent so it remains a direct edge.
    expect(consumedEdgeIds.has('edge-8')).toBe(false);
  });

  it('computes orthogonal couple-branch SVG geometry and context-aware Spanish labels', () => {
    const dataset = createSampleGraphFixture();
    const { branches } = findCoupleBranches(dataset.contacts, dataset.edges);

    const twoChildrenBranch = branches.find((branch) => branch.childIds.length === 2)!;
    const multiGeometry = computeCoupleBranchGeometry(twoChildrenBranch, dataset.positions, 'contact-1');
    expect(multiGeometry).not.toBeNull();
    expect(multiGeometry?.partnerLabel).toBe('Cónyuge');
    expect(multiGeometry?.familyLabel).toBe('Hijos');
    expect(multiGeometry?.hubPoint).toEqual({ x: 613, y: 270 });
    expect(multiGeometry?.partnerPath).toBe('M 470 270 L 755 270');
    expect(multiGeometry?.branchY).toBeGreaterThan(270);
    expect(multiGeometry?.branchY).toBeLessThan(455);
    expect(multiGeometry?.familyPath).toContain('Q 510');
    expect(multiGeometry?.familyPath).toContain('Q 715');
    expect(multiGeometry?.familyPath).toContain('L 510 455');
    expect(multiGeometry?.familyPath).toContain('L 715 455');

    const singleChildBranch = branches.find((branch) => branch.childIds.length === 1)!;
    const fromChildPerspective = computeCoupleBranchGeometry(
      singleChildBranch,
      dataset.positions,
      'contact-1',
    );
    expect(fromChildPerspective?.familyLabel).toBe('Padres');
    expect(fromChildPerspective?.familyPath).toBe('M 470 90 L 470 270');

    const offsetSingleChildGeometry = computeCoupleBranchGeometry(
      singleChildBranch,
      {
        [singleChildBranch.partnerA]: { x: 300, y: 120 },
        [singleChildBranch.partnerB]: { x: 500, y: 120 },
        [singleChildBranch.childIds[0]]: { x: 540, y: 300 },
      },
      'contact-5',
    );
    expect(offsetSingleChildGeometry?.familyPath).toContain('Q 400');
    expect(offsetSingleChildGeometry?.familyPath).toContain('Q 540');

    const fromParentPerspective = computeCoupleBranchGeometry(
      singleChildBranch,
      dataset.positions,
      'contact-5',
    );
    expect(fromParentPerspective?.familyLabel).toBe('Hijo/a');
  });

  it('computes auto positions for unplaced contacts while preserving existing coordinates', () => {
    const dataset = createSampleGraphFixture();
    const filled = computeAutoPositions(dataset.contacts, dataset.edges, dataset.positions);

    expect(filled['contact-1']).toEqual(dataset.positions['contact-1']);
    expect(filled['contact-12']).toBeDefined();
    expect(filled['contact-13']).toBeDefined();
    expect(Object.keys(filled)).toHaveLength(dataset.contacts.length);
  });

  it('computes focused tree layout placing partner right, parents above, and children below root', () => {
    const dataset = createSampleGraphFixture();
    const treeLayout = computeTreeLayout(dataset.contacts, dataset.edges, 'contact-1');

    const root = treeLayout['contact-1'];
    const partner = treeLayout['contact-2'];
    const father = treeLayout['contact-5'];
    const mother = treeLayout['contact-6'];
    const son = treeLayout['contact-3'];
    const daughter = treeLayout['contact-11'];

    expect(root).toEqual({ x: 520, y: 340 });
    expect(partner.x).toBeGreaterThan(root.x);
    expect(partner.y).toBe(root.y);
    expect(father.y).toBeLessThan(root.y);
    expect(mother.y).toBeLessThan(root.y);
    expect(son.y).toBeGreaterThan(root.y);
    expect(daughter.y).toBeGreaterThan(root.y);
    // Second-degree contact Diego (via Julián) and Lucía (via Sofía) are positioned too.
    expect(treeLayout['contact-9']).toBeDefined();
    expect(treeLayout['contact-10']).toBeDefined();
    // Unconnected contacts are omitted from focused tree layout.
    expect(treeLayout['contact-12']).toBeUndefined();
    expect(treeLayout['contact-13']).toBeUndefined();
  });

  it('handles empty graphs, isolated tree roots, missing positions, and upward couple branches', () => {
    expect(computeTreeLayout([], [])).toEqual({});

    const dataset = createSampleGraphFixture();
    const isolatedTree = computeTreeLayout(dataset.contacts, dataset.edges, 'contact-12');
    expect(isolatedTree).toEqual({ 'contact-12': { x: 520, y: 340 } });

    const fallbackTree = computeTreeLayout(dataset.contacts, dataset.edges, 'non-existent');
    expect(fallbackTree['contact-1']).toEqual({ x: 520, y: 340 });

    // Filtering out one partner prevents the couple branch from being formed.
    const withoutSofia = dataset.contacts.filter((contact) => contact.id !== 'contact-2');
    const filteredResult = findCoupleBranches(withoutSofia, dataset.edges);
    expect(filteredResult.branches).toHaveLength(1);
    expect(filteredResult.branches[0].partnerA).toBe('contact-5');

    // Missing child positions yield null geometry.
    const { branches } = findCoupleBranches(dataset.contacts, dataset.edges);
    const singleChildBranch = branches.find((branch) => branch.childIds.length === 1)!;
    expect(
      computeCoupleBranchGeometry(singleChildBranch, {
        [singleChildBranch.partnerA]: { x: 300, y: 200 },
        [singleChildBranch.partnerB]: { x: 500, y: 200 },
      }),
    ).toBeNull();

    // Upward couple branch when child is placed above parents.
    const upwardGeometry = computeCoupleBranchGeometry(singleChildBranch, {
      [singleChildBranch.partnerA]: { x: 300, y: 400 },
      [singleChildBranch.partnerB]: { x: 500, y: 400 },
      [singleChildBranch.childIds[0]]: { x: 400, y: 180 },
    });
    expect(upwardGeometry).not.toBeNull();
    expect(upwardGeometry?.branchY).toBeLessThan(400);
    expect(upwardGeometry?.branchY).toBeGreaterThan(180);
  });

  it('enforces strict top-down generations, adjacent spouses, and non-overlapping rows across four generations', () => {
    const { contacts, edges, parentChildPairs, partnerPairs } = createFourGenerationFamily();

    for (const positions of [
      computeAutoPositions(contacts, edges, {}),
      computeTreeLayout(contacts, edges, 'gp-1'),
      computeTreeLayout(contacts, edges, 'p-1'),
      computeTreeLayout(contacts, edges, 'gc-1'),
    ]) {
      expect(Object.keys(positions)).toHaveLength(contacts.length);
      assertNoCardOverlaps(positions);

      for (const [parentId, childId] of parentChildPairs) {
        expect(
          positions[childId].y,
          `Expected child ${childId} strictly below parent ${parentId}`,
        ).toBeGreaterThan(positions[parentId].y);
      }

      for (const [partnerA, partnerB] of partnerPairs) {
        expect(positions[partnerA].y).toBe(positions[partnerB].y);
        expect(Math.abs(positions[partnerA].x - positions[partnerB].x)).toBe(PARTNER_HORIZONTAL_GAP);
      }

      // Siblings sharing parents share the exact same generational row.
      expect(positions['p-1'].y).toBe(positions['p-3'].y);
      expect(positions['c-1'].y).toBe(positions['c-2'].y);

      // Paternal and maternal grandparents sit on the same top row above Martín and Sofía.
      expect(positions['gp-1'].y).toBe(positions['mat-1'].y);

      // Every couple branch routes downward cleanly between parents and children.
      const { branches } = findCoupleBranches(contacts, edges);
      expect(branches).toHaveLength(5);
      for (const branch of branches) {
        const geometry = computeCoupleBranchGeometry(branch, positions);
        expect(geometry).not.toBeNull();
        for (const childId of branch.childIds) {
          expect(geometry!.branchY).toBeGreaterThan(geometry!.hubPoint.y);
          expect(geometry!.branchY).toBeLessThan(positions[childId].y);
        }
      }
    }
  });

  it('aligns asymmetrical ancestor depths cleanly while keeping spouses on the same row', () => {
    const contacts = [
      makeTestContact('ggp', 'Bisabuelo'),
      makeTestContact('gp', 'Abuelo'),
      makeTestContact('p', 'Padre'),
      makeTestContact('child', 'Martín'),
      makeTestContact('spouse', 'Sofía'),
      makeTestContact('spouse-p', 'Suegro'),
    ];
    const edges: RelationshipEdge[] = [
      { id: 'e1', fromId: 'ggp', toId: 'gp', fromLabel: 'Hijo', toLabel: 'father' },
      { id: 'e2', fromId: 'gp', toId: 'p', fromLabel: 'Hijo', toLabel: 'father' },
      { id: 'e3', fromId: 'p', toId: 'child', fromLabel: 'Hijo', toLabel: 'father' },
      { id: 'e4', fromId: 'child', toId: 'spouse', fromLabel: 'spouse', toLabel: 'spouse' },
      { id: 'e5', fromId: 'spouse-p', toId: 'spouse', fromLabel: 'Hija', toLabel: 'father' },
    ];

    const positions = computeAutoPositions(contacts, edges, {});
    assertNoCardOverlaps(positions);
    expect(positions.child.y).toBe(positions.spouse.y);
    expect(positions.p.y).toBe(positions['spouse-p'].y);
    expect(positions.ggp.y).toBeLessThan(positions.gp.y);
    expect(positions.gp.y).toBeLessThan(positions.p.y);
    expect(positions.p.y).toBeLessThan(positions.child.y);
    expect(positions['spouse-p'].y).toBeLessThan(positions.spouse.y);
  });

  it('handles parent-child cycles, partner conflicts, and disconnected subgraphs without infinite loops or overlaps', () => {
    const contacts = [
      makeTestContact('cyc-a', 'A'),
      makeTestContact('cyc-b', 'B'),
      makeTestContact('cyc-c', 'C'),
      makeTestContact('fam2-p', 'Padre2'),
      makeTestContact('fam2-c1', 'Hijo2A'),
      makeTestContact('fam2-c2', 'Hijo2B'),
      makeTestContact('solo-1', 'Solo1'),
      makeTestContact('solo-2', 'Solo2'),
    ];
    const edges: RelationshipEdge[] = [
      { id: 'c1', fromId: 'cyc-a', toId: 'cyc-b', fromLabel: 'child', toLabel: 'parent' },
      { id: 'c2', fromId: 'cyc-b', toId: 'cyc-c', fromLabel: 'child', toLabel: 'parent' },
      { id: 'c3', fromId: 'cyc-c', toId: 'cyc-a', fromLabel: 'child', toLabel: 'parent' },
      { id: 'c4', fromId: 'cyc-a', toId: 'cyc-b', fromLabel: 'spouse', toLabel: 'spouse' },
      { id: 'f1', fromId: 'fam2-p', toId: 'fam2-c1', fromLabel: 'Hijo', toLabel: 'father' },
      { id: 'f2', fromId: 'fam2-p', toId: 'fam2-c2', fromLabel: 'Hija', toLabel: 'father' },
    ];

    const autoPositions = computeAutoPositions(contacts, edges, {});
    expect(Object.keys(autoPositions)).toHaveLength(contacts.length);
    assertNoCardOverlaps(autoPositions);
    expect(autoPositions['fam2-c1'].y).toBeGreaterThan(autoPositions['fam2-p'].y);
    expect(autoPositions['fam2-c2'].y).toBeGreaterThan(autoPositions['fam2-p'].y);
    expect(autoPositions['fam2-c1'].y).toBe(autoPositions['fam2-c2'].y);

    const cyclicTree = computeTreeLayout(contacts, edges, 'cyc-a');
    expect(Object.keys(cyclicTree).sort()).toEqual(['cyc-a', 'cyc-b', 'cyc-c']);
    assertNoCardOverlaps(cyclicTree);
  });

  it('places newly unpositioned children below existing parents and parents above existing children', () => {
    const contacts = [
      makeTestContact('gp', 'Abuelo'),
      makeTestContact('p', 'Padre'),
      makeTestContact('c1', 'Hijo1'),
      makeTestContact('c2', 'Hijo2'),
    ];
    const edges: RelationshipEdge[] = [
      { id: 'e1', fromId: 'gp', toId: 'p', fromLabel: 'Hijo', toLabel: 'father' },
      { id: 'e2', fromId: 'p', toId: 'c1', fromLabel: 'Hijo', toLabel: 'father' },
      { id: 'e3', fromId: 'p', toId: 'c2', fromLabel: 'Hija', toLabel: 'father' },
    ];

    const positions = computeAutoPositions(contacts, edges, {
      p: { x: 400, y: 300 },
      c1: { x: 400, y: 485 },
    });

    expect(positions.p).toEqual({ x: 400, y: 300 });
    expect(positions.c1).toEqual({ x: 400, y: 485 });
    expect(positions.gp.y).toBeLessThan(positions.p.y);
    expect(positions.c2.y).toBeGreaterThan(positions.p.y);
    assertNoCardOverlaps(positions);
  });

  it('hides redundant inferred sibling and in-law edges only when connecting parents and partners are visible', () => {
    const { contacts, edges } = createFourGenerationFamily();
    const inferredEdges = edges.filter((edge) => edge.origin === 'inferred');
    expect(inferredEdges.length).toBeGreaterThan(0);

    // With all contacts visible, every inferred sibling and in-law edge is already represented via visible parents & partners.
    const hiddenAll = getHiddenRedundantInferredEdgeIds(contacts, edges);
    for (const edge of inferredEdges) {
      expect(hiddenAll.has(edge.id)).toBe(true);
    }

    // If grandparents (gp-1, gp-2) are hidden from canvas, Martín <-> Clara (inferred sibling)
    // and their inferred in-laws (Sofía <-> Clara, Lucas <-> Martín) must still be rendered!
    const withoutGrandparents = contacts.filter((c) => c.id !== 'gp-1' && c.id !== 'gp-2');
    const visibleWithoutGrandparents = filterVisibleCanvasEdges(withoutGrandparents, edges);

    const martinClaraEdge = inferredEdges.find(
      (e) => (e.fromId === 'p-1' && e.toId === 'p-3') || (e.fromId === 'p-3' && e.toId === 'p-1'),
    )!;
    const sofiaClaraEdge = inferredEdges.find(
      (e) => (e.fromId === 'p-2' && e.toId === 'p-3') || (e.fromId === 'p-3' && e.toId === 'p-2'),
    )!;
    const mateoCamilaEdge = inferredEdges.find(
      (e) => (e.fromId === 'c-1' && e.toId === 'c-2') || (e.fromId === 'c-2' && e.toId === 'c-1'),
    )!;

    expect(visibleWithoutGrandparents.some((e) => e.id === martinClaraEdge.id)).toBe(true);
    expect(visibleWithoutGrandparents.some((e) => e.id === sofiaClaraEdge.id)).toBe(true);
    // Mateo <-> Camila still share visible parents (p-1, p-2), so their inferred sibling edge remains hidden.
    expect(visibleWithoutGrandparents.some((e) => e.id === mateoCamilaEdge.id)).toBe(false);

    // If Martín (p-1, partner bridge) is hidden while grandparents and Clara/Sofía remain visible,
    // Sofía <-> Clara's inferred in-law edge is shown because the partner bridge is missing.
    const withoutMartin = contacts.filter((c) => c.id !== 'p-1');
    const visibleWithoutMartin = filterVisibleCanvasEdges(withoutMartin, edges);
    expect(visibleWithoutMartin.some((e) => e.id === sofiaClaraEdge.id)).toBe(true);

    // Manual sibling and manual in-law edges are never hidden even when shared parents and partners are visible.
    const manualEdges: RelationshipEdge[] = [
      ...edges.filter((edge) => edge.origin !== 'inferred'),
      { id: 'manual-sib', fromId: 'p-1', toId: 'p-3', fromLabel: 'sister', toLabel: 'brother', origin: 'manual' },
      { id: 'manual-inlaw', fromId: 'p-2', toId: 'p-3', fromLabel: 'sisterInLaw', toLabel: 'sisterInLaw' },
    ];
    const hiddenWithManual = getHiddenRedundantInferredEdgeIds(contacts, manualEdges);
    expect(hiddenWithManual.has('manual-sib')).toBe(false);
    expect(hiddenWithManual.has('manual-inlaw')).toBe(false);
  });

  it('excludes contradictory family edges from couple branches and layout hierarchy without stealing children', () => {
    const contacts: Contact[] = [
      makeTestContact('mom', 'Elena', 'Ríos'),
      makeTestContact('dad', 'Carlos', 'Ríos'),
      makeTestContact('child', 'Martín', 'Ríos'),
      makeTestContact('grandma', 'Rosa', 'Ríos'),
    ];

    // Valid couple: Elena <-> Carlos, both parents of Martín.
    // Contradictory edge: Elena <-> Rosa with Madre / Cónyuge (and Rosa also linked as parent of Martín).
    // The contradictory edge must not form a couple branch or steal Martín from Elena & Carlos.
    const edges: RelationshipEdge[] = [
      { id: 'e-conflict', fromId: 'mom', toId: 'grandma', fromLabel: 'Madre', toLabel: 'Cónyuge' },
      { id: 'e-couple', fromId: 'mom', toId: 'dad', fromLabel: 'spouse', toLabel: 'spouse' },
      { id: 'e-mom-child', fromId: 'mom', toId: 'child', fromLabel: 'Hijo', toLabel: 'mother' },
      { id: 'e-dad-child', fromId: 'dad', toId: 'child', fromLabel: 'Hijo', toLabel: 'father' },
      { id: 'e-grandma-child', fromId: 'grandma', toId: 'child', fromLabel: 'Hijo', toLabel: 'mother' },
    ];

    const { branches, consumedEdgeIds } = findCoupleBranches(contacts, edges);
    expect(branches).toHaveLength(1);
    expect(branches[0].partnerEdge.id).toBe('e-couple');
    expect(branches[0].childIds).toEqual(['child']);
    expect(consumedEdgeIds.has('e-conflict')).toBe(false);

    // Contradictory partner+parent edge must not force parent-child generational separation on its own.
    const conflictOnlyContacts: Contact[] = [
      makeTestContact('a', 'Ana', 'Pérez'),
      makeTestContact('b', 'Luis', 'Pérez'),
    ];
    const conflictOnlyEdges: RelationshipEdge[] = [
      { id: 'e-bad', fromId: 'a', toId: 'b', fromLabel: 'Madre', toLabel: 'Cónyuge' },
    ];
    const treePositions = computeTreeLayout(conflictOnlyContacts, conflictOnlyEdges, 'a');
    expect(treePositions.a.y).toBe(treePositions.b.y);
  });
});
