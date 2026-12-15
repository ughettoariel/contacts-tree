import {
  RELATION_CATALOG,
  getRelationInfo,
  fullName,
  randomId,
  syncRelationsArrayFromEdges,
  inferEdgesFromRelations,
  computeAutoPositions,
  computePendingDiffs,
  createInitialDemoData
} from './data-model.js';
import {
  hasActiveGoogleToken,
  requestGoogleAccessToken,
  signOutGoogle,
  pullGoogleContacts,
  applyGoogleDiffs
} from './google-api.js';
import { exportContactsToVCard, parseVCardText } from './vcard.js';

// Conditional polyfill for popover when native support is missing
if (!Object.hasOwn(HTMLElement.prototype, 'popover')) {
  import('https://unpkg.com/@oddbird/popover-polyfill@latest/dist/popover.min.js').catch(() => {});
}

// Safari fallback for <dialog closedby="any">
if (!('closedBy' in HTMLDialogElement.prototype)) {
  const isOutside = (event, dialog) => {
    const rect = dialog.getBoundingClientRect();
    return (
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    );
  };
  for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (event) => {
      pressedOutside = isOutside(event, dialog);
    });
    dialog.addEventListener('pointerup', (event) => {
      if (pressedOutside && isOutside(event, dialog)) dialog.close();
    });
  }
}

// Sync aria-invalid and aria-describedby with :user-invalid
const announcer = document.getElementById('live-announcer');
const flaggedFields = new WeakSet();
const announcedFields = new WeakSet();
let announceTimer;
let lastAnnouncedField;

function linkFieldError(element, shown) {
  const errorId = element.dataset.error;
  if (!errorId) return;
  const ids = (element.getAttribute('aria-describedby') || '')
    .split(/\s+/)
    .filter((id) => id && id !== errorId);
  if (shown) ids.push(errorId);
  if (ids.length) element.setAttribute('aria-describedby', ids.join(' '));
  else element.removeAttribute('aria-describedby');
}

function syncFieldAria(element, announce = false) {
  if (!element?.matches?.('input, select, textarea')) return;
  const supportsUserInvalid = CSS.supports('selector(:user-invalid)');
  const invalid = supportsUserInvalid
    ? element.matches(':user-invalid')
    : element.classList.contains('user-invalid-fallback');
  if (invalid) {
    if (announce && !announcedFields.has(element)) {
      const errorNode = element.dataset.error ? document.getElementById(element.dataset.error) : null;
      if (errorNode) {
        clearTimeout(announceTimer);
        announcer.textContent = '';
        lastAnnouncedField = element;
        announceTimer = setTimeout(() => {
          announcer.textContent = errorNode.textContent.trim();
        }, 400);
        announcedFields.add(element);
      }
    }
    element.setAttribute('aria-invalid', 'true');
    linkFieldError(element, true);
    flaggedFields.add(element);
  } else if (flaggedFields.has(element) || element.getAttribute('aria-invalid') !== 'true') {
    element.setAttribute('aria-invalid', 'false');
    linkFieldError(element, false);
    flaggedFields.delete(element);
    announcedFields.delete(element);
    if (lastAnnouncedField === element) {
      clearTimeout(announceTimer);
      announcer.textContent = '';
    }
  }
}

document.querySelectorAll('input, select, textarea').forEach((el) => syncFieldAria(el));
document.addEventListener('blur', (event) => syncFieldAria(event.target, true), true);
document.addEventListener('input', (event) => {
  if (event.target.hasAttribute?.('aria-invalid')) syncFieldAria(event.target);
});
document.addEventListener('invalid', (event) => {
  announcedFields.add(event.target);
  syncFieldAria(event.target);
}, true);

// localStorage keys (only non-sensitive UI state and public Client ID; never OAuth tokens)
const STORAGE_KEYS = {
  clientId: 'contacts_tree_google_client_id',
  demoBucket: 'contacts_tree_demo_v1',
  googlePositions: 'contacts_tree_google_positions_v1',
  googleEdges: 'contacts_tree_google_edges_v1',
  vcardBucket: 'contacts_tree_vcard_v1'
};

function loadJsonStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function saveJsonStorage(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors
  }
}

// Workspace buckets
const buckets = {
  demo: loadJsonStorage(STORAGE_KEYS.demoBucket, null) || createInitialDemoData(),
  google: {
    contacts: [],
    edges: loadJsonStorage(STORAGE_KEYS.googleEdges, []),
    positions: loadJsonStorage(STORAGE_KEYS.googlePositions, {}),
    baselineContacts: []
  },
  vcard: loadJsonStorage(STORAGE_KEYS.vcardBucket, null) || {
    contacts: [],
    edges: [],
    positions: {},
    baselineContacts: []
  }
};

const state = {
  activeMode: 'demo',
  layoutMode: 'graph',
  graphFilter: 'all',
  pinnedIds: new Set(),
  googleClientId: localStorage.getItem(STORAGE_KEYS.clientId) || '',
  selectedId: null,
  treeRootId: null,
  connectSourceId: null,
  cardDirty: false,
  camera: { x: 40, y: 20, scale: 1 }
};

function currentBucket() {
  return buckets[state.activeMode];
}

function persistActiveBucket() {
  if (state.activeMode === 'demo') {
    saveJsonStorage(STORAGE_KEYS.demoBucket, buckets.demo);
  } else if (state.activeMode === 'google') {
    saveJsonStorage(STORAGE_KEYS.googlePositions, buckets.google.positions);
    saveJsonStorage(STORAGE_KEYS.googleEdges, buckets.google.edges);
  } else if (state.activeMode === 'vcard') {
    saveJsonStorage(STORAGE_KEYS.vcardBucket, buckets.vcard);
  }
}

const AVATAR_COLORS = ['#2347d5', '#0f766e', '#9a3412', '#6d28d9', '#be185d', '#1d4ed8', '#334155', '#0e7490'];
const EDGE_COLORS = {
  partner: '#c23b5a',
  family: '#0f766e',
  work: '#2347d5',
  social: '#b45309',
  custom: '#64748b'
};

// DOM references
const viewport = document.getElementById('graph-viewport');
const world = document.getElementById('graph-world');
const edgesSvg = document.getElementById('edges-svg');
const nodesLayer = document.getElementById('nodes-layer');
const contactCountEl = document.getElementById('contact-count');
const syncBtn = document.getElementById('sync-btn');
const syncCounter = document.getElementById('sync-counter');
const searchInput = document.getElementById('search-input');
const searchResults = document.getElementById('search-results');

const connectBanner = document.getElementById('connect-banner');
const connectBannerText = document.getElementById('connect-banner-text');
const statusBanner = document.getElementById('status-banner');
const statusBannerText = document.getElementById('status-banner-text');

