import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../App';
import { exportContactsToVCard } from '../../core';
import { resetGoogleSessionForTests } from '../../integrations';
import { createSampleGraphFixture } from '../../test/fixtures';
import { AgendaTray } from '../AgendaTray';
import { ConnectionsTab } from '../inspector/ConnectionsTab';
import { SocialLinksSection } from '../inspector/SocialLinksSection';
import { MobileBottomSheet } from '../MobileBottomSheet';
import { SocialMatchQueue } from '../social/SocialMatchQueue';
import { MobileQuickConnectSheet } from './MobileQuickConnectSheet';
import { SwipeActionCard } from './SwipeActionCard';
import { SwipeActionGroup } from './SwipeActionGroup';
import {
  computeSwipeVisualOffset,
  getTrayWidth,
  resolveSwipeAxisLock,
  resolveSwipeSnapSide,
} from './swipePhysics';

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
  init: { pointerId?: number; clientX: number; clientY: number; button?: number },
) {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    button: init.button ?? 0,
    clientX: init.clientX,
    clientY: init.clientY,
  });
  Object.defineProperty(event, 'pointerId', { value: init.pointerId ?? 1 });
  fireEvent(target, event);
}

async function renderPopulatedApp() {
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

describe('Mobile swipe physics, SwipeActionCard, QuickConnect, and rollout', () => {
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

  it('locks gesture direction strictly, rubber-bands edges, and resolves snap thresholds', () => {
    expect(resolveSwipeAxisLock(4, 2)).toBe('pending');
    expect(resolveSwipeAxisLock(20, 6)).toBe('horizontal');
    expect(resolveSwipeAxisLock(10, 12)).toBe('vertical');
    expect(resolveSwipeAxisLock(11, 10)).toBe('vertical');

    const twoActionWidth = getTrayWidth(2);
    expect(computeSwipeVisualOffset(-80, twoActionWidth, 0)).toBe(-80);
    // Past trailing width applies elastic resistance rather than hard stop or 1:1 runaway
    const overshotLeft = computeSwipeVisualOffset(-(twoActionWidth + 120), twoActionWidth, 0);
    expect(overshotLeft).toBeLessThan(-twoActionWidth);
    expect(overshotLeft).toBeGreaterThan(-(twoActionWidth + 120));
    // Pulling right with no leading tray resists gently
    const resistedRight = computeSwipeVisualOffset(80, twoActionWidth, 0);
    expect(resistedRight).toBeGreaterThan(0);
    expect(resistedRight).toBeLessThan(25);

    expect(resolveSwipeSnapSide(-20, 0, twoActionWidth, 0, null)).toBeNull();
    expect(resolveSwipeSnapSide(-80, 0, twoActionWidth, 0, null)).toBe('trailing');
    expect(resolveSwipeSnapSide(-24, -650, twoActionWidth, 0, null)).toBe('trailing');
    expect(resolveSwipeSnapSide(-100, 600, twoActionWidth, 0, 'trailing')).toBeNull();
    expect(resolveSwipeSnapSide(40, 0, twoActionWidth, 86, null)).toBe('leading');
  });

  it('handles horizontal reveal, vertical scroll lock, single-open coordination, and keyboard fallback in SwipeActionCard', () => {
    const onSelectFirst = vi.fn();
    const onEditFirst = vi.fn();
    const onDeleteFirst = vi.fn();
    const onDeleteSecond = vi.fn();

    render(
      <SwipeActionGroup>
        <SwipeActionCard
          cardId="row-1"
          itemLabel="Sofía Méndez"
          trailingActions={[
            {
              id: 'edit',
              label: 'Editar',
              ariaLabel: 'Editar Sofía Méndez',
              tone: 'secondary',
              onAction: onEditFirst,
            },
            {
              id: 'delete',
              label: 'Quitar',
              ariaLabel: 'Quitar Sofía Méndez',
              tone: 'danger',
              onAction: onDeleteFirst,
            },
          ]}
        >
          <button type="button" onClick={onSelectFirst}>
            Sofía Méndez
          </button>
        </SwipeActionCard>

        <SwipeActionCard
          cardId="row-2"
          itemLabel="Mateo Ríos"
          trailingActions={[
            {
              id: 'delete',
              label: 'Quitar',
              ariaLabel: 'Quitar Mateo Ríos',
              tone: 'danger',
              onAction: onDeleteSecond,
            },
          ]}
        >
          <button type="button">Mateo Ríos</button>
        </SwipeActionCard>
      </SwipeActionGroup>,
    );

    const card1 = document.querySelector<HTMLElement>('[data-swipe-card-id="row-1"]')!;
    const card2 = document.querySelector<HTMLElement>('[data-swipe-card-id="row-2"]')!;
    const surface1 = card1.querySelector<HTMLElement>('.swipe-card-surface')!;
    const surface2 = card2.querySelector<HTMLElement>('.swipe-card-surface')!;

    // Vertical drag must NOT open the swipe card
    dispatchPointer(surface1, 'pointerdown', { pointerId: 1, clientX: 200, clientY: 100 });
    dispatchPointer(surface1, 'pointermove', { pointerId: 1, clientX: 190, clientY: 160 });
    dispatchPointer(surface1, 'pointerup', { pointerId: 1, clientX: 190, clientY: 160 });
    expect(card1.dataset.swipeState).toBe('closed');

    // Horizontal swipe left opens row-1 trailing actions
    dispatchPointer(surface1, 'pointerdown', { pointerId: 2, clientX: 260, clientY: 100 });
    dispatchPointer(surface1, 'pointermove', { pointerId: 2, clientX: 160, clientY: 102 });
    dispatchPointer(surface1, 'pointerup', { pointerId: 2, clientX: 160, clientY: 102 });
    expect(card1.dataset.swipeState).toBe('trailing');

    const editBtn = screen.getByRole('button', { name: 'Editar Sofía Méndez' });
    expect(editBtn).toHaveAttribute('tabindex', '0');

    // Swiping row-2 automatically closes row-1 (single-open-row coordination)
    dispatchPointer(surface2, 'pointerdown', { pointerId: 3, clientX: 260, clientY: 180 });
    dispatchPointer(surface2, 'pointermove', { pointerId: 3, clientX: 170, clientY: 182 });
    dispatchPointer(surface2, 'pointerup', { pointerId: 3, clientX: 170, clientY: 182 });
    expect(card1.dataset.swipeState).toBe('closed');
    expect(card2.dataset.swipeState).toBe('trailing');

    // Keyboard accessible actions trigger opens row-1, Escape closes it
    const toggleBtn = screen.getByRole('button', { name: 'Acciones para Sofía Méndez' });
    fireEvent.click(toggleBtn);
    expect(toggleBtn).toHaveAttribute('aria-expanded', 'true');
    expect(card1.dataset.swipeState).toBe('trailing');
    expect(card2.dataset.swipeState).toBe('closed');

    // Tapping foreground surface while open closes the tray instead of navigating
    fireEvent.click(screen.getByRole('button', { name: 'Sofía Méndez' }));
    expect(onSelectFirst).not.toHaveBeenCalled();
    expect(card1.dataset.swipeState).toBe('closed');

    // Re-open via trigger and activate Editar action
    fireEvent.click(toggleBtn);
    fireEvent.click(screen.getByRole('button', { name: 'Editar Sofía Méndez' }));
    expect(onEditFirst).toHaveBeenCalledTimes(1);
    expect(card1.dataset.swipeState).toBe('closed');
  });

  it('connects two contacts in two taps via MobileQuickConnectSheet', () => {
    const fixture = createSampleGraphFixture();
    const sourceContact = fixture.contacts[0];
    const onCreateEdge = vi.fn();
    const onClose = vi.fn();

    render(
      <MobileQuickConnectSheet
        isOpen
        sourceContact={sourceContact}
        allContacts={fixture.contacts}
        edges={fixture.edges}
        onCreateEdge={onCreateEdge}
        onClose={onClose}
      />,
    );

    const dialog = screen.getByRole('dialog', { name: 'Conectar contacto' });
    const searchInput = within(dialog).getByRole('searchbox', {
      name: 'Buscar contacto para conectar',
    });
    fireEvent.change(searchInput, { target: { value: 'Tomás' } });

    // Tap 1: select target contact
    fireEvent.click(within(dialog).getByRole('button', { name: /Tomás Herrera/i }));
    expect(within(dialog).getByText('Elegí cómo se vincula con Martín')).toBeInTheDocument();

    // Tap 2: select relationship preset -> creates bidirectional edge and closes sheet
    fireEvent.click(within(dialog).getByRole('button', { name: 'Amigo/a' }));
    expect(onCreateEdge).toHaveBeenCalledWith('contact-1', 'contact-12', 'friend', 'friend');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('disambiguates inner list scroll from sheet swipe-to-dismiss in MobileBottomSheet', () => {
    const onClose = vi.fn();
    render(
      <MobileBottomSheet isOpen title="Ficha" onClose={onClose}>
        <div style={{ height: '1000px' }}>Contenido largo</div>
      </MobileBottomSheet>,
    );

    const dialog = screen.getByRole('dialog', { name: 'Ficha' });
    const body = dialog.querySelector<HTMLDivElement>('.mobile-sheet-body')!;

    // When scrolled down (scrollTop > 0), pulling down MUST NOT dismiss the sheet
    Object.defineProperty(body, 'scrollTop', { value: 120, configurable: true });
    dispatchPointer(body, 'pointerdown', { pointerId: 1, clientX: 180, clientY: 200 });
    dispatchPointer(body, 'pointermove', { pointerId: 1, clientX: 180, clientY: 420 });
    dispatchPointer(body, 'pointerup', { pointerId: 1, clientX: 180, clientY: 420 });
    expect(onClose).not.toHaveBeenCalled();

    // Horizontal swipe inside body at scrollTop === 0 MUST NOT dismiss the sheet
    Object.defineProperty(body, 'scrollTop', { value: 0, configurable: true });
    dispatchPointer(body, 'pointerdown', { pointerId: 2, clientX: 240, clientY: 200 });
    dispatchPointer(body, 'pointermove', { pointerId: 2, clientX: 120, clientY: 220 });
    dispatchPointer(body, 'pointerup', { pointerId: 2, clientX: 120, clientY: 220 });
    expect(onClose).not.toHaveBeenCalled();

    // Clean downward pull at scrollTop === 0 dismisses the sheet
    dispatchPointer(body, 'pointerdown', { pointerId: 3, clientX: 180, clientY: 200 });
    dispatchPointer(body, 'pointermove', { pointerId: 3, clientX: 182, clientY: 220 });
    dispatchPointer(body, 'pointermove', { pointerId: 3, clientX: 184, clientY: 430 });
    dispatchPointer(body, 'pointerup', { pointerId: 3, clientX: 184, clientY: 430 });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('uses compact swipe rows on mobile ConnectionsTab, SocialLinksSection, AgendaTray, and SocialMatchQueue while keeping desktop inline controls', () => {
    const fixture = createSampleGraphFixture();
    const contactsById = new Map(fixture.contacts.map((contact) => [contact.id, contact]));
    const martin = fixture.contacts[0];

    const onEditEdge = vi.fn();
    const onDeleteEdge = vi.fn();
    const onRemoveSocial = vi.fn();

    // Mobile ConnectionsTab + SocialLinksSection: no inline Editar/Quitar button stacks until revealed
    const { rerender } = render(
      <ConnectionsTab
        fieldIdPrefix="mob"
        selectedContact={martin}
        fullName="Martín Ríos"
        allContacts={fixture.contacts}
        allContactsById={contactsById}
        edges={fixture.edges}
        socialLinks={[
          {
            platform: 'github',
            handle: '@tincho',
            url: 'https://github.com/tincho',
            verifiedAt: '2026-01-01T00:00:00.000Z',
          },
        ]}
        isMobileLayout
        onSelectContact={vi.fn()}
        onCreateEdge={vi.fn()}
        onDeleteEdge={onDeleteEdge}
        onEditEdge={onEditEdge}
        onRemoveSocialLink={onRemoveSocial}
        onOpenSocialImporter={vi.fn()}
      />,
    );

    expect(screen.getByText('Deslizá una fila para editar o quitar')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Editar vínculo con Sofía Méndez' })).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Quitar perfil de GitHub (@tincho)' }),
    ).toBeNull();

    // Open mobile connection row via accessible trigger
    fireEvent.click(screen.getByRole('button', { name: 'Acciones para vínculo con Sofía Méndez' }));
    fireEvent.click(screen.getByRole('button', { name: 'Editar vínculo con Sofía Méndez' }));
    expect(onEditEdge).toHaveBeenCalledWith('edge-1');

    // Open mobile social row via accessible trigger
    fireEvent.click(
      screen.getByRole('button', { name: 'Acciones para perfil de GitHub (@tincho)' }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Quitar perfil de GitHub (@tincho)' }));
    expect(onRemoveSocial).toHaveBeenCalledTimes(1);

    // Desktop ConnectionsTab keeps inline Editar and Quitar buttons directly visible
    rerender(
      <ConnectionsTab
        fieldIdPrefix="desk"
        selectedContact={martin}
        fullName="Martín Ríos"
        allContacts={fixture.contacts}
        allContactsById={contactsById}
        edges={fixture.edges}
        socialLinks={[
          {
            platform: 'github',
            handle: '@tincho',
            url: 'https://github.com/tincho',
            verifiedAt: '2026-01-01T00:00:00.000Z',
          },
        ]}
        isMobileLayout={false}
        onSelectContact={vi.fn()}
        onCreateEdge={vi.fn()}
        onDeleteEdge={onDeleteEdge}
        onEditEdge={onEditEdge}
        onRemoveSocialLink={onRemoveSocial}
        onOpenSocialImporter={vi.fn()}
      />,
    );

    expect(screen.queryByText('Deslizá una fila para editar o quitar')).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Editar vínculo con Sofía Méndez' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Quitar perfil de GitHub (@tincho)' }),
    ).toBeInTheDocument();

    // Mobile AgendaTray has no desktop drag copy and supports tap-to-bring + swipe Ver ficha
    const onBring = vi.fn();
    const onSelect = vi.fn();
    const unlinkedContacts = fixture.contacts.slice(11);
    const { unmount: unmountAgenda } = render(
      <AgendaTray
        contacts={unlinkedContacts}
        totalCount={fixture.contacts.length}
        unlinkedCount={unlinkedContacts.length}
        noPhotoCount={fixture.contacts.length}
        trayFilter="unlinked"
        searchQuery=""
        selectedContactId="contact-1"
        visibleOnCanvasIds={new Set(['contact-1'])}
        isCollapsed={false}
        embeddedInSheet
        onToggleCollapse={vi.fn()}
        onTrayFilterChange={vi.fn()}
        onSearchQueryChange={vi.fn()}
        onSelectContact={onSelect}
        onBringToCanvas={onBring}
        onTrayDragStart={vi.fn()}
        onTrayDragEnd={vi.fn()}
      />,
    );

    expect(screen.queryByText(/Arrastrá al mapa/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Tomás Herrera, traer al mapa' }));
    expect(onBring).toHaveBeenCalledWith('contact-12');
    fireEvent.click(screen.getByRole('button', { name: 'Acciones para Tomás Herrera' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ver ficha de Tomás Herrera' }));
    expect(onSelect).toHaveBeenCalledWith('contact-12');
    unmountAgenda();

    // Mobile SocialMatchQueue supports quick confirm and swipe-to-dismiss
    const onConfirmSuggestion = vi.fn();
    const onDismissSuggestion = vi.fn();
    render(
      <SocialMatchQueue
        headingId="queue-mob"
        isMobileLayout
        suggestions={[
          {
            id: 'sug-1',
            contactId: 'contact-1',
            score: 0.96,
            reason: 'exact-name',
            reasonLabel: 'Nombre exacto',
            profile: {
              platform: 'github',
              handle: 'tincho',
              displayName: 'Martín Ríos',
              url: 'https://github.com/tincho',
            },
          },
        ]}
        contactsById={contactsById}
        hasParsedProfiles
        onConfirmSuggestion={onConfirmSuggestion}
        onDismissSuggestion={onDismissSuggestion}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Acciones para GitHub para Martín Ríos' }));
    fireEvent.click(screen.getByRole('button', { name: 'Descartar GitHub para Martín Ríos' }));
    expect(onDismissSuggestion).toHaveBeenCalledWith('sug-1');

    // Direct SocialLinksSection desktop sanity check
    render(
      <SocialLinksSection
        headingId="soc-desk"
        contactId="contact-1"
        isMobileLayout={false}
        socialLinks={[]}
        onRemoveSocialLink={vi.fn()}
        onOpenSocialImporter={vi.fn()}
      />,
    );
  });

  it('shows compact Ajustar pill and Conectar quick-connect flow on mobile App, and preserves full zoom bar on desktop App', async () => {
    mockMobileMatchMedia(true);
    const { unmount } = render(<App />);
    const fixture = createSampleGraphFixture();
    const vcfText = exportContactsToVCard(fixture.contacts);
    const vcfFile = new File([vcfText], 'iphone-contacts.vcf', { type: 'text/vcard' });
    Object.defineProperty(vcfFile, 'text', { value: () => Promise.resolve(vcfText) });

    fireEvent.change(screen.getByLabelText('Seleccionar archivo Apple vCard'), {
      target: { files: [vcfFile] },
    });
    await waitFor(() => {
      expect(screen.getByText('13 contactos')).toBeInTheDocument();
    });

    // Mobile canvas replaces bulky - 34% + bar with compact Ajustar button
    expect(screen.getByRole('button', { name: 'Ajustar mapa a la pantalla' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Alejar mapa' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Acercar mapa' })).not.toBeInTheDocument();

    // Selected contact bar offers direct Conectar flow
    fireEvent.click(screen.getByRole('button', { name: 'Conectar a Martín Ríos' }));
    const connectSheet = screen.getByRole('dialog', { name: 'Conectar contacto' });
    fireEvent.click(within(connectSheet).getByRole('button', { name: /Tomás Herrera/i }));
    fireEvent.click(within(connectSheet).getByRole('button', { name: 'Colega' }));

    expect(screen.queryByRole('dialog', { name: 'Conectar contacto' })).not.toBeInTheDocument();

    // Verify the new edge appears immediately in Martín's Ficha (9 connections instead of 8)
    fireEvent.click(screen.getByRole('button', { name: 'Ver ficha de Martín Ríos' }));
    const inspectorSheet = screen.getByRole('dialog', { name: 'Ficha' });
    expect(within(inspectorSheet).getByText('Vínculos bidireccionales (9)')).toBeInTheDocument();
    expect(within(inspectorSheet).getByText('Tomás Herrera')).toBeInTheDocument();
    unmount();

    // Desktop App keeps full - % + Ajustar controls and inline inspector buttons
    mockMobileMatchMedia(false);
    await renderPopulatedApp();
    expect(screen.getByRole('button', { name: 'Alejar mapa' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Acercar mapa' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Editar vínculo con Sofía Méndez' })).toBeInTheDocument();
  });
});
