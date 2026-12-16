import type { RelationCatalogEntry, RelationshipEdge } from './types';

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
  { key: 'friend', label: 'Amigo/a', defaultInverse: 'friend', category: 'social' },
  { key: 'manager', label: 'Jefe/a', defaultInverse: 'assistant', category: 'work' },
  { key: 'assistant', label: 'Asistente', defaultInverse: 'manager', category: 'work' },
  { key: 'Colega', label: 'Colega', defaultInverse: 'Colega', category: 'work' },
  { key: 'referredBy', label: 'Referido por', defaultInverse: 'Presentó a', category: 'social' },
  { key: 'Presentó a', label: 'Presentó a', defaultInverse: 'referredBy', category: 'social' },
] as const;

export function getRelationInfo(key: string | null | undefined): RelationCatalogEntry {
  const normalizedKey = String(key ?? '').trim();
  const match = RELATION_CATALOG.find(
    (entry) => entry.key.toLowerCase() === normalizedKey.toLowerCase(),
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
): RelationshipEdge {
  const resolvedFromLabel = fromLabel.trim() || 'Relación';
  const resolvedToLabel = toLabel?.trim() || getInverseRelationKey(resolvedFromLabel);
  return {
    id: edgeId ?? createRandomId('edge'),
    fromId,
    toId,
    fromLabel: resolvedFromLabel,
    toLabel: resolvedToLabel,
  };
}
