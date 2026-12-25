import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyStoredGraph, InMemoryGraphRepository } from '../adapters';
import { App } from '../App';
import type { AuthService, AuthUser } from '../auth';
import { exportContactsToVCard } from '../core';
import { resetGoogleSessionForTests } from '../integrations/googleContacts';
import { createSampleGraphFixture } from '../test/fixtures';

function dispatchPointer(
  target: Element,
  type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
  init: {
    pointerId?: number;
    button?: number;
    clientX?: number;
    clientY?: number;
    shiftKey?: boolean;
    metaKey?: boolean;
    ctrlKey?: boolean;
  } = {},
) {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    button: init.button ?? 0,
    clientX: init.clientX ?? 0,
    clientY: init.clientY ?? 0,
    shiftKey: init.shiftKey ?? false,
    metaKey: init.metaKey ?? false,
    ctrlKey: init.ctrlKey ?? false,
  });
  Object.defineProperty(event, 'pointerId', { value: init.pointerId ?? 1 });
  fireEvent(target, event);
}

function readNodePosition(shell: HTMLElement): { x: number; y: number } {
  return {
    x: Number.parseFloat(shell.style.getPropertyValue('--node-x')),
    y: Number.parseFloat(shell.style.getPropertyValue('--node-y')),
  };
}

function readWorldTransform(world: HTMLElement): { x: number; y: number; scale: number } {
  const match = world.style.transform.match(
    /translate3d\(([-\d.]+)px,\s*([-\d.]+)px,\s*0(?:px)?\)\s*scale\(([-\d.]+)\)/,
  );
  return {
    x: Number(match?.[1] ?? 0),
    y: Number(match?.[2] ?? 0),
    scale: Number(match?.[3] ?? 1),
  };
}

async function renderSampleAppWithCloud() {
  const repository = new InMemoryGraphRepository();
  const fixture = createSampleGraphFixture();
  await repository.save('uid-multi', {
    ...createEmptyStoredGraph('2026-12-25T15:00:00.000Z'),
    contacts: fixture.contacts.slice(0, 4),
    edges: fixture.edges.slice(0, 2),
    positions: {
      'contact-1': { x: 200, y: 200 },
      'contact-2': { x: 460, y: 200 },
      'contact-3': { x: 330, y: 380 },
      'contact-4': { x: 760, y: 520 },
    },
    socialLinks: {},
  });

  const signedInUser: AuthUser = {
    uid: 'uid-multi',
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
    expect(screen.getByText('4 contactos')).toBeInTheDocument();
  });

  const canvas = screen.getByRole('main');
  const viewport = canvas.querySelector<HTMLDivElement>('.canvas-viewport')!;
  const world = canvas.querySelector<HTMLDivElement>('.canvas-world')!;
  vi.spyOn(viewport, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    top: 0,
    right: 960,
    bottom: 640,
    width: 960,
    height: 640,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });

  return { repository, canvas, viewport, world };
}

