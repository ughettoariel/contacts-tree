import type { ResolvedTheme, ThemePreference } from '../theme/themePreference';
import { ThemeSegmentedControl } from './ThemeSwitcher';

interface MobileActionsSheetContentProps {
  activeSource: 'google' | 'vcard' | 'cloud' | null;
  coupleBranchesEnabled: boolean;
  pendingDiffsCount: number;
  pendingSocialSuggestionsCount: number;
  pendingCapturesCount: number;
  profileOnlyPhotosCount?: number;
  isConnectingGoogle: boolean;
  isPushingGoogle: boolean;
  isPromotingPhotos?: boolean;
  isExportingVCard?: boolean;
  themePreference?: ThemePreference;
  resolvedTheme?: ResolvedTheme;
  onThemePreferenceChange?: (next: ThemePreference) => void;
  onToggleCoupleBranches: () => void;
  onAutoArrange: () => void;
  onPushGoogleDiffs: () => void;
  onSyncGoogle: () => void;
  onPromoteAllProfilePhotos?: () => void;
  onOpenSocialImporter: () => void;
  onOpenExtensionModal: () => void;
  onImportVCard: () => void;
  onExportVCard: () => void;
  onDisconnect: () => void;
}

export function MobileActionsSheetContent({
  activeSource,
  coupleBranchesEnabled,
  pendingDiffsCount,
  pendingSocialSuggestionsCount,
  pendingCapturesCount,
  profileOnlyPhotosCount = 0,
  isConnectingGoogle,
  isPushingGoogle,
  isPromotingPhotos = false,
  isExportingVCard = false,
  themePreference = 'system',
  resolvedTheme = 'light',
  onThemePreferenceChange,
  onToggleCoupleBranches,
  onAutoArrange,
  onPushGoogleDiffs,
  onSyncGoogle,
  onPromoteAllProfilePhotos,
  onOpenSocialImporter,
  onOpenExtensionModal,
  onImportVCard,
  onExportVCard,
  onDisconnect,
}: MobileActionsSheetContentProps) {
  return (
    <div className="mobile-actions-groups">
      {activeSource === 'google' ? (
        <section className="mobile-action-group" aria-label="Google Contacts">
          <h3 className="mobile-action-group-title">Google Contacts</h3>
          <div className="mobile-action-list">
            {pendingDiffsCount > 0 ? (
              <button
                type="button"
                className="mobile-action-row is-primary"
                disabled={isPushingGoogle || isConnectingGoogle}
                onClick={onPushGoogleDiffs}
              >
                <span className="mobile-action-row-main">
                  {isPushingGoogle
                    ? 'Guardando en Google…'
                    : `Guardar en Google (${pendingDiffsCount})`}
                </span>
                <span className="mobile-action-row-meta">Pendientes</span>
              </button>
            ) : null}
            <button
              type="button"
              className="mobile-action-row"
              disabled={isConnectingGoogle || isPushingGoogle}
              onClick={onSyncGoogle}
            >
              <span className="mobile-action-row-main">
                {isConnectingGoogle ? 'Actualizando…' : 'Actualizar desde Google'}
              </span>
              <span className="mobile-action-row-meta">Sincronizar contactos</span>
            </button>
            {profileOnlyPhotosCount > 0 && onPromoteAllProfilePhotos ? (
              <button
                type="button"
                className="mobile-action-row"
                disabled={isPromotingPhotos || isConnectingGoogle || isPushingGoogle}
                onClick={onPromoteAllProfilePhotos}
              >
                <span className="mobile-action-row-main">
                  {isPromotingPhotos
                    ? 'Guardando fotos…'
                    : `Guardar fotos para Apple (${profileOnlyPhotosCount})`}
                </span>
                <span className="mobile-action-row-meta">CardDAV</span>
              </button>
            ) : null}
          </div>
        </section>
      ) : null}

      <section className="mobile-action-group" aria-label="Visualización del mapa">
        <h3 className="mobile-action-group-title">Mapa</h3>
        <div className="mobile-action-list">
          <button
            type="button"
            className="mobile-action-row"
            aria-pressed={coupleBranchesEnabled}
            onClick={onToggleCoupleBranches}
          >
            <span className="mobile-action-row-main">
              {coupleBranchesEnabled ? 'Parejas: ramas' : 'Parejas: directas'}
            </span>
            <span className="mobile-action-row-meta">
              {coupleBranchesEnabled ? 'Activado' : 'Directo'}
            </span>
          </button>
          <button
            type="button"
            className="mobile-action-row"
            onClick={onAutoArrange}
          >
            <span className="mobile-action-row-main">Auto-organizar</span>
            <span className="mobile-action-row-meta">Por generaciones</span>
          </button>
        </div>
      </section>

      <section className="mobile-action-group" aria-label="Redes y archivos">
        <h3 className="mobile-action-group-title">Redes y archivos</h3>
        <div className="mobile-action-list">
          <button
            type="button"
            className="mobile-action-row"
            onClick={onOpenSocialImporter}
          >
            <span className="mobile-action-row-main">Redes sociales</span>
            <span className="mobile-action-row-meta">
              {pendingSocialSuggestionsCount > 0
                ? `${pendingSocialSuggestionsCount} sugerencias`
                : 'Exportaciones'}
            </span>
          </button>

          <button
            type="button"
            className="mobile-action-row"
            onClick={onOpenExtensionModal}
          >
            <span className="mobile-action-row-main">
              {pendingCapturesCount > 0 ? `Capturas (${pendingCapturesCount})` : 'Extensión'}
            </span>
            <span className="mobile-action-row-meta">Capturas 512×512</span>
          </button>

          <button
            type="button"
            className="mobile-action-row"
            onClick={onImportVCard}
          >
            <span className="mobile-action-row-main">Importar .vcf</span>
            <span className="mobile-action-row-meta">Apple / iCloud</span>
          </button>

          <button
            type="button"
            className="mobile-action-row"
            disabled={isExportingVCard}
            onClick={onExportVCard}
          >
            <span className="mobile-action-row-main">
              {isExportingVCard ? 'Exportando .vcf…' : 'Exportar .vcf'}
            </span>
            <span className="mobile-action-row-meta">Descargar copia</span>
          </button>
        </div>
      </section>

      {onThemePreferenceChange ? (
        <section className="mobile-action-group" aria-label="Apariencia">
          <h3 className="mobile-action-group-title">Apariencia</h3>
          <ThemeSegmentedControl
            preference={themePreference}
            resolvedTheme={resolvedTheme}
            onChange={onThemePreferenceChange}
            fullWidth
          />
        </section>
      ) : null}

      <section className="mobile-action-group" aria-label="Sesión">
        <div className="mobile-action-list">
          <button
            type="button"
            className="mobile-action-row is-danger"
            onClick={onDisconnect}
          >
            <span className="mobile-action-row-main">Desconectar</span>
            <span className="mobile-action-row-meta">Salir del mapa</span>
          </button>
        </div>
      </section>
    </div>
  );
}
