import { useId, type FormEvent } from 'react';
import type { CloudGraphController } from '../auth';
import { readConfiguredGoogleClientId } from '../hooks/useGoogleContactsSync';
import type { ResolvedTheme, ThemePreference } from '../theme/themePreference';
import { ThemeSegmentedControl } from './ThemeSwitcher';

interface AccountConnectViewProps {
  cloud: CloudGraphController;
  googleClientId: string;
  isGoogleClientIdConfigured?: boolean;
  isConnectingGoogle: boolean;
  themePreference?: ThemePreference;
  resolvedTheme?: ResolvedTheme;
  onThemePreferenceChange?: (next: ThemePreference) => void;
  onGoogleClientIdChange: (value: string) => void;
  onConnectGoogle: (event: FormEvent<HTMLFormElement>) => void;
  onTriggerVCardImport: () => void;
}

export function AccountConnectView({
  cloud,
  googleClientId,
  isGoogleClientIdConfigured = readConfiguredGoogleClientId().length > 0,
  isConnectingGoogle,
  themePreference = 'system',
  resolvedTheme = 'light',
  onThemePreferenceChange,
  onGoogleClientIdChange,
  onConnectGoogle,
  onTriggerVCardImport,
}: AccountConnectViewProps) {
  const googleClientInputId = useId();
  const googleHintId = useId();
  const isGoogleBusy =
    isConnectingGoogle || cloud.syncState === 'signing-in' || cloud.syncState === 'loading';
  const showLocalClientIdInput =
    !cloud.isResolvingConfig && !cloud.isConfigured && !isGoogleClientIdConfigured;

  return (
    <main id="contenido-principal" tabIndex={-1} className="connect-stage">
      <div className="connect-shell">
        <div className="connect-intro">
          <div className="connect-intro-copy">
            <h2 className="connect-heading">Conectá tus cuentas</h2>
            <p className="connect-copy">
              Iniciá sesión con Google para sincronizar tus contactos y guardar tu mapa privado, o
              importá un archivo Apple vCard (<code>.vcf</code>).
            </p>
          </div>
          {onThemePreferenceChange ? (
            <ThemeSegmentedControl
              preference={themePreference}
              resolvedTheme={resolvedTheme}
              onChange={onThemePreferenceChange}
            />
          ) : null}
        </div>

        <div className="connect-grid">
          <article className="connect-card connect-card-google">
            <div className="cloud-card-header">
              <div>
                <h3 className="connect-card-title">Cuenta de Google</h3>
                <p className="muted-text">
                  Sincronizá tus contactos de Google, archivá fotos recortadas en tu Google Drive y
                  guardá tu mapa de vínculos en tu cuenta privada.
                </p>
              </div>
              {cloud.user ? (
                <span className="source-pill cloud-pill-connected">Cuenta conectada</span>
              ) : null}
            </div>

            {cloud.isResolvingConfig ? (
              <div className="connect-card-actions">
                <p className="field-hint">Cargando acceso con Google…</p>
                <button type="button" className="btn btn-primary btn-full" disabled>
                  Cargando…
                </button>
              </div>
            ) : cloud.isConfigured && cloud.user ? (
              <div className="cloud-signed-in">
                <div className="cloud-user-meta">
                  <p className="cloud-user-name">
                    Sesión iniciada como{' '}
                    <strong>{cloud.user.displayName || cloud.user.email || cloud.user.uid}</strong>
                  </p>
                  <p className="field-hint">
                    {cloud.syncState === 'loading'
                      ? 'Cargando tu mapa guardado…'
                      : cloud.syncState === 'saving'
                        ? 'Guardando cambios en tu cuenta…'
                        : 'Tu cuenta está lista. Sincronizá tus contactos de Google o importá un archivo .vcf.'}
                  </p>
                </div>
                <form className="connect-signed-in-actions" onSubmit={onConnectGoogle}>
                  <button type="submit" className="btn btn-primary" disabled={isGoogleBusy}>
                    {isGoogleBusy ? 'Sincronizando…' : 'Sincronizar Google Contacts'}
                  </button>
                  <button
                    type="button"
                    className="btn"
                    disabled={isGoogleBusy}
                    onClick={() => {
                      void cloud.signOut();
                    }}
                  >
                    Cerrar sesión
                  </button>
                </form>
              </div>
            ) : (
              <form
                className={
                  showLocalClientIdInput ? 'connect-form' : 'connect-form connect-form-compact'
                }
                onSubmit={onConnectGoogle}
              >
                {showLocalClientIdInput ? (
                  <>
                    <label htmlFor={googleClientInputId} className="field-label">
                      Google OAuth Client ID
                    </label>
                    <p id={googleHintId} className="field-hint">
                      Modo local sin respaldo en la nube. También podés definir{' '}
                      <code>VITE_GOOGLE_CLIENT_ID</code>.
                    </p>
                    <input
                      id={googleClientInputId}
                      type="text"
                      className="field-input"
                      value={googleClientId}
                      onChange={(event) => onGoogleClientIdChange(event.target.value)}
                      aria-describedby={googleHintId}
                      autoCorrect="off"
                      autoCapitalize="none"
                      enterKeyHint="go"
                      spellCheck={false}
                      placeholder="1234567890-xxxx.apps.googleusercontent.com"
                    />
                  </>
                ) : null}
                <button
                  type="submit"
                  className="btn btn-primary btn-full"
                  disabled={isGoogleBusy}
                >
                  {isGoogleBusy ? 'Conectando…' : 'Continuar con Google'}
                </button>
              </form>
            )}

            {!cloud.isResolvingConfig && !cloud.isConfigured && cloud.missingEnvKeys.length > 0 ? (
              <div className="config-guide">
                <div className="config-guide-header">
                  <p className="config-guide-title">Modo local: respaldo en la nube desactivado</p>
                  <p className="field-hint">
                    Copiá <code>.env.example</code> a <code>.env.local</code> y completá estas
                    variables para habilitar el inicio de sesión unificado y el guardado en la nube:
                  </p>
                </div>
                <ul className="config-keys-list" role="list">
                  {cloud.missingEnvKeys.map((envKey) => (
                    <li key={envKey}>
                      <code>{envKey}</code>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </article>

          <article className="connect-card">
            <h3 className="connect-card-title">Apple Contacts / iCloud (.vcf)</h3>
            <p className="muted-text">
              Importá tu exportación <code>.vcf</code> de iCloud o la app Contactos de macOS e iOS
              conservando vínculos y etiquetas personalizadas.
            </p>
            <div className="connect-card-actions">
              <button type="button" className="btn btn-full" onClick={onTriggerVCardImport}>
                Importar archivo .vcf
              </button>
            </div>
          </article>
        </div>
      </div>
    </main>
  );
}
