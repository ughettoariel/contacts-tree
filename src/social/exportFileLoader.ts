import {
  hasZipMagicBytes,
  MAX_EXPORT_FILE_BYTES,
  parseSingleTextExport,
  UTF8_DECODER,
} from './textExportParsers';
import type { SocialExportParseResult } from './types';

export async function parseSocialExportFile(file: File): Promise<SocialExportParseResult> {
  if (file.size > MAX_EXPORT_FILE_BYTES) {
    return {
      profiles: [],
      warnings: [
        `${file.name} supera el límite seguro de ${Math.round(MAX_EXPORT_FILE_BYTES / (1024 * 1024))} MB.`,
      ],
      detectedPlatforms: [],
    };
  }

  let bytes: Uint8Array;
  if (typeof file.arrayBuffer === 'function') {
    const buffer = await file.arrayBuffer();
    bytes = new Uint8Array(buffer);
  } else {
    const text = await file.text();
    bytes = new TextEncoder().encode(text);
  }

  if (bytes.byteLength === 0) {
    return {
      profiles: [],
      warnings: [`El archivo ${file.name} está vacío.`],
      detectedPlatforms: [],
    };
  }
  if (bytes.byteLength > MAX_EXPORT_FILE_BYTES) {
    return {
      profiles: [],
      warnings: [
        `${file.name} supera el límite seguro de ${Math.round(MAX_EXPORT_FILE_BYTES / (1024 * 1024))} MB.`,
      ],
      detectedPlatforms: [],
    };
  }

  const lowerName = file.name.toLowerCase();
  if (lowerName.endsWith('.zip') || hasZipMagicBytes(bytes)) {
    const { parseSocialExportZipBytes } = await import('./zipExportParser');
    return parseSocialExportZipBytes(file.name, bytes);
  }

  const rawText = UTF8_DECODER.decode(bytes);
  return parseSingleTextExport(file.name, rawText);
}
