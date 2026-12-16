import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { exportContactsToVCard } from '../core';
import { resetGoogleSessionForTests } from '../integrations/googleContacts';
import { createSampleGraphFixture } from '../test/fixtures';

async function loadSampleVCardIntoApp() {
  const fixture = createSampleGraphFixture();
  const vcfText = exportContactsToVCard(fixture.contacts);
  const vcfFile = new File([vcfText], 'agenda-familiar.vcf', { type: 'text/vcard' });
  Object.defineProperty(vcfFile, 'text', { value: () => Promise.resolve(vcfText) });

  render(<App />);
  const fileInput = screen.getByLabelText('Seleccionar archivo Apple vCard');
  fireEvent.change(fileInput, { target: { files: [vcfFile] } });

  await waitFor(() => {
    expect(screen.getByText('13 contactos')).toBeInTheDocument();
  });
}

describe('Interactive contact tree canvas, tray, couple branches, and inspector', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetGoogleSessionForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('supports collapsible Agenda tray, Libres/Sin foto/Todos filters, + Traer, and zoom/fit controls', async () => {
    await loadSampleVCardIntoApp();

    const tray = screen.getByRole('complementary', { name: 'Bandeja de agenda' });
    expect(within(tray).getByText('Tomás Herrera')).toBeInTheDocument();
    expect(within(tray).getByText('Paula Gómez')).toBeInTheDocument();

    // Bring an unlinked contact onto the canvas with "+ Traer"
    fireEvent.click(screen.getByRole('button', { name: 'Traer a Tomás Herrera al mapa' }));
    expect(screen.getByText(/12 en mapa/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Tomás Herrera' })).toBeInTheDocument();

    // Filter by Sin foto
    fireEvent.click(screen.getByRole('radio', { name: /Sin foto/i }));
    expect(within(tray).getByText('Martín Ríos')).toBeInTheDocument();

    // Collapse and reopen the Agenda tray
    fireEvent.click(screen.getByRole('button', { name: 'Ocultar bandeja Agenda' }));
    expect(screen.getByRole('button', { name: 'Abrir bandeja Agenda' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Abrir bandeja Agenda' }));
    expect(screen.getByRole('button', { name: 'Ocultar bandeja Agenda' })).toBeInTheDocument();

    // Zoom in, zoom out, and fit to screen
    const zoomReadout = screen.getByText(/^\d+%$/);
    const initialZoom = zoomReadout.textContent;
    fireEvent.click(screen.getByRole('button', { name: 'Acercar mapa' }));
    expect(zoomReadout.textContent).not.toBe(initialZoom);
    fireEvent.click(screen.getByRole('button', { name: 'Alejar mapa' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ajustar' }));
    expect(screen.getByText(/^\d+%$/)).toBeInTheDocument();
  });

  it('connects contacts via the magnetic + port popover (preset & custom) and forms couple branches automatically', async () => {
    // Load 3 unlinked contacts (Ana, Bruno, Lucas) so we can connect them into a couple branch!
    const threeContactsVcf = [
      'BEGIN:VCARD',
      'VERSION:3.0',
      'FN:Ana Pérez',
      'N:Pérez;Ana;;;',
      'END:VCARD',
      'BEGIN:VCARD',
      'VERSION:3.0',
      'FN:Bruno Díaz',
      'N:Díaz;Bruno;;;',
      'END:VCARD',
      'BEGIN:VCARD',
      'VERSION:3.0',
      'FN:Lucas Díaz',
      'N:Díaz;Lucas;;;',
      'END:VCARD',
    ].join('\r\n');
    const vcfFile = new File([threeContactsVcf], 'familia.vcf', { type: 'text/vcard' });
    Object.defineProperty(vcfFile, 'text', { value: () => Promise.resolve(threeContactsVcf) });

    render(<App />);
    fireEvent.change(screen.getByLabelText('Seleccionar archivo Apple vCard'), {
      target: { files: [vcfFile] },
    });

    await waitFor(() => {
      expect(screen.getByText('3 contactos')).toBeInTheDocument();
    });

    // Bring all three onto the canvas
    fireEvent.click(screen.getByRole('button', { name: 'Traer a Ana Pérez al mapa' }));
    fireEvent.click(screen.getByRole('button', { name: 'Traer a Bruno Díaz al mapa' }));
    fireEvent.click(screen.getByRole('button', { name: 'Traer a Lucas Díaz al mapa' }));
    expect(screen.getByText(/3 en mapa · 0 vínculos · 0 ramas de pareja/)).toBeInTheDocument();

    // Connect Ana -> Bruno as Cónyuge via the magnetic '+' port
    fireEvent.click(screen.getByRole('button', { name: 'Conectar a Ana Pérez con otro contacto' }));
    const canvas = screen.getByRole('main');
    fireEvent.click(within(canvas).getByRole('button', { name: /^Bruno Díaz/i }));

    const dialog = screen.getByRole('dialog', { name: 'Nuevo vínculo' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cónyuge' }));
    expect(screen.getByText(/3 en mapa · 1 vínculos · 0 ramas de pareja/)).toBeInTheDocument();

    // Connect Ana -> Lucas as Hijo
    fireEvent.click(screen.getByRole('button', { name: 'Conectar a Ana Pérez con otro contacto' }));
    fireEvent.click(within(canvas).getByRole('button', { name: /^Lucas Díaz/i }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Nuevo vínculo' })).getByRole('button', { name: 'Hijo' }));

    // Connect Bruno -> Lucas as Hijo (completing shared child -> automatic couple branch!)
    fireEvent.click(screen.getByRole('button', { name: 'Conectar a Bruno Díaz con otro contacto' }));
    fireEvent.click(within(canvas).getByRole('button', { name: /^Lucas Díaz/i }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Nuevo vínculo' })).getByRole('button', { name: 'Hijo' }));

    expect(screen.getByText(/3 en mapa · 3 vínculos · 1 ramas de pareja/)).toBeInTheDocument();
  });

  it('drops a tray contact onto a target card and supports custom relationship labels', async () => {
    await loadSampleVCardIntoApp();

    const tray = screen.getByRole('complementary', { name: 'Bandeja de agenda' });
    const paulaTrayItem = within(tray).getByText('Paula Gómez').closest('li')!;
    const canvas = screen.getByRole('main');
    const martinCardShell = within(canvas).getByText('Martín Ríos').closest('.contact-node-shell')!;

    const dragData: Record<string, string> = {};
    const dataTransfer = {
      effectAllowed: 'all',
      dropEffect: 'copy',
      setData: (type: string, value: string) => {
        dragData[type] = value;
      },
      getData: (type: string) => dragData[type] ?? '',
    };

    fireEvent.dragStart(paulaTrayItem, { dataTransfer });
    fireEvent.dragOver(martinCardShell, { dataTransfer });
    fireEvent.drop(martinCardShell, { dataTransfer });

    const popover = screen.getByRole('dialog', { name: 'Nuevo vínculo' });
    fireEvent.click(within(popover).getByRole('button', { name: 'Etiqueta personalizada' }));
    fireEvent.change(within(popover).getByLabelText(/En Paula/i), { target: { value: 'Kinesióloga' } });
    fireEvent.change(within(popover).getByLabelText(/En Martín/i), { target: { value: 'Paciente' } });
    fireEvent.click(within(popover).getByRole('button', { name: 'Crear vínculo' }));

    expect(screen.getByText(/15 vínculos/)).toBeInTheDocument();
    const notifications = screen.getByRole('region', { name: 'Notificaciones' });
    expect(
      within(notifications).getByText(/Vínculo creado entre Paula Gómez y Martín Ríos/i),
    ).toBeInTheDocument();
  });

  it('edits, inverts, deletes an edge from the canvas pill popover, and restores it with Deshacer', async () => {
    await loadSampleVCardIntoApp();

    const edgeButton = screen.getByRole('button', {
      name: /Editar vínculo Colega entre Martín Ríos y Julián Paz/i,
    });
    fireEvent.click(edgeButton);

    const editDialog = screen.getByRole('dialog', { name: 'Editar vínculo' });
    const notifications = screen.getByRole('region', { name: 'Notificaciones' });
    fireEvent.change(within(editDialog).getByLabelText('Tipo de vínculo'), {
      target: { value: 'manager' },
    });
    expect(within(notifications).getByText('Vínculo actualizado.')).toBeInTheDocument();

    fireEvent.click(within(editDialog).getByRole('button', { name: 'Invertir' }));
    expect(
      within(notifications).getByText('Se invirtió la dirección del vínculo.'),
    ).toBeInTheDocument();

    fireEvent.click(within(editDialog).getByRole('button', { name: 'Eliminar' }));
    expect(screen.getByText(/13 vínculos/)).toBeInTheDocument();
    expect(
      within(notifications).getByText(/Se eliminó el vínculo entre Martín Ríos y Julián Paz/i),
    ).toBeInTheDocument();

    // Click Deshacer in Undo toast
    fireEvent.click(within(notifications).getByRole('button', { name: 'Deshacer' }));
    expect(screen.getByText(/14 vínculos/)).toBeInTheDocument();
  });

  it('switches inspector tabs with keyboard arrows, edits contact fields, and uploads/removes local photos', async () => {
    await loadSampleVCardIntoApp();

    const connectionsTab = screen.getByRole('tab', { name: 'Conexiones' });
    const editTab = screen.getByRole('tab', { name: 'Editar ficha' });
    const photosTab = screen.getByRole('tab', { name: 'Fotos' });

    expect(connectionsTab).toHaveAttribute('aria-selected', 'true');

    // Keyboard navigation across tabs
    fireEvent.keyDown(connectionsTab, { key: 'ArrowRight' });
    expect(editTab).toHaveAttribute('aria-selected', 'true');

    // Edit contact card fields
    fireEvent.change(screen.getByLabelText('Cargo'), {
      target: { value: 'Socio director' },
    });
    fireEvent.change(screen.getByLabelText('Empresa u organización'), {
      target: { value: 'Estudio Austral' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

    expect(screen.getByText('Socio director, Estudio Austral')).toBeInTheDocument();

    // Move to Fotos tab via keyboard
    fireEvent.keyDown(editTab, { key: 'ArrowRight' });
    expect(photosTab).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('Sin foto de perfil')).toBeInTheDocument();

    // Mock FileReader / Image so photo upload resolves deterministically in jsdom
    const originalFileReader = globalThis.FileReader;
    class MockFileReader {
      result: string | null = null;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readAsDataURL() {
        this.result = 'data:image/jpeg;base64,ZmFrZS1qcGVn';
        this.onload?.();
      }
    }
    vi.stubGlobal('FileReader', MockFileReader);

    const originalImage = globalThis.Image;
    class MockImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      naturalWidth = 400;
      naturalHeight = 400;
      set src(_value: string) {
        this.onerror?.();
      }
    }
    vi.stubGlobal('Image', MockImage);

    try {
      const photoFile = new File(['jpeg-bytes'], 'martin.jpg', { type: 'image/jpeg' });
      const photoInput = screen.getByLabelText('Subir foto para Martín Ríos');
      fireEvent.change(photoInput, { target: { files: [photoFile] } });

      await waitFor(() => {
        expect(screen.getByText('Foto guardada (512 × 512)')).toBeInTheDocument();
      });

      // Sin foto count drops from 13 to 12
      expect(screen.getByRole('radio', { name: 'Sin foto (12)' })).toBeInTheDocument();

      // Remove photo and undo
      fireEvent.click(screen.getByRole('button', { name: 'Quitar foto' }));
      expect(screen.getByText('Sin foto de perfil')).toBeInTheDocument();
      expect(screen.getByRole('radio', { name: 'Sin foto (13)' })).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Deshacer' }));
      expect(screen.getByText('Foto guardada (512 × 512)')).toBeInTheDocument();
    } finally {
      vi.stubGlobal('FileReader', originalFileReader);
      vi.stubGlobal('Image', originalImage);
    }
  });
});
