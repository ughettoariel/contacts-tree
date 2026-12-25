import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyStoredGraph, InMemoryGraphRepository } from '../adapters';
import { App } from '../App';
import type { AuthService, AuthUser } from '../auth';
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
  await repository.save('uid-verify-multi', {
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
    uid: 'uid-verify-multi',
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
  await waitFor(() => {
    const martinShell = within(canvas)
      .getByRole('button', { name: /^Martín Ríos/i })
      .closest('.contact-node-shell');
    expect(martinShell).toHaveClass('is-selected');
  });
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

describe('Zero-context verification edge cases for issue #30', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetGoogleSessionForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('clears multi-selection and moves only the dragged card when dragging a non-selected card', async () => {
    const { repository, canvas, viewport, world } = await renderSampleAppWithCloud();

    const martinBtn = within(canvas).getByRole('button', { name: /^Martín Ríos/i });
    const sofiaBtn = within(canvas).getByRole('button', { name: /^Sofía Méndez/i });
    const mateoBtn = within(canvas).getByRole('button', { name: /^Mateo Ríos/i });
    const martinShell = martinBtn.closest<HTMLDivElement>('.contact-node-shell')!;
    const sofiaShell = sofiaBtn.closest<HTMLDivElement>('.contact-node-shell')!;
    const mateoShell = mateoBtn.closest<HTMLDivElement>('.contact-node-shell')!;

    // Multi-select Martín and Sofía
    fireEvent.click(sofiaBtn, { metaKey: true });
    expect(screen.getByText('2 contactos seleccionados')).toBeInTheDocument();

    const initialMartin = readNodePosition(martinShell);
    const initialSofia = readNodePosition(sofiaShell);
    const initialMateo = readNodePosition(mateoShell);
    const { scale } = readWorldTransform(world);

    // Drag Mateo (not in multi-selection)
    dispatchPointer(mateoBtn, 'pointerdown', { pointerId: 31, clientX: 330, clientY: 380 });
    dispatchPointer(viewport, 'pointermove', { pointerId: 31, clientX: 420, clientY: 440 });

    expect(mateoShell).toHaveClass('is-dragging');
    expect(martinShell).not.toHaveClass('is-dragging');
    expect(sofiaShell).not.toHaveClass('is-dragging');
    expect(screen.queryByText(/seleccionadas/i)).not.toBeInTheDocument();

    dispatchPointer(viewport, 'pointerup', { pointerId: 31, clientX: 420, clientY: 440 });

    const expectedDeltaX = Math.round(90 / scale);
    const expectedDeltaY = Math.round(60 / scale);

    expect(readNodePosition(martinShell)).toEqual(initialMartin);
    expect(readNodePosition(sofiaShell)).toEqual(initialSofia);
    expect(readNodePosition(mateoShell)).toEqual({
      x: initialMateo.x + expectedDeltaX,
      y: initialMateo.y + expectedDeltaY,
    });

    // No batch-move undo toast should appear for single-card drag
    const notifications = screen.getByRole('region', { name: 'Notificaciones' });
    expect(within(notifications).queryByText(/Se movieron/i)).not.toBeInTheDocument();

    await waitFor(async () => {
      const saved = await repository.load('uid-verify-multi');
      expect(saved?.positions['contact-1']).toEqual(initialMartin);
      expect(saved?.positions['contact-2']).toEqual(initialSofia);
      expect(saved?.positions['contact-3']).toEqual({
        x: initialMateo.x + expectedDeltaX,
        y: initialMateo.y + expectedDeltaY,
      });
    });
  });

  it('collapses multi-selection to a single card when clicking a multi-selected card without dragging', async () => {
    const { canvas } = await renderSampleAppWithCloud();

    const martinBtn = within(canvas).getByRole('button', { name: /^Martín Ríos/i });
    const sofiaBtn = within(canvas).getByRole('button', { name: /^Sofía Méndez/i });
    const mateoBtn = within(canvas).getByRole('button', { name: /^Mateo Ríos/i });
    const martinShell = martinBtn.closest<HTMLDivElement>('.contact-node-shell')!;
    const sofiaShell = sofiaBtn.closest<HTMLDivElement>('.contact-node-shell')!;

    fireEvent.click(sofiaBtn, { metaKey: true });
    fireEvent.click(mateoBtn, { metaKey: true });
    expect(screen.getByText('3 contactos seleccionados')).toBeInTheDocument();

    // Plain pointerdown -> pointerup -> click on Sofía without moving
    dispatchPointer(sofiaBtn, 'pointerdown', { pointerId: 32, clientX: 460, clientY: 200 });
    dispatchPointer(sofiaBtn, 'pointerup', { pointerId: 32, clientX: 460, clientY: 200 });
    fireEvent.click(sofiaBtn);

    expect(screen.queryByText(/seleccionadas/i)).not.toBeInTheDocument();
    expect(martinShell).not.toHaveClass('is-multi-selected');
    expect(sofiaShell).not.toHaveClass('is-multi-selected');
    expect(sofiaShell).toHaveClass('is-selected');
    expect(screen.getByRole('heading', { level: 2, name: 'Sofía Méndez' })).toBeInTheDocument();
  });

  it('clears multi-selection when switching to tree mode and keeps node dragging disabled in tree mode', async () => {
    const { canvas, viewport } = await renderSampleAppWithCloud();

    const sofiaBtn = within(canvas).getByRole('button', { name: /^Sofía Méndez/i });
    fireEvent.click(sofiaBtn, { metaKey: true });
    expect(screen.getByText('2 contactos seleccionados')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('radio', { name: 'Árbol' }));
    expect(screen.queryByText(/seleccionadas/i)).not.toBeInTheDocument();

    const martinBtnTree = within(canvas).getByRole('button', { name: /^Martín Ríos/i });
    const martinShellTree = martinBtnTree.closest<HTMLDivElement>('.contact-node-shell')!;
    const initialTreePos = readNodePosition(martinShellTree);

    dispatchPointer(martinBtnTree, 'pointerdown', { pointerId: 33, clientX: 200, clientY: 200 });
    dispatchPointer(viewport, 'pointermove', { pointerId: 33, clientX: 320, clientY: 280 });
    expect(martinShellTree).not.toHaveClass('is-dragging');
    dispatchPointer(viewport, 'pointerup', { pointerId: 33, clientX: 320, clientY: 280 });

    expect(readNodePosition(martinShellTree)).toEqual(initialTreePos);
  });

  it('clears dragging state without persisting or showing undo toast on pointercancel during group drag', async () => {
    const { repository, canvas, viewport } = await renderSampleAppWithCloud();

    const martinBtn = within(canvas).getByRole('button', { name: /^Martín Ríos/i });
    const sofiaBtn = within(canvas).getByRole('button', { name: /^Sofía Méndez/i });
    const martinShell = martinBtn.closest<HTMLDivElement>('.contact-node-shell')!;
    const sofiaShell = sofiaBtn.closest<HTMLDivElement>('.contact-node-shell')!;

    fireEvent.click(sofiaBtn, { metaKey: true });
    expect(screen.getByText('2 contactos seleccionados')).toBeInTheDocument();

    const initialMartin = readNodePosition(martinShell);
    const initialSofia = readNodePosition(sofiaShell);

    dispatchPointer(martinBtn, 'pointerdown', { pointerId: 34, clientX: 200, clientY: 200 });
    dispatchPointer(viewport, 'pointermove', { pointerId: 34, clientX: 290, clientY: 250 });
    expect(martinShell).toHaveClass('is-dragging');
    expect(sofiaShell).toHaveClass('is-dragging');

    dispatchPointer(viewport, 'pointercancel', { pointerId: 34, clientX: 290, clientY: 250 });
    expect(martinShell).not.toHaveClass('is-dragging');
    expect(sofiaShell).not.toHaveClass('is-dragging');

    const notifications = screen.getByRole('region', { name: 'Notificaciones' });
    expect(within(notifications).queryByText(/Se movieron/i)).not.toBeInTheDocument();

    const saved = await repository.load('uid-verify-multi');
    expect(saved?.positions['contact-1']).toEqual(initialMartin);
    expect(saved?.positions['contact-2']).toEqual(initialSofia);
  });

  it('restores clean selection state when pointercancel or pinch zoom interrupts an active Shift+Drag marquee', async () => {
    const { canvas, viewport, world } = await renderSampleAppWithCloud();

    fireEvent.click(screen.getByRole('button', { name: 'Ajustar' }));
    const transform = readWorldTransform(world);
    const sofiaShell = within(canvas)
      .getByRole('button', { name: /^Sofía Méndez/i })
      .closest<HTMLDivElement>('.contact-node-shell')!;
    const sofiaWorld = readNodePosition(sofiaShell);

    const startClientX = Math.round((sofiaWorld.x - 110) * transform.scale + transform.x);
    const startClientY = Math.round((sofiaWorld.y - 60) * transform.scale + transform.y);
    const endClientX = Math.round((sofiaWorld.x + 110) * transform.scale + transform.x);
    const endClientY = Math.round((sofiaWorld.y + 60) * transform.scale + transform.y);

    // Start Shift+Drag marquee over Sofía only, then cancel via pointercancel
    dispatchPointer(viewport, 'pointerdown', {
      pointerId: 35,
      shiftKey: true,
      clientX: startClientX,
      clientY: startClientY,
    });
    dispatchPointer(viewport, 'pointermove', {
      pointerId: 35,
      shiftKey: true,
      clientX: endClientX,
      clientY: endClientY,
    });
    expect(screen.getByTestId('canvas-marquee-box')).toBeInTheDocument();

    dispatchPointer(viewport, 'pointercancel', {
      pointerId: 35,
      shiftKey: true,
      clientX: endClientX,
      clientY: endClientY,
    });

    expect(screen.queryByTestId('canvas-marquee-box')).not.toBeInTheDocument();
    expect(sofiaShell).not.toHaveClass('is-multi-selected');
    expect(screen.queryByText(/seleccionadas/i)).not.toBeInTheDocument();
  });

  it('restores clean selection state when a second finger pinch interrupts an active Shift+Drag marquee', async () => {
    const { canvas, viewport, world } = await renderSampleAppWithCloud();

    fireEvent.click(screen.getByRole('button', { name: 'Ajustar' }));
    const transform = readWorldTransform(world);
    const sofiaShell = within(canvas)
      .getByRole('button', { name: /^Sofía Méndez/i })
      .closest<HTMLDivElement>('.contact-node-shell')!;
    const sofiaWorld = readNodePosition(sofiaShell);

    const startClientX = Math.round((sofiaWorld.x - 110) * transform.scale + transform.x);
    const startClientY = Math.round((sofiaWorld.y - 60) * transform.scale + transform.y);
    const endClientX = Math.round((sofiaWorld.x + 110) * transform.scale + transform.x);
    const endClientY = Math.round((sofiaWorld.y + 60) * transform.scale + transform.y);

    dispatchPointer(viewport, 'pointerdown', {
      pointerId: 36,
      shiftKey: true,
      clientX: startClientX,
      clientY: startClientY,
    });
    dispatchPointer(viewport, 'pointermove', {
      pointerId: 36,
      shiftKey: true,
      clientX: endClientX,
      clientY: endClientY,
    });
    expect(screen.getByTestId('canvas-marquee-box')).toBeInTheDocument();

    // Second finger touches down to start pinch zoom
    dispatchPointer(viewport, 'pointerdown', {
      pointerId: 37,
      clientX: endClientX + 80,
      clientY: endClientY,
    });
    dispatchPointer(viewport, 'pointerup', {
      pointerId: 37,
      clientX: endClientX + 80,
      clientY: endClientY,
    });
    dispatchPointer(viewport, 'pointerup', {
      pointerId: 36,
      clientX: endClientX,
      clientY: endClientY,
    });

    expect(screen.queryByTestId('canvas-marquee-box')).not.toBeInTheDocument();
    expect(sofiaShell).not.toHaveClass('is-multi-selected');
    expect(screen.queryByText(/seleccionadas/i)).not.toBeInTheDocument();
  });
});
