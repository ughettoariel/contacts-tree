import { describe, expect, it } from 'vitest';
import {
  buildRoundedOrthogonalPath,
  DEFAULT_CORNER_RADIUS,
  simplifyOrthogonalPolyline,
  type Contact,
  type CoupleBranchGeometry,
  type NodePosition,
  type NodePositionMap,
  type RelationshipEdge,
} from '../../core';
import { routeDirectEdges } from './edgeRouting';
import { CARD_HALF_HEIGHT, CARD_HALF_WIDTH } from './types';

function makeContact(id: string, givenName: string, familyName = 'Test'): Contact {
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

interface ParsedSvgCommand {
  type: 'M' | 'L' | 'Q';
  coords: number[];
}

function parseOrthogonalRoundedPath(pathData: string): ParsedSvgCommand[] {
  const tokens = pathData.match(/[A-Za-z]|-?\d+(?:\.\d+)?/g) ?? [];
  const commands: ParsedSvgCommand[] = [];
  let index = 0;

  while (index < tokens.length) {
    const cmd = tokens[index];
    index += 1;
    if (cmd === 'M' || cmd === 'L') {
      commands.push({ type: cmd, coords: [Number(tokens[index]), Number(tokens[index + 1])] });
      index += 2;
    } else if (cmd === 'Q') {
      commands.push({
        type: 'Q',
        coords: [
          Number(tokens[index]),
          Number(tokens[index + 1]),
          Number(tokens[index + 2]),
          Number(tokens[index + 3]),
        ],
      });
      index += 4;
    } else {
      throw new Error(`Unexpected SVG path command "${cmd}" in "${pathData}"`);
    }
  }

  return commands;
}

function assertStrictlyOrthogonalWithRoundedCorners(pathData: string) {
  expect(pathData).not.toContain('C ');
  const commands = parseOrthogonalRoundedPath(pathData);
  expect(commands.length).toBeGreaterThanOrEqual(2);
  expect(commands[0].type).toBe('M');

  let currentX = commands[0].coords[0];
  let currentY = commands[0].coords[1];

  for (let index = 1; index < commands.length; index += 1) {
    const command = commands[index];
    if (command.type === 'M') {
      currentX = command.coords[0];
      currentY = command.coords[1];
    } else if (command.type === 'L') {
      const [nextX, nextY] = command.coords;
      const isHorizontal = Math.abs(nextY - currentY) < 0.05;
      const isVertical = Math.abs(nextX - currentX) < 0.05;
      expect(
        isHorizontal || isVertical,
        `Expected orthogonal L segment from (${currentX},${currentY}) to (${nextX},${nextY}) in "${pathData}"`,
      ).toBe(true);
      currentX = nextX;
      currentY = nextY;
    } else if (command.type === 'Q') {
      const [controlX, controlY, endX, endY] = command.coords;
      const inDx = controlX - currentX;
      const inDy = controlY - currentY;
      const outDx = endX - controlX;
      const outDy = endY - controlY;

      const inHorizontal = Math.abs(inDy) < 0.05 && Math.abs(inDx) > 0;
      const inVertical = Math.abs(inDx) < 0.05 && Math.abs(inDy) > 0;
      const outHorizontal = Math.abs(outDy) < 0.05 && Math.abs(outDx) > 0;
      const outVertical = Math.abs(outDx) < 0.05 && Math.abs(outDy) > 0;

      expect(
        (inHorizontal && outVertical) || (inVertical && outHorizontal),
        `Expected 90-degree Q corner from (${currentX},${currentY}) via (${controlX},${controlY}) to (${endX},${endY})`,
      ).toBe(true);

      const inRadius = Math.hypot(inDx, inDy);
      const outRadius = Math.hypot(outDx, outDy);
      expect(Math.abs(inRadius - outRadius)).toBeLessThan(0.25);
      expect(inRadius).toBeLessThanOrEqual(DEFAULT_CORNER_RADIUS + 0.15);

      currentX = endX;
      currentY = endY;
    }
  }
}

function sampleSvgPath(pathData: string, samplesPerSegment = 16): NodePosition[] {
  const commands = parseOrthogonalRoundedPath(pathData);
  const points: NodePosition[] = [];
  let currentX = 0;
  let currentY = 0;

  for (const command of commands) {
    if (command.type === 'M') {
      currentX = command.coords[0];
      currentY = command.coords[1];
      points.push({ x: currentX, y: currentY });
    } else if (command.type === 'L') {
      const [nextX, nextY] = command.coords;
      for (let step = 1; step <= samplesPerSegment; step += 1) {
        const t = step / samplesPerSegment;
        points.push({
          x: currentX + (nextX - currentX) * t,
          y: currentY + (nextY - currentY) * t,
        });
      }
      currentX = nextX;
      currentY = nextY;
    } else if (command.type === 'Q') {
      const [cx, cy, endX, endY] = command.coords;
      for (let step = 1; step <= samplesPerSegment; step += 1) {
        const t = step / samplesPerSegment;
        const u = 1 - t;
        points.push({
          x: u * u * currentX + 2 * u * t * cx + t * t * endX,
          y: u * u * currentY + 2 * u * t * cy + t * t * endY,
        });
      }
      currentX = endX;
      currentY = endY;
    }
  }

  return points;
}

function pointInsideCard(point: NodePosition, cardCenter: NodePosition, padding = 0): boolean {
  return (
    Math.abs(point.x - cardCenter.x) <= CARD_HALF_WIDTH + padding &&
    Math.abs(point.y - cardCenter.y) <= CARD_HALF_HEIGHT + padding
  );
}

function rectsOverlap(
  aCenter: NodePosition,
  aHalfW: number,
  aHalfH: number,
  bCenter: NodePosition,
  bHalfW: number,
  bHalfH: number,
): boolean {
  return (
    Math.abs(aCenter.x - bCenter.x) < aHalfW + bHalfW &&
    Math.abs(aCenter.y - bCenter.y) < aHalfH + bHalfH
  );
}

describe('buildRoundedOrthogonalPath', () => {
  it('collapses duplicates and collinear waypoints cleanly', () => {
    const simplified = simplifyOrthogonalPolyline([
      { x: 0, y: 0 },
      { x: 0, y: 0 },
      { x: 50, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 80 },
    ]);
    expect(simplified).toEqual([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 80 },
    ]);
  });

  it('builds straight paths without Q commands and rounds 90-degree corners with clamped radius', () => {
    expect(
      buildRoundedOrthogonalPath([
        { x: 10, y: 20 },
        { x: 210, y: 20 },
      ]),
    ).toBe('M 10 20 L 210 20');

    expect(
      buildRoundedOrthogonalPath(
        [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
          { x: 100, y: 100 },
        ],
        14,
      ),
    ).toBe('M 0 0 L 86 0 Q 100 0 100 14 L 100 100');

    // Short 12px middle segment clamps both adjacent corner radii to 6px so corners never overlap.
    const clamped = buildRoundedOrthogonalPath(
      [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 12 },
        { x: 200, y: 12 },
      ],
      14,
    );
    expect(clamped).toBe('M 0 0 L 94 0 Q 100 0 100 6 Q 100 12 106 12 L 200 12');
    assertStrictlyOrthogonalWithRoundedCorners(clamped);
  });
});

