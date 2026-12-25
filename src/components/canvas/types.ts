import type { getRelationInfo, NodePosition, RelationshipEdge } from '../../core';

export type LayoutMode = 'graph' | 'tree';

export interface CanvasTransform {
  x: number;
  y: number;
  scale: number;
}

export interface PendingConnection {
  fromId: string;
  toId: string;
  anchorWorld: NodePosition;
}

export interface ActiveEdgeEdit {
  edgeId: string;
  anchorWorld: NodePosition;
}

export interface WireDragState {
  fromId: string;
  pointerWorld: NodePosition;
  hoverTargetId: string | null;
}

export interface MarqueeRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface DirectEdgeGeometry {
  edge: RelationshipEdge;
  pathData: string;
  labelPoint: NodePosition;
  relationLabel: string;
  relationCategory: ReturnType<typeof getRelationInfo>['category'];
  strokeColor: string;
  fromName: string;
  toName: string;
  touchesSelected: boolean;
  isContradictory: boolean;
}

export const MIN_SCALE = 0.32;
export const MAX_SCALE = 2.2;
export const DEFAULT_VIEWPORT_WIDTH = 760;
export const DEFAULT_VIEWPORT_HEIGHT = 560;
export const CARD_HALF_WIDTH = 92;
export const CARD_HALF_HEIGHT = 32;
