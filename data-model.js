export const RELATION_CATALOG = [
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
  { key: 'Presentó a', label: 'Presentó a', defaultInverse: 'referredBy', category: 'social' }
];

export function getRelationInfo(key) {
  const found = RELATION_CATALOG.find((item) => item.key.toLowerCase() === String(key || '').toLowerCase());
  if (found) return found;
  return { key: key || 'Relación', label: key || 'Relación', defaultInverse: key || 'Relación', category: 'custom' };
}

export function fullName(contact) {
  if (!contact) return 'Sin nombre';
  const name = [contact.givenName, contact.familyName].filter(Boolean).join(' ').trim();
  return name || contact.organizationName || contact.nickname || 'Sin nombre';
}

export function randomId(prefix) {
  const raw = typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID().slice(0, 8)
    : Math.random().toString(36).slice(2, 10);
  return `${prefix}-${raw}`;
}

export function syncRelationsArrayFromEdges(contacts, edges) {
  const byId = new Map(contacts.map((c) => [c.id, c]));
  const relMap = new Map(contacts.map((c) => [c.id, []]));

  for (const edge of edges) {
    const a = byId.get(edge.fromId);
    const b = byId.get(edge.toId);
    if (!a || !b) continue;
    relMap.get(a.id).push({ label: edge.fromLabel, value: fullName(b), linkedId: b.id, edgeId: edge.id });
    relMap.get(b.id).push({ label: edge.toLabel, value: fullName(a), linkedId: a.id, edgeId: edge.id });
  }

  for (const contact of contacts) {
    const preservedUnlinked = (contact.relations || []).filter((r) => !r.linkedId && !r.edgeId);
    const computed = relMap.get(contact.id) || [];
    const computedNames = new Set(computed.map((r) => r.value.toLowerCase()));
    const filteredUnlinked = preservedUnlinked.filter((r) => !computedNames.has(String(r.value || '').toLowerCase()));
    contact.relations = [...computed, ...filteredUnlinked];
  }
}

export function inferEdgesFromRelations(contacts, existingEdges = []) {
  const byId = new Map(contacts.map((c) => [c.id, c]));
  const byName = new Map();
  for (const c of contacts) {
    const key = fullName(c).toLowerCase();
    if (key && key !== 'sin nombre' && !byName.has(key)) {
      byName.set(key, c);
    }
  }

  const edges = existingEdges.filter((e) => byId.has(e.fromId) && byId.has(e.toId));
  const pairSet = new Set(edges.map((e) => [e.fromId, e.toId].sort().join('::')));

  for (const contact of contacts) {
    for (const rel of contact.relations || []) {
      const target = byName.get(String(rel.value || '').trim().toLowerCase());
      if (!target || target.id === contact.id) continue;
      const pairKey = [contact.id, target.id].sort().join('::');
      if (pairSet.has(pairKey)) continue;
      pairSet.add(pairKey);

      const reverseRel = (target.relations || []).find(
        (r) => String(r.value || '').trim().toLowerCase() === fullName(contact).toLowerCase()
      );
      const fromLabel = rel.label || 'Relación';
      edges.push({
        id: randomId('edge'),
        fromId: contact.id,
        toId: target.id,
        fromLabel,
        toLabel: reverseRel?.label || getRelationInfo(fromLabel).defaultInverse
      });
    }
  }

  return edges;
}

export function computeAutoPositions(contacts, edges, existingPositions = {}) {
  const positions = { ...existingPositions };
  const missing = contacts.filter((c) => !positions[c.id]);
  if (missing.length === 0) return positions;

  const degree = new Map(contacts.map((c) => [c.id, 0]));
  for (const edge of edges) {
    degree.set(edge.fromId, (degree.get(edge.fromId) || 0) + 1);
    degree.set(edge.toId, (degree.get(edge.toId) || 0) + 1);
  }
  missing.sort((a, b) => (degree.get(b.id) || 0) - (degree.get(a.id) || 0));

  const centerX = 640;
  const centerY = 420;
  let index = 0;
  for (const contact of missing) {
    const ring = Math.floor(index / 12) + 1;
    const slot = index % 12;
    const totalInRing = Math.min(12, missing.length - (ring - 1) * 12);
    const angle = (slot / Math.max(totalInRing, 1)) * Math.PI * 2 - Math.PI / 2;
    const radius = ring === 1 && (degree.get(contact.id) || 0) > 0 ? 210 : 190 + ring * 155;
    positions[contact.id] = {
      x: Math.round(centerX + Math.cos(angle) * radius),
      y: Math.round(centerY + Math.sin(angle) * radius)
    };
    index += 1;
  }
  return positions;
}