describe('routeDirectEdges orthogonal routing', () => {
  it('routes an unobstructed same-row edge as a straight horizontal line', () => {
    const ana = makeContact('a', 'Ana');
    const luis = makeContact('b', 'Luis');
    const contacts = [ana, luis];
    const positions: NodePositionMap = {
      a: { x: 200, y: 260 },
      b: { x: 520, y: 260 },
    };
    const edges: RelationshipEdge[] = [
      { id: 'e1', fromId: 'a', toId: 'b', fromLabel: 'Colega', toLabel: 'Colega' },
    ];

    const [geometry] = routeDirectEdges({
      directEdges: edges,
      visibleContacts: contacts,
      positions,
      allContactsById: new Map(contacts.map((c) => [c.id, c])),
      selectedContactId: 'a',
      activeMultiSelectedIds: new Set(),
    });

    expect(geometry.pathData).toBe('M 200 260 L 520 260');
    assertStrictlyOrthogonalWithRoundedCorners(geometry.pathData);
    expect(geometry.labelPoint).toEqual({ x: 360, y: 260 });
  });

  it('routes same-row edges around intermediate cards with rounded orthogonal bridges and clear pills', () => {
    const ana = makeContact('a', 'Ana');
    const luis = makeContact('b', 'Luis');
    const carla = makeContact('c', 'Carla');
    const contacts = [ana, luis, carla];
    const positions: NodePositionMap = {
      a: { x: 200, y: 260 },
      b: { x: 450, y: 260 },
      c: { x: 700, y: 260 },
    };
    const edges: RelationshipEdge[] = [
      { id: 'e-ac', fromId: 'a', toId: 'c', fromLabel: 'Colega', toLabel: 'Colega' },
    ];

    const [geometry] = routeDirectEdges({
      directEdges: edges,
      visibleContacts: contacts,
      positions,
      allContactsById: new Map(contacts.map((c) => [c.id, c])),
      selectedContactId: 'a',
      activeMultiSelectedIds: new Set(),
    });

    assertStrictlyOrthogonalWithRoundedCorners(geometry.pathData);
    expect(geometry.pathData).toContain('Q ');

    const sampled = sampleSvgPath(geometry.pathData);
    expect(sampled.some((point) => pointInsideCard(point, positions.b, 4))).toBe(false);

    for (const contact of contacts) {
      expect(
        rectsOverlap(geometry.labelPoint, 32, 13, positions[contact.id], CARD_HALF_WIDTH, CARD_HALF_HEIGHT),
      ).toBe(false);
    }
  });

  it('routes same-column edges around intermediate cards using vertical orthogonal detours', () => {
    const top = makeContact('top', 'Abuelo');
    const middle = makeContact('mid', 'Padre');
    const bottom = makeContact('bot', 'Nieto');
    const contacts = [top, middle, bottom];
    const positions: NodePositionMap = {
      top: { x: 400, y: 120 },
      mid: { x: 400, y: 300 },
      bot: { x: 400, y: 480 },
    };
    const edges: RelationshipEdge[] = [
      { id: 'e-tb', fromId: 'top', toId: 'bot', fromLabel: 'Nieto', toLabel: 'Abuelo' },
    ];

    const [geometry] = routeDirectEdges({
      directEdges: edges,
      visibleContacts: contacts,
      positions,
      allContactsById: new Map(contacts.map((c) => [c.id, c])),
      selectedContactId: 'top',
      activeMultiSelectedIds: new Set(),
    });

    assertStrictlyOrthogonalWithRoundedCorners(geometry.pathData);
    expect(geometry.pathData).toContain('Q ');

    const sampled = sampleSvgPath(geometry.pathData);
    expect(sampled.some((point) => pointInsideCard(point, positions.mid, 4))).toBe(false);

    for (const contact of contacts) {
      expect(
        rectsOverlap(geometry.labelPoint, 32, 13, positions[contact.id], CARD_HALF_WIDTH, CARD_HALF_HEIGHT),
      ).toBe(false);
    }
  });

  it('routes stepped edges orthogonally around obstacles and avoids pill collisions with couple pills', () => {
    const ana = makeContact('a', 'Ana');
    const luis = makeContact('b', 'Luis');
    const carla = makeContact('c', 'Carla');
    const diego = makeContact('d', 'Diego');
    const contacts = [ana, luis, carla, diego];
    const positions: NodePositionMap = {
      a: { x: 200, y: 160 },
      b: { x: 460, y: 160 },
      c: { x: 200, y: 360 },
      d: { x: 460, y: 360 },
    };
    const edges: RelationshipEdge[] = [
      { id: 'e-ad', fromId: 'a', toId: 'd', fromLabel: 'Amigo', toLabel: 'Amigo' },
      { id: 'e-bc', fromId: 'b', toId: 'c', fromLabel: 'Colega', toLabel: 'Colega' },
    ];
    const coupleGeometries: CoupleBranchGeometry[] = [
      {
        branch: {
          partnerEdge: { id: 'ep', fromId: 'a', toId: 'b', fromLabel: 'spouse', toLabel: 'spouse' },
          partnerA: 'a',
          partnerB: 'b',
          childIds: ['c'],
          sampleChildEdge: { id: 'ec', fromId: 'a', toId: 'c', fromLabel: 'Hijo', toLabel: 'father' },
        },
        hubPoint: { x: 330, y: 160 },
        partnerPath: 'M 200 160 L 460 160',
        partnerLabel: 'Cónyuge',
        partnerLabelPoint: { x: 330, y: 138 },
        familyPath: 'M 330 160 L 330 260 L 200 260 L 200 360',
        familyLabel: 'Hijo/a',
        familyLabelPoint: { x: 330, y: 260 },
        branchY: 260,
      },
    ];

    const geometries = routeDirectEdges({
      directEdges: edges,
      visibleContacts: contacts,
      positions,
      allContactsById: new Map(contacts.map((c) => [c.id, c])),
      selectedContactId: 'a',
      activeMultiSelectedIds: new Set(),
      coupleGeometries,
    });

    expect(geometries).toHaveLength(2);
    for (const geometry of geometries) {
      assertStrictlyOrthogonalWithRoundedCorners(geometry.pathData);
      expect(geometry.pathData).toContain('Q ');

      for (const contact of contacts) {
        expect(
          rectsOverlap(
            geometry.labelPoint,
            28,
            13,
            positions[contact.id],
            CARD_HALF_WIDTH,
            CARD_HALF_HEIGHT,
          ),
        ).toBe(false);
      }
      expect(
        rectsOverlap(
          geometry.labelPoint,
          28,
          13,
          coupleGeometries[0].familyLabelPoint,
          36,
          13,
        ),
      ).toBe(false);
    }

    expect(
      rectsOverlap(geometries[0].labelPoint, 28, 13, geometries[1].labelPoint, 28, 13),
    ).toBe(false);
  });
});
