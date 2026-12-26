import { useCallback, useMemo, useRef, useState } from 'react';
import {
  loadDismissedFamilySuggestions,
  saveDismissedFamilySuggestions,
  type PhotoStore,
} from './adapters';
import type { UseCloudGraphOptions } from './auth';
import {
  areInverseRelationsCompatible,
  buildHomonymLabelsById,
  computeFamilyLinkSuggestions,
  getInverseRelationKey,
  getRelationInfo,
  type AmbiguousRelationItem,
} from './core';
import { AccountConnectView } from './components/AccountConnectView';
import { DesktopWorkspaceView } from './components/DesktopWorkspaceView';
import { MobileWorkspaceView } from './components/MobileWorkspaceView';
import {
  prefetchExtensionCapturePanel,
  prefetchSocialImportDialog,
} from './components/modalLoaders';
import type { LayoutMode } from './components/TreeCanvas';
import { WorkspaceModals } from './components/WorkspaceModals';
import { WorkspaceTopbar } from './components/WorkspaceTopbar';
import { useContactsGraphState } from './hooks/useContactsGraphState';
import { useGoogleContactsSync } from './hooks/useGoogleContactsSync';
import { useGraphUndoHistory } from './hooks/useGraphUndoHistory';
import { useResponsiveWorkspace } from './hooks/useResponsiveWorkspace';
import { useSocialAndExtensionFlow } from './hooks/useSocialAndExtensionFlow';
import { useThemePreference } from './hooks/useThemePreference';
import type { CandidateContactPhoto, CroppedContactPhoto } from './integrations';

const EMPTY_CANDIDATE_PHOTOS: readonly CandidateContactPhoto[] = [];

export interface AppProps {
  cloudOptions?: UseCloudGraphOptions;
  photoStore?: PhotoStore;
  cropPhoto?: (blob: Blob) => Promise<CroppedContactPhoto>;
}

