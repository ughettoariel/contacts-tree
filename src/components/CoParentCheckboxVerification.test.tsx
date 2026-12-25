import { act, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { useRef, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  buildHomonymLabelsById,
  findEligibleCoParentPartners,
  type Contact,
  type RelationshipEdge,
} from '../core';
import { useContactsGraphState } from '../hooks/useContactsGraphState';
import { useGraphUndoHistory } from '../hooks/useGraphUndoHistory';
import { ConnectionsTab } from './inspector/ConnectionsTab';
import { MobileQuickConnectSheet } from './mobile/MobileQuickConnectSheet';
import type { MobileSheetTab } from './MobileTabBar';
import { RelationshipPopover } from './RelationshipPopover';

function makeContact(
  id: string,
  givenName: string,
  familyName: string,
  gender?: Contact['gender'],
  organizationName = '',
): Contact {
  return {
    id,
    containerName: 'Apple vCard',
    givenName,
    familyName,
    nickname: '',
    organizationName,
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

const ANA = makeContact('ana', 'Ana', 'García', 'female');
const CARLOS = makeContact('carlos', 'Carlos', 'García', 'male', 'Acme');
const CARLOS_HOMONYM = makeContact('carlos-2', 'Carlos', 'García', 'male', 'Studio');
const LUCIA = makeContact('lucia', 'Lucía', 'Pérez', 'female');
const MATEO = makeContact('mateo', 'Mateo', 'García', 'male');
const SOFIA = makeContact('sofia', 'Sofía', 'López', 'female');

const BASE_CONTACTS = [ANA, CARLOS, LUCIA, MATEO, SOFIA];
const BASE_CONTACTS_BY_ID = new Map(BASE_CONTACTS.map((contact) => [contact.id, contact]));

const ANA_CARLOS_SPOUSE: RelationshipEdge = {
  id: 'edge-ana-carlos',
  fromId: ANA.id,
  toId: CARLOS.id,
  fromLabel: 'spouse',
  toLabel: 'spouse',
};

const ANA_LUCIA_PARTNER: RelationshipEdge = {
  id: 'edge-ana-lucia',
  fromId: ANA.id,
  toId: LUCIA.id,
  fromLabel: 'partner',
  toLabel: 'partner',
};

const MATEO_SOFIA_PARTNER: RelationshipEdge = {
  id: 'edge-mateo-sofia',
  fromId: MATEO.id,
  toId: SOFIA.id,
  fromLabel: 'partner',
  toLabel: 'partner',
};

describe('Co-parent verification edge cases', () => {
  it('recomputes co-parent candidates and resets unticked state when inverting direction in RelationshipPopover after selecting a preset', () => {
    const onCreateRelation = vi.fn();

    render(
      <RelationshipPopover
        fromContact={MATEO}
        toContact={ANA}
        allContactsById={BASE_CONTACTS_BY_ID}
        edges={[ANA_CARLOS_SPOUSE, MATEO_SOFIA_PARTNER]}
        anchorX={100}
        anchorY={100}
        onCreateRelation={onCreateRelation}
        onClose={vi.fn()}
      />,
    );

    const dialog = screen.getByRole('dialog', { name: 'Nuevo vínculo' });
    // Before inverting: "Mateo es Madre de Ana" -> rawFromLabel = 'child' -> parent is Mateo -> partner is Sofía
    fireEvent.click(within(dialog).getByRole('button', { name: 'Madre' }));
    const sofiaCheckbox = within(dialog).getByRole('checkbox', {
      name: 'También vincular con Sofía López',
    });
    expect(sofiaCheckbox).toBeChecked();
    fireEvent.click(sofiaCheckbox);
    expect(sofiaCheckbox).not.toBeChecked();

    // Invert after preset selection: "Ana es Madre de Mateo" -> rawFromLabel = 'mother' -> parent is Ana -> partner is Carlos (checked by default)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Invertir' }));
    expect(
      within(dialog).queryByRole('checkbox', { name: 'También vincular con Sofía López' }),
    ).not.toBeInTheDocument();
    const carlosCheckbox = within(dialog).getByRole('checkbox', {
      name: 'También vincular con Carlos García',
    });
    expect(carlosCheckbox).toBeChecked();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Crear vínculo' }));
    expect(onCreateRelation).toHaveBeenCalledWith('mother', 'child', {
      additionalEdges: [
        {
          fromId: 'carlos',
          toId: 'mateo',
          fromLabel: 'Hijo',
          toLabel: 'father',
        },
      ],
    });
  });

  it('allows confirming RelationshipPopover when inverting clears the co-parent list to empty', () => {
    const onCreateRelation = vi.fn();

    render(
      <RelationshipPopover
        fromContact={MATEO}
        toContact={ANA}
        allContactsById={BASE_CONTACTS_BY_ID}
        edges={[ANA_CARLOS_SPOUSE]}
        anchorX={100}
        anchorY={100}
        onCreateRelation={onCreateRelation}
        onClose={vi.fn()}
      />,
    );

    const dialog = screen.getByRole('dialog', { name: 'Nuevo vínculo' });
    // Before inverting: "Mateo es Hijo de Ana" -> rawFromLabel = 'father' -> parent is Ana -> partner is Carlos
    fireEvent.click(within(dialog).getByRole('button', { name: 'Hijo' }));
    expect(
      within(dialog).getByRole('checkbox', { name: 'También vincular con Carlos García' }),
    ).toBeChecked();

    // Invert: "Ana es Hijo de Mateo" -> rawFromLabel = 'Hijo' -> parent is Mateo (no partners)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Invertir' }));
    expect(within(dialog).queryByRole('checkbox')).not.toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Crear vínculo' }));
    expect(onCreateRelation).toHaveBeenCalledWith('Hijo', 'father');
  });

  it('shows co-parent checkboxes for custom parent/child labels in ConnectionsTab, RelationshipPopover, and MobileQuickConnectSheet', () => {
    const onInspectorCreate = vi.fn();
    const { unmount: unmountConnections } = render(
      <ConnectionsTab
        fieldIdPrefix="custom-inspector"
        selectedContact={ANA}
        fullName="Ana García"
        allContacts={BASE_CONTACTS}
        allContactsById={BASE_CONTACTS_BY_ID}
        edges={[ANA_CARLOS_SPOUSE]}
        socialLinks={[]}
        isMobileLayout={false}
        onSelectContact={vi.fn()}
        onCreateEdge={onInspectorCreate}
        onDeleteEdge={vi.fn()}
        onEditEdge={vi.fn()}
        onRemoveSocialLink={vi.fn()}
        onOpenSocialImporter={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '+ Nuevo' }));
    fireEvent.change(screen.getByLabelText('Contacto'), { target: { value: MATEO.id } });
    fireEvent.change(screen.getByLabelText('Tipo de vínculo'), { target: { value: '__custom__' } });
    fireEvent.change(screen.getByLabelText(/Etiqueta en Ana/i), { target: { value: 'Hijo' } });
    expect(
      screen.getByRole('checkbox', { name: 'También vincular con Carlos García' }),
    ).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Crear vínculo' }));
    expect(onInspectorCreate).toHaveBeenCalledWith('ana', 'mateo', 'Hijo', 'father', {
      additionalEdges: [
        {
          fromId: 'carlos',
          toId: 'mateo',
          fromLabel: 'Hijo',
          toLabel: 'father',
        },
      ],
    });
    unmountConnections();

    const onPopoverCreate = vi.fn();
    const { unmount: unmountPopover } = render(
      <RelationshipPopover
        fromContact={ANA}
        toContact={MATEO}
        allContactsById={BASE_CONTACTS_BY_ID}
        edges={[ANA_CARLOS_SPOUSE]}
        anchorX={80}
        anchorY={80}
        onCreateRelation={onPopoverCreate}
        onClose={vi.fn()}
      />,
    );

    const dialog = screen.getByRole('dialog', { name: 'Nuevo vínculo' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Etiqueta personalizada' }));
    fireEvent.change(within(dialog).getByLabelText(/En Ana/i), { target: { value: 'son' } });
    const popoverCheckbox = within(dialog).getByRole('checkbox', {
      name: 'También vincular con Carlos García',
    });
    expect(popoverCheckbox).toBeChecked();
    fireEvent.click(popoverCheckbox);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Crear vínculo' }));
    expect(onPopoverCreate).toHaveBeenCalledWith('son', 'father');
    unmountPopover();

    const onMobileCreate = vi.fn();
    render(
      <MobileQuickConnectSheet
        isOpen
        sourceContact={SOFIA}
        allContacts={BASE_CONTACTS}
        edges={[ANA_CARLOS_SPOUSE]}
        onCreateEdge={onMobileCreate}
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Ana García/ }));
    fireEvent.click(screen.getByRole('button', { name: '+ Etiqueta personalizada' }));
    fireEvent.change(screen.getByLabelText(/En Sofía/i), { target: { value: 'Madre' } });
    expect(
      screen.getByRole('checkbox', { name: 'También vincular con Carlos García' }),
    ).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Crear vínculo' }));
    expect(onMobileCreate).toHaveBeenCalledWith('sofia', 'ana', 'Madre', 'child', {
      additionalEdges: [
        {
          fromId: 'carlos',
          toId: 'sofia',
          fromLabel: 'Hija',
          toLabel: 'father',
        },
      ],
    });
  });

  it('supports multiple partners and homonym disambiguation labels across RelationshipPopover and MobileQuickConnectSheet', () => {
    const homonymContacts = [ANA, CARLOS, CARLOS_HOMONYM, LUCIA, MATEO];
    const homonymContactsById = new Map(homonymContacts.map((contact) => [contact.id, contact]));
    const homonymLabelsById = buildHomonymLabelsById(homonymContacts);

    const onPopoverCreate = vi.fn();
    const { unmount: unmountPopover } = render(
      <RelationshipPopover
        fromContact={ANA}
        toContact={MATEO}
        allContactsById={homonymContactsById}
        edges={[ANA_CARLOS_SPOUSE, ANA_LUCIA_PARTNER]}
        homonymLabelsById={homonymLabelsById}
        anchorX={80}
        anchorY={80}
        onCreateRelation={onPopoverCreate}
        onClose={vi.fn()}
      />,
    );

    const dialog = screen.getByRole('dialog', { name: 'Nuevo vínculo' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Madre' }));

    const carlosCheckbox = within(dialog).getByRole('checkbox', {
      name: 'También vincular con Carlos García (Acme)',
    });
    const luciaCheckbox = within(dialog).getByRole('checkbox', {
      name: 'También vincular con Lucía Pérez',
    });
    expect(carlosCheckbox).toBeChecked();
    expect(luciaCheckbox).toBeChecked();

    fireEvent.click(luciaCheckbox);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Crear vínculo' }));
    expect(onPopoverCreate).toHaveBeenCalledWith('child', 'mother', {
      additionalEdges: [
        {
          fromId: 'carlos',
          toId: 'mateo',
          fromLabel: 'Hijo',
          toLabel: 'father',
        },
      ],
    });
    unmountPopover();

    const onMobileCreate = vi.fn();
    render(
      <MobileQuickConnectSheet
        isOpen
        sourceContact={ANA}
        allContacts={homonymContacts}
        edges={[ANA_CARLOS_SPOUSE, ANA_LUCIA_PARTNER]}
        homonymLabelsById={homonymLabelsById}
        onCreateEdge={onMobileCreate}
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Mateo García/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Hijo/a' }));
    expect(
      screen.getByRole('checkbox', { name: 'También vincular con Carlos García (Acme)' }),
    ).toBeChecked();
    expect(
      screen.getByRole('checkbox', { name: 'También vincular con Lucía Pérez' }),
    ).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Crear vínculo' }));

    expect(onMobileCreate).toHaveBeenCalledWith('ana', 'mateo', 'child', 'parent', {
      additionalEdges: [
        { fromId: 'carlos', toId: 'mateo', fromLabel: 'Hijo', toLabel: 'father' },
        { fromId: 'lucia', toId: 'mateo', fromLabel: 'Hijo', toLabel: 'mother' },
      ],
    });
  });

  it('prompts for gender across primary and co-parent edges, updates both edges, and reverts edges/inferred siblings/positions in one Undo step', () => {
    const anaNoGender = makeContact('ana', 'Ana', 'García');
    const carlosNoGender = makeContact('carlos', 'Carlos', 'García');
    const mateoNoGender = makeContact('mateo', 'Mateo', 'García');
    const existingSibling = makeContact('sofia', 'Sofía', 'García', 'female');
    const contacts = [anaNoGender, carlosNoGender, mateoNoGender, existingSibling];
    const initialEdges: RelationshipEdge[] = [
      { id: 'e-spouse', fromId: 'ana', toId: 'carlos', fromLabel: 'spouse', toLabel: 'spouse' },
      { id: 'e-sofia-ana', fromId: 'ana', toId: 'sofia', fromLabel: 'Hija', toLabel: 'mother' },
    ];
    const initialPositions = {
      ana: { x: 100, y: 100 },
      carlos: { x: 300, y: 100 },
      sofia: { x: 200, y: 300 },
    };

    const persistGraphToCloud = vi.fn();
    const requestFocusOnContact = vi.fn();

    const hook = renderHook(() => {
      const state = useContactsGraphState();
      const [, setMobileTab] = useState<MobileSheetTab>('map');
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

      return { state, history };
    });

    act(() => {
      hook.result.current.state.setContacts(contacts);
      hook.result.current.state.setEdges(initialEdges);
      hook.result.current.state.setPositions(initialPositions);
      hook.result.current.state.setSelectedContactId('ana');
    });

    act(() => {
      hook.result.current.history.handleCreateEdge('ana', 'mateo', 'child', 'parent', {
        additionalEdges: [
          {
            fromId: 'carlos',
            toId: 'mateo',
            fromLabel: 'child',
            toLabel: 'parent',
          },
        ],
      });
    });

    // Positions assigned for mateo automatically
    expect(hook.result.current.state.positions.mateo).toBeDefined();
    // Both manual edges plus inferred sibling edge between sofia and mateo
    expect(
      hook.result.current.state.edges.some(
        (edge) =>
          edge.origin === 'inferred' &&
          ((edge.fromId === 'sofia' && edge.toId === 'mateo') ||
            (edge.fromId === 'mateo' && edge.toId === 'sofia')),
      ),
    ).toBe(true);

    // Gender prompt includes all 3 contacts with undefined gender and both created edgeIds
    const prompt = hook.result.current.history.pendingGenderPrompt;
    expect(prompt).not.toBeNull();
    expect(prompt?.edgeIds).toHaveLength(2);
    expect(prompt?.contacts.map((contact) => contact.id).sort()).toEqual([
      'ana',
      'carlos',
      'mateo',
    ]);

    act(() => {
      hook.result.current.history.handleApplyGenderSelections(
        { ana: 'female', carlos: 'male', mateo: 'male' },
        prompt?.edgeIds ?? prompt?.edgeId,
      );
    });

    expect(hook.result.current.history.pendingGenderPrompt).toBeNull();
    expect(
      hook.result.current.state.edges.find(
        (edge) => edge.fromId === 'ana' && edge.toId === 'mateo',
      ),
    ).toMatchObject({ fromLabel: 'Hijo', toLabel: 'mother' });
    expect(
      hook.result.current.state.edges.find(
        (edge) => edge.fromId === 'carlos' && edge.toId === 'mateo',
      ),
    ).toMatchObject({ fromLabel: 'Hijo', toLabel: 'father' });

    // Single-step Undo restores initial edges (no mateo edges, no inferred sibling edge) and initial positions
    act(() => {
      hook.result.current.history.toast?.onUndo?.();
    });

    expect(hook.result.current.state.edges).toEqual(initialEdges);
    expect(hook.result.current.state.positions).toEqual(initialPositions);
    expect(hook.result.current.state.positions.mateo).toBeUndefined();
    expect(
      hook.result.current.state.contacts
        .find((contact) => contact.id === 'ana')
        ?.relations.some((relation) => relation.linkedId === 'mateo'),
    ).toBe(false);
  });

  it('deduplicates duplicate partner edges and excludes partners with inferred edges to the child', () => {
    const duplicateAndInferredEdges: RelationshipEdge[] = [
      ANA_CARLOS_SPOUSE,
      {
        id: 'edge-ana-carlos-dup',
        fromId: CARLOS.id,
        toId: ANA.id,
        fromLabel: 'partner',
        toLabel: 'partner',
      },
      ANA_LUCIA_PARTNER,
      {
        id: 'edge-lucia-mateo-inferred',
        fromId: LUCIA.id,
        toId: MATEO.id,
        fromLabel: 'child',
        toLabel: 'mother',
        origin: 'inferred',
      },
    ];

    const candidates = findEligibleCoParentPartners(
      ANA.id,
      MATEO.id,
      'child',
      BASE_CONTACTS_BY_ID,
      duplicateAndInferredEdges,
    );
    expect(candidates.map((candidate) => candidate.partnerId)).toEqual(['carlos']);
  });
});
