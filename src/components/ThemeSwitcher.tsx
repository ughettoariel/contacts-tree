import { useId } from 'react';
import {
  cycleThemePreference,
  type ResolvedTheme,
  type ThemePreference,
} from '../theme/themePreference';

const THEME_LABELS: Record<ThemePreference, string> = {
  system: 'Sistema',
  light: 'Claro',
  dark: 'Oscuro',
};

const RESOLVED_LABELS: Record<ResolvedTheme, string> = {
  light: 'claro',
  dark: 'oscuro',
};

function ThemeIcon({ preference }: { preference: ThemePreference }) {
  if (preference === 'dark') {
    return (
      <svg
        viewBox="0 0 24 24"
        width="16"
        height="16"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
      </svg>
    );
  }
  if (preference === 'light') {
    return (
      <svg
        viewBox="0 0 24 24"
        width="16"
        height="16"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2" />
        <path d="M12 20v2" />
        <path d="m4.93 4.93 1.41 1.41" />
        <path d="m17.66 17.66 1.41 1.41" />
        <path d="M2 12h2" />
        <path d="M20 12h2" />
        <path d="m6.34 17.66-1.41 1.41" />
        <path d="m19.07 4.93-1.41 1.41" />
      </svg>
    );
  }
  return (
    <svg
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="2" y="3" width="20" height="14" rx="2" />
      <path d="M8 21h8" />
      <path d="M12 17v4" />
    </svg>
  );
}

interface ThemeCycleButtonProps {
  preference: ThemePreference;
  resolvedTheme: ResolvedTheme;
  onCycle: () => void;
  showLabel?: boolean;
}

export function ThemeCycleButton({
  preference,
  resolvedTheme,
  onCycle,
  showLabel = false,
}: ThemeCycleButtonProps) {
  const nextPreference = cycleThemePreference(preference);
  const currentDescription =
    preference === 'system'
      ? `Sistema (${RESOLVED_LABELS[resolvedTheme]})`
      : THEME_LABELS[preference];
  const label = `Tema: ${currentDescription}. Cambiar a ${THEME_LABELS[nextPreference]}`;

  return (
    <button
      type="button"
      className="btn btn-quiet theme-switcher-btn"
      aria-label={label}
      title={label}
      onClick={onCycle}
    >
      <ThemeIcon preference={preference} />
      {showLabel ? <span className="theme-switcher-label">{THEME_LABELS[preference]}</span> : null}
    </button>
  );
}

interface ThemeSegmentedControlProps {
  preference: ThemePreference;
  resolvedTheme: ResolvedTheme;
  onChange: (next: ThemePreference) => void;
  fullWidth?: boolean;
}

export function ThemeSegmentedControl({
  preference,
  resolvedTheme,
  onChange,
  fullWidth = false,
}: ThemeSegmentedControlProps) {
  const groupName = useId();
  const options: readonly ThemePreference[] = ['system', 'light', 'dark'];

  return (
    <fieldset
      className={`theme-switcher-fieldset ${fullWidth ? 'segmented-three' : ''}`}
      aria-label="Tema de la interfaz"
    >
      <legend className="visually-hidden">Tema de la interfaz</legend>
      {options.map((option) => {
        const optionTitle =
          option === 'system'
            ? `Sistema (actualmente ${RESOLVED_LABELS[resolvedTheme]})`
            : THEME_LABELS[option];
        return (
          <label key={option} className="segmented-option" title={optionTitle}>
            <input
              type="radio"
              name={groupName}
              value={option}
              checked={preference === option}
              onChange={() => onChange(option)}
            />
            <span>
              <ThemeIcon preference={option} />
              {THEME_LABELS[option]}
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}
