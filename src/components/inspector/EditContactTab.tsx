import { useEffect, useState, type FormEvent } from 'react';
import type { Contact, ContactGender } from '../../core';

interface ContactDraft {
  givenName: string;
  familyName: string;
  nickname: string;
  gender: ContactGender | '';
  organizationName: string;
  jobTitle: string;
  birthday: string;
  phone: string;
  email: string;
  notes: string;
}

const GENDER_OPTIONS: ReadonlyArray<{ value: ContactGender; label: string }> = [
  { value: 'male', label: 'Masculino' },
  { value: 'female', label: 'Femenino' },
  { value: 'neutral', label: 'Sin especificar' },
];

interface EditContactTabProps {
  fieldIdPrefix: string;
  selectedContact: Contact;
  onUpdateContact: (contactId: string, updated: Contact) => void;
  onDirtyChange?: (isDirty: boolean) => void;
}

function createDraftFromContact(contact: Contact): ContactDraft {
  return {
    givenName: contact.givenName,
    familyName: contact.familyName,
    nickname: contact.nickname,
    gender: contact.gender ?? '',
    organizationName: contact.organizationName,
    jobTitle: contact.jobTitle,
    birthday: contact.birthday,
    phone: contact.phones[0]?.value ?? '',
    email: contact.emails[0]?.value ?? '',
    notes: contact.notes,
  };
}

