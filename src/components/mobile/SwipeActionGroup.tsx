import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  SwipeActionGroupContext,
  type SwipeActionGroupContextValue,
} from './swipeActionGroupContext';
import type { SwipeSide } from './swipePhysics';

interface OpenCardState {
  cardId: string;
  side: SwipeSide;
}

interface SwipeActionGroupProps {
  children: ReactNode;
  className?: string;
}

export function SwipeActionGroup({ children, className }: SwipeActionGroupProps) {
  const [openState, setOpenState] = useState<OpenCardState | null>(null);
  const groupRef = useRef<HTMLDivElement | null>(null);

  const openCard = useCallback((cardId: string, side: SwipeSide) => {
    setOpenState({ cardId, side });
  }, []);

  const closeCard = useCallback((cardId?: string) => {
    setOpenState((current) => {
      if (!current) {
        return null;
      }
      if (cardId && current.cardId !== cardId) {
        return current;
      }
      return null;
    });
  }, []);

  const notifySwipeStart = useCallback((cardId: string) => {
    setOpenState((current) => (current && current.cardId !== cardId ? null : current));
  }, []);

  useEffect(() => {
    if (!openState) {
      return;
    }

    function handleOutsidePointerDown(event: PointerEvent) {
      const target = event.target as HTMLElement | null;
      const activeCard = target?.closest<HTMLElement>('[data-swipe-card-id]');
      if (activeCard?.dataset.swipeCardId === openState?.cardId) {
        return;
      }
      setOpenState(null);
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        setOpenState(null);
      }
    }

    document.addEventListener('pointerdown', handleOutsidePointerDown, true);
    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', handleOutsidePointerDown, true);
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [openState]);

  const value = useMemo<SwipeActionGroupContextValue>(
    () => ({
      openCardId: openState?.cardId ?? null,
      openSide: openState?.side ?? null,
      openCard,
      closeCard,
      notifySwipeStart,
    }),
    [closeCard, notifySwipeStart, openCard, openState],
  );

  return (
    <SwipeActionGroupContext.Provider value={value}>
      <div
        ref={groupRef}
        className={className ? `swipe-action-group ${className}` : 'swipe-action-group'}
      >
        {children}
      </div>
    </SwipeActionGroupContext.Provider>
  );
}
