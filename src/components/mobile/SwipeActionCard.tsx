import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { useSwipeActionGroup } from './swipeActionGroupContext';
import {
  computeSwipeVisualOffset,
  getTrayWidth,
  resolveSwipeAxisLock,
  resolveSwipeSnapSide,
  type SwipeAxisLock,
  type SwipeSide,
} from './swipePhysics';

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

interface DragTracker {
  pointerId: number;
  startX: number;
  startY: number;
  baseOffsetX: number;
  lastX: number;
  lastTime: number;
  velocityX: number;
  currentOffsetX: number;
  lock: SwipeAxisLock;
  startedOpenSide: SwipeSide | null;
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
  const [isDraggingHorizontal, setIsDraggingHorizontal] = useState(false);

  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const toggleBtnRef = useRef<HTMLButtonElement | null>(null);
  const trailingTrayRef = useRef<HTMLDivElement | null>(null);
  const leadingTrayRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<DragTracker | null>(null);
  const suppressClickRef = useRef(false);

  const actionsTrayId = useId();
  const trailingWidth = getTrayWidth(trailingActions.length);
  const leadingWidth = getTrayWidth(leadingActions.length);

  const openSide: SwipeSide | null = group
    ? group.openCardId === cardId
      ? group.openSide
      : null
    : localOpenSide;

  const restingOffsetX =
    openSide === 'trailing' ? -trailingWidth : openSide === 'leading' ? leadingWidth : 0;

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

  // Sync resting CSS transform whenever openSide changes outside an active drag.
  useEffect(() => {
    if (dragRef.current?.lock === 'horizontal') {
      return;
    }
    const surface = surfaceRef.current;
    if (surface) {
      surface.style.transform =
        restingOffsetX === 0 ? '' : `translate3d(${restingOffsetX}px, 0, 0)`;
    }
  }, [restingOffsetX]);

  // Support standalone Escape dismissal when rendered outside a SwipeActionGroup.
  useEffect(() => {
    if (group || !localOpenSide) {
      return;
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setLocalOpenSide(null);
        toggleBtnRef.current?.focus();
      }
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [group, localOpenSide]);

  function applyDirectTransform(offsetX: number) {
    const surface = surfaceRef.current;
    if (surface) {
      surface.style.transform = offsetX === 0 ? '' : `translate3d(${offsetX}px, 0, 0)`;
    }
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || (trailingWidth === 0 && leadingWidth === 0)) {
      return;
    }
    const target = event.target as HTMLElement | null;
    if (target?.closest('.swipe-card-actions-toggle')) {
      return;
    }

    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      baseOffsetX: restingOffsetX,
      lastX: event.clientX,
      lastTime: performance.now(),
      velocityX: 0,
      currentOffsetX: restingOffsetX,
      lock: 'pending',
      startedOpenSide: openSide,
    };
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }

    const deltaX = event.clientX - drag.startX;
    const deltaY = event.clientY - drag.startY;

    if (drag.lock === 'pending') {
      const nextLock = resolveSwipeAxisLock(deltaX, deltaY);
      if (nextLock === 'pending') {
        return;
      }
      drag.lock = nextLock;
      if (nextLock === 'vertical') {
        dragRef.current = null;
        return;
      }
      group?.notifySwipeStart(cardId);
      setIsDraggingHorizontal(true);
      event.currentTarget.setPointerCapture?.(event.pointerId);
    }

    if (drag.lock !== 'horizontal') {
      return;
    }

    const now = performance.now();
    const dt = Math.max(1, now - drag.lastTime);
    const instantVelocity = ((event.clientX - drag.lastX) / dt) * 1000;
    drag.velocityX = drag.velocityX * 0.35 + instantVelocity * 0.65;
    drag.lastX = event.clientX;
    drag.lastTime = now;

    const visualOffset = computeSwipeVisualOffset(
      drag.baseOffsetX + deltaX,
      trailingWidth,
      leadingWidth,
    );
    drag.currentOffsetX = visualOffset;
    applyDirectTransform(visualOffset);
  }

  function handlePointerRelease(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }
    dragRef.current = null;

    if (drag.lock !== 'horizontal') {
      return;
    }

    setIsDraggingHorizontal(false);
    suppressClickRef.current = true;
    window.setTimeout(() => {
      suppressClickRef.current = false;
    }, 80);

    if (event.type === 'pointercancel') {
      applyDirectTransform(restingOffsetX);
      return;
    }

    const nextSide = resolveSwipeSnapSide(
      drag.currentOffsetX,
      drag.velocityX,
      trailingWidth,
      leadingWidth,
      drag.startedOpenSide,
    );
    const targetOffset =
      nextSide === 'trailing' ? -trailingWidth : nextSide === 'leading' ? leadingWidth : 0;
    applyDirectTransform(targetOffset);
    setOpenSide(nextSide);
  }

  function handleSurfaceClickCapture(event: ReactMouseEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement | null;
    if (target?.closest('.swipe-card-actions-toggle')) {
      suppressClickRef.current = false;
      return;
    }
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (openSide) {
      event.preventDefault();
      event.stopPropagation();
      setOpenSide(null);
    }
  }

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
      setOpenSide(null);
      toggleBtnRef.current?.focus();
    }
  }

  const hasActions = trailingActions.length > 0 || leadingActions.length > 0;
  const isTrailingOpen = openSide === 'trailing';
  const isLeadingOpen = openSide === 'leading';

  return (
    <div
      data-swipe-card-id={cardId}
      data-swipe-state={openSide ?? 'closed'}
      data-swipe-locking={isDraggingHorizontal ? 'true' : undefined}
      className={[
        'swipe-card',
        isDraggingHorizontal ? 'is-dragging' : '',
        openSide ? `is-open-${openSide}` : '',
        className ?? '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {leadingActions.length > 0 ? (
        <div
          ref={leadingTrayRef}
          id={trailingActions.length === 0 ? actionsTrayId : `${actionsTrayId}-leading`}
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
          id={actionsTrayId}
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
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerRelease}
        onPointerCancel={handlePointerRelease}
        onClickCapture={handleSurfaceClickCapture}
      >
        <div className="swipe-card-content">{children}</div>
        {showActionsTrigger && hasActions ? (
          <button
            ref={toggleBtnRef}
            type="button"
            className="swipe-card-actions-toggle"
            aria-label={`Acciones para ${itemLabel}`}
            aria-expanded={openSide !== null}
            aria-controls={actionsTrayId}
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
