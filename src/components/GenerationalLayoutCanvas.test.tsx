import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from '../App';
import { computeAutoPositions, reconcileInferredFamilyEdges, type Contact } from '../core';
import { resetGoogleSessionForTests } from '../integrations';
import { TreeCanvas } from './TreeCanvas';

const MULTI_GEN_VCF = [
  'BEGIN:VCARD',
  'VERSION:3.0',
  'N:Ríos;Carlos;;;',
  'FN:Carlos Ríos',
  'item1.X-ABRELATEDNAMES:Elena Vega',
  'item1.X-ABLabel:_$!<Spouse>!$_',
  'item2.X-ABRELATEDNAMES:Martín Ríos',
  'item2.X-ABLabel:Hijo',
  'item3.X-ABRELATEDNAMES:Clara Ríos',
  'item3.X-ABLabel:Hija',
  'END:VCARD',
  'BEGIN:VCARD',
  'VERSION:3.0',
  'N:Vega;Elena;;;',
  'FN:Elena Vega',
  'item1.X-ABRELATEDNAMES:Carlos Ríos',
  'item1.X-ABLabel:_$!<Spouse>!$_',
  'item2.X-ABRELATEDNAMES:Martín Ríos',
  'item2.X-ABLabel:Hijo',
  'item3.X-ABRELATEDNAMES:Clara Ríos',
  'item3.X-ABLabel:Hija',
  'END:VCARD',
  'BEGIN:VCARD',
  'VERSION:3.0',
  'N:Ríos;Martín;;;',
  'FN:Martín Ríos',
  'item1.X-ABRELATEDNAMES:Sofía Méndez',
  'item1.X-ABLabel:_$!<Spouse>!$_',
  'item2.X-ABRELATEDNAMES:Carlos Ríos',
  'item2.X-ABLabel:_$!<Father>!$_',
  'item3.X-ABRELATEDNAMES:Elena Vega',
  'item3.X-ABLabel:_$!<Mother>!$_',
  'item4.X-ABRELATEDNAMES:Mateo Ríos',
  'item4.X-ABLabel:Hijo',
  'item5.X-ABRELATEDNAMES:Camila Ríos',
  'item5.X-ABLabel:Hija',
  'END:VCARD',
  'BEGIN:VCARD',
  'VERSION:3.0',
  'N:Méndez;Sofía;;;',
  'FN:Sofía Méndez',
  'item1.X-ABRELATEDNAMES:Martín Ríos',
  'item1.X-ABLabel:_$!<Spouse>!$_',
  'item2.X-ABRELATEDNAMES:Mateo Ríos',
  'item2.X-ABLabel:Hijo',
  'item3.X-ABRELATEDNAMES:Camila Ríos',
  'item3.X-ABLabel:Hija',
  'END:VCARD',
  'BEGIN:VCARD',
  'VERSION:3.0',
  'N:Ríos;Clara;;;',
  'FN:Clara Ríos',
  'item1.X-ABRELATEDNAMES:Carlos Ríos',
  'item1.X-ABLabel:_$!<Father>!$_',
  'item2.X-ABRELATEDNAMES:Elena Vega',
  'item2.X-ABLabel:_$!<Mother>!$_',
  'item3.X-ABRELATEDNAMES:Lucas Silva',
  'item3.X-ABLabel:_$!<Spouse>!$_',
  'item4.X-ABRELATEDNAMES:Nina Silva',
  'item4.X-ABLabel:Hija',
  'END:VCARD',
  'BEGIN:VCARD',
  'VERSION:3.0',
  'N:Silva;Lucas;;;',
  'FN:Lucas Silva',
  'item1.X-ABRELATEDNAMES:Clara Ríos',
  'item1.X-ABLabel:_$!<Spouse>!$_',
  'item2.X-ABRELATEDNAMES:Nina Silva',
  'item2.X-ABLabel:Hija',
  'END:VCARD',
  'BEGIN:VCARD',
  'VERSION:3.0',
  'N:Ríos;Mateo;;;',
  'FN:Mateo Ríos',
  'item1.X-ABRELATEDNAMES:Martín Ríos',
  'item1.X-ABLabel:_$!<Father>!$_',
  'item2.X-ABRELATEDNAMES:Sofía Méndez',
  'item2.X-ABLabel:_$!<Mother>!$_',
  'item3.X-ABRELATEDNAMES:Valentina Paz',
  'item3.X-ABLabel:_$!<Partner>!$_',
  'item4.X-ABRELATEDNAMES:Lola Ríos',
  'item4.X-ABLabel:Hija',
  'END:VCARD',
  'BEGIN:VCARD',
  'VERSION:3.0',
  'N:Ríos;Camila;;;',
  'FN:Camila Ríos',
  'item1.X-ABRELATEDNAMES:Martín Ríos',
  'item1.X-ABLabel:_$!<Father>!$_',
  'item2.X-ABRELATEDNAMES:Sofía Méndez',
  'item2.X-ABLabel:_$!<Mother>!$_',
  'END:VCARD',
  'BEGIN:VCARD',
  'VERSION:3.0',
  'N:Silva;Nina;;;',
  'FN:Nina Silva',
  'item1.X-ABRELATEDNAMES:Clara Ríos',
  'item1.X-ABLabel:_$!<Mother>!$_',
  'item2.X-ABRELATEDNAMES:Lucas Silva',
  'item2.X-ABLabel:_$!<Father>!$_',
  'END:VCARD',
  'BEGIN:VCARD',
  'VERSION:3.0',
  'N:Paz;Valentina;;;',
  'FN:Valentina Paz',
  'item1.X-ABRELATEDNAMES:Mateo Ríos',
  'item1.X-ABLabel:_$!<Partner>!$_',
  'item2.X-ABRELATEDNAMES:Lola Ríos',
  'item2.X-ABLabel:Hija',
  'END:VCARD',
  'BEGIN:VCARD',
  'VERSION:3.0',
  'N:Ríos;Lola;;;',
  'FN:Lola Ríos',
  'item1.X-ABRELATEDNAMES:Mateo Ríos',
  'item1.X-ABLabel:_$!<Father>!$_',
  'item2.X-ABRELATEDNAMES:Valentina Paz',
  'item2.X-ABLabel:_$!<Mother>!$_',
  'END:VCARD',
].join('\r\n');