const inspectorEmpty = document.getElementById('inspector-empty');
const inspectorContent = document.getElementById('inspector-content');
const inspectorAvatar = document.getElementById('inspector-avatar');
const inspectorName = document.getElementById('inspector-name');
const inspectorSubtitle = document.getElementById('inspector-subtitle');
const inspectorAccount = document.getElementById('inspector-account');
const relationsList = document.getElementById('relations-list');
const relationsCount = document.getElementById('relations-count');
const relationsEmpty = document.getElementById('relations-empty');
const cardForm = document.getElementById('card-form');
const cardDirtyIndicator = document.getElementById('card-dirty-indicator');
const removePhotoBtn = document.getElementById('remove-photo-btn');
const demoFooter = document.getElementById('demo-footer');
const googleFooter = document.getElementById('google-footer');
const vcardFooter = document.getElementById('vcard-footer');
const fieldNotesLabel = document.getElementById('field-notes-label');
const notesHint = document.getElementById('notes-hint');
const graphFilterGroup = document.getElementById('graph-filter-group');

const connectDialog = document.getElementById('connect-dialog');
const connectForm = document.getElementById('connect-form');
const connectFromSelect = document.getElementById('connect-from-select');
const connectToSelect = document.getElementById('connect-to-select');
const connectTypeSelect = document.getElementById('connect-type-select');
const connectInverseSelect = document.getElementById('connect-inverse-select');
const connectCustomFromWrap = document.getElementById('connect-custom-from-wrap');
const connectCustomFrom = document.getElementById('connect-custom-from');
const connectCustomToWrap = document.getElementById('connect-custom-to-wrap');
const connectCustomTo = document.getElementById('connect-custom-to');
const reciprocalPreview = document.getElementById('reciprocal-preview');

const newContactDialog = document.getElementById('new-contact-dialog');
const newContactForm = document.getElementById('new-contact-form');
const googleDialog = document.getElementById('google-dialog');
const googleConnectForm = document.getElementById('google-connect-form');
const googleOriginText = document.getElementById('google-origin-text');
const googleClientIdInput = document.getElementById('google-client-id-input');
const googleSignInBtn = document.getElementById('google-signin-btn');
const vcardDialog = document.getElementById('vcard-dialog');

const syncDialog = document.getElementById('sync-dialog');
const syncDialogDescription = document.getElementById('sync-dialog-description');
const syncDiffList = document.getElementById('sync-diff-list');
const confirmSyncBtn = document.getElementById('confirm-sync-btn');
const toastRegion = document.getElementById('toast-region');

function initials(contact) {
  const name = fullName(contact);
  const parts = name.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return name.slice(0, 2).toUpperCase();
}

function avatarColor(id) {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) {
    hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  }
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
}

function showStatusError(message) {
  statusBannerText.textContent = message;
  statusBanner.hidden = false;
}

function showToast(message) {
  if (document.querySelector('dialog[open]')) return;

  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.setAttribute('popover', 'manual');
  const toastId = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  toast.id = toastId;

  const text = document.createElement('span');
  text.textContent = message;

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'toast-close';
  closeBtn.textContent = 'Cerrar';
  closeBtn.setAttribute('popovertarget', toastId);
  closeBtn.setAttribute('popovertargetaction', 'hide');

  toast.append(text, closeBtn);
  toastRegion.append(toast);

  if (typeof toast.showPopover === 'function') {
    toast.showPopover();
  } else {
    toast.classList.add(':popover-open');
  }

  if (typeof document.ariaNotify === 'function') {
    document.ariaNotify(message);
  } else {
    announcer.textContent = '';
    setTimeout(() => {
      announcer.textContent = message;
    }, 50);
  }

  let hideTimer = null;
  const scheduleHide = () => {
    hideTimer = setTimeout(() => {
      if (toast.contains(document.activeElement)) return;
      if (typeof toast.hidePopover === 'function' && toast.matches(':popover-open')) {
        toast.hidePopover();
      } else {
        toast.remove();
      }
    }, 4500);
  };

  toast.addEventListener('toggle', (event) => {
    if (event.newState === 'closed') {
      clearTimeout(hideTimer);
      toast.remove();
    }
  });
  toast.addEventListener('focusout', scheduleHide);
  scheduleHide();
}

