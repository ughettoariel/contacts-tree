import {
  memo,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import type { VerifiedSocialLink } from '../adapters';
import {
  getContactFullName,
  getInverseRelationKey,
  getRelationInfo,
  RELATION_CATALOG,
  type Contact,
  type PendingContactDiff,
  type RelationshipEdge,
} from '../core';
import {
  formatExtensionPlatformLabel,
  type CandidateContactPhoto,
} from '../integrations';
import {
  formatSocialBadgeText,
  getSocialPlatformLabel,
  sanitizeHttpsProfileUrl,
} from '../social/urlSafety';
import { cropImageBlobToSquareJpeg, hasContactPhoto } from './avatarUtils';
import { ContactAvatar } from './ContactAvatar';

type InspectorTab = 'connections' | 'edit' | 'photos';

interface ContactDraft {
  givenName: string;
  familyName: string;
  nickname: string;
  organizationName: string;
  jobTitle: string;
  birthday: string;
  phone: string;
  email: string;
  notes: string;
}

interface ContactInspectorProps {
  selectedContact: Contact | null;
  allContacts: readonly Contact[];
  allContactsById: ReadonlyMap<string, Contact>;
  edges: readonly RelationshipEdge[];
  socialLinks: readonly VerifiedSocialLink[];
  pendingDiff?: PendingContactDiff | null;
  candidatePhotos?: readonly CandidateContactPhoto[];
  isGoogleConnected?: boolean;
  isUploadingPhoto?: boolean;
  embeddedInSheet?: boolean;
  onSelectContact: (contactId: string) => void;
  onCreateEdge: (fromId: string, toId: string, fromLabel: string, toLabel: string) => void;
  onDeleteEdge: (edgeId: string) => void;
  onEditEdge: (edgeId: string) => void;
  onUpdateContact: (contactId: string, updated: Contact) => void;
  onUpdateContactPhoto: (contactId: string, photoBase64: string) => void;
  onProcessContactPhotoFile?: (contactId: string, file: File) => Promise<void>;
  onRemoveContactPhoto: (contactId: string) => void;
  onApplyCandidatePhoto?: (contactId: string, candidateId: string) => Promise<void>;
  onDismissCandidatePhoto?: (contactId: string, candidateId: string) => void;
  onOpenExtensionCapture?: () => void;
  onRemoveSocialLink: (contactId: string, link: VerifiedSocialLink) => void;
  onOpenSocialImporter: (initialTab?: 'exports' | 'lookup') => void;
  onReportError: (message: string) => void;
}

const TABS: ReadonlyArray<{ id: InspectorTab; label: string }> = [
  { id: 'connections', label: 'Conexiones' },
  { id: 'edit', label: 'Editar ficha' },
  { id: 'photos', label: 'Fotos' },
];

function createDraftFromContact(contact: Contact | null): ContactDraft {
  if (!contact) {
    return {
      givenName: '',
      familyName: '',
      nickname: '',
      organizationName: '',
      jobTitle: '',
      birthday: '',
      phone: '',
      email: '',
      notes: '',
    };
  }
  return {
    givenName: contact.givenName,
    familyName: contact.familyName,
    nickname: contact.nickname,
    organizationName: contact.organizationName,
    jobTitle: contact.jobTitle,
    birthday: contact.birthday,
    phone: contact.phones[0]?.value ?? '',
    email: contact.emails[0]?.value ?? '',
    notes: contact.notes,
  };
}

const EMPTY_CANDIDATE_PHOTOS: readonly CandidateContactPhoto[] = [];

export const ContactInspector = memo(function ContactInspector({
  selectedContact,
  allContacts,
  allContactsById,
  edges,
  socialLinks,
  pendingDiff,
  candidatePhotos = EMPTY_CANDIDATE_PHOTOS,
  isGoogleConnected = false,
  isUploadingPhoto = false,
  embeddedInSheet = false,
  onSelectContact,
  onCreateEdge,
  onDeleteEdge,
  onEditEdge,
  onUpdateContact,
  onUpdateContactPhoto,
  onProcessContactPhotoFile,
  onRemoveContactPhoto,
  onApplyCandidatePhoto,
  onDismissCandidatePhoto,
  onOpenExtensionCapture,
  onRemoveSocialLink,
  onOpenSocialImporter,
  onReportError,
}: ContactInspectorProps) {
  const [activeTab, setActiveTab] = useState<InspectorTab>('connections');
  const [draft, setDraft] = useState<ContactDraft>(() => createDraftFromContact(selectedContact));
  const [isAddLinkOpen, setIsAddLinkOpen] = useState(false);
  const [newTargetId, setNewTargetId] = useState('');
  const [newRelationKey, setNewRelationKey] = useState('friend');
  const [customFromLabel, setCustomFromLabel] = useState('');
  const [customToLabel, setCustomToLabel] = useState('');
  const [isProcessingPhoto, setIsProcessingPhoto] = useState(false);

  const tabButtonRefs = useRef<Record<InspectorTab, HTMLButtonElement | null>>({
    connections: null,
    edit: null,
    photos: null,
  });
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);

  const tabIdPrefix = useId();
  const fieldIdPrefix = useId();

  const selectedId = selectedContact?.id ?? '';
  const selectedGivenName = selectedContact?.givenName ?? '';
  const selectedFamilyName = selectedContact?.familyName ?? '';
  const selectedNickname = selectedContact?.nickname ?? '';
  const selectedOrganizationName = selectedContact?.organizationName ?? '';
  const selectedJobTitle = selectedContact?.jobTitle ?? '';
  const selectedBirthday = selectedContact?.birthday ?? '';
  const selectedPrimaryPhone = selectedContact?.phones[0]?.value ?? '';
  const selectedPrimaryEmail = selectedContact?.emails[0]?.value ?? '';
  const selectedNotes = selectedContact?.notes ?? '';

  useEffect(() => {
    setDraft({
      givenName: selectedGivenName,
      familyName: selectedFamilyName,
      nickname: selectedNickname,
      organizationName: selectedOrganizationName,
      jobTitle: selectedJobTitle,
      birthday: selectedBirthday,
      phone: selectedPrimaryPhone,
      email: selectedPrimaryEmail,
      notes: selectedNotes,
    });
  }, [
    selectedId,
    selectedGivenName,
    selectedFamilyName,
    selectedNickname,
    selectedOrganizationName,
    selectedJobTitle,
    selectedBirthday,
    selectedPrimaryPhone,
    selectedPrimaryEmail,
    selectedNotes,
  ]);

  useEffect(() => {
    setNewTargetId('');
    setIsAddLinkOpen(false);
  }, [selectedId]);

  const selectedBidirectionalLinks = useMemo(() => {
    if (!selectedContact) {
      return [];
    }
    return edges
      .filter((edge) => edge.fromId === selectedContact.id || edge.toId === selectedContact.id)
      .map((edge) => {
        const isOrigin = edge.fromId === selectedContact.id;
        const otherId = isOrigin ? edge.toId : edge.fromId;
        const otherContact = allContactsById.get(otherId);
        if (!otherContact) {
          return null;
        }
        return {
          edgeId: edge.id,
          otherId,
          otherName: getContactFullName(otherContact),
          otherGivenName: otherContact.givenName || getContactFullName(otherContact),
          forwardLabel: getRelationInfo(isOrigin ? edge.fromLabel : edge.toLabel).label,
          inverseLabel: getRelationInfo(isOrigin ? edge.toLabel : edge.fromLabel).label,
        };
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item));
  }, [allContactsById, edges, selectedContact]);

  const availableTargets = useMemo(() => {
    if (!selectedContact) {
      return [];
    }
    return allContacts.filter((candidate) => candidate.id !== selectedContact.id);
  }, [allContacts, selectedContact]);

  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, currentIndex: number) {
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') {
      nextIndex = (currentIndex + 1) % TABS.length;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (currentIndex - 1 + TABS.length) % TABS.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = TABS.length - 1;
    }

    if (nextIndex === null) {
      return;
    }
    event.preventDefault();
    const nextTab = TABS[nextIndex].id;
    setActiveTab(nextTab);
    tabButtonRefs.current[nextTab]?.focus();
  }

  function handleAddRelationSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedContact || !newTargetId) {
      return;
    }
    if (newRelationKey === '__custom__') {
      const cleanedFrom = customFromLabel.trim();
      if (!cleanedFrom) {
        return;
      }
      const cleanedTo = customToLabel.trim() || getInverseRelationKey(cleanedFrom);
      onCreateEdge(selectedContact.id, newTargetId, cleanedFrom, cleanedTo);
      setCustomFromLabel('');
      setCustomToLabel('');
    } else {
      onCreateEdge(
        selectedContact.id,
        newTargetId,
        newRelationKey,
        getInverseRelationKey(newRelationKey),
      );
    }
    setNewTargetId('');
    setIsAddLinkOpen(false);
  }

  function handleEditSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedContact) {
      return;
    }
    const trimmedPhone = draft.phone.trim();
    const trimmedEmail = draft.email.trim();
    const nextPhones = trimmedPhone
      ? [{ label: selectedContact.phones[0]?.label || 'mobile', value: trimmedPhone }, ...selectedContact.phones.slice(1)]
      : selectedContact.phones.slice(1);
    const nextEmails = trimmedEmail
      ? [{ label: selectedContact.emails[0]?.label || 'home', value: trimmedEmail }, ...selectedContact.emails.slice(1)]
      : selectedContact.emails.slice(1);

    onUpdateContact(selectedContact.id, {
      ...selectedContact,
      givenName: draft.givenName.trim(),
      familyName: draft.familyName.trim(),
      nickname: draft.nickname.trim(),
      organizationName: draft.organizationName.trim(),
      jobTitle: draft.jobTitle.trim(),
      birthday: draft.birthday.trim(),
      phones: nextPhones,
      emails: nextEmails,
      notes: draft.notes.trim(),
    });
  }

  async function processPhotoBlob(blob: Blob) {
    if (!selectedContact) {
      return;
    }
    if (onProcessContactPhotoFile) {
      const file =
        blob instanceof File
          ? blob
          : new File([blob], 'contact-photo.jpg', { type: blob.type || 'image/jpeg' });
      await onProcessContactPhotoFile(selectedContact.id, file);
      return;
    }
    if (!blob.type.startsWith('image/')) {
      onReportError('Elegí o pegá una imagen válida (JPG, PNG o WebP).');
      return;
    }
    setIsProcessingPhoto(true);
    try {
      const croppedJpeg = await cropImageBlobToSquareJpeg(blob, 512);
      onUpdateContactPhoto(selectedContact.id, croppedJpeg);
    } catch {
      onReportError('No se pudo procesar la foto seleccionada.');
    } finally {
      setIsProcessingPhoto(false);
    }
  }

  async function handlePhotoFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) {
      return;
    }
    await processPhotoBlob(file);
  }

  async function handlePhotoPaste(event: ClipboardEvent<HTMLDivElement>) {
    const items = Array.from(event.clipboardData?.items ?? []);
    const imageItem = items.find((item) => item.type.startsWith('image/'));
    const blob = imageItem?.getAsFile();
    if (!blob) {
      return;
    }
    event.preventDefault();
    await processPhotoBlob(blob);
  }

  async function handleClipboardButtonClick() {
    if (!navigator.clipboard || typeof navigator.clipboard.read !== 'function') {
      onReportError('Tu navegador no permite leer imágenes directamente. Pegá con Ctrl+V o Cmd+V en la zona de foto.');
      return;
    }
    try {
      const clipboardItems = await navigator.clipboard.read();
      for (const item of clipboardItems) {
        const imageType = item.types.find((type) => type.startsWith('image/'));
        if (imageType) {
          const blob = await item.getType(imageType);
          await processPhotoBlob(blob);
          return;
        }
      }
      onReportError('No se encontró ninguna imagen en el portapapeles.');
    } catch {
      onReportError('No se pudo leer el portapapeles. Probá pegar con Ctrl+V o Cmd+V.');
    }
  }

  if (!selectedContact) {
    return (
      <aside
        className={`inspector ${embeddedInSheet ? 'inspector-in-sheet' : ''}`}
        aria-label="Ficha del contacto"
      >
        <p className="empty-state">Elegí un contacto en el mapa o en la Agenda.</p>
      </aside>
    );
  }

  const contactHasPhoto = hasContactPhoto(selectedContact);
  const fullName = getContactFullName(selectedContact);

  return (
    <aside
      className={`inspector ${embeddedInSheet ? 'inspector-in-sheet' : ''}`}
      aria-label="Ficha del contacto"
    >
      <div className="inspector-header">
        <ContactAvatar contact={selectedContact} size="lg" />
        <div className="inspector-identity">
          <h2 className="inspector-name">{fullName}</h2>
          <p className="muted-text">
            {[selectedContact.jobTitle, selectedContact.organizationName]
              .filter(Boolean)
              .join(', ') || 'Sin datos laborales'}
          </p>
          <p className="inspector-origin">Origen: {selectedContact.containerName}</p>
          {pendingDiff ? (
            <span className="pending-tag pending-tag-inline">Cambios sin sincronizar</span>
          ) : null}
        </div>
      </div>

      {pendingDiff ? (
        <div className="pending-card" aria-label="Cambios pendientes de sincronizar">
          <p className="pending-card-title">Pendiente de guardar en Google</p>
          <ul className="pending-card-list">
            {pendingDiff.changes.map((change) => (
              <li key={change}>{change}</li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="inspector-tabs" role="tablist" aria-label="Secciones de la ficha">
        {TABS.map((tab, index) => {
          const isSelected = activeTab === tab.id;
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
            </button>
          );
        })}
      </div>

      <div
        id={`${tabIdPrefix}-panel-connections`}
        role="tabpanel"
        aria-labelledby={`${tabIdPrefix}-connections`}
        hidden={activeTab !== 'connections'}
      >
        <div className="inspector-panel-body">
          <section className="inspector-section" aria-labelledby={`${fieldIdPrefix}-links-heading`}>
            <h3 id={`${fieldIdPrefix}-links-heading`} className="subsection-heading">
              Vínculos bidireccionales ({selectedBidirectionalLinks.length})
            </h3>

            {selectedBidirectionalLinks.length > 0 ? (
              <ul className="relations-list" role="list">
                {selectedBidirectionalLinks.map((link) => (
                  <li key={link.edgeId} className="relation-row">
                    <button
                      type="button"
                      className="relation-item"
                      onClick={() => onSelectContact(link.otherId)}
                    >
                      <span className="relation-main">
                        {link.forwardLabel}: {link.otherName}
                      </span>
                      <span className="relation-inverse">
                        En {link.otherGivenName}: {link.inverseLabel}
                      </span>
                    </button>
                    <div className="relation-row-actions">
                      <button
                        type="button"
                        className="btn btn-compact"
                        aria-label={`Editar vínculo con ${link.otherName}`}
                        onClick={() => onEditEdge(link.edgeId)}
                      >
                        Editar
                      </button>
                      <button
                        type="button"
                        className="btn btn-compact btn-danger-subtle"
                        aria-label={`Quitar vínculo con ${link.otherName}`}
                        onClick={() => onDeleteEdge(link.edgeId)}
                      >
                        Quitar
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted-text">Todavía no tiene vínculos registrados.</p>
            )}
          </section>

          <section
            className="inspector-section inspector-divider"
            aria-labelledby={`${fieldIdPrefix}-social-heading`}
          >
            <div className="tray-header">
              <h3 id={`${fieldIdPrefix}-social-heading`} className="subsection-heading">
                Perfiles sociales ({socialLinks.length})
              </h3>
              <button
                type="button"
                className="btn btn-compact"
                onClick={() => onOpenSocialImporter('lookup')}
              >
                + Vincular
              </button>
            </div>

            {socialLinks.length > 0 ? (
              <ul className="social-badges-list" role="list">
                {socialLinks.map((link, index) => {
                  const safeUrl = sanitizeHttpsProfileUrl(link.url);
                  const platformLabel = getSocialPlatformLabel(link.platform);
                  const badgeText = formatSocialBadgeText(link);
                  const badgeKey = `${link.platform}-${link.handle}-${link.url}-${index}`;

                  return (
                    <li key={badgeKey} className="social-badge-row">
                      {safeUrl ? (
                        <a
                          href={safeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={`social-badge-link platform-${link.platform}`}
                          aria-label={`${platformLabel}: ${badgeText} (se abre en una pestaña nueva)`}
                        >
                          <span className="social-badge-platform">{platformLabel}</span>
                          <span className="social-badge-handle">{badgeText}</span>
                        </a>
                      ) : (
                        <span className={`social-badge-link platform-${link.platform}`}>
                          <span className="social-badge-platform">{platformLabel}</span>
                          <span className="social-badge-handle">{badgeText}</span>
                        </span>
                      )}
                      <button
                        type="button"
                        className="btn btn-compact btn-danger-subtle"
                        aria-label={`Quitar perfil de ${platformLabel} (${badgeText})`}
                        onClick={() => onRemoveSocialLink(selectedContact.id, link)}
                      >
                        Quitar
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="muted-text">
                Todavía no tiene perfiles verificados. Importá exportaciones locales o buscá su
                usuario en GitHub o Bluesky.
              </p>
            )}
          </section>

          {availableTargets.length > 0 ? (
            <section
              className="inspector-section inspector-divider"
              aria-labelledby={`${fieldIdPrefix}-add-link-heading`}
            >
              <div className="tray-header">
                <h3 id={`${fieldIdPrefix}-add-link-heading`} className="subsection-heading">
                  Agregar vínculo
                </h3>
                <button
                  type="button"
                  className="btn btn-compact"
                  aria-expanded={isAddLinkOpen}
                  onClick={() => setIsAddLinkOpen((open) => !open)}
                >
                  {isAddLinkOpen ? 'Ocultar' : '+ Nuevo'}
                </button>
              </div>
              {isAddLinkOpen ? (
                <form className="inspector-form" onSubmit={handleAddRelationSubmit}>
                  <div className="form-field">
                    <label htmlFor={`${fieldIdPrefix}-target`} className="field-label">
                      Contacto
                    </label>
                    <select
                      id={`${fieldIdPrefix}-target`}
                      className="field-input"
                      value={newTargetId}
                      onChange={(event) => setNewTargetId(event.target.value)}
                      required
                    >
                      <option value="">Elegí un contacto</option>
                      {availableTargets.map((candidate) => (
                        <option key={candidate.id} value={candidate.id}>
                          {getContactFullName(candidate)}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="form-field">
                    <label htmlFor={`${fieldIdPrefix}-relation-type`} className="field-label">
                      Tipo de vínculo
                    </label>
                    <select
                      id={`${fieldIdPrefix}-relation-type`}
                      className="field-input"
                      value={newRelationKey}
                      onChange={(event) => setNewRelationKey(event.target.value)}
                    >
                      {RELATION_CATALOG.map((entry) => (
                        <option key={entry.key} value={entry.key}>
                          {entry.label}
                        </option>
                      ))}
                      <option value="__custom__">Etiqueta personalizada</option>
                    </select>
                  </div>

                  {newRelationKey === '__custom__' ? (
                    <>
                      <div className="form-field">
                        <label htmlFor={`${fieldIdPrefix}-custom-from`} className="field-label">
                          Etiqueta en {selectedContact.givenName || fullName}
                        </label>
                        <input
                          id={`${fieldIdPrefix}-custom-from`}
                          type="text"
                          className="field-input"
                          value={customFromLabel}
                          onChange={(event) => setCustomFromLabel(event.target.value)}
                          placeholder="Ej. Socio, Vecino, Padrino"
                          required
                        />
                      </div>
                      <div className="form-field">
                        <label htmlFor={`${fieldIdPrefix}-custom-to`} className="field-label">
                          Etiqueta inversa (opcional)
                        </label>
                        <input
                          id={`${fieldIdPrefix}-custom-to`}
                          type="text"
                          className="field-input"
                          value={customToLabel}
                          onChange={(event) => setCustomToLabel(event.target.value)}
                          placeholder="Ej. Socio, Vecino, Ahijado"
                        />
                      </div>
                    </>
                  ) : null}

                  <button type="submit" className="btn btn-primary btn-full">
                    Crear vínculo
                  </button>
                </form>
              ) : null}
            </section>
          ) : null}
        </div>
      </div>

      <div
        id={`${tabIdPrefix}-panel-edit`}
        role="tabpanel"
        aria-labelledby={`${tabIdPrefix}-edit`}
        hidden={activeTab !== 'edit'}
      >
        <div className="inspector-panel-body">
          <form className="inspector-form" onSubmit={handleEditSubmit}>
            <div className="form-grid-two">
              <div className="form-field">
                <label htmlFor={`${fieldIdPrefix}-given`} className="field-label">
                  Nombre
                </label>
                <input
                  id={`${fieldIdPrefix}-given`}
                  type="text"
                  autoComplete="given-name"
                  className="field-input"
                  value={draft.givenName}
                  onChange={(event) =>
                    setDraft((current) => ({ ...current, givenName: event.target.value }))
                  }
                />
              </div>
              <div className="form-field">
                <label htmlFor={`${fieldIdPrefix}-family`} className="field-label">
                  Apellido
                </label>
                <input
                  id={`${fieldIdPrefix}-family`}
                  type="text"
                  autoComplete="family-name"
                  className="field-input"
                  value={draft.familyName}
                  onChange={(event) =>
                    setDraft((current) => ({ ...current, familyName: event.target.value }))
                  }
                />
              </div>
            </div>

            <div className="form-field">
              <label htmlFor={`${fieldIdPrefix}-nickname`} className="field-label">
                Apodo
              </label>
              <input
                id={`${fieldIdPrefix}-nickname`}
                type="text"
                autoComplete="nickname"
                className="field-input"
                value={draft.nickname}
                onChange={(event) =>
                  setDraft((current) => ({ ...current, nickname: event.target.value }))
                }
              />
            </div>

            <div className="form-field">
              <label htmlFor={`${fieldIdPrefix}-org`} className="field-label">
                Empresa u organización
              </label>
              <input
                id={`${fieldIdPrefix}-org`}
                type="text"
                autoComplete="organization"
                className="field-input"
                value={draft.organizationName}
                onChange={(event) =>
                  setDraft((current) => ({ ...current, organizationName: event.target.value }))
                }
              />
            </div>

            <div className="form-field">
              <label htmlFor={`${fieldIdPrefix}-title`} className="field-label">
                Cargo
              </label>
              <input
                id={`${fieldIdPrefix}-title`}
                type="text"
                autoComplete="organization-title"
                className="field-input"
                value={draft.jobTitle}
                onChange={(event) =>
                  setDraft((current) => ({ ...current, jobTitle: event.target.value }))
                }
              />
            </div>

            <div className="form-field">
              <label htmlFor={`${fieldIdPrefix}-phone`} className="field-label">
                Teléfono
              </label>
              <input
                id={`${fieldIdPrefix}-phone`}
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                className="field-input"
                value={draft.phone}
                onChange={(event) =>
                  setDraft((current) => ({ ...current, phone: event.target.value }))
                }
              />
            </div>

            <div className="form-field">
              <label htmlFor={`${fieldIdPrefix}-email`} className="field-label">
                Correo
              </label>
                <input
                  id={`${fieldIdPrefix}-email`}
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  className="field-input"
                  value={draft.email}
                  onChange={(event) =>
                    setDraft((current) => ({ ...current, email: event.target.value }))
                  }
                />
            </div>

            <div className="form-field">
              <label htmlFor={`${fieldIdPrefix}-birthday`} className="field-label">
                Cumpleaños
              </label>
              <input
                id={`${fieldIdPrefix}-birthday`}
                type="date"
                autoComplete="bday"
                className="field-input"
                value={draft.birthday}
                onChange={(event) =>
                  setDraft((current) => ({ ...current, birthday: event.target.value }))
                }
              />
            </div>

            <div className="form-field">
              <label htmlFor={`${fieldIdPrefix}-notes`} className="field-label">
                Notas
              </label>
              <textarea
                id={`${fieldIdPrefix}-notes`}
                rows={3}
                className="field-input field-textarea"
                value={draft.notes}
                onChange={(event) =>
                  setDraft((current) => ({ ...current, notes: event.target.value }))
                }
              />
            </div>

            <div className="form-actions-row">
              <button type="submit" className="btn btn-primary">
                Guardar cambios
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => setDraft(createDraftFromContact(selectedContact))}
              >
                Restaurar
              </button>
            </div>
          </form>
        </div>
      </div>

      <div
        id={`${tabIdPrefix}-panel-photos`}
        role="tabpanel"
        aria-labelledby={`${tabIdPrefix}-photos`}
        hidden={activeTab !== 'photos'}
      >
        <div className="inspector-panel-body">
          <input
            ref={photoInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif,image/avif,image/bmp"
            className="visually-hidden"
            aria-label={`Subir foto para ${fullName}`}
            onChange={(event) => {
              void handlePhotoFileChange(event);
            }}
          />
          <input
            ref={cameraInputRef}
            type="file"
            accept="image/*"
            capture="user"
            className="visually-hidden"
            aria-label={`Sacar foto con cámara para ${fullName}`}
            onChange={(event) => {
              void handlePhotoFileChange(event);
            }}
          />

          <div
            role="group"
            className="photo-paste-zone"
            tabIndex={0}
            aria-label="Zona para pegar foto con Ctrl+V o Cmd+V"
            onPaste={(event) => {
              void handlePhotoPaste(event);
            }}
          >
            <ContactAvatar contact={selectedContact} size="lg" />
            <div className="photo-paste-copy">
              <p className="subsection-heading">
                {contactHasPhoto ? 'Foto guardada (512 × 512)' : 'Sin foto de perfil'}
              </p>
              <p className="muted-text">
                Subí un archivo, sacá una foto o pegá una imagen con Ctrl+V o Cmd+V. Se recorta
                localmente a 512×512 JPEG
                {isGoogleConnected ? ' y se archiva en Google Drive y Google Contacts' : ''}.
              </p>
            </div>
          </div>

          <div className="photo-actions">
            <button
              type="button"
              className="btn btn-primary btn-full"
              disabled={isProcessingPhoto || isUploadingPhoto}
              onClick={() => photoInputRef.current?.click()}
            >
              {isProcessingPhoto || isUploadingPhoto ? 'Procesando foto…' : 'Subir foto'}
            </button>
            <button
              type="button"
              className="btn btn-full"
              disabled={isProcessingPhoto || isUploadingPhoto}
              onClick={() => cameraInputRef.current?.click()}
            >
              Sacar foto
            </button>
            <button
              type="button"
              className="btn btn-full"
              disabled={isProcessingPhoto || isUploadingPhoto}
              onClick={() => {
                void handleClipboardButtonClick();
              }}
            >
              Pegar desde portapapeles
            </button>
            {onOpenExtensionCapture ? (
              <button
                type="button"
                className="btn btn-full"
                disabled={isProcessingPhoto || isUploadingPhoto}
                onClick={onOpenExtensionCapture}
              >
                Recibir captura de extensión
              </button>
            ) : null}
            <button
              type="button"
              className="btn btn-full"
              disabled={isProcessingPhoto || isUploadingPhoto}
              onClick={() => onOpenSocialImporter('lookup')}
            >
              Buscar avatar en GitHub o Bluesky
            </button>
            {contactHasPhoto ? (
              <button
                type="button"
                className="btn btn-danger btn-full"
                disabled={isProcessingPhoto || isUploadingPhoto}
                onClick={() => onRemoveContactPhoto(selectedContact.id)}
              >
                Quitar foto
              </button>
            ) : null}
          </div>

          {candidatePhotos.length > 0 ? (
            <section
              className="inspector-section inspector-divider"
              aria-labelledby={`${fieldIdPrefix}-candidates-heading`}
            >
              <h3 id={`${fieldIdPrefix}-candidates-heading`} className="subsection-heading">
                Fotos candidatas ({candidatePhotos.length})
              </h3>
              <ul className="candidate-photos-list" role="list">
                {candidatePhotos.map((candidate) => (
                  <li key={candidate.id} className="candidate-photo-card">
                    <div className="candidate-photo-head">
                      <img
                        src={candidate.photoDataUrl}
                        alt={`Foto candidata de ${fullName} desde ${formatExtensionPlatformLabel(candidate.platform)}`}
                        width={52}
                        height={52}
                        decoding="async"
                        loading="lazy"
                        className="candidate-photo-thumb"
                      />
                      <div className="candidate-photo-copy">
                        <p className="candidate-photo-title">
                          {formatExtensionPlatformLabel(candidate.platform)} · @{candidate.handle}
                        </p>
                        <p className="muted-text">
                          {candidate.width}×{candidate.height} JPEG archivada en{' '}
                          {candidate.archivedPhoto.provider === 'google-drive'
                            ? 'Google Drive'
                            : 'PhotoStore'}
                        </p>
                      </div>
                    </div>
                    <div className="candidate-photo-actions">
                      {onApplyCandidatePhoto ? (
                        <button
                          type="button"
                          className="btn btn-primary btn-compact"
                          disabled={isProcessingPhoto || isUploadingPhoto}
                          onClick={() => {
                            void onApplyCandidatePhoto(selectedContact.id, candidate.id);
                          }}
                        >
                          {isGoogleConnected ? 'Aplicar en Google Contacts' : 'Aplicar foto'}
                        </button>
                      ) : null}
                      {onDismissCandidatePhoto ? (
                        <button
                          type="button"
                          className="btn btn-compact btn-danger-subtle"
                          disabled={isProcessingPhoto || isUploadingPhoto}
                          onClick={() => onDismissCandidatePhoto(selectedContact.id, candidate.id)}
                        >
                          Descartar
                        </button>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      </div>
    </aside>
  );
});
