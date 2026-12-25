import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyStoredGraph, InMemoryGraphRepository } from '../adapters';
import { App } from '../App';
import type { AuthService, AuthUser } from '../auth';
import { buildHomonymLabelsById, type Contact, type RelationshipEdge } from '../core';
import { resetGoogleSessionForTests } from '../integrations/googleContacts';
import { BatchRelationPopover } from './BatchRelationPopover';

function makeContact(
  id: string,
  givenName: string,
  familyName: string,
  gender: Contact['gender'],
  overrides: Partial<Contact> = {},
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
    ...overrides,
  };
}

const JUAN = makeContact('juan', 'Juan', 'Pérez', 'male', { organizationName: 'Estudio Sur' });
const JUAN_HOMONYM = makeContact('juan-2', 'Juan', 'Pérez', 'male', {
  organizationName: 'Club Norte',
});
const ANA = makeContact('ana', 'Ana', 'García', 'female');
const MATEO = makeContact('mateo', 'Mateo', 'Pérez', 'male');
const SOFIA = makeContact('sofia', 'Sofía', 'Pérez', 'female');
const LUCAS = makeContact('lucas', 'Lucas', 'Pérez', 'male');

const SPOUSE_EDGE: RelationshipEdge = {
  id: 'edge-juan-ana',
  fromId: JUAN.id,
  toId: ANA.id,
  fromLabel: 'spouse',
  toLabel: 'spouse',
};

