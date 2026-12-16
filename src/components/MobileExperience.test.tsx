import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { exportContactsToVCard } from '../core';
import { resetGoogleSessionForTests } from '../integrations';
import { createSampleGraphFixture } from '../test/fixtures';
import {
  applyRubberband,
  computePinchTransform,
  createPinchOrigin,
  shouldDismissSheet,
} from './canvasGestures';

function mockMobileMatchMedia(matches: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: vi.fn((query: string) => ({
      matches,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

function dispatchCanvasPointer(
  target: Element,
  type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
  init: { pointerId: number; clientX: number; clientY: number; button?: number },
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

async function renderPopulatedMobileApp() {
  const fixture = createSampleGraphFixture();
  const vcfText = exportContactsToVCard(fixture.contacts);
  const vcfFile = new File([vcfText], 'iphone-contacts.vcf', { type: 'text/vcard' });
  Object.defineProperty(vcfFile, 'text', { value: () => Promise.resolve(vcfText) });

  render(<App />);
  fireEvent.change(screen.getByLabelText('Seleccionar archivo Apple vCard'), {
    target: { files: [vcfFile] },
  });

  await waitFor(() => {
    expect(screen.getByText('13 contactos')).toBeInTheDocument();
  });
}

describe('Canvas gesture physics and native mobile bottom-sheet UX', () => {
  const originalMatchMedia = window.matchMedia;

  beforeEach(() => {
    window.localStorage.clear();
    resetGoogleSessionForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: originalMatchMedia,
    });
  });

  it('computes focal pinch-to-zoom transforms with clamping and sheet dismissal physics', () => {
    const origin = createPinchOrigin(
      { clientX: 100, clientY: 200 },
      { clientX: 200, clientY: 200 },
      { left: 0, top: 0 },
      { x: 50, y: 40, scale: 1 },
    );

    const zoomedIn = computePinchTransform(
      origin,
      { clientX: 50, clientY: 200 },
      { clientX: 250, clientY: 200 },
      { left: 0, top: 0 },
      0.32,
      2.2,
    );
    expect(zoomedIn.scale).toBe(2);
    // Midpoint stays at x=150: worldAnchorX = (150 - 50) / 1 = 100 -> nextX = 150 - 100 * 2 = -50
    expect(zoomedIn.x).toBe(-50);
    expect(zoomedIn.y).toBe(-120);

    const clampedMax = computePinchTransform(
      origin,
      { clientX: 0, clientY: 200 },
      { clientX: 600, clientY: 200 },
      { left: 0, top: 0 },
      0.32,
      2.2,
    );
    expect(clampedMax.scale).toBe(2.2);

    // Rubber-band resists upward overscroll smoothly without exceeding its dimension asymptote
    const pullSmall = applyRubberband(-40, 240, 0.25);
    const pullLarge = applyRubberband(-400, 240, 0.25);
    expect(pullSmall).toBeLessThan(0);
    expect(Math.abs(pullSmall)).toBeLessThan(40);
    expect(Math.abs(pullLarge)).toBeLessThan(240);

    // Sheet dismisses on sufficient downward distance or fast downward flick
    expect(shouldDismissSheet(30, 0, 520)).toBe(false);
    expect(shouldDismissSheet(190, 0, 520)).toBe(true);
    expect(shouldDismissSheet(45, 1600, 520)).toBe(true);
  });

  it('renders native mobile bottom navigation and bottom sheets for Agenda, Ficha, and Acciones', async () => {
    mockMobileMatchMedia(true);
    await renderPopulatedMobileApp();

    const tabBar = screen.getByRole('navigation', { name: 'Navegación principal' });
    expect(within(tabBar).getByRole('button', { name: 'Mapa' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(within(tabBar).getByRole('button', { name: /Agenda/i })).toBeInTheDocument();
    expect(within(tabBar).getByRole('button', { name: 'Ficha' })).toBeInTheDocument();
    expect(within(tabBar).getByRole('button', { name: 'Acciones' })).toBeInTheDocument();

    // Neither desktop Agenda rail nor desktop Inspector is permanently stacked on mobile
    expect(screen.queryByRole('complementary', { name: 'Bandeja de agenda' })).not.toBeInTheDocument();
    expect(screen.queryByRole('complementary', { name: 'Ficha del contacto' })).not.toBeInTheDocument();

    // Floating selected-contact pill lets the user open Ficha in one tap
    fireEvent.click(screen.getByRole('button', { name: /Abrir ficha de Martín Ríos/i }));
    const inspectorSheet = screen.getByRole('dialog', { name: 'Ficha' });
    expect(within(inspectorSheet).getByRole('heading', { level: 2, name: 'Martín Ríos' })).toBeInTheDocument();
    expect(within(inspectorSheet).getByRole('tab', { name: 'Conexiones' })).toBeInTheDocument();

    // Dismiss sheet via Escape
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Ficha' })).not.toBeInTheDocument();

    // Open Agenda bottom sheet and bring an unlinked contact to the map (auto-closes back to Mapa)
    fireEvent.click(within(tabBar).getByRole('button', { name: /Agenda/i }));
    const agendaSheet = screen.getByRole('dialog', { name: 'Agenda' });
    expect(within(agendaSheet).getByText('Tomás Herrera')).toBeInTheDocument();

    fireEvent.click(within(agendaSheet).getByRole('button', { name: 'Traer a Tomás Herrera al mapa' }));
    expect(screen.queryByRole('dialog', { name: 'Agenda' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Abrir ficha de Tomás Herrera' })).toBeInTheDocument();

    // Open Acciones sheet and toggle couple branches + close with Listo
    fireEvent.click(within(tabBar).getByRole('button', { name: 'Acciones' }));
    const actionsSheet = screen.getByRole('dialog', { name: 'Acciones' });
    fireEvent.click(within(actionsSheet).getByRole('button', { name: /Parejas: ramas/i }));
    expect(within(actionsSheet).getByRole('button', { name: /Parejas: directas/i })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    fireEvent.click(within(actionsSheet).getByRole('button', { name: 'Cerrar Acciones' }));
    expect(screen.queryByRole('dialog', { name: 'Acciones' })).not.toBeInTheDocument();
  });

  it('supports two-finger pinch-to-zoom on TreeCanvas without crashing or getting stuck', async () => {
    mockMobileMatchMedia(true);
    await renderPopulatedMobileApp();

    const canvas = screen.getByRole('main');
    const viewport = canvas.querySelector<HTMLDivElement>('.canvas-viewport')!;
    const zoomReadout = screen.getByText(/^\d+%$/);

    vi.spyOn(viewport, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 390,
      bottom: 700,
      width: 390,
      height: 700,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    const initialZoom = Number.parseInt(zoomReadout.textContent || '100', 10);

    dispatchCanvasPointer(viewport, 'pointerdown', { pointerId: 11, clientX: 150, clientY: 300 });
    dispatchCanvasPointer(viewport, 'pointerdown', { pointerId: 12, clientX: 250, clientY: 300 });
    dispatchCanvasPointer(viewport, 'pointermove', { pointerId: 11, clientX: 90, clientY: 300 });
    dispatchCanvasPointer(viewport, 'pointermove', { pointerId: 12, clientX: 310, clientY: 300 });

    const zoomedValue = Number.parseInt(zoomReadout.textContent || '0', 10);
    expect(zoomedValue).toBeGreaterThan(initialZoom);

    dispatchCanvasPointer(viewport, 'pointerup', { pointerId: 12, clientX: 310, clientY: 300 });
    dispatchCanvasPointer(viewport, 'pointerup', { pointerId: 11, clientX: 90, clientY: 300 });
  });
});
