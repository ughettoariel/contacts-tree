import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { getContactFullName, type ContactGender } from '../core';
import type { PendingGenderPrompt } from '../hooks/useGraphUndoHistory';

interface GenderPromptDialogProps {
  prompt: PendingGenderPrompt | null;
  onApply: (
    selections: Readonly<Record<string, ContactGender>>,
    edgeIds: string | readonly string[],
  ) => void;
  onDismiss: () => void;
}

const GENDER_OPTIONS: ReadonlyArray<{ value: ContactGender; label: string }> = [
  { value: 'male', label: 'Masculino' },
  { value: 'female', label: 'Femenino' },
  { value: 'neutral', label: 'Sin especificar' },
];

export function GenderPromptDialog({ prompt, onApply, onDismiss }: GenderPromptDialogProps) {
  const [selections, setSelections] = useState<Record<string, ContactGender>>({});
  const [validationMessage, setValidationMessage] = useState('');
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  const fieldIdPrefix = useId();
  const isOpen = Boolean(prompt && prompt.contacts.length > 0);
  const promptKey = prompt
    ? `${prompt.edgeId}:${prompt.contacts.map((contact) => contact.id).join(',')}`
    : '';

  useEffect(() => {
    setSelections({});
    setValidationMessage('');
  }, [promptKey]);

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
      const wasApplied = dialog.returnValue === 'apply';
      dialog.returnValue = '';
      if (!wasApplied) {
        onDismiss();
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
          onDismiss();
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
        onDismiss();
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
  }, [isOpen, onDismiss]);

  if (!prompt || prompt.contacts.length === 0) {
    return null;
  }

  function handleRequestClose() {
    const dialog = dialogRef.current;
    if (dialog && typeof dialog.close === 'function' && dialog.open) {
      dialog.close();
      return;
    }
    dialog?.removeAttribute('open');
    onDismiss();
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!prompt) {
      return;
    }
    if (Object.keys(selections).length === 0) {
      setValidationMessage('Elegí una opción o tocá Ahora no para seguir.');
      return;
    }
    const dialog = dialogRef.current;
    if (dialog && typeof dialog.close === 'function' && dialog.open) {
      dialog.returnValue = 'apply';
      dialog.close();
    } else {
      dialog?.removeAttribute('open');
    }
    onApply(selections, prompt.edgeIds ?? prompt.edgeId);
  }

  return (
    <dialog
      ref={dialogRef}
      className="gender-dialog"
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      <div className="gender-dialog-shell">
        <header className="gender-dialog-header">
          <div>
            <h2 id={titleId} className="gender-dialog-title">
              Definir género para vínculos familiares
            </h2>
            <p className="muted-text">
              Te lo preguntamos una sola vez para usar Hijo/Hija, Padre/Madre, Hermano/Hermana y
              Cuñado/Cuñada.
            </p>
          </div>
          <button
            type="button"
            className="btn-icon-close"
            aria-label="Cerrar diálogo de género"
            onClick={handleRequestClose}
          >
            ×
          </button>
        </header>

        <form className="gender-dialog-form" onSubmit={handleSubmit}>
          <div className="gender-prompt-list">
            {prompt.contacts.map((contact, contactIndex) => {
              const fullName = getContactFullName(contact);
              const groupName = `${fieldIdPrefix}-gender-${contact.id}`;
              return (
                <fieldset key={contact.id} className="gender-fieldset">
                  <legend className="gender-legend">{fullName}</legend>
                  <div className="gender-options-grid">
                    {GENDER_OPTIONS.map((option, optionIndex) => {
                      const optionId = `${groupName}-${option.value}`;
                      return (
                        <div key={option.value} className="gender-option-chip">
                          <input
                            id={optionId}
                            type="radio"
                            name={groupName}
                            value={option.value}
                            checked={selections[contact.id] === option.value}
                            autoFocus={contactIndex === 0 && optionIndex === 0}
                            onChange={() => {
                              setSelections((current) => ({
                                ...current,
                                [contact.id]: option.value,
                              }));
                              setValidationMessage('');
                            }}
                          />
                          <label htmlFor={optionId}>{option.label}</label>
                        </div>
                      );
                    })}
                  </div>
                </fieldset>
              );
            })}
          </div>

          {validationMessage ? (
            <p className="capture-inline-error" role="alert">
              {validationMessage}
            </p>
          ) : null}

          <div className="gender-dialog-actions">
            <button type="button" className="btn" onClick={handleRequestClose}>
              Ahora no
            </button>
            <button type="submit" className="btn btn-primary">
              Guardar género
            </button>
          </div>
        </form>
      </div>
    </dialog>
  );
}
