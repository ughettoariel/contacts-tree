import { unzipSync } from 'fflate';
import type { SocialPlatform } from '../adapters';
import type { ParsedSocialProfile, SocialExportParseResult } from './types';
import { normalizeInstagramProfileUrl, sanitizeHttpsProfileUrl } from './urlSafety';

export const MAX_EXPORT_FILE_BYTES = 50 * 1024 * 1024;
export const MAX_EXTRACTED_ENTRY_BYTES = 20 * 1024 * 1024;
export const MAX_TOTAL_EXTRACTED_BYTES = 40 * 1024 * 1024;
export const MAX_EXTRACTED_ENTRIES = 12;

const UTF8_DECODER = new TextDecoder('utf-8', { fatal: false });
const STRICT_UTF8_DECODER = new TextDecoder('utf-8', { fatal: true });

const SUPPORTED_ZIP_BASENAMES = new Set([
  'following.json',
  'friends.json',
  'connections.csv',
  'following.js',
]);

/**
 * Meta privacy JSON exports encode UTF-8 byte sequences as Latin-1 code points
 * (for example "Mart\u00c3\u00adn" instead of "Martín"). Repair only when every
 * character sits in the 0x00-0xFF range and decodes cleanly as multi-byte UTF-8.
 */
export function decodeMetaMojibake(value: string): string {
  if (!value || !/[\u00c2-\u00f4]/.test(value)) {
    return value;
  }
  for (let index = 0; index < value.length; index += 1) {
    if (value.charCodeAt(index) > 0xff) {
      return value;
    }
  }
  const bytes = new Uint8Array(value.length);
  for (let index = 0; index < value.length; index += 1) {
    bytes[index] = value.charCodeAt(index);
  }
  try {
    return STRICT_UTF8_DECODER.decode(bytes);
  } catch {
    return value;
  }
}

function cleanHandle(raw: string): string {
  return decodeMetaMojibake(raw).trim().replace(/^@+/, '').trim();
}

