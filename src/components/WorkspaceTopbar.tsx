import type { CloudGraphController } from '../auth';
import type { AccountSource } from '../hooks/types';
import type { SocialDialogTab } from './SocialImportDialog';
import type { LayoutMode } from './TreeCanvas';

interface WorkspaceTopbarProps {
  contactsCount: number;
  hasContacts: boolean;
  isMobileViewport: boolean;
  activeSource: AccountSource;
  sourceLabel: string | null;
  layoutMode: LayoutMode;
  coupleBranchesEnabled: boolean;
  pendingDiffsCount: number;
  pendingSocialSuggestionsCount: number;
  pendingCapturesCount: number;
  isConnectingGoogle: boolean;
  isPushingGoogle: boolean;
  isExportingVCard?: boolean;
  googleTokenExpired: boolean;
  googleConflictDetected: boolean;
  googleSyncWarning?: string;
  activeErrorMessage: string;
  cloud: CloudGraphController;
  onSelectLayoutMode: (mode: LayoutMode) => void;
  onToggleCoupleBranches: () => void;
  onPushGoogleDiffs: () => void;
  onSyncGoogle: () => void;
  onReconnectGoogle: () => void;
  onPrefetchSocialDialog: () => void;
  onOpenSocialImporter: (initialTab: SocialDialogTab) => void;
  onPrefetchExtensionPanel: () => void;
  onOpenExtensionModal: () => void;
  onTriggerVCardImport: () => void;
  onExportVCard: () => void;
  onDisconnect: () => void;
  onDismissSyncWarning?: () => void;
  onDismissError: () => void;
}