export function EditContactTab({
  fieldIdPrefix,
  selectedContact,
  onUpdateContact,
  onDirtyChange,
}: EditContactTabProps) {
  const [draft, setDraft] = useState<ContactDraft>(() => createDraftFromContact(selectedContact));

  const selectedId = selectedContact.id;
  const selectedGivenName = selectedContact.givenName;
  const selectedFamilyName = selectedContact.familyName;
  const selectedNickname = selectedContact.nickname;
  const selectedGender = selectedContact.gender ?? '';
  const selectedOrganizationName = selectedContact.organizationName;
  const selectedJobTitle = selectedContact.jobTitle;
  const selectedBirthday = selectedContact.birthday;
  const selectedPrimaryPhone = selectedContact.phones[0]?.value ?? '';
  const selectedPrimaryEmail = selectedContact.emails[0]?.value ?? '';
  const selectedNotes = selectedContact.notes;

  useEffect(() => {
    setDraft({
      givenName: selectedGivenName,
      familyName: selectedFamilyName,
      nickname: selectedNickname,
      gender: selectedGender,
      organizationName: selectedOrganizationName,
      jobTitle: selectedJobTitle,
      birthday: selectedBirthday,
      phone: selectedPrimaryPhone,
      email: selectedPrimaryEmail,
      notes: selectedNotes,
    });
  }, [
    selectedId,
    selectedGivenName,
    selectedFamilyName,
    selectedNickname,
    selectedGender,
    selectedOrganizationName,
    selectedJobTitle,
    selectedBirthday,
    selectedPrimaryPhone,
    selectedPrimaryEmail,
    selectedNotes,
  ]);

  const isDirty =
    draft.givenName !== selectedGivenName ||
    draft.familyName !== selectedFamilyName ||
    draft.nickname !== selectedNickname ||
    draft.gender !== selectedGender ||
    draft.organizationName !== selectedOrganizationName ||
    draft.jobTitle !== selectedJobTitle ||
    draft.birthday !== selectedBirthday ||
    draft.phone !== selectedPrimaryPhone ||
    draft.email !== selectedPrimaryEmail ||
    draft.notes !== selectedNotes;

  useEffect(() => {
    onDirtyChange?.(isDirty);
    return () => {
      onDirtyChange?.(false);
    };
  }, [isDirty, onDirtyChange]);

  const extraPhonesCount = Math.max(0, selectedContact.phones.length - 1);
  const extraEmailsCount = Math.max(0, selectedContact.emails.length - 1);

  function handleEditSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedPhone = draft.phone.trim();
    const trimmedEmail = draft.email.trim();
    const nextPhones = trimmedPhone
      ? [
          { label: selectedContact.phones[0]?.label || 'mobile', value: trimmedPhone },
          ...selectedContact.phones.slice(1),
        ]
      : selectedContact.phones.slice(1);
    const nextEmails = trimmedEmail
      ? [
          { label: selectedContact.emails[0]?.label || 'home', value: trimmedEmail },
          ...selectedContact.emails.slice(1),
        ]
      : selectedContact.emails.slice(1);

    const updatedContact: Contact = {
      ...selectedContact,
      givenName: draft.givenName.trim(),
      familyName: draft.familyName.trim(),
      nickname: draft.nickname.trim(),
      organizationName: draft.organizationName.trim(),
      jobTitle: draft.jobTitle.trim(),
      birthday: draft.birthday.trim(),
      phones: nextPhones,
      emails: nextEmails,
      notes: draft.notes.trim(),
    };
    if (draft.gender) {
      updatedContact.gender = draft.gender;
    } else {
      delete updatedContact.gender;
    }

    onUpdateContact(selectedContact.id, updatedContact);
  }

  return (
    <div className="inspector-panel-body">
      <form className="inspector-form" onSubmit={handleEditSubmit}>
        <div className="form-grid-two">
          <div className="form-field">
            <label htmlFor={`${fieldIdPrefix}-given`} className="field-label">
              Nombre
            </label>
            <input
              id={`${fieldIdPrefix}-given`}
              type="text"
              autoComplete="given-name"
              className="field-input"
              value={draft.givenName}
              onChange={(event) =>
                setDraft((current) => ({ ...current, givenName: event.target.value }))
              }
            />
          </div>
          <div className="form-field">
            <label htmlFor={`${fieldIdPrefix}-family`} className="field-label">
              Apellido
            </label>
            <input
              id={`${fieldIdPrefix}-family`}
              type="text"
              autoComplete="family-name"
              className="field-input"
              value={draft.familyName}
              onChange={(event) =>
                setDraft((current) => ({ ...current, familyName: event.target.value }))
              }
            />
          </div>
        </div>

        <div className="form-field">
          <label htmlFor={`${fieldIdPrefix}-nickname`} className="field-label">
            Apodo
          </label>
          <input
            id={`${fieldIdPrefix}-nickname`}
            type="text"
            autoComplete="nickname"
            className="field-input"
            value={draft.nickname}
            onChange={(event) =>
              setDraft((current) => ({ ...current, nickname: event.target.value }))
            }
          />
        </div>

        <fieldset className="gender-fieldset">
          <legend className="field-label">Género</legend>
          <div className="gender-options-grid">
            {GENDER_OPTIONS.map((option) => {
              const optionId = `${fieldIdPrefix}-gender-${option.value}`;
              return (
                <div key={option.value} className="gender-option-chip">
                  <input
                    id={optionId}
                    type="radio"
                    name={`${fieldIdPrefix}-gender`}
                    value={option.value}
                    checked={draft.gender === option.value}
                    onChange={() =>
                      setDraft((current) => ({ ...current, gender: option.value }))
                    }
                  />
                  <label htmlFor={optionId}>{option.label}</label>
                </div>
              );
            })}
          </div>
        </fieldset>

        <div className="form-field">
          <label htmlFor={`${fieldIdPrefix}-org`} className="field-label">
            Empresa u organización
          </label>
          <input
            id={`${fieldIdPrefix}-org`}
            type="text"
            autoComplete="organization"
            className="field-input"
            value={draft.organizationName}
            onChange={(event) =>
              setDraft((current) => ({ ...current, organizationName: event.target.value }))
            }
          />
        </div>

        <div className="form-field">
          <label htmlFor={`${fieldIdPrefix}-title`} className="field-label">
            Cargo
          </label>
          <input
            id={`${fieldIdPrefix}-title`}
            type="text"
            autoComplete="organization-title"
            className="field-input"
            value={draft.jobTitle}
            onChange={(event) =>
              setDraft((current) => ({ ...current, jobTitle: event.target.value }))
            }
          />
        </div>

        <div className="form-field">
          <label htmlFor={`${fieldIdPrefix}-phone`} className="field-label">
            Teléfono
          </label>
          <input
            id={`${fieldIdPrefix}-phone`}
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            className="field-input"
            value={draft.phone}
            onChange={(event) =>
              setDraft((current) => ({ ...current, phone: event.target.value }))
            }
          />
          {extraPhonesCount > 0 ? (
            <p className="field-hint">
              +{extraPhonesCount}{' '}
              {extraPhonesCount === 1 ? 'teléfono adicional' : 'teléfonos adicionales'} (se
              conservan al guardar).
            </p>
          ) : null}
        </div>

        <div className="form-field">
          <label htmlFor={`${fieldIdPrefix}-email`} className="field-label">
            Correo
          </label>
          <input
            id={`${fieldIdPrefix}-email`}
            type="email"
            inputMode="email"
            autoComplete="email"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            className="field-input"
            value={draft.email}
            onChange={(event) =>
              setDraft((current) => ({ ...current, email: event.target.value }))
            }
          />
          {extraEmailsCount > 0 ? (
            <p className="field-hint">
              +{extraEmailsCount}{' '}
              {extraEmailsCount === 1 ? 'correo adicional' : 'correos adicionales'} (se conservan al
              guardar).
            </p>
          ) : null}
        </div>

        <div className="form-field">
          <label htmlFor={`${fieldIdPrefix}-birthday`} className="field-label">
            Cumpleaños
          </label>
          <input
            id={`${fieldIdPrefix}-birthday`}
            type="date"
            autoComplete="bday"
            className="field-input"
            value={draft.birthday}
            onChange={(event) =>
              setDraft((current) => ({ ...current, birthday: event.target.value }))
            }
          />
        </div>

        <div className="form-field">
          <label htmlFor={`${fieldIdPrefix}-notes`} className="field-label">
            Notas
          </label>
          <textarea
            id={`${fieldIdPrefix}-notes`}
            rows={3}
            className="field-input field-textarea"
            value={draft.notes}
            onChange={(event) =>
              setDraft((current) => ({ ...current, notes: event.target.value }))
            }
          />
        </div>

        <div className="form-actions-row">
          <button type="submit" className="btn btn-primary" disabled={!isDirty}>
            Guardar cambios
          </button>
          <button
            type="button"
            className="btn"
            disabled={!isDirty}
            onClick={() => setDraft(createDraftFromContact(selectedContact))}
          >
            Restaurar
          </button>
        </div>
      </form>
    </div>
  );
}