function extractHandleFromInstagramUrl(safeUrl: string): string {
  if (!safeUrl) {
    return '';
  }
  try {
    const parsed = new URL(safeUrl);
    const segments = parsed.pathname
      .replace(/^\/_u\//i, '/')
      .split('/')
      .map((part) => part.trim())
      .filter(Boolean);
    return segments[0] ?? '';
  } catch {
    return '';
  }
}

function extractHandleFromLinkedInUrl(safeUrl: string): string {
  if (!safeUrl) {
    return '';
  }
  try {
    const parsed = new URL(safeUrl);
    const segments = parsed.pathname
      .split('/')
      .map((part) => part.trim())
      .filter(Boolean);
    const inIndex = segments.findIndex((segment) => segment.toLowerCase() === 'in');
    if (inIndex >= 0 && segments[inIndex + 1]) {
      return decodeURIComponent(segments[inIndex + 1]);
    }
    return segments[segments.length - 1] ?? '';
  } catch {
    return '';
  }
}

function extractHandleFromXUrl(safeUrl: string): string {
  if (!safeUrl) {
    return '';
  }
  try {
    const parsed = new URL(safeUrl);
    const hostname = parsed.hostname.toLowerCase();
    if (
      hostname !== 'x.com' &&
      hostname !== 'www.x.com' &&
      hostname !== 'twitter.com' &&
      hostname !== 'www.twitter.com'
    ) {
      return '';
    }
    const segments = parsed.pathname
      .split('/')
      .map((part) => part.trim())
      .filter(Boolean);
    if (segments.length === 0) {
      return '';
    }
    const firstSegment = segments[0].toLowerCase();
    if (firstSegment === 'intent' || firstSegment === 'i') {
      return '';
    }
    return segments[0].replace(/^@+/, '');
  } catch {
    return '';
  }
}

function deduplicateProfiles(profiles: ParsedSocialProfile[]): ParsedSocialProfile[] {
  const seen = new Set<string>();
  const unique: ParsedSocialProfile[] = [];
  for (const profile of profiles) {
    const key = [
      profile.platform,
      profile.handle.toLowerCase(),
      profile.displayName.toLowerCase(),
      profile.url.toLowerCase(),
    ].join('|');
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    unique.push(profile);
  }
  return unique;
}

export function parseInstagramFollowingJson(
  rawText: string,
  sourceFile = 'following.json',
): SocialExportParseResult {
  const warnings: string[] = [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText.replace(/^\uFEFF/, ''));
  } catch {
    return {
      profiles: [],
      warnings: [`No se pudo leer ${sourceFile}: el archivo JSON está dañado o incompleto.`],
      detectedPlatforms: [],
    };
  }

  let entries: unknown[] | null = null;
  if (Array.isArray(parsed)) {
    entries = parsed;
  } else if (parsed && typeof parsed === 'object') {
    const record = parsed as Record<string, unknown>;
    if (Array.isArray(record.relationships_following)) {
      entries = record.relationships_following;
    }
  }

  if (!entries) {
    return {
      profiles: [],
      warnings: [`${sourceFile} no tiene el formato esperado de Instagram (relationships_following).`],
      detectedPlatforms: [],
    };
  }

  const profiles: ParsedSocialProfile[] = [];
  let skippedInvalid = 0;

  for (const rawEntry of entries) {
    if (!rawEntry || typeof rawEntry !== 'object') {
      skippedInvalid += 1;
      continue;
    }
    const entry = rawEntry as {
      title?: unknown;
      string_list_data?: unknown;
    };
    const titleText = typeof entry.title === 'string' ? decodeMetaMojibake(entry.title).trim() : '';
    const firstStringItem =
      Array.isArray(entry.string_list_data) &&
      entry.string_list_data[0] &&
      typeof entry.string_list_data[0] === 'object'
        ? (entry.string_list_data[0] as { value?: unknown; href?: unknown })
        : null;

    const valueText =
      typeof firstStringItem?.value === 'string'
        ? decodeMetaMojibake(firstStringItem.value).trim()
        : '';
    const rawHref = typeof firstStringItem?.href === 'string' ? firstStringItem.href.trim() : '';

    const normalizedUrlFromHref = sanitizeHttpsProfileUrl(rawHref);
    const urlHandle = extractHandleFromInstagramUrl(normalizedUrlFromHref);

    const resolvedHandle = cleanHandle(valueText || urlHandle || titleText);
    if (!resolvedHandle) {
      skippedInvalid += 1;
      continue;
    }

    const displayName =
      titleText && titleText.toLowerCase() !== resolvedHandle.toLowerCase()
        ? titleText
        : resolvedHandle;
    const url = normalizeInstagramProfileUrl(rawHref, resolvedHandle);

    profiles.push({
      platform: 'instagram',
      handle: resolvedHandle,
      displayName,
      url,
      sourceFile,
    });
  }

  if (skippedInvalid > 0) {
    warnings.push(
      `Se omitieron ${skippedInvalid} registros incompletos en ${sourceFile}.`,
    );
  }

  const uniqueProfiles = deduplicateProfiles(profiles);
  return {
    profiles: uniqueProfiles,
    warnings,
    detectedPlatforms: uniqueProfiles.length > 0 ? ['instagram'] : [],
  };
}

export function parseFacebookFriendsJson(
  rawText: string,
  sourceFile = 'friends.json',
): SocialExportParseResult {
  const warnings: string[] = [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText.replace(/^\uFEFF/, ''));
  } catch {
    return {
      profiles: [],
      warnings: [`No se pudo leer ${sourceFile}: el archivo JSON está dañado o incompleto.`],
      detectedPlatforms: [],
    };
  }

  let entries: unknown[] | null = null;
  if (Array.isArray(parsed)) {
    entries = parsed;
  } else if (parsed && typeof parsed === 'object') {
    const record = parsed as Record<string, unknown>;
    if (Array.isArray(record.friends_v2)) {
      entries = record.friends_v2;
    } else if (Array.isArray(record.friends)) {
      entries = record.friends;
    }
  }

  if (!entries) {
    return {
      profiles: [],
      warnings: [`${sourceFile} no tiene el formato esperado de Facebook (friends_v2).`],
      detectedPlatforms: [],
    };
  }

  const profiles: ParsedSocialProfile[] = [];
  let skippedInvalid = 0;

  for (const rawEntry of entries) {
    if (!rawEntry || typeof rawEntry !== 'object') {
      skippedInvalid += 1;
      continue;
    }
    const entry = rawEntry as {
      name?: unknown;
      url?: unknown;
      uri?: unknown;
      profile_url?: unknown;
      username?: unknown;
    };
    const displayName = typeof entry.name === 'string' ? decodeMetaMojibake(entry.name).trim() : '';
    const explicitUsername =
      typeof entry.username === 'string' ? cleanHandle(entry.username) : '';

    const rawUrlCandidate =
      typeof entry.url === 'string'
        ? entry.url
        : typeof entry.profile_url === 'string'
          ? entry.profile_url
          : typeof entry.uri === 'string'
            ? entry.uri
            : '';

    const safeExplicitUrl = sanitizeHttpsProfileUrl(rawUrlCandidate);
    if (!displayName && !explicitUsername && !safeExplicitUrl) {
      skippedInvalid += 1;
      continue;
    }

    const fallbackUrl = displayName
      ? `https://www.facebook.com/search/people/?q=${encodeURIComponent(displayName)}`
      : '';

    profiles.push({
      platform: 'facebook',
      handle: explicitUsername || displayName,
      displayName: displayName || explicitUsername,
      url: safeExplicitUrl || fallbackUrl,
      sourceFile,
    });
  }

  if (skippedInvalid > 0) {
    warnings.push(
      `Se omitieron ${skippedInvalid} registros sin nombre en ${sourceFile}.`,
    );
  }

  const uniqueProfiles = deduplicateProfiles(profiles);
  return {
    profiles: uniqueProfiles,
    warnings,
    detectedPlatforms: uniqueProfiles.length > 0 ? ['facebook'] : [],
  };
}

