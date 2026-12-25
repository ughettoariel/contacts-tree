import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Contact, NodePositionMap, RelationshipEdge } from '../core';
import { CARD_HALF_HEIGHT, CARD_HALF_WIDTH } from './canvas/types';
import { EdgeEditPopover } from './EdgeEditPopover';
import { TreeCanvas } from './TreeCanvas';

function makeContact(id: string, givenName: string, familyName: string): Contact {
  return {
    id,
    containerName: 'Google Contacts',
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

interface Point {
  x: number;
  y: number;
}

function sampleSvgCurvePoints(pathData: string, steps = 20): Point[] {
  const tokens = pathData.match(/[A-Za-z]|-?\d+(?:\.\d+)?/g) ?? [];
  const points: Point[] = [];
  let index = 0;
  let currentX = 0;
  let currentY = 0;

  while (index < tokens.length) {
    const command = tokens[index];
    index += 1;
    if (command === 'M') {
      currentX = Number(tokens[index]);
      currentY = Number(tokens[index + 1]);
      index += 2;
      points.push({ x: currentX, y: currentY });
    } else if (command === 'L') {
      const nextX = Number(tokens[index]);
      const nextY = Number(tokens[index + 1]);
      index += 2;
      for (let step = 1; step <= steps; step += 1) {
        const t = step / steps;
        points.push({
          x: currentX + (nextX - currentX) * t,
          y: currentY + (nextY - currentY) * t,
        });
      }
      currentX = nextX;
      currentY = nextY;
    } else if (command === 'Q') {
      const cx = Number(tokens[index]);
      const cy = Number(tokens[index + 1]);
      const x1 = Number(tokens[index + 2]);
      const y1 = Number(tokens[index + 3]);
      index += 4;
      for (let step = 1; step <= steps; step += 1) {
        const t = step / steps;
        const u = 1 - t;
        points.push({
          x: u * u * currentX + 2 * u * t * cx + t * t * x1,
          y: u * u * currentY + 2 * u * t * cy + t * t * y1,
        });
      }
      currentX = x1;
      currentY = y1;
    } else if (command === 'C') {
      const c1x = Number(tokens[index]);
      const c1y = Number(tokens[index + 1]);
      const c2x = Number(tokens[index + 2]);
      const c2y = Number(tokens[index + 3]);
      const x1 = Number(tokens[index + 4]);
      const y1 = Number(tokens[index + 5]);
      index += 6;
      for (let step = 1; step <= steps; step += 1) {
        const t = step / steps;
        const u = 1 - t;
        points.push({
          x: u * u * u * currentX + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * x1,
          y: u * u * u * currentY + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * y1,
        });
      }
      currentX = x1;
      currentY = y1;
    }
  }
  return points;
}

function pointInsideCard(point: Point, cardCenter: Point, padding = 0): boolean {
  return (
    Math.abs(point.x - cardCenter.x) <= CARD_HALF_WIDTH + padding &&
    Math.abs(point.y - cardCenter.y) <= CARD_HALF_HEIGHT + padding
  );
}

function rectsOverlap(
  aCenter: Point,
  aHalfW: number,
  aHalfH: number,
  bCenter: Point,
  bHalfW: number,
  bHalfH: number,
): boolean {
  return (
    Math.abs(aCenter.x - bCenter.x) < aHalfW + bHalfW &&
    Math.abs(aCenter.y - bCenter.y) < aHalfH + bHalfH
  );
}

describe('Canvas edge routing, pill collision avoidance, layering, and Spanish labels', () => {
  it('routes same-row non-adjacent edges around intermediate cards and keeps pills off all card rects', () => {
    const ana = makeContact('c-ana', 'Ana', 'Gómez');
    const luis = makeContact('c-luis', 'Luis', 'Pérez');
    const carla = makeContact('c-carla', 'Carla', 'Ruiz');
    const contacts = [ana, luis, carla];
    const allContactsById = new Map(contacts.map((contact) => [contact.id, contact]));

    const positions: NodePositionMap = {
      [ana.id]: { x: 200, y: 260 },
      [luis.id]: { x: 450, y: 260 },
      [carla.id]: { x: 700, y: 260 },
    };

    const edges: RelationshipEdge[] = [
      { id: 'e-ac', fromId: ana.id, toId: carla.id, fromLabel: 'Colega', toLabel: 'Colega' },
    ];

    render(
      <TreeCanvas
        visibleContacts={contacts}
        allContactsById={allContactsById}
        edges={edges}
        positions={positions}
        layoutMode="graph"
        coupleBranchesEnabled
        selectedContactId={ana.id}
        matchingIds={null}
        draggingTrayContactId={null}
        activeEdgeEditId={null}
        focusRequest={null}
        datasetNonce={1}
        totalContactCount={contacts.length}
        onSelectContact={() => {}}
        onMoveNode={() => {}}
        onCreateEdge={() => {}}
        onUpdateEdge={() => {}}
        onInvertEdge={() => {}}
        onDeleteEdge={() => {}}
        onDropTrayContactOnCanvas={() => {}}
        onDropTrayContactOnCard={() => {}}
        onRequestEdgeEdit={() => {}}
      />,
    );

    const canvas = screen.getByRole('main');
    const edgePath = canvas.querySelector<SVGPathElement>('path.edge-path');
    expect(edgePath).not.toBeNull();

    const pathData = edgePath?.getAttribute('d') ?? '';
    const sampledPoints = sampleSvgCurvePoints(pathData, 60);
    expect(sampledPoints.length).toBeGreaterThan(10);

    // No point along the routed curve may pass through the intermediate card (Luis).
    const hitsLuis = sampledPoints.some((point) => pointInsideCard(point, positions[luis.id], 4));
    expect(hitsLuis).toBe(false);

    // The pill must not overlap any visible contact card bounding box.
    const pillButton = within(canvas).getByRole('button', {
      name: /Editar vínculo Colega entre Ana Gómez y Carla Ruiz/i,
    });
    const pillCenter = {
      x: Number.parseFloat(pillButton.style.getPropertyValue('--pill-x')),
      y: Number.parseFloat(pillButton.style.getPropertyValue('--pill-y')),
    };

    for (const contact of contacts) {
      expect(
        rectsOverlap(pillCenter, 32, 13, positions[contact.id], CARD_HALF_WIDTH, CARD_HALF_HEIGHT),
      ).toBe(false);
    }
  });

  it('renders Spanish Hijo and Hija pills for English Son and Daughter relation keys', () => {
    const ana = makeContact('c-ana', 'Ana', 'Gómez');
    const sofia = makeContact('c-sofia', 'Sofía', 'Gómez');
    const mateo = makeContact('c-mateo', 'Mateo', 'Gómez');
    const contacts = [ana, sofia, mateo];
    const allContactsById = new Map(contacts.map((contact) => [contact.id, contact]));

    const positions: NodePositionMap = {
      [ana.id]: { x: 400, y: 140 },
      [sofia.id]: { x: 260, y: 325 },
      [mateo.id]: { x: 540, y: 325 },
    };

    const edges: RelationshipEdge[] = [
      { id: 'e-daughter', fromId: ana.id, toId: sofia.id, fromLabel: 'Daughter', toLabel: 'Mother' },
      { id: 'e-son', fromId: ana.id, toId: mateo.id, fromLabel: 'Son', toLabel: 'Mother' },
    ];

    render(
      <TreeCanvas
        visibleContacts={contacts}
        allContactsById={allContactsById}
        edges={edges}
        positions={positions}
        layoutMode="graph"
        coupleBranchesEnabled
        selectedContactId={ana.id}
        matchingIds={null}
        draggingTrayContactId={null}
        activeEdgeEditId={null}
        focusRequest={null}
        datasetNonce={1}
        totalContactCount={contacts.length}
        onSelectContact={() => {}}
        onMoveNode={() => {}}
        onCreateEdge={() => {}}
        onUpdateEdge={() => {}}
        onInvertEdge={() => {}}
        onDeleteEdge={() => {}}
        onDropTrayContactOnCanvas={() => {}}
        onDropTrayContactOnCard={() => {}}
        onRequestEdgeEdit={() => {}}
      />,
    );

    const canvas = screen.getByRole('main');
    const hijaPill = within(canvas).getByRole('button', {
      name: /Editar vínculo Hija entre Ana Gómez y Sofía Gómez/i,
    });
    const hijoPill = within(canvas).getByRole('button', {
      name: /Editar vínculo Hijo entre Ana Gómez y Mateo Gómez/i,
    });

    expect(hijaPill).toHaveTextContent('Hija');
    expect(hijaPill).toHaveClass('edge-pill-family');
    expect(hijoPill).toHaveTextContent('Hijo');
    expect(hijoPill).toHaveClass('edge-pill-family');
    expect(within(canvas).queryByText('Daughter')).not.toBeInTheDocument();
    expect(within(canvas).queryByText('Son')).not.toBeInTheDocument();
  });

  it('keeps .edges-svg strictly below .nodes-layer and keeps dimmed cards opaque in canvas.css', async () => {
    const fsModuleName = 'node:fs';
    const fsModule = (await import(/* @vite-ignore */ fsModuleName)) as {
      readFileSync: (filePath: string, encoding: 'utf8') => string;
    };
    const css = fsModule.readFileSync('src/styles/canvas.css', 'utf8');

    const edgesSvgBlock = css.match(/\.edges-svg\s*\{[^}]*\}/)?.[0] ?? '';
    const nodesLayerBlock = css.match(/(?:^|\n)\.nodes-layer\s*\{[^}]*\}/)?.[0] ?? '';
    const dimmedShellBlock = css.match(/\.contact-node-shell\.is-dimmed\s*\{[^}]*\}/)?.[0] ?? '';

    const edgesZ = Number(edgesSvgBlock.match(/z-index:\s*(\d+)/)?.[1] ?? NaN);
    const nodesZ = Number(nodesLayerBlock.match(/z-index:\s*(\d+)/)?.[1] ?? NaN);

    expect(Number.isFinite(edgesZ)).toBe(true);
    expect(Number.isFinite(nodesZ)).toBe(true);
    expect(edgesZ).toBeLessThan(nodesZ);
    expect(dimmedShellBlock).not.toMatch(/opacity:/);
  });

  it('routes diagonal edges around an intermediate card and keeps multiple same-row edge pills separated', () => {
    const ana = makeContact('c-ana', 'Ana', 'Gómez');
    const luis = makeContact('c-luis', 'Luis', 'Pérez');
    const carla = makeContact('c-carla', 'Carla', 'Ruiz');
    const diego = makeContact('c-diego', 'Diego', 'Sosa');
    const sofia = makeContact('c-sofia', 'Sofía', 'Gómez');
    const contacts = [ana, luis, carla, diego, sofia];
    const allContactsById = new Map(contacts.map((contact) => [contact.id, contact]));

    const positions: NodePositionMap = {
      [ana.id]: { x: 200, y: 200 },
      [luis.id]: { x: 450, y: 200 },
      [carla.id]: { x: 700, y: 200 },
      [diego.id]: { x: 950, y: 200 },
      [sofia.id]: { x: 700, y: 400 },
    };

    // Diagonal Ana -> Sofia passes near Carla/Luis, while Ana -> Carla and Ana -> Diego share the top row.
    const edges: RelationshipEdge[] = [
      { id: 'e-ac', fromId: ana.id, toId: carla.id, fromLabel: 'Colega', toLabel: 'Colega' },
      { id: 'e-ad', fromId: ana.id, toId: diego.id, fromLabel: 'friend', toLabel: 'friend' },
      { id: 'e-as', fromId: ana.id, toId: sofia.id, fromLabel: 'Daughter', toLabel: 'Mother' },
    ];

    render(
      <TreeCanvas
        visibleContacts={contacts}
        allContactsById={allContactsById}
        edges={edges}
        positions={positions}
        layoutMode="graph"
        coupleBranchesEnabled
        selectedContactId={ana.id}
        matchingIds={null}
        draggingTrayContactId={null}
        activeEdgeEditId={null}
        focusRequest={null}
        datasetNonce={1}
        totalContactCount={contacts.length}
        onSelectContact={() => {}}
        onMoveNode={() => {}}
        onCreateEdge={() => {}}
        onUpdateEdge={() => {}}
        onInvertEdge={() => {}}
        onDeleteEdge={() => {}}
        onDropTrayContactOnCanvas={() => {}}
        onDropTrayContactOnCard={() => {}}
        onRequestEdgeEdit={() => {}}
      />,
    );

    const canvas = screen.getByRole('main');
    const pills = Array.from(canvas.querySelectorAll<HTMLButtonElement>('button.edge-pill-btn'));
    expect(pills).toHaveLength(3);

    const pillCenters = pills.map((pill) => ({
      x: Number.parseFloat(pill.style.getPropertyValue('--pill-x')),
      y: Number.parseFloat(pill.style.getPropertyValue('--pill-y')),
    }));

    for (const pillCenter of pillCenters) {
      for (const contact of contacts) {
        expect(
          rectsOverlap(pillCenter, 28, 13, positions[contact.id], CARD_HALF_WIDTH, CARD_HALF_HEIGHT),
        ).toBe(false);
      }
    }

    // No two pills overlap each other.
    for (let left = 0; left < pillCenters.length; left += 1) {
      for (let right = left + 1; right < pillCenters.length; right += 1) {
        expect(rectsOverlap(pillCenters[left], 28, 13, pillCenters[right], 28, 13)).toBe(false);
      }
    }
  });

  it('pre-selects the Spanish catalog option in EdgeEditPopover for English Son and Daughter keys', () => {
    const ana = makeContact('c-ana', 'Ana', 'Gómez');
    const sofia = makeContact('c-sofia', 'Sofía', 'Gómez');
    const edge: RelationshipEdge = {
      id: 'e-daughter',
      fromId: sofia.id,
      toId: ana.id,
      fromLabel: 'Mother',
      toLabel: 'Daughter',
    };

    render(
      <EdgeEditPopover
        edge={edge}
        fromContact={sofia}
        toContact={ana}
        anchorX={120}
        anchorY={120}
        onUpdateEdge={() => {}}
        onInvertEdge={() => {}}
        onDeleteEdge={() => {}}
        onClose={() => {}}
      />,
    );

    expect(screen.getByText('Sofía Gómez es Hija de Ana Gómez')).toBeInTheDocument();
    expect(screen.getByText('Inverso: Ana Gómez es Madre de Sofía Gómez')).toBeInTheDocument();
    expect(screen.getByLabelText('Tipo de vínculo')).toHaveValue('Hija');
  });
});
