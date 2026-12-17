import {
  hasZipMagicBytes,
  MAX_EXPORT_FILE_BYTES,
  parseSingleTextExport,
  UTF8_DECODER,
} from './textExportParsers';
import type { SocialExportParseResult } from './types';
import { parseSocialExportZipBytes } from './zipExportParser';

export { parseSocialExportFile } from './exportFileLoader';
export {
  decodeMetaMojibake,
  MAX_EXPORT_FILE_BYTES,
  MAX_EXTRACTED_ENTRIES,
  MAX_EXTRACTED_ENTRY_BYTES,
  MAX_SOCIAL_EXPORT_PROFILES,
  MAX_TOTAL_EXTRACTED_BYTES,
  parseFacebookFriendsJson,
  parseInstagramFollowingJson,
  parseLinkedInConnectionsCsv,
  parseXFollowingJs,
} from './textExportParsers';

export function parseSocialExportBytes(
  fileName: string,
  bytes: Uint8Array,
): SocialExportParseResult {
  if (bytes.byteLength === 0) {
    return {
      profiles: [],
      warnings: [`El archivo ${fileName} está vacío.`],
      detectedPlatforms: [],
    };
  }
  if (bytes.byteLength > MAX_EXPORT_FILE_BYTES) {
    return {
      profiles: [],
      warnings: [
        `${fileName} supera el límite seguro de ${Math.round(MAX_EXPORT_FILE_BYTES / (1024 * 1024))} MB.`,
      ],
      detectedPlatforms: [],
    };
  }

  const lowerName = fileName.toLowerCase();
  if (lowerName.endsWith('.zip') || hasZipMagicBytes(bytes)) {
    return parseSocialExportZipBytes(fileName, bytes);
  }

  const rawText = UTF8_DECODER.decode(bytes);
  return parseSingleTextExport(fileName, rawText);
}
