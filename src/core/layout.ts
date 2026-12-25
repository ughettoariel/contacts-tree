import { buildRoundedOrthogonalPath } from './orthogonalPath';
import {
  getRelationInfo,
  isChildFromParentLabel,
  isContradictoryFamilyEdge,
  isInLawLabel,
  isParentFromChildLabel,
  isPartnerLabel,
  isSiblingLabel,
} from './relations';
import type {
  Contact,
  CoupleBranch,
  CoupleBranchesResult,
  CoupleBranchGeometry,
  NodePosition,
  NodePositionMap,
  RelationshipEdge,
} from './types';

export const GENERATION_ROW_GAP = 185;
export const PARTNER_HORIZONTAL_GAP = 270;
export const SIBLING_HORIZONTAL_GAP = 250;

const TREE_ROOT_CENTER_X = 520;
const TREE_ROOT_CENTER_Y = 340;
const AUTO_ORIGIN_X = 220;
const AUTO_ORIGIN_Y = 140;
const COMPONENT_HORIZONTAL_GAP = 320;
const MIN_CLEAR_X = 230;
const MIN_CLEAR_Y = 100;

interface ParentChildLink {
  parentId: string;
  childId: string;
}

interface HorizontalUnit {
  id: string;
  members: string[];
  level: number;
  parentIds: string[];
  parentKey: string;
  hasChildren: boolean;
  isAssociate: boolean;
  anchorMemberIndex: number;
  desiredLeftX: number;
  leftX: number;
}

function getOwnPosition(positions: NodePositionMap, contactId: string): NodePosition | undefined {
  return Object.prototype.hasOwnProperty.call(positions, contactId)
    ? positions[contactId]
    : undefined;
}

function hasOwnPosition(positions: NodePositionMap, contactId: string): boolean {
  return Object.prototype.hasOwnProperty.call(positions, contactId) && Boolean(positions[contactId]);
}

function extractParentChildRelation(edge: RelationshipEdge): ParentChildLink | null {
  if (isContradictoryFamilyEdge(edge)) {
    return null;
  }
  const fromPointsToChild =
    isChildFromParentLabel(edge.fromLabel) || isParentFromChildLabel(edge.toLabel);
  const toPointsToChild =
    isChildFromParentLabel(edge.toLabel) || isParentFromChildLabel(edge.fromLabel);

  if (fromPointsToChild && !toPointsToChild) {
    return { parentId: edge.fromId, childId: edge.toId };
  }
  if (toPointsToChild && !fromPointsToChild) {
    return { parentId: edge.toId, childId: edge.fromId };
  }
  return null;
}

function addToMapSet(map: Map<string, Set<string>>, key: string, value: string) {
  let set = map.get(key);
  if (!set) {
    set = new Set<string>();
    map.set(key, set);
  }
  set.add(value);
}

function addToMapList(map: Map<string, string[]>, key: string, value: string) {
  let list = map.get(key);
  if (!list) {
    list = [];
    map.set(key, list);
  }
  if (!list.includes(value)) {
    list.push(value);
  }
}

function buildAcyclicParentChildGraph(
  contactIds: readonly string[],
  edges: readonly RelationshipEdge[],
): {
  dagLinks: ParentChildLink[];
  childrenByParent: Map<string, string[]>;
  parentsByChild: Map<string, string[]>;
} {
  const memberSet = new Set(contactIds);
  const rawChildren = new Map<string, string[]>();
  const inDegree = new Map<string, number>(contactIds.map((id) => [id, 0]));
  const seenPairs = new Set<string>();

  for (const edge of edges) {
    if (!memberSet.has(edge.fromId) || !memberSet.has(edge.toId) || edge.fromId === edge.toId) {
      continue;
    }
    const relation = extractParentChildRelation(edge);
    if (!relation) {
      continue;
    }
    const pairKey = `${relation.parentId}::${relation.childId}`;
    if (seenPairs.has(pairKey)) {
      continue;
    }
    seenPairs.add(pairKey);
    addToMapList(rawChildren, relation.parentId, relation.childId);
    inDegree.set(relation.childId, (inDegree.get(relation.childId) ?? 0) + 1);
  }

  // Explore natural roots (inDegree === 0) before cyclic nodes so cycle-breaking stays deterministic.
  const orderedStarts = [
    ...contactIds.filter((id) => (inDegree.get(id) ?? 0) === 0),
    ...contactIds.filter((id) => (inDegree.get(id) ?? 0) > 0),
  ];

  const color = new Map<string, 'visiting' | 'visited'>();
  const dagLinks: ParentChildLink[] = [];
  const childrenByParent = new Map<string, string[]>();
  const parentsByChild = new Map<string, string[]>();

  const dfs = (parentId: string) => {
    color.set(parentId, 'visiting');
    const children = rawChildren.get(parentId) ?? [];
    for (const childId of children) {
      const childColor = color.get(childId);
      if (childColor === 'visiting') {
        continue;
      }
      dagLinks.push({ parentId, childId });
      addToMapList(childrenByParent, parentId, childId);
      addToMapList(parentsByChild, childId, parentId);
      if (!childColor) {
        dfs(childId);
      }
    }
    color.set(parentId, 'visited');
  };

  for (const startId of orderedStarts) {
    if (!color.has(startId)) {
      dfs(startId);
    }
  }

  return { dagLinks, childrenByParent, parentsByChild };
}

function isContractedGraphAcyclic(
  groupIds: readonly string[],
  dagLinks: readonly ParentChildLink[],
  findGroup: (id: string) => string,
): boolean {
  const uniqueGroups = Array.from(new Set(groupIds.map(findGroup)));
  const outgoing = new Map<string, Set<string>>();
  const inDegree = new Map<string, number>(uniqueGroups.map((group) => [group, 0]));

  for (const link of dagLinks) {
    const parentGroup = findGroup(link.parentId);
    const childGroup = findGroup(link.childId);
    if (parentGroup === childGroup) {
      return false;
    }
    let targets = outgoing.get(parentGroup);
    if (!targets) {
      targets = new Set<string>();
      outgoing.set(parentGroup, targets);
    }
    if (!targets.has(childGroup)) {
      targets.add(childGroup);
      inDegree.set(childGroup, (inDegree.get(childGroup) ?? 0) + 1);
    }
  }

  const queue: string[] = [];
  for (const [group, degree] of inDegree.entries()) {
    if (degree === 0) {
      queue.push(group);
    }
  }

  let visited = 0;
  for (let index = 0; index < queue.length; index += 1) {
    const current = queue[index];
    visited += 1;
    const nextGroups = outgoing.get(current);
    if (!nextGroups) {
      continue;
    }
    for (const nextGroup of nextGroups) {
      const remaining = (inDegree.get(nextGroup) ?? 1) - 1;
      inDegree.set(nextGroup, remaining);
      if (remaining === 0) {
        queue.push(nextGroup);
      }
    }
  }

  return visited === uniqueGroups.length;
}

