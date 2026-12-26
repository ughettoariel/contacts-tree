import { useState } from 'react';
import type { VerifiedSocialLink } from '../adapters';
import type {
  AdditionalEdgeInput,
  AmbiguousRelationItem,
  Contact,
  CreateEdgeOptions,
  FamilyLinkSuggestion,
  NodePosition,
  NodePositionMap,
  PendingContactDiff,
  RelationshipEdge,
} from '../core';
import type { AccountSource } from '../hooks/types';
import type { BulkPhotoPromoteProgress } from '../hooks/useContactPhotoPipeline';
import type { CandidateContactPhoto } from '../integrations';
import type { ResolvedTheme, ThemePreference } from '../theme/themePreference';
import { AgendaTray, type TrayFilter } from './AgendaTray';
import { ContactInspector } from './ContactInspector';
import { MobileQuickConnectSheet } from './mobile/MobileQuickConnectSheet';
import { MobileActionsSheetContent } from './MobileActionsSheetContent';
import { MobileBottomSheet } from './MobileBottomSheet';
import { MobileTabBar, type MobileSheetTab } from './MobileTabBar';
import type { SocialDialogTab } from './SocialImportDialog';
import { TreeCanvas, type LayoutMode } from './TreeCanvas';

interface MobileWorkspaceViewProps {
  contacts: readonly Contact[];
  contactsById: ReadonlyMap<string, Contact>;
  edges: readonly RelationshipEdge[];
  visibleContacts: readonly Contact[];
  visibleEdges: readonly RelationshipEdge[];
  visiblePositions: NodePositionMap;
  trayContacts: readonly Contact[];
  unlinkedCount: number;
  noPhotoCount: number;
  trayFilter: TrayFilter;
  searchQuery: string;
  selectedContact: Contact | null;
  selectedContactSocialLinks: readonly VerifiedSocialLink[];
  selectedContactPendingDiff: PendingContactDiff | null;
  selectedContactCandidatePhotos: readonly CandidateContactPhoto[];
  visibleOnCanvasIds: ReadonlySet<string>;
  matchingIds: ReadonlySet<string> | null;
  pendingContactIds: ReadonlySet<string>;
  draggingTrayContactId: string | null;
  activeEdgeEditId: string | null;
  focusRequest: { contactId: string; nonce: number } | null;
  datasetNonce: number;
  layoutMode: LayoutMode;
  coupleBranchesEnabled: boolean;
  familySuggestions: readonly FamilyLinkSuggestion[];
  ambiguousRelations: readonly AmbiguousRelationItem[];
  homonymLabelsById: ReadonlyMap<string, string>;
  activeSource: AccountSource;
  sourceLabel: string | null;
  pendingDiffsCount: number;
  pendingSocialSuggestionsCount: number;
  pendingCapturesCount: number;
  isConnectingGoogle: boolean;
  isPushingGoogle: boolean;
  isExportingVCard: boolean;
  isUploadingPhoto: boolean;
  isPromotingPhotos: boolean;
  bulkPromoteProgress: BulkPhotoPromoteProgress | null;
  profileOnlyPhotosCount: number;
  useGooglePhotoPipeline: boolean;
  mobileTab: MobileSheetTab;
  mobileActionsBadgeCount: number;
  onSelectMobileTab: (tab: MobileSheetTab) => void;
  onCloseMobileSheet: () => void;
  onOpenSelectedInspector: () => void;
  onSelectContact: (contactId: string) => void;
  onMobileSelectTrayContact: (contactId: string) => void;
  onTrayFilterChange: (filter: TrayFilter) => void;
  onSearchQueryChange: (query: string) => void;
  onBringToCanvas: (contactId: string) => void;
  onTrayDragStart: (contactId: string) => void;
  onTrayDragEnd: () => void;
  onMoveNode: (contactId: string, position: NodePosition) => void;
  onMoveNodeEnd: (contactId: string, position: NodePosition) => void;
  onMoveNodes: (positions: NodePositionMap) => void;
  onMoveNodesEnd: (positions: NodePositionMap, previousPositions: NodePositionMap) => void;
  onAutoArrange: () => void;
  onAcceptFamilySuggestion: (suggestion: FamilyLinkSuggestion) => void;
  onAcceptAllFamilySuggestions: () => void;
  onDismissFamilySuggestion: (pairKey: string) => void;
  onResolveAmbiguousRelation: (item: AmbiguousRelationItem, candidateContactId: string) => void;
  onDismissAmbiguousRelation: (itemId: string) => void;
  onCreateEdge: (
    fromId: string,
    toId: string,
    fromLabel: string,
    toLabel: string,
    options?: CreateEdgeOptions,
  ) => void;
  onCreateBatchEdges: (edges: readonly AdditionalEdgeInput[]) => void;
  onUpdateEdge: (
    edgeId: string,
    fromLabel: string,
    toLabel: string,
    options?: { resolveGender?: boolean },
  ) => void;
  onInvertEdge: (edgeId: string) => void;
  onDeleteEdge: (edgeId: string) => void;
  onDropTrayContactOnCanvas: (contactId: string, worldPosition: NodePosition) => void;
  onDropTrayContactOnCard: (draggedContactId: string, targetContactId: string) => void;
  onRequestEdgeEdit: (edgeId: string | null) => void;
  onMobileEditEdge: (edgeId: string) => void;
  onUpdateContact: (contactId: string, updated: Contact) => void;
  onUpdateContactPhoto: (contactId: string, photoBase64: string) => void;
  onProcessContactPhotoFile: (contactId: string, file: File) => Promise<void>;
  onPromoteProfilePhoto: (contactId: string) => Promise<void>;
  onPromoteAllProfilePhotos: () => Promise<void>;
  onRemoveContactPhoto: (contactId: string) => void;
  onApplyCandidatePhoto: (contactId: string, candidateId: string) => Promise<void>;
  onDismissCandidatePhoto: (contactId: string, candidateId: string) => void;
  onMobileOpenExtensionCapture: () => void;
  onRemoveSocialLink: (contactId: string, link: VerifiedSocialLink) => void;
  onMobileOpenSocialImporter: (tab?: SocialDialogTab) => void;
  onReportError: (message: string) => void;
  onToggleCoupleBranches: () => void;
  onPushGoogleDiffs: () => void;
  onSyncGoogle: () => void;
  onOpenSocialImporter: () => void;
  onOpenExtensionModal: () => void;
  onImportVCard: () => void;
  onExportVCard: () => void;
  onDisconnect: () => void;
  themePreference?: ThemePreference;
  resolvedTheme?: ResolvedTheme;
  onThemePreferenceChange?: (next: ThemePreference) => void;
}

