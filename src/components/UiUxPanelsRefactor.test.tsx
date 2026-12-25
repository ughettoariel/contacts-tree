import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { CloudGraphController } from '../auth';
import type { AmbiguousRelationItem, Contact, RelationshipEdge } from '../core';
import { AgendaTray } from './AgendaTray';
import { BatchRelationPopover } from './BatchRelationPopover';
import { CanvasControls } from './canvas/CanvasControls';
import { ContactInspector } from './ContactInspector';
import { DisconnectConfirmDialog } from './DisconnectConfirmDialog';
import { EdgeEditPopover } from './EdgeEditPopover';
import { ExtensionCapturePanel } from './ExtensionCapturePanel';
import { ConnectionsTab } from './inspector/ConnectionsTab';
import { MobileQuickConnectSheet } from './mobile/MobileQuickConnectSheet';
import { MobileActionsSheetContent } from './MobileActionsSheetContent';
import { MobileBottomSheet } from './MobileBottomSheet';
import { RelationshipPopover } from './RelationshipPopover';
import { SocialImportDialog } from './SocialImportDialog';
import { UndoToast } from './UndoToast';
import { WorkspaceTopbar } from './WorkspaceTopbar';

function makeContact(
  id: string,
  givenName: string,
  familyName: string,
  overrides: Partial<Contact> = {},
): Contact {
  return {
    id,
    givenName,
    familyName,
    nickname: '',
    organizationName: '',
    jobTitle: '',
    birthday: '',
    phones: [{ label: 'mobile', value: '+54 11 1111-1111' }],
    emails: [{ label: 'home', value: `${id}@example.com` }],
    notes: '',
    photoUrl: null,
    photoBase64: null,
    photoRemoved: false,
    relations: [],
    containerName: 'Google Contacts',
    ...overrides,
  };
}

const ANA = makeContact('ana', 'Ana', 'García', {
  gender: 'female',
  phones: [
    { label: 'mobile', value: '+54 11 1111-1111' },
    { label: 'work', value: '+54 11 2222-2222' },
  ],
  emails: [
    { label: 'home', value: 'ana@example.com' },
    { label: 'work', value: 'ana@estudio.com' },
    { label: 'other', value: 'ana2@estudio.com' },
  ],
});
const MATEO = makeContact('mateo', 'Mateo', 'García', { gender: 'male' });
const SOFIA = makeContact('sofia', 'Sofía', 'López', { gender: 'female' });
const ALL_CONTACTS = [ANA, MATEO, SOFIA];
const ALL_CONTACTS_BY_ID = new Map(ALL_CONTACTS.map((contact) => [contact.id, contact]));

const IDLE_CLOUD: CloudGraphController = {
  isConfigured: false,
  isResolvingConfig: false,
  isInitializingAuth: false,
  missingEnvKeys: [],
  user: null,
  syncState: 'signed-out',
  lastSyncedAt: null,
  cloudError: '',
  repositoryKind: 'memory',
  signInWithGoogle: vi.fn(),
  refreshGoogleAccessToken: vi.fn(),
  signOut: vi.fn(),
  saveGraph: vi.fn(),
  clearCloudError: vi.fn(),
};