export function computePendingDiffs(contacts, baselineContacts) {
  const baselineById = new Map((baselineContacts || []).map((c) => [c.id, c]));
  const diffs = [];

  for (const current of contacts || []) {
    const baseline = baselineById.get(current.id);
    if (!baseline) {
      diffs.push({
        id: current.id,
        name: fullName(current),
        containerName: current.containerName,
        action: 'create',
        changes: ['Crear nueva tarjeta en Google Contacts']
      });
      continue;
    }

    const changes = [];
    if ((current.givenName || '') !== (baseline.givenName || '') || (current.familyName || '') !== (baseline.familyName || '')) {
      changes.push(`Nombre: "${fullName(baseline)}" pasa a "${fullName(current)}"`);
    }
    if ((current.nickname || '') !== (baseline.nickname || '')) {
      changes.push(`Apodo: "${current.nickname || 'vacío'}"`);
    }
    if ((current.organizationName || '') !== (baseline.organizationName || '')) {
      changes.push(`Empresa: "${current.organizationName || 'vacía'}"`);
    }
    if ((current.jobTitle || '') !== (baseline.jobTitle || '')) {
      changes.push(`Cargo: "${current.jobTitle || 'vacío'}"`);
    }
    if ((current.birthday || '') !== (baseline.birthday || '')) {
      changes.push(`Cumpleaños: ${current.birthday || 'sin fecha'}`);
    }
    const curPhone = current.phones?.[0]?.value || '';
    const basePhone = baseline.phones?.[0]?.value || '';
    if (curPhone !== basePhone) {
      changes.push(`Teléfono: "${curPhone || 'vacío'}"`);
    }
    const curEmail = current.emails?.[0]?.value || '';
    const baseEmail = baseline.emails?.[0]?.value || '';
    if (curEmail !== baseEmail) {
      changes.push(`Correo: "${curEmail || 'vacío'}"`);
    }
    if ((current.notes || '') !== (baseline.notes || '')) {
      changes.push('Notas actualizadas');
    }
    if (current.photoBase64 && current.photoBase64 !== baseline.photoBase64) {
      changes.push('Foto actualizada');
    } else if (current.photoRemoved && !baseline.photoRemoved) {
      changes.push('Foto eliminada');
    }

    const normalizeRels = (rels) =>
      (rels || [])
        .map((r) => `${r.label}:${r.value}`)
        .sort()
        .join('|');
    if (normalizeRels(current.relations) !== normalizeRels(baseline.relations)) {
      const desc = (current.relations || [])
        .map((r) => `${getRelationInfo(r.label).label}: ${r.value}`)
        .join(', ');
      changes.push(`Relaciones: ${desc || 'ninguna'}`);
    }

    if (changes.length > 0) {
      diffs.push({
        id: current.id,
        name: fullName(current),
        containerName: current.containerName,
        action: 'update',
        changes
      });
    }
  }

  return diffs;
}

export function isPartnerLabel(key) {
  const k = String(key || '').toLowerCase();
  return k === 'spouse' || k === 'partner' || k === 'cónyuge' || k === 'conyuge' || k === 'pareja';
}

export function isChildFromParentLabel(key) {
  const k = String(key || '').toLowerCase();
  return k === 'child' || k === 'hijo' || k === 'hija' || k === 'son' || k === 'daughter' || k === 'hijo/a';
}

export function isParentFromChildLabel(key) {
  const k = String(key || '').toLowerCase();
  return k === 'father' || k === 'mother' || k === 'parent' || k === 'padre' || k === 'madre' || k === 'progenitor';
}

