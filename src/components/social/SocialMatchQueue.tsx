import { getContactFullName, type Contact } from '../../core';
import type { SocialMatchSuggestion } from '../../social/types';
import {
  formatSocialBadgeText,
  getSocialPlatformLabel,
  sanitizeHttpsProfileUrl,
} from '../../social/urlSafety';
import { SwipeActionCard } from '../mobile/SwipeActionCard';
import { SwipeActionGroup } from '../mobile/SwipeActionGroup';
import { useIsMobileViewport } from '../useIsMobileViewport';

interface SocialMatchQueueProps {
  headingId: string;
  suggestions: readonly SocialMatchSuggestion[];
  contactsById: ReadonlyMap<string, Contact>;
  hasParsedProfiles: boolean;
  isMobileLayout?: boolean;
  onConfirmSuggestion: (suggestion: SocialMatchSuggestion) => void;
  onDismissSuggestion: (suggestionId: string) => void;
}

export function SocialMatchQueue({
  headingId,
  suggestions,
  contactsById,
  hasParsedProfiles,
  isMobileLayout,
  onConfirmSuggestion,
  onDismissSuggestion,
}: SocialMatchQueueProps) {
  const isMobileViewport = useIsMobileViewport();
  const useMobileCards = isMobileLayout ?? isMobileViewport;

  return (
    <section className="social-queue-section" aria-labelledby={headingId}>
      <div className="social-queue-header">
        <h2 id={headingId} className="subsection-heading">
          Cola de confirmación ({suggestions.length})
        </h2>
        <span className="muted-text">
          {useMobileCards
            ? 'Tocá Confirmar o deslizá para confirmar o descartar'
            : 'Confirmá o descartá cada vínculo en un clic'}
        </span>
      </div>

      {suggestions.length > 0 ? (
        useMobileCards ? (
          <SwipeActionGroup>
            <ul className="social-queue-list social-queue-list-mobile" role="list">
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
                  <li key={suggestion.id} className="social-queue-mobile-wrap">
                    <SwipeActionCard
                      cardId={`match-${suggestion.id}`}
                      itemLabel={`${platformLabel} para ${contactName}`}
                      leadingActions={[
                        {
                          id: 'confirm',
                          label: 'Confirmar',
                          ariaLabel: `Confirmar ${platformLabel} de ${contactName}`,
                          tone: 'success',
                          onAction: () => onConfirmSuggestion(suggestion),
                        },
                      ]}
                      trailingActions={[
                        {
                          id: 'dismiss',
                          label: 'Descartar',
                          ariaLabel: `Descartar ${platformLabel} para ${contactName}`,
                          tone: 'danger',
                          onAction: () => onDismissSuggestion(suggestion.id),
                        },
                      ]}
                    >
                      <div className="social-queue-mobile-row">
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
                            <span className="social-arrow" aria-hidden="true">
                              →
                            </span>
                            <strong>{contactName}</strong>
                          </div>

                          {safeUrl ? (
                            <a
                              href={safeUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="social-external-preview"
                            >
                              {badgeText}
                            </a>
                          ) : null}
                        </div>

                        <button
                          type="button"
                          className="btn btn-primary btn-compact social-queue-quick-confirm"
                          aria-label={`Confirmar ${platformLabel} de ${contactName}`}
                          onClick={() => onConfirmSuggestion(suggestion)}
                        >
                          Confirmar
                        </button>
                      </div>
                    </SwipeActionCard>
                  </li>
                );
              })}
            </ul>
          </SwipeActionGroup>
        ) : (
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
        )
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
