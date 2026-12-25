import { memo, useId, useRef, useState, type KeyboardEvent } from 'react';
import type { VerifiedSocialLink } from '../adapters';
import {
  getContactFullName,
  type AmbiguousRelationItem,
  type Contact,
  type CreateEdgeOptions,
  type PendingContactDiff,
  type RelationshipEdge,
} from '../core';
import type { BulkPhotoPromoteProgress } from '../hooks/useContactPhotoPipeline';
import type { CandidateContactPhoto } from '../integrations';
import { ConnectionsTab } from './inspector/ConnectionsTab';
import { EditContactTab } from './inspector/EditContactTab';
import { InspectorHeader } from './inspector/InspectorHeader';
import { PhotosTab } from './inspector/PhotosTab';

type InspectorTab = 'connections' | 'edit' | 'photos';

interface ContactInspectorProps {
  selectedContact: Contact | null;
  allContacts: readonly Contact[];
  allContactsById: ReadonlyMap<string, Contact>;
  edges: readonly RelationshipEdge[];
  socialLinks: readonly VerifiedSocialLink[];
  pendingDiff?: PendingContactDiff | null;
  candidatePhotos?: readonly CandidateContactPhoto[];
  ambiguousRelations?: readonly AmbiguousRelationItem[];
  homonymLabelsById?: ReadonlyMap<string, string>;
  isGoogleConnected?: boolean;
  isUploadingPhoto?: boolean;
  isPromotingPhotos?: boolean;
  bulkPromoteProgress?: BulkPhotoPromoteProgress | null;
  profileOnlyPhotosCount?: number;
  embeddedInSheet?: boolean;
  onSelectContact: (contactId: string) => void;
  onCreateEdge: (
    fromId: string,
    toId: string,
    fromLabel: string,
    toLabel: string,
    options?: CreateEdgeOptions,
  ) => void;
  onDeleteEdge: (edgeId: string) => void;
  onEditEdge: (edgeId: string) => void;
  onUpdateContact: (contactId: string, updated: Contact) => void;
  onUpdateContactPhoto: (contactId: string, photoBase64: string) => void;
  onProcessContactPhotoFile?: (contactId: string, file: File) => Promise<void>;
  onPromoteProfilePhoto?: (contactId: string) => Promise<void>;
  onPromoteAllProfilePhotos?: () => Promise<void>;
  onRemoveContactPhoto: (contactId: string) => void;
  onApplyCandidatePhoto?: (contactId: string, candidateId: string) => Promise<void>;
  onDismissCandidatePhoto?: (contactId: string, candidateId: string) => void;
  onOpenExtensionCapture?: () => void;
  onRemoveSocialLink: (contactId: string, link: VerifiedSocialLink) => void;
  onOpenSocialImporter: (initialTab?: 'exports' | 'lookup') => void;
  onResolveAmbiguousRelation?: (item: AmbiguousRelationItem, candidateContactId: string) => void;
  onDismissAmbiguousRelation?: (itemId: string) => void;
  onReportError: (message: string) => void;
}

const TABS: ReadonlyArray<{ id: InspectorTab; label: string }> = [
  { id: 'connections', label: 'Conexiones' },
  { id: 'edit', label: 'Editar ficha' },
  { id: 'photos', label: 'Fotos' },
];

const EMPTY_CANDIDATE_PHOTOS: readonly CandidateContactPhoto[] = [];
const EMPTY_AMBIGUOUS_RELATIONS: readonly AmbiguousRelationItem[] = [];

