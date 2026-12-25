import type { ContactGender, EdgeOrigin, RelationCatalogEntry, RelationshipEdge } from './types';

export type GenderedFamilyRole = 'parent' | 'child' | 'sibling' | 'inLaw';

export const RELATION_CATALOG: readonly RelationCatalogEntry[] = [
  { key: 'spouse', label: 'Cónyuge', defaultInverse: 'spouse', category: 'partner' },
  { key: 'partner', label: 'Pareja', defaultInverse: 'partner', category: 'partner' },
  { key: 'father', label: 'Padre', defaultInverse: 'child', category: 'family' },
  { key: 'mother', label: 'Madre', defaultInverse: 'child', category: 'family' },
  { key: 'parent', label: 'Progenitor', defaultInverse: 'child', category: 'family' },
  { key: 'child', label: 'Hijo/a', defaultInverse: 'parent', category: 'family' },
  { key: 'Hijo', label: 'Hijo', defaultInverse: 'father', category: 'family' },
  { key: 'Hija', label: 'Hija', defaultInverse: 'mother', category: 'family' },
  { key: 'brother', label: 'Hermano', defaultInverse: 'brother', category: 'family' },
  { key: 'sister', label: 'Hermana', defaultInverse: 'sister', category: 'family' },
  { key: 'sibling', label: 'Hermano/a', defaultInverse: 'sibling', category: 'family' },
  { key: 'brotherInLaw', label: 'Cuñado', defaultInverse: 'inLaw', category: 'family' },
  { key: 'sisterInLaw', label: 'Cuñada', defaultInverse: 'inLaw', category: 'family' },
  { key: 'inLaw', label: 'Cuñado/a', defaultInverse: 'inLaw', category: 'family' },
  { key: 'friend', label: 'Amigo/a', defaultInverse: 'friend', category: 'social' },
  { key: 'manager', label: 'Jefe/a', defaultInverse: 'assistant', category: 'work' },
  { key: 'assistant', label: 'Asistente', defaultInverse: 'manager', category: 'work' },
  { key: 'Colega', label: 'Colega', defaultInverse: 'Colega', category: 'work' },
  { key: 'referredBy', label: 'Referido por', defaultInverse: 'Presentó a', category: 'social' },
  { key: 'Presentó a', label: 'Presentó a', defaultInverse: 'referredBy', category: 'social' },
] as const;

export const GOOGLE_RELATION_TYPE_MAP: Readonly<Record<string, string>> = {
  sibling: 'Hermano/a',
  brotherInLaw: 'Cuñado',
  sisterInLaw: 'Cuñada',
  inLaw: 'Cuñado/a',
};

const LOWERCASE_GOOGLE_TO_INTERNAL_RELATION = new Map<string, string>([
  ['hermano/a', 'sibling'],
  ['sibling', 'sibling'],
  ['cuñado', 'brotherInLaw'],
  ['cunado', 'brotherInLaw'],
  ['brotherinlaw', 'brotherInLaw'],
  ['brother-in-law', 'brotherInLaw'],
  ['cuñada', 'sisterInLaw'],
  ['cunada', 'sisterInLaw'],
  ['sisterinlaw', 'sisterInLaw'],
  ['sister-in-law', 'sisterInLaw'],
  ['cuñado/a', 'inLaw'],
  ['cunado/a', 'inLaw'],
  ['inlaw', 'inLaw'],
  ['in-law', 'inLaw'],
]);

const LOWERCASE_GOOGLE_EXPORT_RELATION = new Map<string, string>(
  Object.entries(GOOGLE_RELATION_TYPE_MAP).map(([key, googleType]) => [
    key.toLowerCase(),
    googleType,
  ]),
);

export function toGoogleRelationType(label: string | null | undefined): string {
  const trimmed = String(label ?? '').trim();
  if (!trimmed) {
    return 'friend';
  }
  return LOWERCASE_GOOGLE_EXPORT_RELATION.get(trimmed.toLowerCase()) ?? trimmed;
}

export function fromGoogleRelationType(type: string | null | undefined): string {
  const trimmed = String(type ?? '').trim();
  if (!trimmed) {
    return 'Relación';
  }
  return LOWERCASE_GOOGLE_TO_INTERNAL_RELATION.get(trimmed.toLowerCase()) ?? trimmed;
}

const RELATION_KEY_ALIASES = new Map<string, string>([
  ['son', 'Hijo'],
  ['daughter', 'Hija'],
  ['domesticpartner', 'partner'],
  ['domestic-partner', 'partner'],
  ['brother-in-law', 'brotherInLaw'],
  ['sister-in-law', 'sisterInLaw'],
  ['in-law', 'inLaw'],
  ['colleague', 'Colega'],
  ['referred-by', 'referredBy'],
  ['referred by', 'referredBy'],
]);

export function getRelationInfo(key: string | null | undefined): RelationCatalogEntry {
  const normalizedKey = String(key ?? '').trim();
  const lookupKey = RELATION_KEY_ALIASES.get(normalizedKey.toLowerCase()) ?? normalizedKey;
  const match = RELATION_CATALOG.find(
    (entry) => entry.key.toLowerCase() === lookupKey.toLowerCase(),
  );
  if (match) {
    return match;
  }
  const fallback = normalizedKey || 'Relación';
  return {
    key: fallback,
    label: fallback,
    defaultInverse: fallback,
    category: 'custom',
  };
}

