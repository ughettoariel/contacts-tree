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
  findCoupleBranches,
} from './layout';
export {
  createBidirectionalEdge,
  createRandomId,
  getInverseRelationKey,
  getRelationInfo,
  isChildFromParentLabel,
  isParentFromChildLabel,
  isPartnerLabel,
  RELATION_CATALOG,
} from './relations';
export type {
  Contact,
  ContactFieldValue,
  ContactGraphDataset,
  ContactRelation,
  CoupleBranch,
  CoupleBranchesResult,
  CoupleBranchGeometry,
  NodePosition,
  NodePositionMap,
  PendingContactDiff,
  RelationCatalogEntry,
  RelationCategory,
  RelationshipEdge,
} from './types';
export { APPLE_RELATION_LABELS, exportContactsToVCard, parseVCardText } from './vcard';