export function App({ cloudOptions, photoStore: injectedPhotoStore, cropPhoto }: AppProps = {}) {
  const theme = useThemePreference();
  const graph = useContactsGraphState(cloudOptions);
  const vcardInputRef = useRef<HTMLInputElement | null>(null);
  const [isDisconnectConfirmOpen, setIsDisconnectConfirmOpen] = useState(false);
  const [dismissedSuggestionPairKeys, setDismissedSuggestionPairKeys] = useState<Set<string>>(() =>
    loadDismissedFamilySuggestions(),
  );

  const workspace = useResponsiveWorkspace({
    contacts: graph.contacts,
    edges: graph.edges,
    positions: graph.positions,
    pinnedContactIds: graph.pinnedContactIds,
    selectedContactId: graph.selectedContactId,
    layoutMode: graph.layoutMode,
    setSelectedContactId: graph.setSelectedContactId,
    setActiveEdgeEditId: graph.setActiveEdgeEditId,
  });

  const activePhotoUserId = graph.cloud.user?.uid ?? 'google-session';
  const hasContacts = graph.contacts.length > 0;
  const isHydratingCloudSession =
    !hasContacts &&
    (Boolean(graph.cloud.isResolvingConfig) ||
      Boolean(graph.cloud.isInitializingAuth) ||
      graph.cloud.syncState === 'loading');
  const selectedContact =
    graph.contactsById.get(graph.selectedContactId) ?? graph.contacts[0] ?? null;

  const graphHistory = useGraphUndoHistory({
    refs: graph.refs,
    linkedContactIdsRef: workspace.linkedContactIdsRef,
    visibleGraphPositionsRef: workspace.visibleGraphPositionsRef,
    isMobileViewportRef: workspace.isMobileViewportRef,
    setContacts: graph.setContacts,
    setEdges: graph.setEdges,
    setPositions: graph.setPositions,
    setPinnedContactIds: graph.setPinnedContactIds,
    setSelectedContactId: graph.setSelectedContactId,
    setLayoutMode: graph.setLayoutMode,
    setActiveEdgeEditId: graph.setActiveEdgeEditId,
    setDatasetNonce: graph.setDatasetNonce,
    setMobileTab: workspace.setMobileTab,
    setStatusMessage: graph.setStatusMessage,
    requestFocusOnContact: workspace.requestFocusOnContact,
    persistGraphToCloud: graph.persistGraphToCloud,
  });

  const googleSync = useGoogleContactsSync({
    refs: graph.refs,
    cloud: graph.cloud,
    contacts: graph.contacts,
    baselineContacts: graph.baselineContacts,
    edges: graph.edges,
    positions: graph.positions,
    activeSource: graph.activeSource,
    selectedContact,
    selectedContactId: graph.selectedContactId,
    activePhotoUserId,
    injectedPhotoStore,
    cropPhoto,
    setContacts: graph.setContacts,
    setBaselineContacts: graph.setBaselineContacts,
    setEdges: graph.setEdges,
    setPositions: graph.setPositions,
    setSelectedContactId: graph.setSelectedContactId,
    setErrorMessage: graph.setErrorMessage,
    setStatusMessage: graph.setStatusMessage,
    loadContactsIntoGraph: graph.loadContactsIntoGraph,
    mergeGoogleContactsIntoGraph: graph.mergeGoogleContactsIntoGraph,
    persistGraphToCloud: graph.persistGraphToCloud,
    showToast: graphHistory.showToast,
  });

  const socialAndExtension = useSocialAndExtensionFlow({
    refs: graph.refs,
    contacts: graph.contacts,
    socialLinks: graph.socialLinks,
    activeSource: graph.activeSource,
    activePhotoStore: googleSync.activePhotoStore,
    activePhotoUserId,
    googleClientId: googleSync.effectiveGoogleClientId,
    setContacts: graph.setContacts,
    setBaselineContacts: graph.setBaselineContacts,
    setSocialLinks: graph.setSocialLinks,
    setSelectedContactId: graph.setSelectedContactId,
    setMobileTab: workspace.setMobileTab,
    setIsUploadingPhoto: googleSync.setIsUploadingPhoto,
    setGoogleTokenExpired: googleSync.setGoogleTokenExpired,
    setGoogleConflictDetected: googleSync.setGoogleConflictDetected,
    setErrorMessage: graph.setErrorMessage,
    setStatusMessage: graph.setStatusMessage,
    persistGraphToCloud: graph.persistGraphToCloud,
    showToast: graphHistory.showToast,
    onUpdateContactPhoto: googleSync.handleUpdateContactPhoto,
  });

  graph.workspaceResetRef.current = {
    setTrayFilter: workspace.setTrayFilter,
    setSearchQuery: workspace.setSearchQuery,
    setMobileTab: workspace.setMobileTab,
    resetSyncAndToast: () => {
      googleSync.resetGoogleSyncFlags();
      graphHistory.dismissToast();
      graphHistory.dismissGenderPrompt();
    },
    resetForAccountSwitch: () => {
      googleSync.clearGoogleDriveCache();
      googleSync.resetGoogleSyncFlags();
      socialAndExtension.resetSocialAndExtensionState();
      workspace.setSearchQuery('');
      workspace.setMobileTab('map');
      graphHistory.dismissToast();
      graphHistory.dismissGenderPrompt();
    },
  };

  const selectedContactSocialLinks = useMemo(
    () => (selectedContact ? (graph.socialLinks[selectedContact.id] ?? []) : []),
    [graph.socialLinks, selectedContact],
  );
  const selectedContactPendingDiff = selectedContact
    ? (googleSync.pendingDiffsById.get(selectedContact.id) ?? null)
    : null;
  const selectedContactCandidatePhotos = selectedContact
    ? (socialAndExtension.candidatePhotosByContact[selectedContact.id] ?? EMPTY_CANDIDATE_PHOTOS)
    : EMPTY_CANDIDATE_PHOTOS;

  const familySuggestions = useMemo(
    () =>
      computeFamilyLinkSuggestions(graph.contacts, graph.edges, dismissedSuggestionPairKeys),
    [dismissedSuggestionPairKeys, graph.contacts, graph.edges],
  );

  const homonymLabelsById = useMemo(
    () => buildHomonymLabelsById(graph.contacts),
    [graph.contacts],
  );

  const activeAmbiguousRelations = useMemo(
    () =>
      graph.ambiguousRelations
        .map((item) => {
          if (!graph.contactsById.has(item.sourceContactId)) {
            return null;
          }
          const existingCandidateIds = item.candidateContactIds.filter((candidateId) =>
            graph.contactsById.has(candidateId),
          );
          if (existingCandidateIds.length < 2) {
            return null;
          }
          const candidateIdSet = new Set(existingCandidateIds);
          const alreadyResolved = graph.edges.some((edge) => {
            const isSourceFrom =
              edge.fromId === item.sourceContactId && candidateIdSet.has(edge.toId);
            const isSourceTo =
              edge.toId === item.sourceContactId && candidateIdSet.has(edge.fromId);
            if (!isSourceFrom && !isSourceTo) {
              return false;
            }
            const labelOnSource = isSourceFrom ? edge.fromLabel : edge.toLabel;
            const labelOnTarget = isSourceFrom ? edge.toLabel : edge.fromLabel;
            return (
              getRelationInfo(labelOnSource).key.toLowerCase() ===
                getRelationInfo(item.relationLabel).key.toLowerCase() ||
              areInverseRelationsCompatible(item.relationLabel, labelOnTarget)
            );
          });
          if (alreadyResolved) {
            return null;
          }
          return {
            ...item,
            candidateContactIds: existingCandidateIds,
          };
        })
        .filter((item): item is AmbiguousRelationItem => Boolean(item)),
    [graph.ambiguousRelations, graph.contactsById, graph.edges],
  );

  const setGraphStatusMessage = graph.setStatusMessage;
  const setGraphAmbiguousRelations = graph.setAmbiguousRelations;
  const acceptFamilySuggestions = graphHistory.handleAcceptFamilySuggestions;
  const createGraphEdge = graphHistory.handleCreateEdge;

  const handleResolveAmbiguousRelation = useCallback(
    (item: AmbiguousRelationItem, candidateContactId: string) => {
      createGraphEdge(
        item.sourceContactId,
        candidateContactId,
        item.relationLabel,
        getInverseRelationKey(item.relationLabel),
      );
      setGraphAmbiguousRelations((current) =>
        current.filter((existing) => existing.id !== item.id),
      );
    },
    [createGraphEdge, setGraphAmbiguousRelations],
  );

  const handleDismissAmbiguousRelation = useCallback(
    (itemId: string) => {
      setGraphAmbiguousRelations((current) =>
        current.filter((existing) => existing.id !== itemId),
      );
      setGraphStatusMessage('Vínculo ambiguo descartado.');
    },
    [setGraphAmbiguousRelations, setGraphStatusMessage],
  );

  const handleDismissFamilySuggestion = useCallback(
    (pairKey: string) => {
      setDismissedSuggestionPairKeys((current) => {
        if (current.has(pairKey)) {
          return current;
        }
        const next = new Set(current);
        next.add(pairKey);
        saveDismissedFamilySuggestions(next);
        return next;
      });
      setGraphStatusMessage('Sugerencia descartada.');
    },
    [setGraphStatusMessage],
  );

  const handleAcceptAllFamilySuggestions = useCallback(() => {
    acceptFamilySuggestions(familySuggestions);
  }, [acceptFamilySuggestions, familySuggestions]);

  const useGooglePhotoPipeline =
    graph.activeSource === 'google' || Boolean(injectedPhotoStore) || Boolean(cropPhoto);
  const sourceLabel =
    graph.activeSource === 'google'
      ? 'Google Contacts'
      : graph.activeSource === 'vcard'
        ? 'Apple vCard'
        : graph.activeSource === 'cloud'
          ? 'Cuenta en la nube'
          : null;
  const activeErrorMessage = graph.errorMessage || graph.cloud.cloudError;
  const totalPendingCapturesCount =
    socialAndExtension.pendingCaptures.length +
    (socialAndExtension.pendingBulkBatch ? socialAndExtension.pendingBulkBatch.profiles.length : 0);
  const mobileActionsBadgeCount =
    (graph.activeSource === 'google' ? googleSync.pendingDiffs.length : 0) +
    socialAndExtension.pendingSocialSuggestions.length +
    totalPendingCapturesCount;

  function handleSelectLayoutMode(mode: LayoutMode) {
    graph.setLayoutMode(mode);
    graph.setStatusMessage(
      mode === 'graph' ? 'Vista cambiada a grafo completo.' : 'Vista cambiada a árbol enfocado.',
    );
  }

  function handleToggleCoupleBranches() {
    const nextValue = !graph.coupleBranchesEnabled;
    graph.setCoupleBranchesEnabled(nextValue);
    graph.setStatusMessage(
      nextValue
        ? 'Ramas de parejas activadas.'
        : 'Mostrando vínculos directos entre parejas e hijos.',
    );
  }

  function handleDisconnect() {
    setIsDisconnectConfirmOpen(false);
    googleSync.signOutGoogleSession();
    if (graph.cloud.user) {
      void graph.cloud.signOut();
    }
    graph.clearGraphDataset();
    socialAndExtension.resetSocialAndExtensionState();
    workspace.setSearchQuery('');
    graph.cloud.clearCloudError();
    graphHistory.dismissToast();
    graphHistory.dismissGenderPrompt();
    workspace.setMobileTab('map');
    graph.setStatusMessage('Cuenta desconectada.');
  }

  function handleRequestDisconnect() {
    if (graph.activeSource === 'google' && googleSync.pendingDiffs.length > 0) {
      setIsDisconnectConfirmOpen(true);
      return;
    }
    handleDisconnect();
  }

  const sharedWorkspaceProps = {
    contacts: graph.contacts,
    contactsById: graph.contactsById,
    edges: graph.edges,
    visibleContacts: workspace.visibleGraph.contacts,
    visibleEdges: workspace.visibleGraph.edges,
    visiblePositions: workspace.visibleGraph.positions,
    trayContacts: workspace.trayContacts,
    unlinkedCount: workspace.unlinkedCount,
    noPhotoCount: workspace.noPhotoCount,
    trayFilter: workspace.trayFilter,
    searchQuery: workspace.searchQuery,
    selectedContact,
    selectedContactSocialLinks,
    selectedContactPendingDiff,
    selectedContactCandidatePhotos,
    visibleOnCanvasIds: workspace.visibleOnCanvasIds,
    matchingIds: workspace.matchingIds,
    pendingContactIds: googleSync.pendingContactIds,
    draggingTrayContactId: workspace.draggingTrayContactId,
    activeEdgeEditId: graph.activeEdgeEditId,
    focusRequest: workspace.focusRequest,
    datasetNonce: graph.datasetNonce,
    layoutMode: graph.layoutMode,
    coupleBranchesEnabled: graph.coupleBranchesEnabled,
    familySuggestions,
    ambiguousRelations: activeAmbiguousRelations,
    homonymLabelsById,
    isUploadingPhoto: googleSync.isUploadingPhoto,
    isPromotingPhotos: googleSync.isPromotingPhotos,
    bulkPromoteProgress: googleSync.bulkPromoteProgress,
    profileOnlyPhotosCount: googleSync.profileOnlyPhotosCount,
    useGooglePhotoPipeline,
    onTrayFilterChange: workspace.setTrayFilter,
    onSearchQueryChange: workspace.setSearchQuery,
    onSelectContact: graph.setSelectedContactId,
    onBringToCanvas: graphHistory.handleBringToCanvas,
    onTrayDragStart: workspace.setDraggingTrayContactId,
    onTrayDragEnd: workspace.handleTrayDragEnd,
    onMoveNode: graphHistory.handleMoveNode,
    onMoveNodeEnd: graphHistory.handleMoveNodeEnd,
    onMoveNodes: graphHistory.handleMoveNodes,
    onMoveNodesEnd: graphHistory.handleMoveNodesEnd,
    onAutoArrange: graphHistory.handleAutoArrange,
    onAcceptFamilySuggestion: graphHistory.handleAcceptFamilySuggestion,
    onAcceptAllFamilySuggestions: handleAcceptAllFamilySuggestions,
    onDismissFamilySuggestion: handleDismissFamilySuggestion,
    onResolveAmbiguousRelation: handleResolveAmbiguousRelation,
    onDismissAmbiguousRelation: handleDismissAmbiguousRelation,
    onCreateEdge: graphHistory.handleCreateEdge,
    onCreateBatchEdges: graphHistory.handleCreateBatchEdges,
    onUpdateEdge: graphHistory.handleUpdateEdge,
    onInvertEdge: graphHistory.handleInvertEdge,
    onDeleteEdge: graphHistory.handleDeleteEdge,
    onDropTrayContactOnCanvas: graphHistory.handleDropTrayContactOnCanvas,
    onDropTrayContactOnCard: graphHistory.handleDropTrayContactOnCard,
    onRequestEdgeEdit: graph.setActiveEdgeEditId,
    onUpdateContact: graphHistory.handleUpdateContact,
    onUpdateContactPhoto: googleSync.handleUpdateContactPhoto,
    onProcessContactPhotoFile: googleSync.handleProcessContactPhotoFile,
    onPromoteProfilePhoto: googleSync.handlePromoteProfilePhoto,
    onPromoteAllProfilePhotos: googleSync.handlePromoteAllProfilePhotos,
    onRemoveContactPhoto: googleSync.handleRemoveContactPhoto,
    onApplyCandidatePhoto: socialAndExtension.handleApplyCandidatePhoto,
    onDismissCandidatePhoto: socialAndExtension.handleDismissCandidatePhoto,
    onRemoveSocialLink: socialAndExtension.handleRemoveSocialLink,
    onReportError: graph.setErrorMessage,
  };

  return (
    <div
      className={`app-shell ${hasContacts && workspace.isMobileViewport ? 'is-mobile-workspace' : ''}`}
    >
      <a href="#contenido-principal" className="skip-link visually-hidden">
        Saltar al contenido principal
      </a>

      <input
        ref={vcardInputRef}
        type="file"
        accept=".vcf,.vcard,text/vcard"
        className="visually-hidden"
        aria-label="Seleccionar archivo Apple vCard"
        onChange={(event) => {
          void googleSync.handleImportVCardFile(event);
        }}
      />

      <WorkspaceTopbar
        contactsCount={graph.contacts.length}
        hasContacts={hasContacts}
        isMobileViewport={workspace.isMobileViewport}
        activeSource={graph.activeSource}
        sourceLabel={sourceLabel}
        layoutMode={graph.layoutMode}
        coupleBranchesEnabled={graph.coupleBranchesEnabled}
        pendingDiffsCount={googleSync.pendingDiffs.length}
        pendingSocialSuggestionsCount={socialAndExtension.pendingSocialSuggestions.length}
        pendingCapturesCount={totalPendingCapturesCount}
        isConnectingGoogle={googleSync.isConnectingGoogle}
        isPushingGoogle={googleSync.isPushingGoogle}
        isExportingVCard={googleSync.isExportingVCard}
        googleTokenExpired={googleSync.googleTokenExpired}
        googleConflictDetected={googleSync.googleConflictDetected}
        googleSyncWarning={googleSync.googleSyncWarning}
        activeErrorMessage={activeErrorMessage}
        cloud={graph.cloud}
        themePreference={theme.preference}
        resolvedTheme={theme.resolvedTheme}
        onCycleThemePreference={theme.cyclePreference}
        onSelectLayoutMode={handleSelectLayoutMode}
        onToggleCoupleBranches={handleToggleCoupleBranches}
        onPushGoogleDiffs={() => {
          void googleSync.handlePushGoogleDiffs();
        }}
        onSyncGoogle={() => {
          googleSync.handleRequestResyncGoogle();
        }}
        onReconnectGoogle={() => {
          void googleSync.handleReconnectGoogle();
        }}
        onPrefetchSocialDialog={prefetchSocialImportDialog}
        onOpenSocialImporter={socialAndExtension.handleOpenSocialImporter}
        onPrefetchExtensionPanel={prefetchExtensionCapturePanel}
        onOpenExtensionModal={socialAndExtension.handleOpenExtensionModal}
        onTriggerVCardImport={() => vcardInputRef.current?.click()}
        onExportVCard={googleSync.handleExportVCard}
        onDisconnect={handleRequestDisconnect}
        onDismissSyncWarning={() => googleSync.setGoogleSyncWarning('')}
        onDismissError={() => {
          graph.setErrorMessage('');
          googleSync.setGoogleConflictDetected(false);
          graph.cloud.clearCloudError();
        }}
      />

      {isHydratingCloudSession ? (
        <main
          id="contenido-principal"
          tabIndex={-1}
          className="connect-stage connect-stage-loading"
        >
          <div className="cloud-loading-state" role="status" aria-live="polite">
            <span className="cloud-loading-spinner" aria-hidden="true" />
            <p className="cloud-loading-label">Cargando tu mapa…</p>
          </div>
        </main>
      ) : !hasContacts ? (
        <AccountConnectView
          cloud={graph.cloud}
          googleClientId={googleSync.googleClientId}
          isGoogleClientIdConfigured={googleSync.isGoogleClientIdConfigured}
          isConnectingGoogle={googleSync.isConnectingGoogle}
          themePreference={theme.preference}
          resolvedTheme={theme.resolvedTheme}
          onThemePreferenceChange={theme.setPreference}
          onGoogleClientIdChange={googleSync.setGoogleClientId}
          onConnectGoogle={(event) => {
            void googleSync.handleConnectGoogle(event);
          }}
          onTriggerVCardImport={() => vcardInputRef.current?.click()}
        />
      ) : workspace.isMobileViewport ? (
        <MobileWorkspaceView
          {...sharedWorkspaceProps}
          activeSource={graph.activeSource}
          sourceLabel={sourceLabel}
          pendingDiffsCount={googleSync.pendingDiffs.length}
          pendingSocialSuggestionsCount={socialAndExtension.pendingSocialSuggestions.length}
          pendingCapturesCount={totalPendingCapturesCount}
          isConnectingGoogle={googleSync.isConnectingGoogle}
          isPushingGoogle={googleSync.isPushingGoogle}
          isExportingVCard={googleSync.isExportingVCard}
          mobileTab={workspace.mobileTab}
          mobileActionsBadgeCount={mobileActionsBadgeCount}
          onSelectMobileTab={workspace.setMobileTab}
          onCloseMobileSheet={workspace.handleCloseMobileSheet}
          onOpenSelectedInspector={workspace.handleOpenSelectedInspector}
          onMobileSelectTrayContact={workspace.handleMobileSelectTrayContact}
          onMobileEditEdge={workspace.handleMobileEditEdge}
          onMobileOpenExtensionCapture={socialAndExtension.handleMobileOpenExtensionCapture}
          onMobileOpenSocialImporter={socialAndExtension.handleMobileOpenSocialImporter}
          onToggleCoupleBranches={handleToggleCoupleBranches}
          onPushGoogleDiffs={() => {
            void googleSync.handlePushGoogleDiffs();
          }}
          onSyncGoogle={() => {
            googleSync.handleRequestResyncGoogle();
          }}
          onOpenSocialImporter={() => socialAndExtension.handleOpenSocialImporter('exports')}
          onOpenExtensionModal={socialAndExtension.handleOpenExtensionModal}
          onImportVCard={() => vcardInputRef.current?.click()}
          onExportVCard={googleSync.handleExportVCard}
          onDisconnect={handleRequestDisconnect}
          themePreference={theme.preference}
          resolvedTheme={theme.resolvedTheme}
          onThemePreferenceChange={theme.setPreference}
        />
      ) : (
        <DesktopWorkspaceView
          {...sharedWorkspaceProps}
          isTrayCollapsed={workspace.isTrayCollapsed}
          isGoogleConnected={graph.activeSource === 'google'}
          onToggleTrayCollapse={workspace.handleToggleTrayCollapse}
          onOpenExtensionCapture={socialAndExtension.handleOpenExtensionModal}
          onOpenSocialImporter={socialAndExtension.handleOpenSocialImporter}
        />
      )}

      <WorkspaceModals
        hasContacts={hasContacts}
        contacts={graph.contacts}
        contactsById={graph.contactsById}
        socialLinks={graph.socialLinks}
        selectedContactId={selectedContact?.id ?? ''}
        isGoogleConnected={graph.activeSource === 'google'}
        isUploadingPhoto={googleSync.isUploadingPhoto}
        isExtensionModalOpen={socialAndExtension.isExtensionModalOpen}
        pendingCaptures={socialAndExtension.pendingCaptures}
        pendingBulkBatch={socialAndExtension.pendingBulkBatch}
        isSocialDialogOpen={socialAndExtension.isSocialDialogOpen}
        socialDialogInitialTab={socialAndExtension.socialDialogInitialTab}
        parsedSocialProfiles={socialAndExtension.parsedSocialProfiles}
        pendingSocialSuggestions={socialAndExtension.pendingSocialSuggestions}
        pendingGenderPrompt={graphHistory.pendingGenderPrompt}
        isResyncConfirmOpen={googleSync.isResyncConfirmOpen}
        isDisconnectConfirmOpen={isDisconnectConfirmOpen}
        pendingDiffsCount={googleSync.pendingDiffs.length}
        isResyncBusy={googleSync.isConnectingGoogle || googleSync.isPushingGoogle}
        toast={graphHistory.toast}
        statusMessage={graph.statusMessage}
        onCancelResyncConfirm={googleSync.handleCancelResyncConfirm}
        onCancelDisconnectConfirm={() => setIsDisconnectConfirmOpen(false)}
        onConfirmDisconnect={handleDisconnect}
        onConfirmPushThenResync={() => {
          void googleSync.handleConfirmPushThenResync();
        }}
        onConfirmResyncAnyway={googleSync.handleConfirmResyncAnyway}
        onApplyGenderSelections={graphHistory.handleApplyGenderSelections}
        onDismissGenderPrompt={graphHistory.dismissGenderPrompt}
        onCloseExtensionModal={socialAndExtension.handleCloseExtensionModal}
        onReceiveManualCapture={socialAndExtension.handleReceiveCapturedProfile}
        onReceiveManualBulkCapture={socialAndExtension.handleReceiveBulkCapture}
        onSaveAsCandidate={socialAndExtension.handleSaveCapturedProfileAsCandidate}
        onLinkAndApply={socialAndExtension.handleLinkAndApplyCapturedProfile}
        onApplyBulkMatches={socialAndExtension.handleApplyBulkCaptureMatches}
        onDismissBulkProfile={socialAndExtension.handleDismissBulkCaptureProfile}
        onDismissBulkBatch={socialAndExtension.handleDismissBulkBatch}
        onDismissCapture={socialAndExtension.handleDismissCapture}
        onCloseSocialDialog={socialAndExtension.handleCloseSocialDialog}
        onAddParsedProfiles={socialAndExtension.handleAddParsedSocialProfiles}
        onClearParsedProfiles={socialAndExtension.handleClearParsedSocialProfiles}
        onConfirmSuggestion={socialAndExtension.handleConfirmSocialSuggestion}
        onDismissSuggestion={socialAndExtension.handleDismissSocialSuggestion}
        onConfirmManualLink={socialAndExtension.handleConfirmSocialLink}
        onArchiveSocialAvatar={socialAndExtension.handleArchiveSocialAvatar}
        onDismissToast={graphHistory.dismissToast}
      />
    </div>
  );
}