function getRenderedCardPosition(canvas: HTMLElement, contactName: string): { x: number; y: number } {
  const button = within(canvas).getByRole('button', { name: new RegExp(`^${contactName}`, 'i') });
  const shell = button.closest<HTMLDivElement>('.contact-node-shell')!;
  return {
    x: Number.parseFloat(shell.style.getPropertyValue('--node-x')),
    y: Number.parseFloat(shell.style.getPropertyValue('--node-y')),
  };
}

function makeContact(id: string, givenName: string, familyName: string): Contact {
  return {
    id,
    containerName: 'Apple vCard',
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

describe('Generational canvas layout, hidden redundant inferred edges, and layout transitions', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetGoogleSessionForTests();
  });

  it('hides redundant inferred sibling and in-law lines on canvas while keeping them in the inspector across Grafo, Árbol, and Auto-organizar', async () => {
    const vcfFile = new File([MULTI_GEN_VCF], 'cuatro-generaciones.vcf', { type: 'text/vcard' });
    Object.defineProperty(vcfFile, 'text', { value: () => Promise.resolve(MULTI_GEN_VCF) });

    render(<App />);
    fireEvent.change(screen.getByLabelText('Seleccionar archivo Apple vCard'), {
      target: { files: [vcfFile] },
    });

    await waitFor(() => {
      expect(screen.getByText('11 contactos')).toBeInTheDocument();
    });

    const canvas = screen.getByRole('main');

    const assertGenerationalPositions = () => {
      const carlos = getRenderedCardPosition(canvas, 'Carlos Ríos');
      const elena = getRenderedCardPosition(canvas, 'Elena Vega');
      const martin = getRenderedCardPosition(canvas, 'Martín Ríos');
      const sofia = getRenderedCardPosition(canvas, 'Sofía Méndez');
      const clara = getRenderedCardPosition(canvas, 'Clara Ríos');
      const lucas = getRenderedCardPosition(canvas, 'Lucas Silva');
      const mateo = getRenderedCardPosition(canvas, 'Mateo Ríos');
      const camila = getRenderedCardPosition(canvas, 'Camila Ríos');
      const nina = getRenderedCardPosition(canvas, 'Nina Silva');
      const valentina = getRenderedCardPosition(canvas, 'Valentina Paz');
      const lola = getRenderedCardPosition(canvas, 'Lola Ríos');

      // Four strictly increasing generational rows.
      expect(carlos.y).toBe(elena.y);
      expect(martin.y).toBeGreaterThan(carlos.y);
      expect(sofia.y).toBe(martin.y);
      expect(clara.y).toBe(martin.y);
      expect(lucas.y).toBe(clara.y);
      expect(mateo.y).toBeGreaterThan(martin.y);
      expect(camila.y).toBe(mateo.y);
      expect(nina.y).toBe(mateo.y);
      expect(valentina.y).toBe(mateo.y);
      expect(lola.y).toBeGreaterThan(mateo.y);
      expect(lola.y).toBeGreaterThan(valentina.y);
    };

    assertGenerationalPositions();

    // Redundant inferred sibling and in-law pills are NOT drawn on the canvas.
    expect(within(canvas).queryByRole('button', { name: /Editar vínculo Hermano/i })).not.toBeInTheDocument();
    expect(within(canvas).queryByRole('button', { name: /Editar vínculo Cuñado/i })).not.toBeInTheDocument();
    // Couple branch pills are rendered cleanly.
    expect(within(canvas).getByText(/4 ramas de pareja/)).toBeInTheDocument();

    // Selecting Clara Ríos shows all inferred sibling & in-law relations in the ContactInspector!
    fireEvent.click(within(canvas).getByRole('button', { name: /^Clara Ríos/i }));
    const inspector = screen.getByRole('complementary', { name: 'Ficha del contacto' });
    expect(within(inspector).getByText(/Hermano\/a: Martín Ríos/)).toBeInTheDocument();
    expect(within(inspector).getByText(/Cuñado\/a: Sofía Méndez/)).toBeInTheDocument();
    expect(within(inspector).getAllByText('Automático')).toHaveLength(2);

    // Toggling off couple branches still hides redundant inferred sibling/in-law lines because parents are visible.
    fireEvent.click(screen.getByRole('button', { name: 'Parejas: ramas' }));
    expect(within(canvas).queryByRole('button', { name: /Editar vínculo Hermano/i })).not.toBeInTheDocument();
    expect(within(canvas).queryByRole('button', { name: /Editar vínculo Cuñado/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Parejas: directas' }));

    // Switching to Árbol keeps strict top-down generations and hidden redundant inferred lines.
    fireEvent.click(screen.getByRole('radio', { name: 'Árbol' }));
    assertGenerationalPositions();
    expect(within(canvas).queryByRole('button', { name: /Editar vínculo Hermano/i })).not.toBeInTheDocument();
    expect(within(canvas).queryByRole('button', { name: /Editar vínculo Cuñado/i })).not.toBeInTheDocument();

    // Switching back to Grafo and triggering Auto-organizar preserves generations and offers Undo.
    fireEvent.click(screen.getByRole('radio', { name: 'Grafo' }));
    fireEvent.click(screen.getByRole('button', { name: 'Auto-organizar' }));
    assertGenerationalPositions();
    const notifications = screen.getByRole('region', { name: 'Notificaciones' });
    expect(within(notifications).getByText('Se organizó el mapa por generaciones.')).toBeInTheDocument();
  });

  it('draws standalone inferred sibling and in-law lines on canvas when connecting parents or partners are not visible', () => {
    const parent = makeContact('c-parent', 'Carlos', 'Ríos');
    const martin = makeContact('c-martin', 'Martín', 'Ríos');
    const clara = makeContact('c-clara', 'Clara', 'Ríos');
    const sofia = makeContact('c-sofia', 'Sofía', 'Méndez');
    const allContacts = [parent, martin, clara, sofia];
    const allContactsById = new Map(allContacts.map((contact) => [contact.id, contact]));

    const edges = reconcileInferredFamilyEdges(allContacts, [
      { id: 'e-pm', fromId: parent.id, toId: martin.id, fromLabel: 'Hijo', toLabel: 'father' },
      { id: 'e-pc', fromId: parent.id, toId: clara.id, fromLabel: 'Hija', toLabel: 'father' },
      { id: 'e-ms', fromId: martin.id, toId: sofia.id, fromLabel: 'spouse', toLabel: 'spouse' },
    ]);
    const positions = computeAutoPositions(allContacts, edges, {});

    // Render canvas WITHOUT the shared parent visible -> inferred sibling & in-law edges must be drawn.
    const visibleWithoutParent = [martin, clara, sofia];
    const edgesWithoutParent = edges.filter(
      (edge) => edge.fromId !== parent.id && edge.toId !== parent.id,
    );

    const { rerender } = render(
      <TreeCanvas
        visibleContacts={visibleWithoutParent}
        allContactsById={allContactsById}
        edges={edgesWithoutParent}
        positions={positions}
        layoutMode="graph"
        coupleBranchesEnabled
        selectedContactId={martin.id}
        matchingIds={null}
        draggingTrayContactId={null}
        activeEdgeEditId={null}
        focusRequest={null}
        datasetNonce={1}
        totalContactCount={allContacts.length}
        onSelectContact={() => {}}
        onMoveNode={() => {}}
        onCreateEdge={() => {}}
        onUpdateEdge={() => {}}
        onInvertEdge={() => {}}
        onDeleteEdge={() => {}}
        onDropTrayContactOnCanvas={() => {}}
        onDropTrayContactOnCard={() => {}}
        onRequestEdgeEdit={() => {}}
      />,
    );

    const canvas = screen.getByRole('main');
    expect(
      within(canvas).getByRole('button', { name: /Editar vínculo Hermano\/a entre/i }),
    ).toBeInTheDocument();
    expect(
      within(canvas).getByRole('button', { name: /Editar vínculo Cuñado\/a entre/i }),
    ).toBeInTheDocument();

    // Once the connecting parent IS visible, both redundant inferred lines disappear cleanly.
    rerender(
      <TreeCanvas
        visibleContacts={allContacts}
        allContactsById={allContactsById}
        edges={edges}
        positions={positions}
        layoutMode="graph"
        coupleBranchesEnabled
        selectedContactId={martin.id}
        matchingIds={null}
        draggingTrayContactId={null}
        activeEdgeEditId={null}
        focusRequest={null}
        datasetNonce={2}
        totalContactCount={allContacts.length}
        onSelectContact={() => {}}
        onMoveNode={() => {}}
        onCreateEdge={() => {}}
        onUpdateEdge={() => {}}
        onInvertEdge={() => {}}
        onDeleteEdge={() => {}}
        onDropTrayContactOnCanvas={() => {}}
        onDropTrayContactOnCard={() => {}}
        onRequestEdgeEdit={() => {}}
      />,
    );

    expect(
      within(canvas).queryByRole('button', { name: /Editar vínculo Hermano\/a entre/i }),
    ).not.toBeInTheDocument();
    expect(
      within(canvas).queryByRole('button', { name: /Editar vínculo Cuñado\/a entre/i }),
    ).not.toBeInTheDocument();
  });
});
