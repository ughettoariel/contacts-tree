import { useId, type FormEvent } from 'react';
import { CloudAccountCard, type CloudGraphController } from '../auth';

interface AccountConnectViewProps {
  cloud: CloudGraphController;
  googleClientId: string;
  isConnectingGoogle: boolean;
  onGoogleClientIdChange: (value: string) => void;
  onConnectGoogle: (event: FormEvent<HTMLFormElement>) => void;
  onTriggerVCardImport: () => void;
}

export function AccountConnectView({
  cloud,
  googleClientId,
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
            Iniciá sesión con Google en Firebase Spark para guardar tu grafo privado, conectá Google
            Contacts o importá un archivo Apple vCard (<code>.vcf</code>) con tus contactos reales.
          </p>
        </div>

        <CloudAccountCard cloud={cloud} />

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

            <form className="connect-form" onSubmit={onConnectGoogle}>
              <label htmlFor={googleClientInputId} className="field-label">
                Google OAuth Client ID
              </label>
              <p id={googleHintId} className="field-hint">
                El token de acceso queda solo en memoria y nunca se guarda en{' '}
                <code>localStorage</code>. También podés definir <code>VITE_GOOGLE_CLIENT_ID</code>{' '}
                en tu entorno.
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
                spellCheck={false}
                placeholder="1234567890-xxxx.apps.googleusercontent.com"
              />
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
      </div>
    </main>
  );
}
