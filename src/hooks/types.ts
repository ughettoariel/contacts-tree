import type { RefObject } from 'react';
import type { VerifiedSocialLinksMap } from '../adapters';
import type { Contact, NodePositionMap, RelationshipEdge } from '../core';
import type { LayoutMode } from '../components/TreeCanvas';

export type AccountSource = 'google' | 'vcard' | 'cloud' | null;

export interface GraphStateRefs {
  contactsRef: RefObject<Contact[]>;
  contactsByIdRef: RefObject<ReadonlyMap<string, Contact>>;
  edgesRef: RefObject<RelationshipEdge[]>;
  positionsRef: RefObject<NodePositionMap>;
  pinnedContactIdsRef: RefObject<Set<string>>;
  socialLinksRef: RefObject<VerifiedSocialLinksMap>;
  layoutModeRef: RefObject<LayoutMode>;
  selectedContactIdRef: RefObject<string>;
  activeEdgeEditIdRef: RefObject<string | null>;
}

export type PersistGraphToCloudFn = (
  nextContacts: Contact[],
  nextEdges: RelationshipEdge[],
  nextPositions: NodePositionMap,
  nextSocialLinks?: VerifiedSocialLinksMap,
) => void;