function assignGenerationLevels(
  contactIds: readonly string[],
  componentEdges: readonly RelationshipEdge[],
  dagLinks: readonly ParentChildLink[],
): Map<string, number> {
  const parentUnion = new Map<string, string>(contactIds.map((id) => [id, id]));
  const peekGroup = (id: string): string => {
    let root = id;
    while (parentUnion.get(root) !== root) {
      root = parentUnion.get(root) ?? root;
    }
    return root;
  };
  const findGroup = (id: string): string => {
    const root = peekGroup(id);
    let current = id;
    while (current !== root) {
      const next = parentUnion.get(current) ?? root;
      parentUnion.set(current, root);
      current = next;
    }
    return root;
  };

  // Unify partners onto the same generation row whenever doing so preserves the parent-child DAG.
  for (const edge of componentEdges) {
    if (
      isContradictoryFamilyEdge(edge) ||
      (!isPartnerLabel(edge.fromLabel) && !isPartnerLabel(edge.toLabel))
    ) {
      continue;
    }
    const groupA = findGroup(edge.fromId);
    const groupB = findGroup(edge.toId);
    if (groupA === groupB) {
      continue;
    }
    parentUnion.set(groupB, groupA);
    // Use read-only peekGroup during the tentative acyclicity check so rollback cannot leave compressed pointers behind.
    if (!isContractedGraphAcyclic(contactIds, dagLinks, peekGroup)) {
      parentUnion.set(groupB, groupB);
    }
  }

  const uniqueGroups = Array.from(new Set(contactIds.map(findGroup)));
  const outgoing = new Map<string, Set<string>>();
  const inDegree = new Map<string, number>(uniqueGroups.map((group) => [group, 0]));
  const anchoredGroups = new Set<string>();

  for (const link of dagLinks) {
    const parentGroup = findGroup(link.parentId);
    const childGroup = findGroup(link.childId);
    if (parentGroup === childGroup) {
      continue;
    }
    anchoredGroups.add(parentGroup);
    anchoredGroups.add(childGroup);
    let targets = outgoing.get(parentGroup);
    if (!targets) {
      targets = new Set<string>();
      outgoing.set(parentGroup, targets);
    }
    if (!targets.has(childGroup)) {
      targets.add(childGroup);
      inDegree.set(childGroup, (inDegree.get(childGroup) ?? 0) + 1);
    }
  }

  const topoOrder: string[] = [];
  const queue = uniqueGroups.filter((group) => (inDegree.get(group) ?? 0) === 0);
  for (let index = 0; index < queue.length; index += 1) {
    const group = queue[index];
    topoOrder.push(group);
    const children = outgoing.get(group);
    if (!children) {
      continue;
    }
    for (const childGroup of children) {
      const remaining = (inDegree.get(childGroup) ?? 1) - 1;
      inDegree.set(childGroup, remaining);
      if (remaining === 0) {
        queue.push(childGroup);
      }
    }
  }
  for (const group of uniqueGroups) {
    if (!topoOrder.includes(group)) {
      topoOrder.push(group);
    }
  }

  const groupLevel = new Map<string, number>(uniqueGroups.map((group) => [group, 0]));

  // Longest-path forward pass enforces level(child) >= level(parent) + 1.
  for (const group of topoOrder) {
    const currentLevel = groupLevel.get(group) ?? 0;
    const children = outgoing.get(group);
    if (!children) {
      continue;
    }
    for (const childGroup of children) {
      const nextLevel = Math.max(groupLevel.get(childGroup) ?? 0, currentLevel + 1);
      groupLevel.set(childGroup, nextLevel);
    }
  }

  // Pull shallower ancestor branches down right above their children without violating parent < child.
  for (let index = topoOrder.length - 1; index >= 0; index -= 1) {
    const group = topoOrder[index];
    const children = outgoing.get(group);
    if (!children || children.size === 0) {
      continue;
    }
    let minChildLevel = Infinity;
    for (const childGroup of children) {
      minChildLevel = Math.min(minChildLevel, groupLevel.get(childGroup) ?? 0);
    }
    if (Number.isFinite(minChildLevel)) {
      const desiredLevel = minChildLevel - 1;
      if (desiredLevel > (groupLevel.get(group) ?? 0)) {
        groupLevel.set(group, desiredLevel);
      }
    }
  }

  // Align unanchored associates (colleagues, friends, standalone siblings) with their nearest family row.
  const undirectedGroupNeighbors = new Map<string, string[]>();
  for (const edge of componentEdges) {
    const groupA = findGroup(edge.fromId);
    const groupB = findGroup(edge.toId);
    if (groupA === groupB) {
      continue;
    }
    addToMapList(undirectedGroupNeighbors, groupA, groupB);
    addToMapList(undirectedGroupNeighbors, groupB, groupA);
  }

  if (anchoredGroups.size > 0) {
    const assigned = new Set<string>(anchoredGroups);
    const bfsQueue = Array.from(anchoredGroups);
    for (let index = 0; index < bfsQueue.length; index += 1) {
      const current = bfsQueue[index];
      const currentLevel = groupLevel.get(current) ?? 0;
      const neighbors = undirectedGroupNeighbors.get(current) ?? [];
      for (const neighbor of neighbors) {
        if (assigned.has(neighbor)) {
          continue;
        }
        assigned.add(neighbor);
        groupLevel.set(neighbor, currentLevel);
        bfsQueue.push(neighbor);
      }
    }
  }

  let minLevel = Infinity;
  for (const level of groupLevel.values()) {
    minLevel = Math.min(minLevel, level);
  }
  const offset = Number.isFinite(minLevel) ? minLevel : 0;

  const levelById = new Map<string, number>();
  for (const id of contactIds) {
    levelById.set(id, (groupLevel.get(findGroup(id)) ?? 0) - offset);
  }
  return levelById;
}

function unitSpanWidth(unit: HorizontalUnit): number {
  return Math.max(0, unit.members.length - 1) * PARTNER_HORIZONTAL_GAP;
}

function packRowUnits(units: HorizontalUnit[], minGap = SIBLING_HORIZONTAL_GAP): void {
  if (units.length === 0) {
    return;
  }

  interface PackedBlock {
    startIndex: number;
    endIndex: number;
    offsets: number[];
    totalSpan: number;
    leftX: number;
    weight: number;
  }

  const stack: PackedBlock[] = [];

  for (let index = 0; index < units.length; index += 1) {
    const unit = units[index];
    const span = unitSpanWidth(unit);
    let current: PackedBlock = {
      startIndex: index,
      endIndex: index,
      offsets: [0],
      totalSpan: span,
      leftX: unit.desiredLeftX,
      weight: 1,
    };

    while (stack.length > 0) {
      const previous = stack[stack.length - 1];
      const minAllowedLeft = previous.leftX + previous.totalSpan + minGap;
      if (current.leftX >= minAllowedLeft) {
        break;
      }

      stack.pop();
      const shiftForCurrent = previous.totalSpan + minGap;
      const mergedWeight = previous.weight + current.weight;
      // Pool Adjacent Violators: optimal center minimizes squared distance to every unit's desired X.
      const mergedLeftX =
        (previous.leftX * previous.weight + (current.leftX - shiftForCurrent) * current.weight) /
        mergedWeight;

      current = {
        startIndex: previous.startIndex,
        endIndex: current.endIndex,
        offsets: [
          ...previous.offsets,
          ...current.offsets.map((offset) => offset + shiftForCurrent),
        ],
        totalSpan: shiftForCurrent + current.totalSpan,
        leftX: mergedLeftX,
        weight: mergedWeight,
      };
    }

    stack.push(current);
  }

  for (const block of stack) {
    for (let offsetIndex = 0; offsetIndex < block.offsets.length; offsetIndex += 1) {
      const unit = units[block.startIndex + offsetIndex];
      unit.leftX = block.leftX + block.offsets[offsetIndex];
    }
  }
}

