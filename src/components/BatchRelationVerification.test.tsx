import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyStoredGraph, InMemoryGraphRepository } from '../adapters';
import { App } from '../App';
import type { AuthService, AuthUser } from '../auth';
import type { Contact, RelationshipEdge } from '../core';
import { useContactsGraphState } from '../hooks/useContactsGraphState';
import { useGraphUndoHistory } from '../hooks/useGraphUndoHistory';
import { resetGoogleSessionForTests } from '../integrations/googleContacts';
import { BatchRelationPopover } from './BatchRelationPopover';
import type { MobileSheetTab } from './MobileTabBar';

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
    nickname: '',
    organizationName: '',
    jobTitle: '',
    birthday: '',
    gender,
    phones: [],
    emails: [],
    relations: [],
    photoUrl: null,
    photoBase64: null,
    photoRemoved: false,
    notes: '',
  };
}

const JUAN = makeContact('juan', 'Juan', 'Pérez', 'male');
const ANA = makeContact('ana', 'Ana', 'García', 'female');
const CARLOS = makeContact('carlos', 'Carlos', 'López', 'male');
const MATEO = makeContact('mateo', 'Mateo', 'Pérez', 'male');
const SOFIA = makeContact('sofia', 'Sofía', 'Pérez', 'female');

const SPOUSE_EDGE: RelationshipEdge = {
  id: 'edge-juan-ana',
  fromId: JUAN.id,
  toId: ANA.id,
  fromLabel: 'spouse',
  toLabel: 'spouse',
};

