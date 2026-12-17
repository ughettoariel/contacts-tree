import { useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import { getContactFullName, type Contact } from '../core';
import {
  formatExtensionPlatformLabel,
  parseCapturedProfileJson,
  rankContactsForCapturedProfile,
  type CapturedProfilePayload,
} from '../integrations';

interface ExtensionCapturePanelProps {
  isOpen: boolean;
  captures: readonly CapturedProfilePayload[];
  contacts: readonly Contact[];
  selectedContactId: string;
  isGoogleConnected: boolean;
  isBusy: boolean;
  onClose: () => void;
  onReceiveManualCapture: (capture: CapturedProfilePayload) => void;
  onSaveAsCandidate: (capture: CapturedProfilePayload, contactId: string) => Promise<void>;
  onLinkAndApply: (capture: CapturedProfilePayload, contactId: string) => Promise<void>;
  onDismissCapture: (captureId: string) => void;
}

export function ExtensionCapturePanel({
  isOpen,
  captures,
  contacts,
  selectedContactId,
  isGoogleConnected,
  isBusy,
  onClose,
  onReceiveManualCapture,
  onSaveAsCandidate,
  onLinkAndApply,
  onDismissCapture,
}: ExtensionCapturePanelProps) {
  const headingId = useId();
  const contactSelectId = useId();
  const manualJsonId = useId();

  const activeCapture = captures[0] ?? null;

  const rankedContacts = useMemo(() => {
    if (!activeCapture) {
      return [];
    }
    return rankContactsForCapturedProfile(activeCapture, contacts);
  }, [activeCapture, contacts]);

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
  const [manualJson, setManualJson] = useState('');
  const [manualError, setManualError] = useState('');

  useEffect(() => {
    setTargetContactId(suggestedContactId);
  }, [activeCapture?.id, suggestedContactId]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        onClose();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen) {
    return null;
  }

  function handleImportManualJson(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setManualError('');
    try {
      const validated = parseCapturedProfileJson(manualJson);
      onReceiveManualCapture(validated);
      setManualJson('');
    } catch (error) {
      setManualError(
        error instanceof Error ? error.message : 'No se pudo validar la captura pegada.',
      );
    }
  }

  const topMatch = rankedContacts[0];
  const hasPhoto = Boolean(activeCapture?.photo);

  return (
    <div className="capture-modal-backdrop" role="presentation" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        className="capture-modal"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="capture-modal-header">
          <div>
            <h2 id={headingId} className="capture-modal-title">
              Extensión del navegador
            </h2>
            <p className="muted-text">
              Vinculá perfiles y fotos 512×512 JPEG capturados en un clic desde Instagram, LinkedIn,
              X o Facebook.
            </p>
          </div>
          <button
            type="button"
            className="btn-icon-close"
            aria-label="Cerrar panel de extensión"
            onClick={onClose}
          >
            ✕
          </button>
        </div>

        {activeCapture ? (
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
            <p className="subsection-heading">Cómo capturar un perfil real</p>
            <ol className="capture-steps-list">
              <li>
                Cargá la carpeta <code>extension/</code> en modo desarrollador desde{' '}
                <code>chrome://extensions</code> (Chrome, Brave, Arc o Edge).
              </li>
              <li>Abrí un perfil de Instagram, LinkedIn, X o Facebook en otra pestaña.</li>
              <li>
                Hacé clic en el ícono de la extensión, presioná <strong>Capturar perfil</strong> y
                luego <strong>Enviar a Contacts Tree</strong>.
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
    </div>
  );
}
