import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Contact, RelationshipEdge } from '../core';
import { ConnectionsTab } from './inspector/ConnectionsTab';
import { MobileQuickConnectSheet } from './mobile/MobileQuickConnectSheet';
import { RelationshipPopover } from './RelationshipPopover';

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

const ANA = makeContact('ana', 'Ana', 'García', 'female');
const CARLOS = makeContact('carlos', 'Carlos', 'García', 'male');
const LUCIA = makeContact('lucia', 'Lucía', 'Pérez', 'female');
const MATEO = makeContact('mateo', 'Mateo', 'García', 'male');
const SOFIA = makeContact('sofia', 'Sofía', 'García', 'female');
const ALL_CONTACTS = [ANA, CARLOS, LUCIA, MATEO, SOFIA];
const ALL_CONTACTS_BY_ID = new Map(ALL_CONTACTS.map((contact) => [contact.id, contact]));

const SPOUSE_EDGE: RelationshipEdge = {
  id: 'edge-ana-carlos',
  fromId: ANA.id,
  toId: CARLOS.id,
  fromLabel: 'spouse',
  toLabel: 'spouse',
};

describe('Co-parent partner checkbox in ConnectionsTab', () => {
  it('shows a checked-by-default partner checkbox for Hijo/a and creates both links when checked', () => {
    const onCreateEdge = vi.fn();

    render(
      <ConnectionsTab
        fieldIdPrefix="test-inspector"
        selectedContact={ANA}
        fullName="Ana García"
        allContacts={ALL_CONTACTS}
        allContactsById={ALL_CONTACTS_BY_ID}
        edges={[SPOUSE_EDGE]}
        socialLinks={[]}
        isMobileLayout={false}
        onSelectContact={vi.fn()}
        onCreateEdge={onCreateEdge}
        onDeleteEdge={vi.fn()}
        onEditEdge={vi.fn()}
        onRemoveSocialLink={vi.fn()}
        onOpenSocialImporter={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '+ Nuevo' }));
    fireEvent.change(screen.getByLabelText('Contacto'), { target: { value: MATEO.id } });
    fireEvent.change(screen.getByLabelText('Tipo de vínculo'), { target: { value: 'child' } });

    const checkbox = screen.getByRole('checkbox', {
      name: 'También vincular con Carlos García',
    });
    expect(checkbox).toBeChecked();

    fireEvent.click(screen.getByRole('button', { name: 'Crear vínculo' }));

    expect(onCreateEdge).toHaveBeenCalledTimes(1);
    expect(onCreateEdge).toHaveBeenCalledWith('ana', 'mateo', 'child', 'parent', {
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

  it('creates only the primary link when the user unticks the partner checkbox (blended family opt-out)', () => {
    const onCreateEdge = vi.fn();

    render(
      <ConnectionsTab
        fieldIdPrefix="test-inspector"
        selectedContact={ANA}
        fullName="Ana García"
        allContacts={ALL_CONTACTS}
        allContactsById={ALL_CONTACTS_BY_ID}
        edges={[SPOUSE_EDGE]}
        socialLinks={[]}
        isMobileLayout={false}
        onSelectContact={vi.fn()}
        onCreateEdge={onCreateEdge}
        onDeleteEdge={vi.fn()}
        onEditEdge={vi.fn()}
        onRemoveSocialLink={vi.fn()}
        onOpenSocialImporter={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '+ Nuevo' }));
    fireEvent.change(screen.getByLabelText('Contacto'), { target: { value: MATEO.id } });
    fireEvent.change(screen.getByLabelText('Tipo de vínculo'), { target: { value: 'child' } });

    const checkbox = screen.getByRole('checkbox', {
      name: 'También vincular con Carlos García',
    });
    fireEvent.click(checkbox);
    expect(checkbox).not.toBeChecked();

    fireEvent.click(screen.getByRole('button', { name: 'Crear vínculo' }));

    expect(onCreateEdge).toHaveBeenCalledTimes(1);
    expect(onCreateEdge).toHaveBeenCalledWith('ana', 'mateo', 'child', 'parent');
  });

  it('works in the reverse direction (Padre/Madre from child) and supports multiple partners', () => {
    const onCreateEdge = vi.fn();
    const secondPartnerEdge: RelationshipEdge = {
      id: 'edge-ana-lucia',
      fromId: ANA.id,
      toId: LUCIA.id,
      fromLabel: 'partner',
      toLabel: 'partner',
    };

    render(
      <ConnectionsTab
        fieldIdPrefix="test-inspector"
        selectedContact={SOFIA}
        fullName="Sofía García"
        allContacts={ALL_CONTACTS}
        allContactsById={ALL_CONTACTS_BY_ID}
        edges={[SPOUSE_EDGE, secondPartnerEdge]}
        socialLinks={[]}
        isMobileLayout={false}
        onSelectContact={vi.fn()}
        onCreateEdge={onCreateEdge}
        onDeleteEdge={vi.fn()}
        onEditEdge={vi.fn()}
        onRemoveSocialLink={vi.fn()}
        onOpenSocialImporter={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '+ Nuevo' }));
    fireEvent.change(screen.getByLabelText('Contacto'), { target: { value: ANA.id } });
    fireEvent.change(screen.getByLabelText('Tipo de vínculo'), { target: { value: 'mother' } });

    const carlosCheckbox = screen.getByRole('checkbox', {
      name: 'También vincular con Carlos García',
    });
    const luciaCheckbox = screen.getByRole('checkbox', {
      name: 'También vincular con Lucía Pérez',
    });
    expect(carlosCheckbox).toBeChecked();
    expect(luciaCheckbox).toBeChecked();

    fireEvent.click(luciaCheckbox);
    fireEvent.click(screen.getByRole('button', { name: 'Crear vínculo' }));

    expect(onCreateEdge).toHaveBeenCalledWith('sofia', 'ana', 'mother', 'child', {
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

  it('hides the checkbox when the partner already has an edge with the child or has a contradictory partner edge', () => {
    const existingChildEdge: RelationshipEdge = {
      id: 'edge-carlos-mateo',
      fromId: CARLOS.id,
      toId: MATEO.id,
      fromLabel: 'Hijo',
      toLabel: 'father',
    };
    const contradictoryPartnerEdge: RelationshipEdge = {
      id: 'edge-ana-lucia-bad',
      fromId: ANA.id,
      toId: LUCIA.id,
      fromLabel: 'partner',
      toLabel: 'sister',
    };

    render(
      <ConnectionsTab
        fieldIdPrefix="test-inspector"
        selectedContact={ANA}
        fullName="Ana García"
        allContacts={ALL_CONTACTS}
        allContactsById={ALL_CONTACTS_BY_ID}
        edges={[SPOUSE_EDGE, existingChildEdge, contradictoryPartnerEdge]}
        socialLinks={[]}
        isMobileLayout={false}
        onSelectContact={vi.fn()}
        onCreateEdge={vi.fn()}
        onDeleteEdge={vi.fn()}
        onEditEdge={vi.fn()}
        onRemoveSocialLink={vi.fn()}
        onOpenSocialImporter={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '+ Nuevo' }));
    fireEvent.change(screen.getByLabelText('Contacto'), { target: { value: MATEO.id } });
    fireEvent.change(screen.getByLabelText('Tipo de vínculo'), { target: { value: 'child' } });

    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });
});

describe('Co-parent partner checkbox in RelationshipPopover (TreeCanvas)', () => {
  it('shows checked-by-default co-parent checkbox on parent-child preset and creates both links on confirm', () => {
    const onCreateRelation = vi.fn();

    render(
      <RelationshipPopover
        fromContact={ANA}
        toContact={MATEO}
        allContactsById={ALL_CONTACTS_BY_ID}
        edges={[SPOUSE_EDGE]}
        anchorX={120}
        anchorY={120}
        onCreateRelation={onCreateRelation}
        onClose={vi.fn()}
      />,
    );

    const dialog = screen.getByRole('dialog', { name: 'Nuevo vínculo' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Madre' }));

    expect(onCreateRelation).not.toHaveBeenCalled();
    const checkbox = within(dialog).getByRole('checkbox', {
      name: 'También vincular con Carlos García',
    });
    expect(checkbox).toBeChecked();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Crear vínculo' }));
    expect(onCreateRelation).toHaveBeenCalledWith('child', 'mother', {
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

  it('creates only the primary link when unticked in RelationshipPopover and works for Hijo/a direction', () => {
    const onCreateRelation = vi.fn();

    render(
      <RelationshipPopover
        fromContact={MATEO}
        toContact={ANA}
        allContactsById={ALL_CONTACTS_BY_ID}
        edges={[SPOUSE_EDGE]}
        anchorX={120}
        anchorY={120}
        onCreateRelation={onCreateRelation}
        onClose={vi.fn()}
      />,
    );

    const dialog = screen.getByRole('dialog', { name: 'Nuevo vínculo' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Hijo' }));

    const checkbox = within(dialog).getByRole('checkbox', {
      name: 'También vincular con Carlos García',
    });
    expect(checkbox).toBeChecked();

    fireEvent.click(checkbox);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Crear vínculo' }));
    expect(onCreateRelation).toHaveBeenCalledWith('father', 'Hijo');
  });
});

describe('Co-parent partner checkbox in MobileQuickConnectSheet', () => {
  it('shows checked-by-default co-parent checkbox for Hijo/a and creates both links when confirmed', () => {
    const onCreateEdge = vi.fn();
    const onClose = vi.fn();

    render(
      <MobileQuickConnectSheet
        isOpen
        sourceContact={ANA}
        allContacts={ALL_CONTACTS}
        edges={[SPOUSE_EDGE]}
        onCreateEdge={onCreateEdge}
        onClose={onClose}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Mateo García/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Hijo/a' }));

    expect(onCreateEdge).not.toHaveBeenCalled();
    const checkbox = screen.getByRole('checkbox', {
      name: 'También vincular con Carlos García',
    });
    expect(checkbox).toBeChecked();

    fireEvent.click(screen.getByRole('button', { name: 'Crear vínculo' }));
    expect(onCreateEdge).toHaveBeenCalledWith('ana', 'mateo', 'child', 'parent', {
      additionalEdges: [
        {
          fromId: 'carlos',
          toId: 'mateo',
          fromLabel: 'Hijo',
          toLabel: 'father',
        },
      ],
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('supports blended-family opt-out and reverse Padre/Madre direction in MobileQuickConnectSheet', () => {
    const onCreateEdge = vi.fn();
    const onClose = vi.fn();

    render(
      <MobileQuickConnectSheet
        isOpen
        sourceContact={SOFIA}
        allContacts={ALL_CONTACTS}
        edges={[SPOUSE_EDGE]}
        onCreateEdge={onCreateEdge}
        onClose={onClose}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Ana García/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Madre' }));

    const checkbox = screen.getByRole('checkbox', {
      name: 'También vincular con Carlos García',
    });
    expect(checkbox).toBeChecked();

    fireEvent.click(checkbox);
    fireEvent.click(screen.getByRole('button', { name: 'Crear vínculo' }));

    expect(onCreateEdge).toHaveBeenCalledWith('sofia', 'ana', 'mother', 'child');
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
