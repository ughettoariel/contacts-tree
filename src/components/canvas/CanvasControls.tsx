import { useState } from 'react';
import type { AmbiguousRelationItem, Contact, FamilyLinkSuggestion } from '../../core';
import { MobileSelectedContactBar } from '../mobile/MobileSelectedContactBar';
import { FamilySuggestionsControl } from './FamilySuggestionsControl';

interface CanvasControlsProps {
  isMobileLayout: boolean;
  zoomPercent: number;
  visibleContactsCount: number;
  edgesCount: number;
  coupleBranchesCount: number;
  selectedContact: Contact | null;
  allContactsById?: ReadonlyMap<string, Contact>;
  homonymLabelsById?: ReadonlyMap<string, string>;
  familySuggestions?: readonly FamilyLinkSuggestion[];
  ambiguousRelations?: readonly AmbiguousRelationItem[];
  onAcceptFamilySuggestion?: (suggestion: FamilyLinkSuggestion) => void;
  onAcceptAllFamilySuggestions?: () => void;
  onDismissFamilySuggestion?: (pairKey: string) => void;
  onResolveAmbiguousRelation?: (item: AmbiguousRelationItem, candidateContactId: string) => void;
  onDismissAmbiguousRelation?: (itemId: string) => void;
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
  allContactsById,
  homonymLabelsById,
  familySuggestions = [],
  ambiguousRelations = [],
  onAcceptFamilySuggestion,
  onAcceptAllFamilySuggestions,
  onDismissFamilySuggestion,
  onResolveAmbiguousRelation,
  onDismissAmbiguousRelation,
  onZoomOut,
  onZoomIn,
  onFitToScreen,
  onAutoArrange,
  onOpenSelectedInspector,
  onOpenQuickConnect,
}: CanvasControlsProps) {
  const [isSuggestionsOpen, setIsSuggestionsOpen] = useState(false);

  const canShowFamilySuggestions =
    familySuggestions.length > 0 &&
    Boolean(onAcceptFamilySuggestion) &&
    Boolean(onAcceptAllFamilySuggestions) &&
    Boolean(onDismissFamilySuggestion);
  const canShowAmbiguousRelations =
    ambiguousRelations.length > 0 &&
    Boolean(allContactsById) &&
    Boolean(onResolveAmbiguousRelation) &&
    Boolean(onDismissAmbiguousRelation);
  const canShowSuggestions = canShowFamilySuggestions || canShowAmbiguousRelations;

  if (isMobileLayout) {
    return (
      <>
        <div className="canvas-mobile-top-row">
          {canShowSuggestions ? (
            <FamilySuggestionsControl
              suggestions={canShowFamilySuggestions ? familySuggestions : []}
              ambiguousRelations={canShowAmbiguousRelations ? ambiguousRelations : []}
              contactsById={allContactsById}
              isMobileLayout
              onAcceptSuggestion={onAcceptFamilySuggestion}
              onAcceptAllSuggestions={onAcceptAllFamilySuggestions}
              onDismissSuggestion={onDismissFamilySuggestion}
              onResolveAmbiguousRelation={onResolveAmbiguousRelation}
              onDismissAmbiguousRelation={onDismissAmbiguousRelation}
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
        </div>

        {selectedContact && visibleContactsCount > 0 && onOpenSelectedInspector ? (
          <MobileSelectedContactBar
            selectedContact={selectedContact}
            homonymLabel={homonymLabelsById?.get(selectedContact.id)}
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
      <div className={`canvas-top-bar ${isSuggestionsOpen && canShowSuggestions ? 'has-open-popover' : ''}`}>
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

        {canShowSuggestions ? (
          <FamilySuggestionsControl
            suggestions={canShowFamilySuggestions ? familySuggestions : []}
            ambiguousRelations={canShowAmbiguousRelations ? ambiguousRelations : []}
            contactsById={allContactsById}
            isMobileLayout={false}
            onAcceptSuggestion={onAcceptFamilySuggestion}
            onAcceptAllSuggestions={onAcceptAllFamilySuggestions}
            onDismissSuggestion={onDismissFamilySuggestion}
            onResolveAmbiguousRelation={onResolveAmbiguousRelation}
            onDismissAmbiguousRelation={onDismissAmbiguousRelation}
            onOpenChange={setIsSuggestionsOpen}
          />
        ) : null}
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