export function getInverseRelationKey(key: string | null | undefined): string {
  return getRelationInfo(key).defaultInverse;
}

export function isPartnerLabel(key: string | null | undefined): boolean {
  const normalized = String(key ?? '').trim().toLowerCase();
  return (
    normalized === 'spouse' ||
    normalized === 'partner' ||
    normalized === 'domesticpartner' ||
    normalized === 'cónyuge' ||
    normalized === 'conyuge' ||
    normalized === 'pareja'
  );
}

export function isChildFromParentLabel(key: string | null | undefined): boolean {
  const normalized = String(key ?? '').trim().toLowerCase();
  return (
    normalized === 'child' ||
    normalized === 'hijo' ||
    normalized === 'hija' ||
    normalized === 'son' ||
    normalized === 'daughter' ||
    normalized === 'hijo/a'
  );
}

export function isParentFromChildLabel(key: string | null | undefined): boolean {
  const normalized = String(key ?? '').trim().toLowerCase();
  return (
    normalized === 'father' ||
    normalized === 'mother' ||
    normalized === 'parent' ||
    normalized === 'padre' ||
    normalized === 'madre' ||
    normalized === 'progenitor'
  );
}

export function isSiblingLabel(key: string | null | undefined): boolean {
  const normalized = String(key ?? '').trim().toLowerCase();
  return (
    normalized === 'brother' ||
    normalized === 'sister' ||
    normalized === 'sibling' ||
    normalized === 'hermano' ||
    normalized === 'hermana' ||
    normalized === 'hermano/a'
  );
}

export function isInLawLabel(key: string | null | undefined): boolean {
  const normalized = String(key ?? '').trim().toLowerCase();
  return (
    normalized === 'brotherinlaw' ||
    normalized === 'sisterinlaw' ||
    normalized === 'inlaw' ||
    normalized === 'brother-in-law' ||
    normalized === 'sister-in-law' ||
    normalized === 'in-law' ||
    normalized === 'cuñado' ||
    normalized === 'cuñada' ||
    normalized === 'cuñado/a' ||
    normalized === 'cunado' ||
    normalized === 'cunada' ||
    normalized === 'cunado/a'
  );
}

export function getGenderedFamilyRole(key: string | null | undefined): GenderedFamilyRole | null {
  if (isParentFromChildLabel(key)) {
    return 'parent';
  }
  if (isChildFromParentLabel(key)) {
    return 'child';
  }
  if (isSiblingLabel(key)) {
    return 'sibling';
  }
  if (isInLawLabel(key)) {
    return 'inLaw';
  }
  return null;
}

export function isFamilyInferenceRelationLabel(key: string | null | undefined): boolean {
  return getGenderedFamilyRole(key) !== null || isPartnerLabel(key);
}

export function resolveGenderedFamilyLabel(
  role: GenderedFamilyRole,
  targetGender?: ContactGender,
): string {
  switch (role) {
    case 'parent':
      if (targetGender === 'male') {
        return 'father';
      }
      if (targetGender === 'female') {
        return 'mother';
      }
      return 'parent';
    case 'child':
      if (targetGender === 'male') {
        return 'Hijo';
      }
      if (targetGender === 'female') {
        return 'Hija';
      }
      return 'child';
    case 'sibling':
      if (targetGender === 'male') {
        return 'brother';
      }
      if (targetGender === 'female') {
        return 'sister';
      }
      return 'sibling';
    case 'inLaw':
      if (targetGender === 'male') {
        return 'brotherInLaw';
      }
      if (targetGender === 'female') {
        return 'sisterInLaw';
      }
      return 'inLaw';
  }
}

export function resolveGenderedEdgeLabels(
  fromLabel: string,
  toLabel: string,
  fromGender?: ContactGender,
  toGender?: ContactGender,
): { fromLabel: string; toLabel: string } {
  // fromLabel describes toContact as seen from fromContact (so it follows toGender); toLabel follows fromGender.
  const fromRole = getGenderedFamilyRole(fromLabel);
  const toRole = getGenderedFamilyRole(toLabel);

  return {
    fromLabel:
      fromRole !== null && toGender !== undefined
        ? resolveGenderedFamilyLabel(fromRole, toGender)
        : fromLabel,
    toLabel:
      toRole !== null && fromGender !== undefined
        ? resolveGenderedFamilyLabel(toRole, fromGender)
        : toLabel,
  };
}

export function createRandomId(prefix: string): string {
  const randomSuffix =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}-${randomSuffix}`;
}

export function createBidirectionalEdge(
  fromId: string,
  toId: string,
  fromLabel: string,
  toLabel?: string,
  edgeId?: string,
  origin?: EdgeOrigin,
): RelationshipEdge {
  const resolvedFromLabel = fromLabel.trim() || 'Relación';
  const resolvedToLabel = toLabel?.trim() || getInverseRelationKey(resolvedFromLabel);
  const edge: RelationshipEdge = {
    id: edgeId ?? createRandomId('edge'),
    fromId,
    toId,
    fromLabel: resolvedFromLabel,
    toLabel: resolvedToLabel,
  };
  if (origin) {
    edge.origin = origin;
  }
  return edge;
}
