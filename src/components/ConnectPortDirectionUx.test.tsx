import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Contact, RelationshipEdge } from '../core';
import { CanvasNodesLayer } from './canvas/CanvasNodesLayer';
import { EdgeEditPopover } from './EdgeEditPopover';
import { RelationshipPopover } from './RelationshipPopover';
import { TreeCanvas } from './TreeCanvas';

const ROBERTO: Contact = {
  id: 'contact-roberto',
  givenName: 'Roberto',
  familyName: 'Gómez',
  nickname: '',
  gender: 'male',
  organizationName: '',
  jobTitle: 'Arquitecto',
  birthday: '',
  phones: [],
  emails: [],
  notes: '',
  relations: [],
  containerName: 'Apple vCard',
  photoUrl: null,
  photoBase64: null,
  photoRemoved: false,
};

const NOELIA: Contact = {
  id: 'contact-noelia',
  givenName: 'Noelia',
  familyName: 'Gómez',
  nickname: '',
  gender: 'female',
  organizationName: '',
  jobTitle: 'Diseñadora',
  birthday: '',
  phones: [],
  emails: [],
  notes: '',
  relations: [],
  containerName: 'Apple vCard',
  photoUrl: null,
  photoBase64: null,
  photoRemoved: false,
};

describe('Issue #31: connect port icon, directional relationship popovers, and concise pending subtitle', () => {
  it('renders a centered SVG icon inside the connect port with tooltip and concise Sin sincronizar subtitle', () => {
    render(
      <CanvasNodesLayer
        visibleContacts={[ROBERTO]}
        positions={{ [ROBERTO.id]: { x: 200, y: 200 } }}
        selectedContactId={ROBERTO.id}
        multiSelectedIds={new Set()}
        matchingIds={null}
        pendingContactIds={new Set([ROBERTO.id])}
        trayDropTargetId={null}
        connectingFromId={null}
        draggingNodeIds={new Set()}
        wireDrag={null}
        onCardDragOver={vi.fn()}
        onCardDragLeave={vi.fn()}
        onCardDrop={vi.fn()}
        onNodePointerDown={vi.fn()}
        onNodeClick={vi.fn()}
        onPortPointerDown={vi.fn()}
        onPortClick={vi.fn()}
      />,
    );

    const portButton = screen.getByRole('button', {
      name: 'Conectar a Roberto Gómez con otro contacto',
    });
    expect(portButton.querySelector('svg')).not.toBeNull();
    expect(portButton.textContent?.trim()).toBe('');
    expect(portButton).toHaveAttribute('title', 'Vincular con otro contacto');
    expect(screen.getByRole('tooltip', { hidden: true })).toHaveTextContent(
      'Vincular con otro contacto',
    );

    expect(screen.getByText('Sin sincronizar')).toBeInTheDocument();
    expect(screen.queryByText('Pendiente de sincronizar')).not.toBeInTheDocument();
  });

  it('shows the inline connection hint banner when selecting a target card on the canvas', () => {
    const contactsById = new Map<string, Contact>([
      [ROBERTO.id, ROBERTO],
      [NOELIA.id, NOELIA],
    ]);

    render(
      <TreeCanvas
        visibleContacts={[ROBERTO, NOELIA]}
        allContactsById={contactsById}
        edges={[]}
        positions={{
          [ROBERTO.id]: { x: 200, y: 200 },
          [NOELIA.id]: { x: 460, y: 200 },
        }}
        layoutMode="graph"
        coupleBranchesEnabled
        selectedContactId={ROBERTO.id}
        matchingIds={null}
        draggingTrayContactId={null}
        activeEdgeEditId={null}
        focusRequest={null}
        datasetNonce={0}
        totalContactCount={2}
        onSelectContact={vi.fn()}
        onMoveNode={vi.fn()}
        onCreateEdge={vi.fn()}
        onUpdateEdge={vi.fn()}
        onInvertEdge={vi.fn()}
        onDeleteEdge={vi.fn()}
        onDropTrayContactOnCanvas={vi.fn()}
        onDropTrayContactOnCard={vi.fn()}
        onRequestEdgeEdit={vi.fn()}
      />,
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Conectar a Roberto Gómez con otro contacto' }),
    );
    expect(
      screen.getByText('Elegí otra tarjeta para vincular con Roberto Gómez'),
    ).toBeInTheDocument();
  });

  it.each([
    { preset: 'Padre', expectedFromLabel: 'child', expectedToLabel: 'father' },
    { preset: 'Madre', expectedFromLabel: 'child', expectedToLabel: 'mother' },
    { preset: 'Hijo', expectedFromLabel: 'father', expectedToLabel: 'Hijo' },
    { preset: 'Hija', expectedFromLabel: 'mother', expectedToLabel: 'Hija' },
    { preset: 'Cónyuge', expectedFromLabel: 'spouse', expectedToLabel: 'spouse' },
  ])(
    'creates the exact directional edge when selecting $preset in RelationshipPopover',
    ({ preset, expectedFromLabel, expectedToLabel }) => {
      const onCreateRelation = vi.fn();

      render(
        <RelationshipPopover
          fromContact={ROBERTO}
          toContact={NOELIA}
          anchorX={120}
          anchorY={120}
          onCreateRelation={onCreateRelation}
          onClose={vi.fn()}
        />,
      );

      const dialog = screen.getByRole('dialog', { name: 'Nuevo vínculo' });
      expect(within(dialog).getByText('Roberto Gómez es … de Noelia Gómez')).toBeInTheDocument();

      fireEvent.click(within(dialog).getByRole('button', { name: preset }));
      expect(onCreateRelation).toHaveBeenCalledWith(expectedFromLabel, expectedToLabel);
    },
  );

  it('swaps direction and resulting edge labels when clicking Invertir in RelationshipPopover', () => {
    const onCreateRelation = vi.fn();

    render(
      <RelationshipPopover
        fromContact={ROBERTO}
        toContact={NOELIA}
        anchorX={120}
        anchorY={120}
        onCreateRelation={onCreateRelation}
        onClose={vi.fn()}
      />,
    );

    const dialog = screen.getByRole('dialog', { name: 'Nuevo vínculo' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Invertir' }));

    expect(within(dialog).getByText('Noelia Gómez es … de Roberto Gómez')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Padre' }));
    expect(onCreateRelation).toHaveBeenCalledWith('father', 'child');
  });

  it('uses explicit directional wording in EdgeEditPopover and updates edge in matching direction', () => {
    const onUpdateEdge = vi.fn();
    const edge: RelationshipEdge = {
      id: 'edge-1',
      fromId: ROBERTO.id,
      toId: NOELIA.id,
      fromLabel: 'Hija',
      toLabel: 'father',
    };

    render(
      <EdgeEditPopover
        edge={edge}
        fromContact={ROBERTO}
        toContact={NOELIA}
        anchorX={120}
        anchorY={120}
        onUpdateEdge={onUpdateEdge}
        onInvertEdge={vi.fn()}
        onDeleteEdge={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const dialog = screen.getByRole('dialog', { name: 'Editar vínculo' });
    expect(
      within(dialog).getByText('Roberto Gómez es Padre de Noelia Gómez'),
    ).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Tipo de vínculo')).toHaveValue('father');

    fireEvent.change(within(dialog).getByLabelText('Tipo de vínculo'), {
      target: { value: 'manager' },
    });
    expect(onUpdateEdge).toHaveBeenCalledWith('edge-1', 'assistant', 'manager', {
      resolveGender: true,
    });
  });
});
