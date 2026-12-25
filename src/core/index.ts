export {
  findContactsNeedingGenderPrompt,
  reconcileInferredFamilyEdges,
} from './familyInference';
export {
  computeFamilyLinkSuggestions,
  makeFamilySuggestionPairKey,
  type FamilyLinkSuggestion,
  type FamilySuggestionRule,
} from './familySuggestions';
export {
  computePendingDiffs,
  getContactFullName,
  getContactInitials,
  inferEdgesFromRelations,
  removeBidirectionalEdge,
  syncRelationsFromEdges,
  upsertBidirectionalEdge,
  type BidirectionalEdgeMutationResult,
  type UpsertBidirectionalEdgeInput,
} from './graph';
export {
  computeAutoPositions,
  computeCoupleBranchGeometry,
  computeTreeLayout,
  filterVisibleCanvasEdges,
  findCoupleBranches,
  GENERATION_ROW_GAP,
  getHiddenRedundantInferredEdgeIds,
  PARTNER_HORIZONTAL_GAP,
  SIBLING_HORIZONTAL_GAP,
} from './layout';
export {
  buildRoundedOrthogonalPath,
  DEFAULT_CORNER_RADIUS,
  samplePolylineAtFraction,
  simplifyOrthogonalPolyline,
} from './orthogonalPath';
export {
  createBidirectionalEdge,
  createRandomId,
  fromGoogleRelationType,
  getGenderedFamilyRole,
  getInverseRelationKey,
  getRelationInfo,
  GOOGLE_RELATION_TYPE_MAP,
  isChildFromParentLabel,
  isFamilyInferenceRelationLabel,
  isInLawLabel,
  isParentFromChildLabel,
  isPartnerLabel,
  isSiblingLabel,
  RELATION_CATALOG,
  resolveGenderedEdgeLabels,
  resolveGenderedFamilyLabel,
  toGoogleRelationType,
  type GenderedFamilyRole,
} from './relations';
export type {
  Contact,
  ContactFieldValue,
  ContactGender,
  ContactGraphDataset,
  ContactRelation,
  CoupleBranch,
  CoupleBranchesResult,
  CoupleBranchGeometry,
  EdgeOrigin,
  NodePosition,
  NodePositionMap,
  PendingContactDiff,
  RelationCatalogEntry,
  RelationCategory,
  RelationshipEdge,
} from './types';
export {
  APPLE_RELATION_LABELS,
  exportContactsToVCard,
  MAX_VCARD_CONTACTS,
  MAX_VCARD_FILE_BYTES,
  parseVCardText,
} from './vcard';
