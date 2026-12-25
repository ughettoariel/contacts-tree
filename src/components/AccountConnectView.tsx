import { useId, type FormEvent } from 'react';
import { CloudAccountCard, type CloudGraphController } from '../auth';
import { readConfiguredGoogleClientId } from '../hooks/useGoogleContactsSync';

interface AccountConnectViewProps {
  cloud: CloudGraphController;
  googleClientId: string;
  isGoogleClientIdConfigured?: boolean;
  isConnectingGoogle: boolean;
  onGoogleClientIdChange: (value: string) => void;
  onConnectGoogle: (event: FormEvent<HTMLFormElement>) => void;
  onTriggerVCardImport: () => void;
}

export function AccountConnectView({
  cloud,
  googleClientId,
  isGoogleClientIdConfigured = readConfiguredGoogleClientId().length > 0,
  isConnectingGoogle,
  onGoogleClientIdChange,
  onConnectGoogle,
  onTriggerVCardImport,
}: AccountConnectViewProps) {
  const googleClientInputId = useId();
  const googleHintId = useId();

  return (
    <main id="contenido-principal" tabIndex={-1} className="connect-stage">
      <div className="connect-shell">
        <div className="connect-intro">
          <h2 className="connect-heading">Conectá tus cuentas</h2>
          <p className="connect-copy">
            Conectá Google Contacts, importá un archivo Apple vCard (<code>.vcf</code>) o iniciá
            sesión con Google en Firebase Spark para guardar tu grafo privado.
          </p>
        </div>

        <div className="connect-grid">
          <section className="connect-card" aria-labelledby="google-connect-heading">
            <h3 id="google-connect-heading" className="connect-card-title">
              Google Contacts y Drive
            </h3>
            <p className="muted-text">
              Iniciá sesión con Google People API y Google Drive (<code>drive.file</code>) para
              sincronizar vínculos bidireccionales y archivar fotos recortadas a 512×512 JPEG en tu
              propia cuenta.
            </p>

            <form
              className={
                isGoogleClientIdConfigured ? 'connect-form connect-form-compact' : 'connect-form'
              }
              onSubmit={onConnectGoogle}
            >
              {!isGoogleClientIdConfigured ? (
                <>
                  <label htmlFor={googleClientInputId} className="field-label">
                    Google OAuth Client ID
                  </label>
                  <p id={googleHintId} className="field-hint">
                    El token queda solo en memoria y nunca en <code>localStorage</code>. También
                    podés definir <code>VITE_GOOGLE_CLIENT_ID</code>.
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
                disabled={isConnectingGoogle}
              >
                {isConnectingGoogle ? 'Conectando…' : 'Conectar Google Contacts'}
              </button>
            </form>
          </section>

          <section className="connect-card" aria-labelledby="apple-connect-heading">
            <h3 id="apple-connect-heading" className="connect-card-title">
              Apple Contacts / iCloud (.vcf)
            </h3>
            <p className="muted-text">
              Importá tu exportación <code>.vcf</code> de iCloud o la app Contactos de macOS e iOS
              conservando <code>X-ABRELATEDNAMES</code> y etiquetas personalizadas.
            </p>
            <div className="connect-card-actions">
              <button type="button" className="btn btn-full" onClick={onTriggerVCardImport}>
                Importar archivo .vcf
              </button>
            </div>
          </section>
        </div>

        <CloudAccountCard cloud={cloud} />
      </div>
    </main>
  );
}
