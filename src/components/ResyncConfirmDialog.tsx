import { useEffect, useId, useRef } from 'react';

interface ResyncConfirmDialogProps {
  isOpen: boolean;
  pendingDiffsCount: number;
  isBusy: boolean;
  onCancel: () => void;
  onPushFirst: () => void;
  onResyncAnyway: () => void;
}

export function ResyncConfirmDialog({
  isOpen,
  pendingDiffsCount,
  isBusy,
  onCancel,
  onPushFirst,
  onResyncAnyway,
}: ResyncConfirmDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) {
      return;
    }

    if (isOpen) {
      if (!dialog.open) {
        if (typeof dialog.showModal === 'function') {
          dialog.showModal();
        } else {
          dialog.setAttribute('open', '');
        }
      }
    } else if (dialog.open || dialog.hasAttribute('open')) {
      if (typeof dialog.close === 'function') {
        dialog.close();
      } else {
        dialog.removeAttribute('open');
      }
    }
  }, [isOpen]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !isOpen) {
      return;
    }

    const handleNativeClose = () => {
      const action = dialog.returnValue;
      dialog.returnValue = '';
      if (action !== 'push-first' && action !== 'resync-anyway') {
        onCancel();
      }
    };
    dialog.addEventListener('close', handleNativeClose);

    const supportsClosedBy =
      typeof HTMLDialogElement !== 'undefined' && 'closedBy' in HTMLDialogElement.prototype;
    let pressedOutside = false;

    const isOutsideDialog = (event: PointerEvent) => {
      const rect = dialog.getBoundingClientRect();
      return (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      );
    };

    const handlePointerDown = (event: PointerEvent) => {
      pressedOutside = isOutsideDialog(event);
    };
    const handlePointerUp = (event: PointerEvent) => {
      if (pressedOutside && isOutsideDialog(event)) {
        if (typeof dialog.close === 'function') {
          dialog.close();
        } else {
          dialog.removeAttribute('open');
          onCancel();
        }
      }
      pressedOutside = false;
    };

    if (!supportsClosedBy) {
      dialog.addEventListener('pointerdown', handlePointerDown);
      dialog.addEventListener('pointerup', handlePointerUp);
    }

    const hasNativeModal = typeof dialog.showModal === 'function';
    const handleFallbackEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        dialog.removeAttribute('open');
        onCancel();
      }
    };
    if (!hasNativeModal) {
      document.addEventListener('keydown', handleFallbackEscape);
    }

    return () => {
      dialog.removeEventListener('close', handleNativeClose);
      if (!supportsClosedBy) {
        dialog.removeEventListener('pointerdown', handlePointerDown);
        dialog.removeEventListener('pointerup', handlePointerUp);
      }
      if (!hasNativeModal) {
        document.removeEventListener('keydown', handleFallbackEscape);
      }
    };
  }, [isOpen, onCancel]);

  if (!isOpen) {
    return null;
  }

  function closeWithReturnValue(value: 'cancel' | 'push-first' | 'resync-anyway') {
    const dialog = dialogRef.current;
    if (dialog && typeof dialog.close === 'function' && dialog.open) {
      dialog.returnValue = value;
      dialog.close();
      return;
    }
    dialog?.removeAttribute('open');
    if (value === 'cancel') {
      onCancel();
    }
  }

  const pendingChangesPhrase =
    pendingDiffsCount === 1
      ? '1 cambio pendiente'
      : `${pendingDiffsCount} cambios pendientes`;

  return (
    <dialog
      ref={dialogRef}
      className="resync-confirm-dialog"
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      <div className="resync-confirm-shell">
        <header className="resync-confirm-header">
          <div>
            <h1 id={titleId} className="resync-confirm-title">
              Tenés cambios sin guardar en Google
            </h1>
          </div>
          <button
            type="button"
            className="btn-icon-close"
            aria-label="Cerrar diálogo de actualización"
            onClick={() => closeWithReturnValue('cancel')}
          >
            ×
          </button>
        </header>

        <div className="resync-confirm-body">
          <p id={descriptionId} className="resync-confirm-copy">
            Hay <strong>{pendingChangesPhrase}</strong> para enviar a Google Contacts. Si actualizás
            desde Google ahora, los datos editados localmente pueden reemplazarse por la versión de
            Google, pero tus vínculos del mapa y fotos archivadas se conservan.
          </p>

          <div className="resync-confirm-actions">
            <button
              type="button"
              className="btn"
              autoFocus
              disabled={isBusy}
              onClick={() => closeWithReturnValue('cancel')}
            >
              Cancelar
            </button>
            <button
              type="button"
              className="btn btn-danger-soft"
              disabled={isBusy}
              onClick={() => {
                closeWithReturnValue('resync-anyway');
                onResyncAnyway();
              }}
            >
              Actualizar igual
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={isBusy}
              onClick={() => {
                closeWithReturnValue('push-first');
                onPushFirst();
              }}
            >
              Guardar en Google primero
            </button>
          </div>
        </div>
      </div>
    </dialog>
  );
}