// Detect couples (spouse/partner) that share one or more visible children so they render as clean genealogical branches
export function findCoupleBranches(visibleContacts, visibleEdges) {
  const visibleIds = new Set(visibleContacts.map((c) => c.id));
  const partnerEdges = visibleEdges.filter(
    (e) => visibleIds.has(e.fromId) && visibleIds.has(e.toId) && (isPartnerLabel(e.fromLabel) || isPartnerLabel(e.toLabel))
  );

  const childrenOf = new Map();
  const addChildLink = (parentId, childId, edge) => {
    if (!childrenOf.has(parentId)) childrenOf.set(parentId, new Map());
    childrenOf.get(parentId).set(childId, edge);
  };

  for (const edge of visibleEdges) {
    if (!visibleIds.has(edge.fromId) || !visibleIds.has(edge.toId)) continue;
    if (isChildFromParentLabel(edge.fromLabel) || isParentFromChildLabel(edge.toLabel)) {
      addChildLink(edge.fromId, edge.toId, edge);
    } else if (isChildFromParentLabel(edge.toLabel) || isParentFromChildLabel(edge.fromLabel)) {
      addChildLink(edge.toId, edge.fromId, edge);
    }
  }

  const branches = [];
  const consumedEdgeIds = new Set();

  for (const pEdge of partnerEdges) {
    if (consumedEdgeIds.has(pEdge.id)) continue;
    const mapA = childrenOf.get(pEdge.fromId);
    const mapB = childrenOf.get(pEdge.toId);
    if (!mapA || !mapB) continue;

    const sharedChildIds = [];
    const childEdgeIds = [];
    for (const [childId, edgeA] of mapA.entries()) {
      const edgeB = mapB.get(childId);
      if (!edgeB) continue;
      if (consumedEdgeIds.has(edgeA.id) || consumedEdgeIds.has(edgeB.id)) continue;
      sharedChildIds.push(childId);
      childEdgeIds.push(edgeA.id, edgeB.id);
    }

    if (sharedChildIds.length > 0) {
      consumedEdgeIds.add(pEdge.id);
      for (const id of childEdgeIds) consumedEdgeIds.add(id);
      branches.push({
        partnerEdge: pEdge,
        partnerA: pEdge.fromId,
        partnerB: pEdge.toId,
        childIds: sharedChildIds,
        sampleChildEdge: visibleEdges.find((e) => e.id === childEdgeIds[0])
      });
    }
  }

  return { branches, consumedEdgeIds };
}

