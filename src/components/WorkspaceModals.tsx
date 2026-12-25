import { Suspense } from 'react';
import type { ArchivedPhoto, VerifiedSocialLink, VerifiedSocialLinksMap } from '../adapters';
import type { Contact, ContactGender } from '../core';
import type { PendingGenderPrompt } from '../hooks/useGraphUndoHistory';
import type { CapturedBulkListPayload, CapturedProfilePayload } from '../integrations';
import type { ParsedSocialProfile, SocialMatchSuggestion } from '../social/types';
import type { BulkCaptureApplySelection } from './ExtensionCapturePanel';
import { DisconnectConfirmDialog } from './DisconnectConfirmDialog';
import { GenderPromptDialog } from './GenderPromptDialog';
import { LazyExtensionCapturePanel, LazySocialImportDialog } from './modalLoaders';
import { ResyncConfirmDialog } from './ResyncConfirmDialog';
import type { SocialDialogTab } from './SocialImportDialog';
import { UndoToast, type ToastNotice } from './UndoToast';

interface WorkspaceModalsProps {
  hasContacts: boolean;
  contacts: readonly Contact[];
  contactsById: ReadonlyMap<string, Contact>;
  socialLinks: VerifiedSocialLinksMap;
  selectedContactId: string;
  isGoogleConnected: boolean;
  isUploadingPhoto: boolean;
  isExtensionModalOpen: boolean;
  pendingCaptures: readonly CapturedProfilePayload[];
  pendingBulkBatch: CapturedBulkListPayload | null;
  isSocialDialogOpen: boolean;
  socialDialogInitialTab: SocialDialogTab;
  parsedSocialProfiles: readonly ParsedSocialProfile[];
  pendingSocialSuggestions: readonly SocialMatchSuggestion[];
  pendingGenderPrompt: PendingGenderPrompt | null;
  isResyncConfirmOpen: boolean;
  isDisconnectConfirmOpen: boolean;
  pendingDiffsCount: number;
  isResyncBusy: boolean;
  toast: ToastNotice | null;
  statusMessage: string;
  onCancelResyncConfirm: () => void;
  onCancelDisconnectConfirm: () => void;
  onConfirmDisconnect: () => void;
  onConfirmPushThenResync: () => void;
  onConfirmResyncAnyway: () => void;
  onApplyGenderSelections: (
    selections: Readonly<Record<string, ContactGender>>,
    edgeIds: string | readonly string[],
  ) => void;
  onDismissGenderPrompt: () => void;
  onCloseExtensionModal: () => void;
  onReceiveManualCapture: (capture: CapturedProfilePayload) => void;
  onReceiveManualBulkCapture: (batch: CapturedBulkListPayload) => void;
  onSaveAsCandidate: (capture: CapturedProfilePayload, contactId: string) => Promise<void>;
  onLinkAndApply: (capture: CapturedProfilePayload, contactId: string) => Promise<void>;
  onApplyBulkMatches: (selections: readonly BulkCaptureApplySelection[]) => Promise<void>;
  onDismissBulkProfile: (captureId: string) => void;
  onDismissBulkBatch: () => void;
  onDismissCapture: (captureId: string) => void;
  onCloseSocialDialog: () => void;
  onAddParsedProfiles: (profiles: ParsedSocialProfile[]) => void;
  onClearParsedProfiles: () => void;
  onConfirmSuggestion: (suggestion: SocialMatchSuggestion) => void;
  onDismissSuggestion: (suggestionId: string) => void;
  onConfirmManualLink: (contactId: string, link: VerifiedSocialLink) => void;
  onArchiveSocialAvatar: (contactId: string, avatarUrl: string) => Promise<ArchivedPhoto>;
  onDismissToast: () => void;
}