function getUnitMemberX(unit: HorizontalUnit, memberId: string): number {
  const memberIndex = unit.members.indexOf(memberId);
  return unit.leftX + Math.max(0, memberIndex) * PARTNER_HORIZONTAL_GAP;
}

function orderPartnerCluster(
  clusterIds: readonly string[],
  sameRowPartners: ReadonlyMap<string, string[]>,
  rootId?: string | null,
): string[] {
  if (clusterIds.length <= 1) {
    return [...clusterIds];
  }
  if (clusterIds.length === 2) {
    if (rootId && clusterIds[1] === rootId) {
      return [clusterIds[1], clusterIds[0]];
    }
    return [...clusterIds];
  }

  // Linearize multi-partner chains from an endpoint so shared partners sit in the middle.
  const clusterSet = new Set(clusterIds);
  const startId =
    clusterIds.find((id) => {
      const degree = (sameRowPartners.get(id) ?? []).filter((other) => clusterSet.has(other)).length;
      return degree <= 1;
    }) ?? clusterIds[0];

  const ordered: string[] = [];
  const visited = new Set<string>();
  const walk = (id: string) => {
    visited.add(id);
    ordered.push(id);
    const neighbors = (sameRowPartners.get(id) ?? []).filter((other) => clusterSet.has(other));
    for (const neighbor of neighbors) {
      if (!visited.has(neighbor)) {
        walk(neighbor);
      }
    }
  };
  walk(startId);
  for (const id of clusterIds) {
    if (!visited.has(id)) {
      ordered.push(id);
    }
  }
  return ordered;
}

