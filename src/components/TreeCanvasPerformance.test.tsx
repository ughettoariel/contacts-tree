import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import * as core from '../core';
import { exportContactsToVCard } from '../core';
import { parseSocialExportFile } from '../social/exportFileLoader';
import { createSampleGraphFixture } from '../test/fixtures';
import { AgendaTray } from './AgendaTray';
import { ContactInspector } from './ContactInspector';
import { TreeCanvas } from './TreeCanvas';

describe('TreeCanvas memoization and lazy ZIP parser loading', () => {
  it('avoids recomputing couple branch topology during pan, zoom, and node drag', () => {
    const fixture = createSampleGraphFixture();
    const contactsById = new Map(fixture.contacts.map((contact) => [contact.id, contact]));
    const findCoupleSpy = vi.spyOn(core, 'findCoupleBranches');
    const geometrySpy = vi.spyOn(core, 'computeCoupleBranchGeometry');

    const baseProps = {
      visibleContacts: fixture.contacts,
      allContactsById: contactsById,
      edges: fixture.edges,
      positions: fixture.positions,
      layoutMode: 'graph' as const,
      coupleBranchesEnabled: true,
      selectedContactId: fixture.contacts[0].id,
      matchingIds: null,
      draggingTrayContactId: null,
      activeEdgeEditId: null,
      focusRequest: null,
      datasetNonce: 1,
      totalContactCount: fixture.contacts.length,
      onSelectContact: vi.fn(),
      onMoveNode: vi.fn(),
      onCreateEdge: vi.fn(),
      onUpdateEdge: vi.fn(),
      onInvertEdge: vi.fn(),
      onDeleteEdge: vi.fn(),
      onDropTrayContactOnCanvas: vi.fn(),
      onDropTrayContactOnCard: vi.fn(),
      onRequestEdgeEdit: vi.fn(),
    };

    const { rerender } = render(<TreeCanvas {...baseProps} />);
    const initialTopologyCalls = findCoupleSpy.mock.calls.length;
    const initialGeometryCalls = geometrySpy.mock.calls.length;
    expect(initialTopologyCalls).toBe(1);
    expect(initialGeometryCalls).toBeGreaterThan(0);

    // Zooming via buttons updates transform only: neither topology nor geometry recomputes.
    fireEvent.click(screen.getByRole('button', { name: 'Acercar mapa' }));
    fireEvent.click(screen.getByRole('button', { name: 'Alejar mapa' }));
    expect(findCoupleSpy).toHaveBeenCalledTimes(initialTopologyCalls);
    expect(geometrySpy).toHaveBeenCalledTimes(initialGeometryCalls);

    // Selecting another contact in graph mode does not recompute couple topology.
    rerender(<TreeCanvas {...baseProps} selectedContactId={fixture.contacts[1].id} />);
    expect(findCoupleSpy).toHaveBeenCalledTimes(initialTopologyCalls);

    // Updating node positions (node drag) recomputes geometry but does not recompute topology.
    rerender(
      <TreeCanvas
        {...baseProps}
        positions={{
          ...fixture.positions,
          [fixture.contacts[0].id]: { x: 420, y: 260 },
        }}
      />,
    );
    expect(findCoupleSpy).toHaveBeenCalledTimes(initialTopologyCalls);

    findCoupleSpy.mockRestore();
    geometrySpy.mockRestore();
  });

  it('dynamically loads the fflate ZIP parser on demand inside parseSocialExportFile', async () => {
    const zipBytes = zipSync({
      'connections/following.json': strToU8(
        JSON.stringify({
          relationships_following: [
            {
              title: 'ana_perez',
              string_list_data: [{ href: 'https://www.instagram.com/_u/ana_perez' }],
            },
          ],
        }),
      ),
    });

    const zipFile = new File([new Uint8Array(zipBytes)], 'instagram-export.zip', {
      type: 'application/zip',
    });
    Object.defineProperty(zipFile, 'arrayBuffer', {
      value: () => Promise.resolve(zipBytes.buffer.slice(zipBytes.byteOffset, zipBytes.byteOffset + zipBytes.byteLength)),
    });

    const result = await parseSocialExportFile(zipFile);
    expect(result.warnings).toEqual([]);
    expect(result.detectedPlatforms).toEqual(['instagram']);
    expect(result.profiles).toHaveLength(1);
    expect(result.profiles[0]?.handle).toBe('ana_perez');
  });

  it('does not re-render memoized AgendaTray or ContactInspector while dragging a node and skips TreeCanvas re-render on tray toggle', async () => {
    const fixture = createSampleGraphFixture();
    const vcfText = exportContactsToVCard(fixture.contacts);
    const vcfFile = new File([vcfText], 'agenda.vcf', { type: 'text/vcard' });
    Object.defineProperty(vcfFile, 'text', { value: () => Promise.resolve(vcfText) });

    const agendaRenderSpy = vi.spyOn(
      AgendaTray as unknown as { type: (...args: unknown[]) => unknown },
      'type',
    );
    const inspectorRenderSpy = vi.spyOn(
      ContactInspector as unknown as { type: (...args: unknown[]) => unknown },
      'type',
    );
    const canvasRenderSpy = vi.spyOn(
      TreeCanvas as unknown as { type: (...args: unknown[]) => unknown },
      'type',
    );

    render(<App />);
    fireEvent.change(screen.getByLabelText('Seleccionar archivo Apple vCard'), {
      target: { files: [vcfFile] },
    });

    await waitFor(() => {
      expect(screen.getByText('13 contactos')).toBeInTheDocument();
    });

    agendaRenderSpy.mockClear();
    inspectorRenderSpy.mockClear();
    canvasRenderSpy.mockClear();

    const viewport = document.querySelector('.canvas-viewport') as HTMLElement;
    const nodeShell = document.querySelector('.contact-node-shell') as HTMLElement;
    const nodeButton = nodeShell.querySelector('.contact-node') as HTMLElement;
    const initialNodeX = nodeShell.style.getPropertyValue('--node-x');

    const dispatchPointer = (
      target: Element,
      type: 'pointerdown' | 'pointermove' | 'pointerup',
      clientX: number,
      clientY: number,
    ) => {
      const event = new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        button: 0,
        clientX,
        clientY,
      });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      fireEvent(target, event);
    };

    dispatchPointer(nodeButton, 'pointerdown', 200, 200);
    dispatchPointer(viewport, 'pointermove', 225, 215);
    dispatchPointer(viewport, 'pointermove', 260, 240);
    dispatchPointer(viewport, 'pointerup', 260, 240);

    expect(nodeShell.style.getPropertyValue('--node-x')).not.toBe(initialNodeX);
    expect(agendaRenderSpy).not.toHaveBeenCalled();
    expect(inspectorRenderSpy).not.toHaveBeenCalled();

    // Collapsing the Agenda tray must not re-render TreeCanvas.
    canvasRenderSpy.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Ocultar bandeja Agenda' }));
    expect(canvasRenderSpy).not.toHaveBeenCalled();

    agendaRenderSpy.mockRestore();
    inspectorRenderSpy.mockRestore();
    canvasRenderSpy.mockRestore();
  });
});
