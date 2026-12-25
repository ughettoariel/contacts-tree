import { useState } from 'react';
import type { Contact, FamilyLinkSuggestion } from '../../core';
import { MobileSelectedContactBar } from '../mobile/MobileSelectedContactBar';
import { FamilySuggestionsControl } from './FamilySuggestionsControl';

interface CanvasControlsProps {
  isMobileLayout: boolean;
  zoomPercent: number;
  visibleContactsCount: number;
  edgesCount: number;
  coupleBranchesCount: number;
  selectedContact: Contact | null;
  familySuggestions?: readonly FamilyLinkSuggestion[];
  onAcceptFamilySuggestion?: (suggestion: FamilyLinkSuggestion) => void;
  onAcceptAllFamilySuggestions?: () => void;
  onDismissFamilySuggestion?: (pairKey: string) => void;
  onZoomOut: () => void;
  onZoomIn: () => void;
  onFitToScreen: () => void;
  onAutoArrange?: () => void;
  onOpenSelectedInspector?: () => void;
  onOpenQuickConnect?: () => void;
}

export function CanvasControls({
  isMobileLayout,
  zoomPercent,
  visibleContactsCount,
  edgesCount,
  coupleBranchesCount,
  selectedContact,
  familySuggestions = [],
  onAcceptFamilySuggestion,
  onAcceptAllFamilySuggestions,
  onDismissFamilySuggestion,
  onZoomOut,
  onZoomIn,
  onFitToScreen,
  onAutoArrange,
  onOpenSelectedInspector,
  onOpenQuickConnect,
}: CanvasControlsProps) {
  const [isSuggestionsOpen, setIsSuggestionsOpen] = useState(false);

  const canShowSuggestions =
    familySuggestions.length > 0 &&
    Boolean(onAcceptFamilySuggestion) &&
    Boolean(onAcceptAllFamilySuggestions) &&
    Boolean(onDismissFamilySuggestion);

  if (isMobileLayout) {
    return (
      <>
        {canShowSuggestions &&
        onAcceptFamilySuggestion &&
        onAcceptAllFamilySuggestions &&
        onDismissFamilySuggestion ? (
          <FamilySuggestionsControl
            suggestions={familySuggestions}
            isMobileLayout
            onAcceptSuggestion={onAcceptFamilySuggestion}
            onAcceptAllSuggestions={onAcceptAllFamilySuggestions}
            onDismissSuggestion={onDismissFamilySuggestion}
          />
        ) : null}

        <div className="canvas-zoom-controls canvas-fit-pill-mobile">
          <button
            type="button"
            className="btn btn-compact canvas-zoom-fit-mobile"
            aria-label="Ajustar mapa a la pantalla"
            onClick={onFitToScreen}
          >
            <svg
              viewBox="0 0 20 20"
              width="16"
              height="16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M3.5 7.5V4.5a1 1 0 0 1 1-1h3M16.5 7.5V4.5a1 1 0 0 0-1-1h-3M3.5 12.5v3a1 1 0 0 0 1 1h3M16.5 12.5v3a1 1 0 0 1-1 1h-3" />
            </svg>
            <span>Ajustar</span>
          </button>
        </div>

        {selectedContact && visibleContactsCount > 0 && onOpenSelectedInspector ? (
          <MobileSelectedContactBar
            selectedContact={selectedContact}
            visibleContactsCount={visibleContactsCount}
            edgesCount={edgesCount}
            onOpenQuickConnect={onOpenQuickConnect}
            onOpenSelectedInspector={onOpenSelectedInspector}
          />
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

      <div
        className={`canvas-hud ${isSuggestionsOpen && canShowSuggestions ? 'has-open-popover' : ''}`}
      >
        <div className="canvas-hud-cluster">
          <div className="canvas-summary">
            {visibleContactsCount} en mapa · {edgesCount} vínculos · {coupleBranchesCount} ramas de
            pareja
          </div>
          {canShowSuggestions &&
          onAcceptFamilySuggestion &&
          onAcceptAllFamilySuggestions &&
          onDismissFamilySuggestion ? (
            <>
              <span className="canvas-hud-sep" aria-hidden="true" />
              <FamilySuggestionsControl
                suggestions={familySuggestions}
                isMobileLayout={false}
                onAcceptSuggestion={onAcceptFamilySuggestion}
                onAcceptAllSuggestions={onAcceptAllFamilySuggestions}
                onDismissSuggestion={onDismissFamilySuggestion}
                onOpenChange={setIsSuggestionsOpen}
              />
            </>
          ) : null}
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
          {onAutoArrange && visibleContactsCount > 1 ? (
            <>
              <span className="canvas-hud-sep" aria-hidden="true" />
              <button
                type="button"
                className="btn btn-compact btn-quiet"
                onClick={onAutoArrange}
              >
                Auto-organizar
              </button>
            </>
          ) : null}
        </div>
      </div>
    </>
  );
}