export function createInitialDemoData() {
  const contacts = [
    {
      id: 'demo-1',
      containerName: 'Demo',
      givenName: 'Martín',
      familyName: 'Ríos',
      nickname: 'Tincho',
      organizationName: 'Estudio Sur',
      jobTitle: 'Director creativo',
      birthday: '1988-05-14',
      phones: [{ label: 'mobile', value: '+54 9 11 4820-3109' }],
      emails: [{ label: 'work', value: 'martin@estudiosur.ar' }],
      relations: [],
      photoUrl: null,
      photoBase64: null,
      photoRemoved: false,
      notes: 'Punto de partida del mapa de prueba.'
    },
    {
      id: 'demo-2',
      containerName: 'Demo',
      givenName: 'Sofía',
      familyName: 'Méndez',
      nickname: 'Sofi',
      organizationName: 'Editorial Norte',
      jobTitle: 'Editora',
      birthday: '1990-09-22',
      phones: [{ label: 'mobile', value: '+54 9 11 5311-9420' }],
      emails: [{ label: 'home', value: 'sofia.mendez@gmail.com' }],
      relations: [],
      photoUrl: null,
      photoBase64: null,
      photoRemoved: false,
      notes: 'Cumpleaños en septiembre, le gusta el café de especialidad.'
    },
    {
      id: 'demo-3',
      containerName: 'Demo',
      givenName: 'Mateo',
      familyName: 'Ríos',
      nickname: '',
      organizationName: 'Escuela Belgrano',
      jobTitle: 'Estudiante',
      birthday: '2016-03-11',
      phones: [],
      emails: [],
      relations: [],
      photoUrl: null,
      photoBase64: null,
      photoRemoved: false,
      notes: 'Juega al básquet los martes y jueves.'
    },
    {
      id: 'demo-4',
      containerName: 'Demo',
      givenName: 'Clara',
      familyName: 'Ríos',
      nickname: 'Clari',
      organizationName: 'Taller de Cerámica',
      jobTitle: 'Ceramista',
      birthday: '1992-11-02',
      phones: [{ label: 'mobile', value: '+54 9 11 6102-7745' }],
      emails: [{ label: 'home', value: 'clara.rios@gmail.com' }],
      relations: [],
      photoUrl: null,
      photoBase64: null,
      photoRemoved: false,
      notes: 'Tiene el taller en Chacarita.'
    },
    {
      id: 'demo-5',
      containerName: 'Demo',
      givenName: 'Carlos',
      familyName: 'Ríos',
      nickname: '',
      organizationName: 'Estudio Contable Ríos',
      jobTitle: 'Contador',
      birthday: '1959-07-19',
      phones: [{ label: 'mobile', value: '+54 9 11 4412-8801' }],
      emails: [{ label: 'work', value: 'carlos@rioscontable.ar' }],
      relations: [],
      photoUrl: null,
      photoBase64: null,
      photoRemoved: false,
      notes: ''
    },
    {
      id: 'demo-6',
      containerName: 'Demo',
      givenName: 'Elena',
      familyName: 'Vega',
      nickname: '',
      organizationName: 'Hospital Italiano',
      jobTitle: 'Pediatra',
      birthday: '1961-02-28',
      phones: [{ label: 'mobile', value: '+54 9 11 4901-2234' }],
      emails: [{ label: 'home', value: 'elena.vega@gmail.com' }],
      relations: [],
      photoUrl: null,
      photoBase64: null,
      photoRemoved: false,
      notes: ''
    },
    {
      id: 'demo-7',
      containerName: 'Demo',
      givenName: 'Julián',
      familyName: 'Paz',
      nickname: 'Juli',
      organizationName: 'Estudio Sur',
      jobTitle: 'Desarrollador iOS',
      birthday: '1991-06-08',
      phones: [{ label: 'mobile', value: '+54 9 11 3340-5591' }],
      emails: [{ label: 'work', value: 'julian@estudiosur.ar' }],
      relations: [],
      photoUrl: null,
      photoBase64: null,
      photoRemoved: false,
      notes: 'Nos presentó al equipo de producto.'
    },
    {
      id: 'demo-8',
      containerName: 'Demo',
      givenName: 'Valentina',
      familyName: 'Cruz',
      nickname: 'Valen',
      organizationName: 'Estudio Sur',
      jobTitle: 'Diseñadora de producto',
      birthday: '1993-12-03',
      phones: [{ label: 'mobile', value: '+54 9 11 5580-1922' }],
      emails: [{ label: 'work', value: 'valentina@estudiosur.ar' }],
      relations: [],
      photoUrl: null,
      photoBase64: null,
      photoRemoved: false,
      notes: ''
    },
    {
      id: 'demo-9',
      containerName: 'Demo',
      givenName: 'Diego',
      familyName: 'Salinas',
      nickname: '',
      organizationName: 'Finca Andes',
      jobTitle: 'Fundador',
      birthday: '1986-08-25',
      phones: [{ label: 'mobile', value: '+54 9 261 512-3044' }],
      emails: [{ label: 'work', value: 'diego@fincaandes.ar' }],
      relations: [],
      photoUrl: null,
      photoBase64: null,
      photoRemoved: false,
      notes: 'Cliente de Mendoza, vino recomendado por Julián.'
    },
    {
      id: 'demo-10',
      containerName: 'Demo',
      givenName: 'Lucía',
      familyName: 'Ferreira',
      nickname: 'Lu',
      organizationName: 'Editorial Norte',
      jobTitle: 'Directora de arte',
      birthday: '1989-04-17',
      phones: [{ label: 'mobile', value: '+54 9 11 6291-4408' }],
      emails: [{ label: 'work', value: 'lucia@editorialnorte.ar' }],
      relations: [],
      photoUrl: null,
      photoBase64: null,
      photoRemoved: false,
      notes: ''
    },
    {
      id: 'demo-11',
      containerName: 'Demo',
      givenName: 'Camila',
      familyName: 'Ríos',
      nickname: 'Cami',
      organizationName: 'Escuela Belgrano',
      jobTitle: 'Estudiante',
      birthday: '2019-08-14',
      phones: [],
      emails: [],
      relations: [],
      photoUrl: null,
      photoBase64: null,
      photoRemoved: false,
      notes: 'Hermana menor de Mateo.'
    },
    {
      id: 'demo-12',
      containerName: 'Demo',
      givenName: 'Tomás',
      familyName: 'Herrera',
      nickname: 'Tomi',
      organizationName: 'Estudio Sur',
      jobTitle: 'Productor',
      birthday: '1994-01-20',
      phones: [{ label: 'mobile', value: '+54 9 11 5982-3310' }],
      emails: [{ label: 'work', value: 'tomas@estudiosur.ar' }],
      relations: [],
      photoUrl: null,
      photoBase64: null,
      photoRemoved: false,
      notes: 'Contacto sin vínculos todavía en la bandeja lateral.'
    },
    {
      id: 'demo-13',
      containerName: 'Demo',
      givenName: 'Paula',
      familyName: 'Gómez',
      nickname: '',
      organizationName: 'Clínica Norte',
      jobTitle: 'Kinesióloga',
      birthday: '1987-10-05',
      phones: [{ label: 'mobile', value: '+54 9 11 4710-2219' }],
      emails: [{ label: 'home', value: 'paula.gomez@gmail.com' }],
      relations: [],
      photoUrl: null,
      photoBase64: null,
      photoRemoved: false,
      notes: ''
    }
  ];

  const edges = [
    { id: 'edge-1', fromId: 'demo-1', toId: 'demo-2', fromLabel: 'spouse', toLabel: 'spouse' },
    { id: 'edge-2', fromId: 'demo-1', toId: 'demo-3', fromLabel: 'Hijo', toLabel: 'father' },
    { id: 'edge-3', fromId: 'demo-2', toId: 'demo-3', fromLabel: 'Hijo', toLabel: 'mother' },
    { id: 'edge-13', fromId: 'demo-1', toId: 'demo-11', fromLabel: 'Hija', toLabel: 'father' },
    { id: 'edge-14', fromId: 'demo-2', toId: 'demo-11', fromLabel: 'Hija', toLabel: 'mother' },
    { id: 'edge-4', fromId: 'demo-1', toId: 'demo-4', fromLabel: 'sister', toLabel: 'brother' },
    { id: 'edge-5', fromId: 'demo-1', toId: 'demo-5', fromLabel: 'father', toLabel: 'Hijo' },
    { id: 'edge-6', fromId: 'demo-1', toId: 'demo-6', fromLabel: 'mother', toLabel: 'Hijo' },
    { id: 'edge-7', fromId: 'demo-5', toId: 'demo-6', fromLabel: 'spouse', toLabel: 'spouse' },
    { id: 'edge-8', fromId: 'demo-4', toId: 'demo-5', fromLabel: 'father', toLabel: 'Hija' },
    { id: 'edge-9', fromId: 'demo-1', toId: 'demo-7', fromLabel: 'Colega', toLabel: 'Colega' },
    { id: 'edge-10', fromId: 'demo-1', toId: 'demo-8', fromLabel: 'Colega', toLabel: 'Colega' },
    { id: 'edge-11', fromId: 'demo-7', toId: 'demo-9', fromLabel: 'Presentó a', toLabel: 'referredBy' },
    { id: 'edge-12', fromId: 'demo-2', toId: 'demo-10', fromLabel: 'friend', toLabel: 'friend' }
  ];

  const positions = {
    'demo-5': { x: 340, y: 90 },
    'demo-6': { x: 600, y: 90 },
    'demo-4': { x: 185, y: 245 },
    'demo-1': { x: 470, y: 270 },
    'demo-2': { x: 755, y: 270 },
    'demo-10': { x: 830, y: 115 },
    'demo-3': { x: 510, y: 455 },
    'demo-11': { x: 715, y: 455 },
    'demo-7': { x: 215, y: 410 },
    'demo-8': { x: 335, y: 545 },
    'demo-9': { x: 120, y: 545 }
  };

  syncRelationsArrayFromEdges(contacts, edges);

  return {
    contacts,
    edges,
    positions,
    baselineContacts: structuredClone(contacts)
  };
}
