import {
  RELATION_CATALOG,
  getRelationInfo,
  fullName,
  randomId,
  syncRelationsArrayFromEdges,
  inferEdgesFromRelations,
  computeAutoPositions,
  computePendingDiffs,
  findCoupleBranches,
  isPartnerLabel,
  createInitialDemoData
} from './data-model.js?v=3';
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
  demoBucket: 'contacts_tree_demo_v4',
  googlePositions: 'contacts_tree_google_positions_v1',
  googleEdges: 'contacts_tree_google_edges_v1',
  googleOnMap: 'contacts_tree_google_onmap_v1',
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

function defaultOnMapIds(contacts, edges) {
  const connected = new Set();
  for (const e of edges) {
    connected.add(e.fromId);
    connected.add(e.toId);
  }
  if (connected.size > 0) return [...connected];
  return contacts.slice(0, 12).map((c) => c.id);
}

const initialDemo = loadJsonStorage(STORAGE_KEYS.demoBucket, null) || createInitialDemoData();
if (!initialDemo.onMapIds) {
  initialDemo.onMapIds = defaultOnMapIds(initialDemo.contacts, initialDemo.edges);
}

const initialVcard = loadJsonStorage(STORAGE_KEYS.vcardBucket, null) || {
  contacts: [],
  edges: [],
  positions: {},
  baselineContacts: [],
  onMapIds: []
};

const buckets = {
  demo: initialDemo,
  google: {
    contacts: [],
    edges: loadJsonStorage(STORAGE_KEYS.googleEdges, []),
    positions: loadJsonStorage(STORAGE_KEYS.googlePositions, {}),
    onMapIds: loadJsonStorage(STORAGE_KEYS.googleOnMap, []),
    baselineContacts: []
  },
  vcard: initialVcard
};

const state = {
  activeMode: 'demo',
  layoutMode: 'graph',
  inspectorTab: 'relations',
  coupleBranchesEnabled: true,
  trayOpen: true,
  trayFilter: 'unlinked',
  trayQuery: '',
  googleClientId: localStorage.getItem(STORAGE_KEYS.clientId) || '',
  selectedId: null,
  treeRootId: null,
  connectSourceId: null,
  quickRelationPreset: null,
  cardDirty: false,
  camera: { x: 40, y: 20, scale: 1 }
};

const QUICK_POPOVER_CHOICES = [
  { key: 'spouse', label: 'Cónyuge', inverse: 'spouse' },
  { key: 'partner', label: 'Pareja', inverse: 'partner' },
  { key: 'father', label: 'Padre', inverse: 'child' },
  { key: 'mother', label: 'Madre', inverse: 'child' },
  { key: 'Hijo', label: 'Hijo', inverse: 'father' },
  { key: 'Hija', label: 'Hija', inverse: 'mother' },
  { key: 'brother', label: 'Hermano', inverse: 'brother' },
  { key: 'sister', label: 'Hermana', inverse: 'sister' },
  { key: 'Colega', label: 'Colega', inverse: 'Colega' },
  { key: 'friend', label: 'Amigo/a', inverse: 'friend' }
];

const AVATAR_COLORS = ['#2347d5', '#0f766e', '#9a3412', '#6d28d9', '#be185d', '#1d4ed8', '#334155', '#0e7490'];
const EDGE_COLORS = {
  partner: '#c23b5a',
  family: '#0f766e',
  work: '#2347d5',
  social: '#b45309',
  custom: '#64748b'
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
    saveJsonStorage(STORAGE_KEYS.googleOnMap, buckets.google.onMapIds);
  } else if (state.activeMode === 'vcard') {
    saveJsonStorage(STORAGE_KEYS.vcardBucket, buckets.vcard);
  }
}

// DOM references
const workspaceEl = document.getElementById('workspace');
const trayEl = document.getElementById('contacts-tray');
const toggleTrayBtn = document.getElementById('toggle-tray-btn');
const traySearchInput = document.getElementById('tray-search-input');
const trayList = document.getElementById('tray-list');
const trayCountEl = document.getElementById('tray-count');
const trayEmptyEl = document.getElementById('tray-empty');
const trayConnectBox = document.getElementById('tray-connect-box');
const connectGoogleTopbarBtn = document.getElementById('connect-google-topbar-btn');
const pullGoogleTopbarBtn = document.getElementById('pull-google-topbar-btn');
const sourceSelect = document.getElementById('source-select');

const canvasStage = document.getElementById('canvas-stage');
const viewport = document.getElementById('graph-viewport');
const world = document.getElementById('graph-world');
const edgesSvg = document.getElementById('edges-svg');
const nodesLayer = document.getElementById('nodes-layer');
const contactCountEl = document.getElementById('contact-count');
const syncBtn = document.getElementById('sync-btn');
const syncCounter = document.getElementById('sync-counter');
const searchInput = document.getElementById('search-input');
const searchResults = document.getElementById('search-results');
const toggleCoupleBtn = document.getElementById('toggle-couple-btn');

const connectBanner = document.getElementById('connect-banner');
const connectBannerText = document.getElementById('connect-banner-text');
const statusBanner = document.getElementById('status-banner');
const statusBannerText = document.getElementById('status-banner-text');

const inlinePopover = document.getElementById('inline-popover');
const inlinePopoverTitle = document.getElementById('inline-popover-title');
const inlinePopoverSub = document.getElementById('inline-popover-sub');
const inlinePopoverChoices = document.getElementById('inline-popover-choices');
const inlinePopoverInvert = document.getElementById('inline-popover-invert');
const inlinePopoverAdvanced = document.getElementById('inline-popover-advanced');
const inlinePopoverDisconnect = document.getElementById('inline-popover-disconnect');

