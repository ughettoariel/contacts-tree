import type { CloudGraphController } from './useCloudGraph';

interface CloudAccountCardProps {
  cloud: CloudGraphController;
}

export function CloudAccountCard({ cloud }: CloudAccountCardProps) {
  const isBusy = cloud.syncState === 'signing-in' || cloud.syncState === 'loading';

  return (
    <section className="connect-card connect-card-cloud" aria-labelledby="firebase-cloud-heading">
      <div className="cloud-card-header">
        <div>
          <h3 id="firebase-cloud-heading" className="connect-card-title">
            Cuenta en la nube (Firebase Spark)
          </h3>
          <p className="muted-text">
            Guardá tu árbol de contactos, posiciones, relaciones bidireccionales y enlaces
            verificados en Firestore bajo tu usuario privado (<code>users/&#123;uid&#125;</code>).
          </p>
        </div>
        {cloud.user ? (
          <span className="source-pill cloud-pill-connected">Sincronización activa</span>
        ) : null}
      </div>

      {cloud.isResolvingConfig ? (
        <div className="cloud-signed-out">
          <p className="field-hint">Cargando configuración de Firebase…</p>
        </div>
      ) : !cloud.isConfigured ? (
        <div className="config-guide">
          <div className="config-guide-header">
            <p className="config-guide-title">Configuración de Firebase pendiente</p>
            <p className="field-hint">
              Copiá <code>.env.example</code> a <code>.env.local</code> y completá las variables
              para activar Firebase Spark ($0, sin tarjeta):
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
      ) : cloud.user ? (
        <div className="cloud-signed-in">
          <div className="cloud-user-meta">
            <p className="cloud-user-name">
              Sesión iniciada como{' '}
              <strong>{cloud.user.displayName || cloud.user.email || cloud.user.uid}</strong>
            </p>
            <p className="muted-text">
              {cloud.syncState === 'loading'
                ? 'Cargando tu grafo en Firestore…'
                : cloud.syncState === 'saving'
                  ? 'Guardando cambios en Firestore…'
                  : 'Tu documento privado en Firestore está listo. Importá tus contactos reales abajo para guardarlos en la nube.'}
            </p>
          </div>
          <button
            type="button"
            className="btn"
            onClick={() => {
              void cloud.signOut();
            }}
          >
            Cerrar sesión
          </button>
        </div>
      ) : (
        <div className="cloud-signed-out">
          <p className="field-hint">
            Tus datos quedan aislados en tu cuenta y nunca se cargan contactos ficticios ni modo
            demo.
          </p>
          <button
            type="button"
            className="btn btn-primary"
            disabled={isBusy}
            onClick={() => {
              void cloud.signInWithGoogle();
            }}
          >
            {cloud.syncState === 'signing-in'
              ? 'Iniciando sesión…'
              : cloud.syncState === 'loading'
                ? 'Cargando grafo…'
                : 'Iniciar sesión con Google'}
          </button>
        </div>
      )}
    </section>
  );
}