function layoutConnectedComponent(
  componentIds: readonly string[],
  componentEdges: readonly RelationshipEdge[],
  rootId?: string | null,
): NodePositionMap {
  if (componentIds.length === 0) {
    return {};
  }
  if (componentIds.length === 1) {
    return { [componentIds[0]]: { x: 0, y: 0 } };
  }

  const indexById = new Map<string, number>(componentIds.map((id, index) => [id, index]));
  const { dagLinks, childrenByParent, parentsByChild } = buildAcyclicParentChildGraph(
    componentIds,
    componentEdges,
  );
  const levelById = assignGenerationLevels(componentIds, componentEdges, dagLinks);

  const sameRowPartners = new Map<string, string[]>();
  const allNeighbors = new Map<string, string[]>();
  for (const edge of componentEdges) {
    addToMapList(allNeighbors, edge.fromId, edge.toId);
    addToMapList(allNeighbors, edge.toId, edge.fromId);
    if (
      !isContradictoryFamilyEdge(edge) &&
      (isPartnerLabel(edge.fromLabel) || isPartnerLabel(edge.toLabel)) &&
      levelById.get(edge.fromId) === levelById.get(edge.toId)
    ) {
      addToMapList(sameRowPartners, edge.fromId, edge.toId);
      addToMapList(sameRowPartners, edge.toId, edge.fromId);
    }
  }

  let maxLevel = 0;
  for (const level of levelById.values()) {
    maxLevel = Math.max(maxLevel, level);
  }

  const unitsByLevel: HorizontalUnit[][] = Array.from({ length: maxLevel + 1 }, () => []);
  const unitByContactId = new Map<string, HorizontalUnit>();

  for (let level = 0; level <= maxLevel; level += 1) {
    const rowIds = componentIds.filter((id) => levelById.get(id) === level);
    const visitedInRow = new Set<string>();

    for (const contactId of rowIds) {
      if (visitedInRow.has(contactId)) {
        continue;
      }

      const cluster: string[] = [];
      const queue = [contactId];
      visitedInRow.add(contactId);
      for (let index = 0; index < queue.length; index += 1) {
        const current = queue[index];
        cluster.push(current);
        for (const partnerId of sameRowPartners.get(current) ?? []) {
          if (!visitedInRow.has(partnerId) && levelById.get(partnerId) === level) {
            visitedInRow.add(partnerId);
            queue.push(partnerId);
          }
        }
      }

      cluster.sort((left, right) => (indexById.get(left) ?? 0) - (indexById.get(right) ?? 0));
      const orderedMembers = orderPartnerCluster(cluster, sameRowPartners, rootId);

      const parentIdSet = new Set<string>();
      let hasChildren = false;
      for (const memberId of orderedMembers) {
        for (const parentId of parentsByChild.get(memberId) ?? []) {
          parentIdSet.add(parentId);
        }
        if ((childrenByParent.get(memberId)?.length ?? 0) > 0) {
          hasChildren = true;
        }
      }

      const parentIds = Array.from(parentIdSet).sort(
        (left, right) => (indexById.get(left) ?? 0) - (indexById.get(right) ?? 0),
      );
      const isAssociate = parentIds.length === 0 && !hasChildren && orderedMembers.length === 1;
      const unit: HorizontalUnit = {
        id: `unit-${level}-${orderedMembers[0]}`,
        members: orderedMembers,
        level,
        parentIds,
        parentKey: parentIds.join('|'),
        hasChildren,
        isAssociate,
        anchorMemberIndex: 0,
        desiredLeftX: 0,
        leftX: 0,
      };
      unitsByLevel[level].push(unit);
      for (const memberId of orderedMembers) {
        unitByContactId.set(memberId, unit);
      }
    }
  }

  // Order row 0 so families whose children marry each other in row 1 sit adjacent.
  const topRow = unitsByLevel[0];
  if (topRow.length > 1) {
    const unitLinks = new Map<string, Set<string>>();
    for (const childUnit of unitsByLevel[1] ?? []) {
      const parentUnits = new Set<string>();
      for (const parentId of childUnit.parentIds) {
        const parentUnit = unitByContactId.get(parentId);
        if (parentUnit && parentUnit.level === 0) {
          parentUnits.add(parentUnit.id);
        }
      }
      const list = Array.from(parentUnits);
      for (let left = 0; left < list.length; left += 1) {
        for (let right = left + 1; right < list.length; right += 1) {
          addToMapSet(unitLinks, list[left], list[right]);
          addToMapSet(unitLinks, list[right], list[left]);
        }
      }
    }

    const familyTop = topRow.filter((unit) => !unit.isAssociate);
    const associateTop = topRow.filter((unit) => unit.isAssociate);
    const orderedTop: HorizontalUnit[] = [];
    const placedTop = new Set<string>();
    const topById = new Map(familyTop.map((unit) => [unit.id, unit]));

    for (const unit of familyTop) {
      if (placedTop.has(unit.id)) {
        continue;
      }
      const queue = [unit];
      placedTop.add(unit.id);
      for (let index = 0; index < queue.length; index += 1) {
        const current = queue[index];
        orderedTop.push(current);
        for (const linkedId of unitLinks.get(current.id) ?? []) {
          const linkedUnit = topById.get(linkedId);
          if (linkedUnit && !placedTop.has(linkedUnit.id)) {
            placedTop.add(linkedUnit.id);
            queue.push(linkedUnit);
          }
        }
      }
    }
    orderedTop.push(...associateTop);
    unitsByLevel[0] = orderedTop;
  }

  const getPlacedMemberX = (contactId: string): number | null => {
    const unit = unitByContactId.get(contactId);
    if (!unit) {
      return null;
    }
    return getUnitMemberX(unit, contactId);
  };

  const getParentAnchorX = (unit: HorizontalUnit): number | null => {
    const xs = unit.parentIds
      .map((parentId) => getPlacedMemberX(parentId))
      .filter((value): value is number => value !== null);
    if (xs.length === 0) {
      return null;
    }
    return xs.reduce((sum, value) => sum + value, 0) / xs.length;
  };

  const getChildrenAnchorX = (unit: HorizontalUnit): number | null => {
    const childXSet = new Map<string, number>();
    for (const memberId of unit.members) {
      for (const childId of childrenByParent.get(memberId) ?? []) {
        const childX = getPlacedMemberX(childId);
        if (childX !== null) {
          childXSet.set(childId, childX);
        }
      }
    }
    if (childXSet.size === 0) {
      return null;
    }
    const values = Array.from(childXSet.values());
    return (Math.min(...values) + Math.max(...values)) / 2;
  };

  const orientCouplesInSiblingGroups = (rowUnits: HorizontalUnit[]) => {
    const byParentKey = new Map<string, HorizontalUnit[]>();
    for (const unit of rowUnits) {
      if (!unit.parentKey) {
        continue;
      }
      let siblings = byParentKey.get(unit.parentKey);
      if (!siblings) {
        siblings = [];
        byParentKey.set(unit.parentKey, siblings);
      }
      siblings.push(unit);
    }

    for (const siblings of byParentKey.values()) {
      siblings.forEach((unit, siblingIndex) => {
        if (unit.members.length !== 2) {
          const childIndex = unit.members.findIndex((id) => (parentsByChild.get(id)?.length ?? 0) > 0);
          unit.anchorMemberIndex = childIndex >= 0 ? childIndex : 0;
          return;
        }
        const [firstId, secondId] = unit.members;
        const firstHasParents = (parentsByChild.get(firstId)?.length ?? 0) > 0;
        const secondHasParents = (parentsByChild.get(secondId)?.length ?? 0) > 0;

        // Keep root on the left of its partner in focused tree view.
        if (rootId && (firstId === rootId || secondId === rootId)) {
          unit.members = firstId === rootId ? [firstId, secondId] : [secondId, firstId];
          const childIndex = unit.members.findIndex((id) => (parentsByChild.get(id)?.length ?? 0) > 0);
          unit.anchorMemberIndex = childIndex >= 0 ? childIndex : 0;
          return;
        }

        if (firstHasParents !== secondHasParents) {
          const childId = firstHasParents ? firstId : secondId;
          const spouseId = firstHasParents ? secondId : firstId;
          // Put married-in spouse on the outer flank so siblings stay adjacent beneath their parent hub.
          if (siblings.length > 1 && siblingIndex === 0) {
            unit.members = [spouseId, childId];
            unit.anchorMemberIndex = 1;
          } else {
            unit.members = [childId, spouseId];
            unit.anchorMemberIndex = 0;
          }
        } else if (firstHasParents && secondHasParents) {
          const firstParentXs = (parentsByChild.get(firstId) ?? [])
            .map((parentId) => getPlacedMemberX(parentId))
            .filter((value): value is number => value !== null);
          const secondParentXs = (parentsByChild.get(secondId) ?? [])
            .map((parentId) => getPlacedMemberX(parentId))
            .filter((value): value is number => value !== null);
          const firstAvgX =
            firstParentXs.length > 0
              ? firstParentXs.reduce((sum, value) => sum + value, 0) / firstParentXs.length
              : 0;
          const secondAvgX =
            secondParentXs.length > 0
              ? secondParentXs.reduce((sum, value) => sum + value, 0) / secondParentXs.length
              : 0;
          if (firstAvgX > secondAvgX + 0.5) {
            unit.members = [secondId, firstId];
          }
          unit.anchorMemberIndex = 0;
        } else {
          unit.anchorMemberIndex = 0;
        }
      });
    }
  };

  // Pass 1 (Top-down): order each row by parent hub X, keep associates on outer flanks, and pack cleanly.
  let runningX = 0;
  for (const unit of unitsByLevel[0]) {
    unit.desiredLeftX = runningX;
    unit.leftX = runningX;
    runningX += unitSpanWidth(unit) + SIBLING_HORIZONTAL_GAP;
  }
  packRowUnits(unitsByLevel[0]);

  for (let level = 1; level <= maxLevel; level += 1) {
    const rowUnits = unitsByLevel[level];
    if (rowUnits.length === 0) {
      continue;
    }

    const familyUnits = rowUnits.filter((unit) => !unit.isAssociate);
    const associateUnits = rowUnits.filter((unit) => unit.isAssociate);

    // Group sibling family units by their parent hub X while keeping deterministic contact order inside groups.
    const parentGroupOrder = new Map<string, number>();
    for (const unit of familyUnits) {
      const anchorX = getParentAnchorX(unit);
      if (anchorX !== null) {
        parentGroupOrder.set(unit.id, anchorX);
      } else {
        // Family unit without parents on this row (e.g. standalone parent of next generation): use neighbor average.
        const neighborXs: number[] = [];
        for (const memberId of unit.members) {
          for (const neighborId of allNeighbors.get(memberId) ?? []) {
            const neighborUnit = unitByContactId.get(neighborId);
            if (neighborUnit && neighborUnit.level < level) {
              neighborXs.push(getUnitMemberX(neighborUnit, neighborId));
            }
          }
        }
        parentGroupOrder.set(
          unit.id,
          neighborXs.length > 0
            ? neighborXs.reduce((sum, value) => sum + value, 0) / neighborXs.length
            : Number.MAX_SAFE_INTEGER,
        );
      }
    }

    familyUnits.sort((left, right) => {
      const diff = (parentGroupOrder.get(left.id) ?? 0) - (parentGroupOrder.get(right.id) ?? 0);
      if (Math.abs(diff) > 0.5) {
        return diff;
      }
      if (left.parentKey !== right.parentKey) {
        return left.parentKey.localeCompare(right.parentKey);
      }
      return (indexById.get(left.members[0]) ?? 0) - (indexById.get(right.members[0]) ?? 0);
    });

    orientCouplesInSiblingGroups(familyUnits);

    for (const unit of familyUnits) {
      const anchorX = getParentAnchorX(unit);
      if (anchorX !== null) {
        unit.desiredLeftX = anchorX - unit.anchorMemberIndex * PARTNER_HORIZONTAL_GAP;
      } else {
        unit.desiredLeftX = 0;
      }
    }
    packRowUnits(familyUnits);

    // Place non-family associates cleanly on the left or right flank nearest their connected contact.
    const leftAssociates: HorizontalUnit[] = [];
    const rightAssociates: HorizontalUnit[] = [];
    const familyCenterX =
      familyUnits.length > 0
        ? (familyUnits[0].leftX +
            familyUnits[familyUnits.length - 1].leftX +
            unitSpanWidth(familyUnits[familyUnits.length - 1])) /
          2
        : 0;

    // Resolve multi-hop associates via BFS from placed family units on this row.
    const sideByUnitId = new Map<string, { side: 'left' | 'right'; anchorX: number }>();
    const remainingAssociates = [...associateUnits];
    let progressed = true;
    while (remainingAssociates.length > 0 && progressed) {
      progressed = false;
      for (let index = remainingAssociates.length - 1; index >= 0; index -= 1) {
        const assocUnit = remainingAssociates[index];
        const assocId = assocUnit.members[0];
        let matchedSide: 'left' | 'right' | null = null;
        let matchedX: number | null = null;

        for (const neighborId of allNeighbors.get(assocId) ?? []) {
          const neighborUnit = unitByContactId.get(neighborId);
          if (!neighborUnit) {
            continue;
          }
          if (!neighborUnit.isAssociate) {
            matchedX = getUnitMemberX(neighborUnit, neighborId);
            matchedSide = matchedX > familyCenterX ? 'right' : 'left';
            break;
          }
          const resolvedNeighbor = sideByUnitId.get(neighborUnit.id);
          if (resolvedNeighbor) {
            matchedX = resolvedNeighbor.anchorX;
            matchedSide = resolvedNeighbor.side;
            break;
          }
        }

        if (matchedSide && matchedX !== null) {
          sideByUnitId.set(assocUnit.id, { side: matchedSide, anchorX: matchedX });
          remainingAssociates.splice(index, 1);
          progressed = true;
        }
      }
    }

    for (const assocUnit of associateUnits) {
      const info = sideByUnitId.get(assocUnit.id);
      if (info?.side === 'right') {
        assocUnit.desiredLeftX = info.anchorX + SIBLING_HORIZONTAL_GAP;
        rightAssociates.push(assocUnit);
      } else {
        assocUnit.desiredLeftX = (info?.anchorX ?? familyCenterX) - SIBLING_HORIZONTAL_GAP;
        leftAssociates.push(assocUnit);
      }
    }

    leftAssociates.sort((left, right) => left.desiredLeftX - right.desiredLeftX);
    rightAssociates.sort((left, right) => left.desiredLeftX - right.desiredLeftX);

    const combinedRow = [...leftAssociates, ...familyUnits, ...rightAssociates];
    unitsByLevel[level] = combinedRow;
    packRowUnits(combinedRow);
  }

  // Pass 2 (Bottom-up): center every parent unit over the midpoint of its direct children.
  for (let level = maxLevel - 1; level >= 0; level -= 1) {
    const rowUnits = unitsByLevel[level];
    if (rowUnits.length === 0) {
      continue;
    }
    for (const unit of rowUnits) {
      const childrenCenterX = getChildrenAnchorX(unit);
      if (childrenCenterX !== null) {
        unit.desiredLeftX = childrenCenterX - unitSpanWidth(unit) / 2;
      } else {
        unit.desiredLeftX = unit.leftX;
      }
    }
    packRowUnits(rowUnits);
  }

  // Pass 3 (Top-down refinement): recenter leaf sibling groups under their finalized parent hubs.
  for (let level = 1; level <= maxLevel; level += 1) {
    const rowUnits = unitsByLevel[level];
    if (rowUnits.length === 0) {
      continue;
    }
    for (const unit of rowUnits) {
      if (unit.hasChildren) {
        const childrenCenterX = getChildrenAnchorX(unit);
        unit.desiredLeftX =
          childrenCenterX !== null ? childrenCenterX - unitSpanWidth(unit) / 2 : unit.leftX;
      } else if (!unit.isAssociate) {
        const parentAnchorX = getParentAnchorX(unit);
        unit.desiredLeftX =
          parentAnchorX !== null
            ? parentAnchorX - unit.anchorMemberIndex * PARTNER_HORIZONTAL_GAP
            : unit.leftX;
      } else {
        unit.desiredLeftX = unit.leftX;
      }
    }
    packRowUnits(rowUnits);
  }

  const positions: NodePositionMap = {};
  for (let level = 0; level <= maxLevel; level += 1) {
    const rowY = level * GENERATION_ROW_GAP;
    for (const unit of unitsByLevel[level]) {
      unit.members.forEach((memberId, memberIndex) => {
        positions[memberId] = {
          x: Math.round(unit.leftX + memberIndex * PARTNER_HORIZONTAL_GAP),
          y: rowY,
        };
      });
    }
  }

  return positions;
}

