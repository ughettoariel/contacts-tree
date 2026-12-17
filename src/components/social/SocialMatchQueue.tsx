import { getContactFullName, type Contact } from '../../core';
import type { SocialMatchSuggestion } from '../../social/types';
import {
  formatSocialBadgeText,
  getSocialPlatformLabel,
  sanitizeHttpsProfileUrl,
} from '../../social/urlSafety';

interface SocialMatchQueueProps {
  headingId: string;
  suggestions: readonly SocialMatchSuggestion[];
  contactsById: ReadonlyMap<string, Contact>;
  hasParsedProfiles: boolean;
  onConfirmSuggestion: (suggestion: SocialMatchSuggestion) => void;
  onDismissSuggestion: (suggestionId: string) => void;
}

export function SocialMatchQueue({
  headingId,
  suggestions,
  contactsById,
  hasParsedProfiles,
  onConfirmSuggestion,
  onDismissSuggestion,
}: SocialMatchQueueProps) {
  return (
    <section className="social-queue-section" aria-labelledby={headingId}>
      <div className="social-queue-header">
        <h2 id={headingId} className="subsection-heading">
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
          {hasParsedProfiles
            ? 'No quedaron coincidencias pendientes con tus contactos actuales.'
            : 'Cargá una exportación oficial para detectar coincidencias exactas y aproximadas con tus contactos.'}
        </p>
      )}
    </section>
  );
}
