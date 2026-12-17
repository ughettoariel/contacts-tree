import { useMemo, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import type { SocialPlatform } from '../../adapters';
import { parseSocialExportFile } from '../../social/exportFileLoader';
import type { ParsedSocialProfile } from '../../social/types';
import { getSocialPlatformLabel } from '../../social/urlSafety';

interface SocialExportDropzoneProps {
  parsedProfiles: readonly ParsedSocialProfile[];
  onAddParsedProfiles: (profiles: ParsedSocialProfile[]) => void;
  onClearParsedProfiles: () => void;
}

export function SocialExportDropzone({
  parsedProfiles,
  onAddParsedProfiles,
  onClearParsedProfiles,
}: SocialExportDropzoneProps) {
  const [isDragActive, setIsDragActive] = useState(false);
  const [isParsingFiles, setIsParsingFiles] = useState(false);
  const [parseWarnings, setParseWarnings] = useState<string[]>([]);
  const [parseSummary, setParseSummary] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const detectedPlatformSummary = useMemo(() => {
    const counts = new Map<SocialPlatform, number>();
    for (const profile of parsedProfiles) {
      counts.set(profile.platform, (counts.get(profile.platform) ?? 0) + 1);
    }
    return Array.from(counts.entries()).map(
      ([platform, count]) => `${getSocialPlatformLabel(platform)} (${count})`,
    );
  }, [parsedProfiles]);

  async function processExportFiles(fileList: FileList | File[]) {
    const files = Array.from(fileList);
    if (files.length === 0) {
      return;
    }

    setIsParsingFiles(true);
    setParseWarnings([]);
    setParseSummary('');

    const extractedProfiles: ParsedSocialProfile[] = [];
    const warnings: string[] = [];
    const platforms = new Set<SocialPlatform>();

    try {
      for (const file of files) {
        const result = await parseSocialExportFile(file);
        extractedProfiles.push(...result.profiles);
        warnings.push(...result.warnings);
        for (const platform of result.detectedPlatforms) {
          platforms.add(platform);
        }
      }

      if (extractedProfiles.length > 0) {
        onAddParsedProfiles(extractedProfiles);
        const platformNames = Array.from(platforms).map(getSocialPlatformLabel).join(', ');
        setParseSummary(
          `Se procesaron ${extractedProfiles.length} perfiles localmente (${platformNames}).`,
        );
      } else if (warnings.length === 0) {
        warnings.push('No se encontraron perfiles válidos en los archivos seleccionados.');
      }

      setParseWarnings(warnings);
    } finally {
      setIsParsingFiles(false);
    }
  }

  function handleFileInputChange(event: ChangeEvent<HTMLInputElement>) {
    const files = event.target.files;
    if (files && files.length > 0) {
      void processExportFiles(files);
    }
    event.target.value = '';
  }

  function handleDropFiles(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setIsDragActive(false);
    if (event.dataTransfer.files && event.dataTransfer.files.length > 0) {
      void processExportFiles(event.dataTransfer.files);
    }
  }

  return (
    <>
      <input
        ref={fileInputRef}
        type="file"
        accept=".zip,.json,.csv,.js,application/zip,application/json,text/csv,text/javascript"
        multiple
        className="visually-hidden"
        aria-label="Seleccionar archivos de exportación social"
        onChange={handleFileInputChange}
      />

      <div
        className={`social-dropzone ${isDragActive ? 'is-drag-active' : ''}`}
        onDragOver={(event) => {
          event.preventDefault();
          setIsDragActive(true);
        }}
        onDragLeave={() => setIsDragActive(false)}
        onDrop={handleDropFiles}
      >
        <div className="social-dropzone-copy">
          <p className="subsection-heading">Procesamiento 100 % local en tu navegador</p>
          <p className="muted-text">
            Soltá o elegí archivos oficiales de Instagram (<code>following.json</code>), Facebook (
            <code>friends.json</code>), LinkedIn (<code>Connections.csv</code>), X (
            <code>following.js</code>) o el archivo <code>.zip</code> completo. Los datos nunca
            salen de tu dispositivo.
          </p>
        </div>
        <div className="social-dropzone-actions">
          <button
            type="button"
            className="btn btn-primary"
            disabled={isParsingFiles}
            onClick={() => fileInputRef.current?.click()}
          >
            {isParsingFiles ? 'Analizando archivos…' : 'Elegir archivos de exportación'}
          </button>
          {parsedProfiles.length > 0 ? (
            <button
              type="button"
              className="btn"
              onClick={() => {
                onClearParsedProfiles();
                setParseSummary('');
                setParseWarnings([]);
              }}
            >
              Limpiar lista cargada
            </button>
          ) : null}
        </div>
      </div>

      {parseSummary ? (
        <p className="social-notice social-notice-success" role="status">
          {parseSummary}
        </p>
      ) : null}

      {detectedPlatformSummary.length > 0 ? (
        <div className="social-parsed-summary">
          <span className="muted-text">
            Perfiles cargados en memoria: {detectedPlatformSummary.join(' · ')}
          </span>
        </div>
      ) : null}

      {parseWarnings.length > 0 ? (
        <ul className="social-warnings" role="alert">
          {parseWarnings.map((warning, index) => (
            <li key={`${warning}-${index}`}>{warning}</li>
          ))}
        </ul>
      ) : null}
    </>
  );
}
