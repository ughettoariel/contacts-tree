import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createSampleGraphFixture } from '../test/fixtures';
import { ConnectionsTab } from './inspector/ConnectionsTab';
import { UndoToast, type ToastNotice } from './UndoToast';

function renderConnectionsTab(options: { isMobileLayout?: boolean } = {}) {
  const dataset = createSampleGraphFixture();
  const contacts = dataset.contacts.slice(0, 3);
  const selectedContact = contacts[0]!;
  const allContactsById = new Map(contacts.map((contact) => [contact.id, contact]));
  const onCreateEdge = vi.fn();

  const view = render(
    <ConnectionsTab
      fieldIdPrefix="verify-inspector"
      selectedContact={selectedContact}
      fullName={`${selectedContact.givenName} ${selectedContact.familyName}`}
      allContacts={contacts}
      allContactsById={allContactsById}
      edges={[]}
      socialLinks={[]}
      isMobileLayout={options.isMobileLayout ?? false}
      onSelectContact={vi.fn()}
      onCreateEdge={onCreateEdge}
      onDeleteEdge={vi.fn()}
      onEditEdge={vi.fn()}
      onRemoveSocialLink={vi.fn()}
      onOpenSocialImporter={vi.fn()}
    />,
  );

  return { ...view, contacts, allContactsById, onCreateEdge };
}

describe('Zero-context verification edge cases for issue #50', () => {
  it('moves focus on contact selection and submits a custom link, then resets and closes the form', () => {
    const { contacts, onCreateEdge } = renderConnectionsTab();

    fireEvent.click(screen.getByRole('button', { name: '+ Nuevo' }));

    const contactSelect = screen.getByLabelText('Contacto') as HTMLSelectElement;
    const relationSelect = screen.getByLabelText('Tipo de vínculo') as HTMLSelectElement;

    contactSelect.focus();
    fireEvent.change(contactSelect, { target: { value: contacts[2]!.id } });
    expect(document.activeElement).toBe(relationSelect);

    fireEvent.change(relationSelect, { target: { value: '__custom__' } });

    const fromInput = screen.getByLabelText('Etiqueta en Martín');
    const toInput = screen.getByLabelText('Etiqueta inversa (opcional)');
    fireEvent.change(fromInput, { target: { value: '  Padrino  ' } });
    fireEvent.change(toInput, { target: { value: '  Ahijado  ' } });

    fireEvent.click(screen.getByRole('button', { name: 'Crear vínculo' }));

    expect(onCreateEdge).toHaveBeenCalledTimes(1);
    expect(onCreateEdge).toHaveBeenCalledWith(
      contacts[0]!.id,
      contacts[2]!.id,
      'Padrino',
      'Ahijado',
    );
    expect(screen.queryByLabelText('Contacto')).toBeNull();
    expect(screen.getByRole('button', { name: '+ Nuevo' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  });

  it('closes and resets the selected target when switching selectedContact while the form is open', () => {
    const { contacts, allContactsById, rerender } = renderConnectionsTab();

    fireEvent.click(screen.getByRole('button', { name: '+ Nuevo' }));
    const contactSelect = screen.getByLabelText('Contacto') as HTMLSelectElement;
    fireEvent.change(contactSelect, { target: { value: contacts[1]!.id } });

    const nextContact = contacts[1]!;
    rerender(
      <ConnectionsTab
        fieldIdPrefix="verify-inspector"
        selectedContact={nextContact}
        fullName={`${nextContact.givenName} ${nextContact.familyName}`}
        allContacts={contacts}
        allContactsById={allContactsById}
        edges={[]}
        socialLinks={[]}
        isMobileLayout={false}
        onSelectContact={vi.fn()}
        onCreateEdge={vi.fn()}
        onDeleteEdge={vi.fn()}
        onEditEdge={vi.fn()}
        onRemoveSocialLink={vi.fn()}
        onOpenSocialImporter={vi.fn()}
      />,
    );

    expect(screen.queryByLabelText('Contacto')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '+ Nuevo' }));
    expect((screen.getByLabelText('Contacto') as HTMLSelectElement).value).toBe('');
  });

  it('keeps Agregar vínculo first and transfers focus in mobile layout', () => {
    const { container, contacts } = renderConnectionsTab({ isMobileLayout: true });

    const headings = Array.from(container.querySelectorAll('section h3')).map((heading) =>
      heading.textContent?.trim(),
    );
    expect(headings).toEqual([
      'Agregar vínculo',
      'Vínculos bidireccionales (0)',
      'Perfiles sociales (0)',
    ]);

    fireEvent.click(screen.getByRole('button', { name: '+ Nuevo' }));
    const contactSelect = screen.getByLabelText('Contacto') as HTMLSelectElement;
    const relationSelect = screen.getByLabelText('Tipo de vínculo') as HTMLSelectElement;
    contactSelect.focus();
    fireEvent.change(contactSelect, { target: { value: contacts[1]!.id } });
    expect(document.activeElement).toBe(relationSelect);
  });

  it('triggers UndoToast via Ctrl/Cmd+Z outside inputs and ignores editable targets', () => {
    const onUndo = vi.fn();
    const onDismiss = vi.fn();
    const toast: ToastNotice = {
      id: 7,
      message: 'Vínculo quitado.',
      undoLabel: 'Deshacer',
      onUndo,
    };

    render(
      <div>
        <input aria-label="Campo editable" />
        <UndoToast toast={toast} onDismiss={onDismiss} />
      </div>,
    );

    const editable = screen.getByLabelText('Campo editable');
    fireEvent.keyDown(editable, { key: 'z', ctrlKey: true });
    expect(onUndo).not.toHaveBeenCalled();
    expect(onDismiss).not.toHaveBeenCalled();

    fireEvent.keyDown(document, { key: 'z', metaKey: true });
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('positions toast-region and [popover].undo-toast at bottom-center on desktop and mobile CSS', async () => {
    const fsModuleName = 'node:fs';
    const fsModule = (await import(/* @vite-ignore */ fsModuleName)) as {
      readFileSync: (filePath: string, encoding: 'utf8') => string;
    };
    const dialogsCss = fsModule.readFileSync('src/styles/dialogs.css', 'utf8');
    const mobileCss = fsModule.readFileSync('src/styles/mobile.css', 'utf8');

    expect(dialogsCss).toMatch(/\.toast-region\s*\{[^}]*inset:\s*auto 0 64px 0;[^}]*justify-content:\s*center;/s);
    expect(dialogsCss).toMatch(
      /\[popover\]\.undo-toast\s*\{[^}]*inset:\s*auto 0 64px 0;[^}]*margin:\s*0 auto;[^}]*width:\s*fit-content;[^}]*max-width:\s*min\(400px,\s*calc\(100vw - 24px\)\);/s,
    );
    expect(mobileCss).toMatch(
      /\.toast-region\s*\{[^}]*inset:\s*auto 0 calc\(72px \+ env\(safe-area-inset-bottom,\s*0px\)\) 0;/s,
    );
    expect(mobileCss).toMatch(
      /\[popover\]\.undo-toast\s*\{[^}]*inset:\s*auto 0 calc\(72px \+ env\(safe-area-inset-bottom,\s*0px\)\) 0;[^}]*max-width:\s*min\(400px,\s*calc\(100vw - 24px\)\);/s,
    );
  });
});
