import { describe, expect, it } from 'vitest';
import { createInitialDemoData } from './demoData';
import {
  computeAutoPositions,
  computeCoupleBranchGeometry,
  computeTreeLayout,
  findCoupleBranches,
} from './layout';

describe('couple-branch routing and graph layouts', () => {
  it('detects couples sharing visible children and consumes only partner and shared child edges', () => {
    const dataset = createInitialDemoData();
    const { branches, consumedEdgeIds } = findCoupleBranches(dataset.contacts, dataset.edges);

    expect(branches).toHaveLength(2);

    const martinSofiBranch = branches.find(
      (branch) => branch.partnerA === 'demo-1' && branch.partnerB === 'demo-2',
    );
    expect(martinSofiBranch).toBeDefined();
    expect(martinSofiBranch?.childIds).toEqual(['demo-3', 'demo-11']);

    const carlosElenaBranch = branches.find(
      (branch) => branch.partnerA === 'demo-5' && branch.partnerB === 'demo-6',
    );
    expect(carlosElenaBranch).toBeDefined();
    expect(carlosElenaBranch?.childIds).toEqual(['demo-1']);

    // Consumes 2 partner edges + 4 child edges (Mateo & Camila) + 2 child edges (Martín) = 8 edges.
    expect(consumedEdgeIds.size).toBe(8);
    // Clara -> Carlos (edge-8) is only connected to one parent so it remains a direct edge.
    expect(consumedEdgeIds.has('edge-8')).toBe(false);
  });

  it('computes orthogonal couple-branch SVG geometry and context-aware Spanish labels', () => {
    const dataset = createInitialDemoData();
    const { branches } = findCoupleBranches(dataset.contacts, dataset.edges);

    const twoChildrenBranch = branches.find((branch) => branch.childIds.length === 2)!;
    const multiGeometry = computeCoupleBranchGeometry(twoChildrenBranch, dataset.positions, 'demo-1');
    expect(multiGeometry).not.toBeNull();
    expect(multiGeometry?.partnerLabel).toBe('Cónyuge');
    expect(multiGeometry?.familyLabel).toBe('Hijos');
    expect(multiGeometry?.hubPoint).toEqual({ x: 613, y: 270 });
    expect(multiGeometry?.partnerPath).toBe('M 470 270 L 755 270');
    expect(multiGeometry?.branchY).toBeGreaterThan(270);
    expect(multiGeometry?.branchY).toBeLessThan(455);
    expect(multiGeometry?.familyPath).toContain('M 510');
    expect(multiGeometry?.familyPath).toContain('M 715');

    const singleChildBranch = branches.find((branch) => branch.childIds.length === 1)!;
    const fromChildPerspective = computeCoupleBranchGeometry(
      singleChildBranch,
      dataset.positions,
      'demo-1',
    );
    expect(fromChildPerspective?.familyLabel).toBe('Padres');

    const fromParentPerspective = computeCoupleBranchGeometry(
      singleChildBranch,
      dataset.positions,
      'demo-5',
    );
    expect(fromParentPerspective?.familyLabel).toBe('Hijo/a');
  });

  it('computes auto positions for unplaced contacts while preserving existing coordinates', () => {
    const dataset = createInitialDemoData();
    const filled = computeAutoPositions(dataset.contacts, dataset.edges, dataset.positions);

    expect(filled['demo-1']).toEqual(dataset.positions['demo-1']);
    expect(filled['demo-12']).toBeDefined();
    expect(filled['demo-13']).toBeDefined();
    expect(Object.keys(filled)).toHaveLength(dataset.contacts.length);
  });

  it('computes focused tree layout placing partner right, parents above, and children below root', () => {
    const dataset = createInitialDemoData();
    const treeLayout = computeTreeLayout(dataset.contacts, dataset.edges, 'demo-1');

    const root = treeLayout['demo-1'];
    const partner = treeLayout['demo-2'];
    const father = treeLayout['demo-5'];
    const mother = treeLayout['demo-6'];
    const son = treeLayout['demo-3'];
    const daughter = treeLayout['demo-11'];

    expect(root).toEqual({ x: 520, y: 340 });
    expect(partner.x).toBeGreaterThan(root.x);
    expect(partner.y).toBe(root.y);
    expect(father.y).toBeLessThan(root.y);
    expect(mother.y).toBeLessThan(root.y);
    expect(son.y).toBeGreaterThan(root.y);
    expect(daughter.y).toBeGreaterThan(root.y);
    // Second-degree contact Diego (via Julián) and Lucía (via Sofía) are positioned too.
    expect(treeLayout['demo-9']).toBeDefined();
    expect(treeLayout['demo-10']).toBeDefined();
    // Unconnected contacts are omitted from focused tree layout.
    expect(treeLayout['demo-12']).toBeUndefined();
    expect(treeLayout['demo-13']).toBeUndefined();
  });
});
