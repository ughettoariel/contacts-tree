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

export function MobileBottomSheet({
  isOpen,
  title,
  subtitle,
  closeLabel = 'Listo',
  onClose,
  children,
}: MobileBottomSheetProps) {
  const titleId = useId();
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const dragStateRef = useRef<{
    pointerId: number;
    startY: number;
    lastY: number;
    lastTime: number;
    velocityY: number;
  } | null>(null);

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
      if (previousFocusRef.current?.isConnected) {
        previousFocusRef.current.focus();
      }
    };
  }, [isOpen]);

  if (!isOpen) {
    return null;
  }

  function handleHandlePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) {
      return;
    }
    const target = event.target as HTMLElement | null;
    if (target?.closest('button, a, input, select, textarea')) {
      return;
    }
    dragStateRef.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      lastY: event.clientY,
      lastTime: performance.now(),
      velocityY: 0,
    };
    setIsDragging(true);
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }

  function handleHandlePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }
    const now = performance.now();
    const dt = Math.max(1, now - drag.lastTime);
    const instantVelocity = ((event.clientY - drag.lastY) / dt) * 1000;
    drag.velocityY = drag.velocityY * 0.4 + instantVelocity * 0.6;
    drag.lastY = event.clientY;
    drag.lastTime = now;

    const rawDelta = event.clientY - drag.startY;
    const visualOffset =
      rawDelta < 0 ? applyRubberband(rawDelta, 240, 0.25) : Math.max(0, rawDelta);
    setDragOffsetY(Math.round(visualOffset));
  }

  function handleHandlePointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== event.pointerId) {
      return;
    }
    dragStateRef.current = null;
    setIsDragging(false);

    const rawDelta = Math.max(0, event.clientY - drag.startY);
    const sheetHeight = sheetRef.current?.getBoundingClientRect().height || 520;
    if (event.type !== 'pointercancel' && shouldDismissSheet(rawDelta, drag.velocityY, sheetHeight)) {
      setDragOffsetY(0);
      onClose();
      return;
    }
    setDragOffsetY(0);
  }

  return (
    <div className="mobile-sheet-layer">
      <div
        className="mobile-sheet-backdrop"
        aria-hidden="true"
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
          onPointerUp={handleHandlePointerUp}
          onPointerCancel={handleHandlePointerUp}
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
        <div className="mobile-sheet-body">{children}</div>
      </div>
    </div>
  );
}
