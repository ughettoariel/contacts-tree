import {
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import {
  computeSwipeVisualOffset,
  resolveSwipeAxisLock,
  resolveSwipeSnapSide,
  type SwipeAxisLock,
  type SwipeSide,
} from './swipePhysics';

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

interface UseSwipeCardGestureOptions {
  cardId: string;
  surfaceRef: RefObject<HTMLDivElement | null>;
  openSide: SwipeSide | null;
  restingOffsetX: number;
  trailingWidth: number;
  leadingWidth: number;
  onNotifySwipeStart?: (cardId: string) => void;
  onSetOpenSide: (side: SwipeSide | null) => void;
}

export function useSwipeCardGesture({
  cardId,
  surfaceRef,
  openSide,
  restingOffsetX,
  trailingWidth,
  leadingWidth,
  onNotifySwipeStart,
  onSetOpenSide,
}: UseSwipeCardGestureOptions) {
  const [isDraggingHorizontal, setIsDraggingHorizontal] = useState(false);
  const dragRef = useRef<DragTracker | null>(null);
  const suppressClickRef = useRef(false);
  const suppressClickTimerRef = useRef<number | null>(null);

  // Sync resting CSS transform after drag ends so the CSS release transition runs cleanly.
  useEffect(() => {
    if (isDraggingHorizontal) {
      return;
    }
    const surface = surfaceRef.current;
    if (surface) {
      surface.style.transform =
        restingOffsetX === 0 ? '' : `translate3d(${restingOffsetX}px, 0, 0)`;
    }
  }, [isDraggingHorizontal, restingOffsetX, surfaceRef]);

  useEffect(() => {
    return () => {
      if (suppressClickTimerRef.current !== null) {
        window.clearTimeout(suppressClickTimerRef.current);
      }
    };
  }, []);

  function applyDirectTransform(offsetX: number) {
    const surface = surfaceRef.current;
    if (surface) {
      surface.style.transform = offsetX === 0 ? '' : `translate3d(${offsetX}px, 0, 0)`;
    }
  }

  function scheduleClearSuppressClick() {
    if (suppressClickTimerRef.current !== null) {
      window.clearTimeout(suppressClickTimerRef.current);
    }
    suppressClickRef.current = true;
    suppressClickTimerRef.current = window.setTimeout(() => {
      suppressClickRef.current = false;
      suppressClickTimerRef.current = null;
    }, 80);
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || (trailingWidth === 0 && leadingWidth === 0) || dragRef.current) {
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
      onNotifySwipeStart?.(cardId);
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
    scheduleClearSuppressClick();

    if (event.type === 'pointercancel') {
      return;
    }

    const nextSide = resolveSwipeSnapSide(
      drag.currentOffsetX,
      drag.velocityX,
      trailingWidth,
      leadingWidth,
      drag.startedOpenSide,
    );
    onSetOpenSide(nextSide);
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
      onSetOpenSide(null);
    }
  }

  return {
    isDraggingHorizontal,
    handlePointerDown,
    handlePointerMove,
    handlePointerRelease,
    handleSurfaceClickCapture,
  };
}
