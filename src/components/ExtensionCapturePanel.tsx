import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import type { VerifiedSocialLinksMap } from '../adapters';
import { getContactFullName, type Contact } from '../core';
import {
  formatBulkListKindLabel,
  formatExtensionPlatformLabel,
  matchBulkCapturedProfiles,
  parseCapturedExtensionJson,
  rankContactsForCapturedProfile,
  type CapturedBulkListPayload,
  type CapturedProfilePayload,
} from '../integrations';

export interface BulkCaptureApplySelection {
  capture: CapturedProfilePayload;
  contactId: string;
  applyPhoto: boolean;
}

interface ExtensionCapturePanelProps {
  isOpen: boolean;
  captures: readonly CapturedProfilePayload[];
  bulkBatch: CapturedBulkListPayload | null;
  contacts: readonly Contact[];
  socialLinks: VerifiedSocialLinksMap;
  selectedContactId: string;
  isGoogleConnected: boolean;
  isBusy: boolean;
  onClose: () => void;
  onReceiveManualCapture: (capture: CapturedProfilePayload) => void;
  onReceiveManualBulkCapture: (batch: CapturedBulkListPayload) => void;
  onSaveAsCandidate: (capture: CapturedProfilePayload, contactId: string) => Promise<void>;
  onLinkAndApply: (capture: CapturedProfilePayload, contactId: string) => Promise<void>;
  onApplyBulkMatches: (selections: readonly BulkCaptureApplySelection[]) => Promise<void>;
  onDismissBulkProfile: (captureId: string) => void;
  onDismissBulkBatch: () => void;
  onDismissCapture: (captureId: string) => void;
}