function findConnectedComponents(
  contacts: readonly Contact[],
  edges: readonly RelationshipEdge[],
): string[][] {
  const contactIdSet = new Set(contacts.map((contact) => contact.id));
  const adjacency = new Map<string, string[]>();

  for (const edge of edges) {
    if (!contactIdSet.has(edge.fromId) || !contactIdSet.has(edge.toId) || edge.fromId === edge.toId) {
      continue;
    }
    addToMapList(adjacency, edge.fromId, edge.toId);
    addToMapList(adjacency, edge.toId, edge.fromId);
  }

  const visited = new Set<string>();
  const components: string[][] = [];

  for (const contact of contacts) {
    if (visited.has(contact.id)) {
      continue;
    }
    const component: string[] = [];
    const queue = [contact.id];
    visited.add(contact.id);
    for (let index = 0; index < queue.length; index += 1) {
      const current = queue[index];
      component.push(current);
      for (const neighbor of adjacency.get(current) ?? []) {
        if (!visited.has(neighbor)) {
          visited.add(neighbor);
          queue.push(neighbor);
        }
      }
    }
    components.push(component);
  }

  return components;
}

function isSpotClear(candidate: NodePosition, placed: readonly NodePosition[]): boolean {
  return placed.every(
    (point) =>
      Math.abs(point.x - candidate.x) >= MIN_CLEAR_X ||
      Math.abs(point.y - candidate.y) >= MIN_CLEAR_Y,
  );
}

