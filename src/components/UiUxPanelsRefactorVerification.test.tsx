import type { ComponentType } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createEmptyStoredGraph,
  InMemoryGraphRepository,
  InMemoryPhotoStore,
  type StoredContactGraph,
} from '../adapters';
import type { AuthService, AuthUser, CloudGraphController } from '../auth';
import type { Contact, RelationshipEdge } from '../core';
import { resetGoogleSessionForTests, seedGoogleAccessToken } from '../integrations';

let suspendExtensionPromise: Promise<unknown> | null = null;
let suspendSocialPromise: Promise<unknown> | null = null;

vi.mock('./modalLoaders', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./modalLoaders')>();
  return {
    ...actual,
    LazyExtensionCapturePanel: (props: Record<string, unknown>) => {
      if (suspendExtensionPromise) {
        throw suspendExtensionPromise;
      }
      const Component = actual.LazyExtensionCapturePanel as unknown as ComponentType<
        Record<string, unknown>
      >;
      return <Component {...props} />;
    },
    LazySocialImportDialog: (props: Record<string, unknown>) => {
      if (suspendSocialPromise) {
        throw suspendSocialPromise;
      }
      const Component = actual.LazySocialImportDialog as unknown as ComponentType<
        Record<string, unknown>
      >;
      return <Component {...props} />;
    },
  };
});

import { App } from '../App';
import { AgendaTray } from './AgendaTray';
import { ContactInspector } from './ContactInspector';
import { MobileQuickConnectSheet } from './mobile/MobileQuickConnectSheet';
import { UndoToast } from './UndoToast';
import { WorkspaceModals } from './WorkspaceModals';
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

const ANA = makeContact('ana', 'Ana', 'García', { gender: 'female' });
const JUAN = makeContact('juan', 'Juan', 'García', { gender: 'male' });
const MATEO = makeContact('mateo', 'Mateo', 'García', { gender: 'male' });
const ALL_CONTACTS = [ANA, JUAN, MATEO];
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

function createSignedInAuthService(user: AuthUser): AuthService {
  let listener: ((nextUser: AuthUser | null) => void) | null = null;
  return {
    signInWithGoogle: vi.fn(async () => ({
      user,
      accessToken: 'fresh-google-token',
    })),
    signOut: vi.fn(async () => {
      listener?.(null);
    }),
    onAuthStateChanged(callback) {
      listener = callback;
      callback(user);
      return () => {
        listener = null;
      };
    },
  };
}

function buildStoredGoogleGraph(): StoredContactGraph {
  return {
    ...createEmptyStoredGraph('2026-12-25T10:00:00.000Z'),
    contacts: [
      {
        id: 'people/c1',
        resourceName: 'people/c1',
        etag: 'etag-c1-v1',
        containerName: 'Google Contacts',
        givenName: 'Ana',
        familyName: 'Pérez',
        nickname: '',
        organizationName: 'Estudio Sur',
        jobTitle: 'Diseñadora',
        birthday: '',
        gender: 'female',
        phones: [{ label: 'Móvil', value: '+54 11 1111-1111' }],
        emails: [{ label: 'Personal', value: 'ana@example.com' }],
        relations: [],
        photoUrl: null,
        photoBase64: null,
        photoRemoved: false,
        notes: '',
      },
      {
        id: 'people/c2',
        resourceName: 'people/c2',
        etag: 'etag-c2-v1',
        containerName: 'Google Contacts',
        givenName: 'Juan',
        familyName: 'Gómez',
        nickname: '',
        organizationName: '',
        jobTitle: '',
        birthday: '',
        gender: 'male',
        phones: [{ label: 'Móvil', value: '+54 11 2222-2222' }],
        emails: [],
        relations: [],
        photoUrl: null,
        photoBase64: null,
        photoRemoved: false,
        notes: '',
      },
    ],
    edges: [],
    positions: {
      'people/c1': { x: 120, y: 240 },
      'people/c2': { x: 460, y: 240 },
    },
    socialLinks: {},
  };
}