function downloadFile(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Camera and layouts
function applyCamera() {
  world.style.transform = `translate(${state.camera.x}px, ${state.camera.y}px) scale(${state.camera.scale})`;
}

function computeTreeLayout(rootId) {
  const bucket = currentBucket();
  const layout = {};
  const byId = new Map(bucket.contacts.map((c) => [c.id, c]));
  const root = byId.get(rootId) || bucket.contacts[0];
  if (!root) return layout;

  const visited = new Set([root.id]);
  const centerX = 560;
  const centerY = 340;
  layout[root.id] = { x: centerX, y: centerY };

  const directEdges = bucket.edges.filter((e) => e.fromId === root.id || e.toId === root.id);
  const above = [];
  const beside = [];
  const below = [];

  for (const edge of directEdges) {
    const otherId = edge.fromId === root.id ? edge.toId : edge.fromId;
    const labelFromRoot = (edge.fromId === root.id ? edge.fromLabel : edge.toLabel).toLowerCase();
    if (visited.has(otherId) || !byId.has(otherId)) continue;
    visited.add(otherId);
    if (['father', 'mother', 'parent', 'manager'].includes(labelFromRoot)) {
      above.push(otherId);
    } else if (['son', 'daughter', 'child', 'hijo', 'hija', 'assistant'].includes(labelFromRoot)) {
      below.push(otherId);
    } else {
      beside.push(otherId);
    }
  }

  const spreadRow = (ids, y, gap = 225) => {
    const startX = centerX - ((ids.length - 1) * gap) / 2;
    ids.forEach((id, index) => {
      layout[id] = { x: Math.round(startX + index * gap), y };
    });
  };

  if (above.length) spreadRow(above, centerY - 170);
  if (below.length) spreadRow(below, centerY + 170);

  beside.forEach((id, index) => {
    const side = index % 2 === 0 ? 1 : -1;
    const step = Math.floor(index / 2) + 1;
    layout[id] = {
      x: centerX + side * (235 * step),
      y: centerY + (step > 1 ? (index % 2 === 0 ? -45 : 45) : 0)
    };
  });

  const level1Ids = [...above, ...beside, ...below];
  const level2 = [];
  for (const parentId of level1Ids) {
    for (const edge of bucket.edges) {
      const otherId = edge.fromId === parentId ? edge.toId : edge.toId === parentId ? edge.fromId : null;
      if (!otherId || visited.has(otherId) || !byId.has(otherId)) continue;
      visited.add(otherId);
      level2.push({ id: otherId, anchorId: parentId });
    }
  }

  level2.forEach((entry, index) => {
    const anchor = layout[entry.anchorId];
    const dirX = anchor.x >= centerX ? 1 : -1;
    const dirY = anchor.y < centerY ? -1 : anchor.y > centerY ? 1 : 0;
    layout[entry.id] = {
      x: Math.round(anchor.x + (dirY === 0 ? dirX * 225 : (index % 2 === 0 ? -105 : 105))),
      y: Math.round(anchor.y + (dirY === 0 ? (index % 2 === 0 ? -95 : 95) : dirY * 140))
    };
  });

  return layout;
}

function getVisibleGraph() {
  const bucket = currentBucket();
  if (state.layoutMode === 'tree' && (state.treeRootId || state.selectedId)) {
    const rootId = state.treeRootId || state.selectedId;
    const positions = computeTreeLayout(rootId);
    const visibleIds = new Set(Object.keys(positions));
    return {
      contacts: bucket.contacts.filter((c) => visibleIds.has(c.id)),
      edges: bucket.edges.filter((e) => visibleIds.has(e.fromId) && visibleIds.has(e.toId)),
      positions
    };
  }
  if (state.graphFilter === 'connected' && bucket.contacts.length > 25) {
    const connectedIds = new Set(state.pinnedIds);
    if (state.selectedId) connectedIds.add(state.selectedId);
    for (const edge of bucket.edges) {
      connectedIds.add(edge.fromId);
      connectedIds.add(edge.toId);
    }
    if (connectedIds.size <= 1) {
      for (const c of bucket.contacts.slice(0, 25)) connectedIds.add(c.id);
    }
    return {
      contacts: bucket.contacts.filter((c) => connectedIds.has(c.id)),
      edges: bucket.edges.filter((e) => connectedIds.has(e.fromId) && connectedIds.has(e.toId)),
      positions: bucket.positions
    };
  }
  return {
    contacts: bucket.contacts,
    edges: bucket.edges,
    positions: bucket.positions
  };
}

function fitToView() {
  const { contacts, positions } = getVisibleGraph();
  if (contacts.length === 0) return;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const c of contacts) {
    const p = positions[c.id];
    if (!p) continue;
    minX = Math.min(minX, p.x - 100);
    maxX = Math.max(maxX, p.x + 100);
    minY = Math.min(minY, p.y - 45);
    maxY = Math.max(maxY, p.y + 45);
  }
  if (!Number.isFinite(minX)) return;
  const rect = viewport.getBoundingClientRect();
  const pad = 64;
  const width = Math.max(maxX - minX, 260);
  const height = Math.max(maxY - minY, 200);
  const scale = Math.min(1.15, Math.max(0.35, Math.min((rect.width - pad * 2) / width, (rect.height - pad * 2) / height)));
  state.camera.scale = scale;
  state.camera.x = Math.round((rect.width - width * scale) / 2 - minX * scale);
  state.camera.y = Math.round((rect.height - height * scale) / 2 - minY * scale);
  applyCamera();
}

function getPendingDiffsForActive() {
  const bucket = currentBucket();
  return computePendingDiffs(bucket.contacts, bucket.baselineContacts);
}

// Rendering
function renderGraph() {
  const { contacts, edges, positions } = getVisibleGraph();
  const pendingSet = new Set(getPendingDiffsForActive().map((d) => d.id));
  const selectedId = state.selectedId;
  const neighborSet = new Set();

  if (selectedId) {
    for (const edge of edges) {
      if (edge.fromId === selectedId) neighborSet.add(edge.toId);
      if (edge.toId === selectedId) neighborSet.add(edge.fromId);
    }
  }

  edgesSvg.innerHTML = '';
  const svgNS = 'http://www.w3.org/2000/svg';

  for (const edge of edges) {
    const p1 = positions[edge.fromId];
    const p2 = positions[edge.toId];
    if (!p1 || !p2) continue;

    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const mx = (p1.x + p2.x) / 2;
    const my = (p1.y + p2.y) / 2;
    const curveOffset = Math.min(34, Math.hypot(dx, dy) * 0.12);
    const nx = -dy / (Math.hypot(dx, dy) || 1);
    const ny = dx / (Math.hypot(dx, dy) || 1);
    const cx = mx + nx * curveOffset;
    const cy = my + ny * curveOffset;

    const info = getRelationInfo(edge.fromLabel);
    const color = EDGE_COLORS[info.category] || EDGE_COLORS.custom;
    const touchesSelected = selectedId && (edge.fromId === selectedId || edge.toId === selectedId);

    const path = document.createElementNS(svgNS, 'path');
    path.setAttribute('d', `M ${p1.x} ${p1.y} Q ${cx} ${cy} ${p2.x} ${p2.y}`);
    path.setAttribute('stroke', color);
    path.classList.add('edge-path');
    if (touchesSelected) path.classList.add('is-highlighted');
    else if (selectedId) path.classList.add('is-dimmed');
    edgesSvg.append(path);

    if (touchesSelected || contacts.length <= 14) {
      const labelText =
        selectedId === edge.toId
          ? getRelationInfo(edge.toLabel).label
          : getRelationInfo(edge.fromLabel).label;

      const labelX = Math.round(0.25 * p1.x + 0.5 * cx + 0.25 * p2.x);
      const labelY = Math.round(0.25 * p1.y + 0.5 * cy + 0.25 * p2.y);

      const group = document.createElementNS(svgNS, 'g');
      const padX = Math.max(58, labelText.length * 7.8 + 18);
      const rect = document.createElementNS(svgNS, 'rect');
      rect.setAttribute('x', String(labelX - padX / 2));
      rect.setAttribute('y', String(labelY - 12));
      rect.setAttribute('width', String(padX));
      rect.setAttribute('height', '24');
      rect.setAttribute('rx', '12');
      rect.classList.add('edge-label-bg');

      const text = document.createElementNS(svgNS, 'text');
      text.setAttribute('x', String(labelX));
      text.setAttribute('y', String(labelY));
      text.classList.add('edge-label-text');
      text.textContent = labelText;

      if (selectedId && !touchesSelected) {
        group.setAttribute('opacity', '0.28');
      }

      group.append(rect, text);
      edgesSvg.append(group);
    }
  }

  nodesLayer.innerHTML = '';
  for (const contact of contacts) {
    const pos = positions[contact.id];
    if (!pos) continue;

    const card = document.createElement('div');
    card.className = 'node-card';
    card.dataset.id = contact.id;
    card.style.left = `${pos.x}px`;
    card.style.top = `${pos.y}px`;
    card.setAttribute('role', 'button');
    card.setAttribute('tabindex', '0');

    if (contact.id === selectedId) card.classList.add('is-selected');
    else if (neighborSet.has(contact.id)) card.classList.add('is-neighbor');
    else if (selectedId) card.classList.add('is-dimmed');
    if (pendingSet.has(contact.id)) card.classList.add('has-pending');

    const avatar = document.createElement('div');
    avatar.className = 'node-avatar';
    const photoSrc = contact.photoBase64 || (!contact.photoRemoved ? contact.photoUrl : null);
    if (photoSrc) {
      const img = document.createElement('img');
      img.src = photoSrc;
      img.referrerPolicy = 'no-referrer';
      img.alt = '';
      avatar.append(img);
    } else {
      avatar.style.backgroundColor = avatarColor(contact.id);
      avatar.textContent = initials(contact);
    }

    const meta = document.createElement('div');
    meta.className = 'node-meta';

    const nameEl = document.createElement('div');
    nameEl.className = 'node-name';
    nameEl.textContent = fullName(contact);

    const subEl = document.createElement('div');
    subEl.className = 'node-sub';
    subEl.textContent = contact.jobTitle || contact.organizationName || contact.nickname || 'Contacto';

    meta.append(nameEl, subEl);
    card.append(avatar, meta);
    attachNodeInteractions(card, contact);
    nodesLayer.append(card);
  }
}

