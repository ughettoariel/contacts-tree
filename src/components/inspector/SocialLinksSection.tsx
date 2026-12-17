import type { VerifiedSocialLink } from '../../adapters';
import {
  formatSocialBadgeText,
  getSocialPlatformLabel,
  sanitizeHttpsProfileUrl,
} from '../../social/urlSafety';
import { SwipeActionCard } from '../mobile/SwipeActionCard';
import { SwipeActionGroup } from '../mobile/SwipeActionGroup';
import { useIsMobileViewport } from '../useIsMobileViewport';

interface SocialLinksSectionProps {
  headingId: string;
  contactId: string;
  socialLinks: readonly VerifiedSocialLink[];
  isMobileLayout?: boolean;
  onRemoveSocialLink: (contactId: string, link: VerifiedSocialLink) => void;
  onOpenSocialImporter: (initialTab?: 'exports' | 'lookup') => void;
}

export function SocialLinksSection({
  headingId,
  contactId,
  socialLinks,
  isMobileLayout,
  onRemoveSocialLink,
  onOpenSocialImporter,
}: SocialLinksSectionProps) {
  const isMobileViewport = useIsMobileViewport();
  const useMobileCards = isMobileLayout ?? isMobileViewport;

  return (
    <section className="inspector-section inspector-divider" aria-labelledby={headingId}>
      <div className="tray-header">
        <h3 id={headingId} className="subsection-heading">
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
        useMobileCards ? (
          <SwipeActionGroup>
            <ul className="social-badges-list social-badges-list-mobile" role="list">
              {socialLinks.map((link, index) => {
                const safeUrl = sanitizeHttpsProfileUrl(link.url);
                const platformLabel = getSocialPlatformLabel(link.platform);
                const badgeText = formatSocialBadgeText(link);
                const badgeKey = `${link.platform}-${link.handle}-${link.url}-${index}`;

                return (
                  <li key={badgeKey} className="social-badge-row-mobile">
                    <SwipeActionCard
                      cardId={`social-${badgeKey}`}
                      itemLabel={`perfil de ${platformLabel} (${badgeText})`}
                      trailingActions={[
                        {
                          id: 'remove',
                          label: 'Quitar',
                          ariaLabel: `Quitar perfil de ${platformLabel} (${badgeText})`,
                          tone: 'danger',
                          onAction: () => onRemoveSocialLink(contactId, link),
                        },
                      ]}
                    >
                      {safeUrl ? (
                        <a
                          href={safeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={`social-badge-link social-badge-link-mobile platform-${link.platform}`}
                          aria-label={`${platformLabel}: ${badgeText} (se abre en una pestaña nueva)`}
                        >
                          <span className="social-badge-platform">{platformLabel}</span>
                          <span className="social-badge-handle">{badgeText}</span>
                        </a>
                      ) : (
                        <span
                          className={`social-badge-link social-badge-link-mobile platform-${link.platform}`}
                        >
                          <span className="social-badge-platform">{platformLabel}</span>
                          <span className="social-badge-handle">{badgeText}</span>
                        </span>
                      )}
                    </SwipeActionCard>
                  </li>
                );
              })}
            </ul>
          </SwipeActionGroup>
        ) : (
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
                    onClick={() => onRemoveSocialLink(contactId, link)}
                  >
                    Quitar
                  </button>
                </li>
              );
            })}
          </ul>
        )
      ) : (
        <p className="muted-text">
          Todavía no tiene perfiles verificados. Importá exportaciones locales o buscá su usuario en
          GitHub o Bluesky.
        </p>
      )}
    </section>
  );
}
