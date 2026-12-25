export type RelationCategory = 'partner' | 'family' | 'work' | 'social' | 'custom';

export type ContactGender = 'male' | 'female' | 'neutral';

export type ContactPhotoSource = 'contact' | 'profile';

export type EdgeOrigin = 'manual' | 'inferred';

export interface RelationCatalogEntry {
  readonly key: string;
  readonly label: string;
  readonly defaultInverse: string;
  readonly category: RelationCategory;
}

export interface ContactFieldValue {
  label: string;
  value: string;
}

export interface ContactRelation {
  label: string;
  value: string;
  linkedId?: string;
  edgeId?: string;
}

export interface Contact {
  id: string;
  containerName: string;
  givenName: string;
  familyName: string;
  nickname: string;
  organizationName: string;
  jobTitle: string;
  birthday: string;
  gender?: ContactGender;
  phones: ContactFieldValue[];
  emails: ContactFieldValue[];
  relations: ContactRelation[];
  photoUrl: string | null;
  photoBase64: string | null;
  photoRef?: string;
  photoRemoved: boolean;
  photoSource?: ContactPhotoSource;
  notes: string;
  etag?: string;
  resourceName?: string;
}

export interface RelationshipEdge {
  id: string;
  fromId: string;
  toId: string;
  fromLabel: string;
  toLabel: string;
  origin?: EdgeOrigin;
}

export interface AdditionalEdgeInput {
  fromId: string;
  toId: string;
  fromLabel: string;
  toLabel: string;
}

export interface CreateEdgeOptions {
  additionalEdges?: readonly AdditionalEdgeInput[];
}

export interface AmbiguousRelationItem {
  id: string;
  sourceContactId: string;
  relationLabel: string;
  targetName: string;
  candidateContactIds: string[];
}

export interface NodePosition {
  x: number;
  y: number;
}

export type NodePositionMap = Record<string, NodePosition>;

export interface PendingContactDiff {
  id: string;
  name: string;
  containerName: string;
  action: 'create' | 'update';
  changes: string[];
}

export interface CoupleBranch {
  partnerEdge: RelationshipEdge;
  partnerA: string;
  partnerB: string;
  childIds: string[];
  sampleChildEdge: RelationshipEdge;
}

export interface CoupleBranchesResult {
  branches: CoupleBranch[];
  consumedEdgeIds: Set<string>;
}

export interface CoupleBranchGeometry {
  branch: CoupleBranch;
  hubPoint: NodePosition;
  partnerPath: string;
  partnerLabel: string;
  partnerLabelPoint: NodePosition;
  familyPath: string;
  familyLabel: string;
  familyLabelPoint: NodePosition;
  branchY: number;
}

export interface ContactGraphDataset {
  contacts: Contact[];
  edges: RelationshipEdge[];
  positions: NodePositionMap;
  baselineContacts: Contact[];
}
