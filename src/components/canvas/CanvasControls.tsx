import { getContactFullName, type Contact } from '../../core';
import { ContactAvatar } from '../ContactAvatar';

interface CanvasControlsProps {
  isMobileLayout: boolean;
  zoomPercent: number;
  visibleContactsCount: number;
  edgesCount: number;
  coupleBranchesCount: number;
  selectedContact: Contact | null;
  onZoomOut: () => void;
  onZoomIn: () => void;
  onFitToScreen: () => void;
  onOpenSelectedInspector?: () => void;
}

export function CanvasControls({
  isMobileLayout,
  zoomPercent,
  visibleContactsCount,
  edgesCount,
  coupleBranchesCount,
  selectedContact,
  onZoomOut,
  onZoomIn,
  onFitToScreen,
  onOpenSelectedInspector,
}: CanvasControlsProps) {
  if (isMobileLayout) {
    return (
      <>
        <div
          className="canvas-zoom-controls canvas-zoom-mobile"
          role="group"
          aria-label="Controles de zoom"
        >
          <button
            type="button"
            className="btn btn-compact canvas-zoom-btn"
            aria-label="Alejar mapa"
            onClick={onZoomOut}
          >
            −
          </button>
          <span className="zoom-readout" aria-live="off">
            {zoomPercent}%
          </span>
          <button
            type="button"
            className="btn btn-compact canvas-zoom-btn"
            aria-label="Acercar mapa"
            onClick={onZoomIn}
          >
            +
          </button>
          <button
            type="button"
            className="btn btn-compact canvas-zoom-fit"
            onClick={onFitToScreen}
          >
            Ajustar
          </button>
        </div>

        {selectedContact && visibleContactsCount > 0 && onOpenSelectedInspector ? (
          <div className="mobile-selection-pill">
            <button
              type="button"
              className="mobile-selection-main"
              onClick={onOpenSelectedInspector}
              aria-label={`Abrir ficha de ${getContactFullName(selectedContact)}`}
            >
              <ContactAvatar contact={selectedContact} size="sm" />
              <span className="mobile-selection-text">
                <span className="mobile-selection-name">
                  {getContactFullName(selectedContact)}
                </span>
                <span className="mobile-selection-sub">
                  {selectedContact.jobTitle ||
                    selectedContact.organizationName ||
                    `${visibleContactsCount} en mapa · ${edgesCount} vínculos`}
                </span>
              </span>
              <span className="mobile-selection-cta" aria-hidden="true">
                Ver ficha
              </span>
            </button>
          </div>
        ) : null}
      </>
    );
  }

  return (
    <>
      <div className="canvas-legend-floating">
        <div className="legend" aria-label="Tipos de vínculo">
          <span className="legend-item">
            <span className="legend-dot legend-dot-partner" aria-hidden="true" />
            Pareja
          </span>
          <span className="legend-item">
            <span className="legend-dot legend-dot-family" aria-hidden="true" />
            Familia
          </span>
          <span className="legend-item">
            <span className="legend-dot legend-dot-work" aria-hidden="true" />
            Trabajo
          </span>
          <span className="legend-item">
            <span className="legend-dot legend-dot-social" aria-hidden="true" />
            Social
          </span>
        </div>
      </div>

      <div className="canvas-hud">
        <div className="canvas-hud-cluster">
          <div className="canvas-summary">
            {visibleContactsCount} en mapa · {edgesCount} vínculos · {coupleBranchesCount} ramas de
            pareja
          </div>
        </div>

        <div className="canvas-zoom-controls" role="group" aria-label="Controles de zoom">
          <button
            type="button"
            className="btn btn-compact btn-quiet"
            aria-label="Alejar mapa"
            onClick={onZoomOut}
          >
            −
          </button>
          <span className="zoom-readout" aria-live="off">
            {zoomPercent}%
          </span>
          <button
            type="button"
            className="btn btn-compact btn-quiet"
            aria-label="Acercar mapa"
            onClick={onZoomIn}
          >
            +
          </button>
          <span className="canvas-hud-sep" aria-hidden="true" />
          <button type="button" className="btn btn-compact btn-quiet" onClick={onFitToScreen}>
            Ajustar
          </button>
        </div>
      </div>
    </>
  );
}
