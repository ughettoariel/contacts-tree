import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import { useSwipeActionGroup } from './swipeActionGroupContext';
import { getTrayWidth, type SwipeSide } from './swipePhysics';
import { useSwipeCardGesture } from './useSwipeCardGesture';

export type SwipeActionTone = 'primary' | 'secondary' | 'danger' | 'success';

export interface SwipeActionItem {
  id: string;
  label: string;
  ariaLabel: string;
  tone: SwipeActionTone;
  onAction: () => void;
}

interface SwipeActionCardProps {
  cardId: string;
  itemLabel: string;
  trailingActions?: readonly SwipeActionItem[];
  leadingActions?: readonly SwipeActionItem[];
  className?: string;
  showActionsTrigger?: boolean;
  children: ReactNode;
}

const EMPTY_ACTIONS: readonly SwipeActionItem[] = [];

export function SwipeActionCard({
  cardId,
  itemLabel,
  trailingActions = EMPTY_ACTIONS,
  leadingActions = EMPTY_ACTIONS,
  className,
  showActionsTrigger = true,
  children,
}: SwipeActionCardProps) {
  const group = useSwipeActionGroup();
  const [localOpenSide, setLocalOpenSide] = useState<SwipeSide | null>(null);

  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const toggleBtnRef = useRef<HTMLButtonElement | null>(null);
  const trailingTrayRef = useRef<HTMLDivElement | null>(null);
  const leadingTrayRef = useRef<HTMLDivElement | null>(null);

  const baseTrayId = useId();
  const trailingTrayId = `${baseTrayId}-trailing`;
  const leadingTrayId = `${baseTrayId}-leading`;
  const trailingWidth = getTrayWidth(trailingActions.length);
  const leadingWidth = getTrayWidth(leadingActions.length);

  const openSide: SwipeSide | null = group
    ? group.openCardId === cardId
      ? group.openSide
      : null
    : localOpenSide;

  const isTrailingOpen = openSide === 'trailing';
  const isLeadingOpen = openSide === 'leading';
  const restingOffsetX = isTrailingOpen ? -trailingWidth : isLeadingOpen ? leadingWidth : 0;

  const setOpenSide = useCallback(
    (nextSide: SwipeSide | null) => {
      if (group) {
        if (nextSide) {
          group.openCard(cardId, nextSide);
        } else {
          group.closeCard(cardId);
        }
      } else {
        setLocalOpenSide(nextSide);
      }
    },
    [cardId, group],
  );

  const gesture = useSwipeCardGesture({
    cardId,
    surfaceRef,
    openSide,
    restingOffsetX,
    trailingWidth,
    leadingWidth,
    onNotifySwipeStart: group?.notifySwipeStart,
    onSetOpenSide: setOpenSide,
  });

  // Never leave keyboard focus trapped inside an aria-hidden tray when closed externally.
  useEffect(() => {
    const activeElement = document.activeElement;
    if (!(activeElement instanceof HTMLElement)) {
      return;
    }
    const trappedInTrailing =
      !isTrailingOpen && Boolean(trailingTrayRef.current?.contains(activeElement));
    const trappedInLeading =
      !isLeadingOpen && Boolean(leadingTrayRef.current?.contains(activeElement));
    if (trappedInTrailing || trappedInLeading) {
      if (toggleBtnRef.current) {
        toggleBtnRef.current.focus();
      } else {
        activeElement.blur();
      }
    }
  }, [isLeadingOpen, isTrailingOpen]);

  // Support standalone Escape dismissal in capture phase so nested sheets are not closed first.
  useEffect(() => {
    if (group || !localOpenSide) {
      return;
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        setLocalOpenSide(null);
        toggleBtnRef.current?.focus();
      }
    }
    document.addEventListener('keydown', handleKeyDown, true);
    return () => document.removeEventListener('keydown', handleKeyDown, true);
  }, [group, localOpenSide]);

  function handleToggleActions() {
    if (openSide) {
      setOpenSide(null);
      return;
    }
    const defaultSide: SwipeSide | null =
      trailingWidth > 0 ? 'trailing' : leadingWidth > 0 ? 'leading' : null;
    if (!defaultSide) {
      return;
    }
    setOpenSide(defaultSide);
    window.requestAnimationFrame(() => {
      const tray = defaultSide === 'trailing' ? trailingTrayRef.current : leadingTrayRef.current;
      tray?.querySelector<HTMLButtonElement>('button')?.focus();
    });
  }

  function handleTrayKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      event.nativeEvent.stopImmediatePropagation();
      setOpenSide(null);
      toggleBtnRef.current?.focus();
    }
  }

  const hasActions = trailingActions.length > 0 || leadingActions.length > 0;
  const activeControlsId = isLeadingOpen
    ? leadingTrayId
    : isTrailingOpen
      ? trailingTrayId
      : trailingActions.length > 0
        ? trailingTrayId
        : leadingTrayId;

  return (
    <div
      data-swipe-card-id={cardId}
      data-swipe-state={openSide ?? 'closed'}
      data-swipe-locking={gesture.isDraggingHorizontal ? 'true' : undefined}
      className={[
        'swipe-card',
        gesture.isDraggingHorizontal ? 'is-dragging' : '',
        openSide ? `is-open-${openSide}` : '',
        className ?? '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {leadingActions.length > 0 ? (
        <div
          ref={leadingTrayRef}
          id={leadingTrayId}
          className="swipe-card-tray swipe-card-tray-leading"
          style={{ width: `${leadingWidth}px` }}
          role="group"
          aria-label={`Acciones rápidas para ${itemLabel}`}
          aria-hidden={!isLeadingOpen}
          onKeyDown={handleTrayKeyDown}
        >
          {leadingActions.map((action) => (
            <button
              key={action.id}
              type="button"
              tabIndex={isLeadingOpen ? 0 : -1}
              className={`swipe-action-btn is-${action.tone}`}
              aria-label={action.ariaLabel}
              onClick={() => {
                setOpenSide(null);
                action.onAction();
              }}
            >
              <span>{action.label}</span>
            </button>
          ))}
        </div>
      ) : null}

      {trailingActions.length > 0 ? (
        <div
          ref={trailingTrayRef}
          id={trailingTrayId}
          className="swipe-card-tray swipe-card-tray-trailing"
          style={{ width: `${trailingWidth}px` }}
          role="group"
          aria-label={`Acciones para ${itemLabel}`}
          aria-hidden={!isTrailingOpen}
          onKeyDown={handleTrayKeyDown}
        >
          {trailingActions.map((action) => (
            <button
              key={action.id}
              type="button"
              tabIndex={isTrailingOpen ? 0 : -1}
              className={`swipe-action-btn is-${action.tone}`}
              aria-label={action.ariaLabel}
              onClick={() => {
                setOpenSide(null);
                action.onAction();
              }}
            >
              <span>{action.label}</span>
            </button>
          ))}
        </div>
      ) : null}

      <div
        ref={surfaceRef}
        className="swipe-card-surface"
        onPointerDown={gesture.handlePointerDown}
        onPointerMove={gesture.handlePointerMove}
        onPointerUp={gesture.handlePointerRelease}
        onPointerCancel={gesture.handlePointerRelease}
        onClickCapture={gesture.handleSurfaceClickCapture}
      >
        <div className="swipe-card-content">{children}</div>
        {showActionsTrigger && hasActions ? (
          <button
            ref={toggleBtnRef}
            type="button"
            className="swipe-card-actions-toggle"
            aria-label={`Acciones para ${itemLabel}`}
            aria-expanded={openSide !== null}
            aria-controls={activeControlsId}
            onClick={handleToggleActions}
          >
            <svg viewBox="0 0 20 20" width="18" height="18" fill="currentColor" aria-hidden="true">
              <circle cx="4.5" cy="10" r="1.5" />
              <circle cx="10" cy="10" r="1.5" />
              <circle cx="15.5" cy="10" r="1.5" />
            </svg>
          </button>
        ) : null}
      </div>
    </div>
  );
}