describe('BatchRelationPopover verification edge cases', () => {
  it('handles reverse parent-child direction (child) by offering non-selected partner once and skipping partners already in selection', () => {
    const contacts = [JUAN, ANA, CARLOS, MATEO];
    const contactsById = new Map(contacts.map((contact) => [contact.id, contact]));
    const onCreateBatchEdges = vi.fn();

    // Case 1: Juan and Carlos selected -> Mateo as child -> Juan's spouse Ana is offered once
    const { rerender } = render(
      <BatchRelationPopover
        selectedIds={[JUAN.id, CARLOS.id]}
        allContactsById={contactsById}
        edges={[SPOUSE_EDGE]}
        onCreateBatchEdges={onCreateBatchEdges}
        onClose={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText('Contacto destino'), { target: { value: MATEO.id } });
    fireEvent.change(screen.getByLabelText('Tipo de vínculo'), { target: { value: 'child' } });

    expect(
      screen.getByText('Para los 2 seleccionados, Mateo Pérez es su: Hijo'),
    ).toBeInTheDocument();
    expect(screen.getByText('Se crearán 3 vínculos')).toBeInTheDocument();
    const anaCheckbox = screen.getByRole('checkbox', {
      name: 'También vincular con Ana García',
    });
    expect(anaCheckbox).toBeChecked();

    fireEvent.click(screen.getByRole('button', { name: 'Asignar vínculos' }));
    expect(onCreateBatchEdges).toHaveBeenCalledWith([
      { fromId: JUAN.id, toId: MATEO.id, fromLabel: 'child', toLabel: 'parent' },
      { fromId: CARLOS.id, toId: MATEO.id, fromLabel: 'child', toLabel: 'parent' },
      { fromId: ANA.id, toId: MATEO.id, fromLabel: 'Hijo', toLabel: 'mother' },
    ]);

    // Case 2: Both Juan and Ana are already selected -> Ana is NOT offered as a redundant checkbox
    rerender(
      <BatchRelationPopover
        selectedIds={[JUAN.id, ANA.id]}
        allContactsById={contactsById}
        edges={[SPOUSE_EDGE]}
        onCreateBatchEdges={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(
      screen.queryByRole('checkbox', { name: 'También vincular con Ana García' }),
    ).not.toBeInTheDocument();
    expect(screen.getByText('Se crearán 2 vínculos')).toBeInTheDocument();
  });

  it('excludes partners with contradictory family edges from co-parent checkboxes', () => {
    const contradictoryPartnerEdge: RelationshipEdge = {
      id: 'edge-juan-ana-contradictory',
      fromId: JUAN.id,
      toId: ANA.id,
      fromLabel: 'spouse',
      toLabel: 'child',
    };
    const contacts = [JUAN, ANA, MATEO, SOFIA];
    const contactsById = new Map(contacts.map((contact) => [contact.id, contact]));

    render(
      <BatchRelationPopover
        selectedIds={[MATEO.id, SOFIA.id]}
        allContactsById={contactsById}
        edges={[contradictoryPartnerEdge]}
        onCreateBatchEdges={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText('Contacto destino'), { target: { value: JUAN.id } });
    fireEvent.change(screen.getByLabelText('Tipo de vínculo'), { target: { value: 'father' } });

    expect(
      screen.queryByRole('checkbox', { name: /También vincular con/i }),
    ).not.toBeInTheDocument();
    expect(screen.getByText('Se crearán 2 vínculos')).toBeInTheDocument();
  });

  it('shows empty target list state when all contacts are already selected', () => {
    const contacts = [MATEO, SOFIA];
    const contactsById = new Map(contacts.map((contact) => [contact.id, contact]));

    render(
      <BatchRelationPopover
        selectedIds={[MATEO.id, SOFIA.id]}
        allContactsById={contactsById}
        edges={[]}
        onCreateBatchEdges={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(
      screen.getByText('Todos los contactos ya están incluidos en la selección actual.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Asignar vínculos' })).not.toBeInTheDocument();
  });

  it('previews gendered target role for female target and supports custom label without inverse', () => {
    const contacts = [ANA, MATEO, SOFIA];
    const contactsById = new Map(contacts.map((contact) => [contact.id, contact]));
    const onCreateBatchEdges = vi.fn();

    const { rerender } = render(
      <BatchRelationPopover
        selectedIds={[MATEO.id, SOFIA.id]}
        allContactsById={contactsById}
        edges={[]}
        onCreateBatchEdges={onCreateBatchEdges}
        onClose={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText('Contacto destino'), { target: { value: ANA.id } });
    fireEvent.change(screen.getByLabelText('Tipo de vínculo'), { target: { value: 'father' } });

    // Target Ana is female, so Padre previews as Madre for Ana
    expect(screen.getByText('Para los 2 seleccionados, Ana García es su: Madre')).toBeInTheDocument();

    // Custom label without explicit inverse defaults inverse to the same label
    rerender(
      <BatchRelationPopover
        selectedIds={[MATEO.id, SOFIA.id]}
        allContactsById={contactsById}
        edges={[]}
        onCreateBatchEdges={onCreateBatchEdges}
        onClose={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText('Tipo de vínculo'), {
      target: { value: '__custom__' },
    });
    fireEvent.change(screen.getByLabelText('Etiqueta del vínculo'), {
      target: { value: 'Mentor' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Asignar vínculos' }));

    expect(onCreateBatchEdges).toHaveBeenCalledWith([
      { fromId: MATEO.id, toId: ANA.id, fromLabel: 'Mentor', toLabel: 'Mentor' },
      { fromId: SOFIA.id, toId: ANA.id, fromLabel: 'Mentor', toLabel: 'Mentor' },
    ]);
  });

  it('renders untrusted HTML strings in contact names and custom labels safely as text (no XSS)', () => {
    const xssTarget = makeContact('xss', '<img src=x onerror=alert(1)>', 'Test', 'male');
    const contacts = [xssTarget, MATEO, SOFIA];
    const contactsById = new Map(contacts.map((contact) => [contact.id, contact]));

    const { container } = render(
      <BatchRelationPopover
        selectedIds={[MATEO.id, SOFIA.id]}
        allContactsById={contactsById}
        edges={[]}
        onCreateBatchEdges={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText('Contacto destino'), {
      target: { value: xssTarget.id },
    });
    fireEvent.change(screen.getByLabelText('Tipo de vínculo'), {
      target: { value: '__custom__' },
    });
    fireEvent.change(screen.getByLabelText('Etiqueta del vínculo'), {
      target: { value: '<script>alert(1)</script>' },
    });

    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('script')).toBeNull();
    expect(
      screen.getByText(
        'Para los 2 seleccionados, <img src=x onerror=alert(1)> Test es su: <script>alert(1)</script>',
      ),
    ).toBeInTheDocument();
  });

  it('reports when all selected contacts are already linked to the target without enabling submit creation', () => {
    const contacts = [JUAN, MATEO, SOFIA];
    const contactsById = new Map(contacts.map((contact) => [contact.id, contact]));
    const existingEdges: RelationshipEdge[] = [
      { id: 'e1', fromId: MATEO.id, toId: JUAN.id, fromLabel: 'friend', toLabel: 'friend' },
      { id: 'e2', fromId: SOFIA.id, toId: JUAN.id, fromLabel: 'friend', toLabel: 'friend' },
    ];

    render(
      <BatchRelationPopover
        selectedIds={[MATEO.id, SOFIA.id]}
        allContactsById={contactsById}
        edges={existingEdges}
        onCreateBatchEdges={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText('Contacto destino'), { target: { value: JUAN.id } });
    expect(
      screen.getByText('Todos los seleccionados ya tienen vínculo con Juan Pérez.'),
    ).toBeInTheDocument();
  });
});

describe('Batch relation undo and inferred sibling reconciliation', () => {
  it('reverts both manual batch edges and newly inferred sibling edges in a single Undo step', () => {
    const contacts = [JUAN, MATEO, SOFIA];
    const positions = {
      [JUAN.id]: { x: 200, y: 120 },
      [MATEO.id]: { x: 100, y: 320 },
      [SOFIA.id]: { x: 300, y: 320 },
    };
    const persistGraphToCloud = vi.fn();

    const hook = renderHook(() => {
      const state = useContactsGraphState();
      const [mobileTab, setMobileTab] = useState<MobileSheetTab>('map');
      const isMobileViewportRef = useRef(false);
      const linkedContactIdsRef = useRef(new Set<string>());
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
        persistGraphToCloud,
      });

      return { state, history, mobileTab };
    });

    act(() => {
      hook.result.current.state.setContacts(contacts);
      hook.result.current.state.setEdges([]);
      hook.result.current.state.setPositions(positions);
      hook.result.current.state.setSelectedContactId(MATEO.id);
    });

    act(() => {
      hook.result.current.history.handleCreateBatchEdges([
        { fromId: MATEO.id, toId: JUAN.id, fromLabel: 'father', toLabel: 'child' },
        { fromId: SOFIA.id, toId: JUAN.id, fromLabel: 'father', toLabel: 'child' },
      ]);
    });

    // 2 manual parent-child edges + 1 inferred sibling edge between Mateo and Sofía
    expect(hook.result.current.state.edges).toHaveLength(3);
    expect(
      hook.result.current.state.edges.some((edge) => edge.origin === 'inferred'),
    ).toBe(true);

    act(() => {
      hook.result.current.history.toast?.onUndo?.();
    });

    expect(hook.result.current.state.edges).toHaveLength(0);
    expect(
      hook.result.current.state.contacts.every((contact) => contact.relations.length === 0),
    ).toBe(true);
    expect(persistGraphToCloud).toHaveBeenCalledTimes(2);
  });
});

describe('Canvas selection bar Limpiar interaction with open batch popover', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetGoogleSessionForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('closes the batch popover when Limpiar is clicked and clears multi-selection', async () => {
    const repository = new InMemoryGraphRepository();
    const contacts = [JUAN, MATEO, SOFIA];
    const siblingEdge: RelationshipEdge = {
      id: 'edge-mateo-sofia',
      fromId: MATEO.id,
      toId: SOFIA.id,
      fromLabel: 'sister',
      toLabel: 'brother',
    };
    const friendEdge: RelationshipEdge = {
      id: 'edge-juan-mateo',
      fromId: JUAN.id,
      toId: MATEO.id,
      fromLabel: 'friend',
      toLabel: 'friend',
    };
    await repository.save('uid-clear', {
      ...createEmptyStoredGraph('2026-12-25T16:00:00.000Z'),
      contacts,
      edges: [siblingEdge, friendEdge],
      positions: {
        [JUAN.id]: { x: 240, y: 140 },
        [MATEO.id]: { x: 140, y: 360 },
        [SOFIA.id]: { x: 370, y: 360 },
      },
      socialLinks: {},
    });

    const signedInUser: AuthUser = {
      uid: 'uid-clear',
      displayName: 'Ariel',
      email: 'ariel@example.com',
      photoURL: null,
    };
    const authService: AuthService = {
      signInWithGoogle: vi.fn(async () => ({ user: signedInUser, accessToken: null })),
      signOut: vi.fn(async () => {}),
      onAuthStateChanged(callback) {
        callback(signedInUser);
        return () => {};
      },
    };

    render(<App cloudOptions={{ authService, graphRepository: repository }} />);
    await waitFor(() => {
      expect(screen.getByText('3 contactos')).toBeInTheDocument();
    });

    const canvas = screen.getByRole('main');
    fireEvent.click(within(canvas).getByRole('button', { name: /^Mateo Pérez/i }));
    fireEvent.click(within(canvas).getByRole('button', { name: /^Sofía Pérez/i }), {
      metaKey: true,
    });

    fireEvent.click(screen.getByRole('button', { name: 'Asignar vínculo' }));
    expect(screen.getByRole('dialog', { name: 'Asignar vínculo en lote' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Limpiar' }));
    expect(
      screen.queryByRole('dialog', { name: 'Asignar vínculo en lote' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText('2 seleccionadas')).not.toBeInTheDocument();
  });
});
