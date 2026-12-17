import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { MobileBottomSheet } from '../MobileBottomSheet';
import { SwipeActionCard } from './SwipeActionCard';
import { SwipeActionGroup } from './SwipeActionGroup';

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

describe('Zero-context verification edge cases for issue #18', () => {
  it('ignores a second pointer touching SwipeActionCard while a horizontal drag is already active', () => {
    render(
      <SwipeActionGroup>
        <SwipeActionCard
          cardId="row-multi"
          itemLabel="Sofía Méndez"
          trailingActions={[
            {
              id: 'delete',
              label: 'Quitar',
              ariaLabel: 'Quitar Sofía Méndez',
              tone: 'danger',
              onAction: vi.fn(),
            },
          ]}
        >
          <button type="button">Sofía Méndez</button>
        </SwipeActionCard>
      </SwipeActionGroup>,
    );

    const card = document.querySelector<HTMLElement>('[data-swipe-card-id="row-multi"]')!;
    const surface = card.querySelector<HTMLElement>('.swipe-card-surface')!;

    // Pointer 1 starts dragging horizontally
    dispatchPointer(surface, 'pointerdown', { pointerId: 1, clientX: 260, clientY: 100 });
    dispatchPointer(surface, 'pointermove', { pointerId: 1, clientX: 200, clientY: 102 });
    expect(card.dataset.swipeLocking).toBe('true');

    // Second finger touches down and lifts without moving; primary drag should stay intact and settle cleanly
    dispatchPointer(surface, 'pointerdown', { pointerId: 2, clientX: 150, clientY: 102 });
    dispatchPointer(surface, 'pointerup', { pointerId: 2, clientX: 150, clientY: 102 });
    dispatchPointer(surface, 'pointerup', { pointerId: 1, clientX: 200, clientY: 102 });

    expect(card.dataset.swipeLocking).toBeUndefined();
    expect(card).not.toHaveClass('is-dragging');
    expect(card.dataset.swipeState).toBe('trailing');
  });

  it('ignores a second pointer touching MobileBottomSheet while a dismiss drag is active', () => {
    const onClose = vi.fn();
    render(
      <MobileBottomSheet isOpen title="Ficha" onClose={onClose}>
        <div>Contenido</div>
      </MobileBottomSheet>,
    );

    const dialog = screen.getByRole('dialog', { name: 'Ficha' });
    const body = dialog.querySelector<HTMLDivElement>('.mobile-sheet-body')!;
    Object.defineProperty(body, 'scrollTop', { value: 0, configurable: true });

    // Pointer 1 engages downward pull
    dispatchPointer(body, 'pointerdown', { pointerId: 1, clientX: 180, clientY: 200 });
    dispatchPointer(body, 'pointermove', { pointerId: 1, clientX: 180, clientY: 225 });
    dispatchPointer(body, 'pointermove', { pointerId: 1, clientX: 180, clientY: 280 });
    expect(dialog).toHaveClass('is-dragging');

    // Pointer 2 touches down and lifts without dragging; pointer 1 releases below dismiss threshold
    dispatchPointer(body, 'pointerdown', { pointerId: 2, clientX: 220, clientY: 280 });
    dispatchPointer(body, 'pointerup', { pointerId: 2, clientX: 220, clientY: 280 });
    dispatchPointer(body, 'pointerup', { pointerId: 1, clientX: 180, clientY: 280 });

    expect(dialog).not.toHaveClass('is-dragging');
    expect(dialog.style.transform).toBe('');
  });

  it('closes only the open SwipeActionCard on Escape without dismissing the parent MobileBottomSheet', () => {
    const onCloseSheet = vi.fn();
    render(
      <MobileBottomSheet isOpen title="Ficha" onClose={onCloseSheet}>
        <SwipeActionGroup>
          <SwipeActionCard
            cardId="nested-1"
            itemLabel="vínculo con Sofía Méndez"
            trailingActions={[
              {
                id: 'edit',
                label: 'Editar',
                ariaLabel: 'Editar vínculo con Sofía Méndez',
                tone: 'secondary',
                onAction: vi.fn(),
              },
            ]}
          >
            <button type="button">Sofía Méndez</button>
          </SwipeActionCard>
        </SwipeActionGroup>
      </MobileBottomSheet>,
    );

    const card = document.querySelector<HTMLElement>('[data-swipe-card-id="nested-1"]')!;
    const surface = card.querySelector<HTMLElement>('.swipe-card-surface')!;

    // Open swipe card via horizontal swipe (focus remains on sheet/document, not inside tray)
    dispatchPointer(surface, 'pointerdown', { pointerId: 1, clientX: 260, clientY: 120 });
    dispatchPointer(surface, 'pointermove', { pointerId: 1, clientX: 160, clientY: 120 });
    dispatchPointer(surface, 'pointerup', { pointerId: 1, clientX: 160, clientY: 120 });
    expect(card.dataset.swipeState).toBe('trailing');

    // Pressing Escape should close the swipe card first, NOT dismiss the entire bottom sheet
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(card.dataset.swipeState).toBe('closed');
    expect(onCloseSheet).not.toHaveBeenCalled();

    // Opening via trigger and pressing Escape while focused inside the tray must also keep the sheet open
    const toggleBtn = screen.getByRole('button', { name: 'Acciones para vínculo con Sofía Méndez' });
    fireEvent.click(toggleBtn);
    const editBtn = screen.getByRole('button', { name: 'Editar vínculo con Sofía Méndez' });
    editBtn.focus();
    fireEvent.keyDown(editBtn, { key: 'Escape' });
    expect(card.dataset.swipeState).toBe('closed');
    expect(onCloseSheet).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(toggleBtn);
  });

  it('recovers cleanly on pointercancel without leaving SwipeActionCard stuck dragging', () => {
    render(
      <SwipeActionCard
        cardId="cancel-1"
        itemLabel="Sofía Méndez"
        trailingActions={[
          {
            id: 'delete',
            label: 'Quitar',
            ariaLabel: 'Quitar Sofía Méndez',
            tone: 'danger',
            onAction: vi.fn(),
          },
        ]}
      >
        <button type="button">Sofía Méndez</button>
      </SwipeActionCard>,
    );

    const card = document.querySelector<HTMLElement>('[data-swipe-card-id="cancel-1"]')!;
    const surface = card.querySelector<HTMLElement>('.swipe-card-surface')!;

    dispatchPointer(surface, 'pointerdown', { pointerId: 1, clientX: 260, clientY: 100 });
    dispatchPointer(surface, 'pointermove', { pointerId: 1, clientX: 180, clientY: 102 });
    expect(card.dataset.swipeLocking).toBe('true');

    dispatchPointer(surface, 'pointercancel', { pointerId: 1, clientX: 180, clientY: 102 });
    expect(card.dataset.swipeLocking).toBeUndefined();
    expect(card).not.toHaveClass('is-dragging');
    expect(card.dataset.swipeState).toBe('closed');
    expect(surface.style.transform).toBe('');
  });

  it('does not leave focus trapped inside an aria-hidden swipe tray when closed by outside click', () => {
    render(
      <div>
        <div data-testid="outside-area">Espacio exterior</div>
        <SwipeActionGroup>
          <SwipeActionCard
            cardId="focus-1"
            itemLabel="Sofía Méndez"
            trailingActions={[
              {
                id: 'edit',
                label: 'Editar',
                ariaLabel: 'Editar Sofía Méndez',
                tone: 'secondary',
                onAction: vi.fn(),
              },
            ]}
          >
            <button type="button">Sofía Méndez</button>
          </SwipeActionCard>
        </SwipeActionGroup>
      </div>,
    );

    const toggleBtn = screen.getByRole('button', { name: 'Acciones para Sofía Méndez' });
    fireEvent.click(toggleBtn);

    const editBtn = screen.getByRole('button', { name: 'Editar Sofía Méndez' });
    editBtn.focus();
    expect(document.activeElement).toBe(editBtn);

    // Clicking non-focusable whitespace outside closes the tray; focus must not stay inside aria-hidden="true"
    dispatchPointer(screen.getByTestId('outside-area'), 'pointerdown', {
      pointerId: 1,
      clientX: 10,
      clientY: 10,
    });

    const tray = editBtn.closest('.swipe-card-tray')!;
    expect(tray).toHaveAttribute('aria-hidden', 'true');
    expect(tray.contains(document.activeElement)).toBe(false);
  });

  it('keeps aria-controls aligned with the open leading tray when both leading and trailing actions exist', () => {
    render(
      <SwipeActionGroup>
        <SwipeActionCard
          cardId="dual-1"
          itemLabel="GitHub para Martín Ríos"
          leadingActions={[
            {
              id: 'confirm',
              label: 'Confirmar',
              ariaLabel: 'Confirmar GitHub',
              tone: 'success',
              onAction: vi.fn(),
            },
          ]}
          trailingActions={[
            {
              id: 'dismiss',
              label: 'Descartar',
              ariaLabel: 'Descartar GitHub',
              tone: 'danger',
              onAction: vi.fn(),
            },
          ]}
        >
          <span>Coincidencia</span>
        </SwipeActionCard>
      </SwipeActionGroup>,
    );

    const card = document.querySelector<HTMLElement>('[data-swipe-card-id="dual-1"]')!;
    const surface = card.querySelector<HTMLElement>('.swipe-card-surface')!;
    const toggleBtn = screen.getByRole('button', { name: 'Acciones para GitHub para Martín Ríos' });

    // Swipe right to open leading tray
    dispatchPointer(surface, 'pointerdown', { pointerId: 1, clientX: 80, clientY: 100 });
    dispatchPointer(surface, 'pointermove', { pointerId: 1, clientX: 190, clientY: 100 });
    dispatchPointer(surface, 'pointerup', { pointerId: 1, clientX: 190, clientY: 100 });
    expect(card.dataset.swipeState).toBe('leading');

    const controlledId = toggleBtn.getAttribute('aria-controls');
    const controlledTray = controlledId ? document.getElementById(controlledId) : null;
    expect(controlledTray).not.toBeNull();
    expect(controlledTray).toHaveAttribute('aria-hidden', 'false');
  });
});