describe('BatchRelationPopover', () => {
  it('excludes selected contacts, shows homonym labels, focuses relation picker on target select, and updates live direction preview', () => {
    const contacts = [JUAN, JUAN_HOMONYM, ANA, MATEO, SOFIA, LUCAS];
    const contactsById = new Map(contacts.map((contact) => [contact.id, contact]));
    const homonymLabelsById = buildHomonymLabelsById(contacts);
    const onCreateBatchEdges = vi.fn();
    const onClose = vi.fn();

    render(
      <BatchRelationPopover
        selectedIds={[MATEO.id, SOFIA.id, LUCAS.id]}
        allContactsById={contactsById}
        edges={[SPOUSE_EDGE]}
        homonymLabelsById={homonymLabelsById}
        onCreateBatchEdges={onCreateBatchEdges}
        onClose={onClose}
      />,
    );

    const targetSelect = screen.getByLabelText('Contacto destino');
    const relationSelect = screen.getByLabelText('Tipo de vínculo');
    const options = within(targetSelect).getAllByRole('option').map((option) => option.textContent);

    // Selected contacts must not appear as target options
    expect(options).not.toContain('Mateo Pérez');
    expect(options).not.toContain('Sofía Pérez');
    expect(options).not.toContain('Lucas Pérez');

    // Homonym differentiator labels appear for both Juan Pérez contacts
    expect(options).toContain('Juan Pérez (Estudio Sur)');
    expect(options).toContain('Juan Pérez (Club Norte)');

    // Choosing a target moves focus to the relation type picker
    fireEvent.change(targetSelect, { target: { value: JUAN.id } });
    expect(relationSelect).toHaveFocus();

    // Selecting Padre updates live direction preview and shows checked-by-default co-parent checkbox
    fireEvent.change(relationSelect, { target: { value: 'father' } });
    expect(
      screen.getByText('Para los 3 seleccionados, Juan Pérez (Estudio Sur) es su: Padre'),
    ).toBeInTheDocument();
    expect(screen.getByText('Se crearán 6 vínculos')).toBeInTheDocument();

    const coParentCheckbox = screen.getByRole('checkbox', {
      name: 'También vincular con Ana García',
    });
    expect(coParentCheckbox).toBeChecked();

    // Blended-family opt-out: unticking partner omits co-parent edges and updates count preview
    fireEvent.click(coParentCheckbox);
    expect(coParentCheckbox).not.toBeChecked();
    expect(screen.getByText('Se crearán 3 vínculos')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Asignar vínculos' }));

    expect(onCreateBatchEdges).toHaveBeenCalledTimes(1);
    expect(onCreateBatchEdges).toHaveBeenCalledWith([
      { fromId: MATEO.id, toId: JUAN.id, fromLabel: 'father', toLabel: 'child' },
      { fromId: SOFIA.id, toId: JUAN.id, fromLabel: 'father', toLabel: 'child' },
      { fromId: LUCAS.id, toId: JUAN.id, fromLabel: 'father', toLabel: 'child' },
    ]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('supports custom labels and previews custom direction', () => {
    const contacts = [JUAN, MATEO, SOFIA];
    const contactsById = new Map(contacts.map((contact) => [contact.id, contact]));
    const onCreateBatchEdges = vi.fn();

    render(
      <BatchRelationPopover
        selectedIds={[MATEO.id, SOFIA.id]}
        allContactsById={contactsById}
        edges={[]}
        onCreateBatchEdges={onCreateBatchEdges}
        onClose={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText('Contacto destino'), { target: { value: JUAN.id } });
    fireEvent.change(screen.getByLabelText('Tipo de vínculo'), { target: { value: '__custom__' } });
    fireEvent.change(screen.getByLabelText('Etiqueta del vínculo'), {
      target: { value: 'Padrino' },
    });
    fireEvent.change(screen.getByLabelText('Etiqueta inversa (opcional)'), {
      target: { value: 'Ahijado' },
    });

    expect(screen.getByText('Para los 2 seleccionados, Juan Pérez es su: Padrino')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Asignar vínculos' }));

    expect(onCreateBatchEdges).toHaveBeenCalledWith([
      { fromId: MATEO.id, toId: JUAN.id, fromLabel: 'Padrino', toLabel: 'Ahijado' },
      { fromId: SOFIA.id, toId: JUAN.id, fromLabel: 'Padrino', toLabel: 'Ahijado' },
    ]);
  });
});

describe('Canvas multi-select batch relation assignment end-to-end', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetGoogleSessionForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function renderBatchApp(initialEdges: RelationshipEdge[]) {
    const repository = new InMemoryGraphRepository();
    const contacts = [JUAN, ANA, MATEO, SOFIA, LUCAS];
    await repository.save('uid-batch', {
      ...createEmptyStoredGraph('2026-12-25T16:00:00.000Z'),
      contacts,
      edges: initialEdges,
      positions: {
        [JUAN.id]: { x: 240, y: 140 },
        [ANA.id]: { x: 500, y: 140 },
        [MATEO.id]: { x: 140, y: 360 },
        [SOFIA.id]: { x: 370, y: 360 },
        [LUCAS.id]: { x: 600, y: 360 },
      },
      socialLinks: {},
    });

    const signedInUser: AuthUser = {
      uid: 'uid-batch',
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
      expect(screen.getByText('5 contactos')).toBeInTheDocument();
    });

    const canvas = screen.getByRole('main');
    return { repository, canvas };
  }

  it('assigns 3 siblings to parent + spouse in one batch and reverts all 6 edges in one Undo step', async () => {
    // Seed sibling edges so Mateo, Sofía, and Lucas are visible on the canvas alongside Juan and Ana
    const siblingEdgeOne: RelationshipEdge = {
      id: 'edge-mateo-sofia',
      fromId: MATEO.id,
      toId: SOFIA.id,
      fromLabel: 'sister',
      toLabel: 'brother',
    };
    const siblingEdgeTwo: RelationshipEdge = {
      id: 'edge-sofia-lucas',
      fromId: SOFIA.id,
      toId: LUCAS.id,
      fromLabel: 'brother',
      toLabel: 'sister',
    };

    const { repository, canvas } = await renderBatchApp([
      SPOUSE_EDGE,
      siblingEdgeOne,
      siblingEdgeTwo,
    ]);

    const mateoBtn = within(canvas).getByRole('button', { name: /^Mateo Pérez/i });
    const sofiaBtn = within(canvas).getByRole('button', { name: /^Sofía Pérez/i });
    const lucasBtn = within(canvas).getByRole('button', { name: /^Lucas Pérez/i });

    // Multi-select Mateo, Sofía, and Lucas
    fireEvent.click(mateoBtn);
    fireEvent.click(sofiaBtn, { metaKey: true });
    fireEvent.click(lucasBtn, { ctrlKey: true });

    expect(screen.getByText('3 contactos seleccionados')).toBeInTheDocument();
    const assignBtn = screen.getByRole('button', { name: 'Asignar vínculo' });
    fireEvent.click(assignBtn);

    // Popover opens without clearing multi-selection
    expect(screen.getByRole('dialog', { name: 'Asignar vínculo en lote' })).toBeInTheDocument();
    expect(screen.getAllByText('3 contactos seleccionados').length).toBeGreaterThanOrEqual(1);

    // Escape closes the popover without clearing multi-selection
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Asignar vínculo en lote' })).not.toBeInTheDocument();
    expect(screen.getByText('3 contactos seleccionados')).toBeInTheDocument();

    // Reopen popover, pick Juan Pérez as Padre (Ana García is checked by default)
    fireEvent.click(assignBtn);
    const dialog = screen.getByRole('dialog', { name: 'Asignar vínculo en lote' });
    fireEvent.change(within(dialog).getByLabelText('Contacto destino'), {
      target: { value: JUAN.id },
    });
    fireEvent.change(within(dialog).getByLabelText('Tipo de vínculo'), {
      target: { value: 'father' },
    });

    expect(
      within(dialog).getByText('Para los 3 seleccionados, Juan Pérez es su: Padre'),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByRole('checkbox', { name: 'También vincular con Ana García' }),
    ).toBeChecked();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Asignar vínculos' }));

    // Popover closes and toast reports 6 created edges with Deshacer
    expect(screen.queryByRole('dialog', { name: 'Asignar vínculo en lote' })).not.toBeInTheDocument();
    expect(document.querySelector('.undo-toast-message')).toHaveTextContent('Se crearon 6 vínculos.');

    await waitFor(async () => {
      const saved = await repository.load('uid-batch');
      const manualEdges = saved?.edges.filter((edge) => edge.origin !== 'inferred') ?? [];
      // 3 initial + 6 new (3 to Juan + 3 to Ana) = 9 manual edges
      expect(manualEdges).toHaveLength(9);
      expect(
        manualEdges.find((edge) => edge.fromId === SOFIA.id && edge.toId === JUAN.id),
      ).toMatchObject({ fromLabel: 'father', toLabel: 'Hija' });
      expect(
        manualEdges.find((edge) => edge.fromId === ANA.id && edge.toId === MATEO.id),
      ).toMatchObject({ fromLabel: 'Hijo', toLabel: 'mother' });
    });

    // Single-step Undo reverts all 6 edges
    fireEvent.click(screen.getByRole('button', { name: 'Deshacer' }));

    await waitFor(async () => {
      const restored = await repository.load('uid-batch');
      expect(restored?.edges).toHaveLength(3);
    });
  });

  it('skips existing links without overwriting them and reports created/skipped counts', async () => {
    const existingFriendEdge: RelationshipEdge = {
      id: 'edge-mateo-juan-friend',
      fromId: MATEO.id,
      toId: JUAN.id,
      fromLabel: 'friend',
      toLabel: 'friend',
    };
    const siblingEdgeOne: RelationshipEdge = {
      id: 'edge-mateo-sofia',
      fromId: MATEO.id,
      toId: SOFIA.id,
      fromLabel: 'sister',
      toLabel: 'brother',
    };
    const siblingEdgeTwo: RelationshipEdge = {
      id: 'edge-sofia-lucas',
      fromId: SOFIA.id,
      toId: LUCAS.id,
      fromLabel: 'brother',
      toLabel: 'sister',
    };

    const { repository, canvas } = await renderBatchApp([
      existingFriendEdge,
      siblingEdgeOne,
      siblingEdgeTwo,
    ]);

    fireEvent.click(within(canvas).getByRole('button', { name: /^Mateo Pérez/i }));
    fireEvent.click(within(canvas).getByRole('button', { name: /^Sofía Pérez/i }), {
      metaKey: true,
    });
    fireEvent.click(within(canvas).getByRole('button', { name: /^Lucas Pérez/i }), {
      ctrlKey: true,
    });

    fireEvent.click(screen.getByRole('button', { name: 'Asignar vínculo' }));
    const dialog = screen.getByRole('dialog', { name: 'Asignar vínculo en lote' });
    fireEvent.change(within(dialog).getByLabelText('Contacto destino'), {
      target: { value: JUAN.id },
    });
    fireEvent.change(within(dialog).getByLabelText('Tipo de vínculo'), {
      target: { value: 'father' },
    });

    expect(
      within(dialog).getByText('Se crearán 2 vínculos · 1 ya vinculado se omite'),
    ).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Asignar vínculos' }));

    expect(document.querySelector('.undo-toast-message')).toHaveTextContent(
      'Se crearon 2 vínculos (1 omitido por ya existir).',
    );

    await waitFor(async () => {
      const saved = await repository.load('uid-batch');
      const preserved = saved?.edges.find((edge) => edge.id === existingFriendEdge.id);
      expect(preserved).toEqual(existingFriendEdge);
    });
  });
});
