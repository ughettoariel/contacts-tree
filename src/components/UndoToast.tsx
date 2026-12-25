import { useCallback, useEffect, useRef, useState } from 'react';

export interface ToastNotice {
  id: number;
  message: string;
  undoLabel?: string;
  onUndo?: () => void;
}

interface UndoToastProps {
  toast: ToastNotice | null;
  onDismiss: () => void;
}

const AUTO_DISMISS_MS = 8000;

function isEditableKeyboardTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tagName = target.tagName;
  return (
    tagName === 'INPUT' ||
    tagName === 'TEXTAREA' ||
    tagName === 'SELECT' ||
    target.isContentEditable
  );
}

export function UndoToast({ toast, onDismiss }: UndoToastProps) {
  const toastRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const [isPaused, setIsPaused] = useState(false);

  const supportsAriaNotify =
    typeof document !== 'undefined' &&
    typeof (document as Document & { ariaNotify?: unknown }).ariaNotify === 'function';
  const liveAnnouncement =
    !supportsAriaNotify && toast
      ? toast.onUndo
        ? `${toast.message} Acciones disponibles.`
        : toast.message
      : '';

  const handleManualDismiss = useCallback(() => {
    setIsPaused(false);
    const wasFocusedInside = Boolean(
      toastRef.current &&
        document.activeElement &&
        toastRef.current.contains(document.activeElement),
    );
    onDismiss();
    if (wasFocusedInside && previousFocusRef.current?.isConnected) {
      previousFocusRef.current.focus();
    }
  }, [onDismiss]);

  useEffect(() => {
    setIsPaused(false);
    const element = toastRef.current;
    if (!toast || !element) {
      return;
    }

    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    if (typeof element.showPopover === 'function') {
      try {
        if (!element.matches(':popover-open')) {
          element.showPopover();
        }
      } catch {
        // Ignore popover errors in environments without Top Layer support.
      }
    }

    const docWithNotify = document as Document & {
      ariaNotify?: (text: string, options?: { priority?: 'normal' | 'high' }) => void;
    };
    if (typeof docWithNotify.ariaNotify === 'function') {
      const announcement = toast.onUndo
        ? `${toast.message} Acciones disponibles.`
        : toast.message;
      docWithNotify.ariaNotify(announcement, { priority: 'normal' });
    }

    return () => {
      if (typeof element.hidePopover === 'function') {
        try {
          if (element.matches(':popover-open')) {
            element.hidePopover();
          }
        } catch {
          // Ignore popover close errors during unmount.
        }
      }
    };
  }, [toast]);

  useEffect(() => {
    if (!toast || isPaused) {
      return;
    }
    const timer = window.setTimeout(() => {
      onDismiss();
    }, AUTO_DISMISS_MS);
    return () => window.clearTimeout(timer);
  }, [isPaused, onDismiss, toast]);

  useEffect(() => {
    if (!toast?.onUndo) {
      return;
    }
    const undoAction = toast.onUndo;
    function handleKeyDown(event: KeyboardEvent) {
      if (
        (event.metaKey || event.ctrlKey) &&
        !event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === 'z' &&
        !isEditableKeyboardTarget(event.target)
      ) {
        event.preventDefault();
        undoAction();
        handleManualDismiss();
      }
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [handleManualDismiss, toast]);

  return (
    <div role="region" aria-label="Notificaciones" className="toast-region">
      <div className="visually-hidden" role="status" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
      </div>
      {toast ? (
        <div
          ref={toastRef}
          id="contacts-tree-toast"
          popover="manual"
          className="undo-toast is-open"
          onMouseEnter={() => setIsPaused(true)}
          onMouseLeave={() => setIsPaused(false)}
          onFocusCapture={() => setIsPaused(true)}
          onBlurCapture={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
              setIsPaused(false);
            }
          }}
        >
          <span className="undo-toast-message">{toast.message}</span>
          <div className="undo-toast-actions">
            {toast.onUndo ? (
              <button
                type="button"
                className="btn btn-toast-undo"
                onClick={() => {
                  toast.onUndo?.();
                  handleManualDismiss();
                }}
              >
                {toast.undoLabel ?? 'Deshacer'}
              </button>
            ) : null}
            <button
              type="button"
              className="btn-toast-close"
              aria-label="Cerrar notificación"
              onClick={handleManualDismiss}
            >
              Cerrar
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
