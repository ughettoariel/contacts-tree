import { unzipSync } from 'fflate';
import type { SocialPlatform } from '../adapters';
import {
  deduplicateProfiles,
  getBaseFileName,
  MAX_EXTRACTED_ENTRIES,
  MAX_EXTRACTED_ENTRY_BYTES,
  MAX_TOTAL_EXTRACTED_BYTES,
  parseSingleTextExport,
  SUPPORTED_ZIP_BASENAMES,
  UTF8_DECODER,
} from './textExportParsers';
import type { ParsedSocialProfile, SocialExportParseResult } from './types';

export function parseSocialExportZipBytes(
  fileName: string,
  bytes: Uint8Array,
): SocialExportParseResult {
  const warnings: string[] = [];
  let matchedEntriesCount = 0;
  let declaredExtractedBytes = 0;

  let extracted: Record<string, Uint8Array>;
  try {
    extracted = unzipSync(bytes, {
      filter(entry) {
        const baseName = getBaseFileName(entry.name);
        if (!SUPPORTED_ZIP_BASENAMES.has(baseName)) {
          return false;
        }
        if (entry.originalSize > MAX_EXTRACTED_ENTRY_BYTES) {
          warnings.push(`Se omitió ${entry.name} porque supera el límite seguro de tamaño.`);
          return false;
        }
        if (
          matchedEntriesCount >= MAX_EXTRACTED_ENTRIES ||
          declaredExtractedBytes + entry.originalSize > MAX_TOTAL_EXTRACTED_BYTES
        ) {
          warnings.push(`Se alcanzó el límite de extracción segura dentro de ${fileName}.`);
          return false;
        }
        matchedEntriesCount += 1;
        declaredExtractedBytes += entry.originalSize;
        return true;
      },
    });
  } catch {
    return {
      profiles: [],
      warnings: [`No se pudo abrir el archivo ZIP ${fileName}. Verificá que no esté dañado.`],
      detectedPlatforms: [],
    };
  }

  const entryNames = Object.keys(extracted);
  if (entryNames.length === 0) {
    return {
      profiles: [],
      warnings:
        warnings.length > 0
          ? warnings
          : [
              `No se encontró following.json, friends.json, Connections.csv ni following.js dentro de ${fileName}.`,
            ],
      detectedPlatforms: [],
    };
  }

  const combinedProfiles: ParsedSocialProfile[] = [];
  const platformSet = new Set<SocialPlatform>();
  let actualExtractedBytes = 0;

  for (const entryPath of entryNames) {
    const entryBytes = extracted[entryPath];
    if (!entryBytes || entryBytes.byteLength > MAX_EXTRACTED_ENTRY_BYTES) {
      warnings.push(`Se omitió ${entryPath} por superar el tamaño máximo permitido.`);
      continue;
    }
    if (actualExtractedBytes + entryBytes.byteLength > MAX_TOTAL_EXTRACTED_BYTES) {
      warnings.push(`Se alcanzó el límite de extracción segura dentro de ${fileName}.`);
      break;
    }
    actualExtractedBytes += entryBytes.byteLength;
    const entryText = UTF8_DECODER.decode(entryBytes);
    const result = parseSingleTextExport(entryPath, entryText);
    combinedProfiles.push(...result.profiles);
    warnings.push(...result.warnings);
    for (const platform of result.detectedPlatforms) {
      platformSet.add(platform);
    }
  }

  return {
    profiles: deduplicateProfiles(combinedProfiles),
    warnings,
    detectedPlatforms: Array.from(platformSet),
  };
}