function attachNodeInteractions(card, contact) {
  let startX = 0;
  let startY = 0;
  let origX = 0;
  let origY = 0;
  let dragged = false;

  card.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    card.setPointerCapture(event.pointerId);
    startX = event.clientX;
    startY = event.clientY;
    const currentPos = currentBucket().positions[contact.id] || { x: 400, y: 300 };
    origX = currentPos.x;
    origY = currentPos.y;
    dragged = false;
  });

  card.addEventListener('pointermove', (event) => {
    if (!card.hasPointerCapture(event.pointerId)) return;
    if (state.layoutMode === 'tree') return;
    const dx = (event.clientX - startX) / state.camera.scale;
    const dy = (event.clientY - startY) / state.camera.scale;
    if (Math.hypot(dx, dy) > 4) {
      dragged = true;
      currentBucket().positions[contact.id] = { x: Math.round(origX + dx), y: Math.round(origY + dy) };
      renderGraph();
    }
  });

  card.addEventListener('pointerup', (event) => {
    if (card.hasPointerCapture(event.pointerId)) {
      card.releasePointerCapture(event.pointerId);
    }
    if (dragged) {
      persistActiveBucket();
      return;
    }

    if (state.connectSourceId && state.connectSourceId !== contact.id) {
      const fromId = state.connectSourceId;
      exitConnectMode();
      openConnectDialog(fromId, contact.id);
      return;
    }

    selectContact(contact.id);
  });

  card.addEventListener('dblclick', (event) => {
    event.stopPropagation();
    state.treeRootId = contact.id;
    state.selectedId = contact.id;
    setLayoutMode('tree');
  });

  card.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      selectContact(contact.id);
    }
  });
}

function renderInspector() {
  const bucket = currentBucket();
  const contact = bucket.contacts.find((c) => c.id === state.selectedId);
  if (!contact) {
    inspectorEmpty.hidden = false;
    inspectorContent.hidden = true;
    return;
  }

  inspectorEmpty.hidden = true;
  inspectorContent.hidden = false;

  inspectorAvatar.innerHTML = '';
  const photoSrc = contact.photoBase64 || (!contact.photoRemoved ? contact.photoUrl : null);
  if (photoSrc) {
    const img = document.createElement('img');
    img.src = photoSrc;
    img.referrerPolicy = 'no-referrer';
    img.alt = `Foto de ${fullName(contact)}`;
    inspectorAvatar.style.backgroundColor = 'transparent';
    inspectorAvatar.append(img);
    removePhotoBtn.hidden = false;
  } else {
    inspectorAvatar.style.backgroundColor = avatarColor(contact.id);
    inspectorAvatar.textContent = initials(contact);
    removePhotoBtn.hidden = true;
  }

  inspectorName.textContent = fullName(contact);
  inspectorSubtitle.textContent = [contact.jobTitle, contact.organizationName].filter(Boolean).join(', ') || 'Sin empresa cargada';
  inspectorAccount.textContent = `Origen: ${contact.containerName || 'Demo'}`;

  const byId = new Map(bucket.contacts.map((c) => [c.id, c]));
  const contactEdges = bucket.edges.filter((e) => e.fromId === contact.id || e.toId === contact.id);
  relationsCount.textContent = String(contactEdges.length);
  relationsList.innerHTML = '';
  relationsEmpty.hidden = contactEdges.length > 0;

  for (const edge of contactEdges) {
    const isFrom = edge.fromId === contact.id;
    const other = byId.get(isFrom ? edge.toId : edge.fromId);
    if (!other) continue;
    const labelHere = getRelationInfo(isFrom ? edge.fromLabel : edge.toLabel).label;
    const labelThere = getRelationInfo(isFrom ? edge.toLabel : edge.fromLabel).label;

    const li = document.createElement('li');
    li.className = 'relation-row';

    const info = document.createElement('div');
    info.className = 'relation-info';

    const jumpBtn = document.createElement('button');
    jumpBtn.type = 'button';
    jumpBtn.className = 'relation-target-btn';
    jumpBtn.textContent = `${labelHere}: ${fullName(other)}`;
    jumpBtn.addEventListener('click', () => {
      state.pinnedIds.add(other.id);
      selectContact(other.id);
      if (state.layoutMode === 'tree') {
        state.treeRootId = other.id;
        renderAll({ autoFit: true });
      }
    });

    const pairMeta = document.createElement('div');
    pairMeta.className = 'relation-pair-meta';
    pairMeta.textContent = `En ${other.givenName || fullName(other)}: ${labelThere}`;

    info.append(jumpBtn, pairMeta);

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'relation-remove-btn';
    removeBtn.textContent = 'Quitar';
    removeBtn.addEventListener('click', () => {
      bucket.edges = bucket.edges.filter((e) => e.id !== edge.id);
      syncRelationsArrayFromEdges(bucket.contacts, bucket.edges);
      persistActiveBucket();
      renderAll();
      showToast('Conexión eliminada de ambas fichas.');
    });

    li.append(info, removeBtn);
    relationsList.append(li);
  }

  cardForm.givenName.value = contact.givenName || '';
  cardForm.familyName.value = contact.familyName || '';
  cardForm.nickname.value = contact.nickname || '';
  cardForm.birthday.value = contact.birthday && !contact.birthday.startsWith('0000') ? contact.birthday : '';
  cardForm.organizationName.value = contact.organizationName || '';
  cardForm.jobTitle.value = contact.jobTitle || '';
  cardForm.phone.value = contact.phones?.[0]?.value || '';
  cardForm.email.value = contact.emails?.[0]?.value || '';
  cardForm.notes.value = contact.notes || '';

  state.cardDirty = false;
  cardDirtyIndicator.hidden = true;
  demoFooter.hidden = state.activeMode !== 'demo';
  googleFooter.hidden = state.activeMode !== 'google';
  vcardFooter.hidden = state.activeMode !== 'vcard';

  if (state.activeMode === 'google') {
    fieldNotesLabel.textContent = 'Notas de Google Contacts';
    notesHint.textContent = 'Se sincronizan directo con Google Contacts y bajan a tu iPhone.';
  } else if (state.activeMode === 'vcard') {
    fieldNotesLabel.textContent = 'Notas de la tarjeta';
    notesHint.textContent = 'Se incluyen en el archivo .vcf que exportes para Apple Contacts.';
  } else {
    fieldNotesLabel.textContent = 'Notas';
    notesHint.textContent = 'En modo Demo se guardan en localStorage.';
  }
}