function findClearSlotOnRow(
  desiredX: number,
  rowY: number,
  placed: readonly NodePosition[],
): NodePosition {
  const baseCandidate = { x: Math.round(desiredX), y: Math.round(rowY) };
  if (isSpotClear(baseCandidate, placed)) {
    return baseCandidate;
  }
  for (let step = 1; step <= 64; step += 1) {
    const rightCandidate = {
      x: Math.round(desiredX + step * SIBLING_HORIZONTAL_GAP),
      y: Math.round(rowY),
    };
    if (isSpotClear(rightCandidate, placed)) {
      return rightCandidate;
    }
    const leftCandidate = {
      x: Math.round(desiredX - step * SIBLING_HORIZONTAL_GAP),
      y: Math.round(rowY),
    };
    if (isSpotClear(leftCandidate, placed)) {
      return leftCandidate;
    }
  }
  return { x: Math.round(desiredX + 65 * SIBLING_HORIZONTAL_GAP), y: Math.round(rowY) };
}

export function computeAutoPositions(
  contacts: readonly Contact[],
  edges: readonly RelationshipEdge[],
  existingPositions: NodePositionMap = {},
): NodePositionMap {
  const positions: NodePositionMap = { ...existingPositions };
  if (contacts.length === 0) {
    return positions;
  }

  const unpositionedContacts = contacts.filter((contact) => !hasOwnPosition(positions, contact.id));
  if (unpositionedContacts.length === 0) {
    return positions;
  }

  const contactIdSet = new Set(contacts.map((contact) => contact.id));
  const validEdges = edges.filter(
    (edge) =>
      edge.fromId !== edge.toId && contactIdSet.has(edge.fromId) && contactIdSet.has(edge.toId),
  );
  const components = findConnectedComponents(contacts, validEdges);

  // Separate connected components into multi-node families and isolated singles.
  const multiNodeComponents = components
    .filter((component) => component.length > 1)
    .sort((left, right) => right.length - left.length);
  const isolatedContactIds = components
    .filter((component) => component.length === 1)
    .map((component) => component[0]);

  const placedPoints: NodePosition[] = Object.values(positions);
  let nextComponentLeftX =
    placedPoints.length > 0
      ? Math.max(...placedPoints.map((point) => point.x)) + COMPONENT_HORIZONTAL_GAP
      : AUTO_ORIGIN_X;
  const baseTopY =
    placedPoints.length > 0
      ? Math.min(...placedPoints.map((point) => point.y))
      : AUTO_ORIGIN_Y;

  for (const componentIds of multiNodeComponents) {
    const unplacedInComponent = componentIds.filter((id) => !hasOwnPosition(positions, id));
    if (unplacedInComponent.length === 0) {
      continue;
    }

    const componentIdSet = new Set(componentIds);
    const componentEdges = validEdges.filter(
      (edge) => componentIdSet.has(edge.fromId) && componentIdSet.has(edge.toId),
    );
    const hasExistingInComponent = unplacedInComponent.length < componentIds.length;

    if (!hasExistingInComponent) {
      const localLayout = layoutConnectedComponent(componentIds, componentEdges);
      const localPoints = Object.values(localLayout);
      const minLocalX = Math.min(...localPoints.map((point) => point.x));
      const maxLocalX = Math.max(...localPoints.map((point) => point.x));
      const minLocalY = Math.min(...localPoints.map((point) => point.y));

      const shiftX = nextComponentLeftX - minLocalX;
      const shiftY = baseTopY - minLocalY;

      for (const id of componentIds) {
        const localPoint = getOwnPosition(localLayout, id);
        if (!localPoint) {
          continue;
        }
        const placedPoint = {
          x: Math.round(localPoint.x + shiftX),
          y: Math.round(localPoint.y + shiftY),
        };
        positions[id] = placedPoint;
        placedPoints.push(placedPoint);
      }

      nextComponentLeftX = Math.round(maxLocalX + shiftX + COMPONENT_HORIZONTAL_GAP);
      continue;
    }

    // Partially positioned component: place missing contacts respecting parent-child Y and partner rows.
    const { childrenByParent, parentsByChild } = buildAcyclicParentChildGraph(
      componentIds,
      componentEdges,
    );
    const partnersByContact = new Map<string, string[]>();
    const neighborsByContact = new Map<string, string[]>();
    for (const edge of componentEdges) {
      addToMapList(neighborsByContact, edge.fromId, edge.toId);
      addToMapList(neighborsByContact, edge.toId, edge.fromId);
      if (
        !isContradictoryFamilyEdge(edge) &&
        (isPartnerLabel(edge.fromLabel) || isPartnerLabel(edge.toLabel))
      ) {
        addToMapList(partnersByContact, edge.fromId, edge.toId);
        addToMapList(partnersByContact, edge.toId, edge.fromId);
      }
    }

    const remaining = new Set(unplacedInComponent);
    const tryPlaceFamilyAnchored = (): boolean => {
      let placedAny = false;
      for (const contactId of Array.from(remaining)) {
        const placedParents = (parentsByChild.get(contactId) ?? [])
          .map((parentId) => getOwnPosition(positions, parentId))
          .filter((point): point is NodePosition => Boolean(point));
        const placedChildren = (childrenByParent.get(contactId) ?? [])
          .map((childId) => getOwnPosition(positions, childId))
          .filter((point): point is NodePosition => Boolean(point));
        const placedPartners = (partnersByContact.get(contactId) ?? [])
          .map((partnerId) => getOwnPosition(positions, partnerId))
          .filter((point): point is NodePosition => Boolean(point));

        let targetX: number;
        let targetY: number;

        if (placedParents.length > 0 && placedChildren.length > 0) {
          const maxParentY = Math.max(...placedParents.map((point) => point.y));
          const minChildY = Math.min(...placedChildren.map((point) => point.y));
          targetY =
            minChildY - maxParentY >= MIN_CLEAR_Y * 2
              ? Math.round((maxParentY + minChildY) / 2)
              : maxParentY + GENERATION_ROW_GAP;
          targetX =
            placedParents.reduce((sum, point) => sum + point.x, 0) / placedParents.length;
        } else if (placedParents.length > 0) {
          targetY = Math.max(...placedParents.map((point) => point.y)) + GENERATION_ROW_GAP;
          targetX =
            placedParents.reduce((sum, point) => sum + point.x, 0) / placedParents.length;
        } else if (placedChildren.length > 0) {
          targetY = Math.min(...placedChildren.map((point) => point.y)) - GENERATION_ROW_GAP;
          targetX =
            placedChildren.reduce((sum, point) => sum + point.x, 0) / placedChildren.length;
        } else if (placedPartners.length > 0) {
          targetY = placedPartners[0].y;
          targetX = placedPartners[0].x + PARTNER_HORIZONTAL_GAP;
        } else {
          continue;
        }

        const spot = findClearSlotOnRow(targetX, targetY, placedPoints);
        positions[contactId] = spot;
        placedPoints.push(spot);
        remaining.delete(contactId);
        placedAny = true;
      }
      return placedAny;
    };

    const tryPlaceGenericNeighbor = (): boolean => {
      for (const contactId of Array.from(remaining)) {
        const placedNeighbors = (neighborsByContact.get(contactId) ?? [])
          .map((neighborId) => getOwnPosition(positions, neighborId))
          .filter((point): point is NodePosition => Boolean(point));
        if (placedNeighbors.length === 0) {
          continue;
        }
        const spot = findClearSlotOnRow(
          placedNeighbors[0].x + SIBLING_HORIZONTAL_GAP,
          placedNeighbors[0].y,
          placedPoints,
        );
        positions[contactId] = spot;
        placedPoints.push(spot);
        remaining.delete(contactId);
        return true;
      }
      return false;
    };

    // Exhaust parent/child/partner placements before falling back to generic non-family neighbors.
    while (remaining.size > 0) {
      if (tryPlaceFamilyAnchored()) {
        continue;
      }
      if (tryPlaceGenericNeighbor()) {
        continue;
      }
      break;
    }

    for (const contactId of remaining) {
      const spot = findClearSlotOnRow(nextComponentLeftX, baseTopY, placedPoints);
      positions[contactId] = spot;
      placedPoints.push(spot);
      nextComponentLeftX = Math.max(nextComponentLeftX, spot.x + SIBLING_HORIZONTAL_GAP);
    }
  }

  // Lay out isolated unpositioned contacts cleanly in rows without overlapping existing cards.
  const unplacedIsolated = isolatedContactIds.filter((id) => !hasOwnPosition(positions, id));
  if (unplacedIsolated.length > 0) {
    const startX =
      placedPoints.length > 0
        ? Math.min(...placedPoints.map((point) => point.x))
        : AUTO_ORIGIN_X;
    const startY =
      placedPoints.length > 0
        ? Math.max(...placedPoints.map((point) => point.y)) + GENERATION_ROW_GAP
        : AUTO_ORIGIN_Y;
    const columns = Math.min(4, Math.max(2, Math.ceil(Math.sqrt(unplacedIsolated.length))));

    unplacedIsolated.forEach((contactId, index) => {
      const column = index % columns;
      const row = Math.floor(index / columns);
      const desiredX = startX + column * SIBLING_HORIZONTAL_GAP;
      const desiredY = startY + row * Math.round(GENERATION_ROW_GAP * 0.72);
      const spot = findClearSlotOnRow(desiredX, desiredY, placedPoints);
      positions[contactId] = spot;
      placedPoints.push(spot);
    });
  }

  return positions;
}

