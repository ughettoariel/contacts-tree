import { act, renderHook } from '@testing-library/react';
import { useRef, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { MobileSheetTab } from '../components/MobileTabBar';
import { createSampleGraphFixture } from '../test/fixtures';
import { useContactsGraphState } from './useContactsGraphState';
import { useGraphUndoHistory } from './useGraphUndoHistory';

describe('useGraphUndoHistory', () => {
  function setupHook() {
    const fixture = createSampleGraphFixture();
    const persistGraphToCloud = vi.fn();
    const requestFocusOnContact = vi.fn();

    const hook = renderHook(() => {
      const state = useContactsGraphState();
      const [mobileTab, setMobileTab] = useState<MobileSheetTab>('map');
      const isMobileViewportRef = useRef(false);
      const linkedContactIdsRef = useRef(
        new Set(state.edges.flatMap((edge) => [edge.fromId, edge.toId])),
      );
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
        requestFocusOnContact,
        persistGraphToCloud,
      });

      return { state, history, mobileTab };
    });

    act(() => {
      hook.result.current.state.setContacts(fixture.contacts);
      hook.result.current.state.setEdges(fixture.edges);
      hook.result.current.state.setPositions(fixture.positions);
      hook.result.current.state.setSelectedContactId(fixture.contacts[0].id);
    });

    return { fixture, hook, persistGraphToCloud, requestFocusOnContact };
  }

  it('creates an edge with symmetric relations and restores previous state on undo', () => {
    const { fixture, hook, persistGraphToCloud } = setupHook();
    const initialEdgeCount = fixture.edges.length;

    act(() => {
      hook.result.current.history.handleCreateEdge('contact-1', 'contact-13', 'friend', 'friend');
    });

    // Fixture starts with 14 manual edges; reconciliation adds 2 inferred family edges (Mateo<->Camila, Clara<->Sofía) plus the new friend edge.
    expect(hook.result.current.state.edges).toHaveLength(initialEdgeCount + 3);
    expect(hook.result.current.state.edges.filter((edge) => edge.origin === 'inferred')).toHaveLength(2);
    expect(hook.result.current.history.toast?.undoLabel).toBe('Deshacer');
    expect(persistGraphToCloud).toHaveBeenCalledTimes(1);

    act(() => {
      hook.result.current.history.toast?.onUndo?.();
    });

    expect(hook.result.current.state.edges).toHaveLength(initialEdgeCount);
    expect(persistGraphToCloud).toHaveBeenCalledTimes(2);
  });

  it('updates, inverts, and deletes edges with reversible undo callbacks', () => {
    const { hook } = setupHook();
    const targetEdge = hook.result.current.state.edges[0];
    expect(targetEdge).toBeDefined();

    act(() => {
      hook.result.current.history.handleUpdateEdge(targetEdge.id, 'Socio', 'Socia');
    });
    expect(hook.result.current.state.edges.find((e) => e.id === targetEdge.id)?.fromLabel).toBe(
      'Socio',
    );

    act(() => {
      hook.result.current.history.handleInvertEdge(targetEdge.id);
    });
    expect(hook.result.current.state.edges.find((e) => e.id === targetEdge.id)?.fromLabel).toBe(
      'Socia',
    );

    act(() => {
      hook.result.current.history.handleDeleteEdge(targetEdge.id);
    });
    expect(hook.result.current.state.edges.find((e) => e.id === targetEdge.id)).toBeUndefined();

    act(() => {
      hook.result.current.history.toast?.onUndo?.();
    });
    expect(hook.result.current.state.edges.find((e) => e.id === targetEdge.id)).toBeDefined();
  });

  it('pins and focuses an unlinked contact when brought to canvas', () => {
    const { hook, persistGraphToCloud, requestFocusOnContact } = setupHook();

    act(() => {
      hook.result.current.history.handleBringToCanvas('contact-13');
    });

    expect(hook.result.current.state.pinnedContactIds.has('contact-13')).toBe(true);
    expect(hook.result.current.state.positions['contact-13']).toBeDefined();
    expect(requestFocusOnContact).toHaveBeenCalledWith('contact-13');
    expect(persistGraphToCloud).toHaveBeenCalledTimes(1);
  });

  it('batches multi-node movement and restores all moved cards in a single undo step', () => {
    const { hook, persistGraphToCloud } = setupHook();
    const initialOne = hook.result.current.state.positions['contact-1'];
    const initialTwo = hook.result.current.state.positions['contact-2'];
    expect(initialOne).toBeDefined();
    expect(initialTwo).toBeDefined();

    const movedPositions = {
      'contact-1': { x: initialOne.x + 120, y: initialOne.y + 80 },
      'contact-2': { x: initialTwo.x + 120, y: initialTwo.y + 80 },
    };
    const previousPositions = {
      'contact-1': initialOne,
      'contact-2': initialTwo,
    };

    act(() => {
      hook.result.current.history.handleMoveNodes(movedPositions);
    });
    expect(hook.result.current.state.positions['contact-1']).toEqual(movedPositions['contact-1']);
    expect(hook.result.current.state.positions['contact-2']).toEqual(movedPositions['contact-2']);
    expect(persistGraphToCloud).not.toHaveBeenCalled();

    act(() => {
      hook.result.current.history.handleMoveNodesEnd(movedPositions, previousPositions);
    });
    expect(persistGraphToCloud).toHaveBeenCalledTimes(1);
    expect(hook.result.current.history.toast?.message).toBe('Se movieron 2 tarjetas.');
    expect(hook.result.current.history.toast?.undoLabel).toBe('Deshacer');

    act(() => {
      hook.result.current.history.toast?.onUndo?.();
    });
    expect(hook.result.current.state.positions['contact-1']).toEqual(initialOne);
    expect(hook.result.current.state.positions['contact-2']).toEqual(initialTwo);
    expect(persistGraphToCloud).toHaveBeenCalledTimes(2);
  });

  it('creates a parent-child edge and co-parent partner edge atomically and reverts both in one Undo step', () => {
    const { fixture, hook, persistGraphToCloud } = setupHook();
    // Set explicit genders on contact-1 (female), contact-2 (male), and contact-13 (male) to verify gendered labels.
    act(() => {
      hook.result.current.state.setContacts(
        fixture.contacts.map((contact) => {
          if (contact.id === 'contact-1') {
            return { ...contact, gender: 'female' as const };
          }
          if (contact.id === 'contact-2' || contact.id === 'contact-13') {
            return { ...contact, gender: 'male' as const };
          }
          return contact;
        }),
      );
    });

    const initialEdgeIds = new Set(fixture.edges.map((edge) => edge.id));
    const initialEdgeCount = fixture.edges.length;

    act(() => {
      hook.result.current.history.handleCreateEdge('contact-1', 'contact-13', 'child', 'parent', {
        additionalEdges: [
          {
            fromId: 'contact-2',
            toId: 'contact-13',
            fromLabel: 'child',
            toLabel: 'parent',
          },
        ],
      });
    });

    const addedManualEdges = hook.result.current.state.edges.filter(
      (edge) => !initialEdgeIds.has(edge.id) && edge.origin !== 'inferred',
    );
    expect(addedManualEdges).toHaveLength(2);
    expect(
      addedManualEdges.find(
        (edge) => edge.fromId === 'contact-1' && edge.toId === 'contact-13',
      ),
    ).toMatchObject({
      fromLabel: 'Hijo',
      toLabel: 'mother',
    });
    expect(
      addedManualEdges.find(
        (edge) => edge.fromId === 'contact-2' && edge.toId === 'contact-13',
      ),
    ).toMatchObject({
      fromLabel: 'Hijo',
      toLabel: 'father',
    });
    expect(hook.result.current.history.toast?.undoLabel).toBe('Deshacer');
    expect(persistGraphToCloud).toHaveBeenCalledTimes(1);

    act(() => {
      hook.result.current.history.toast?.onUndo?.();
    });

    expect(hook.result.current.state.edges).toHaveLength(initialEdgeCount);
    expect(
      hook.result.current.state.edges.some(
        (edge) => edge.fromId === 'contact-13' || edge.toId === 'contact-13',
      ),
    ).toBe(false);
    expect(persistGraphToCloud).toHaveBeenCalledTimes(2);
  });

  it('creates batch edges atomically, skips existing pairs without overwriting, and reverts all in one Undo step', () => {
    const { fixture, hook, persistGraphToCloud } = setupHook();
    const extraContact = {
      ...fixture.contacts[0],
      id: 'contact-14',
      givenName: 'Elena',
      familyName: 'Ríos',
      gender: 'female' as const,
      relations: [],
    };
    act(() => {
      hook.result.current.state.setContacts([
        ...fixture.contacts.map((contact) => {
          if (contact.id === 'contact-13' || contact.id === 'contact-1') {
            return { ...contact, gender: 'male' as const };
          }
          return contact;
        }),
        extraContact,
      ]);
    });

    const initialEdgeIds = new Set(fixture.edges.map((edge) => edge.id));
    const initialEdgeCount = fixture.edges.length;
    const existingEdge = fixture.edges.find(
      (edge) =>
        (edge.fromId === 'contact-1' && edge.toId === 'contact-2') ||
        (edge.fromId === 'contact-2' && edge.toId === 'contact-1'),
    );
    expect(existingEdge).toBeDefined();

    act(() => {
      hook.result.current.history.handleCreateBatchEdges([
        // Existing pair (contact-2 <-> contact-1) must be skipped, not overwritten
        { fromId: 'contact-2', toId: 'contact-1', fromLabel: 'father', toLabel: 'child' },
        // Missing pairs must be created with gendered inverse labels
        { fromId: 'contact-13', toId: 'contact-1', fromLabel: 'father', toLabel: 'child' },
        { fromId: 'contact-14', toId: 'contact-1', fromLabel: 'father', toLabel: 'child' },
      ]);
    });

    const addedManualEdges = hook.result.current.state.edges.filter(
      (edge) => !initialEdgeIds.has(edge.id) && edge.origin !== 'inferred',
    );
    expect(addedManualEdges).toHaveLength(2);
    expect(
      addedManualEdges.find(
        (edge) => edge.fromId === 'contact-13' && edge.toId === 'contact-1',
      ),
    ).toMatchObject({
      fromLabel: 'father',
      toLabel: 'Hijo',
    });
    expect(
      addedManualEdges.find(
        (edge) => edge.fromId === 'contact-14' && edge.toId === 'contact-1',
      ),
    ).toMatchObject({
      fromLabel: 'father',
      toLabel: 'Hija',
    });

    // Existing edge was preserved untouched
    expect(
      hook.result.current.state.edges.find((edge) => edge.id === existingEdge?.id),
    ).toEqual(existingEdge);

    expect(hook.result.current.history.toast?.message).toBe(
      'Se crearon 2 vínculos (1 omitido por ya existir).',
    );
    expect(hook.result.current.history.toast?.undoLabel).toBe('Deshacer');
    expect(persistGraphToCloud).toHaveBeenCalledTimes(1);

    // Single-step Undo reverts all created batch edges
    act(() => {
      hook.result.current.history.toast?.onUndo?.();
    });

    expect(hook.result.current.state.edges).toHaveLength(initialEdgeCount);
    expect(persistGraphToCloud).toHaveBeenCalledTimes(2);
  });

  it('reports skipped pairs without mutating state when every pair in the batch already exists', () => {
    const { fixture, hook, persistGraphToCloud } = setupHook();
    const initialEdgeCount = fixture.edges.length;

    act(() => {
      hook.result.current.history.handleCreateBatchEdges([
        { fromId: 'contact-1', toId: 'contact-2', fromLabel: 'friend', toLabel: 'friend' },
      ]);
    });

    expect(hook.result.current.state.edges).toHaveLength(initialEdgeCount);
    expect(persistGraphToCloud).not.toHaveBeenCalled();
    expect(hook.result.current.history.toast?.message).toBe(
      'No se crearon vínculos: 1 par ya estaba vinculado.',
    );
    expect(hook.result.current.history.toast?.undoLabel).toBeUndefined();
  });
});
