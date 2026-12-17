import { fireEvent, render, screen } from '@testing-library/react';
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it, vi } from 'vitest';
import * as core from '../core';
import { parseSocialExportFile } from '../social/exportFileLoader';
import { createSampleGraphFixture } from '../test/fixtures';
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
});