export function computeTreeLayout(
  contacts: readonly Contact[],
  edges: readonly RelationshipEdge[],
  rootId?: string | null,
): NodePositionMap {
  const contactsById = new Map(contacts.map((contact) => [contact.id, contact]));
  const rootContact = (rootId ? contactsById.get(rootId) : undefined) ?? contacts[0];
  if (!rootContact) {
    return {};
  }

  const contactIdSet = new Set(contacts.map((contact) => contact.id));
  const validEdges = edges.filter(
    (edge) =>
      edge.fromId !== edge.toId && contactIdSet.has(edge.fromId) && contactIdSet.has(edge.toId),
  );

  // Collect the full connected component of rootContact across all generations.
  const adjacency = new Map<string, string[]>();
  for (const edge of validEdges) {
    addToMapList(adjacency, edge.fromId, edge.toId);
    addToMapList(adjacency, edge.toId, edge.fromId);
  }

  const componentSet = new Set<string>([rootContact.id]);
  const bfsQueue = [rootContact.id];
  for (let index = 0; index < bfsQueue.length; index += 1) {
    const current = bfsQueue[index];
    for (const neighbor of adjacency.get(current) ?? []) {
      if (!componentSet.has(neighbor)) {
        componentSet.add(neighbor);
        bfsQueue.push(neighbor);
      }
    }
  }

  // Preserve original contact order within the connected component for deterministic layouts.
  const componentIds = contacts
    .filter((contact) => componentSet.has(contact.id))
    .map((contact) => contact.id);
  const componentEdges = validEdges.filter(
    (edge) => componentSet.has(edge.fromId) && componentSet.has(edge.toId),
  );

  const localLayout = layoutConnectedComponent(componentIds, componentEdges, rootContact.id);
  const rootPosition = getOwnPosition(localLayout, rootContact.id) ?? { x: 0, y: 0 };
  const shiftX = TREE_ROOT_CENTER_X - rootPosition.x;
  const shiftY = TREE_ROOT_CENTER_Y - rootPosition.y;

  const translatedLayout: NodePositionMap = {};
  for (const [contactId, point] of Object.entries(localLayout)) {
    translatedLayout[contactId] = {
      x: Math.round(point.x + shiftX),
      y: Math.round(point.y + shiftY),
    };
  }
  return translatedLayout;
}

export function getHiddenRedundantInferredEdgeIds(
  visibleContacts: readonly Contact[],
  visibleEdges: readonly RelationshipEdge[],
): Set<string> {
  const visibleIds = new Set(visibleContacts.map((contact) => contact.id));
  const visibleParentsByChild = new Map<string, Set<string>>();
  const visiblePartnersByContact = new Map<string, Set<string>>();
  const visibleManualSiblingsByContact = new Map<string, Set<string>>();

  for (const edge of visibleEdges) {
    if (
      !visibleIds.has(edge.fromId) ||
      !visibleIds.has(edge.toId) ||
      edge.fromId === edge.toId ||
      isContradictoryFamilyEdge(edge)
    ) {
      continue;
    }

    const parentChild = extractParentChildRelation(edge);
    if (parentChild) {
      addToMapSet(visibleParentsByChild, parentChild.childId, parentChild.parentId);
    }

    if (isPartnerLabel(edge.fromLabel) || isPartnerLabel(edge.toLabel)) {
      addToMapSet(visiblePartnersByContact, edge.fromId, edge.toId);
      addToMapSet(visiblePartnersByContact, edge.toId, edge.fromId);
    }

    if (
      edge.origin !== 'inferred' &&
      (isSiblingLabel(edge.fromLabel) || isSiblingLabel(edge.toLabel))
    ) {
      addToMapSet(visibleManualSiblingsByContact, edge.fromId, edge.toId);
      addToMapSet(visibleManualSiblingsByContact, edge.toId, edge.fromId);
    }
  }

  const hasSharedVisibleParent = (firstId: string, secondId: string): boolean => {
    const firstParents = visibleParentsByChild.get(firstId);
    const secondParents = visibleParentsByChild.get(secondId);
    if (!firstParents || !secondParents) {
      return false;
    }
    for (const parentId of firstParents) {
      if (secondParents.has(parentId)) {
        return true;
      }
    }
    return false;
  };

  const isVisiblyConnectedSiblingPair = (firstId: string, secondId: string): boolean =>
    hasSharedVisibleParent(firstId, secondId) ||
    Boolean(visibleManualSiblingsByContact.get(firstId)?.has(secondId));

  const hiddenEdgeIds = new Set<string>();
  for (const edge of visibleEdges) {
    if (
      edge.origin !== 'inferred' ||
      !visibleIds.has(edge.fromId) ||
      !visibleIds.has(edge.toId)
    ) {
      continue;
    }

    if (isSiblingLabel(edge.fromLabel) || isSiblingLabel(edge.toLabel)) {
      if (hasSharedVisibleParent(edge.fromId, edge.toId)) {
        hiddenEdgeIds.add(edge.id);
      }
      continue;
    }

    if (isInLawLabel(edge.fromLabel) || isInLawLabel(edge.toLabel)) {
      const partnersOfFrom = visiblePartnersByContact.get(edge.fromId);
      let connectedViaVisibleBranch = false;
      if (partnersOfFrom) {
        for (const partnerId of partnersOfFrom) {
          if (partnerId !== edge.toId && isVisiblyConnectedSiblingPair(partnerId, edge.toId)) {
            connectedViaVisibleBranch = true;
            break;
          }
        }
      }

      if (!connectedViaVisibleBranch) {
        const partnersOfTo = visiblePartnersByContact.get(edge.toId);
        if (partnersOfTo) {
          for (const partnerId of partnersOfTo) {
            if (partnerId !== edge.fromId && isVisiblyConnectedSiblingPair(partnerId, edge.fromId)) {
              connectedViaVisibleBranch = true;
              break;
            }
          }
        }
      }

      if (connectedViaVisibleBranch) {
        hiddenEdgeIds.add(edge.id);
      }
    }
  }

  return hiddenEdgeIds;
}

