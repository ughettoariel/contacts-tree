import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import type { CloudGraphController } from '../auth';
import type { AccountSource } from '../hooks/types';
import type { ResolvedTheme, ThemePreference } from '../theme/themePreference';
import type { SocialDialogTab } from './SocialImportDialog';
import { ThemeCycleButton } from './ThemeSwitcher';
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
  themePreference?: ThemePreference;
  resolvedTheme?: ResolvedTheme;
  onCycleThemePreference?: () => void;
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
  themePreference = 'system',
  resolvedTheme = 'light',
  onCycleThemePreference,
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
  const [isMoreMenuOpen, setIsMoreMenuOpen] = useState(false);
  const moreAnchorRef = useRef<HTMLDivElement | null>(null);
  const moreTriggerRef = useRef<HTMLButtonElement | null>(null);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);
  const moreMenuId = useId();

  useEffect(() => {
    if (!isMoreMenuOpen) {
      return;
    }

    function handlePointerDown(event: PointerEvent) {
      const target = event.target as Node | null;
      if (target && moreAnchorRef.current?.contains(target)) {
        return;
      }
      setIsMoreMenuOpen(false);
    }

    function handleKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        setIsMoreMenuOpen(false);
        moreTriggerRef.current?.focus();
      }
    }

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isMoreMenuOpen]);

  function getEnabledMenuItems(): HTMLButtonElement[] {
    if (!moreMenuRef.current) {
      return [];
    }
    return Array.from(
      moreMenuRef.current.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]'),
    ).filter((button) => !button.disabled);
  }

  function handleMoreTriggerKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!isMoreMenuOpen) {
        setIsMoreMenuOpen(true);
      }
      window.requestAnimationFrame(() => {
        getEnabledMenuItems()[0]?.focus();
      });
    }
  }

  function handleMoreMenuKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Tab') {
      setIsMoreMenuOpen(false);
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      return;
    }
    const items = getEnabledMenuItems();
    if (items.length === 0) {
      return;
    }
    const currentIndex = items.indexOf(document.activeElement as HTMLButtonElement);
    const nextIndex =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? items.length - 1
          : currentIndex < 0
            ? 0
            : (currentIndex + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length;
    event.preventDefault();
    items[nextIndex]?.focus();
  }

  function runMoreMenuAction(action: () => void) {
    setIsMoreMenuOpen(false);
    action();
  }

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
                <span className="pending-pill">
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

                {onCycleThemePreference ? (
                  <ThemeCycleButton
                    preference={themePreference}
                    resolvedTheme={resolvedTheme}
                    onCycle={onCycleThemePreference}
                  />
                ) : null}

                <div ref={moreAnchorRef} className="topbar-more-anchor">
                  <button
                    ref={moreTriggerRef}
                    type="button"
                    className={`btn btn-quiet topbar-more-btn ${isMoreMenuOpen ? 'btn-active' : ''}`}
                    aria-haspopup="menu"
                    aria-expanded={isMoreMenuOpen}
                    aria-controls={moreMenuId}
                    onClick={() => setIsMoreMenuOpen((open) => !open)}
                    onKeyDown={handleMoreTriggerKeyDown}
                  >
                    <span>Más</span>
                    <span className="topbar-more-caret" aria-hidden="true">
                      ▾
                    </span>
                  </button>

                  {isMoreMenuOpen ? (
                    <div
                      ref={moreMenuRef}
                      id={moreMenuId}
                      role="menu"
                      aria-label="Más acciones"
                      className="topbar-more-menu"
                      onKeyDown={handleMoreMenuKeyDown}
                    >
                      <button
                        type="button"
                        role="menuitem"
                        className="topbar-more-item"
                        onClick={() => runMoreMenuAction(onTriggerVCardImport)}
                      >
                        Importar .vcf
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className="topbar-more-item"
                        disabled={isExportingVCard}
                        onClick={() => runMoreMenuAction(onExportVCard)}
                      >
                        {isExportingVCard ? 'Exportando .vcf…' : 'Exportar .vcf'}
                      </button>
                      <hr aria-hidden="true" className="topbar-more-sep" />
                      <button
                        type="button"
                        role="menuitem"
                        className="topbar-more-item is-danger"
                        onClick={() => runMoreMenuAction(onDisconnect)}
                      >
                        Desconectar
                      </button>
                    </div>
                  ) : null}
                </div>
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
