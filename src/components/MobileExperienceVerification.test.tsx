import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { exportContactsToVCard } from '../core';
import { resetGoogleSessionForTests } from '../integrations';
import { createSampleGraphFixture } from '../test/fixtures';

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

function dispatchPointer(
  target: Element | Document | Window,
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

describe('Zero-context verification edge cases for issue #13', () => {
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

  it('keeps focus inside the Agenda search input while typing on mobile', async () => {
    mockMobileMatchMedia(true);
    await renderPopulatedMobileApp();

    const tabBar = screen.getByRole('navigation', { name: 'Navegación principal' });
    fireEvent.click(within(tabBar).getByRole('button', { name: /Agenda/i }));

    const agendaSheet = screen.getByRole('dialog', { name: 'Agenda' });
    const searchInput = within(agendaSheet).getByRole('searchbox', {
      name: /Buscar contacto por nombre o empresa/i,
    });

    await new Promise((resolve) => window.requestAnimationFrame(() => resolve(undefined)));
    searchInput.focus();
    expect(document.activeElement).toBe(searchInput);

    fireEvent.change(searchInput, { target: { value: 'Tomás' } });
    await new Promise((resolve) => window.requestAnimationFrame(() => resolve(undefined)));

    expect(document.activeElement).toBe(searchInput);
  });

  it('does not leak a pointer from a node press released outside the viewport into ghost pinch-to-zoom', async () => {
    mockMobileMatchMedia(true);
    await renderPopulatedMobileApp();

    const main = screen.getByRole('main');
    const viewport = main.querySelector<HTMLDivElement>('.canvas-viewport')!;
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

    fireEvent.click(screen.getByRole('radio', { name: 'Árbol' }));
    const initialZoom = Number.parseInt(zoomReadout.textContent || '100', 10);

    const nodeButton = main.querySelector<HTMLButtonElement>('.contact-node')!;
    dispatchPointer(nodeButton, 'pointerdown', { pointerId: 21, clientX: 120, clientY: 200 });
    dispatchPointer(window, 'pointerup', { pointerId: 21, clientX: 120, clientY: 820 });

    dispatchPointer(viewport, 'pointerdown', { pointerId: 22, clientX: 200, clientY: 200 });
    dispatchPointer(viewport, 'pointermove', { pointerId: 22, clientX: 350, clientY: 200 });
    dispatchPointer(viewport, 'pointerup', { pointerId: 22, clientX: 350, clientY: 200 });

    const zoomAfterSingleFingerPan = Number.parseInt(zoomReadout.textContent || '0', 10);
    expect(zoomAfterSingleFingerPan).toBe(initialZoom);
    expect(viewport).not.toHaveClass('is-panning');
  });

  it('cleans up wire-port pointer state when released outside the canvas viewport', async () => {
    mockMobileMatchMedia(false);
    await renderPopulatedMobileApp();

    const main = screen.getByRole('main');
    const viewport = main.querySelector<HTMLDivElement>('.canvas-viewport')!;
    const portButton = screen.getByRole('button', {
      name: 'Conectar a Martín Ríos con otro contacto',
    });

    dispatchPointer(portButton, 'pointerdown', { pointerId: 31, clientX: 200, clientY: 200 });
    dispatchPointer(window, 'pointerup', { pointerId: 31, clientX: 200, clientY: 900 });
    dispatchPointer(viewport, 'pointermove', { pointerId: 31, clientX: 340, clientY: 240 });

    expect(main.querySelector('.wire-preview-path')).toBeNull();
  });
});