describe('UI/UX and panels refactor regressions', () => {
  it('groups desktop topbar secondary actions into Más menu and renders .pending-pill without .source-label', () => {
    const onTriggerVCardImport = vi.fn();
    const onExportVCard = vi.fn();
    const onDisconnect = vi.fn();

    const { container } = render(
      <WorkspaceTopbar
        contactsCount={3}
        hasContacts
        isMobileViewport={false}
        activeSource="google"
        sourceLabel="Google Contacts"
        layoutMode="graph"
        coupleBranchesEnabled
        pendingDiffsCount={2}
        pendingSocialSuggestionsCount={0}
        pendingCapturesCount={0}
        isConnectingGoogle={false}
        isPushingGoogle={false}
        googleTokenExpired={false}
        googleConflictDetected={false}
        activeErrorMessage=""
        cloud={IDLE_CLOUD}
        onSelectLayoutMode={vi.fn()}
        onToggleCoupleBranches={vi.fn()}
        onPushGoogleDiffs={vi.fn()}
        onSyncGoogle={vi.fn()}
        onReconnectGoogle={vi.fn()}
        onPrefetchSocialDialog={vi.fn()}
        onOpenSocialImporter={vi.fn()}
        onPrefetchExtensionPanel={vi.fn()}
        onOpenExtensionModal={vi.fn()}
        onTriggerVCardImport={onTriggerVCardImport}
        onExportVCard={onExportVCard}
        onDisconnect={onDisconnect}
        onDismissError={vi.fn()}
      />,
    );

    const pendingPill = container.querySelector('.pending-pill');
    expect(pendingPill).toBeInTheDocument();
    expect(pendingPill).not.toHaveClass('source-label');
    expect(pendingPill).toHaveTextContent('2 pendientes');

    const moreButton = screen.getByRole('button', { name: 'Más' });
    expect(screen.queryByRole('menuitem', { name: 'Exportar .vcf' })).not.toBeInTheDocument();

    fireEvent.click(moreButton);
    expect(screen.getByRole('menu', { name: 'Más acciones' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Importar .vcf' }));
    expect(onTriggerVCardImport).toHaveBeenCalledTimes(1);

    fireEvent.click(moreButton);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu', { name: 'Más acciones' })).not.toBeInTheDocument();
    expect(moreButton).toHaveFocus();
  });

  it('places mobile suggestions pill and fit button inside a shared .canvas-mobile-top-row', () => {
    const { container } = render(
      <CanvasControls
        isMobileLayout
        zoomPercent={100}
        visibleContactsCount={2}
        edgesCount={1}
        coupleBranchesCount={0}
        selectedContact={ANA}
        allContactsById={ALL_CONTACTS_BY_ID}
        familySuggestions={[
          {
            id: 's1',
            pairKey: 'ana|sofia',
            rule: 'shared-parent-from-sibling',
            fromId: 'ana',
            toId: 'sofia',
            fromLabel: 'sibling',
            toLabel: 'sibling',
            description: 'Ana y Sofía como hermanas',
            reason: 'Mismos padres',
          },
        ]}
        onAcceptFamilySuggestion={vi.fn()}
        onAcceptAllFamilySuggestions={vi.fn()}
        onDismissFamilySuggestion={vi.fn()}
        onZoomOut={vi.fn()}
        onZoomIn={vi.fn()}
        onFitToScreen={vi.fn()}
      />,
    );

    const topRow = container.querySelector('.canvas-mobile-top-row');
    expect(topRow).toBeInTheDocument();
    expect(topRow?.querySelector('.canvas-suggestions-pill-mobile')).toBeInTheDocument();
    expect(topRow?.querySelector('.canvas-fit-pill-mobile')).toBeInTheDocument();
  });

  it('shows direction preview and supports Invertir in MobileQuickConnectSheet and ConnectionsTab', () => {
    const onMobileCreate = vi.fn();
    const { unmount } = render(
      <MobileQuickConnectSheet
        isOpen
        sourceContact={ANA}
        allContacts={ALL_CONTACTS}
        edges={[]}
        onCreateEdge={onMobileCreate}
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Mateo García/ }));
    expect(screen.getByText('Mateo García es … de Ana García')).toBeInTheDocument();

    fireEvent.mouseEnter(screen.getByRole('button', { name: 'Padre' }));
    expect(screen.getByText('Mateo García es Padre de Ana García')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Invertir' }));
    expect(screen.getByText('Ana García es … de Mateo García')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Madre' }));
    expect(onMobileCreate).toHaveBeenCalledWith('ana', 'mateo', 'child', 'mother');
    unmount();

    const onInspectorCreate = vi.fn();
    render(
      <ConnectionsTab
        fieldIdPrefix="dir-test"
        selectedContact={ANA}
        fullName="Ana García"
        allContacts={ALL_CONTACTS}
        allContactsById={ALL_CONTACTS_BY_ID}
        edges={[]}
        socialLinks={[]}
        isMobileLayout={false}
        onSelectContact={vi.fn()}
        onCreateEdge={onInspectorCreate}
        onDeleteEdge={vi.fn()}
        onEditEdge={vi.fn()}
        onRemoveSocialLink={vi.fn()}
        onOpenSocialImporter={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '+ Nuevo' }));
    fireEvent.change(screen.getByLabelText('Contacto'), { target: { value: 'mateo' } });
    fireEvent.change(screen.getByLabelText('Tipo de vínculo'), { target: { value: 'child' } });
    expect(screen.getByText('Mateo García es Hijo de Ana García')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Invertir' }));
    expect(screen.getByText('Ana García es Hija de Mateo García')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Crear vínculo' }));
    expect(onInspectorCreate).toHaveBeenCalledWith('ana', 'mateo', 'parent', 'child');
  });

  it('migrates ExtensionCapturePanel to native <dialog>, inerts MobileBottomSheet background, and dismisses popovers on outside click with focus return', () => {
    const onCloseExtension = vi.fn();
    const { unmount: unmountExt } = render(
      <ExtensionCapturePanel
        isOpen
        captures={[]}
        bulkBatch={null}
        contacts={ALL_CONTACTS}
        socialLinks={{}}
        selectedContactId="ana"
        isGoogleConnected={false}
        isBusy={false}
        onClose={onCloseExtension}
        onReceiveManualCapture={vi.fn()}
        onReceiveManualBulkCapture={vi.fn()}
        onSaveAsCandidate={vi.fn()}
        onLinkAndApply={vi.fn()}
        onApplyBulkMatches={vi.fn()}
        onDismissBulkProfile={vi.fn()}
        onDismissBulkBatch={vi.fn()}
        onDismissCapture={vi.fn()}
      />,
    );

    const dialogEl = document.querySelector('dialog.capture-dialog');
    expect(dialogEl).toBeInTheDocument();
    expect(dialogEl).toHaveAttribute('closedby', 'any');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onCloseExtension).toHaveBeenCalledTimes(1);
    unmountExt();

    const { rerender, unmount: unmountSheet } = render(
      <div>
        <main data-testid="bg-workspace">Workspace</main>
        <MobileBottomSheet isOpen title="Agenda" onClose={vi.fn()}>
          <p>Contenido</p>
        </MobileBottomSheet>
      </div>,
    );
    expect(screen.getByTestId('bg-workspace')).toHaveAttribute('inert');
    rerender(
      <div>
        <main data-testid="bg-workspace">Workspace</main>
        <MobileBottomSheet isOpen={false} title="Agenda" onClose={vi.fn()}>
          <p>Contenido</p>
        </MobileBottomSheet>
      </div>,
    );
    expect(screen.getByTestId('bg-workspace')).not.toHaveAttribute('inert');
    unmountSheet();

    const triggerBtn = document.createElement('button');
    document.body.appendChild(triggerBtn);
    triggerBtn.focus();

    const onCloseRel = vi.fn();
    const { unmount: unmountRel } = render(
      <RelationshipPopover
        fromContact={ANA}
        toContact={MATEO}
        anchorX={50}
        anchorY={50}
        onCreateRelation={vi.fn()}
        onClose={onCloseRel}
      />,
    );
    fireEvent.pointerDown(document.body);
    expect(onCloseRel).toHaveBeenCalledTimes(1);
    unmountRel();
    expect(triggerBtn).toHaveFocus();

    const edge: RelationshipEdge = {
      id: 'e1',
      fromId: 'ana',
      toId: 'mateo',
      fromLabel: 'child',
      toLabel: 'mother',
    };
    const onCloseEdge = vi.fn();
    const { unmount: unmountEdge } = render(
      <EdgeEditPopover
        edge={edge}
        fromContact={ANA}
        toContact={MATEO}
        anchorX={50}
        anchorY={50}
        onUpdateEdge={vi.fn()}
        onInvertEdge={vi.fn()}
        onDeleteEdge={vi.fn()}
        onClose={onCloseEdge}
      />,
    );
    fireEvent.pointerDown(document.body);
    expect(onCloseEdge).toHaveBeenCalledTimes(1);
    unmountEdge();
    expect(triggerBtn).toHaveFocus();

    const onCloseBatch = vi.fn();
    const { unmount: unmountBatch } = render(
      <BatchRelationPopover
        selectedIds={['ana', 'mateo']}
        allContactsById={ALL_CONTACTS_BY_ID}
        edges={[]}
        onCreateBatchEdges={vi.fn()}
        onClose={onCloseBatch}
      />,
    );
    fireEvent.pointerDown(document.body);
    expect(onCloseBatch).toHaveBeenCalledTimes(1);
    unmountBatch();
    expect(triggerBtn).toHaveFocus();
    triggerBtn.remove();
  });

  it('tracks dirty state in EditContactTab, shows extra phone/email hints, resolves ambiguity inline, and guards disconnect', () => {
    const onResolveAmbiguous = vi.fn();
    const ambiguousItem: AmbiguousRelationItem = {
      id: 'amb-1',
      sourceContactId: 'ana',
      relationLabel: 'sibling',
      targetName: 'Sofía',
      candidateContactIds: ['mateo', 'sofia'],
    };

    render(
      <ContactInspector
        selectedContact={ANA}
        allContacts={ALL_CONTACTS}
        allContactsById={ALL_CONTACTS_BY_ID}
        edges={[]}
        socialLinks={[]}
        ambiguousRelations={[ambiguousItem]}
        onSelectContact={vi.fn()}
        onCreateEdge={vi.fn()}
        onDeleteEdge={vi.fn()}
        onEditEdge={vi.fn()}
        onUpdateContact={vi.fn()}
        onUpdateContactPhoto={vi.fn()}
        onRemoveContactPhoto={vi.fn()}
        onRemoveSocialLink={vi.fn()}
        onOpenSocialImporter={vi.fn()}
        onResolveAmbiguousRelation={onResolveAmbiguous}
        onDismissAmbiguousRelation={vi.fn()}
        onReportError={vi.fn()}
      />,
    );

    // Inline ambiguity resolution in InspectorHeader
    fireEvent.click(screen.getByRole('button', { name: 'Resolver ahora' }));
    fireEvent.click(screen.getByRole('button', { name: /Elegir a Sofía López/i }));
    expect(onResolveAmbiguous).toHaveBeenCalledWith(ambiguousItem, 'sofia');

    // EditContactTab dirty state + extra phones/emails hints
    const editTab = screen.getByRole('tab', { name: /Editar ficha/i });
    fireEvent.click(editTab);
    expect(screen.getByRole('button', { name: 'Guardar cambios' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Restaurar' })).toBeDisabled();
    expect(screen.getByText(/\+1 teléfono adicional/i)).toBeInTheDocument();
    expect(screen.getByText(/\+2 correos adicionales/i)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Apodo'), { target: { value: 'Ani' } });
    expect(screen.getByRole('button', { name: 'Guardar cambios' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Restaurar' })).toBeEnabled();
    expect(editTab).toHaveTextContent('cambios sin guardar');

    fireEvent.click(screen.getByRole('button', { name: 'Restaurar' }));
    expect(screen.getByRole('button', { name: 'Guardar cambios' })).toBeDisabled();

    // Disconnect confirmation dialog
    const onConfirmDisconnect = vi.fn();
    render(
      <DisconnectConfirmDialog
        isOpen
        pendingDiffsCount={3}
        onCancel={vi.fn()}
        onConfirmDisconnect={onConfirmDisconnect}
      />,
    );
    expect(
      screen.getByRole('heading', { level: 2, name: '¿Desconectar con cambios sin guardar?' }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Desconectar igual' }));
    expect(onConfirmDisconnect).toHaveBeenCalledTimes(1);
  });

  it('offers search recovery actions in AgendaTray, aria-live fallback in UndoToast, and clean Rioplatense Spanish copy', () => {
    const onSearchQueryChange = vi.fn();
    const onTrayFilterChange = vi.fn();

    render(
      <AgendaTray
        contacts={[]}
        totalCount={3}
        unlinkedCount={1}
        noPhotoCount={0}
        trayFilter="unlinked"
        searchQuery="nadie"
        selectedContactId="ana"
        visibleOnCanvasIds={new Set()}
        isCollapsed={false}
        onToggleCollapse={vi.fn()}
        onTrayFilterChange={onTrayFilterChange}
        onSearchQueryChange={onSearchQueryChange}
        onSelectContact={vi.fn()}
        onBringToCanvas={vi.fn()}
        onTrayDragStart={vi.fn()}
        onTrayDragEnd={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Limpiar búsqueda' }));
    expect(onSearchQueryChange).toHaveBeenCalledWith('');
    fireEvent.click(screen.getByRole('button', { name: 'Buscar en Todos' }));
    expect(onTrayFilterChange).toHaveBeenCalledWith('all');

    render(
      <UndoToast
        toast={{ id: 1, message: 'Vínculo eliminado.', onUndo: vi.fn() }}
        onDismiss={vi.fn()}
      />,
    );
    const toastRegion = screen.getByRole('region', { name: 'Notificaciones' });
    const liveStatus = within(toastRegion).getByRole('status');
    expect(liveStatus).toHaveAttribute('aria-live', 'polite');
    expect(liveStatus).toHaveTextContent('Vínculo eliminado. Acciones disponibles.');

    render(
      <SocialImportDialog
        isOpen
        initialTab="lookup"
        contacts={ALL_CONTACTS}
        contactsById={ALL_CONTACTS_BY_ID}
        selectedContactId="ana"
        parsedProfiles={[]}
        suggestions={[]}
        onClose={vi.fn()}
        onAddParsedProfiles={vi.fn()}
        onClearParsedProfiles={vi.fn()}
        onConfirmSuggestion={vi.fn()}
        onDismissSuggestion={vi.fn()}
        onConfirmManualLink={vi.fn()}
        onArchiveSocialAvatar={vi.fn()}
      />,
    );
    expect(
      screen.getByRole('heading', { level: 2, name: 'Redes sociales y cola de coincidencias' }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Usuario público')).toBeInTheDocument();

    render(
      <MobileActionsSheetContent
        activeSource="google"
        coupleBranchesEnabled
        pendingDiffsCount={0}
        pendingSocialSuggestionsCount={0}
        pendingCapturesCount={0}
        isConnectingGoogle={false}
        isPushingGoogle={false}
        onToggleCoupleBranches={vi.fn()}
        onAutoArrange={vi.fn()}
        onPushGoogleDiffs={vi.fn()}
        onSyncGoogle={vi.fn()}
        onOpenSocialImporter={vi.fn()}
        onOpenExtensionModal={vi.fn()}
        onImportVCard={vi.fn()}
        onExportVCard={vi.fn()}
        onDisconnect={vi.fn()}
      />,
    );
    expect(screen.queryByText('Google People')).not.toBeInTheDocument();
    expect(screen.getByText('Sincronizar contactos')).toBeInTheDocument();
  });
});
