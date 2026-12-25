import { Suspense } from 'react';
import type { ArchivedPhoto, VerifiedSocialLink } from '../adapters';
import type { Contact, ContactGender } from '../core';
import type { PendingGenderPrompt } from '../hooks/useGraphUndoHistory';
import type { CapturedProfilePayload } from '../integrations';
import type { ParsedSocialProfile, SocialMatchSuggestion } from '../social/types';
import { GenderPromptDialog } from './GenderPromptDialog';
import { LazyExtensionCapturePanel, LazySocialImportDialog } from './modalLoaders';
import type { SocialDialogTab } from './SocialImportDialog';
import { UndoToast, type ToastNotice } from './UndoToast';

interface WorkspaceModalsProps {
  hasContacts: boolean;
  contacts: readonly Contact[];
  contactsById: ReadonlyMap<string, Contact>;
  selectedContactId: string;
  isGoogleConnected: boolean;
  isUploadingPhoto: boolean;
  isExtensionModalOpen: boolean;
  pendingCaptures: readonly CapturedProfilePayload[];
  isSocialDialogOpen: boolean;
  socialDialogInitialTab: SocialDialogTab;
  parsedSocialProfiles: readonly ParsedSocialProfile[];
  pendingSocialSuggestions: readonly SocialMatchSuggestion[];
  pendingGenderPrompt: PendingGenderPrompt | null;
  toast: ToastNotice | null;
  statusMessage: string;
  onApplyGenderSelections: (
    selections: Readonly<Record<string, ContactGender>>,
    edgeIds: string | readonly string[],
  ) => void;
  onDismissGenderPrompt: () => void;
  onCloseExtensionModal: () => void;
  onReceiveManualCapture: (capture: CapturedProfilePayload) => void;
  onSaveAsCandidate: (capture: CapturedProfilePayload, contactId: string) => Promise<void>;
  onLinkAndApply: (capture: CapturedProfilePayload, contactId: string) => Promise<void>;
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
  selectedContactId,
  isGoogleConnected,
  isUploadingPhoto,
  isExtensionModalOpen,
  pendingCaptures,
  isSocialDialogOpen,
  socialDialogInitialTab,
  parsedSocialProfiles,
  pendingSocialSuggestions,
  pendingGenderPrompt,
  toast,
  statusMessage,
  onApplyGenderSelections,
  onDismissGenderPrompt,
  onCloseExtensionModal,
  onReceiveManualCapture,
  onSaveAsCandidate,
  onLinkAndApply,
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
        <Suspense fallback={null}>
          <LazyExtensionCapturePanel
            isOpen={isExtensionModalOpen}
            captures={pendingCaptures}
            contacts={contacts}
            selectedContactId={selectedContactId}
            isGoogleConnected={isGoogleConnected}
            isBusy={isUploadingPhoto}
            onClose={onCloseExtensionModal}
            onReceiveManualCapture={onReceiveManualCapture}
            onSaveAsCandidate={onSaveAsCandidate}
            onLinkAndApply={onLinkAndApply}
            onDismissCapture={onDismissCapture}
          />
        </Suspense>
      ) : null}

      {hasContacts && isSocialDialogOpen ? (
        <Suspense fallback={null}>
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

      <UndoToast toast={toast} onDismiss={onDismissToast} />

      <p className="visually-hidden" aria-live="polite" aria-atomic="true">
        {statusMessage}
      </p>
    </>
  );
}