describe('Canvas multi-card selection and group drag', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetGoogleSessionForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('toggles cards with Cmd/Ctrl + Click, shows selection bar, and clears on Limpiar, Escape, or empty canvas click', async () => {
    const { canvas, viewport } = await renderSampleAppWithCloud();

    const martinBtn = within(canvas).getByRole('button', { name: /^Martín Ríos/i });
    const sofiaBtn = within(canvas).getByRole('button', { name: /^Sofía Méndez/i });
    const mateoBtn = within(canvas).getByRole('button', { name: /^Mateo Ríos/i });
    const martinShell = martinBtn.closest<HTMLDivElement>('.contact-node-shell')!;
    const sofiaShell = sofiaBtn.closest<HTMLDivElement>('.contact-node-shell')!;
    const mateoShell = mateoBtn.closest<HTMLDivElement>('.contact-node-shell')!;

    // Initial single selection is Martín Ríos
    expect(martinShell).toHaveClass('is-selected');
    expect(screen.queryByText(/contactos seleccionados/i)).not.toBeInTheDocument();

    // Cmd+Click Sofía adds both Martín and Sofía to multi-selection
    fireEvent.click(sofiaBtn, { metaKey: true });
    expect(screen.getByText('2 contactos seleccionados')).toBeInTheDocument();
    expect(martinShell).toHaveClass('is-multi-selected');
    expect(sofiaShell).toHaveClass('is-multi-selected');

    // Ctrl+Click Mateo adds Mateo -> 3 seleccionadas
    fireEvent.click(mateoBtn, { ctrlKey: true });
    expect(screen.getByText('3 contactos seleccionados')).toBeInTheDocument();
    expect(mateoShell).toHaveClass('is-multi-selected');

    // Cmd+Click Sofía removes Sofía -> back to 2 seleccionadas
    fireEvent.click(sofiaBtn, { metaKey: true });
    expect(screen.getByText('2 contactos seleccionados')).toBeInTheDocument();
    expect(sofiaShell).not.toHaveClass('is-multi-selected');

    // Clicking Limpiar clears multi-selection
    fireEvent.click(screen.getByRole('button', { name: 'Limpiar' }));
    expect(screen.queryByText(/contactos seleccionados/i)).not.toBeInTheDocument();
    expect(martinShell).not.toHaveClass('is-multi-selected');
    expect(mateoShell).not.toHaveClass('is-multi-selected');

    // Re-select 2 cards and clear with Escape
    fireEvent.click(martinBtn);
    fireEvent.click(sofiaBtn, { metaKey: true });
    expect(screen.getByText('2 contactos seleccionados')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByText(/contactos seleccionados/i)).not.toBeInTheDocument();

    // Re-select 2 cards (Sofía is currently selected, so Ctrl+Click Martín) and clear by clicking empty canvas background
    fireEvent.click(martinBtn, { ctrlKey: true });
    expect(screen.getByText('2 contactos seleccionados')).toBeInTheDocument();
    dispatchPointer(viewport, 'pointerdown', { pointerId: 10, clientX: 20, clientY: 20 });
    dispatchPointer(viewport, 'pointerup', { pointerId: 10, clientX: 20, clientY: 20 });
    expect(screen.queryByText(/contactos seleccionados/i)).not.toBeInTheDocument();

    // Normal click selects single card and connection port '+' still works
    fireEvent.click(mateoBtn);
    expect(screen.getByRole('heading', { level: 2, name: 'Mateo Ríos' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Conectar a Mateo Ríos con otro contacto' }));
    expect(screen.getByText(/Elegí otra tarjeta para vincular con Mateo Ríos/i)).toBeInTheDocument();
  });

  it('supports Shift + Drag marquee selection without interfering with normal drag-to-pan', async () => {
    const { canvas, viewport, world } = await renderSampleAppWithCloud();

    const martinShell = within(canvas)
      .getByRole('button', { name: /^Martín Ríos/i })
      .closest<HTMLDivElement>('.contact-node-shell')!;
    const sofiaShell = within(canvas)
      .getByRole('button', { name: /^Sofía Méndez/i })
      .closest<HTMLDivElement>('.contact-node-shell')!;
    const mateoShell = within(canvas)
      .getByRole('button', { name: /^Mateo Ríos/i })
      .closest<HTMLDivElement>('.contact-node-shell')!;

    // Fit to screen after mocking viewport bounds so transform is settled before Shift+Drag
    fireEvent.click(screen.getByRole('button', { name: 'Ajustar' }));
    const transformBefore = readWorldTransform(world);
    const martinWorld = readNodePosition(martinShell);
    const sofiaWorld = readNodePosition(sofiaShell);

    const startClientX = Math.round(
      (Math.min(martinWorld.x, sofiaWorld.x) - 110) * transformBefore.scale + transformBefore.x,
    );
    const startClientY = Math.round(
      (Math.min(martinWorld.y, sofiaWorld.y) - 60) * transformBefore.scale + transformBefore.y,
    );
    const endClientX = Math.round(
      (Math.max(martinWorld.x, sofiaWorld.x) + 110) * transformBefore.scale + transformBefore.x,
    );
    const endClientY = Math.round(
      (Math.max(martinWorld.y, sofiaWorld.y) + 60) * transformBefore.scale + transformBefore.y,
    );

    // Shift+Drag draws marquee rectangle and selects intersecting cards without panning
    dispatchPointer(viewport, 'pointerdown', {
      pointerId: 11,
      shiftKey: true,
      clientX: startClientX,
      clientY: startClientY,
    });
    dispatchPointer(viewport, 'pointermove', {
      pointerId: 11,
      shiftKey: true,
      clientX: endClientX,
      clientY: endClientY,
    });

    expect(screen.getByTestId('canvas-marquee-box')).toBeInTheDocument();
    expect(readWorldTransform(world)).toEqual(transformBefore);

    dispatchPointer(viewport, 'pointerup', {
      pointerId: 11,
      shiftKey: true,
      clientX: endClientX,
      clientY: endClientY,
    });

    expect(screen.queryByTestId('canvas-marquee-box')).not.toBeInTheDocument();
    expect(screen.getByText('2 contactos seleccionados')).toBeInTheDocument();
    expect(martinShell).toHaveClass('is-multi-selected');
    expect(sofiaShell).toHaveClass('is-multi-selected');
    expect(mateoShell).not.toHaveClass('is-multi-selected');

    // Plain drag without Shift still pans the canvas and keeps the multi-selection intact
    dispatchPointer(viewport, 'pointerdown', {
      pointerId: 12,
      clientX: 40,
      clientY: 40,
    });
    dispatchPointer(viewport, 'pointermove', {
      pointerId: 12,
      clientX: 110,
      clientY: 95,
    });
    dispatchPointer(viewport, 'pointerup', {
      pointerId: 12,
      clientX: 110,
      clientY: 95,
    });

    const transformAfterPan = readWorldTransform(world);
    expect(transformAfterPan.x).toBe(transformBefore.x + 70);
    expect(transformAfterPan.y).toBe(transformBefore.y + 55);
    expect(screen.getByText('2 contactos seleccionados')).toBeInTheDocument();
  });

  it('drags all multi-selected cards together preserving relative offsets, persists to cloud, and restores with a single Undo', async () => {
    const { repository, canvas, viewport, world } = await renderSampleAppWithCloud();

    const martinBtn = within(canvas).getByRole('button', { name: /^Martín Ríos/i });
    const sofiaBtn = within(canvas).getByRole('button', { name: /^Sofía Méndez/i });
    const mateoBtn = within(canvas).getByRole('button', { name: /^Mateo Ríos/i });
    const martinShell = martinBtn.closest<HTMLDivElement>('.contact-node-shell')!;
    const sofiaShell = sofiaBtn.closest<HTMLDivElement>('.contact-node-shell')!;
    const mateoShell = mateoBtn.closest<HTMLDivElement>('.contact-node-shell')!;

    // Select Martín, Sofía, and Mateo
    fireEvent.click(sofiaBtn, { metaKey: true });
    fireEvent.click(mateoBtn, { metaKey: true });
    expect(screen.getByText('3 contactos seleccionados')).toBeInTheDocument();

    const initialMartin = readNodePosition(martinShell);
    const initialSofia = readNodePosition(sofiaShell);
    const initialMateo = readNodePosition(mateoShell);
    const { scale } = readWorldTransform(world);

    // Drag Martín by (+100, +60) in screen pixels
    dispatchPointer(martinBtn, 'pointerdown', { pointerId: 15, clientX: 200, clientY: 200 });
    dispatchPointer(viewport, 'pointermove', { pointerId: 15, clientX: 300, clientY: 260 });

    // All three cards show is-dragging while dragging
    expect(martinShell).toHaveClass('is-dragging');
    expect(sofiaShell).toHaveClass('is-dragging');
    expect(mateoShell).toHaveClass('is-dragging');

    dispatchPointer(viewport, 'pointerup', { pointerId: 15, clientX: 300, clientY: 260 });

    const expectedDeltaX = Math.round(100 / scale);
    const expectedDeltaY = Math.round(60 / scale);

    expect(readNodePosition(martinShell)).toEqual({
      x: initialMartin.x + expectedDeltaX,
      y: initialMartin.y + expectedDeltaY,
    });
    expect(readNodePosition(sofiaShell)).toEqual({
      x: initialSofia.x + expectedDeltaX,
      y: initialSofia.y + expectedDeltaY,
    });
    expect(readNodePosition(mateoShell)).toEqual({
      x: initialMateo.x + expectedDeltaX,
      y: initialMateo.y + expectedDeltaY,
    });

    // Multi-selection remains active after group drag
    expect(screen.getByText('3 contactos seleccionados')).toBeInTheDocument();

    // Updated positions are persisted to cloud storage
    await waitFor(async () => {
      const saved = await repository.load('uid-multi');
      expect(saved?.positions['contact-1']).toEqual({
        x: initialMartin.x + expectedDeltaX,
        y: initialMartin.y + expectedDeltaY,
      });
      expect(saved?.positions['contact-2']).toEqual({
        x: initialSofia.x + expectedDeltaX,
        y: initialSofia.y + expectedDeltaY,
      });
      expect(saved?.positions['contact-3']).toEqual({
        x: initialMateo.x + expectedDeltaX,
        y: initialMateo.y + expectedDeltaY,
      });
    });

    // Single Undo restores all 3 cards at once
    const notifications = screen.getByRole('region', { name: 'Notificaciones' });
    expect(within(notifications).getByText('Se movieron 3 tarjetas.')).toBeInTheDocument();
    fireEvent.click(within(notifications).getByRole('button', { name: 'Deshacer' }));

    expect(readNodePosition(martinShell)).toEqual(initialMartin);
    expect(readNodePosition(sofiaShell)).toEqual(initialSofia);
    expect(readNodePosition(mateoShell)).toEqual(initialMateo);

    await waitFor(async () => {
      const saved = await repository.load('uid-multi');
      expect(saved?.positions['contact-1']).toEqual(initialMartin);
      expect(saved?.positions['contact-2']).toEqual(initialSofia);
      expect(saved?.positions['contact-3']).toEqual(initialMateo);
    });
  });

  it('preserves two-finger pinch zoom and cancels any active marquee when a second finger touches down', async () => {
    const fixture = createSampleGraphFixture();
    const vcfText = exportContactsToVCard(fixture.contacts);
    const vcfFile = new File([vcfText], 'agenda.vcf', { type: 'text/vcard' });
    Object.defineProperty(vcfFile, 'text', { value: () => Promise.resolve(vcfText) });

    render(<App />);
    fireEvent.change(screen.getByLabelText('Seleccionar archivo Apple vCard'), {
      target: { files: [vcfFile] },
    });
    await waitFor(() => {
      expect(screen.getByText('13 contactos')).toBeInTheDocument();
    });

    const canvas = screen.getByRole('main');
    const viewport = canvas.querySelector<HTMLDivElement>('.canvas-viewport')!;
    const initialZoom = Number(viewport.getAttribute('data-zoom-percent'));

    dispatchPointer(viewport, 'pointerdown', {
      pointerId: 21,
      shiftKey: true,
      clientX: 200,
      clientY: 200,
    });
    dispatchPointer(viewport, 'pointermove', {
      pointerId: 21,
      shiftKey: true,
      clientX: 240,
      clientY: 230,
    });
    expect(screen.getByTestId('canvas-marquee-box')).toBeInTheDocument();

    dispatchPointer(viewport, 'pointerdown', { pointerId: 22, clientX: 300, clientY: 200 });
    expect(screen.queryByTestId('canvas-marquee-box')).not.toBeInTheDocument();
    dispatchPointer(viewport, 'pointermove', { pointerId: 22, clientX: 420, clientY: 200 });
    dispatchPointer(viewport, 'pointerup', { pointerId: 22, clientX: 420, clientY: 200 });
    dispatchPointer(viewport, 'pointerup', { pointerId: 21, clientX: 240, clientY: 230 });

    const zoomedPercent = Number(viewport.getAttribute('data-zoom-percent'));
    expect(zoomedPercent).toBeGreaterThan(initialZoom);
  });
});
