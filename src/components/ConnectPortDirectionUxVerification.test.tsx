import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  computeAutoPositions,
  createBidirectionalEdge,
  resolveGenderedEdgeLabels,
  type Contact,
  type RelationshipEdge,
} from '../core';
import { EdgeEditPopover } from './EdgeEditPopover';
import { RelationshipPopover } from './RelationshipPopover';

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

describe('Issue #31 verification: live preview, custom labels, Invertir in EdgeEditPopover, and layout direction', () => {
  it('updates live preview on hover, focus, Invertir, and mouseLeave in RelationshipPopover', () => {
    render(
      <RelationshipPopover
        fromContact={ROBERTO}
        toContact={NOELIA}
        anchorX={100}
        anchorY={100}
        onCreateRelation={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const dialog = screen.getByRole('dialog', { name: 'Nuevo vínculo' });
    expect(
      within(dialog).getByText('Elegí un rol para definir cómo se vincula Roberto con Noelia.'),
    ).toBeInTheDocument();

    const fatherButton = within(dialog).getByRole('button', { name: 'Padre' });
    fireEvent.mouseEnter(fatherButton);
    expect(within(dialog).getByText('Roberto Gómez es Padre de Noelia Gómez')).toBeInTheDocument();
    expect(within(dialog).getByText('En Noelia: Padre · En Roberto: Hija')).toBeInTheDocument();

    const presetGrid = fatherButton.closest('.preset-grid');
    expect(presetGrid).not.toBeNull();
    fireEvent.mouseLeave(presetGrid!);
    expect(
      within(dialog).getByText('Elegí un rol para definir cómo se vincula Roberto con Noelia.'),
    ).toBeInTheDocument();

    const daughterButton = within(dialog).getByRole('button', { name: 'Hija' });
    fireEvent.focus(daughterButton);
    expect(within(dialog).getByText('Roberto Gómez es Hijo de Noelia Gómez')).toBeInTheDocument();
    expect(within(dialog).getByText('En Noelia: Hijo · En Roberto: Madre')).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Invertir' }));
    expect(within(dialog).getByText('Noelia Gómez es Hija de Roberto Gómez')).toBeInTheDocument();
    expect(within(dialog).getByText('En Roberto: Hija · En Noelia: Padre')).toBeInTheDocument();
  });

  it('submits custom labels anchored to fromContact and toContact even when Invertir is toggled', () => {
    const onCreateRelation = vi.fn();

    render(
      <RelationshipPopover
        fromContact={ROBERTO}
        toContact={NOELIA}
        anchorX={100}
        anchorY={100}
        onCreateRelation={onCreateRelation}
        onClose={vi.fn()}
      />,
    );

    const dialog = screen.getByRole('dialog', { name: 'Nuevo vínculo' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Invertir' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Etiqueta personalizada' }));

    fireEvent.change(within(dialog).getByLabelText('En Roberto'), {
      target: { value: '  Ahijada  ' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Crear vínculo' }));
    expect(onCreateRelation).toHaveBeenCalledWith('Ahijada', 'Ahijada');

    onCreateRelation.mockClear();
    fireEvent.change(within(dialog).getByLabelText('En Roberto'), {
      target: { value: 'Ahijada' },
    });
    fireEvent.change(within(dialog).getByLabelText('En Noelia (opcional)'), {
      target: { value: 'Padrino' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Crear vínculo' }));
    expect(onCreateRelation).toHaveBeenCalledWith('Ahijada', 'Padrino');
  });

  it('supports Invertir and custom label updates in EdgeEditPopover', () => {
    const onUpdateEdge = vi.fn();
    const onInvertEdge = vi.fn();
    const onClose = vi.fn();

    const initialEdge: RelationshipEdge = {
      id: 'edge-roberto-noelia',
      fromId: ROBERTO.id,
      toId: NOELIA.id,
      fromLabel: 'Hija',
      toLabel: 'father',
    };

    const { rerender } = render(
      <EdgeEditPopover
        edge={initialEdge}
        fromContact={ROBERTO}
        toContact={NOELIA}
        anchorX={120}
        anchorY={120}
        onUpdateEdge={onUpdateEdge}
        onInvertEdge={onInvertEdge}
        onDeleteEdge={vi.fn()}
        onClose={onClose}
      />,
    );

    const dialog = screen.getByRole('dialog', { name: 'Editar vínculo' });
    expect(within(dialog).getByText('Roberto Gómez es Padre de Noelia Gómez')).toBeInTheDocument();
    expect(
      within(dialog).getByText('Inverso: Noelia Gómez es Hija de Roberto Gómez'),
    ).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Invertir' }));
    expect(onInvertEdge).toHaveBeenCalledWith('edge-roberto-noelia');

    rerender(
      <EdgeEditPopover
        edge={{
          ...initialEdge,
          fromLabel: 'father',
          toLabel: 'Hija',
        }}
        fromContact={ROBERTO}
        toContact={NOELIA}
        anchorX={120}
        anchorY={120}
        onUpdateEdge={onUpdateEdge}
        onInvertEdge={onInvertEdge}
        onDeleteEdge={vi.fn()}
        onClose={onClose}
      />,
    );

    expect(within(dialog).getByText('Roberto Gómez es Hija de Noelia Gómez')).toBeInTheDocument();
    expect(
      within(dialog).getByText('Inverso: Noelia Gómez es Padre de Roberto Gómez'),
    ).toBeInTheDocument();

    fireEvent.change(within(dialog).getByLabelText(/En Roberto/), {
      target: { value: 'Mentora' },
    });
    fireEvent.change(within(dialog).getByLabelText(/En Noelia/), {
      target: { value: 'Aprendiz' },
    });
    expect(within(dialog).getByLabelText('Tipo de vínculo')).toHaveValue('__custom__');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Guardar' }));
    expect(onUpdateEdge).toHaveBeenCalledWith('edge-roberto-noelia', 'Mentora', 'Aprendiz');
    expect(onClose).toHaveBeenCalled();
  });

  it.each([
    { preset: 'Padre', invert: false, expectedHigherId: ROBERTO.id, expectedLowerId: NOELIA.id },
    { preset: 'Madre', invert: false, expectedHigherId: ROBERTO.id, expectedLowerId: NOELIA.id },
    { preset: 'Hijo', invert: false, expectedHigherId: NOELIA.id, expectedLowerId: ROBERTO.id },
    { preset: 'Hija', invert: false, expectedHigherId: NOELIA.id, expectedLowerId: ROBERTO.id },
    { preset: 'Padre', invert: true, expectedHigherId: NOELIA.id, expectedLowerId: ROBERTO.id },
  ])(
    'positions parent above child in computeAutoPositions for $preset (invert=$invert)',
    ({ preset, invert, expectedHigherId, expectedLowerId }) => {
      let createdLabels: { fromLabel: string; toLabel: string } | null = null;

      const { unmount } = render(
        <RelationshipPopover
          fromContact={ROBERTO}
          toContact={NOELIA}
          anchorX={100}
          anchorY={100}
          onCreateRelation={(fromLabel, toLabel) => {
            createdLabels = { fromLabel, toLabel };
          }}
          onClose={vi.fn()}
        />,
      );

      const dialog = screen.getByRole('dialog', { name: 'Nuevo vínculo' });
      if (invert) {
        fireEvent.click(within(dialog).getByRole('button', { name: 'Invertir' }));
      }
      fireEvent.click(within(dialog).getByRole('button', { name: preset }));
      unmount();

      expect(createdLabels).not.toBeNull();
      const resolved = resolveGenderedEdgeLabels(
        createdLabels!.fromLabel,
        createdLabels!.toLabel,
        ROBERTO.gender,
        NOELIA.gender,
      );
      const edge = createBidirectionalEdge(
        ROBERTO.id,
        NOELIA.id,
        resolved.fromLabel,
        resolved.toLabel,
        'edge-layout-check',
      );
      const positions = computeAutoPositions([ROBERTO, NOELIA], [edge], {});

      expect(positions[expectedHigherId].y).toBeLessThan(positions[expectedLowerId].y);
    },
  );
});
