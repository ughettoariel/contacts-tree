import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Contact, NodePositionMap, RelationshipEdge } from '../core';
import { EdgeEditPopover } from './EdgeEditPopover';
import { TreeCanvas } from './TreeCanvas';

function makeContact(
  id: string,
  givenName: string,
  familyName: string,
  gender: Contact['gender'],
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

const contacts: Contact[] = [
  makeContact('ana', 'Ana', 'Pérez', 'female'),
  makeContact('luis', 'Luis', 'Pérez', 'male'),
  makeContact('sofia', 'Sofía', 'Gómez', 'female'),
];

const positions: NodePositionMap = {
  ana: { x: 200, y: 200 },
  luis: { x: 480, y: 200 },
  sofia: { x: 340, y: 380 },
};

describe('Contradictory family edge canvas indicator and popover repair UX', () => {
  it('flags contradictory edges on the canvas and opens the Rioplatense conflict repair banner on click', () => {
    const contradictoryEdge: RelationshipEdge = {
      id: 'edge-conflict-1',
      fromId: 'ana',
      toId: 'luis',
      fromLabel: 'Cónyuge',
      toLabel: 'Madre',
    };
    const onRequestEdgeEdit = vi.fn();

    const { container } = render(
      <TreeCanvas
        visibleContacts={contacts.slice(0, 2)}
        allContactsById={new Map(contacts.map((contact) => [contact.id, contact]))}
        edges={[contradictoryEdge]}
        positions={positions}
        layoutMode="graph"
        coupleBranchesEnabled
        selectedContactId="ana"
        matchingIds={null}
        draggingTrayContactId={null}
        activeEdgeEditId={null}
        focusRequest={null}
        datasetNonce={1}
        totalContactCount={2}
        onSelectContact={vi.fn()}
        onMoveNode={vi.fn()}
        onCreateEdge={vi.fn()}
        onUpdateEdge={vi.fn()}
        onInvertEdge={vi.fn()}
        onDeleteEdge={vi.fn()}
        onDropTrayContactOnCanvas={vi.fn()}
        onDropTrayContactOnCard={vi.fn()}
        onRequestEdgeEdit={onRequestEdgeEdit}
      />,
    );

    const conflictPill = container.querySelector<HTMLButtonElement>(
      'button.edge-pill-btn[data-conflict="true"]',
    );
    expect(conflictPill).not.toBeNull();
    expect(conflictPill?.textContent).toContain('Cónyuge');
    expect(conflictPill?.textContent).toContain('Madre');

    const conflictGroup = container.querySelector('g.edge-group[data-conflict="true"]');
    expect(conflictGroup).not.toBeNull();

    // No phantom couple hub should be rendered for the contradictory edge.
    expect(container.querySelector('.couple-hub')).toBeNull();

    fireEvent.click(conflictPill!);
    expect(onRequestEdgeEdit).toHaveBeenCalledWith('edge-conflict-1');
  });

  it('offers one-click repair actions in EdgeEditPopover to adopt side A, adopt side B, or delete the edge', () => {
    const contradictoryEdge: RelationshipEdge = {
      id: 'edge-conflict-1',
      fromId: 'ana',
      toId: 'luis',
      fromLabel: 'Cónyuge',
      toLabel: 'Madre',
    };
    const onUpdateEdge = vi.fn();
    const onDeleteEdge = vi.fn();

    render(
      <EdgeEditPopover
        edge={contradictoryEdge}
        fromContact={contacts[0]}
        toContact={contacts[1]}
        anchorX={240}
        anchorY={180}
        onUpdateEdge={onUpdateEdge}
        onInvertEdge={vi.fn()}
        onDeleteEdge={onDeleteEdge}
        onClose={vi.fn()}
      />,
    );

    const banner = screen.getByRole('alert');
    expect(banner.textContent).toMatch(/contradictori/i);

    // Adopt side A (fromLabel = 'Cónyuge' -> Luis es Cónyuge de Ana, recomputed inverse = 'spouse')
    const adoptFromBtn = screen.getByRole('button', {
      name: /Dejar: Luis Pérez es Cónyuge de Ana Pérez/i,
    });
    fireEvent.click(adoptFromBtn);
    expect(onUpdateEdge).toHaveBeenCalledWith('edge-conflict-1', 'Cónyuge', 'spouse', {
      resolveGender: true,
    });
    expect(screen.queryByRole('alert')).toBeNull();

    // Render a fresh popover to test adopting side B (toLabel = 'Madre' -> Ana es Madre de Luis, recomputed inverse = 'child')
    onUpdateEdge.mockClear();
    const { unmount } = render(
      <EdgeEditPopover
        edge={contradictoryEdge}
        fromContact={contacts[0]}
        toContact={contacts[1]}
        anchorX={240}
        anchorY={180}
        onUpdateEdge={onUpdateEdge}
        onInvertEdge={vi.fn()}
        onDeleteEdge={onDeleteEdge}
        onClose={vi.fn()}
      />,
    );

    const adoptToBtn = screen.getByRole('button', {
      name: /Dejar: Ana Pérez es Madre de Luis Pérez/i,
    });
    fireEvent.click(adoptToBtn);
    expect(onUpdateEdge).toHaveBeenCalledWith('edge-conflict-1', 'child', 'Madre', {
      resolveGender: true,
    });
    unmount();

    // Render a fresh popover to test the delete action inside the conflict banner
    render(
      <EdgeEditPopover
        edge={contradictoryEdge}
        fromContact={contacts[0]}
        toContact={contacts[1]}
        anchorX={240}
        anchorY={180}
        onUpdateEdge={onUpdateEdge}
        onInvertEdge={vi.fn()}
        onDeleteEdge={onDeleteEdge}
        onClose={vi.fn()}
      />,
    );

    const deleteButton = screen.getByRole('button', { name: /Eliminar vínculo/i });
    fireEvent.click(deleteButton);
    expect(onDeleteEdge).toHaveBeenCalledWith('edge-conflict-1');
  });

  it('does not show the conflict repair banner for valid family edges', () => {
    const validEdge: RelationshipEdge = {
      id: 'edge-valid-1',
      fromId: 'ana',
      toId: 'luis',
      fromLabel: 'Hijo',
      toLabel: 'mother',
    };

    render(
      <EdgeEditPopover
        edge={validEdge}
        fromContact={contacts[0]}
        toContact={contacts[1]}
        anchorX={240}
        anchorY={180}
        onUpdateEdge={vi.fn()}
        onInvertEdge={vi.fn()}
        onDeleteEdge={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.queryByRole('alert')).toBeNull();
  });
});
