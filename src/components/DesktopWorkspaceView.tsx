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
import type { BulkPhotoPromoteProgress } from '../hooks/useContactPhotoPipeline';
import type { CandidateContactPhoto } from '../integrations';
import { AgendaTray, type TrayFilter } from './AgendaTray';
import { ContactInspector } from './ContactInspector';
import type { SocialDialogTab } from './SocialImportDialog';
import { TreeCanvas, type LayoutMode } from './TreeCanvas';

interface DesktopWorkspaceViewProps {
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
  isTrayCollapsed: boolean;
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
  isGoogleConnected: boolean;
  isUploadingPhoto: boolean;
  isPromotingPhotos: boolean;
  bulkPromoteProgress: BulkPhotoPromoteProgress | null;
  profileOnlyPhotosCount: number;
  useGooglePhotoPipeline: boolean;
  onToggleTrayCollapse: () => void;
  onTrayFilterChange: (filter: TrayFilter) => void;
  onSearchQueryChange: (query: string) => void;
  onSelectContact: (contactId: string) => void;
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
  onUpdateContact: (contactId: string, updated: Contact) => void;
  onUpdateContactPhoto: (contactId: string, photoBase64: string) => void;
  onProcessContactPhotoFile: (contactId: string, file: File) => Promise<void>;
  onPromoteProfilePhoto: (contactId: string) => Promise<void>;
  onPromoteAllProfilePhotos: () => Promise<void>;
  onRemoveContactPhoto: (contactId: string) => void;
  onApplyCandidatePhoto: (contactId: string, candidateId: string) => Promise<void>;
  onDismissCandidatePhoto: (contactId: string, candidateId: string) => void;
  onOpenExtensionCapture: () => void;
  onRemoveSocialLink: (contactId: string, link: VerifiedSocialLink) => void;
  onOpenSocialImporter: (tab?: SocialDialogTab) => void;
  onReportError: (message: string) => void;
}

export function DesktopWorkspaceView({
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
  isTrayCollapsed,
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
  isGoogleConnected,
  isUploadingPhoto,
  isPromotingPhotos,
  bulkPromoteProgress,
  profileOnlyPhotosCount,
  useGooglePhotoPipeline,
  onToggleTrayCollapse,
  onTrayFilterChange,
  onSearchQueryChange,
  onSelectContact,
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
  onUpdateContact,
  onUpdateContactPhoto,
  onProcessContactPhotoFile,
  onPromoteProfilePhoto,
  onPromoteAllProfilePhotos,
  onRemoveContactPhoto,
  onApplyCandidatePhoto,
  onDismissCandidatePhoto,
  onOpenExtensionCapture,
  onRemoveSocialLink,
  onOpenSocialImporter,
  onReportError,
}: DesktopWorkspaceViewProps) {
  const selectedContactId = selectedContact?.id ?? '';

  return (
    <div className={`workspace ${isTrayCollapsed ? 'is-tray-collapsed' : ''}`}>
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
        isCollapsed={isTrayCollapsed}
        onToggleCollapse={onToggleTrayCollapse}
        onTrayFilterChange={onTrayFilterChange}
        onSearchQueryChange={onSearchQueryChange}
        onSelectContact={onSelectContact}
        onBringToCanvas={onBringToCanvas}
        onTrayDragStart={onTrayDragStart}
        onTrayDragEnd={onTrayDragEnd}
      />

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
        onAcceptFamilySuggestion={onAcceptFamilySuggestion}
        onAcceptAllFamilySuggestions={onAcceptAllFamilySuggestions}
        onDismissFamilySuggestion={onDismissFamilySuggestion}
        onResolveAmbiguousRelation={onResolveAmbiguousRelation}
        onDismissAmbiguousRelation={onDismissAmbiguousRelation}
        onSelectContact={onSelectContact}
        onMoveNode={onMoveNode}
        onMoveNodeEnd={onMoveNodeEnd}
        onMoveNodes={onMoveNodes}
        onMoveNodesEnd={onMoveNodesEnd}
        onAutoArrange={onAutoArrange}
        onCreateEdge={onCreateEdge}
        onCreateBatchEdges={onCreateBatchEdges}
        onUpdateEdge={onUpdateEdge}
        onInvertEdge={onInvertEdge}
        onDeleteEdge={onDeleteEdge}
        onDropTrayContactOnCanvas={onDropTrayContactOnCanvas}
        onDropTrayContactOnCard={onDropTrayContactOnCard}
        onRequestEdgeEdit={onRequestEdgeEdit}
      />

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
        isGoogleConnected={isGoogleConnected}
        isUploadingPhoto={isUploadingPhoto}
        isPromotingPhotos={isPromotingPhotos}
        bulkPromoteProgress={bulkPromoteProgress}
        profileOnlyPhotosCount={profileOnlyPhotosCount}
        onSelectContact={onSelectContact}
        onCreateEdge={onCreateEdge}
        onDeleteEdge={onDeleteEdge}
        onEditEdge={onRequestEdgeEdit}
        onUpdateContact={onUpdateContact}
        onUpdateContactPhoto={onUpdateContactPhoto}
        onProcessContactPhotoFile={useGooglePhotoPipeline ? onProcessContactPhotoFile : undefined}
        onPromoteProfilePhoto={isGoogleConnected ? onPromoteProfilePhoto : undefined}
        onPromoteAllProfilePhotos={isGoogleConnected ? onPromoteAllProfilePhotos : undefined}
        onRemoveContactPhoto={onRemoveContactPhoto}
        onApplyCandidatePhoto={onApplyCandidatePhoto}
        onDismissCandidatePhoto={onDismissCandidatePhoto}
        onOpenExtensionCapture={onOpenExtensionCapture}
        onRemoveSocialLink={onRemoveSocialLink}
        onOpenSocialImporter={onOpenSocialImporter}
        onResolveAmbiguousRelation={onResolveAmbiguousRelation}
        onDismissAmbiguousRelation={onDismissAmbiguousRelation}
        onReportError={onReportError}
      />
    </div>
  );
}