function renderTopbar() {
  const bucket = currentBucket();
  const diffs = getPendingDiffsForActive();
  contactCountEl.textContent = `${bucket.contacts.length} contactos`;

  const count = diffs.length;
  syncBtn.disabled = count === 0;
  syncCounter.hidden = count === 0;
  syncCounter.textContent = String(count);

  const sourceRadio = document.querySelector(`input[name="source-mode"][value="${state.activeMode}"]`);
  if (sourceRadio) sourceRadio.checked = true;

  const layoutRadio = document.querySelector(`input[name="layout-mode"][value="${state.layoutMode}"]`);
  if (layoutRadio) layoutRadio.checked = true;

  graphFilterGroup.hidden = bucket.contacts.length <= 25 || state.layoutMode === 'tree';
  const filterRadio = document.querySelector(`input[name="graph-filter"][value="${state.graphFilter}"]`);
  if (filterRadio) filterRadio.checked = true;
}

function renderAll({ autoFit = false } = {}) {
  const bucket = currentBucket();
  if (!state.selectedId || !bucket.contacts.some((c) => c.id === state.selectedId)) {
    state.selectedId = bucket.contacts[0]?.id || null;
  }
  if (!state.treeRootId || !bucket.contacts.some((c) => c.id === state.treeRootId)) {
    state.treeRootId = state.selectedId;
  }
  renderTopbar();
  renderGraph();
  renderInspector();
  if (autoFit) fitToView();
}

function selectContact(id) {
  state.selectedId = id;
  renderGraph();
  renderInspector();
}

function setLayoutMode(mode) {
  state.layoutMode = mode;
  if (mode === 'tree' && state.selectedId) {
    state.treeRootId = state.selectedId;
  }
  renderAll({ autoFit: true });
}

function enterConnectMode(fromId) {
  const contact = currentBucket().contacts.find((c) => c.id === fromId);
  if (!contact) return;
  state.connectSourceId = fromId;
  connectBannerText.textContent = `Conectando desde ${fullName(contact)}. Hacé clic en otra persona del mapa.`;
  connectBanner.hidden = false;
  viewport.classList.add('is-connecting');
}

function exitConnectMode() {
  state.connectSourceId = null;
  connectBanner.hidden = true;
  viewport.classList.remove('is-connecting');
}

// Photo center-crop to 512x512 square JPEG
function cropImageToSquareBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('No se pudo leer la imagen.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Formato de imagen no soportado.'));
      img.onload = () => {
        const size = 512;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        const minSide = Math.min(img.width, img.height);
        const sx = (img.width - minSide) / 2;
        const sy = (img.height - minSide) / 2;
        ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
        resolve(canvas.toDataURL('image/jpeg', 0.88));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

// Google pull helper
async function doGooglePull({ interactive = false } = {}) {
  if (interactive || !hasActiveGoogleToken()) {
    await requestGoogleAccessToken(state.googleClientId, { prompt: interactive ? 'consent' : '' });
  }
  const freshContacts = await pullGoogleContacts(state.googleClientId);
  const edges = inferEdgesFromRelations(freshContacts, buckets.google.edges);
  syncRelationsArrayFromEdges(freshContacts, edges);
  const positions = computeAutoPositions(freshContacts, edges, buckets.google.positions);

  buckets.google.contacts = freshContacts;
  buckets.google.edges = edges;
  buckets.google.positions = positions;
  buckets.google.baselineContacts = structuredClone(freshContacts);
  state.activeMode = 'google';
  state.graphFilter = freshContacts.length > 25 && edges.length > 0 ? 'connected' : 'all';
  persistActiveBucket();
  renderAll({ autoFit: true });
}

function openGoogleConnectDialog() {
  googleOriginText.textContent = window.location.origin;
  googleClientIdInput.value = state.googleClientId || '';
  googleDialog.showModal();
}

// vCard import helper
async function importVCardFile(file) {
  if (!file) return;
  const text = await file.text();
  const parsed = parseVCardText(text);
  if (parsed.length === 0) {
    showToast('No se encontraron contactos válidos en ese archivo .vcf.');
    return;
  }
  const edges = inferEdgesFromRelations(parsed, []);
  syncRelationsArrayFromEdges(parsed, edges);
  const positions = computeAutoPositions(parsed, edges, {});

  buckets.vcard = {
    contacts: parsed,
    edges,
    positions,
    baselineContacts: structuredClone(parsed)
  };
  state.activeMode = 'vcard';
  state.selectedId = parsed[0]?.id || null;
  state.graphFilter = parsed.length > 25 && edges.length > 0 ? 'connected' : 'all';
  persistActiveBucket();
  renderAll({ autoFit: true });
  showToast(`Se importaron ${parsed.length} contactos desde vCard.`);
}

// Connect dialog
function populateRelationSelect(selectEl) {
  selectEl.innerHTML = '';
  for (const item of RELATION_CATALOG) {
    const opt = document.createElement('option');
    opt.value = item.key;
    opt.textContent = item.label;
    selectEl.append(opt);
  }
  const customOpt = document.createElement('option');
  customOpt.value = '__custom__';
  customOpt.textContent = 'Etiqueta personalizada...';
  selectEl.append(customOpt);
}

function updateReciprocalPreview() {
  const bucket = currentBucket();
  const fromContact = bucket.contacts.find((c) => c.id === connectFromSelect.value);
  const toContact = bucket.contacts.find((c) => c.id === connectToSelect.value);
  const fromKey = connectTypeSelect.value === '__custom__' ? connectCustomFrom.value.trim() || 'Relación' : connectTypeSelect.value;
  const toKey = connectInverseSelect.value === '__custom__' ? connectCustomTo.value.trim() || 'Relación' : connectInverseSelect.value;

  reciprocalPreview.innerHTML = '';
  const line1 = document.createElement('div');
  line1.textContent = `En la ficha de ${fullName(fromContact)}: ${getRelationInfo(fromKey).label} = ${fullName(toContact)}`;
  const line2 = document.createElement('div');
  line2.textContent = `En la ficha de ${fullName(toContact)}: ${getRelationInfo(toKey).label} = ${fullName(fromContact)}`;
  reciprocalPreview.append(line1, line2);
}

function openConnectDialog(fromId, toId = null) {
  const sorted = [...currentBucket().contacts].sort((a, b) => fullName(a).localeCompare(fullName(b), 'es'));
  connectFromSelect.innerHTML = '';
  connectToSelect.innerHTML = '';

  for (const c of sorted) {
    const optA = document.createElement('option');
    optA.value = c.id;
    optA.textContent = fullName(c);
    connectFromSelect.append(optA);

    const optB = document.createElement('option');
    optB.value = c.id;
    optB.textContent = fullName(c);
    connectToSelect.append(optB);
  }

  connectFromSelect.value = fromId || state.selectedId || sorted[0]?.id || '';
  const defaultTarget = toId || sorted.find((c) => c.id !== connectFromSelect.value)?.id || '';
  connectToSelect.value = defaultTarget;

  populateRelationSelect(connectTypeSelect);
  populateRelationSelect(connectInverseSelect);
  connectTypeSelect.value = 'spouse';
  connectInverseSelect.value = 'spouse';
  connectCustomFromWrap.hidden = true;
  connectCustomToWrap.hidden = true;
  connectCustomFrom.value = '';
  connectCustomTo.value = '';

  updateReciprocalPreview();
  connectDialog.showModal();
}

connectTypeSelect.addEventListener('change', () => {
  const isCustom = connectTypeSelect.value === '__custom__';
  connectCustomFromWrap.hidden = !isCustom;
  if (!isCustom) {
    const info = getRelationInfo(connectTypeSelect.value);
    if (info.defaultInverse) {
      connectInverseSelect.value = info.defaultInverse;
      connectCustomToWrap.hidden = connectInverseSelect.value !== '__custom__';
    }
  }
  updateReciprocalPreview();
});

connectInverseSelect.addEventListener('change', () => {
  connectCustomToWrap.hidden = connectInverseSelect.value !== '__custom__';
  updateReciprocalPreview();
});

[connectFromSelect, connectToSelect, connectCustomFrom, connectCustomTo].forEach((el) => {
  el.addEventListener('input', updateReciprocalPreview);
  el.addEventListener('change', updateReciprocalPreview);
});

connectForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const fromId = connectFromSelect.value;
  const toId = connectToSelect.value;
  if (!fromId || !toId || fromId === toId) {
    showToast('Elegí dos contactos distintos.');
    return;
  }
  const fromLabel = connectTypeSelect.value === '__custom__' ? connectCustomFrom.value.trim() : connectTypeSelect.value;
  const toLabel = connectInverseSelect.value === '__custom__' ? connectCustomTo.value.trim() : connectInverseSelect.value;
  if (!fromLabel || !toLabel) {
    showToast('Completá ambas etiquetas de relación.');
    return;
  }

  const bucket = currentBucket();
  bucket.edges = bucket.edges.filter(
    (e) => !((e.fromId === fromId && e.toId === toId) || (e.fromId === toId && e.toId === fromId))
  );
  bucket.edges.push({ id: randomId('edge'), fromId, toId, fromLabel, toLabel });
  syncRelationsArrayFromEdges(bucket.contacts, bucket.edges);
  state.pinnedIds.add(fromId);
  state.pinnedIds.add(toId);
  persistActiveBucket();
  connectDialog.close('saved');
  renderAll();
  showToast('Conexión bidireccional guardada en ambas fichas.');
});