function parseCsvRows(rawText: string): string[][] {
  const text = rawText.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let insideQuotes = false;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (insideQuotes) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          currentField += '"';
          index += 1;
        } else {
          insideQuotes = false;
        }
      } else {
        currentField += character;
      }
      continue;
    }

    if (character === '"') {
      insideQuotes = true;
    } else if (character === ',') {
      currentRow.push(currentField);
      currentField = '';
    } else if (character === '\r') {
      if (text[index + 1] === '\n') {
        index += 1;
      }
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = '';
    } else if (character === '\n') {
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = '';
    } else {
      currentField += character;
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    rows.push(currentRow);
  }

  return rows;
}

function normalizeHeaderCell(cell: string): string {
  return cell
    .replace(/^\uFEFF/, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

export function parseLinkedInConnectionsCsv(
  rawText: string,
  sourceFile = 'Connections.csv',
): SocialExportParseResult {
  const warnings: string[] = [];
  if (!rawText || !rawText.trim()) {
    return {
      profiles: [],
      warnings: [`El archivo ${sourceFile} está vacío.`],
      detectedPlatforms: [],
    };
  }

  const rows = parseCsvRows(rawText);
  let headerRowIndex = -1;
  let columnIndexes = {
    firstName: -1,
    lastName: -1,
    url: -1,
    email: -1,
    company: -1,
    position: -1,
  };

  for (let rowIndex = 0; rowIndex < Math.min(rows.length, 20); rowIndex += 1) {
    const normalizedHeaders = rows[rowIndex].map(normalizeHeaderCell);
    const firstName = normalizedHeaders.findIndex(
      (header) => header === 'first name' || header === 'nombre',
    );
    const lastName = normalizedHeaders.findIndex(
      (header) => header === 'last name' || header === 'apellidos' || header === 'apellido',
    );

    if (firstName >= 0 && lastName >= 0) {
      headerRowIndex = rowIndex;
      columnIndexes = {
        firstName,
        lastName,
        url: normalizedHeaders.findIndex((header) => header === 'url' || header === 'profile url'),
        email: normalizedHeaders.findIndex(
          (header) =>
            header === 'email address' ||
            header === 'email' ||
            header === 'direccion de correo electronico',
        ),
        company: normalizedHeaders.findIndex(
          (header) => header === 'company' || header === 'empresa',
        ),
        position: normalizedHeaders.findIndex(
          (header) => header === 'position' || header === 'cargo',
        ),
      };
      break;
    }
  }

  if (headerRowIndex < 0) {
    return {
      profiles: [],
      warnings: [
        `No se encontraron columnas de LinkedIn (First Name, Last Name) en ${sourceFile}.`,
      ],
      detectedPlatforms: [],
    };
  }

  const profiles: ParsedSocialProfile[] = [];
  let skippedEmpty = 0;

  for (let rowIndex = headerRowIndex + 1; rowIndex < rows.length; rowIndex += 1) {
    const row = rows[rowIndex];
    if (row.every((cell) => !cell.trim())) {
      continue;
    }
    const firstName = (row[columnIndexes.firstName] ?? '').trim();
    const lastName = (row[columnIndexes.lastName] ?? '').trim();
    const displayName = [firstName, lastName].filter(Boolean).join(' ').trim();
    const rawUrl = columnIndexes.url >= 0 ? (row[columnIndexes.url] ?? '').trim() : '';
    const safeUrl = sanitizeHttpsProfileUrl(rawUrl);
    const email = columnIndexes.email >= 0 ? (row[columnIndexes.email] ?? '').trim() : '';
    const company = columnIndexes.company >= 0 ? (row[columnIndexes.company] ?? '').trim() : '';
    const position = columnIndexes.position >= 0 ? (row[columnIndexes.position] ?? '').trim() : '';

    if (!displayName && !safeUrl && !email) {
      skippedEmpty += 1;
      continue;
    }

    const slugHandle = extractHandleFromLinkedInUrl(safeUrl);
    const fallbackSearchUrl =
      !safeUrl && displayName
        ? `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(displayName)}`
        : '';

    profiles.push({
      platform: 'linkedin',
      handle: slugHandle || displayName || email,
      displayName: displayName || slugHandle || email,
      url: safeUrl || fallbackSearchUrl,
      email: email || undefined,
      company: company || undefined,
      position: position || undefined,
      sourceFile,
    });
  }

  if (skippedEmpty > 0) {
    warnings.push(`Se omitieron ${skippedEmpty} filas vacías o incompletas en ${sourceFile}.`);
  }

  const uniqueProfiles = deduplicateProfiles(profiles);
  return {
    profiles: uniqueProfiles,
    warnings,
    detectedPlatforms: uniqueProfiles.length > 0 ? ['linkedin'] : [],
  };
}

export function parseXFollowingJs(
  rawText: string,
  sourceFile = 'following.js',
): SocialExportParseResult {
  const warnings: string[] = [];
  const trimmed = rawText.replace(/^\uFEFF/, '').trim();
  if (!trimmed) {
    return {
      profiles: [],
      warnings: [`El archivo ${sourceFile} está vacío.`],
      detectedPlatforms: [],
    };
  }

  // Strip the official X export assignment prefix strictly without using eval().
  const jsonPayload = trimmed
    .replace(/^window\.YTD\.following\.part\d+\s*=\s*/, '')
    .replace(/;\s*$/, '')
    .trim();

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonPayload);
  } catch {
    return {
      profiles: [],
      warnings: [
        `No se pudo leer ${sourceFile}: verificá que sea el archivo oficial following.js de X.`,
      ],
      detectedPlatforms: [],
    };
  }

  if (!Array.isArray(parsed)) {
    return {
      profiles: [],
      warnings: [`${sourceFile} no contiene una lista válida de cuentas seguidas de X.`],
      detectedPlatforms: [],
    };
  }

  const profiles: ParsedSocialProfile[] = [];
  let skippedInvalid = 0;

  for (const rawEntry of parsed) {
    if (!rawEntry || typeof rawEntry !== 'object') {
      skippedInvalid += 1;
      continue;
    }
    const container = rawEntry as {
      following?: unknown;
      accountId?: unknown;
      userLink?: unknown;
      screenName?: unknown;
      handle?: unknown;
      username?: unknown;
      name?: unknown;
    };
    const item =
      container.following && typeof container.following === 'object'
        ? (container.following as {
            accountId?: unknown;
            userLink?: unknown;
            screenName?: unknown;
            handle?: unknown;
            username?: unknown;
            name?: unknown;
          })
        : container;

    const accountId = typeof item.accountId === 'string' ? item.accountId.trim() : '';
    const rawUserLink = typeof item.userLink === 'string' ? item.userLink.trim() : '';
    const explicitHandle = [item.screenName, item.handle, item.username].find(
      (candidate): candidate is string => typeof candidate === 'string' && candidate.trim().length > 0,
    );
    const displayName = typeof item.name === 'string' ? item.name.trim() : '';

    const safeUserLink = sanitizeHttpsProfileUrl(rawUserLink);
    const handleFromUrl = extractHandleFromXUrl(safeUserLink);
    const resolvedHandle = cleanHandle(explicitHandle || handleFromUrl || (accountId ? `id:${accountId}` : ''));

    if (!resolvedHandle && !safeUserLink) {
      skippedInvalid += 1;
      continue;
    }

    let resolvedUrl = safeUserLink;
    if (!resolvedUrl) {
      if (explicitHandle) {
        resolvedUrl = `https://x.com/${encodeURIComponent(cleanHandle(explicitHandle))}`;
      } else if (/^\d+$/.test(accountId)) {
        resolvedUrl = `https://x.com/i/user/${encodeURIComponent(accountId)}`;
      }
    }

    profiles.push({
      platform: 'x',
      handle: resolvedHandle || accountId,
      displayName: displayName || resolvedHandle || accountId,
      url: resolvedUrl,
      sourceFile,
    });
  }

  if (skippedInvalid > 0) {
    warnings.push(`Se omitieron ${skippedInvalid} registros inválidos en ${sourceFile}.`);
  }

  const uniqueProfiles = deduplicateProfiles(profiles);
  return {
    profiles: uniqueProfiles,
    warnings,
    detectedPlatforms: uniqueProfiles.length > 0 ? ['x'] : [],
  };
}

