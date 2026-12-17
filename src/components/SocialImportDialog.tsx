import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import type { ArchivedPhoto, SocialPlatform, VerifiedSocialLink } from '../adapters';
import { getContactFullName, type Contact } from '../core';
import { parseSocialExportFile } from '../social/exportFileLoader';
import { buildSocialMatchSuggestions } from '../social/matcher';
import { fetchBlueskyProfile, fetchGitHubProfile } from '../social/publicLookup';
import type {
  ParsedSocialProfile,
  PublicLookupPlatform,
  PublicSocialProfile,
  SocialMatchSuggestion,
} from '../social/types';
import {
  formatSocialBadgeText,
  getSocialPlatformLabel,
  sanitizeHttpsProfileUrl,
} from '../social/urlSafety';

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
  const [isDragActive, setIsDragActive] = useState(false);
  const [isParsingFiles, setIsParsingFiles] = useState(false);
  const [parseWarnings, setParseWarnings] = useState<string[]>([]);
  const [parseSummary, setParseSummary] = useState('');

  const [lookupPlatform, setLookupPlatform] = useState<PublicLookupPlatform>('github');
  const [lookupHandle, setLookupHandle] = useState('');
  const [isLookingUp, setIsLookingUp] = useState(false);
  const [lookupError, setLookupError] = useState('');
  const [lookupProfile, setLookupProfile] = useState<PublicSocialProfile | null>(null);
  const [targetContactId, setTargetContactId] = useState(selectedContactId);
  const [shouldImportAvatar, setShouldImportAvatar] = useState(true);
  const [isImportingAvatar, setIsImportingAvatar] = useState(false);
  const [lookupSuccess, setLookupSuccess] = useState('');

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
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
    if (selectedContactId) {
      setTargetContactId(selectedContactId);
    } else if (contacts[0]?.id) {
      setTargetContactId(contacts[0].id);
    }
  }, [contacts, selectedContactId]);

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

  const detectedPlatformSummary = useMemo(() => {
    const counts = new Map<SocialPlatform, number>();
    for (const profile of parsedProfiles) {
      counts.set(profile.platform, (counts.get(profile.platform) ?? 0) + 1);
    }
    return Array.from(counts.entries()).map(
      ([platform, count]) => `${getSocialPlatformLabel(platform)} (${count})`,
    );
  }, [parsedProfiles]);

  const suggestedContactForLookup = useMemo(() => {
    if (!lookupProfile) {
      return null;
    }
    const matches = buildSocialMatchSuggestions(
      contacts,
      [
        {
          platform: lookupProfile.platform,
          handle: lookupProfile.handle,
          displayName: lookupProfile.displayName,
          url: lookupProfile.url,
          company: lookupProfile.company || undefined,
        },
      ],
      {},
    );
    return matches[0] ?? null;
  }, [contacts, lookupProfile]);

  useEffect(() => {
    if (suggestedContactForLookup) {
      setTargetContactId(suggestedContactForLookup.contactId);
    }
  }, [suggestedContactForLookup]);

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

  async function processExportFiles(fileList: FileList | File[]) {
    const files = Array.from(fileList);
    if (files.length === 0) {
      return;
    }

    setIsParsingFiles(true);
    setParseWarnings([]);
    setParseSummary('');

    const extractedProfiles: ParsedSocialProfile[] = [];
    const warnings: string[] = [];
    const platforms = new Set<SocialPlatform>();

    try {
      for (const file of files) {
        const result = await parseSocialExportFile(file);
        extractedProfiles.push(...result.profiles);
        warnings.push(...result.warnings);
        for (const platform of result.detectedPlatforms) {
          platforms.add(platform);
        }
      }

      if (extractedProfiles.length > 0) {
        onAddParsedProfiles(extractedProfiles);
        const platformNames = Array.from(platforms).map(getSocialPlatformLabel).join(', ');
        setParseSummary(
          `Se procesaron ${extractedProfiles.length} perfiles localmente (${platformNames}).`,
        );
      } else if (warnings.length === 0) {
        warnings.push('No se encontraron perfiles válidos en los archivos seleccionados.');
      }

      setParseWarnings(warnings);
    } finally {
      setIsParsingFiles(false);
    }
  }

  function handleFileInputChange(event: ChangeEvent<HTMLInputElement>) {
    const files = event.target.files;
    if (files && files.length > 0) {
      void processExportFiles(files);
    }
    event.target.value = '';
  }

  function handleDropFiles(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setIsDragActive(false);
    if (event.dataTransfer.files && event.dataTransfer.files.length > 0) {
      void processExportFiles(event.dataTransfer.files);
    }
  }

  async function handleLookupSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLookupError('');
    setLookupSuccess('');
    setLookupProfile(null);
    setIsLookingUp(true);

    try {
      const profile =
        lookupPlatform === 'github'
          ? await fetchGitHubProfile(lookupHandle)
          : await fetchBlueskyProfile(lookupHandle);
      setLookupProfile(profile);
      setShouldImportAvatar(Boolean(profile.avatarUrl));
    } catch (error) {
      setLookupError(
        error instanceof Error ? error.message : 'No se pudo consultar el perfil público.',
      );
    } finally {
      setIsLookingUp(false);
    }
  }

  async function handleConfirmLookupLink() {
    if (!lookupProfile || !targetContactId) {
      return;
    }

    setLookupError('');
    setLookupSuccess('');
    const targetContact = contactsById.get(targetContactId);
    const targetName = targetContact ? getContactFullName(targetContact) : 'el contacto';

    const verifiedLink: VerifiedSocialLink = {
      platform: lookupProfile.platform,
      handle: lookupProfile.handle,
      url: sanitizeHttpsProfileUrl(lookupProfile.url),
      verifiedAt: new Date().toISOString(),
    };

    onConfirmManualLink(targetContactId, verifiedLink);

    if (shouldImportAvatar && lookupProfile.avatarUrl) {
      setIsImportingAvatar(true);
      try {
        await onArchiveSocialAvatar(targetContactId, lookupProfile.avatarUrl);
        setLookupSuccess(
          `Se vinculó ${getSocialPlatformLabel(lookupProfile.platform)} y se archivó el avatar de ${targetName} mediante PhotoStore.`,
        );
      } catch (error) {
        setLookupError(
          error instanceof Error
            ? `El perfil se vinculó, pero no se pudo archivar el avatar: ${error.message}`
            : 'El perfil se vinculó, pero no se pudo archivar el avatar.',
        );
      } finally {
        setIsImportingAvatar(false);
      }
      return;
    }

    setLookupSuccess(
      `Se vinculó ${getSocialPlatformLabel(lookupProfile.platform)} a ${targetName}.`,
    );
  }

  async function handleImportLookupAvatarOnly() {
    if (!lookupProfile?.avatarUrl || !targetContactId) {
      return;
    }
    setLookupError('');
    setLookupSuccess('');
    setIsImportingAvatar(true);
    try {
      const targetContact = contactsById.get(targetContactId);
      const targetName = targetContact ? getContactFullName(targetContact) : 'el contacto';
      await onArchiveSocialAvatar(targetContactId, lookupProfile.avatarUrl);
      setLookupSuccess(`Avatar de ${targetName} archivado localmente en 512 × 512 JPEG.`);
    } catch (error) {
      setLookupError(
        error instanceof Error ? error.message : 'No se pudo archivar el avatar público.',
      );
    } finally {
      setIsImportingAvatar(false);
    }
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

  const safeLookupUrl = lookupProfile ? sanitizeHttpsProfileUrl(lookupProfile.url) : '';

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

        <div className="social-dialog-tabs" role="tablist" aria-label="Métodos de vinculación social">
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
            <input
              ref={fileInputRef}
              type="file"
              accept=".zip,.json,.csv,.js,application/zip,application/json,text/csv,text/javascript"
              multiple
              className="visually-hidden"
              aria-label="Seleccionar archivos de exportación social"
              onChange={handleFileInputChange}
            />

            <div
              className={`social-dropzone ${isDragActive ? 'is-drag-active' : ''}`}
              onDragOver={(event) => {
                event.preventDefault();
                setIsDragActive(true);
              }}
              onDragLeave={() => setIsDragActive(false)}
              onDrop={handleDropFiles}
            >
              <div className="social-dropzone-copy">
                <p className="subsection-heading">Procesamiento 100 % local en tu navegador</p>
                <p className="muted-text">
                  Soltá o elegí archivos oficiales de Instagram (<code>following.json</code>),
                  Facebook (<code>friends.json</code>), LinkedIn (<code>Connections.csv</code>), X (
                  <code>following.js</code>) o el archivo <code>.zip</code> completo. Los datos nunca
                  salen de tu dispositivo.
                </p>
              </div>
              <div className="social-dropzone-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={isParsingFiles}
                  onClick={() => fileInputRef.current?.click()}
                >
                  {isParsingFiles ? 'Analizando archivos…' : 'Elegir archivos de exportación'}
                </button>
                {parsedProfiles.length > 0 ? (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      onClearParsedProfiles();
                      setParseSummary('');
                      setParseWarnings([]);
                    }}
                  >
                    Limpiar lista cargada
                  </button>
                ) : null}
              </div>
            </div>

            {parseSummary ? (
              <p className="social-notice social-notice-success" role="status">
                {parseSummary}
              </p>
            ) : null}

            {detectedPlatformSummary.length > 0 ? (
              <div className="social-parsed-summary">
                <span className="muted-text">
                  Perfiles cargados en memoria: {detectedPlatformSummary.join(' · ')}
                </span>
              </div>
            ) : null}

            {parseWarnings.length > 0 ? (
              <ul className="social-warnings" role="alert">
                {parseWarnings.map((warning, index) => (
                  <li key={`${warning}-${index}`}>{warning}</li>
                ))}
              </ul>
            ) : null}

            <section className="social-queue-section" aria-labelledby={`${fieldIdPrefix}-queue-heading`}>
              <div className="social-queue-header">
                <h2 id={`${fieldIdPrefix}-queue-heading`} className="subsection-heading">
                  Cola de confirmación ({suggestions.length})
                </h2>
                <span className="muted-text">Confirmá o descartá cada vínculo en un clic</span>
              </div>

              {suggestions.length > 0 ? (
                <ul className="social-queue-list" role="list">
                  {suggestions.map((suggestion) => {
                    const contact = contactsById.get(suggestion.contactId);
                    if (!contact) {
                      return null;
                    }
                    const contactName = getContactFullName(contact);
                    const safeUrl = sanitizeHttpsProfileUrl(suggestion.profile.url);
                    const confidencePercent = Math.round(suggestion.score * 100);
                    const platformLabel = getSocialPlatformLabel(suggestion.profile.platform);
                    const badgeText = formatSocialBadgeText({
                      platform: suggestion.profile.platform,
                      handle: suggestion.profile.handle,
                      url: suggestion.profile.url,
                    });

                    return (
                      <li key={suggestion.id} className="social-queue-item">
                        <div className="social-queue-meta">
                          <div className="social-queue-top">
                            <span
                              className={`social-platform-pill platform-${suggestion.profile.platform}`}
                            >
                              {platformLabel}
                            </span>
                            <span className="social-confidence-pill">
                              {suggestion.reasonLabel} · {confidencePercent}%
                            </span>
                          </div>

                          <div className="social-queue-match-line">
                            <strong>{suggestion.profile.displayName || badgeText}</strong>
                            <span className="muted-text"> ({badgeText})</span>
                            <span className="social-arrow" aria-hidden="true">
                              →
                            </span>
                            <strong>{contactName}</strong>
                            {contact.organizationName ? (
                              <span className="muted-text"> · {contact.organizationName}</span>
                            ) : null}
                          </div>

                          {safeUrl ? (
                            <a
                              href={safeUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="social-external-preview"
                            >
                              {safeUrl}
                            </a>
                          ) : null}
                        </div>

                        <div className="social-queue-actions">
                          <button
                            type="button"
                            className="btn btn-primary btn-compact"
                            aria-label={`Confirmar ${platformLabel} de ${contactName}`}
                            onClick={() => onConfirmSuggestion(suggestion)}
                          >
                            Confirmar
                          </button>
                          <button
                            type="button"
                            className="btn btn-compact"
                            aria-label={`Descartar ${platformLabel} para ${contactName}`}
                            onClick={() => onDismissSuggestion(suggestion.id)}
                          >
                            Descartar
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="empty-state">
                  {parsedProfiles.length > 0
                    ? 'No quedaron coincidencias pendientes con tus contactos actuales.'
                    : 'Cargá una exportación oficial para detectar coincidencias exactas y aproximadas con tus contactos.'}
                </p>
              )}
            </section>
          </div>

          <div
            id={`${tabIdPrefix}-panel-lookup`}
            role="tabpanel"
            aria-labelledby={`${tabIdPrefix}-lookup`}
            hidden={activeTab !== 'lookup'}
            className="social-panel"
          >
            <form className="social-lookup-form" onSubmit={handleLookupSubmit}>
              <div className="form-grid-two">
                <div className="form-field">
                  <label htmlFor={`${fieldIdPrefix}-platform`} className="field-label">
                    Red pública
                  </label>
                  <select
                    id={`${fieldIdPrefix}-platform`}
                    className="field-input"
                    value={lookupPlatform}
                    onChange={(event) => {
                      setLookupPlatform(event.target.value as PublicLookupPlatform);
                      setLookupError('');
                      setLookupSuccess('');
                    }}
                  >
                    <option value="github">GitHub</option>
                    <option value="bluesky">Bluesky</option>
                  </select>
                </div>

                <div className="form-field">
                  <label htmlFor={`${fieldIdPrefix}-handle`} className="field-label">
                    Handle o usuario público
                  </label>
                  <input
                    id={`${fieldIdPrefix}-handle`}
                    type="text"
                    enterKeyHint="search"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    className="field-input"
                    value={lookupHandle}
                    onChange={(event) => setLookupHandle(event.target.value)}
                    placeholder={
                      lookupPlatform === 'github' ? 'Ej. octocat' : 'Ej. usuario.bsky.social'
                    }
                    required
                  />
                </div>
              </div>

              <button
                type="submit"
                className="btn btn-primary"
                disabled={isLookingUp || !lookupHandle.trim()}
              >
                {isLookingUp ? 'Consultando API pública…' : 'Buscar perfil público'}
              </button>
            </form>

            {lookupError ? (
              <p className="social-notice social-notice-error" role="alert">
                {lookupError}
              </p>
            ) : null}

            {lookupSuccess ? (
              <p className="social-notice social-notice-success" role="status">
                {lookupSuccess}
              </p>
            ) : null}

            {lookupProfile ? (
              <section className="social-lookup-card" aria-label="Perfil público encontrado">
                <div className="social-lookup-card-header">
                  <div>
                    <div className="social-queue-top">
                      <span className={`social-platform-pill platform-${lookupProfile.platform}`}>
                        {getSocialPlatformLabel(lookupProfile.platform)}
                      </span>
                      <span className="muted-text">@{lookupProfile.handle}</span>
                    </div>
                    <h2 className="social-lookup-name">{lookupProfile.displayName}</h2>
                    {lookupProfile.company ? (
                      <p className="muted-text">{lookupProfile.company}</p>
                    ) : null}
                    {lookupProfile.bio ? <p className="social-lookup-bio">{lookupProfile.bio}</p> : null}
                    {safeLookupUrl ? (
                      <a
                        href={safeLookupUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="social-external-preview"
                      >
                        {safeLookupUrl}
                      </a>
                    ) : null}
                  </div>
                </div>

                <div className="form-field">
                  <label htmlFor={`${fieldIdPrefix}-target-contact`} className="field-label">
                    Contacto a vincular
                  </label>
                  <select
                    id={`${fieldIdPrefix}-target-contact`}
                    className="field-input"
                    value={targetContactId}
                    onChange={(event) => setTargetContactId(event.target.value)}
                  >
                    {contacts.map((contact) => (
                      <option key={contact.id} value={contact.id}>
                        {getContactFullName(contact)}
                      </option>
                    ))}
                  </select>
                </div>

                {lookupProfile.avatarUrl ? (
                  <label className="social-checkbox-row">
                    <input
                      type="checkbox"
                      checked={shouldImportAvatar}
                      onChange={(event) => setShouldImportAvatar(event.target.checked)}
                    />
                    <span>
                      Importar avatar mediante PhotoStore (512 × 512 JPEG local, sin hotlink
                      externo)
                    </span>
                  </label>
                ) : (
                  <p className="muted-text">Este perfil no tiene avatar público disponible.</p>
                )}

                <div className="social-lookup-actions">
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={isImportingAvatar || !targetContactId}
                    onClick={() => {
                      void handleConfirmLookupLink();
                    }}
                  >
                    {isImportingAvatar ? 'Archivando avatar…' : 'Confirmar vínculo'}
                  </button>
                  {lookupProfile.avatarUrl ? (
                    <button
                      type="button"
                      className="btn"
                      disabled={isImportingAvatar || !targetContactId}
                      onClick={() => {
                        void handleImportLookupAvatarOnly();
                      }}
                    >
                      Solo importar avatar
                    </button>
                  ) : null}
                </div>
              </section>
            ) : null}
          </div>
        </div>
      </div>
    </dialog>
  );
}