describe('UI/UX panels refactor verification edge cases', () => {
  beforeEach(() => {
    suspendExtensionPromise = null;
    suspendSocialPromise = null;
    window.localStorage.clear();
    window.sessionStorage.clear();
    resetGoogleSessionForTests();
    seedGoogleAccessToken('active-google-token');
  });

  afterEach(() => {
    suspendExtensionPromise = null;
    suspendSocialPromise = null;
    vi.restoreAllMocks();
  });

  it('guards Desconectar in App when Google session has pending diffs, and disconnects immediately when clean', async () => {
    const user: AuthUser = {
      uid: 'uid-verify-1',
      email: 'ana@example.com',
      displayName: 'Ana Pérez',
      photoURL: null,
    };

    // Case 1: 0 pending diffs -> disconnects immediately without confirmation dialog.
    const cleanRepo = new InMemoryGraphRepository();
    await cleanRepo.save(user.uid, buildStoredGoogleGraph());
    const cleanAuth = createSignedInAuthService(user);

    const { unmount } = render(
      <App
        cloudOptions={{ authService: cleanAuth, graphRepository: cleanRepo }}
        photoStore={new InMemoryPhotoStore()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('2 contactos')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Más' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Desconectar' }));

    expect(
      screen.queryByRole('heading', { level: 2, name: '¿Desconectar con cambios sin guardar?' }),
    ).not.toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText('0 contactos')).toBeInTheDocument();
    });
    unmount();

    // Case 2: pending diffs > 0 -> opens DisconnectConfirmDialog; cancel keeps session, confirm disconnects.
    seedGoogleAccessToken('active-google-token');
    const dirtyRepo = new InMemoryGraphRepository();
    await dirtyRepo.save(user.uid, buildStoredGoogleGraph());
    const dirtyAuth = createSignedInAuthService(user);

    render(
      <App
        cloudOptions={{ authService: dirtyAuth, graphRepository: dirtyRepo }}
        photoStore={new InMemoryPhotoStore()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('2 contactos')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('tab', { name: /Editar ficha/i }));
    fireEvent.change(screen.getByLabelText('Apodo'), { target: { value: 'Ani' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => {
      expect(screen.getByText('1 pendiente')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Más' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Desconectar' }));

    expect(
      screen.getByRole('heading', { level: 2, name: '¿Desconectar con cambios sin guardar?' }),
    ).toBeInTheDocument();
    expect(screen.getByText('1 cambio pendiente')).toBeInTheDocument();

    // Cancel keeps contacts loaded
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(
      screen.queryByRole('heading', { level: 2, name: '¿Desconectar con cambios sin guardar?' }),
    ).not.toBeInTheDocument();
    expect(screen.getByText('2 contactos')).toBeInTheDocument();

    // Confirm disconnects
    fireEvent.click(screen.getByRole('button', { name: 'Más' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Desconectar' }));
    fireEvent.click(screen.getByRole('button', { name: 'Desconectar igual' }));

    await waitFor(() => {
      expect(screen.getByText('0 contactos')).toBeInTheDocument();
    });
  });

  it('supports keyboard navigation in WorkspaceTopbar Más menu, skips disabled items, and closes on Tab or outside pointerdown', () => {
    const rafCallbacks: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      rafCallbacks.push(callback);
      return rafCallbacks.length;
    });

    render(
      <WorkspaceTopbar
        contactsCount={3}
        hasContacts
        isMobileViewport={false}
        activeSource="google"
        sourceLabel="Google Contacts"
        layoutMode="graph"
        coupleBranchesEnabled
        pendingDiffsCount={0}
        pendingSocialSuggestionsCount={0}
        pendingCapturesCount={0}
        isConnectingGoogle={false}
        isPushingGoogle={false}
        isExportingVCard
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
        onTriggerVCardImport={vi.fn()}
        onExportVCard={vi.fn()}
        onDisconnect={vi.fn()}
        onDismissError={vi.fn()}
      />,
    );

    const moreTrigger = screen.getByRole('button', { name: 'Más' });
    fireEvent.keyDown(moreTrigger, { key: 'ArrowDown' });
    act(() => {
      for (const callback of rafCallbacks.splice(0)) {
        callback(0);
      }
    });

    const menu = screen.getByRole('menu', { name: 'Más acciones' });
    const importItem = within(menu).getByRole('menuitem', { name: 'Importar .vcf' });
    const exportItem = within(menu).getByRole('menuitem', { name: 'Exportando .vcf…' });
    const disconnectItem = within(menu).getByRole('menuitem', { name: 'Desconectar' });

    expect(exportItem).toBeDisabled();
    expect(importItem).toHaveFocus();

    // ArrowDown skips disabled Exportar .vcf and moves to Desconectar
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(disconnectItem).toHaveFocus();

    // ArrowUp wraps back to Importar .vcf
    fireEvent.keyDown(menu, { key: 'ArrowUp' });
    expect(importItem).toHaveFocus();

    // End jumps to Desconectar, Home jumps back to Importar .vcf
    fireEvent.keyDown(menu, { key: 'End' });
    expect(disconnectItem).toHaveFocus();
    fireEvent.keyDown(menu, { key: 'Home' });
    expect(importItem).toHaveFocus();

    // Tab closes the menu
    fireEvent.keyDown(menu, { key: 'Tab' });
    expect(screen.queryByRole('menu', { name: 'Más acciones' })).not.toBeInTheDocument();

    // Reopen and dismiss via outside pointerdown
    fireEvent.click(moreTrigger);
    expect(screen.getByRole('menu', { name: 'Más acciones' })).toBeInTheDocument();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('menu', { name: 'Más acciones' })).not.toBeInTheDocument();
  });

  it('renders WorkspaceModals Suspense loading fallbacks while lazy modals are pending', () => {
    suspendExtensionPromise = new Promise(() => {});
    suspendSocialPromise = new Promise(() => {});

    render(
      <WorkspaceModals
        hasContacts
        contacts={ALL_CONTACTS}
        contactsById={ALL_CONTACTS_BY_ID}
        socialLinks={{}}
        selectedContactId="ana"
        isGoogleConnected={false}
        isUploadingPhoto={false}
        isExtensionModalOpen
        pendingCaptures={[]}
        pendingBulkBatch={null}
        isSocialDialogOpen
        socialDialogInitialTab="exports"
        parsedSocialProfiles={[]}
        pendingSocialSuggestions={[]}
        pendingGenderPrompt={null}
        isResyncConfirmOpen={false}
        isDisconnectConfirmOpen={false}
        pendingDiffsCount={0}
        isResyncBusy={false}
        toast={null}
        statusMessage=""
        onCancelResyncConfirm={vi.fn()}
        onCancelDisconnectConfirm={vi.fn()}
        onConfirmDisconnect={vi.fn()}
        onConfirmPushThenResync={vi.fn()}
        onConfirmResyncAnyway={vi.fn()}
        onApplyGenderSelections={vi.fn()}
        onDismissGenderPrompt={vi.fn()}
        onCloseExtensionModal={vi.fn()}
        onReceiveManualCapture={vi.fn()}
        onReceiveManualBulkCapture={vi.fn()}
        onSaveAsCandidate={vi.fn()}
        onLinkAndApply={vi.fn()}
        onApplyBulkMatches={vi.fn()}
        onDismissBulkProfile={vi.fn()}
        onDismissBulkBatch={vi.fn()}
        onDismissCapture={vi.fn()}
        onCloseSocialDialog={vi.fn()}
        onAddParsedProfiles={vi.fn()}
        onClearParsedProfiles={vi.fn()}
        onConfirmSuggestion={vi.fn()}
        onDismissSuggestion={vi.fn()}
        onConfirmManualLink={vi.fn()}
        onArchiveSocialAvatar={vi.fn()}
        onDismissToast={vi.fn()}
      />,
    );

    expect(screen.getByText('Cargando panel de extensión…')).toBeInTheDocument();
    expect(screen.getByText('Cargando redes sociales…')).toBeInTheDocument();
  });

  it('recomputes co-parent candidates on Invertir and submits custom labels in MobileQuickConnectSheet', () => {
    const partnerEdge: RelationshipEdge = {
      id: 'edge-ana-juan',
      fromId: 'ana',
      toId: 'juan',
      fromLabel: 'partner',
      toLabel: 'partner',
    };
    const onCreateEdge = vi.fn();
    const onClose = vi.fn();

    render(
      <MobileQuickConnectSheet
        isOpen
        sourceContact={ANA}
        allContacts={ALL_CONTACTS}
        edges={[partnerEdge]}
        onCreateEdge={onCreateEdge}
        onClose={onClose}
      />,
    );

    // Choose Mateo as target from Ana (who is partnered with Juan)
    fireEvent.click(screen.getByRole('button', { name: /Mateo García/ }));

    // Selecting "Hijo" means Mateo is Hijo of Ana -> Juan (Ana's partner) is offered as co-parent
    fireEvent.click(screen.getByRole('button', { name: 'Hijo' }));
    expect(screen.getByRole('checkbox', { name: /Juan García/i })).toBeChecked();

    // Toggling Invertir flips meaning to "Ana es Hija de Mateo" -> Juan is no longer a co-parent of Mateo's parent
    fireEvent.click(screen.getByRole('button', { name: 'Invertir' }));
    expect(screen.queryByRole('checkbox', { name: /Juan García/i })).not.toBeInTheDocument();

    // Toggling Invertir back restores Juan as co-parent candidate
    fireEvent.click(screen.getByRole('button', { name: 'Invertir' }));
    expect(screen.getByRole('checkbox', { name: /Juan García/i })).toBeChecked();

    // Switch to custom label form and submit
    fireEvent.click(screen.getByRole('button', { name: '+ Etiqueta personalizada' }));
    fireEvent.change(screen.getByLabelText('En Ana'), { target: { value: 'Ahijado' } });
    fireEvent.change(screen.getByLabelText('En Mateo (opcional)'), {
      target: { value: 'Madrina' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Crear vínculo' }));

    expect(onCreateEdge).toHaveBeenCalledWith('ana', 'mateo', 'Ahijado', 'Madrina');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('resets EditContactTab dirty state and clears unsaved tab indicator when switching selected contact', () => {
    const baseProps = {
      allContacts: ALL_CONTACTS,
      allContactsById: ALL_CONTACTS_BY_ID,
      edges: [] as readonly RelationshipEdge[],
      socialLinks: [],
      onSelectContact: vi.fn(),
      onCreateEdge: vi.fn(),
      onDeleteEdge: vi.fn(),
      onEditEdge: vi.fn(),
      onUpdateContact: vi.fn(),
      onUpdateContactPhoto: vi.fn(),
      onRemoveContactPhoto: vi.fn(),
      onRemoveSocialLink: vi.fn(),
      onOpenSocialImporter: vi.fn(),
      onReportError: vi.fn(),
    };

    const { rerender } = render(<ContactInspector {...baseProps} selectedContact={ANA} />);

    const editTab = screen.getByRole('tab', { name: /Editar ficha/i });
    fireEvent.click(editTab);
    fireEvent.change(screen.getByLabelText('Apodo'), { target: { value: 'Ani' } });

    expect(editTab).toHaveTextContent('cambios sin guardar');
    expect(screen.getByRole('button', { name: 'Guardar cambios' })).toBeEnabled();

    // Switch to MATEO -> dirty state must reset and tab indicator must clear
    rerender(<ContactInspector {...baseProps} selectedContact={MATEO} />);

    expect(editTab).not.toHaveTextContent('cambios sin guardar');
    expect(screen.getByRole('button', { name: 'Guardar cambios' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Restaurar' })).toBeDisabled();
  });

  it('omits Buscar en Todos in AgendaTray empty search when already on all filter, and uses ariaNotify when supported in UndoToast', () => {
    render(
      <AgendaTray
        contacts={[]}
        totalCount={3}
        unlinkedCount={1}
        noPhotoCount={0}
        trayFilter="all"
        searchQuery="inexistente"
        selectedContactId="ana"
        visibleOnCanvasIds={new Set()}
        isCollapsed={false}
        onToggleCollapse={vi.fn()}
        onTrayFilterChange={vi.fn()}
        onSearchQueryChange={vi.fn()}
        onSelectContact={vi.fn()}
        onBringToCanvas={vi.fn()}
        onTrayDragStart={vi.fn()}
        onTrayDragEnd={vi.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: 'Limpiar búsqueda' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Buscar en Todos' })).not.toBeInTheDocument();

    const ariaNotifySpy = vi.fn();
    Object.defineProperty(document, 'ariaNotify', {
      configurable: true,
      writable: true,
      value: ariaNotifySpy,
    });
    try {
      render(
        <UndoToast
          toast={{ id: 42, message: 'Contacto actualizado.', onUndo: vi.fn() }}
          onDismiss={vi.fn()}
        />,
      );
      const toastRegion = screen.getByRole('region', { name: 'Notificaciones' });
      expect(toastRegion).not.toHaveAttribute('aria-live');
      expect(within(toastRegion).queryByRole('status')).not.toBeInTheDocument();
      expect(ariaNotifySpy).toHaveBeenCalledWith('Contacto actualizado. Acciones disponibles.', {
        priority: 'normal',
      });
    } finally {
      delete (document as Document & { ariaNotify?: unknown }).ariaNotify;
    }
  });
});