// Close buttons & dialog returnValue reset
document.querySelectorAll('[data-close-dialog]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const target = document.getElementById(btn.dataset.closeDialog);
    if (target?.open) target.close('cancel');
  });
});

for (const dialog of [connectDialog, newContactDialog, googleDialog, vcardDialog, syncDialog]) {
  dialog.addEventListener('close', () => {
    dialog.returnValue = '';
    renderTopbar();
  });
}

// Card form submit
cardForm.addEventListener('input', () => {
  state.cardDirty = true;
  cardDirtyIndicator.hidden = false;
});

cardForm.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!cardForm.checkValidity()) {
    const firstInvalid = cardForm.querySelector(':invalid');
    if (firstInvalid) firstInvalid.focus();
    return;
  }
  const bucket = currentBucket();
  const contact = bucket.contacts.find((c) => c.id === state.selectedId);
  if (!contact) return;

  contact.givenName = cardForm.givenName.value.trim();
  contact.familyName = cardForm.familyName.value.trim();
  contact.nickname = cardForm.nickname.value.trim();
  contact.birthday = cardForm.birthday.value.trim();
  contact.organizationName = cardForm.organizationName.value.trim();
  contact.jobTitle = cardForm.jobTitle.value.trim();
  contact.notes = cardForm.notes.value;

  const phoneVal = cardForm.phone.value.trim();
  contact.phones = phoneVal ? [{ label: contact.phones?.[0]?.label || 'mobile', value: phoneVal }] : [];
  const emailVal = cardForm.email.value.trim();
  contact.emails = emailVal ? [{ label: contact.emails?.[0]?.label || 'home', value: emailVal }] : [];

  syncRelationsArrayFromEdges(bucket.contacts, bucket.edges);
  persistActiveBucket();
  renderAll();
  showToast('Ficha guardada en borrador.');
});

// Photo upload & removal
document.getElementById('photo-file-input').addEventListener('change', async (event) => {
  const file = event.target.files?.[0];
  event.target.value = '';
  const contact = currentBucket().contacts.find((c) => c.id === state.selectedId);
  if (!file || !contact) return;
  try {
    contact.photoBase64 = await cropImageToSquareBase64(file);
    contact.photoRemoved = false;
    persistActiveBucket();
    renderAll();
    showToast('Foto recortada a cuadrado y lista para actualizar.');
  } catch (err) {
    showToast(err.message);
  }
});

removePhotoBtn.addEventListener('click', () => {
  const contact = currentBucket().contacts.find((c) => c.id === state.selectedId);
  if (!contact) return;
  contact.photoBase64 = null;
  contact.photoRemoved = true;
  persistActiveBucket();
  renderAll();
  showToast('Foto quitada de la ficha.');
});

// New contact dialog
document.getElementById('new-contact-btn').addEventListener('click', () => {
  newContactForm.reset();
  newContactDialog.showModal();
});