export function WorkspaceTopbar({
  contactsCount,
  hasContacts,
  isMobileViewport,
  activeSource,
  sourceLabel,
  layoutMode,
  coupleBranchesEnabled,
  pendingDiffsCount,
  pendingSocialSuggestionsCount,
  pendingCapturesCount,
  isConnectingGoogle,
  isPushingGoogle,
  isExportingVCard = false,
  googleTokenExpired,
  googleConflictDetected,
  googleSyncWarning = '',
  activeErrorMessage,
  cloud,
  onSelectLayoutMode,
  onToggleCoupleBranches,
  onPushGoogleDiffs,
  onSyncGoogle,
  onReconnectGoogle,
  onPrefetchSocialDialog,
  onOpenSocialImporter,
  onPrefetchExtensionPanel,
  onOpenExtensionModal,
  onTriggerVCardImport,
  onExportVCard,
  onDisconnect,
  onDismissSyncWarning,
  onDismissError,
}: WorkspaceTopbarProps) {
  return (
    <>
      <header className="topbar">
        <div className="topbar-brand">
          <img
            src="/icons/icon.svg"
            alt=""
            width={32}
            height={32}
            decoding="async"
            className="brand-mark"
          />
          <div>
            <h1 className="brand-title">Contacts Tree</h1>
            <div className="brand-meta">
              <span>{contactsCount} contactos</span>
              {sourceLabel ? <span className="source-label">{sourceLabel}</span> : null}
              {activeSource === 'google' && pendingDiffsCount > 0 ? (
                <span className="source-label pending-pill">
                  {pendingDiffsCount} {pendingDiffsCount === 1 ? 'pendiente' : 'pendientes'}
                </span>
              ) : null}
              {cloud.user ? (
                <span className="source-label cloud-status-connected">
                  {cloud.syncState === 'saving'
                    ? 'Guardando…'
                    : cloud.user.displayName || cloud.user.email || 'Nube activa'}
                </span>
              ) : null}
            </div>
          </div>
        </div>

        {hasContacts ? (
          isMobileViewport ? (
            <div className="topbar-mobile-controls">
              <fieldset className="segmented segmented-compact" aria-label="Vista del mapa">
                <legend className="visually-hidden">Vista del mapa</legend>
                <label className="segmented-option">
                  <input
                    type="radio"
                    name="layout-mode"
                    value="graph"
                    checked={layoutMode === 'graph'}
                    onChange={() => onSelectLayoutMode('graph')}
                  />
                  <span>Grafo</span>
                </label>
                <label className="segmented-option">
                  <input
                    type="radio"
                    name="layout-mode"
                    value="tree"
                    checked={layoutMode === 'tree'}
                    onChange={() => onSelectLayoutMode('tree')}
                  />
                  <span>Árbol</span>
                </label>
              </fieldset>

              {activeSource === 'google' ? (
                <button
                  type="button"
                  className="btn btn-quiet topbar-mobile-resync"
                  disabled={isConnectingGoogle || isPushingGoogle}
                  aria-label={isConnectingGoogle ? 'Actualizando…' : 'Actualizar desde Google'}
                  title={isConnectingGoogle ? 'Actualizando…' : 'Actualizar desde Google'}
                  onClick={onSyncGoogle}
                >
                  <svg
                    className={`topbar-resync-icon ${isConnectingGoogle ? 'is-spinning' : ''}`}
                    viewBox="0 0 24 24"
                    width="16"
                    height="16"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M21 12a9 9 0 1 1-2.64-6.36" />
                    <path d="M21 3v6h-6" />
                  </svg>
                  {pendingDiffsCount === 0 ? (
                    <span className="topbar-mobile-resync-label">
                      {isConnectingGoogle ? 'Actualizando…' : 'Actualizar'}
                    </span>
                  ) : null}
                </button>
              ) : null}

              {activeSource === 'google' && pendingDiffsCount > 0 ? (
                <button
                  type="button"
                  className="btn btn-primary topbar-mobile-save"
                  disabled={isPushingGoogle || isConnectingGoogle}
                  onClick={onPushGoogleDiffs}
                >
                  {isPushingGoogle ? 'Guardando…' : `Guardar (${pendingDiffsCount})`}
                </button>
              ) : null}
            </div>
          ) : (
            <div className="topbar-controls">
              <div className="topbar-group">
                <fieldset className="segmented" aria-label="Vista del mapa">
                  <legend className="visually-hidden">Vista del mapa</legend>
                  <label className="segmented-option">
                    <input
                      type="radio"
                      name="layout-mode"
                      value="graph"
                      checked={layoutMode === 'graph'}
                      onChange={() => onSelectLayoutMode('graph')}
                    />
                    <span>Grafo</span>
                  </label>
                  <label className="segmented-option">
                    <input
                      type="radio"
                      name="layout-mode"
                      value="tree"
                      checked={layoutMode === 'tree'}
                      onChange={() => onSelectLayoutMode('tree')}
                    />
                    <span>Árbol</span>
                  </label>
                </fieldset>

                <button
                  type="button"
                  className={`btn btn-quiet ${coupleBranchesEnabled ? 'btn-active' : ''}`}
                  aria-pressed={coupleBranchesEnabled}
                  onClick={onToggleCoupleBranches}
                >
                  {coupleBranchesEnabled ? 'Parejas: ramas' : 'Parejas: directas'}
                </button>
              </div>

              <span className="topbar-divider" aria-hidden="true" />

              <div className="topbar-group">
                {activeSource === 'google' ? (
                  <>
                    {pendingDiffsCount > 0 ? (
                      <button
                        type="button"
                        className="btn btn-primary"
                        disabled={isPushingGoogle || isConnectingGoogle}
                        onClick={onPushGoogleDiffs}
                      >
                        {isPushingGoogle
                          ? 'Guardando en Google…'
                          : `Guardar en Google (${pendingDiffsCount})`}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="btn btn-quiet"
                      disabled={isConnectingGoogle || isPushingGoogle}
                      onClick={onSyncGoogle}
                    >
                      {isConnectingGoogle ? 'Actualizando…' : 'Actualizar desde Google'}
                    </button>
                  </>
                ) : null}

                <button
                  type="button"
                  className={`btn btn-quiet ${pendingSocialSuggestionsCount > 0 ? 'btn-active' : ''}`}
                  onPointerEnter={onPrefetchSocialDialog}
                  onFocus={onPrefetchSocialDialog}
                  onClick={() => onOpenSocialImporter('exports')}
                >
                  Redes sociales
                  {pendingSocialSuggestionsCount > 0 ? (
                    <span className="topbar-count-pill">{pendingSocialSuggestionsCount}</span>
                  ) : null}
                </button>

                <button
                  type="button"
                  className={`btn btn-quiet ${pendingCapturesCount > 0 ? 'btn-active' : ''}`}
                  onPointerEnter={onPrefetchExtensionPanel}
                  onFocus={onPrefetchExtensionPanel}
                  onClick={onOpenExtensionModal}
                >
                  {pendingCapturesCount > 0 ? `Capturas (${pendingCapturesCount})` : 'Extensión'}
                </button>

                <button type="button" className="btn btn-quiet" onClick={onTriggerVCardImport}>
                  Importar .vcf
                </button>

                <button
                  type="button"
                  className={
                    activeSource === 'google' && pendingDiffsCount > 0
                      ? 'btn btn-quiet'
                      : 'btn btn-primary'
                  }
                  disabled={isExportingVCard}
                  onClick={onExportVCard}
                >
                  {isExportingVCard ? 'Exportando .vcf…' : 'Exportar .vcf'}
                </button>

                <button type="button" className="btn btn-quiet" onClick={onDisconnect}>
                  Desconectar
                </button>
              </div>
            </div>
          )
        ) : null}
      </header>

      {activeErrorMessage ? (
        <div role="alert" className="error-banner">
          <span>{activeErrorMessage}</span>
          <div className="banner-actions">
            {googleTokenExpired && activeSource === 'google' ? (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={isConnectingGoogle}
                onClick={onReconnectGoogle}
              >
                {isConnectingGoogle ? 'Reconectando…' : 'Reconectar con Google'}
              </button>
            ) : null}
            {googleConflictDetected && activeSource === 'google' ? (
              <button
                type="button"
                className="btn btn-sm"
                disabled={isConnectingGoogle}
                onClick={onSyncGoogle}
              >
                Recargar desde Google
              </button>
            ) : null}
            <button type="button" className="btn-inline" onClick={onDismissError}>
              Cerrar
            </button>
          </div>
        </div>
      ) : null}

      {googleSyncWarning ? (
        <div role="status" className="sync-warning-banner">
          <span>{googleSyncWarning}</span>
          {onDismissSyncWarning ? (
            <button type="button" className="btn-inline" onClick={onDismissSyncWarning}>
              Cerrar
            </button>
          ) : null}
        </div>
      ) : null}

      {!hasContacts && pendingCapturesCount > 0 ? (
        <div role="status" className="capture-pending-banner">
          <span>
            Hay {pendingCapturesCount}{' '}
            {pendingCapturesCount === 1
              ? 'perfil capturado desde la extensión'
              : 'perfiles capturados desde la extensión'}{' '}
            esperando que conectes tu cuenta o importes un archivo .vcf.
          </span>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={onOpenExtensionModal}
          >
            Revisar captura
          </button>
        </div>
      ) : null}
    </>
  );
}