export function WorkspaceModals({
  hasContacts,
  contacts,
  contactsById,
  socialLinks,
  selectedContactId,
  isGoogleConnected,
  isUploadingPhoto,
  isExtensionModalOpen,
  pendingCaptures,
  pendingBulkBatch,
  isSocialDialogOpen,
  socialDialogInitialTab,
  parsedSocialProfiles,
  pendingSocialSuggestions,
  pendingGenderPrompt,
  isResyncConfirmOpen,
  isDisconnectConfirmOpen,
  pendingDiffsCount,
  isResyncBusy,
  toast,
  statusMessage,
  onCancelResyncConfirm,
  onCancelDisconnectConfirm,
  onConfirmDisconnect,
  onConfirmPushThenResync,
  onConfirmResyncAnyway,
  onApplyGenderSelections,
  onDismissGenderPrompt,
  onCloseExtensionModal,
  onReceiveManualCapture,
  onReceiveManualBulkCapture,
  onSaveAsCandidate,
  onLinkAndApply,
  onApplyBulkMatches,
  onDismissBulkProfile,
  onDismissBulkBatch,
  onDismissCapture,
  onCloseSocialDialog,
  onAddParsedProfiles,
  onClearParsedProfiles,
  onConfirmSuggestion,
  onDismissSuggestion,
  onConfirmManualLink,
  onArchiveSocialAvatar,
  onDismissToast,
}: WorkspaceModalsProps) {
  return (
    <>
      {isExtensionModalOpen ? (
        <Suspense
          fallback={
            <div className="modal-loading-fallback" role="status" aria-live="polite">
              <span className="cloud-loading-spinner" aria-hidden="true" />
              <span>Cargando panel de extensión…</span>
            </div>
          }
        >
          <LazyExtensionCapturePanel
            isOpen={isExtensionModalOpen}
            captures={pendingCaptures}
            bulkBatch={pendingBulkBatch}
            contacts={contacts}
            socialLinks={socialLinks}
            selectedContactId={selectedContactId}
            isGoogleConnected={isGoogleConnected}
            isBusy={isUploadingPhoto}
            onClose={onCloseExtensionModal}
            onReceiveManualCapture={onReceiveManualCapture}
            onReceiveManualBulkCapture={onReceiveManualBulkCapture}
            onSaveAsCandidate={onSaveAsCandidate}
            onLinkAndApply={onLinkAndApply}
            onApplyBulkMatches={onApplyBulkMatches}
            onDismissBulkProfile={onDismissBulkProfile}
            onDismissBulkBatch={onDismissBulkBatch}
            onDismissCapture={onDismissCapture}
          />
        </Suspense>
      ) : null}

      {hasContacts && isSocialDialogOpen ? (
        <Suspense
          fallback={
            <div className="modal-loading-fallback" role="status" aria-live="polite">
              <span className="cloud-loading-spinner" aria-hidden="true" />
              <span>Cargando redes sociales…</span>
            </div>
          }
        >
          <LazySocialImportDialog
            isOpen={isSocialDialogOpen}
            initialTab={socialDialogInitialTab}
            contacts={contacts}
            contactsById={contactsById}
            selectedContactId={selectedContactId}
            parsedProfiles={parsedSocialProfiles}
            suggestions={pendingSocialSuggestions}
            onClose={onCloseSocialDialog}
            onAddParsedProfiles={onAddParsedProfiles}
            onClearParsedProfiles={onClearParsedProfiles}
            onConfirmSuggestion={onConfirmSuggestion}
            onDismissSuggestion={onDismissSuggestion}
            onConfirmManualLink={onConfirmManualLink}
            onArchiveSocialAvatar={onArchiveSocialAvatar}
          />
        </Suspense>
      ) : null}

      <GenderPromptDialog
        prompt={pendingGenderPrompt}
        onApply={onApplyGenderSelections}
        onDismiss={onDismissGenderPrompt}
      />

      <ResyncConfirmDialog
        isOpen={isResyncConfirmOpen}
        pendingDiffsCount={pendingDiffsCount}
        isBusy={isResyncBusy}
        onCancel={onCancelResyncConfirm}
        onPushFirst={onConfirmPushThenResync}
        onResyncAnyway={onConfirmResyncAnyway}
      />

      <DisconnectConfirmDialog
        isOpen={isDisconnectConfirmOpen}
        pendingDiffsCount={pendingDiffsCount}
        onCancel={onCancelDisconnectConfirm}
        onConfirmDisconnect={onConfirmDisconnect}
      />

      <UndoToast toast={toast} onDismiss={onDismissToast} />

      <p className="visually-hidden" aria-live="polite" aria-atomic="true">
        {statusMessage}
      </p>
    </>
  );
}