export function MobileWorkspaceView({
  contacts,
  contactsById,
  edges,
  visibleContacts,
  visibleEdges,
  visiblePositions,
  trayContacts,
  unlinkedCount,
  noPhotoCount,
  trayFilter,
  searchQuery,
  selectedContact,
  selectedContactSocialLinks,
  selectedContactPendingDiff,
  selectedContactCandidatePhotos,
  visibleOnCanvasIds,
  matchingIds,
  pendingContactIds,
  draggingTrayContactId,
  activeEdgeEditId,
  focusRequest,
  datasetNonce,
  layoutMode,
  coupleBranchesEnabled,
  familySuggestions,
  ambiguousRelations,
  homonymLabelsById,
  activeSource,
  sourceLabel,
  pendingDiffsCount,
  pendingSocialSuggestionsCount,
  pendingCapturesCount,
  isConnectingGoogle,
  isPushingGoogle,
  isExportingVCard,
  isUploadingPhoto,
  isPromotingPhotos,
  bulkPromoteProgress,
  profileOnlyPhotosCount,
  useGooglePhotoPipeline,
  mobileTab,
  mobileActionsBadgeCount,
  onSelectMobileTab,
  onCloseMobileSheet,
  onOpenSelectedInspector,
  onSelectContact,
  onMobileSelectTrayContact,
  onTrayFilterChange,
  onSearchQueryChange,
  onBringToCanvas,
  onTrayDragStart,
  onTrayDragEnd,
  onMoveNode,
  onMoveNodeEnd,
  onMoveNodes,
  onMoveNodesEnd,
  onAutoArrange,
  onAcceptFamilySuggestion,
  onAcceptAllFamilySuggestions,
  onDismissFamilySuggestion,
  onResolveAmbiguousRelation,
  onDismissAmbiguousRelation,
  onCreateEdge,
  onCreateBatchEdges,
  onUpdateEdge,
  onInvertEdge,
  onDeleteEdge,
  onDropTrayContactOnCanvas,
  onDropTrayContactOnCard,
  onRequestEdgeEdit,
  onMobileEditEdge,
  onUpdateContact,
  onUpdateContactPhoto,
  onProcessContactPhotoFile,
  onPromoteProfilePhoto,
  onPromoteAllProfilePhotos,
  onRemoveContactPhoto,
  onApplyCandidatePhoto,
  onDismissCandidatePhoto,
  onMobileOpenExtensionCapture,
  onRemoveSocialLink,
  onMobileOpenSocialImporter,
  onReportError,
  onToggleCoupleBranches,
  themePreference = 'system',
  resolvedTheme = 'light',
  onThemePreferenceChange,
  onPushGoogleDiffs,
  onSyncGoogle,
  onOpenSocialImporter,
  onOpenExtensionModal,
  onImportVCard,
  onExportVCard,
  onDisconnect,
}: MobileWorkspaceViewProps) {
  const selectedContactId = selectedContact?.id ?? '';
  const [isQuickConnectOpen, setIsQuickConnectOpen] = useState(false);

  function handleSelectMobileTab(tab: MobileSheetTab) {
    setIsQuickConnectOpen(false);
    onSelectMobileTab(tab);
  }

  function handleOpenQuickConnect() {
    onCloseMobileSheet();
    setIsQuickConnectOpen(true);
  }

  return (
    <div className="mobile-workspace">
      <TreeCanvas
        visibleContacts={visibleContacts}
        allContactsById={contactsById}
        edges={visibleEdges}
        allEdges={edges}
        positions={visiblePositions}
        layoutMode={layoutMode}
        coupleBranchesEnabled={coupleBranchesEnabled}
        selectedContactId={selectedContactId}
        matchingIds={matchingIds}
        pendingContactIds={pendingContactIds}
        draggingTrayContactId={draggingTrayContactId}
        activeEdgeEditId={activeEdgeEditId}
        focusRequest={focusRequest}
        datasetNonce={datasetNonce}
        totalContactCount={contacts.length}
        familySuggestions={familySuggestions}
        ambiguousRelations={ambiguousRelations}
        homonymLabelsById={homonymLabelsById}
        isMobileLayout
        onAcceptFamilySuggestion={onAcceptFamilySuggestion}
        onAcceptAllFamilySuggestions={onAcceptAllFamilySuggestions}
        onDismissFamilySuggestion={onDismissFamilySuggestion}
        onResolveAmbiguousRelation={onResolveAmbiguousRelation}
        onDismissAmbiguousRelation={onDismissAmbiguousRelation}
        onOpenSelectedInspector={onOpenSelectedInspector}
        onOpenQuickConnect={contacts.length > 1 ? handleOpenQuickConnect : undefined}
        onSelectContact={onSelectContact}
        onMoveNode={onMoveNode}
        onMoveNodeEnd={onMoveNodeEnd}
        onMoveNodes={onMoveNodes}
        onMoveNodesEnd={onMoveNodesEnd}
        onCreateEdge={onCreateEdge}
        onCreateBatchEdges={onCreateBatchEdges}
        onUpdateEdge={onUpdateEdge}
        onInvertEdge={onInvertEdge}
        onDeleteEdge={onDeleteEdge}
        onDropTrayContactOnCanvas={onDropTrayContactOnCanvas}
        onDropTrayContactOnCard={onDropTrayContactOnCard}
        onRequestEdgeEdit={onRequestEdgeEdit}
      />

      <MobileBottomSheet
        isOpen={mobileTab === 'agenda'}
        title="Agenda"
        subtitle={`${trayContacts.length} de ${contacts.length} contactos`}
        onClose={onCloseMobileSheet}
      >
        <AgendaTray
          contacts={trayContacts}
          totalCount={contacts.length}
          unlinkedCount={unlinkedCount}
          noPhotoCount={noPhotoCount}
          trayFilter={trayFilter}
          searchQuery={searchQuery}
          selectedContactId={selectedContactId}
          visibleOnCanvasIds={visibleOnCanvasIds}
          pendingContactIds={pendingContactIds}
          homonymLabelsById={homonymLabelsById}
          isCollapsed={false}
          embeddedInSheet
          onToggleCollapse={onCloseMobileSheet}
          onTrayFilterChange={onTrayFilterChange}
          onSearchQueryChange={onSearchQueryChange}
          onSelectContact={onMobileSelectTrayContact}
          onBringToCanvas={onBringToCanvas}
          onTrayDragStart={onTrayDragStart}
          onTrayDragEnd={onTrayDragEnd}
        />
      </MobileBottomSheet>

      <MobileBottomSheet
        isOpen={mobileTab === 'inspector'}
        title="Ficha"
        onClose={onCloseMobileSheet}
      >
        <ContactInspector
          selectedContact={selectedContact}
          allContacts={contacts}
          allContactsById={contactsById}
          edges={edges}
          socialLinks={selectedContactSocialLinks}
          pendingDiff={selectedContactPendingDiff}
          candidatePhotos={selectedContactCandidatePhotos}
          ambiguousRelations={ambiguousRelations}
          homonymLabelsById={homonymLabelsById}
          isGoogleConnected={activeSource === 'google'}
          isUploadingPhoto={isUploadingPhoto}
          isPromotingPhotos={isPromotingPhotos}
          bulkPromoteProgress={bulkPromoteProgress}
          profileOnlyPhotosCount={profileOnlyPhotosCount}
          embeddedInSheet
          onSelectContact={onSelectContact}
          onCreateEdge={onCreateEdge}
          onDeleteEdge={onDeleteEdge}
          onEditEdge={onMobileEditEdge}
          onUpdateContact={onUpdateContact}
          onUpdateContactPhoto={onUpdateContactPhoto}
          onProcessContactPhotoFile={useGooglePhotoPipeline ? onProcessContactPhotoFile : undefined}
          onPromoteProfilePhoto={activeSource === 'google' ? onPromoteProfilePhoto : undefined}
          onPromoteAllProfilePhotos={
            activeSource === 'google' ? onPromoteAllProfilePhotos : undefined
          }
          onRemoveContactPhoto={onRemoveContactPhoto}
          onApplyCandidatePhoto={onApplyCandidatePhoto}
          onDismissCandidatePhoto={onDismissCandidatePhoto}
          onOpenExtensionCapture={onMobileOpenExtensionCapture}
          onRemoveSocialLink={onRemoveSocialLink}
          onOpenSocialImporter={onMobileOpenSocialImporter}
          onResolveAmbiguousRelation={onResolveAmbiguousRelation}
          onDismissAmbiguousRelation={onDismissAmbiguousRelation}
          onReportError={onReportError}
        />
      </MobileBottomSheet>

      <MobileBottomSheet
        isOpen={mobileTab === 'actions'}
        title={activeSource === 'google' ? 'Sincronizar y acciones' : 'Acciones'}
        subtitle={sourceLabel ?? undefined}
        onClose={onCloseMobileSheet}
      >
        <MobileActionsSheetContent
          activeSource={activeSource}
          coupleBranchesEnabled={coupleBranchesEnabled}
          onAutoArrange={() => {
            onSelectMobileTab('map');
            onAutoArrange();
          }}
          pendingDiffsCount={pendingDiffsCount}
          pendingSocialSuggestionsCount={pendingSocialSuggestionsCount}
          pendingCapturesCount={pendingCapturesCount}
          profileOnlyPhotosCount={profileOnlyPhotosCount}
          isConnectingGoogle={isConnectingGoogle}
          isPushingGoogle={isPushingGoogle}
          isPromotingPhotos={isPromotingPhotos}
          isExportingVCard={isExportingVCard}
          themePreference={themePreference}
          resolvedTheme={resolvedTheme}
          onThemePreferenceChange={onThemePreferenceChange}
          onToggleCoupleBranches={onToggleCoupleBranches}
          onPushGoogleDiffs={() => {
            onSelectMobileTab('map');
            onPushGoogleDiffs();
          }}
          onSyncGoogle={() => {
            onSelectMobileTab('map');
            onSyncGoogle();
          }}
          onPromoteAllProfilePhotos={() => {
            onSelectMobileTab('map');
            void onPromoteAllProfilePhotos();
          }}
          onOpenSocialImporter={() => {
            onSelectMobileTab('map');
            onOpenSocialImporter();
          }}
          onOpenExtensionModal={() => {
            onSelectMobileTab('map');
            onOpenExtensionModal();
          }}
          onImportVCard={() => {
            onSelectMobileTab('map');
            onImportVCard();
          }}
          onExportVCard={() => {
            onSelectMobileTab('map');
            onExportVCard();
          }}
          onDisconnect={() => {
            onSelectMobileTab('map');
            onDisconnect();
          }}
        />
      </MobileBottomSheet>

      <MobileQuickConnectSheet
        isOpen={isQuickConnectOpen}
        sourceContact={selectedContact}
        allContacts={contacts}
        edges={edges}
        homonymLabelsById={homonymLabelsById}
        onCreateEdge={onCreateEdge}
        onClose={() => setIsQuickConnectOpen(false)}
      />

      <MobileTabBar
        activeTab={mobileTab}
        agendaBadgeCount={unlinkedCount}
        selectedContactHasPending={Boolean(selectedContactPendingDiff)}
        actionsBadgeCount={mobileActionsBadgeCount}
        actionsLabel="Acciones"
        onSelectTab={handleSelectMobileTab}
      />
    </div>
  );
}