newContactForm.addEventListener('submit', (event) => {
  event.preventDefault();
  if (!newContactForm.checkValidity()) {
    const firstInvalid = newContactForm.querySelector(':invalid');
    if (firstInvalid) firstInvalid.focus();
    return;
  }
  const bucket = currentBucket();
  const id = randomId('new');
  const containerName = state.activeMode === 'google'
    ? 'Google Contacts'
    : state.activeMode === 'vcard'
      ? 'Apple vCard'
      : 'Demo';

  bucket.contacts.push({
    id,
    containerName,
    givenName: newContactForm.givenName.value.trim(),
    familyName: newContactForm.familyName.value.trim(),
    nickname: '',
    organizationName: newContactForm.organizationName.value.trim(),
    jobTitle: newContactForm.jobTitle.value.trim(),
    birthday: '',
    phones: newContactForm.phone.value.trim() ? [{ label: 'mobile', value: newContactForm.phone.value.trim() }] : [],
    emails: newContactForm.email.value.trim() ? [{ label: 'home', value: newContactForm.email.value.trim() }] : [],
    relations: [],
    photoUrl: null,
    photoBase64: null,
    photoRemoved: false,
    notes: ''
  });
  bucket.positions[id] = {
    x: 560 + Math.round((Math.random() - 0.5) * 180),
    y: 340 + Math.round((Math.random() - 0.5) * 180)
  };
  state.selectedId = id;
  state.pinnedIds.add(id);
  persistActiveBucket();
  newContactDialog.close('created');
  renderAll();
  showToast('Contacto agregado al mapa.');
});

// Google connect form
googleConnectForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!googleConnectForm.checkValidity()) {
    googleClientIdInput.focus();
    return;
  }
  const clientId = googleClientIdInput.value.trim();
  state.googleClientId = clientId;
  localStorage.setItem(STORAGE_KEYS.clientId, clientId);

  googleSignInBtn.disabled = true;
  googleSignInBtn.textContent = 'Conectando...';
  try {
    await doGooglePull({ interactive: true });
    googleDialog.close('connected');
    showToast(`Pull listo: ${buckets.google.contacts.length} contactos cargados de Google.`);
  } catch (err) {
    googleDialog.close('error');
    showStatusError(err.message);
  } finally {
    googleSignInBtn.disabled = false;
    googleSignInBtn.textContent = 'Iniciar sesión y hacer pull';
  }
});

document.getElementById('copy-origin-btn').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(window.location.origin);
    showToast('Origen copiado al portapapeles.');
  } catch {
    showToast('Copiá el origen manualmente desde la caja.');
  }
});

// Sync review modal
syncBtn.addEventListener('click', () => {
  const diffs = getPendingDiffsForActive();
  syncDiffList.innerHTML = '';

  if (state.activeMode === 'google') {
    syncDialogDescription.textContent = 'Estos cambios se van a enviar a Google Contacts. Las relaciones bidireccionales se escriben en ambas fichas y bajan solas a tu iPhone.';
    confirmSyncBtn.textContent = 'Actualizar Google Contacts';
  } else if (state.activeMode === 'vcard') {
    syncDialogDescription.textContent = 'Se descargará un archivo .vcf con las fichas modificadas y sus relaciones para importar directo en Apple Contacts.';
    confirmSyncBtn.textContent = 'Descargar .vcf actualizado';
  } else {
    syncDialogDescription.textContent = 'Estás en modo Demo. Al confirmar se guarda el borrador en localStorage sin tocar tu agenda real.';
    confirmSyncBtn.textContent = 'Confirmar en Demo';
  }

  for (const diff of diffs) {
    const li = document.createElement('li');
    li.className = 'diff-item';
    const title = document.createElement('p');
    title.className = 'diff-item-title';
    title.textContent = diff.name;

    const ul = document.createElement('ul');
    for (const line of diff.changes) {
      const sub = document.createElement('li');
      sub.textContent = line;
      ul.append(sub);
    }

    li.append(title, ul);
    syncDiffList.append(li);
  }

  syncDialog.showModal();
});

confirmSyncBtn.addEventListener('click', async () => {
  const bucket = currentBucket();
  const diffs = getPendingDiffsForActive();
  if (diffs.length === 0) {
    syncDialog.close();
    return;
  }

  if (state.activeMode === 'demo') {
    bucket.baselineContacts = structuredClone(bucket.contacts);
    persistActiveBucket();
    syncDialog.close('applied');
    renderAll();
    showToast(`Se confirmaron ${diffs.length} fichas en modo Demo.`);
    return;
  }

  if (state.activeMode === 'vcard') {
    const changedIds = new Set(diffs.map((d) => d.id));
    const changedContacts = bucket.contacts.filter((c) => changedIds.has(c.id));
    const vcf = exportContactsToVCard(changedContacts);
    downloadFile('contacts-tree-actualizados.vcf', vcf, 'text/vcard;charset=utf-8');
    bucket.baselineContacts = structuredClone(bucket.contacts);
    persistActiveBucket();
    syncDialog.close('exported');
    renderAll();
    showToast(`Exportadas ${changedContacts.length} fichas en vCard para Apple Contacts.`);
    return;
  }

  confirmSyncBtn.disabled = true;
  confirmSyncBtn.textContent = 'Actualizando...';
  try {
    const res = await applyGoogleDiffs(diffs, bucket.contacts, state.googleClientId);
    for (const [oldId, newId] of res.createdIdMap.entries()) {
      if (bucket.positions[oldId]) {
        bucket.positions[newId] = bucket.positions[oldId];
        delete bucket.positions[oldId];
      }
      for (const edge of bucket.edges) {
        if (edge.fromId === oldId) edge.fromId = newId;
        if (edge.toId === oldId) edge.toId = newId;
      }
    }
    await doGooglePull({ interactive: false });
    syncDialog.close('applied');
    showToast(`Se actualizaron ${res.applied} fichas en Google Contacts.`);
    if (res.failures.length > 0) {
      showStatusError(`Algunas fichas fallaron: ${res.failures.map((f) => `${f.name} (${f.error})`).join('; ')}`);
    }
  } catch (err) {
    syncDialog.close('error');
    showStatusError(err.message);
  } finally {
    confirmSyncBtn.disabled = false;
  }
});

// Mode, layout & filter switchers
document.querySelectorAll('input[name="source-mode"]').forEach((input) => {
  input.addEventListener('change', async () => {
    const mode = input.value;
    statusBanner.hidden = true;
    if (mode === 'google') {
      if (!state.googleClientId || !hasActiveGoogleToken() || buckets.google.contacts.length === 0) {
        openGoogleConnectDialog();
        return;
      }
      state.activeMode = 'google';
      renderAll({ autoFit: true });
      return;
    }
    if (mode === 'vcard') {
      if (buckets.vcard.contacts.length === 0) {
        vcardDialog.showModal();
        return;
      }
      state.activeMode = 'vcard';
      renderAll({ autoFit: true });
      return;
    }
    state.activeMode = 'demo';
    renderAll({ autoFit: true });
  });
});

document.querySelectorAll('input[name="layout-mode"]').forEach((input) => {
  input.addEventListener('change', () => setLayoutMode(input.value));
});

document.querySelectorAll('input[name="graph-filter"]').forEach((input) => {
  input.addEventListener('change', () => {
    state.graphFilter = input.value;
    renderGraph();
    fitToView();
  });
});

// Inspector action buttons
document.getElementById('connect-from-card-btn').addEventListener('click', () => {
  if (state.selectedId) enterConnectMode(state.selectedId);
});

