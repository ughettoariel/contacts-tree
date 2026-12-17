import { useEffect, useMemo, useState, type FormEvent } from 'react';
import type { ArchivedPhoto, VerifiedSocialLink } from '../../adapters';
import { getContactFullName, type Contact } from '../../core';
import { buildSocialMatchSuggestions } from '../../social/matcher';
import { fetchBlueskyProfile, fetchGitHubProfile } from '../../social/publicLookup';
import type { PublicLookupPlatform, PublicSocialProfile } from '../../social/types';
import { getSocialPlatformLabel, sanitizeHttpsProfileUrl } from '../../social/urlSafety';

interface PublicLookupFormProps {
  fieldIdPrefix: string;
  contacts: readonly Contact[];
  contactsById: ReadonlyMap<string, Contact>;
  selectedContactId: string;
  onConfirmManualLink: (contactId: string, link: VerifiedSocialLink) => void;
  onArchiveSocialAvatar: (contactId: string, avatarUrl: string) => Promise<ArchivedPhoto>;
}

export function PublicLookupForm({
  fieldIdPrefix,
  contacts,
  contactsById,
  selectedContactId,
  onConfirmManualLink,
  onArchiveSocialAvatar,
}: PublicLookupFormProps) {
  const [lookupPlatform, setLookupPlatform] = useState<PublicLookupPlatform>('github');
  const [lookupHandle, setLookupHandle] = useState('');
  const [isLookingUp, setIsLookingUp] = useState(false);
  const [lookupError, setLookupError] = useState('');
  const [lookupProfile, setLookupProfile] = useState<PublicSocialProfile | null>(null);
  const [targetContactId, setTargetContactId] = useState(selectedContactId);
  const [shouldImportAvatar, setShouldImportAvatar] = useState(true);
  const [isImportingAvatar, setIsImportingAvatar] = useState(false);
  const [lookupSuccess, setLookupSuccess] = useState('');

  useEffect(() => {
    if (selectedContactId) {
      setTargetContactId(selectedContactId);
    } else if (contacts[0]?.id) {
      setTargetContactId(contacts[0].id);
    }
  }, [contacts, selectedContactId]);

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

  const safeLookupUrl = lookupProfile ? sanitizeHttpsProfileUrl(lookupProfile.url) : '';

  return (
    <>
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
                Importar avatar mediante PhotoStore (512 × 512 JPEG local, sin hotlink externo)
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
    </>
  );
}
