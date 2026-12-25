import { fireEvent, render, screen, within } from '@testing-library/react';
import { useRef, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  computeAutoPositions,
  computeFamilyLinkSuggestions,
  findCoupleBranches,
  getContradictoryEdgeConflict,
  getHiddenRedundantInferredEdgeIds,
  isContradictoryFamilyEdge,
  reconcileInferredFamilyEdges,
  type Contact,
  type NodePositionMap,
  type RelationshipEdge,
} from '../core';
import { hydrateGraphDataset } from '../hooks/graphHydration';
import { useContactsGraphState } from '../hooks/useContactsGraphState';
import { useGraphUndoHistory } from '../hooks/useGraphUndoHistory';
import type { MobileSheetTab } from './MobileTabBar';
import { TreeCanvas } from './TreeCanvas';

function makeContact(
  id: string,
  givenName: string,
  familyName: string,
  gender?: Contact['gender'],
): Contact {
  return {
    id,
    containerName: 'Apple vCard',
    givenName,
    familyName,
    gender,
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

function assertNoOverlap(positions: NodePositionMap, minGapX = 210, minGapY = 92) {
  const entries = Object.entries(positions);
  for (let left = 0; left < entries.length; left += 1) {
    const [leftId, leftPos] = entries[left];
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

interface HarnessProps {
  initialContacts: Contact[];
  initialEdges: RelationshipEdge[];
  initialPositions: NodePositionMap;
}

function ContradictoryRepairHarness({
  initialContacts,
  initialEdges,
  initialPositions,
}: HarnessProps) {
  const state = useContactsGraphState();
  const [initialized, setInitialized] = useState(false);
  const [, setMobileTab] = useState<MobileSheetTab>('map');
  const isMobileViewportRef = useRef(false);

  if (!initialized) {
    state.setContacts(initialContacts);
    state.setEdges(initialEdges);
    state.setPositions(initialPositions);
    state.setSelectedContactId(initialContacts[0]?.id ?? '');
    setInitialized(true);
  }

  const linkedContactIdsRef = useRef(new Set<string>());
  linkedContactIdsRef.current = new Set(
    state.edges.flatMap((edge) => [edge.fromId, edge.toId]),
  );
  const visibleGraphPositionsRef = useRef(state.positions);
  visibleGraphPositionsRef.current = state.positions;

  const history = useGraphUndoHistory({
    refs: state.refs,
    linkedContactIdsRef,
    visibleGraphPositionsRef,
    isMobileViewportRef,
    setContacts: state.setContacts,
    setEdges: state.setEdges,
    setPositions: state.setPositions,
    setPinnedContactIds: state.setPinnedContactIds,
    setSelectedContactId: state.setSelectedContactId,
    setLayoutMode: state.setLayoutMode,
    setActiveEdgeEditId: state.setActiveEdgeEditId,
    setMobileTab,
    setStatusMessage: state.setStatusMessage,
    requestFocusOnContact: vi.fn(),
    persistGraphToCloud: vi.fn(),
  });

  const contactsById = new Map(state.contacts.map((contact) => [contact.id, contact]));

  return (
    <div>
      <div data-testid="edge-snapshot">{JSON.stringify(state.edges)}</div>
      <div data-testid="active-edge-edit">{state.activeEdgeEditId ?? 'none'}</div>
      {history.toast?.onUndo ? (
        <button type="button" onClick={history.toast.onUndo}>
          Deshacer último cambio
        </button>
      ) : null}
      <TreeCanvas
        visibleContacts={state.contacts}
        allContactsById={contactsById}
        edges={state.edges}
        positions={state.positions}
        layoutMode="graph"
        coupleBranchesEnabled
        selectedContactId={state.selectedContactId}
        matchingIds={null}
        draggingTrayContactId={null}
        activeEdgeEditId={state.activeEdgeEditId}
        focusRequest={null}
        datasetNonce={1}
        totalContactCount={state.contacts.length}
        onSelectContact={state.setSelectedContactId}
        onMoveNode={history.handleMoveNode}
        onCreateEdge={history.handleCreateEdge}
        onUpdateEdge={history.handleUpdateEdge}
        onInvertEdge={history.handleInvertEdge}
        onDeleteEdge={history.handleDeleteEdge}
        onDropTrayContactOnCanvas={history.handleDropTrayContactOnCanvas}
        onDropTrayContactOnCard={history.handleDropTrayContactOnCard}
        onRequestEdgeEdit={state.setActiveEdgeEditId}
      />
    </div>
  );
}

describe('Issue #45 verification: contradictory family edge edge cases and state repair', () => {
  it('excludes parent+parent, child+child, and parent+sibling edges from layout, couple branches, inference, suggestions, and auto-positions', () => {
    expect(getContradictoryEdgeConflict({ fromLabel: 'Padre', toLabel: 'Madre' })).toMatchObject({
      kind: 'parent-parent',
    });
    expect(getContradictoryEdgeConflict({ fromLabel: 'Hijo', toLabel: 'Hija' })).toMatchObject({
      kind: 'child-child',
    });
    expect(
      getContradictoryEdgeConflict({ fromLabel: 'Hermana', toLabel: 'Progenitor' }),
    ).toMatchObject({ kind: 'parent-child-sibling' });
    expect(isContradictoryFamilyEdge({ fromLabel: 'inLaw', toLabel: 'spouse' })).toBe(false);

    const contacts: Contact[] = [
      makeContact('ana', 'Ana', 'Pérez', 'female'),
      makeContact('luis', 'Luis', 'Pérez', 'male'),
      makeContact('sofia', 'Sofía', 'Pérez', 'female'),
      makeContact('diego', 'Diego', 'Pérez', 'male'),
      makeContact('clara', 'Clara', 'Pérez', 'female'),
    ];

    const edges: RelationshipEdge[] = [
      { id: 'e-pp', fromId: 'ana', toId: 'luis', fromLabel: 'Padre', toLabel: 'Madre' },
      { id: 'e-cc', fromId: 'luis', toId: 'sofia', fromLabel: 'Hijo', toLabel: 'Hija' },
      { id: 'e-ps', fromId: 'sofia', toId: 'diego', fromLabel: 'Madre', toLabel: 'Hermano' },
      { id: 'e-valid-sib', fromId: 'ana', toId: 'clara', fromLabel: 'sister', toLabel: 'sister' },
    ];

    // Partial existing positions + contradictory edges: must preserve existing coordinates, avoid overlap, and not force parent-child Y splits.
    const partialPositions = computeAutoPositions(contacts, edges, {
      ana: { x: 240, y: 200 },
    });
    expect(partialPositions.ana).toEqual({ x: 240, y: 200 });
    expect(partialPositions.luis.y).toBe(200);
    expect(partialPositions.sofia.y).toBe(200);
    assertNoOverlap(partialPositions);

    // Couple branches & inferred edge hiding must ignore contradictory links.
    const coupleBranches = findCoupleBranches(contacts, edges);
    expect(coupleBranches.branches).toHaveLength(0);
    expect(coupleBranches.consumedEdgeIds.size).toBe(0);

    const hiddenIds = getHiddenRedundantInferredEdgeIds(contacts, edges);
    expect(hiddenIds.size).toBe(0);

    // Inference & suggestions must ignore contradictory edges while keeping manual edges untouched.
    const reconciled = reconcileInferredFamilyEdges(contacts, edges);
    expect(reconciled.filter((edge) => edge.origin === 'inferred')).toHaveLength(0);
    expect(reconciled).toHaveLength(edges.length);

    const suggestions = computeFamilyLinkSuggestions(contacts, edges);
    expect(suggestions).toHaveLength(0);
  });

  it('does not mutate or delete contradictory edges on load via hydrateGraphDataset', () => {
    const rawContacts: Contact[] = [
      makeContact('ana', 'Ana', 'Pérez', 'female'),
      makeContact('luis', 'Luis', 'Pérez', 'male'),
    ];
    const existingEdges: RelationshipEdge[] = [
      {
        id: 'e-load-conflict',
        fromId: 'ana',
        toId: 'luis',
        fromLabel: 'Madre',
        toLabel: 'Cónyuge',
      },
    ];

    const hydrated = hydrateGraphDataset(rawContacts, existingEdges, {
      ana: { x: 200, y: 200 },
      luis: { x: 460, y: 200 },
    });

    expect(hydrated.edges).toEqual(existingEdges);
    expect(hydrated.contacts.find((c) => c.id === 'ana')?.relations).toEqual([
      { label: 'Madre', value: 'Luis Pérez', linkedId: 'luis', edgeId: 'e-load-conflict' },
    ]);
    expect(hydrated.contacts.find((c) => c.id === 'luis')?.relations).toEqual([
      { label: 'Cónyuge', value: 'Ana Pérez', linkedId: 'ana', edgeId: 'e-load-conflict' },
    ]);
  });

  it('repairs contradictory edge via EdgeEditPopover and useGraphUndoHistory (side A, undo, side B, and delete)', () => {
    const contacts: Contact[] = [
      makeContact('ana', 'Ana', 'Pérez', 'female'),
      makeContact('luis', 'Luis', 'Pérez', 'male'),
      makeContact('sofia', 'Sofía', 'Pérez', 'female'),
    ];
    const edges: RelationshipEdge[] = [
      {
        id: 'edge-conflict-1',
        fromId: 'ana',
        toId: 'luis',
        fromLabel: 'Cónyuge',
        toLabel: 'Madre',
      },
      {
        id: 'edge-ana-sofia',
        fromId: 'ana',
        toId: 'sofia',
        fromLabel: 'Hija',
        toLabel: 'mother',
      },
      {
        id: 'edge-luis-sofia',
        fromId: 'luis',
        toId: 'sofia',
        fromLabel: 'Hija',
        toLabel: 'father',
      },
    ];
    const positions: NodePositionMap = {
      ana: { x: 200, y: 200 },
      luis: { x: 480, y: 200 },
      sofia: { x: 340, y: 385 },
    };

    const { container, unmount } = render(
      <ContradictoryRepairHarness
        initialContacts={contacts}
        initialEdges={edges}
        initialPositions={positions}
      />,
    );

    // Before repair: conflict pill is shown, and no couple branch is formed despite shared child Sofía.
    expect(container.querySelector('.couple-hub')).toBeNull();
    const conflictPill = container.querySelector<HTMLButtonElement>(
      'button.edge-pill-btn[data-conflict="true"]',
    );
    expect(conflictPill).not.toBeNull();
    fireEvent.click(conflictPill!);

    const dialog = screen.getByRole('dialog', { name: 'Editar vínculo' });
    expect(within(dialog).getByRole('alert')).toBeInTheDocument();

    // 1. Adopt side A (Cónyuge -> spouse): repairs edge, removes conflict pill, and activates the couple branch.
    fireEvent.click(
      within(dialog).getByRole('button', {
        name: /Dejar: Luis Pérez es Cónyuge de Ana Pérez/i,
      }),
    );

    expect(within(dialog).queryByRole('alert')).toBeNull();
    expect(container.querySelector('button.edge-pill-btn[data-conflict="true"]')).toBeNull();
    expect(container.querySelector('.couple-hub')).not.toBeNull();

    const repairedEdgesA = JSON.parse(
      screen.getByTestId('edge-snapshot').textContent ?? '[]',
    ) as RelationshipEdge[];
    expect(repairedEdgesA.find((edge) => edge.id === 'edge-conflict-1')).toMatchObject({
      fromLabel: 'Cónyuge',
      toLabel: 'spouse',
    });

    // 2. Undo restores the contradictory edge and removes the couple hub again.
    fireEvent.click(screen.getByRole('button', { name: 'Deshacer último cambio' }));
    expect(container.querySelector('.couple-hub')).toBeNull();
    expect(container.querySelector('button.edge-pill-btn[data-conflict="true"]')).not.toBeNull();
    expect(within(dialog).getByRole('alert')).toBeInTheDocument();

    // 3. Adopt side B (Madre -> resolves gendered child/mother via useGraphUndoHistory).
    fireEvent.click(
      within(dialog).getByRole('button', {
        name: /Dejar: Ana Pérez es Madre de Luis Pérez/i,
      }),
    );

    const repairedEdgesB = JSON.parse(
      screen.getByTestId('edge-snapshot').textContent ?? '[]',
    ) as RelationshipEdge[];
    expect(repairedEdgesB.find((edge) => edge.id === 'edge-conflict-1')).toMatchObject({
      fromLabel: 'Hijo',
      toLabel: 'mother',
    });
    expect(within(dialog).queryByRole('alert')).toBeNull();
    unmount();

    // 4. Fresh render to verify deleting the contradictory edge clears it and closes the popover.
    const secondRender = render(
      <ContradictoryRepairHarness
        initialContacts={contacts}
        initialEdges={edges}
        initialPositions={positions}
      />,
    );
    const secondConflictPill = secondRender.container.querySelector<HTMLButtonElement>(
      'button.edge-pill-btn[data-conflict="true"]',
    );
    fireEvent.click(secondConflictPill!);
    const secondDialog = screen.getByRole('dialog', { name: 'Editar vínculo' });
    fireEvent.click(within(secondDialog).getByRole('button', { name: /Eliminar vínculo/i }));

    expect(screen.getByTestId('active-edge-edit').textContent).toBe('none');
    expect(screen.queryByRole('dialog', { name: 'Editar vínculo' })).toBeNull();
    const afterDeleteEdges = JSON.parse(
      screen.getByTestId('edge-snapshot').textContent ?? '[]',
    ) as RelationshipEdge[];
    expect(afterDeleteEdges.find((edge) => edge.id === 'edge-conflict-1')).toBeUndefined();
  });
});