document.getElementById('open-connect-modal-btn').addEventListener('click', () => {
  if (state.selectedId) openConnectDialog(state.selectedId);
});

document.getElementById('focus-tree-btn').addEventListener('click', () => {
  if (!state.selectedId) return;
  state.treeRootId = state.selectedId;
  setLayoutMode('tree');
});

document.getElementById('cancel-connect-btn').addEventListener('click', exitConnectMode);
document.getElementById('dismiss-status-btn').addEventListener('click', () => {
  statusBanner.hidden = true;
});

document.getElementById('reset-demo-btn').addEventListener('click', () => {
  buckets.demo = createInitialDemoData();
  persistActiveBucket();
  renderAll({ autoFit: true });
  showToast('Datos de prueba restaurados.');
});

document.getElementById('pull-google-btn').addEventListener('click', async () => {
  try {
    await doGooglePull({ interactive: false });
    showToast(`Pull completado: ${buckets.google.contacts.length} contactos actualizados.`);
  } catch (err) {
    showStatusError(err.message);
  }
});

document.getElementById('config-google-btn').addEventListener('click', openGoogleConnectDialog);

document.getElementById('signout-google-btn').addEventListener('click', () => {
  signOutGoogle();
  buckets.google.contacts = [];
  buckets.google.baselineContacts = [];
  state.activeMode = 'demo';
  renderAll({ autoFit: true });
  showToast('Sesión de Google cerrada.');
});

document.getElementById('export-one-vcf-btn').addEventListener('click', () => {
  const contact = currentBucket().contacts.find((c) => c.id === state.selectedId);
  if (!contact) return;
  const safeName = fullName(contact).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'contacto';
  downloadFile(`${safeName}.vcf`, exportContactsToVCard([contact]), 'text/vcard;charset=utf-8');
  showToast('Tarjeta exportada como .vcf.');
});

document.getElementById('export-all-vcf-btn').addEventListener('click', () => {
  const contacts = currentBucket().contacts;
  if (contacts.length === 0) return;
  downloadFile('contacts-tree.vcf', exportContactsToVCard(contacts), 'text/vcard;charset=utf-8');
  showToast(`Exportados ${contacts.length} contactos en vCard.`);
});

document.getElementById('vcard-file-input').addEventListener('change', async (event) => {
  const file = event.target.files?.[0];
  event.target.value = '';
  await importVCardFile(file);
});

document.getElementById('vcard-modal-input').addEventListener('change', async (event) => {
  const file = event.target.files?.[0];
  event.target.value = '';
  vcardDialog.close('selected');
  await importVCardFile(file);
});

// Search
searchInput.addEventListener('input', () => {
  const query = searchInput.value.trim().toLowerCase();
  if (!query) {
    searchResults.hidden = true;
    return;
  }
  const matches = currentBucket().contacts
    .filter((c) => `${fullName(c)} ${c.organizationName} ${c.jobTitle} ${c.nickname}`.toLowerCase().includes(query))
    .slice(0, 8);

  searchResults.innerHTML = '';
  if (matches.length === 0) {
    searchResults.hidden = true;
    return;
  }

  for (const contact of matches) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'search-result-item';
    const left = document.createElement('span');
    left.textContent = fullName(contact);
    const right = document.createElement('span');
    right.className = 'search-result-sub';
    right.textContent = contact.organizationName || contact.jobTitle || '';
    btn.append(left, right);
    btn.addEventListener('click', () => {
      searchResults.hidden = true;
      searchInput.value = '';
      state.pinnedIds.add(contact.id);
      selectContact(contact.id);
      if (state.layoutMode === 'tree') {
        state.treeRootId = contact.id;
        renderAll({ autoFit: true });
      } else {
        const pos = currentBucket().positions[contact.id];
        if (pos) {
          const rect = viewport.getBoundingClientRect();
          state.camera.x = Math.round(rect.width / 2 - pos.x * state.camera.scale);
          state.camera.y = Math.round(rect.height / 2 - pos.y * state.camera.scale);
          applyCamera();
        }
      }
    });
    searchResults.append(btn);
  }
  searchResults.hidden = false;
});

document.addEventListener('click', (event) => {
  if (!event.target.closest('.topbar-search')) {
    searchResults.hidden = true;
  }
});

// Pan and zoom
let panning = false;
let panStartX = 0;
let panStartY = 0;
let camStartX = 0;
let camStartY = 0;

viewport.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || event.target.closest('.node-card')) return;
  panning = true;
  viewport.classList.add('is-panning');
  viewport.setPointerCapture(event.pointerId);
  panStartX = event.clientX;
  panStartY = event.clientY;
  camStartX = state.camera.x;
  camStartY = state.camera.y;
});

viewport.addEventListener('pointermove', (event) => {
  if (!panning) return;
  state.camera.x = Math.round(camStartX + (event.clientX - panStartX));
  state.camera.y = Math.round(camStartY + (event.clientY - panStartY));
  applyCamera();
});

viewport.addEventListener('pointerup', (event) => {
  if (!panning) return;
  panning = false;
  viewport.classList.remove('is-panning');
  if (viewport.hasPointerCapture(event.pointerId)) {
    viewport.releasePointerCapture(event.pointerId);
  }
});

function zoomBy(factor, originX, originY) {
  const nextScale = Math.min(1.8, Math.max(0.35, state.camera.scale * factor));
  const ratio = nextScale / state.camera.scale;
  state.camera.x = Math.round(originX - (originX - state.camera.x) * ratio);
  state.camera.y = Math.round(originY - (originY - state.camera.y) * ratio);
  state.camera.scale = nextScale;
  applyCamera();
}

viewport.addEventListener('wheel', (event) => {
  event.preventDefault();
  const rect = viewport.getBoundingClientRect();
  const factor = event.deltaY < 0 ? 1.1 : 0.91;
  zoomBy(factor, event.clientX - rect.left, event.clientY - rect.top);
}, { passive: false });

document.getElementById('zoom-in-btn').addEventListener('click', () => {
  const rect = viewport.getBoundingClientRect();
  zoomBy(1.18, rect.width / 2, rect.height / 2);
});

document.getElementById('zoom-out-btn').addEventListener('click', () => {
  const rect = viewport.getBoundingClientRect();
  zoomBy(0.84, rect.width / 2, rect.height / 2);
});

document.getElementById('fit-view-btn').addEventListener('click', fitToView);

// Support prefilling client_id via URL parameter if desired
const urlClientId = new URLSearchParams(window.location.search).get('client_id');
if (urlClientId) {
  state.googleClientId = urlClientId.trim();
  localStorage.setItem(STORAGE_KEYS.clientId, state.googleClientId);
  window.history.replaceState({}, '', window.location.pathname);
}

renderAll({ autoFit: true });
