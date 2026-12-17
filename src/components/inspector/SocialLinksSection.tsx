import type { VerifiedSocialLink } from '../../adapters';
import {
  formatSocialBadgeText,
  getSocialPlatformLabel,
  sanitizeHttpsProfileUrl,
} from '../../social/urlSafety';

interface SocialLinksSectionProps {
  headingId: string;
  contactId: string;
  socialLinks: readonly VerifiedSocialLink[];
  onRemoveSocialLink: (contactId: string, link: VerifiedSocialLink) => void;
  onOpenSocialImporter: (initialTab?: 'exports' | 'lookup') => void;
}

export function SocialLinksSection({
  headingId,
  contactId,
  socialLinks,
  onRemoveSocialLink,
  onOpenSocialImporter,
}: SocialLinksSectionProps) {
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
      ) : (
        <p className="muted-text">
          Todavía no tiene perfiles verificados. Importá exportaciones locales o buscá su usuario en
          GitHub o Bluesky.
        </p>
      )}
    </section>
  );
}
