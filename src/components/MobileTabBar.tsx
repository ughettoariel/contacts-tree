export type MobileSheetTab = 'map' | 'agenda' | 'inspector' | 'actions';

interface MobileTabBarProps {
  activeTab: MobileSheetTab;
  agendaBadgeCount: number;
  selectedContactHasPending: boolean;
  actionsBadgeCount: number;
  actionsLabel: string;
  onSelectTab: (tab: MobileSheetTab) => void;
}

export function MobileTabBar({
  activeTab,
  agendaBadgeCount,
  selectedContactHasPending,
  actionsBadgeCount,
  actionsLabel,
  onSelectTab,
}: MobileTabBarProps) {
  return (
    <nav className="mobile-tabbar" aria-label="Navegación principal">
      <button
        type="button"
        data-mobile-tab="map"
        className={`mobile-tab-btn ${activeTab === 'map' ? 'is-active' : ''}`}
        aria-current={activeTab === 'map' ? 'page' : undefined}
        onClick={() => onSelectTab('map')}
      >
        <span className="mobile-tab-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="5" r="2.5" />
            <circle cx="5.5" cy="18.5" r="2.5" />
            <circle cx="18.5" cy="18.5" r="2.5" />
            <path d="M12 7.5V12m0 0-5.2 4.5M12 12l5.2 4.5" />
          </svg>
        </span>
        <span className="mobile-tab-label">Mapa</span>
      </button>

      <button
        type="button"
        data-mobile-tab="agenda"
        className={`mobile-tab-btn ${activeTab === 'agenda' ? 'is-active' : ''}`}
        aria-pressed={activeTab === 'agenda'}
        onClick={() => onSelectTab(activeTab === 'agenda' ? 'map' : 'agenda')}
      >
        <span className="mobile-tab-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="9" cy="8" r="3" />
            <path d="M3.5 19a5.5 5.5 0 0 1 11 0" />
            <path d="M16 7h5M16 12h5M16 17h4" />
          </svg>
          {agendaBadgeCount > 0 ? (
            <span className="mobile-tab-badge">
              {agendaBadgeCount > 99 ? '99+' : agendaBadgeCount}
            </span>
          ) : null}
        </span>
        <span className="mobile-tab-label">Agenda</span>
      </button>

      <button
        type="button"
        data-mobile-tab="inspector"
        className={`mobile-tab-btn ${activeTab === 'inspector' ? 'is-active' : ''}`}
        aria-pressed={activeTab === 'inspector'}
        onClick={() => onSelectTab(activeTab === 'inspector' ? 'map' : 'inspector')}
      >
        <span className="mobile-tab-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
            <rect x="4" y="3.5" width="16" height="17" rx="3" />
            <circle cx="12" cy="10" r="2.6" />
            <path d="M8 16.5a4.2 4.2 0 0 1 8 0" />
          </svg>
          {selectedContactHasPending ? <span className="mobile-tab-dot" /> : null}
        </span>
        <span className="mobile-tab-label">Ficha</span>
      </button>

      <button
        type="button"
        data-mobile-tab="actions"
        className={`mobile-tab-btn ${activeTab === 'actions' ? 'is-active' : ''}`}
        aria-pressed={activeTab === 'actions'}
        onClick={() => onSelectTab(activeTab === 'actions' ? 'map' : 'actions')}
      >
        <span className="mobile-tab-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
            <path d="M4 7h16M4 12h16M4 17h16" />
            <circle cx="9" cy="7" r="2" fill="var(--bg-surface)" />
            <circle cx="15" cy="12" r="2" fill="var(--bg-surface)" />
            <circle cx="10" cy="17" r="2" fill="var(--bg-surface)" />
          </svg>
          {actionsBadgeCount > 0 ? (
            <span className="mobile-tab-badge">
              {actionsBadgeCount > 99 ? '99+' : actionsBadgeCount}
            </span>
          ) : null}
        </span>
        <span className="mobile-tab-label">{actionsLabel}</span>
      </button>
    </nav>
  );
}
