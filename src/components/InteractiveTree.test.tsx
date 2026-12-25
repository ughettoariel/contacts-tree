import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyStoredGraph, InMemoryGraphRepository } from '../adapters';
import { App } from '../App';
import type { AuthService, AuthUser } from '../auth';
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

    // Connect Ana -> Lucas as Madre ("Ana es Madre de Lucas")
    fireEvent.click(screen.getByRole('button', { name: 'Conectar a Ana Pérez con otro contacto' }));
    fireEvent.click(within(canvas).getByRole('button', { name: /^Lucas Díaz/i }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Nuevo vínculo' })).getByRole('button', { name: 'Madre' }));

    // Connect Bruno -> Lucas as Padre (completing shared child -> automatic couple branch!)
    fireEvent.click(screen.getByRole('button', { name: 'Conectar a Bruno Díaz con otro contacto' }));
    fireEvent.click(within(canvas).getByRole('button', { name: /^Lucas Díaz/i }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Nuevo vínculo' })).getByRole('button', { name: 'Padre' }));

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

    expect(screen.getByText(/17 vínculos/)).toBeInTheDocument();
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
    expect(screen.getByText(/15 vínculos/)).toBeInTheDocument();
    expect(
      within(notifications).getByText(/Se eliminó el vínculo entre Martín Ríos y Julián Paz/i),
    ).toBeInTheDocument();

    // Click Deshacer in Undo toast
    fireEvent.click(within(notifications).getByRole('button', { name: 'Deshacer' }));
    expect(screen.getByText(/16 vínculos/)).toBeInTheDocument();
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

  it('supports pointer drag-to-connect from the + port to another contact card', async () => {
    const twoContactsVcf = [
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
    ].join('\r\n');
    const vcfFile = new File([twoContactsVcf], 'dos.vcf', { type: 'text/vcard' });
    Object.defineProperty(vcfFile, 'text', { value: () => Promise.resolve(twoContactsVcf) });

    render(<App />);
    fireEvent.change(screen.getByLabelText('Seleccionar archivo Apple vCard'), {
      target: { files: [vcfFile] },
    });
    await waitFor(() => {
      expect(screen.getByText('2 contactos')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Traer a Ana Pérez al mapa' }));
    fireEvent.click(screen.getByRole('button', { name: 'Traer a Bruno Díaz al mapa' }));

    const canvas = screen.getByRole('main');
    const viewport = canvas.querySelector<HTMLDivElement>('.canvas-viewport')!;
    const world = canvas.querySelector<HTMLDivElement>('.canvas-world')!;
    const anaPort = screen.getByRole('button', { name: 'Conectar a Ana Pérez con otro contacto' });
    const brunoCard = within(canvas).getByRole('button', { name: /^Bruno Díaz/i });
    const brunoShell = brunoCard.closest<HTMLDivElement>('.contact-node-shell')!;

    function dispatchPointer(
      target: Element,
      type: 'pointerdown' | 'pointermove' | 'pointerup',
      init: { button?: number; pointerId: number; clientX: number; clientY: number },
    ) {
      const event = new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        button: init.button ?? 0,
        clientX: init.clientX,
        clientY: init.clientY,
      });
      Object.defineProperty(event, 'pointerId', { value: init.pointerId });
      fireEvent(target, event);
    }

    vi.spyOn(viewport, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 760,
      bottom: 560,
      width: 760,
      height: 560,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    const transformMatch = world.style.transform.match(
      /translate3d\(([-\d.]+)px,\s*([-\d.]+)px,\s*0(?:px)?\)\s*scale\(([-\d.]+)\)/,
    );
    const tx = Number(transformMatch?.[1] ?? 0);
    const ty = Number(transformMatch?.[2] ?? 0);
    const scale = Number(transformMatch?.[3] ?? 1);
    const brunoWorldX = Number.parseFloat(brunoShell.style.getPropertyValue('--node-x'));
    const brunoWorldY = Number.parseFloat(brunoShell.style.getPropertyValue('--node-y'));
    const brunoClientX = Math.round(brunoWorldX * scale + tx);
    const brunoClientY = Math.round(brunoWorldY * scale + ty);

    dispatchPointer(anaPort, 'pointerdown', {
      button: 0,
      pointerId: 3,
      clientX: brunoClientX - 80,
      clientY: brunoClientY,
    });
    dispatchPointer(viewport, 'pointermove', {
      button: 0,
      pointerId: 3,
      clientX: brunoClientX,
      clientY: brunoClientY,
    });
    dispatchPointer(viewport, 'pointerup', {
      button: 0,
      pointerId: 3,
      clientX: brunoClientX,
      clientY: brunoClientY,
    });

    expect(screen.getByRole('dialog', { name: 'Nuevo vínculo' })).toBeInTheDocument();
  });

  it('does not steal click events via ancestor viewport setPointerCapture on initial card/port pointerdown', async () => {
    await loadSampleVCardIntoApp();

    const canvas = screen.getByRole('main');
    const viewport = canvas.querySelector<HTMLDivElement>('.canvas-viewport')!;
    const martinCard = within(canvas).getByRole('button', { name: /^Martín Ríos/i });
    const martinPort = screen.getByRole('button', {
      name: 'Conectar a Martín Ríos con otro contacto',
    });

    const viewportSetCaptureSpy = vi.fn();
    Object.defineProperty(viewport, 'setPointerCapture', {
      configurable: true,
      value: viewportSetCaptureSpy,
    });

    const cardDown = new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 });
    Object.defineProperty(cardDown, 'pointerId', { value: 1 });
    fireEvent(martinCard, cardDown);
    expect(viewportSetCaptureSpy).not.toHaveBeenCalled();

    const portDown = new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 });
    Object.defineProperty(portDown, 'pointerId', { value: 2 });
    fireEvent(martinPort, portDown);
    expect(viewportSetCaptureSpy).not.toHaveBeenCalled();
  });

  it('drops an unlinked tray contact onto empty canvas and closes popovers with Escape', async () => {
    await loadSampleVCardIntoApp();

    const tray = screen.getByRole('complementary', { name: 'Bandeja de agenda' });
    const tomasTrayItem = within(tray).getByText('Tomás Herrera').closest('li')!;
    const canvas = screen.getByRole('main');
    const viewport = canvas.querySelector<HTMLDivElement>('.canvas-viewport')!;

    const dragData: Record<string, string> = {};
    const dataTransfer = {
      effectAllowed: 'all',
      dropEffect: 'copy',
      setData: (type: string, value: string) => {
        dragData[type] = value;
      },
      getData: (type: string) => dragData[type] ?? '',
    };

    fireEvent.dragStart(tomasTrayItem, { dataTransfer });
    fireEvent.dragOver(viewport, { dataTransfer, clientX: 320, clientY: 240 });
    fireEvent.drop(viewport, { dataTransfer, clientX: 320, clientY: 240 });

    expect(screen.getByText(/12 en mapa/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Tomás Herrera' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Nuevo vínculo' })).not.toBeInTheDocument();

    // Open RelationshipPopover and close it with Escape
    fireEvent.click(screen.getByRole('button', { name: 'Conectar a Tomás Herrera con otro contacto' }));
    fireEvent.click(within(canvas).getByRole('button', { name: /^Martín Ríos/i }));
    expect(screen.getByRole('dialog', { name: 'Nuevo vínculo' })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Nuevo vínculo' })).not.toBeInTheDocument();

    // Open EdgeEditPopover and close it with Escape
    fireEvent.click(
      screen.getByRole('button', {
        name: /Editar vínculo Colega entre Martín Ríos y Julián Paz/i,
      }),
    );
    expect(screen.getByRole('dialog', { name: 'Editar vínculo' })).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Editar vínculo' })).not.toBeInTheDocument();
  });

  it('pastes a photo into the Fotos tab paste zone and navigates tabs with Home/End/ArrowLeft', async () => {
    await loadSampleVCardIntoApp();

    const connectionsTab = screen.getByRole('tab', { name: 'Conexiones' });
    const editTab = screen.getByRole('tab', { name: 'Editar ficha' });
    const photosTab = screen.getByRole('tab', { name: 'Fotos' });

    fireEvent.keyDown(connectionsTab, { key: 'End' });
    expect(photosTab).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(photosTab, { key: 'ArrowLeft' });
    expect(editTab).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(editTab, { key: 'Home' });
    expect(connectionsTab).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(connectionsTab, { key: 'End' });

    const pasteZone = screen.getByLabelText('Zona para pegar foto con Ctrl+V o Cmd+V');

    const originalFileReader = globalThis.FileReader;
    class MockFileReader {
      result: string | null = null;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readAsDataURL() {
        this.result = 'data:image/png;base64,ZmFrZS1wbmc=';
        this.onload?.();
      }
    }
    vi.stubGlobal('FileReader', MockFileReader);

    const originalImage = globalThis.Image;
    class MockImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) {
        this.onerror?.();
      }
    }
    vi.stubGlobal('Image', MockImage);

    try {
      const pastedFile = new File(['png-bytes'], 'clipboard.png', { type: 'image/png' });
      fireEvent.paste(pasteZone, {
        clipboardData: {
          items: [
            {
              type: 'image/png',
              getAsFile: () => pastedFile,
            },
          ],
        },
      });

      await waitFor(() => {
        expect(screen.getByText('Foto guardada (512 × 512)')).toBeInTheDocument();
      });
      expect(screen.getByRole('radio', { name: 'Sin foto (12)' })).toBeInTheDocument();
    } finally {
      vi.stubGlobal('FileReader', originalFileReader);
      vi.stubGlobal('Image', originalImage);
    }
  });

  it('exposes complete WAI-ARIA tabpanel controls, paste-zone role, and non-hidden skip-link target', async () => {
    await loadSampleVCardIntoApp();

    const connectionsTab = screen.getByRole('tab', { name: 'Conexiones' });
    const editTab = screen.getByRole('tab', { name: 'Editar ficha' });
    const photosTab = screen.getByRole('tab', { name: 'Fotos' });

    for (const tab of [connectionsTab, editTab, photosTab]) {
      const panelId = tab.getAttribute('aria-controls');
      expect(panelId).toBeTruthy();
      expect(document.getElementById(panelId!)).toHaveAttribute('role', 'tabpanel');
    }

    fireEvent.click(photosTab);
    const pasteZone = screen.getByLabelText('Zona para pegar foto con Ctrl+V o Cmd+V');
    expect(['region', 'group']).toContain(pasteZone.getAttribute('role'));

    const skipTarget = document.getElementById('contenido-principal');
    expect(skipTarget?.tagName).toBe('MAIN');

    // Connect mode cancels cleanly on Escape
    fireEvent.click(
      screen.getByRole('button', { name: 'Conectar a Martín Ríos con otro contacto' }),
    );
    expect(screen.getByText(/Elegí otra tarjeta para vincular con Martín Ríos/i)).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(
      screen.queryByText(/Elegí otra tarjeta para vincular con Martín Ríos/i),
    ).not.toBeInTheDocument();
  });

  it('persists dragged node positions to cloud storage and preserves focus inside EdgeEditPopover', async () => {
    const repository = new InMemoryGraphRepository();
    const fixture = createSampleGraphFixture();
    await repository.save('uid-drag', {
      ...createEmptyStoredGraph('2026-12-16T16:00:00.000Z'),
      contacts: fixture.contacts.slice(0, 2),
      edges: fixture.edges.slice(0, 1),
      positions: {
        'contact-1': { x: 200, y: 200 },
        'contact-2': { x: 460, y: 200 },
      },
      socialLinks: {},
    });

    const signedInUser: AuthUser = {
      uid: 'uid-drag',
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
      expect(screen.getByText('2 contactos')).toBeInTheDocument();
    });

    const canvas = screen.getByRole('main');
    const viewport = canvas.querySelector<HTMLDivElement>('.canvas-viewport')!;
    const martinCard = within(canvas).getByRole('button', { name: /^Martín Ríos/i });

    function dispatchPointer(
      target: Element,
      type: 'pointerdown' | 'pointermove' | 'pointerup',
      init: { clientX: number; clientY: number },
    ) {
      const event = new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        button: 0,
        clientX: init.clientX,
        clientY: init.clientY,
      });
      Object.defineProperty(event, 'pointerId', { value: 9 });
      fireEvent(target, event);
    }

    dispatchPointer(martinCard, 'pointerdown', { clientX: 100, clientY: 100 });
    dispatchPointer(viewport, 'pointermove', { clientX: 160, clientY: 140 });
    dispatchPointer(viewport, 'pointerup', { clientX: 160, clientY: 140 });

    await waitFor(async () => {
      const saved = await repository.load('uid-drag');
      expect(saved?.positions['contact-1']).not.toEqual({ x: 200, y: 200 });
    });

    // EdgeEditPopover keeps focus on Invertir button across parent re-render
    fireEvent.click(
      screen.getByRole('button', {
        name: /Editar vínculo Cónyuge entre Martín Ríos y Sofía Méndez/i,
      }),
    );
    const editDialog = screen.getByRole('dialog', { name: 'Editar vínculo' });
    const invertButton = within(editDialog).getByRole('button', { name: 'Invertir' });
    invertButton.focus();
    fireEvent.click(invertButton);
    expect(document.activeElement).toBe(invertButton);
  });
});