export const ContactInspector = memo(function ContactInspector({
  selectedContact,
  allContacts,
  allContactsById,
  edges,
  socialLinks,
  pendingDiff,
  candidatePhotos = EMPTY_CANDIDATE_PHOTOS,
  ambiguousRelations = EMPTY_AMBIGUOUS_RELATIONS,
  homonymLabelsById,
  isGoogleConnected = false,
  isUploadingPhoto = false,
  isPromotingPhotos = false,
  bulkPromoteProgress = null,
  profileOnlyPhotosCount = 0,
  embeddedInSheet = false,
  onSelectContact,
  onCreateEdge,
  onDeleteEdge,
  onEditEdge,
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
  onResolveAmbiguousRelation,
  onDismissAmbiguousRelation,
  onReportError,
}: ContactInspectorProps) {
  const [activeTab, setActiveTab] = useState<InspectorTab>('connections');
  const [isEditDirty, setIsEditDirty] = useState(false);
  const tabButtonRefs = useRef<Record<InspectorTab, HTMLButtonElement | null>>({
    connections: null,
    edit: null,
    photos: null,
  });

  const tabIdPrefix = useId();
  const fieldIdPrefix = useId();

  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, currentIndex: number) {
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') {
      nextIndex = (currentIndex + 1) % TABS.length;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (currentIndex - 1 + TABS.length) % TABS.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = TABS.length - 1;
    }

    if (nextIndex === null) {
      return;
    }
    event.preventDefault();
    const nextTab = TABS[nextIndex].id;
    setActiveTab(nextTab);
    tabButtonRefs.current[nextTab]?.focus();
  }

  if (!selectedContact) {
    return (
      <aside
        className={`inspector ${embeddedInSheet ? 'inspector-in-sheet' : ''}`}
        aria-label="Ficha del contacto"
      >
        <p className="empty-state">Elegí un contacto en el mapa o en la Agenda.</p>
      </aside>
    );
  }

  const fullName = getContactFullName(selectedContact);
  const contactAmbiguousRelations = ambiguousRelations.filter(
    (item) =>
      item.sourceContactId === selectedContact.id ||
      item.candidateContactIds.includes(selectedContact.id),
  );

  return (
    <aside
      className={`inspector ${embeddedInSheet ? 'inspector-in-sheet' : ''}`}
      aria-label="Ficha del contacto"
    >
      <InspectorHeader
        contact={selectedContact}
        fullName={fullName}
        homonymLabel={homonymLabelsById?.get(selectedContact.id)}
        pendingDiff={pendingDiff}
        ambiguousRelations={contactAmbiguousRelations}
        allContactsById={allContactsById}
        onResolveAmbiguousRelation={onResolveAmbiguousRelation}
        onDismissAmbiguousRelation={onDismissAmbiguousRelation}
      />

      <div className="inspector-tabs" role="tablist" aria-label="Secciones de la ficha">
        {TABS.map((tab, index) => {
          const isSelected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              ref={(element) => {
                tabButtonRefs.current[tab.id] = element;
              }}
              id={`${tabIdPrefix}-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={isSelected}
              aria-controls={`${tabIdPrefix}-panel-${tab.id}`}
              tabIndex={isSelected ? 0 : -1}
              className="inspector-tab-btn"
              onClick={() => setActiveTab(tab.id)}
              onKeyDown={(event) => handleTabKeyDown(event, index)}
            >
              {tab.label}
              {tab.id === 'edit' && isEditDirty ? (
                <>
                  <span className="inspector-tab-dirty-dot" aria-hidden="true" />
                  <span className="visually-hidden"> (cambios sin guardar)</span>
                </>
              ) : null}
            </button>
          );
        })}
      </div>

      <div
        id={`${tabIdPrefix}-panel-connections`}
        role="tabpanel"
        aria-labelledby={`${tabIdPrefix}-connections`}
        hidden={activeTab !== 'connections'}
      >
        <ConnectionsTab
          fieldIdPrefix={fieldIdPrefix}
          selectedContact={selectedContact}
          fullName={fullName}
          allContacts={allContacts}
          allContactsById={allContactsById}
          homonymLabelsById={homonymLabelsById}
          edges={edges}
          socialLinks={socialLinks}
          isMobileLayout={embeddedInSheet}
          onSelectContact={onSelectContact}
          onCreateEdge={onCreateEdge}
          onDeleteEdge={onDeleteEdge}
          onEditEdge={onEditEdge}
          onRemoveSocialLink={onRemoveSocialLink}
          onOpenSocialImporter={onOpenSocialImporter}
        />
      </div>

      <div
        id={`${tabIdPrefix}-panel-edit`}
        role="tabpanel"
        aria-labelledby={`${tabIdPrefix}-edit`}
        hidden={activeTab !== 'edit'}
      >
        <EditContactTab
          fieldIdPrefix={fieldIdPrefix}
          selectedContact={selectedContact}
          onUpdateContact={onUpdateContact}
          onDirtyChange={setIsEditDirty}
        />
      </div>

      <div
        id={`${tabIdPrefix}-panel-photos`}
        role="tabpanel"
        aria-labelledby={`${tabIdPrefix}-photos`}
        hidden={activeTab !== 'photos'}
      >
        <PhotosTab
          fieldIdPrefix={fieldIdPrefix}
          selectedContact={selectedContact}
          fullName={fullName}
          candidatePhotos={candidatePhotos}
          isGoogleConnected={isGoogleConnected}
          isUploadingPhoto={isUploadingPhoto}
          isPromotingPhotos={isPromotingPhotos}
          bulkPromoteProgress={bulkPromoteProgress}
          profileOnlyPhotosCount={profileOnlyPhotosCount}
          onUpdateContactPhoto={onUpdateContactPhoto}
          onProcessContactPhotoFile={onProcessContactPhotoFile}
          onPromoteProfilePhoto={onPromoteProfilePhoto}
          onPromoteAllProfilePhotos={onPromoteAllProfilePhotos}
          onRemoveContactPhoto={onRemoveContactPhoto}
          onApplyCandidatePhoto={onApplyCandidatePhoto}
          onDismissCandidatePhoto={onDismissCandidatePhoto}
          onOpenExtensionCapture={onOpenExtensionCapture}
          onOpenSocialImporter={onOpenSocialImporter}
          onReportError={onReportError}
        />
      </div>
    </aside>
  );
});