function getBaseFileName(path: string): string {
  const normalized = path.replace(/\\/g, '/');
  const segments = normalized.split('/');
  return (segments[segments.length - 1] ?? '').toLowerCase();
}

function hasZipMagicBytes(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07) &&
    (bytes[3] === 0x04 || bytes[3] === 0x06 || bytes[3] === 0x08)
  );
}

function parseSingleTextExport(fileName: string, rawText: string): SocialExportParseResult {
  const baseName = getBaseFileName(fileName);

  if (baseName.endsWith('.csv') || baseName === 'connections.csv') {
    return parseLinkedInConnectionsCsv(rawText, fileName);
  }

  if (baseName.endsWith('.js') || /^\s*window\.YTD\.following\.part\d+\s*=/.test(rawText)) {
    return parseXFollowingJs(rawText, fileName);
  }

  if (baseName === 'following.json') {
    return parseInstagramFollowingJson(rawText, fileName);
  }

  if (baseName === 'friends.json') {
    return parseFacebookFriendsJson(rawText, fileName);
  }

  if (baseName.endsWith('.json')) {
    try {
      const parsed: unknown = JSON.parse(rawText.replace(/^\uFEFF/, ''));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const record = parsed as Record<string, unknown>;
        if ('relationships_following' in record) {
          return parseInstagramFollowingJson(rawText, fileName);
        }
        if ('friends_v2' in record || 'friends' in record) {
          return parseFacebookFriendsJson(rawText, fileName);
        }
      }
      if (Array.isArray(parsed) && parsed.length > 0 && parsed[0] && typeof parsed[0] === 'object') {
        const sample = parsed[0] as Record<string, unknown>;
        if ('string_list_data' in sample || 'title' in sample) {
          return parseInstagramFollowingJson(rawText, fileName);
        }
        if ('name' in sample) {
          return parseFacebookFriendsJson(rawText, fileName);
        }
      }
    } catch {
      return {
        profiles: [],
        warnings: [`No se pudo leer ${fileName}: el archivo JSON no es válido.`],
        detectedPlatforms: [],
      };
    }
  }

  return {
    profiles: [],
    warnings: [
      `Formato no reconocido en ${fileName}. Usá following.json (Instagram), friends.json (Facebook), Connections.csv (LinkedIn), following.js (X) o un archivo .zip oficial.`,
    ],
    detectedPlatforms: [],
  };
}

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
    const warnings: string[] = [];
    let matchedEntriesCount = 0;
    let totalExtractedBytes = 0;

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
            totalExtractedBytes + entry.originalSize > MAX_TOTAL_EXTRACTED_BYTES
          ) {
            warnings.push(`Se alcanzó el límite de extracción segura dentro de ${fileName}.`);
            return false;
          }
          matchedEntriesCount += 1;
          totalExtractedBytes += entry.originalSize;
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

    for (const entryPath of entryNames) {
      const entryBytes = extracted[entryPath];
      if (!entryBytes || entryBytes.byteLength > MAX_EXTRACTED_ENTRY_BYTES) {
        warnings.push(`Se omitió ${entryPath} por superar el tamaño máximo permitido.`);
        continue;
      }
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

  const rawText = UTF8_DECODER.decode(bytes);
  return parseSingleTextExport(fileName, rawText);
}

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

  return parseSocialExportBytes(file.name, bytes);
}
