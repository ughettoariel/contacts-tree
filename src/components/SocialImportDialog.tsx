import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import type { ArchivedPhoto, VerifiedSocialLink } from '../adapters';
import type { Contact } from '../core';
import type { ParsedSocialProfile, SocialMatchSuggestion } from '../social/types';
import { PublicLookupForm } from './social/PublicLookupForm';
import { SocialExportDropzone } from './social/SocialExportDropzone';
import { SocialMatchQueue } from './social/SocialMatchQueue';

export type SocialDialogTab = 'exports' | 'lookup';

interface SocialImportDialogProps {
  isOpen: boolean;
  initialTab: SocialDialogTab;
  contacts: readonly Contact[];
  contactsById: ReadonlyMap<string, Contact>;
  selectedContactId: string;
  parsedProfiles: readonly ParsedSocialProfile[];
  suggestions: readonly SocialMatchSuggestion[];
  onClose: () => void;
  onAddParsedProfiles: (profiles: ParsedSocialProfile[]) => void;
  onClearParsedProfiles: () => void;
  onConfirmSuggestion: (suggestion: SocialMatchSuggestion) => void;
  onDismissSuggestion: (suggestionId: string) => void;
  onConfirmManualLink: (contactId: string, link: VerifiedSocialLink) => void;
  onArchiveSocialAvatar: (contactId: string, avatarUrl: string) => Promise<ArchivedPhoto>;
}

const DIALOG_TABS: ReadonlyArray<{ id: SocialDialogTab; label: string }> = [
  { id: 'exports', label: 'Exportaciones locales' },
  { id: 'lookup', label: 'GitHub y Bluesky' },
];

export function SocialImportDialog({
  isOpen,
  initialTab,
  contacts,
  contactsById,
  selectedContactId,
  parsedProfiles,
  suggestions,
  onClose,
  onAddParsedProfiles,
  onClearParsedProfiles,
  onConfirmSuggestion,
  onDismissSuggestion,
  onConfirmManualLink,
  onArchiveSocialAvatar,
}: SocialImportDialogProps) {
  const [activeTab, setActiveTab] = useState<SocialDialogTab>(initialTab);

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const tabButtonRefs = useRef<Record<SocialDialogTab, HTMLButtonElement | null>>({
    exports: null,
    lookup: null,
  });

  const titleId = useId();
  const tabIdPrefix = useId();
  const fieldIdPrefix = useId();

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
    }
  }, [initialTab, isOpen]);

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
      dialog.returnValue = '';
      onClose();
    };
    dialog.addEventListener('close', handleNativeClose);

    // Fallback for browsers without native <dialog closedby="any"> support (e.g. Safari).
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
          onClose();
        }
      }
      pressedOutside = false;
    };

    if (!supportsClosedBy) {
      dialog.addEventListener('pointerdown', handlePointerDown);
      dialog.addEventListener('pointerup', handlePointerUp);
    }

    // Fallback Escape handler only when showModal() is unavailable (such as jsdom).
    const hasNativeModal = typeof dialog.showModal === 'function';
    const handleFallbackEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        dialog.removeAttribute('open');
        onClose();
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
  }, [isOpen, onClose]);

  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, currentIndex: number) {
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') {
      nextIndex = (currentIndex + 1) % DIALOG_TABS.length;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (currentIndex - 1 + DIALOG_TABS.length) % DIALOG_TABS.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = DIALOG_TABS.length - 1;
    }
    if (nextIndex === null) {
      return;
    }
    event.preventDefault();
    const nextTab = DIALOG_TABS[nextIndex].id;
    setActiveTab(nextTab);
    tabButtonRefs.current[nextTab]?.focus();
  }

  function handleRequestClose() {
    const dialog = dialogRef.current;
    if (dialog && typeof dialog.close === 'function' && dialog.open) {
      dialog.close();
      return;
    }
    dialog?.removeAttribute('open');
    onClose();
  }

  return (
    <dialog
      ref={dialogRef}
      className="social-dialog"
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      <div className="social-dialog-shell">
        <header className="social-dialog-header">
          <div>
            <h1 id={titleId} className="social-dialog-title">
              Redes sociales y cola de coincidencias
            </h1>
            <p className="muted-text">
              Importá exportaciones oficiales en tu navegador o consultá perfiles públicos de GitHub
              y Bluesky. Ningún contacto se modifica automáticamente.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-compact"
            aria-label="Cerrar diálogo de redes sociales"
            onClick={handleRequestClose}
          >
            Cerrar
          </button>
        </header>

        <div
          className="social-dialog-tabs"
          role="tablist"
          aria-label="Métodos de vinculación social"
        >
          {DIALOG_TABS.map((tab, index) => {
            const isSelected = activeTab === tab.id;
            const badgeCount = tab.id === 'exports' ? suggestions.length : 0;
            return (
              <button
                key={tab.id}
                ref={(element) => {
                  tabButtonRefs.current[tab.id] = element;
                }}
                id={`${tabIdPrefix}-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={isSelected}
                aria-controls={`${tabIdPrefix}-panel-${tab.id}`}
                tabIndex={isSelected ? 0 : -1}
                className="inspector-tab-btn"
                onClick={() => setActiveTab(tab.id)}
                onKeyDown={(event) => handleTabKeyDown(event, index)}
              >
                {tab.label}
                {badgeCount > 0 ? <span className="tab-count-pill">{badgeCount}</span> : null}
              </button>
            );
          })}
        </div>

        <div className="social-dialog-body">
          <div
            id={`${tabIdPrefix}-panel-exports`}
            role="tabpanel"
            aria-labelledby={`${tabIdPrefix}-exports`}
            hidden={activeTab !== 'exports'}
            className="social-panel"
          >
            <SocialExportDropzone
              parsedProfiles={parsedProfiles}
              onAddParsedProfiles={onAddParsedProfiles}
              onClearParsedProfiles={onClearParsedProfiles}
            />
            <SocialMatchQueue
              headingId={`${fieldIdPrefix}-queue-heading`}
              suggestions={suggestions}
              contactsById={contactsById}
              hasParsedProfiles={parsedProfiles.length > 0}
              onConfirmSuggestion={onConfirmSuggestion}
              onDismissSuggestion={onDismissSuggestion}
            />
          </div>

          <div
            id={`${tabIdPrefix}-panel-lookup`}
            role="tabpanel"
            aria-labelledby={`${tabIdPrefix}-lookup`}
            hidden={activeTab !== 'lookup'}
            className="social-panel"
          >
            <PublicLookupForm
              fieldIdPrefix={fieldIdPrefix}
              contacts={contacts}
              contactsById={contactsById}
              selectedContactId={selectedContactId}
              onConfirmManualLink={onConfirmManualLink}
              onArchiveSocialAvatar={onArchiveSocialAvatar}
            />
          </div>
        </div>
      </div>
    </dialog>
  );
}
