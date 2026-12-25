import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createSampleGraphFixture } from '../test/fixtures';
import { ConnectionsTab } from './inspector/ConnectionsTab';
import { UndoToast, type ToastNotice } from './UndoToast';

function renderConnectionsTab(options: { singleContact?: boolean } = {}) {
  const dataset = createSampleGraphFixture();
  const contacts = options.singleContact ? dataset.contacts.slice(0, 1) : dataset.contacts.slice(0, 3);
  const selectedContact = contacts[0]!;
  const allContactsById = new Map(contacts.map((contact) => [contact.id, contact]));

  const onCreateEdge = vi.fn();

  const renderResult = render(
    <ConnectionsTab
      fieldIdPrefix="test-inspector"
      selectedContact={selectedContact}
      fullName={`${selectedContact.givenName} ${selectedContact.familyName}`}
      allContacts={contacts}
      allContactsById={allContactsById}
      edges={[]}
      socialLinks={[]}
      isMobileLayout={false}
      onSelectContact={vi.fn()}
      onCreateEdge={onCreateEdge}
      onDeleteEdge={vi.fn()}
      onEditEdge={vi.fn()}
      onRemoveSocialLink={vi.fn()}
      onOpenSocialImporter={vi.fn()}
    />,
  );

  return { ...renderResult, contacts, onCreateEdge };
}

describe('ConnectionsTab Add Link placement and focus transfer', () => {
  it('renders Agregar vínculo above Vínculos bidireccionales and Perfiles sociales with clean dividers', () => {
    const { container } = renderConnectionsTab();

    const headings = Array.from(container.querySelectorAll('section h3')).map((heading) =>
      heading.textContent?.trim(),
    );
    expect(headings).toEqual([
      'Agregar vínculo',
      'Vínculos bidireccionales (0)',
      'Perfiles sociales (0)',
    ]);

    const sections = Array.from(container.querySelectorAll('section'));
    expect(sections[0]?.classList.contains('inspector-divider')).toBe(false);
    expect(sections[1]?.classList.contains('inspector-divider')).toBe(true);
    expect(sections[2]?.classList.contains('inspector-divider')).toBe(true);
  });

  it('omits Agregar vínculo and removes the top divider from Vínculos bidireccionales when no other contacts exist', () => {
    const { container } = renderConnectionsTab({ singleContact: true });

    const headings = Array.from(container.querySelectorAll('section h3')).map((heading) =>
      heading.textContent?.trim(),
    );
    expect(headings).toEqual(['Vínculos bidireccionales (0)', 'Perfiles sociales (0)']);

    const sections = Array.from(container.querySelectorAll('section'));
    expect(sections[0]?.classList.contains('inspector-divider')).toBe(false);
    expect(sections[1]?.classList.contains('inspector-divider')).toBe(true);
  });

  it('moves focus to Tipo de vínculo when a non-empty contact is chosen in Contacto', () => {
    const { contacts } = renderConnectionsTab();

    fireEvent.click(screen.getByRole('button', { name: '+ Nuevo' }));

    const contactSelect = screen.getByLabelText('Contacto') as HTMLSelectElement;
    const relationSelect = screen.getByLabelText('Tipo de vínculo') as HTMLSelectElement;

    contactSelect.focus();
    expect(document.activeElement).toBe(contactSelect);

    fireEvent.change(contactSelect, { target: { value: contacts[1]!.id } });
    expect(document.activeElement).toBe(relationSelect);
  });

  it('keeps focus on Contacto when the empty placeholder option is selected', () => {
    const { contacts } = renderConnectionsTab();

    fireEvent.click(screen.getByRole('button', { name: '+ Nuevo' }));

    const contactSelect = screen.getByLabelText('Contacto') as HTMLSelectElement;
    fireEvent.change(contactSelect, { target: { value: contacts[1]!.id } });

    contactSelect.focus();
    fireEvent.change(contactSelect, { target: { value: '' } });
    expect(document.activeElement).toBe(contactSelect);
  });
});

describe('UndoToast rendering and actions', () => {
  it('renders a manual popover toast inside the notifications region with undo and close actions', () => {
    const onUndo = vi.fn();
    const onDismiss = vi.fn();
    const toast: ToastNotice = {
      id: 1,
      message: 'Vínculo agregado.',
      undoLabel: 'Deshacer',
      onUndo,
    };

    render(<UndoToast toast={toast} onDismiss={onDismiss} />);

    const region = screen.getByRole('region', { name: 'Notificaciones' });
    expect(region.classList.contains('toast-region')).toBe(true);

    const popover = region.querySelector('#contacts-tree-toast');
    expect(popover).not.toBeNull();
    expect(popover?.getAttribute('popover')).toBe('manual');
    expect(popover?.classList.contains('undo-toast')).toBe(true);
    expect(popover?.classList.contains('is-open')).toBe(true);
    expect(screen.getByText('Vínculo agregado.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Deshacer' }));
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('restores focus to the previous element when dismissed via the close button', () => {
    const onDismiss = vi.fn();

    const { rerender } = render(
      <div>
        <button type="button">Active trigger</button>
        <UndoToast toast={null} onDismiss={onDismiss} />
      </div>,
    );
    const activeTrigger = screen.getByRole('button', { name: 'Active trigger' });
    activeTrigger.focus();

    rerender(
      <div>
        <button type="button">Active trigger</button>
        <UndoToast toast={{ id: 3, message: 'Cambio guardado.' }} onDismiss={onDismiss} />
      </div>,
    );

    const closeButton = screen.getByRole('button', { name: 'Cerrar notificación' });
    act(() => {
      closeButton.focus();
    });
    fireEvent.click(closeButton);

    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(activeTrigger);
  });
});