export function filterVisibleCanvasEdges(
  visibleContacts: readonly Contact[],
  visibleEdges: readonly RelationshipEdge[],
): RelationshipEdge[] {
  const hiddenIds = getHiddenRedundantInferredEdgeIds(visibleContacts, visibleEdges);
  if (hiddenIds.size === 0) {
    return [...visibleEdges];
  }
  return visibleEdges.filter((edge) => !hiddenIds.has(edge.id));
}

export function findCoupleBranches(
  visibleContacts: readonly Contact[],
  visibleEdges: readonly RelationshipEdge[],
): CoupleBranchesResult {
  const visibleIds = new Set(visibleContacts.map((contact) => contact.id));
  const partnerEdges = visibleEdges.filter(
    (edge) =>
      visibleIds.has(edge.fromId) &&
      visibleIds.has(edge.toId) &&
      !isContradictoryFamilyEdge(edge) &&
      isPartnerLabel(edge.fromLabel) &&
      isPartnerLabel(edge.toLabel),
  );

  const childrenByParentId = new Map<string, Map<string, RelationshipEdge>>();
  const addChildLink = (parentId: string, childId: string, edge: RelationshipEdge) => {
    let childMap = childrenByParentId.get(parentId);
    if (!childMap) {
      childMap = new Map<string, RelationshipEdge>();
      childrenByParentId.set(parentId, childMap);
    }
    childMap.set(childId, edge);
  };

  for (const edge of visibleEdges) {
    if (!visibleIds.has(edge.fromId) || !visibleIds.has(edge.toId)) {
      continue;
    }
    const relation = extractParentChildRelation(edge);
    if (relation) {
      addChildLink(relation.parentId, relation.childId, edge);
    }
  }

  const branches: CoupleBranch[] = [];
  const consumedEdgeIds = new Set<string>();

  for (const partnerEdge of partnerEdges) {
    if (consumedEdgeIds.has(partnerEdge.id)) {
      continue;
    }
    const firstParentChildren = childrenByParentId.get(partnerEdge.fromId);
    const secondParentChildren = childrenByParentId.get(partnerEdge.toId);
    if (!firstParentChildren || !secondParentChildren) {
      continue;
    }

    const sharedChildIds: string[] = [];
    const childEdgeIds: string[] = [];
    for (const [childId, edgeFromFirst] of firstParentChildren.entries()) {
      const edgeFromSecond = secondParentChildren.get(childId);
      if (!edgeFromSecond) {
        continue;
      }
      if (consumedEdgeIds.has(edgeFromFirst.id) || consumedEdgeIds.has(edgeFromSecond.id)) {
        continue;
      }
      sharedChildIds.push(childId);
      childEdgeIds.push(edgeFromFirst.id, edgeFromSecond.id);
    }

    if (sharedChildIds.length > 0) {
      const sampleChildEdge = visibleEdges.find((edge) => edge.id === childEdgeIds[0]);
      if (!sampleChildEdge) {
        continue;
      }
      consumedEdgeIds.add(partnerEdge.id);
      for (const edgeId of childEdgeIds) {
        consumedEdgeIds.add(edgeId);
      }
      branches.push({
        partnerEdge,
        partnerA: partnerEdge.fromId,
        partnerB: partnerEdge.toId,
        childIds: sharedChildIds,
        sampleChildEdge,
      });
    }
  }

  return { branches, consumedEdgeIds };
}

export function computeCoupleBranchGeometry(
  branch: CoupleBranch,
  positions: NodePositionMap,
  selectedContactId?: string | null,
): CoupleBranchGeometry | null {
  const positionA = getOwnPosition(positions, branch.partnerA);
  const positionB = getOwnPosition(positions, branch.partnerB);
  const childPositions = branch.childIds
    .map((childId) => getOwnPosition(positions, childId))
    .filter((position): position is NodePosition => Boolean(position));

  if (!positionA || !positionB || childPositions.length === 0) {
    return null;
  }

  const hubX = Math.round((positionA.x + positionB.x) / 2);
  const hubY = Math.round((positionA.y + positionB.y) / 2);
  const averageChildY =
    childPositions.reduce((sum, position) => sum + position.y, 0) / childPositions.length;
  const goingDown = averageChildY >= hubY;
  const childYValues = childPositions.map((position) => position.y);
  const branchY = Math.round(
    goingDown
      ? hubY + Math.max(58, (Math.min(...childYValues) - hubY) * 0.54)
      : hubY - Math.max(58, (hubY - Math.max(...childYValues)) * 0.54),
  );

  const childXValues = childPositions.map((position) => position.x);
  const railCenterX = Math.round((Math.min(...childXValues) + Math.max(...childXValues)) / 2);

  const hubPoint = { x: hubX, y: hubY };
  const partnerPath = buildRoundedOrthogonalPath([
    positionA,
    { x: hubX, y: positionA.y },
    { x: hubX, y: positionB.y },
    positionB,
  ]);

  const familyPath = childPositions
    .map((childPosition) =>
      buildRoundedOrthogonalPath([
        hubPoint,
        { x: hubX, y: branchY },
        { x: childPosition.x, y: branchY },
        childPosition,
      ]),
    )
    .join(' ');

  const isSelectedChild = Boolean(selectedContactId && branch.childIds.includes(selectedContactId));
  const familyLabel =
    childPositions.length > 1 ? 'Hijos' : isSelectedChild ? 'Padres' : 'Hijo/a';

  return {
    branch,
    hubPoint,
    partnerPath,
    partnerLabel: getRelationInfo(branch.partnerEdge.fromLabel).label,
    partnerLabelPoint: { x: hubX, y: hubY - 22 },
    familyPath,
    familyLabel,
    familyLabelPoint: { x: railCenterX, y: branchY },
    branchY,
  };
}
