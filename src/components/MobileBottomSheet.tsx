import {
  useEffect,
  useId,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { applyRubberband, shouldDismissSheet } from './canvasGestures';

interface MobileBottomSheetProps {
  isOpen: boolean;
  title: string;
  subtitle?: string;
  closeLabel?: string;
  onClose: () => void;
  children: ReactNode;
}

interface SheetDragState {
  source: 'header' | 'body';
  pointerId: number;
  startX: number;
  startY: number;
  engagedOffsetY: number;
  engaged: boolean;
  lastY: number;
  lastTime: number;
  velocityY: number;
}

const BODY_PULL_THRESHOLD_PX = 10;
const BODY_VERTICAL_BIAS = 1.4;

export function MobileBottomSheet({
  isOpen,
  title,
  subtitle,
  closeLabel = 'Listo',
  onClose,
  children,
}: MobileBottomSheetProps) {
  const titleId = useId();
  const layerRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const dragStateRef = useRef<SheetDragState | null>(null);

  const [dragOffsetY, setDragOffsetY] = useState(0);
  const [isDragging, setIsDragging] = useState(false);

  useEffect(() => {
    if (!isOpen) {
      setDragOffsetY(0);
      setIsDragging(false);
      dragStateRef.current = null;
      return;
    }

    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const inertedSiblings: HTMLElement[] = [];
    const layer = layerRef.current;
    const parent = layer?.parentElement;
    if (parent && layer) {
      for (const child of Array.from(parent.children)) {
        if (child === layer || !(child instanceof HTMLElement)) {
          continue;
        }
        if (!child.hasAttribute('inert')) {
          child.setAttribute('inert', '');
          child.inert = true;
          inertedSiblings.push(child);
        }
      }
    }

    const focusTimer = window.requestAnimationFrame(() => {
      sheetRef.current?.focus();
    });

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current();
      }
    }

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      window.cancelAnimationFrame(focusTimer);
      document.removeEventListener('keydown', handleKeyDown);
      for (const sibling of inertedSiblings) {
        sibling.removeAttribute('inert');
        sibling.inert = false;
      }
      if (previousFocusRef.current?.isConnected) {
        previousFocusRef.current.focus();
      }
    };
  }, [isOpen]);

  if (!isOpen) {
    return null;
  }

  function updateVelocity(drag: SheetDragState, clientY: number) {
    const now = performance.now();
    const dt = Math.max(1, now - drag.lastTime);
    const instantVelocity = ((clientY - drag.lastY) / dt) * 1000;
    drag.velocityY = drag.velocityY * 0.4 + instantVelocity * 0.6;
    drag.lastY = clientY;
    drag.lastTime = now;
  }

  function handleHandlePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || dragStateRef.current) {
      return;
    }
    const target = event.target as HTMLElement | null;
    if (target?.closest('button, a, input, select, textarea')) {
      return;
    }
    dragStateRef.current = {
      source: 'header',
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      engagedOffsetY: 0,
      engaged: true,
      lastY: event.clientY,
      lastTime: performance.now(),
      velocityY: 0,
    };
    setIsDragging(true);
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }

  function handleHandlePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = dragStateRef.current;
    if (!drag || drag.source !== 'header' || drag.pointerId !== event.pointerId) {
      return;
    }
    updateVelocity(drag, event.clientY);

    const rawDelta = event.clientY - drag.startY;
    const visualOffset =
      rawDelta < 0 ? applyRubberband(rawDelta, 240, 0.25) : Math.max(0, rawDelta);
    setDragOffsetY(Math.round(visualOffset));
  }

  function handleBodyPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || dragStateRef.current) {
      return;
    }
    const body = bodyRef.current;
    if (!body || body.scrollTop > 0) {
      return;
    }
    const target = event.target as HTMLElement | null;
    if (target?.closest('input, select, textarea, [data-no-sheet-drag]')) {
      return;
    }
    dragStateRef.current = {
      source: 'body',
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      engagedOffsetY: 0,
      engaged: false,
      lastY: event.clientY,
      lastTime: performance.now(),
      velocityY: 0,
    };
  }

  function handleBodyPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = dragStateRef.current;
    if (!drag || drag.source !== 'body' || drag.pointerId !== event.pointerId) {
      return;
    }
    const body = bodyRef.current;
    if (!body) {
      return;
    }

    if (!drag.engaged) {
      const target = event.target as HTMLElement | null;
      if (target?.closest('[data-swipe-locking="true"]') || body.scrollTop > 0) {
        dragStateRef.current = null;
        return;
      }

      const deltaX = event.clientX - drag.startX;
      const deltaY = event.clientY - drag.startY;
      if (Math.max(Math.abs(deltaX), Math.abs(deltaY)) < BODY_PULL_THRESHOLD_PX) {
        return;
      }

      // Only engage sheet dismissal when cleanly pulling down from the top of the list.
      if (deltaY <= 0 || deltaY <= Math.abs(deltaX) * BODY_VERTICAL_BIAS) {
        dragStateRef.current = null;
        return;
      }

      drag.engaged = true;
      drag.engagedOffsetY = deltaY;
      drag.lastY = event.clientY;
      drag.lastTime = performance.now();
      setIsDragging(true);
      event.currentTarget.setPointerCapture?.(event.pointerId);
    }

    updateVelocity(drag, event.clientY);
    const rawDelta = Math.max(0, event.clientY - drag.startY - drag.engagedOffsetY);
    setDragOffsetY(Math.round(rawDelta));
  }

  function finishDrag(event: ReactPointerEvent<HTMLDivElement>, expectedSource: 'header' | 'body') {
    const drag = dragStateRef.current;
    if (!drag || drag.source !== expectedSource || drag.pointerId !== event.pointerId) {
      return;
    }
    dragStateRef.current = null;
    if (!drag.engaged) {
      return;
    }

    setIsDragging(false);
    const rawDelta = Math.max(0, event.clientY - drag.startY - drag.engagedOffsetY);
    const sheetHeight = sheetRef.current?.getBoundingClientRect().height || 520;
    if (event.type !== 'pointercancel' && shouldDismissSheet(rawDelta, drag.velocityY, sheetHeight)) {
      setDragOffsetY(0);
      onClose();
      return;
    }
    setDragOffsetY(0);
  }

  const backdropOpacity =
    dragOffsetY > 0 ? Math.max(0.12, Number((1 - dragOffsetY / 420).toFixed(2))) : undefined;

  return (
    <div ref={layerRef} className="mobile-sheet-layer">
      <div
        className={`mobile-sheet-backdrop ${isDragging ? 'is-dragging' : ''}`}
        aria-hidden="true"
        style={backdropOpacity !== undefined ? { opacity: backdropOpacity } : undefined}
        onClick={onClose}
      />
      <div
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={`mobile-sheet ${isDragging ? 'is-dragging' : ''}`}
        style={dragOffsetY !== 0 ? { transform: `translate3d(0, ${dragOffsetY}px, 0)` } : undefined}
      >
        <div
          className="mobile-sheet-header"
          onPointerDown={handleHandlePointerDown}
          onPointerMove={handleHandlePointerMove}
          onPointerUp={(event) => finishDrag(event, 'header')}
          onPointerCancel={(event) => finishDrag(event, 'header')}
        >
          <div className="mobile-sheet-grabber" aria-hidden="true" />
          <div className="mobile-sheet-title-row">
            <div className="mobile-sheet-titles">
              <h2 id={titleId} className="mobile-sheet-title">
                {title}
              </h2>
              {subtitle ? <p className="mobile-sheet-subtitle">{subtitle}</p> : null}
            </div>
            <button
              type="button"
              className="btn mobile-sheet-close-btn"
              aria-label={`Cerrar ${title}`}
              onClick={onClose}
            >
              {closeLabel}
            </button>
          </div>
        </div>
        <div
          ref={bodyRef}
          className="mobile-sheet-body"
          onPointerDown={handleBodyPointerDown}
          onPointerMove={handleBodyPointerMove}
          onPointerUp={(event) => finishDrag(event, 'body')}
          onPointerCancel={(event) => finishDrag(event, 'body')}
        >
          {children}
        </div>
      </div>
    </div>
  );
}