export function ExtensionCapturePanel({
  isOpen,
  captures,
  bulkBatch,
  contacts,
  socialLinks,
  selectedContactId,
  isGoogleConnected,
  isBusy,
  onClose,
  onReceiveManualCapture,
  onReceiveManualBulkCapture,
  onSaveAsCandidate,
  onLinkAndApply,
  onApplyBulkMatches,
  onDismissBulkProfile,
  onDismissBulkBatch,
  onDismissCapture,
}: ExtensionCapturePanelProps) {
  const headingId = useId();
  const contactSelectId = useId();
  const manualJsonId = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  const activeCapture = captures[0] ?? null;

  const rankedContacts = useMemo(() => {
    if (!activeCapture) {
      return [];
    }
    return rankContactsForCapturedProfile(activeCapture, contacts);
  }, [activeCapture, contacts]);

  const bulkMatchSummary = useMemo(() => {
    if (!bulkBatch) {
      return { matched: [], unmatched: [] };
    }
    return matchBulkCapturedProfiles(bulkBatch, contacts, socialLinks);
  }, [bulkBatch, contacts, socialLinks]);

  const suggestedContactId = useMemo(() => {
    if (rankedContacts.length === 0) {
      return '';
    }
    if (rankedContacts[0].score > 0) {
      return rankedContacts[0].contact.id;
    }
    if (selectedContactId && contacts.some((contact) => contact.id === selectedContactId)) {
      return selectedContactId;
    }
    return rankedContacts[0].contact.id;
  }, [contacts, rankedContacts, selectedContactId]);

  const [targetContactId, setTargetContactId] = useState(suggestedContactId);
  const [excludedBulkIds, setExcludedBulkIds] = useState<Set<string>>(() => new Set());
  const [manualJson, setManualJson] = useState('');
  const [manualError, setManualError] = useState('');

  useEffect(() => {
    setTargetContactId(suggestedContactId);
  }, [activeCapture?.id, suggestedContactId]);

  useEffect(() => {
    setExcludedBulkIds(new Set());
  }, [bulkBatch?.id]);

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

  if (!isOpen) {
    return null;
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

  function handleImportManualJson(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setManualError('');
    try {
      const parsed = parseCapturedExtensionJson(manualJson);
      if (parsed.kind === 'bulk') {
        onReceiveManualBulkCapture(parsed.payload);
      } else {
        onReceiveManualCapture(parsed.payload);
      }
      setManualJson('');
    } catch (error) {
      setManualError(
        error instanceof Error ? error.message : 'No se pudo validar la captura pegada.',
      );
    }
  }

  function toggleBulkSelection(captureId: string) {
    setExcludedBulkIds((current) => {
      const next = new Set(current);
      if (next.has(captureId)) {
        next.delete(captureId);
      } else {
        next.add(captureId);
      }
      return next;
    });
  }

  const selectedBulkMatches = bulkMatchSummary.matched.filter(
    (entry) => !excludedBulkIds.has(entry.capture.id),
  );
  const selectedPhotosCount = selectedBulkMatches.filter((entry) => Boolean(entry.capture.photo)).length;
  const topMatch = rankedContacts[0];
  const hasPhoto = Boolean(activeCapture?.photo);

  return (
    <dialog
      ref={dialogRef}
      className="capture-dialog"
      aria-labelledby={headingId}
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      <div className="capture-dialog-shell">
        <div className="capture-modal-header">
          <div>
            <h2 id={headingId} className="capture-modal-title">
              Extensión del navegador
            </h2>
            <p className="muted-text">
              Vinculá perfiles individuales o lotes capturados con fotos 512×512 JPEG desde
              Instagram, LinkedIn, X o Facebook.
            </p>
          </div>
          <button
            type="button"
            className="btn-icon-close"
            aria-label="Cerrar panel de extensión"
            onClick={handleRequestClose}
          >
            ×
          </button>
        </div>

        {bulkBatch ? (
          <div className="capture-review-card">
            <div className="capture-review-top">
              <div className="capture-pill-group">
                <span className="source-pill">
                  {formatExtensionPlatformLabel(bulkBatch.platform)}
                </span>
                <span className="source-pill">
                  {formatBulkListKindLabel(bulkBatch.listKind)}
                </span>
              </div>
              <span className="muted-text">
                {bulkBatch.profiles.length}{' '}
                {bulkBatch.profiles.length === 1 ? 'perfil capturado' : 'perfiles capturados'}
              </span>
            </div>

            {contacts.length === 0 ? (
              <p className="capture-empty-notice">
                Conectá Google Contacts o importá un archivo <code>.vcf</code> para cruzar este
                lote con tus contactos. El lote queda guardado en memoria mientras conectás tu
                cuenta.
              </p>
            ) : (
              <>
                <p className="muted-text">
                  {bulkMatchSummary.matched.length}{' '}
                  {bulkMatchSummary.matched.length === 1 ? 'coincidencia encontrada' : 'coincidencias encontradas'}{' '}
                  · {bulkMatchSummary.unmatched.length} sin coincidencia
                </p>

                {bulkMatchSummary.matched.length > 0 ? (
                  <>
                    <ul className="bulk-match-list">
                      {bulkMatchSummary.matched.map((entry) => {
                        const isChecked = !excludedBulkIds.has(entry.capture.id);
                        const contactName = getContactFullName(entry.contact);
                        return (
                          <li key={entry.capture.id} className="bulk-match-item">
                            <label className="bulk-match-check">
                              <input
                                type="checkbox"
                                checked={isChecked}
                                disabled={isBusy}
                                aria-label={`Incluir a ${entry.capture.displayName}`}
                                onChange={() => toggleBulkSelection(entry.capture.id)}
                              />
                              {entry.capture.photo ? (
                                <img
                                  src={entry.capture.photo.dataUrl}
                                  alt={`Foto capturada de ${entry.capture.displayName}`}
                                  width={44}
                                  height={44}
                                  decoding="async"
                                  className="bulk-match-avatar"
                                />
                              ) : (
                                <span className="bulk-match-avatar-empty" aria-hidden="true">
                                  Sin foto
                                </span>
                              )}
                            </label>

                            <div className="bulk-match-info">
                              <p className="bulk-match-title">
                                <strong>{entry.capture.displayName}</strong>{' '}
                                <span className="bulk-match-handle">@{entry.capture.handle}</span>
                              </p>
                              <p className="bulk-match-target">
                                Contacto: <strong>{contactName}</strong> ·{' '}
                                {entry.suggestion.reasonLabel} ({Math.round(entry.suggestion.score * 100)}
                                %)
                              </p>
                              <p className="bulk-match-meta">
                                {entry.capture.photo
                                  ? 'Incluye foto 512×512 JPEG'
                                  : 'Solo vínculo social (sin foto)'}
                              </p>
                            </div>

                            <button
                              type="button"
                              className="btn btn-compact"
                              disabled={isBusy}
                              onClick={() => onDismissBulkProfile(entry.capture.id)}
                            >
                              Omitir
                            </button>
                          </li>
                        );
                      })}
                    </ul>

                    <div className="capture-actions">
                      <button
                        type="button"
                        className="btn btn-primary"
                        disabled={isBusy || selectedBulkMatches.length === 0}
                        onClick={() => {
                          void onApplyBulkMatches(
                            selectedBulkMatches.map((entry) => ({
                              capture: entry.capture,
                              contactId: entry.contact.id,
                              applyPhoto: Boolean(entry.capture.photo),
                            })),
                          );
                        }}
                      >
                        {isBusy
                          ? 'Aplicando lote…'
                          : selectedPhotosCount > 0
                            ? `Aplicar ${selectedBulkMatches.length} ${selectedBulkMatches.length === 1 ? 'coincidencia' : 'coincidencias'} (${selectedPhotosCount} ${selectedPhotosCount === 1 ? 'foto' : 'fotos'})`
                            : `Aplicar ${selectedBulkMatches.length} ${selectedBulkMatches.length === 1 ? 'coincidencia' : 'coincidencias'}`}
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger-subtle"
                        disabled={isBusy}
                        onClick={onDismissBulkBatch}
                      >
                        Descartar lote
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="capture-actions">
                    <p className="capture-empty-notice">
                      Ningún perfil de este lote coincidió con contactos sin vincular.
                    </p>
                    <button
                      type="button"
                      className="btn btn-danger-subtle"
                      disabled={isBusy}
                      onClick={onDismissBulkBatch}
                    >
                      Descartar lote
                    </button>
                  </div>
                )}

                {bulkMatchSummary.unmatched.length > 0 ? (
                  <details className="bulk-unmatched-details">
                    <summary className="bulk-unmatched-summary">
                      Perfiles sin coincidencia ({bulkMatchSummary.unmatched.length})
                    </summary>
                    <ul className="bulk-unmatched-list">
                      {bulkMatchSummary.unmatched.map((item) => (
                        <li key={item.id} className="bulk-unmatched-item">
                          <span>
                            {item.displayName} (@{item.handle})
                          </span>
                          <button
                            type="button"
                            className="btn btn-compact"
                            disabled={isBusy}
                            onClick={() => onDismissBulkProfile(item.id)}
                          >
                            Omitir
                          </button>
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : null}
              </>
            )}
          </div>
        ) : activeCapture ? (
          <div className="capture-review-card">
            <div className="capture-review-top">
              <span className="source-pill">
                {formatExtensionPlatformLabel(activeCapture.platform)}
              </span>
              {captures.length > 1 ? (
                <span className="muted-text">{captures.length} capturas en cola</span>
              ) : null}
            </div>

            <div className="capture-profile-row">
              {activeCapture.photo ? (
                <img
                  src={activeCapture.photo.dataUrl}
                  alt={`Foto capturada de ${activeCapture.displayName}`}
                  width={72}
                  height={72}
                  decoding="async"
                  className="capture-avatar-preview"
                />
              ) : (
                <div className="capture-avatar-empty" aria-hidden="true">
                  Sin foto
                </div>
              )}

              <div className="capture-profile-info">
                <p className="capture-profile-name">{activeCapture.displayName}</p>
                <p className="capture-profile-handle">@{activeCapture.handle}</p>
                <a
                  href={activeCapture.profileUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="capture-profile-link"
                >
                  {activeCapture.profileUrl}
                </a>
                <p className="capture-photo-meta">
                  {activeCapture.photo
                    ? `Foto recortada localmente: ${activeCapture.photo.width}×${activeCapture.photo.height} JPEG (${Math.max(1, Math.round(activeCapture.photo.byteLength / 1024))} KB). Sin enlaces externos de CDN.`
                    : 'Captura sin foto de avatar. Podés vincular igual el perfil social.'}
                </p>
              </div>
            </div>

            {contacts.length === 0 ? (
              <p className="capture-empty-notice">
                Conectá Google Contacts o importá un archivo <code>.vcf</code> para vincular esta
                captura a uno de tus contactos. La captura queda guardada en memoria mientras
                conectás tu cuenta.
              </p>
            ) : (
              <>
                <div className="form-field">
                  <label htmlFor={contactSelectId} className="field-label">
                    Contacto destino
                  </label>
                  <select
                    id={contactSelectId}
                    className="field-input"
                    value={targetContactId}
                    onChange={(event) => setTargetContactId(event.target.value)}
                    disabled={isBusy}
                  >
                    {rankedContacts.map((entry) => (
                      <option key={entry.contact.id} value={entry.contact.id}>
                        {getContactFullName(entry.contact)}
                        {entry.reason ? ` — ${entry.reason}` : ''}
                      </option>
                    ))}
                  </select>
                  {topMatch && topMatch.score > 0 ? (
                    <p className="field-hint">
                      Sugerencia automática: {getContactFullName(topMatch.contact)} (
                      {topMatch.reason}).
                    </p>
                  ) : null}
                </div>

                <div className="capture-actions">
                  {hasPhoto ? (
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={isBusy || !targetContactId}
                      onClick={() => {
                        void onLinkAndApply(activeCapture, targetContactId);
                      }}
                    >
                      {isBusy
                        ? 'Aplicando…'
                        : isGoogleConnected
                          ? 'Vincular y aplicar en Google Contacts'
                          : 'Vincular y aplicar foto'}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className={hasPhoto ? 'btn' : 'btn btn-primary'}
                    disabled={isBusy || !targetContactId}
                    onClick={() => {
                      void onSaveAsCandidate(activeCapture, targetContactId);
                    }}
                  >
                    {isBusy
                      ? 'Guardando…'
                      : hasPhoto
                        ? 'Guardar como foto candidata'
                        : 'Vincular perfil social'}
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger-subtle"
                    disabled={isBusy}
                    onClick={() => onDismissCapture(activeCapture.id)}
                  >
                    Descartar
                  </button>
                </div>
              </>
            )}
          </div>
        ) : (
          <div className="capture-empty-state">
            <p className="subsection-heading">Cómo capturar un perfil o una lista</p>
            <ol className="capture-steps-list">
              <li>
                Cargá la carpeta <code>extension/</code> en modo desarrollador desde{' '}
                <code>chrome://extensions</code> (Chrome, Brave, Arc o Edge).
              </li>
              <li>
                Abrí un perfil individual o una lista de seguidos, seguidores, contactos o amigos en
                Instagram, LinkedIn, X o Facebook.
              </li>
              <li>
                Hacé clic en el ícono de la extensión, capturá el perfil o iniciá la captura masiva
                y enviá el resultado a Contacts Tree.
              </li>
            </ol>
          </div>
        )}

        <form className="capture-manual-form" onSubmit={handleImportManualJson}>
          <label htmlFor={manualJsonId} className="field-label">
            Alternativa manual: pegar captura (JSON) de la extensión
          </label>
          <textarea
            id={manualJsonId}
            rows={3}
            className="field-input field-textarea"
            value={manualJson}
            onChange={(event) => {
              setManualJson(event.target.value);
              if (manualError) {
                setManualError('');
              }
            }}
            placeholder='{"type":"CONTACTS_TREE_PROFILE_CAPTURE","version":1,...}'
          />
          {manualError ? (
            <p role="alert" className="capture-inline-error">
              {manualError}
            </p>
          ) : null}
          <button type="submit" className="btn" disabled={isBusy || !manualJson.trim()}>
            Cargar captura pegada
          </button>
        </form>
      </div>
    </dialog>
  );
}