const inspectorEmpty = document.getElementById('inspector-empty');
const inspectorContent = document.getElementById('inspector-content');
const inspectorAvatar = document.getElementById('inspector-avatar');
const inspectorName = document.getElementById('inspector-name');
const inspectorSubtitle = document.getElementById('inspector-subtitle');
const inspectorAccount = document.getElementById('inspector-account');
const tabRelationsBtn = document.getElementById('tab-relations-btn');
const tabDetailsBtn = document.getElementById('tab-details-btn');
const panelRelations = document.getElementById('panel-relations');
const panelDetails = document.getElementById('panel-details');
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

let activePopoverEdge = null;
let activePopoverPair = null;
let draftLineEl = null;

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

function showToast(message, { actionLabel = '', onAction = null } = {}) {
  if (document.querySelector('dialog[open]')) return;

  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.setAttribute('popover', 'manual');
  const toastId = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  toast.id = toastId;

  const text = document.createElement('span');
  text.textContent = message;

  const actions = document.createElement('div');
  actions.className = 'toast-actions';

  if (actionLabel && typeof onAction === 'function') {
    const actBtn = document.createElement('button');
    actBtn.type = 'button';
    actBtn.className = 'toast-action';
    actBtn.textContent = actionLabel;
    actBtn.addEventListener('click', () => {
      onAction();
      if (typeof toast.hidePopover === 'function' && toast.matches(':popover-open')) {
        toast.hidePopover();
      } else {
        toast.remove();
      }
    });
    actions.append(actBtn);
  }

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'toast-close';
  closeBtn.textContent = 'Cerrar';
  closeBtn.setAttribute('popovertarget', toastId);
  closeBtn.setAttribute('popovertargetaction', 'hide');
  actions.append(closeBtn);

  toast.append(text, actions);
  toastRegion.append(toast);

  if (typeof toast.showPopover === 'function') {
    toast.showPopover();
  } else {
    toast.classList.add(':popover-open');
  }

  const announcement = actionLabel ? `${message} Acciones disponibles.` : message;
  if (typeof document.ariaNotify === 'function') {
    document.ariaNotify(announcement);
  } else {
    announcer.textContent = '';
    setTimeout(() => {
      announcer.textContent = announcement;
    }, 50);
  }

  let hideTimer = null;
  const timeoutMs = actionLabel ? 7500 : 4500;
  const scheduleHide = () => {
    hideTimer = setTimeout(() => {
      if (toast.contains(document.activeElement)) return;
      if (typeof toast.hidePopover === 'function' && toast.matches(':popover-open')) {
        toast.hidePopover();
      } else {
        toast.remove();
      }
    }, timeoutMs);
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

function ensureOnMap(contactId, dropCoords = null) {
  const bucket = currentBucket();
  if (!bucket.onMapIds) bucket.onMapIds = [];
  if (!bucket.onMapIds.includes(contactId)) {
    bucket.onMapIds.push(contactId);
  }
  if (dropCoords) {
    bucket.positions[contactId] = { x: Math.round(dropCoords.x), y: Math.round(dropCoords.y) };
  } else if (!bucket.positions[contactId]) {
    const rect = viewport.getBoundingClientRect();
    const worldX = (rect.width / 2 - state.camera.x) / state.camera.scale;
    const worldY = (rect.height / 2 - state.camera.y) / state.camera.scale;
    bucket.positions[contactId] = {
      x: Math.round(worldX + (Math.random() - 0.5) * 140),
      y: Math.round(worldY + (Math.random() - 0.5) * 140)
    };
  }
}

function applyCamera() {
  world.style.transform = `translate(${state.camera.x}px, ${state.camera.y}px) scale(${state.camera.scale})`;
  // Keep + port controls at least 24px physical target size even when canvas is zoomed out
  const portScale = Math.min(1.45, Math.max(1, 0.98 / Math.max(state.camera.scale, 0.5)));
  world.style.setProperty('--port-scale', portScale.toFixed(3));
}

function screenToWorld(clientX, clientY) {
  const rect = viewport.getBoundingClientRect();
  return {
    x: (clientX - rect.left - state.camera.x) / state.camera.scale,
    y: (clientY - rect.top - state.camera.y) / state.camera.scale
  };
}

function worldToStagePx(wx, wy) {
  return {
    x: wx * state.camera.scale + state.camera.x,
    y: wy * state.camera.scale + state.camera.y
  };
}

function computeTreeLayout(rootId) {
  const bucket = currentBucket();
  const layout = {};
  const byId = new Map(bucket.contacts.map((c) => [c.id, c]));
  const root = byId.get(rootId) || bucket.contacts[0];
  if (!root) return layout;

  const visited = new Set([root.id]);
  const centerX = 520;
  const centerY = 340;
  layout[root.id] = { x: centerX, y: centerY };

  const directEdges = bucket.edges.filter((e) => e.fromId === root.id || e.toId === root.id);
  const partners = [];
  const above = [];
  const beside = [];
  const below = [];

  for (const edge of directEdges) {
    const otherId = edge.fromId === root.id ? edge.toId : edge.fromId;
    const labelFromRoot = (edge.fromId === root.id ? edge.fromLabel : edge.toLabel).toLowerCase();
    if (visited.has(otherId) || !byId.has(otherId)) continue;
    visited.add(otherId);
    if (isPartnerLabel(labelFromRoot)) {
      partners.push(otherId);
    } else if (['father', 'mother', 'parent', 'manager'].includes(labelFromRoot)) {
      above.push(otherId);
    } else if (['son', 'daughter', 'child', 'hijo', 'hija', 'assistant'].includes(labelFromRoot)) {
      below.push(otherId);
    } else {
      beside.push(otherId);
    }
  }

  // Place partner neatly to the right of root so couple hub centers cleanly above children
  const hubX = partners.length > 0 ? centerX + 145 : centerX;
  if (partners.length > 0) {
    layout[partners[0]] = { x: centerX + 290, y: centerY };
    for (let i = 1; i < partners.length; i += 1) {
      beside.push(partners[i]);
    }
  }

  const spreadRow = (ids, cx, y, gap = 235) => {
    const startX = cx - ((ids.length - 1) * gap) / 2;
    ids.forEach((id, index) => {
      layout[id] = { x: Math.round(startX + index * gap), y };
    });
  };

  if (above.length) spreadRow(above, centerX, centerY - 185, 250);
  if (below.length) spreadRow(below, hubX, centerY + 185, 225);

  beside.forEach((id, index) => {
    const leftSide = index % 2 === 0;
    const step = Math.floor(index / 2) + 1;
    layout[id] = {
      x: leftSide ? centerX - 245 * step : (partners.length ? centerX + 290 : centerX) + 245 * step,
      y: centerY + (step > 1 ? (index % 2 === 0 ? -50 : 50) : 0)
    };
  });

  // Second degree nodes
  const level1Ids = [...partners, ...above, ...beside, ...below];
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
    const dirX = anchor.x >= hubX ? 1 : -1;
    const dirY = anchor.y < centerY ? -1 : anchor.y > centerY ? 1 : 0;
    layout[entry.id] = {
      x: Math.round(anchor.x + (dirY === 0 ? dirX * 235 : (index % 2 === 0 ? -110 : 110))),
      y: Math.round(anchor.y + (dirY === 0 ? (index % 2 === 0 ? -95 : 95) : dirY * 145))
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

  const onMapSet = new Set(bucket.onMapIds || []);
  for (const edge of bucket.edges) {
    onMapSet.add(edge.fromId);
    onMapSet.add(edge.toId);
  }
  if (onMapSet.size === 0 && bucket.contacts.length > 0) {
    for (const c of bucket.contacts.slice(0, 12)) onMapSet.add(c.id);
  }

  const contacts = bucket.contacts.filter((c) => onMapSet.has(c.id));
  const edges = bucket.edges.filter((e) => onMapSet.has(e.fromId) && onMapSet.has(e.toId));
  return { contacts, edges, positions: bucket.positions };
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
    minX = Math.min(minX, p.x - 102);
    maxX = Math.max(maxX, p.x + 102);
    minY = Math.min(minY, p.y - 44);
    maxY = Math.max(maxY, p.y + 44);
  }
  if (!Number.isFinite(minX)) return;
  const rect = viewport.getBoundingClientRect();
  const padX = 36;
  const padTop = 36;
  const padBottom = 86;
  const width = Math.max(maxX - minX, 260);
  const height = Math.max(maxY - minY, 200);
  const availW = Math.max(rect.width - padX * 2, 200);
  const availH = Math.max(rect.height - padTop - padBottom, 200);
  const scale = Math.min(1.04, Math.max(0.55, Math.min(availW / width, availH / height)));
  state.camera.scale = scale;
  state.camera.x = Math.round(padX + (availW - width * scale) / 2 - minX * scale);
  state.camera.y = Math.round(padTop + (availH - height * scale) / 2 - minY * scale);
  applyCamera();
}

function getPendingDiffsForActive() {
  const bucket = currentBucket();
  return computePendingDiffs(bucket.contacts, bucket.baselineContacts);
}

// Left Tray rendering
function renderTray() {
  trayEl.hidden = !state.trayOpen;
  workspaceEl.classList.toggle('is-tray-hidden', !state.trayOpen);
  toggleTrayBtn.setAttribute('aria-pressed', String(state.trayOpen));

  const bucket = currentBucket();
  traySearchInput.hidden = bucket.contacts.length <= 18;
  const connectedIds = new Set();
  for (const e of bucket.edges) {
    connectedIds.add(e.fromId);
    connectedIds.add(e.toId);
  }
  const onMapSet = new Set(bucket.onMapIds || []);
  for (const id of connectedIds) onMapSet.add(id);

  const query = state.trayQuery.trim().toLowerCase();
  const items = bucket.contacts.filter((c) => {
    if (state.trayFilter === 'unlinked' && connectedIds.has(c.id)) return false;
    if (state.trayFilter === 'nophoto' && (c.photoBase64 || (!c.photoRemoved && c.photoUrl))) return false;
    if (query) {
      const hay = `${fullName(c)} ${c.organizationName} ${c.jobTitle} ${c.nickname}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  trayCountEl.textContent = String(items.length);
  trayList.innerHTML = '';
  trayEmptyEl.hidden = items.length > 0;

  for (const contact of items.slice(0, 80)) {
    const li = document.createElement('li');
    li.className = 'tray-item';
    li.draggable = true;

    li.addEventListener('dragstart', (event) => {
      event.dataTransfer.setData('text/plain', contact.id);
      event.dataTransfer.effectAllowed = 'move';
    });

    const avatar = document.createElement('div');
    avatar.className = 'tray-item-avatar';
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

    const info = document.createElement('div');
    info.className = 'tray-item-info';
    const nameEl = document.createElement('div');
    nameEl.className = 'tray-item-name';
    nameEl.textContent = fullName(contact);
    const subEl = document.createElement('div');
    subEl.className = 'tray-item-sub';
    subEl.textContent = contact.organizationName || contact.jobTitle || 'Sin empresa';
    info.append(nameEl, subEl);

    const actionBtn = document.createElement('button');
    actionBtn.type = 'button';
    actionBtn.className = 'tray-bring-btn';
    const alreadyOnMap = onMapSet.has(contact.id);
    actionBtn.textContent = alreadyOnMap ? 'Ver' : '+ Traer';
    actionBtn.addEventListener('click', () => {
      ensureOnMap(contact.id);
      persistActiveBucket();
      state.selectedId = contact.id;
      if (state.layoutMode === 'tree') state.treeRootId = contact.id;
      renderAll();
      const pos = currentBucket().positions[contact.id];
      if (pos && state.layoutMode === 'graph') {
        const rect = viewport.getBoundingClientRect();
        state.camera.x = Math.round(rect.width / 2 - pos.x * state.camera.scale);
        state.camera.y = Math.round(rect.height / 2 - pos.y * state.camera.scale);
        applyCamera();
      }
    });

    li.append(avatar, info, actionBtn);
    trayList.append(li);
  }
}

// SVG Edge rendering (decoupled from nodes for 60fps dragging)
function createSvgEdgeGroup(svgNS, d, color, label, labelX, labelY, edgeObj, stateClass) {
  const group = document.createElementNS(svgNS, 'g');
  group.classList.add('edge-group');
  if (stateClass) group.classList.add(stateClass);

  const hit = document.createElementNS(svgNS, 'path');
  hit.setAttribute('d', d);
  hit.classList.add('edge-hit');

  const path = document.createElementNS(svgNS, 'path');
  path.setAttribute('d', d);
  path.setAttribute('stroke', color);
  path.classList.add('edge-path');

  group.append(hit, path);

  if (label) {
    const padX = Math.max(58, label.length * 7.6 + 18);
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
    text.textContent = label;
    group.append(rect, text);
  }

  if (edgeObj) {
    group.addEventListener('click', (event) => {
      event.stopPropagation();
      openEdgeQuickPopover(edgeObj, labelX, labelY);
    });
  }

  return group;
}

function renderEdges() {
  const { contacts, edges, positions } = getVisibleGraph();
  const selectedId = state.selectedId;
  const svgNS = 'http://www.w3.org/2000/svg';
  edgesSvg.innerHTML = '';

  let consumedEdgeIds = new Set();

  if (state.coupleBranchesEnabled) {
    const coupleData = findCoupleBranches(contacts, edges);
    consumedEdgeIds = coupleData.consumedEdgeIds;

    for (const branch of coupleData.branches) {
      const pA = positions[branch.partnerA];
      const pB = positions[branch.partnerB];
      const childPositions = branch.childIds.map((id) => positions[id]).filter(Boolean);
      if (!pA || !pB || childPositions.length === 0) continue;

      const hubX = Math.round((pA.x + pB.x) / 2);
      const hubY = Math.round((pA.y + pB.y) / 2);
      const touchesPartner = selectedId && (
        branch.partnerA === selectedId ||
        branch.partnerB === selectedId ||
        branch.childIds.includes(selectedId)
      );
      const cls = touchesPartner ? 'is-highlighted' : selectedId ? 'is-dimmed' : '';

      // Partner horizontal bar (place label cleanly above the center hub dot)
      const partnerLabel = getRelationInfo(branch.partnerEdge.fromLabel).label;
      edgesSvg.append(createSvgEdgeGroup(
        svgNS,
        `M ${pA.x} ${pA.y} L ${pB.x} ${pB.y}`,
        EDGE_COLORS.partner,
        partnerLabel,
        hubX,
        hubY - 22,
        branch.partnerEdge,
        cls
      ));

      // Orthogonal family stem from couple hub to children
      const avgChildY = childPositions.reduce((sum, p) => sum + p.y, 0) / childPositions.length;
      const goingDown = avgChildY >= hubY;
      const branchY = Math.round(goingDown
        ? hubY + Math.max(58, (Math.min(...childPositions.map((p) => p.y)) - hubY) * 0.54)
        : hubY - Math.max(58, (hubY - Math.max(...childPositions.map((p) => p.y))) * 0.54));

      const xs = childPositions.map((p) => p.x);
      const leftX = Math.min(...xs, hubX);
      const rightX = Math.max(...xs, hubX);
      const barCenterX = Math.round((Math.min(...xs) + Math.max(...xs)) / 2);

      let familyPath = `M ${hubX} ${hubY} L ${hubX} ${branchY} M ${leftX} ${branchY} L ${rightX} ${branchY}`;
      for (const cp of childPositions) {
        familyPath += ` M ${cp.x} ${branchY} L ${cp.x} ${cp.y}`;
      }

      const childrenLabel = childPositions.length > 1
        ? 'Hijos'
        : (branch.childIds.includes(selectedId) ? 'Padres' : 'Hijo/a');
      edgesSvg.append(createSvgEdgeGroup(
        svgNS,
        familyPath,
        EDGE_COLORS.family,
        childrenLabel,
        barCenterX,
        branchY,
        branch.sampleChildEdge,
        cls
      ));

      // Couple hub dot
      const hub = document.createElementNS(svgNS, 'circle');
      hub.setAttribute('cx', String(hubX));
      hub.setAttribute('cy', String(hubY));
      hub.setAttribute('r', '5.5');
      hub.classList.add('couple-hub');
      edgesSvg.append(hub);
    }
  }

  for (const edge of edges) {
    if (consumedEdgeIds.has(edge.id)) continue;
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
    const cls = touchesSelected ? 'is-highlighted' : selectedId ? 'is-dimmed' : '';

    const labelText = (touchesSelected || contacts.length <= 16)
      ? (selectedId === edge.toId ? getRelationInfo(edge.toLabel).label : getRelationInfo(edge.fromLabel).label)
      : '';

    const labelX = Math.round(0.25 * p1.x + 0.5 * cx + 0.25 * p2.x);
    const labelY = Math.round(0.25 * p1.y + 0.5 * cy + 0.25 * p2.y);

    edgesSvg.append(createSvgEdgeGroup(
      svgNS,
      `M ${p1.x} ${p1.y} Q ${cx} ${cy} ${p2.x} ${p2.y}`,
      color,
      labelText,
      labelX,
      labelY,
      edge,
      cls
    ));
  }

  if (draftLineEl) edgesSvg.append(draftLineEl);
}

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

  renderEdges();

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

    const isPending = pendingSet.has(contact.id);
    if (contact.id === selectedId) card.classList.add('is-selected');
    else if (neighborSet.has(contact.id)) card.classList.add('is-neighbor');
    else if (selectedId) card.classList.add('is-dimmed');
    if (isPending) card.classList.add('has-pending');

    if (isPending) {
      const pill = document.createElement('span');
      pill.className = 'pending-pill';
      pill.textContent = 'Pendiente';
      card.append(pill);
    }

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

    // Magnetic + ports on the selected card
    if (contact.id === selectedId) {
      for (const side of ['top', 'right', 'bottom', 'left']) {
        const port = document.createElement('button');
        port.type = 'button';
        port.className = `node-port node-port-${side}`;
        port.textContent = '+';
        port.setAttribute('aria-label', `Conectar desde ${fullName(contact)}`);
        port.addEventListener('pointerdown', (ev) => startPortDrag(ev, contact));
        card.append(port);
      }
    }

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
    if (event.button !== 0 || event.target.closest('.node-port')) return;
    event.stopPropagation();
    card.setPointerCapture(event.pointerId);
    startX = event.clientX;
    startY = event.clientY;
    const currentPos = currentBucket().positions[contact.id] || { x: 480, y: 320 };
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
      closeInlinePopover();
      const nextX = Math.round(origX + dx);
      const nextY = Math.round(origY + dy);
      currentBucket().positions[contact.id] = { x: nextX, y: nextY };
      // 60fps drag: mutate only this card and redraw SVG edges without recreating DOM nodes
      card.style.left = `${nextX}px`;
      card.style.top = `${nextY}px`;
      renderEdges();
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
      const preset = state.quickRelationPreset;
      exitConnectMode();
      if (preset) {
        const info = getRelationInfo(preset);
        saveBidirectionalEdge(fromId, contact.id, preset, info.defaultInverse);
      } else {
        const fromPos = getVisibleGraph().positions[fromId];
        const toPos = getVisibleGraph().positions[contact.id];
        const mx = fromPos && toPos ? (fromPos.x + toPos.x) / 2 : 520;
        const my = fromPos && toPos ? (fromPos.y + toPos.y) / 2 : 340;
        openNewEdgeQuickPopover(fromId, contact.id, mx, my);
      }
      return;
    }

    closeInlinePopover();
    selectContact(contact.id);
  });

  // Drop from left tray directly onto this contact card to connect in one gesture
  card.addEventListener('dragover', (event) => {
    event.preventDefault();
    card.classList.add('is-drop-target');
  });

  card.addEventListener('dragleave', () => {
    card.classList.remove('is-drop-target');
  });

  card.addEventListener('drop', (event) => {
    event.preventDefault();
    event.stopPropagation();
    card.classList.remove('is-drop-target');
    const droppedId = event.dataTransfer.getData('text/plain');
    if (!droppedId || droppedId === contact.id) return;
    const basePos = currentBucket().positions[contact.id] || { x: 500, y: 320 };
    ensureOnMap(droppedId, { x: basePos.x + 230, y: basePos.y + 40 });
    persistActiveBucket();
    renderAll();
    openNewEdgeQuickPopover(contact.id, droppedId, basePos.x + 115, basePos.y + 20);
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

// Drag from magnetic + port to another node
function startPortDrag(event, sourceContact) {
  event.stopPropagation();
  event.preventDefault();
  closeInlinePopover();

  const { positions } = getVisibleGraph();
  const srcPos = positions[sourceContact.id];
  if (!srcPos) return;

  const svgNS = 'http://www.w3.org/2000/svg';
  draftLineEl = document.createElementNS(svgNS, 'path');
  draftLineEl.classList.add('draft-line');
  edgesSvg.append(draftLineEl);

  const startClientX = event.clientX;
  const startClientY = event.clientY;
  let moved = false;

  const onMove = (e) => {
    if (Math.hypot(e.clientX - startClientX, e.clientY - startClientY) > 6) {
      moved = true;
    }
    const target = screenToWorld(e.clientX, e.clientY);
    draftLineEl.setAttribute('d', `M ${srcPos.x} ${srcPos.y} L ${Math.round(target.x)} ${Math.round(target.y)}`);

    nodesLayer.querySelectorAll('.node-card').forEach((el) => {
      const r = el.getBoundingClientRect();
      const over = el.dataset.id !== sourceContact.id && e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
      el.classList.toggle('is-drop-target', over);
    });
  };

  const onUp = (e) => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    if (draftLineEl) draftLineEl.remove();
    draftLineEl = null;

    let droppedId = null;
    nodesLayer.querySelectorAll('.node-card').forEach((el) => {
      el.classList.remove('is-drop-target');
      const r = el.getBoundingClientRect();
      if (el.dataset.id !== sourceContact.id && e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) {
        droppedId = el.dataset.id;
      }
    });

    if (droppedId) {
      const toPos = getVisibleGraph().positions[droppedId] || srcPos;
      openNewEdgeQuickPopover(sourceContact.id, droppedId, (srcPos.x + toPos.x) / 2, (srcPos.y + toPos.y) / 2);
    } else if (!moved) {
      enterConnectMode(sourceContact.id, null);
    }
  };

  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
}

// Inline Quick Popover (for both port drops and clicking any edge)
function positionInlinePopover(worldX, worldY) {
  const stageRect = canvasStage.getBoundingClientRect();
  const pt = worldToStagePx(worldX, worldY);
  const left = Math.min(stageRect.width - 280, Math.max(12, pt.x - 134));
  const top = Math.min(stageRect.height - 270, Math.max(12, pt.y + 16));
  inlinePopover.style.left = `${Math.round(left)}px`;
  inlinePopover.style.top = `${Math.round(top)}px`;
  inlinePopover.hidden = false;
}

function closeInlinePopover() {
  inlinePopover.hidden = true;
  activePopoverEdge = null;
  activePopoverPair = null;
}

function saveBidirectionalEdge(fromId, toId, fromLabel, toLabel) {
  const bucket = currentBucket();
  bucket.edges = bucket.edges.filter(
    (e) => !((e.fromId === fromId && e.toId === toId) || (e.fromId === toId && e.toId === fromId))
  );
  bucket.edges.push({ id: randomId('edge'), fromId, toId, fromLabel, toLabel });
  ensureOnMap(fromId);
  ensureOnMap(toId);
  syncRelationsArrayFromEdges(bucket.contacts, bucket.edges);
  persistActiveBucket();
  renderAll();
  showToast('Conexión bidireccional guardada en ambas fichas.');
}

function removeEdgeWithUndo(edgeId) {
  const bucket = currentBucket();
  const existing = bucket.edges.find((e) => e.id === edgeId);
  if (!existing) return;
  const snapshot = structuredClone(existing);
  bucket.edges = bucket.edges.filter((e) => e.id !== edgeId);
  syncRelationsArrayFromEdges(bucket.contacts, bucket.edges);
  persistActiveBucket();
  renderAll();

  showToast(`Conexión "${getRelationInfo(snapshot.fromLabel).label}" eliminada.`, {
    actionLabel: 'Deshacer',
    onAction: () => {
      bucket.edges.push(snapshot);
      syncRelationsArrayFromEdges(bucket.contacts, bucket.edges);
      persistActiveBucket();
      renderAll();
    }
  });
}

function openNewEdgeQuickPopover(fromId, toId, worldX, worldY) {
  const bucket = currentBucket();
  const a = bucket.contacts.find((c) => c.id === fromId);
  const b = bucket.contacts.find((c) => c.id === toId);
  if (!a || !b) return;

  activePopoverEdge = null;
  activePopoverPair = { fromId, toId };
  inlinePopoverTitle.textContent = `Conectar ${a.givenName || fullName(a)} y ${b.givenName || fullName(b)}`;
  inlinePopoverSub.textContent = 'Elegí la relación para actualizar ambas fichas:';
  inlinePopoverInvert.hidden = true;
  inlinePopoverDisconnect.hidden = true;

  inlinePopoverChoices.innerHTML = '';
  for (const choice of QUICK_POPOVER_CHOICES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'quick-choice';
    btn.textContent = choice.label;
    btn.addEventListener('click', () => {
      closeInlinePopover();
      saveBidirectionalEdge(fromId, toId, choice.key, choice.inverse);
    });
    inlinePopoverChoices.append(btn);
  }

  positionInlinePopover(worldX, worldY);
}

function openEdgeQuickPopover(edge, worldX, worldY) {
  const bucket = currentBucket();
  const a = bucket.contacts.find((c) => c.id === edge.fromId);
  const b = bucket.contacts.find((c) => c.id === edge.toId);
  if (!a || !b) return;

  activePopoverEdge = edge;
  activePopoverPair = { fromId: edge.fromId, toId: edge.toId };
  inlinePopoverTitle.textContent = `${fullName(a)} y ${fullName(b)}`;
  inlinePopoverSub.textContent = `Actual: ${getRelationInfo(edge.fromLabel).label} / ${getRelationInfo(edge.toLabel).label}`;
  inlinePopoverInvert.hidden = edge.fromLabel === edge.toLabel;
  inlinePopoverDisconnect.hidden = false;

  inlinePopoverChoices.innerHTML = '';
  for (const choice of QUICK_POPOVER_CHOICES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'quick-choice';
    if (choice.key.toLowerCase() === String(edge.fromLabel).toLowerCase()) {
      btn.classList.add('is-current');
    }
    btn.textContent = choice.label;
    btn.addEventListener('click', () => {
      edge.fromLabel = choice.key;
      edge.toLabel = choice.inverse;
      syncRelationsArrayFromEdges(bucket.contacts, bucket.edges);
      persistActiveBucket();
      closeInlinePopover();
      renderAll();
      showToast('Vínculo actualizado en ambas fichas.');
    });
    inlinePopoverChoices.append(btn);
  }

  positionInlinePopover(worldX, worldY);
}

inlinePopoverInvert.addEventListener('click', () => {
  if (!activePopoverEdge) return;
  const bucket = currentBucket();
  const prevFrom = activePopoverEdge.fromLabel;
  activePopoverEdge.fromLabel = activePopoverEdge.toLabel;
  activePopoverEdge.toLabel = prevFrom;
  syncRelationsArrayFromEdges(bucket.contacts, bucket.edges);
  persistActiveBucket();
  closeInlinePopover();
  renderAll();
  showToast('Sentido de la relación invertido.');
});

inlinePopoverDisconnect.addEventListener('click', () => {
  if (!activePopoverEdge) return;
  const id = activePopoverEdge.id;
  closeInlinePopover();
  removeEdgeWithUndo(id);
});

inlinePopoverAdvanced.addEventListener('click', () => {
  const pair = activePopoverPair;
  closeInlinePopover();
  if (pair) openConnectDialog(pair.fromId, pair.toId);
});

document.getElementById('inline-popover-close').addEventListener('click', closeInlinePopover);

// Right Inspector rendering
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
      ensureOnMap(other.id);
      selectContact(other.id);
      if (state.layoutMode === 'tree') {
        state.treeRootId = other.id;
        renderAll({ autoFit: true });
setInspectorTab('relations');
requestAnimationFrame(() => fitToView());
window.addEventListener('resize', () => fitToView());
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
    removeBtn.addEventListener('click', () => removeEdgeWithUndo(edge.id));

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

  sourceSelect.value = state.activeMode;
  const isGoogleConnected = state.activeMode === 'google' && hasActiveGoogleToken();
  connectGoogleTopbarBtn.hidden = isGoogleConnected;
  pullGoogleTopbarBtn.hidden = !isGoogleConnected;
  trayConnectBox.hidden = isGoogleConnected;

  const layoutRadio = document.querySelector(`input[name="layout-mode"][value="${state.layoutMode}"]`);
  if (layoutRadio) layoutRadio.checked = true;

  toggleCoupleBtn.setAttribute('aria-pressed', String(state.coupleBranchesEnabled));
  toggleCoupleBtn.textContent = state.coupleBranchesEnabled ? 'Parejas: ramas' : 'Parejas: directas';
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
  renderTray();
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
  closeInlinePopover();
  renderAll({ autoFit: true });
setInspectorTab('relations');
requestAnimationFrame(() => fitToView());
window.addEventListener('resize', () => fitToView());
}

function enterConnectMode(fromId, presetKey = null) {
  const contact = currentBucket().contacts.find((c) => c.id === fromId);
  if (!contact) return;
  state.connectSourceId = fromId;
  state.quickRelationPreset = presetKey;
  const presetText = presetKey ? ` como ${getRelationInfo(presetKey).label}` : '';
  connectBannerText.textContent = `Conectando desde ${fullName(contact)}${presetText}. Tocá otra persona en el mapa.`;
  connectBanner.hidden = false;
  viewport.classList.add('is-connecting');
}

function exitConnectMode() {
  state.connectSourceId = null;
  state.quickRelationPreset = null;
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

  const validIds = new Set(freshContacts.map((c) => c.id));
  const preservedOnMap = (buckets.google.onMapIds || []).filter((id) => validIds.has(id));
  buckets.google.onMapIds = preservedOnMap.length > 0 ? preservedOnMap : defaultOnMapIds(freshContacts, edges);

  state.activeMode = 'google';
  state.trayOpen = true;
  persistActiveBucket();
  renderAll({ autoFit: true });
setInspectorTab('relations');
requestAnimationFrame(() => fitToView());
window.addEventListener('resize', () => fitToView());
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
    onMapIds: defaultOnMapIds(parsed, edges),
    baselineContacts: structuredClone(parsed)
  };
  state.activeMode = 'vcard';
  state.selectedId = parsed[0]?.id || null;
  state.trayOpen = true;
  persistActiveBucket();
  renderAll({ autoFit: true });
setInspectorTab('relations');
requestAnimationFrame(() => fitToView());
window.addEventListener('resize', () => fitToView());
  showToast(`Se importaron ${parsed.length} contactos desde vCard.`);
}

// Full Connect dialog (custom labels & full picker)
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
  customOpt.textContent = 'Etiqueta personalizada';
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

function openConnectDialog(fromId, toId = null, presetKey = 'spouse') {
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
  const info = getRelationInfo(presetKey);
  connectTypeSelect.value = RELATION_CATALOG.some((r) => r.key === presetKey) ? presetKey : 'spouse';
  connectInverseSelect.value = RELATION_CATALOG.some((r) => r.key === info.defaultInverse) ? info.defaultInverse : 'spouse';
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

  connectDialog.close('saved');
  saveBidirectionalEdge(fromId, toId, fromLabel, toLabel);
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

// Native button triggers for hidden file inputs (accessible keyboard activation)
const photoFileInput = document.getElementById('photo-file-input');
document.getElementById('change-photo-btn').addEventListener('click', () => photoFileInput.click());

photoFileInput.addEventListener('change', async (event) => {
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
  ensureOnMap(id);
  state.selectedId = id;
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
  const origin = window.location.origin;
  try {
    await navigator.clipboard.writeText(origin);
    showToast('Origen copiado al portapapeles.');
  } catch {
    const tmp = document.createElement('textarea');
    tmp.value = origin;
    document.body.append(tmp);
    tmp.select();
    document.execCommand('copy');
    tmp.remove();
    showToast('Origen copiado al portapapeles.');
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
      bucket.onMapIds = (bucket.onMapIds || []).map((id) => (id === oldId ? newId : id));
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

// Controls & event listeners
function setInspectorTab(tab) {
  state.inspectorTab = tab === 'details' ? 'details' : 'relations';
  const showRelations = state.inspectorTab === 'relations';
  tabRelationsBtn.classList.toggle('is-active', showRelations);
  tabRelationsBtn.setAttribute('aria-selected', String(showRelations));
  panelRelations.hidden = !showRelations;

  tabDetailsBtn.classList.toggle('is-active', !showRelations);
  tabDetailsBtn.setAttribute('aria-selected', String(!showRelations));
  panelDetails.hidden = showRelations;
}

tabRelationsBtn.addEventListener('click', () => setInspectorTab('relations'));
tabDetailsBtn.addEventListener('click', () => setInspectorTab('details'));

connectGoogleTopbarBtn.addEventListener('click', openGoogleConnectDialog);
document.getElementById('tray-connect-google-btn').addEventListener('click', openGoogleConnectDialog);
pullGoogleTopbarBtn.addEventListener('click', async () => {
  try {
    await doGooglePull({ interactive: false });
    showToast(`Pull completado: ${buckets.google.contacts.length} contactos actualizados.`);
  } catch (err) {
    showStatusError(err.message);
  }
});

toggleTrayBtn.addEventListener('click', () => {
  state.trayOpen = !state.trayOpen;
  renderTray();
  requestAnimationFrame(fitToView);
});

traySearchInput.addEventListener('input', () => {
  state.trayQuery = traySearchInput.value;
  renderTray();
});

document.querySelectorAll('input[name="tray-filter"]').forEach((input) => {
  input.addEventListener('change', () => {
    state.trayFilter = input.value;
    renderTray();
  });
});

sourceSelect.addEventListener('change', () => {
  const mode = sourceSelect.value;
  statusBanner.hidden = true;
  closeInlinePopover();
  if (mode === 'google') {
    if (!state.googleClientId || !hasActiveGoogleToken() || buckets.google.contacts.length === 0) {
      openGoogleConnectDialog();
      return;
    }
    state.activeMode = 'google';
    renderAll({ autoFit: true });
setInspectorTab('relations');
requestAnimationFrame(() => fitToView());
window.addEventListener('resize', () => fitToView());
    return;
  }
  if (mode === 'vcard') {
    if (buckets.vcard.contacts.length === 0) {
      vcardDialog.showModal();
      return;
    }
    state.activeMode = 'vcard';
    renderAll({ autoFit: true });
setInspectorTab('relations');
requestAnimationFrame(() => fitToView());
window.addEventListener('resize', () => fitToView());
    return;
  }
  state.activeMode = 'demo';
  renderAll({ autoFit: true });
setInspectorTab('relations');
requestAnimationFrame(() => fitToView());
window.addEventListener('resize', () => fitToView());
});

document.querySelectorAll('input[name="layout-mode"]').forEach((input) => {
  input.addEventListener('change', () => setLayoutMode(input.value));
});

toggleCoupleBtn.addEventListener('click', () => {
  state.coupleBranchesEnabled = !state.coupleBranchesEnabled;
  renderTopbar();
  renderEdges();
});

// Inspector quick relation buttons
document.querySelectorAll('[data-quick-rel]').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (!state.selectedId) return;
    openConnectDialog(state.selectedId, null, btn.dataset.quickRel);
  });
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
  const fresh = createInitialDemoData();
  fresh.onMapIds = defaultOnMapIds(fresh.contacts, fresh.edges);
  buckets.demo = fresh;
  persistActiveBucket();
  renderAll({ autoFit: true });
setInspectorTab('relations');
requestAnimationFrame(() => fitToView());
window.addEventListener('resize', () => fitToView());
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
setInspectorTab('relations');
requestAnimationFrame(() => fitToView());
window.addEventListener('resize', () => fitToView());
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

const vcardFileInput = document.getElementById('vcard-file-input');
const vcardModalInput = document.getElementById('vcard-modal-input');
document.getElementById('import-vcard-footer-btn').addEventListener('click', () => vcardFileInput.click());
document.getElementById('vcard-modal-trigger-btn').addEventListener('click', () => vcardModalInput.click());

vcardFileInput.addEventListener('change', async (event) => {
  const file = event.target.files?.[0];
  event.target.value = '';
  await importVCardFile(file);
});

vcardModalInput.addEventListener('change', async (event) => {
  const file = event.target.files?.[0];
  event.target.value = '';
  vcardDialog.close('selected');
  await importVCardFile(file);
});

// Canvas drag-and-drop from left tray onto empty canvas
canvasStage.addEventListener('dragover', (event) => {
  event.preventDefault();
  canvasStage.classList.add('is-drop-active');
});

canvasStage.addEventListener('dragleave', (event) => {
  if (!canvasStage.contains(event.relatedTarget)) {
    canvasStage.classList.remove('is-drop-active');
  }
});

canvasStage.addEventListener('drop', (event) => {
  event.preventDefault();
  canvasStage.classList.remove('is-drop-active');
  const contactId = event.dataTransfer.getData('text/plain');
  if (!contactId) return;
  const coords = screenToWorld(event.clientX, event.clientY);
  ensureOnMap(contactId, coords);
  persistActiveBucket();
  state.selectedId = contactId;
  renderAll();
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
      ensureOnMap(contact.id);
      persistActiveBucket();
      selectContact(contact.id);
      renderTray();
      if (state.layoutMode === 'tree') {
        state.treeRootId = contact.id;
        renderAll({ autoFit: true });
setInspectorTab('relations');
requestAnimationFrame(() => fitToView());
window.addEventListener('resize', () => fitToView());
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
  if (!event.target.closest('#inline-popover') && !event.target.closest('.edge-group') && !event.target.closest('.node-port')) {
    closeInlinePopover();
  }
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    closeInlinePopover();
    exitConnectMode();
  }
});

// Pan and zoom
let panning = false;
let panStartX = 0;
let panStartY = 0;
let camStartX = 0;
let camStartY = 0;

viewport.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || event.target.closest('.node-card') || event.target.closest('.edge-group')) return;
  closeInlinePopover();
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

// Support prefilling client_id via URL parameter
const urlClientId = new URLSearchParams(window.location.search).get('client_id');
if (urlClientId) {
  state.googleClientId = urlClientId.trim();
  localStorage.setItem(STORAGE_KEYS.clientId, state.googleClientId);
  window.history.replaceState({}, '', window.location.pathname);
}

renderAll({ autoFit: true });
setInspectorTab('relations');
requestAnimationFrame(() => fitToView());
window.addEventListener('resize', () => fitToView());
