import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  computeAutoPositions,
  computeCoupleBranchGeometry,
  computeTreeLayout,
  createInitialDemoData,
  exportContactsToVCard,
  findCoupleBranches,
  getContactFullName,
  getContactInitials,
  getRelationInfo,
  type Contact,
  type NodePositionMap,
  type RelationCategory,
} from './core';

type LayoutMode = 'graph' | 'tree';
type TrayFilter = 'unlinked' | 'all';

const EDGE_COLORS: Record<RelationCategory, string> = {
  partner: '#c23b5a',
  family: '#0f766e',
  work: '#2347d5',
  social: '#b45309',
  custom: '#64748b',
};

const AVATAR_PALETTE = ['#0f766e', '#2347d5', '#9a3412', '#6d28d9', '#be123c', '#334155'];

function getAvatarColor(contactId: string): string {
  let hash = 0;
  for (let index = 0; index < contactId.length; index += 1) {
    hash = (hash * 31 + contactId.charCodeAt(index)) % AVATAR_PALETTE.length;
  }
  return AVATAR_PALETTE[Math.abs(hash) % AVATAR_PALETTE.length];
}

function matchesSearchQuery(contact: Contact, normalizedQuery: string): boolean {
  if (!normalizedQuery) {
    return true;
  }
  const searchableFields = [
    getContactFullName(contact),
    contact.nickname,
    contact.organizationName,
    contact.jobTitle,
    contact.notes,
  ];
  return searchableFields.some((field) => field.toLowerCase().includes(normalizedQuery));
}

export function App() {
  const dataset = useMemo(() => createInitialDemoData(), []);
  const [selectedContactId, setSelectedContactId] = useState<string>(
    dataset.contacts[0]?.id ?? '',
  );
  const [layoutMode, setLayoutMode] = useState<LayoutMode>('graph');
  const [coupleBranchesEnabled, setCoupleBranchesEnabled] = useState(true);
  const [trayFilter, setTrayFilter] = useState<TrayFilter>('unlinked');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const searchInputId = useId();
  const canvasViewportRef = useRef<HTMLDivElement | null>(null);

  const contactsById = useMemo(
    () => new Map(dataset.contacts.map((contact) => [contact.id, contact])),
    [dataset.contacts],
  );

  const linkedContactIds = useMemo(() => {
    const linked = new Set<string>();
    for (const edge of dataset.edges) {
      linked.add(edge.fromId);
      linked.add(edge.toId);
    }
    return linked;
  }, [dataset.edges]);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const matchingIds = useMemo(() => {
    if (!normalizedQuery) {
      return null;
    }
    return new Set(
      dataset.contacts
        .filter((contact) => matchesSearchQuery(contact, normalizedQuery))
        .map((contact) => contact.id),
    );
  }, [dataset.contacts, normalizedQuery]);

  const visibleGraph = useMemo(() => {
    if (layoutMode === 'tree') {
      const treePositions = computeTreeLayout(dataset.contacts, dataset.edges, selectedContactId);
      const visibleIds = new Set(Object.keys(treePositions));
      return {
        contacts: dataset.contacts.filter((contact) => visibleIds.has(contact.id)),
        edges: dataset.edges.filter(
          (edge) => visibleIds.has(edge.fromId) && visibleIds.has(edge.toId),
        ),
        positions: treePositions,
      };
    }

    const graphContacts = dataset.contacts.filter((contact) => linkedContactIds.has(contact.id));
    const graphPositions: NodePositionMap = computeAutoPositions(
      graphContacts,
      dataset.edges,
      dataset.positions,
    );

    return {
      contacts: graphContacts,
      edges: dataset.edges,
      positions: graphPositions,
    };
  }, [dataset, layoutMode, linkedContactIds, selectedContactId]);

  const canvasBounds = useMemo(() => {
    const coordinates = visibleGraph.contacts
      .map((contact) => visibleGraph.positions[contact.id])
      .filter((position): position is { x: number; y: number } => Boolean(position));

    if (coordinates.length === 0) {
      return { minX: 0, minY: 0, width: 940, height: 590 };
    }

    const rawMinX = Math.min(...coordinates.map((point) => point.x));
    const rawMaxX = Math.max(...coordinates.map((point) => point.x));
    const rawMinY = Math.min(...coordinates.map((point) => point.y));
    const rawMaxY = Math.max(...coordinates.map((point) => point.y));

    const minX = rawMinX - 110;
    const minY = rawMinY - 65;
    const width = Math.max(760, rawMaxX - rawMinX + 220);
    const height = Math.max(460, rawMaxY - rawMinY + 130);

    return { minX, minY, width, height };
  }, [visibleGraph]);

  const coupleRenderData = useMemo(() => {
    if (!coupleBranchesEnabled) {
      return { geometries: [], consumedEdgeIds: new Set<string>() };
    }
    const result = findCoupleBranches(visibleGraph.contacts, visibleGraph.edges);
    const geometries = result.branches
      .map((branch) =>
        computeCoupleBranchGeometry(branch, visibleGraph.positions, selectedContactId),
      )
      .filter((geometry): geometry is NonNullable<typeof geometry> => Boolean(geometry));
    return { geometries, consumedEdgeIds: result.consumedEdgeIds };
  }, [coupleBranchesEnabled, visibleGraph, selectedContactId]);

  const trayContacts = useMemo(() => {
    const baseList =
      trayFilter === 'unlinked'
        ? dataset.contacts.filter((contact) => !linkedContactIds.has(contact.id))
        : dataset.contacts;

    if (!matchingIds) {
      return baseList;
    }
    return baseList.filter((contact) => matchingIds.has(contact.id));
  }, [dataset.contacts, linkedContactIds, matchingIds, trayFilter]);

  const selectedContact = contactsById.get(selectedContactId) ?? dataset.contacts[0];

  const selectedBidirectionalLinks = useMemo(() => {
    if (!selectedContact) {
      return [];
    }
    return dataset.edges
      .filter((edge) => edge.fromId === selectedContact.id || edge.toId === selectedContact.id)
      .map((edge) => {
        const isOrigin = edge.fromId === selectedContact.id;
        const otherId = isOrigin ? edge.toId : edge.fromId;
        const otherContact = contactsById.get(otherId);
        if (!otherContact) {
          return null;
        }
        return {
          edgeId: edge.id,
          otherId,
          otherName: getContactFullName(otherContact),
          otherGivenName: otherContact.givenName || getContactFullName(otherContact),
          forwardLabel: getRelationInfo(isOrigin ? edge.fromLabel : edge.toLabel).label,
          inverseLabel: getRelationInfo(isOrigin ? edge.toLabel : edge.fromLabel).label,
        };
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item));
  }, [contactsById, dataset.edges, selectedContact]);

  useEffect(() => {
    const viewport = canvasViewportRef.current;
    if (!viewport || viewport.scrollWidth <= viewport.clientWidth) {
      return;
    }
    viewport.scrollLeft = Math.round((viewport.scrollWidth - viewport.clientWidth) / 2);
  }, [layoutMode]);

  function handleExportVCard() {
    const vcardText = exportContactsToVCard(dataset.contacts);
    if (typeof URL.createObjectURL !== 'function') {
      setStatusMessage(`Se prepararon ${dataset.contacts.length} tarjetas en formato .vcf.`);
      return;
    }
    const blob = new Blob([vcardText], { type: 'text/vcard;charset=utf-8' });
    const downloadUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = downloadUrl;
    link.download = 'contacts-tree-demo.vcf';
    document.body.append(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(downloadUrl);
    setStatusMessage(`Se exportaron ${dataset.contacts.length} contactos a contacts-tree-demo.vcf.`);
  }

  return (
    <div className="app-shell">
      <a href="#mapa-principal" className="skip-link visually-hidden">
        Saltar al mapa de contactos
      </a>

      <header className="topbar">
        <div className="topbar-brand">
          <img
            src="/icons/icon.svg"
            alt=""
            width={32}
            height={32}
            className="brand-mark"
          />
          <div>
            <h1 className="brand-title">Contacts Tree</h1>
            <div className="brand-meta">
              <span>{dataset.contacts.length} contactos</span>
              <span className="demo-pill">Modo demo</span>
            </div>
          </div>
        </div>

        <search className="topbar-search">
          <label htmlFor={searchInputId} className="visually-hidden">
            Buscar contacto por nombre o empresa
          </label>
          <input
            id={searchInputId}
            type="search"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            placeholder="Buscar: Sofía, Estudio Sur"
          />
        </search>

        <div className="topbar-controls">
          <fieldset className="segmented" aria-label="Vista del mapa">
            <legend className="visually-hidden">Vista del mapa</legend>
            <label className="segmented-option">
              <input
                type="radio"
                name="layout-mode"
                value="graph"
                checked={layoutMode === 'graph'}
                onChange={() => {
                  setLayoutMode('graph');
                  setStatusMessage('Vista cambiada a grafo completo.');
                }}
              />
              <span>Grafo</span>
            </label>
            <label className="segmented-option">
              <input
                type="radio"
                name="layout-mode"
                value="tree"
                checked={layoutMode === 'tree'}
                onChange={() => {
                  setLayoutMode('tree');
                  setStatusMessage('Vista cambiada a árbol enfocado.');
                }}
              />
              <span>Árbol</span>
            </label>
          </fieldset>

          <button
            type="button"
            className={`btn ${coupleBranchesEnabled ? 'btn-active' : ''}`}
            aria-pressed={coupleBranchesEnabled}
            onClick={() => {
              const nextValue = !coupleBranchesEnabled;
              setCoupleBranchesEnabled(nextValue);
              setStatusMessage(
                nextValue
                  ? 'Ramas de parejas activadas.'
                  : 'Mostrando vínculos directos entre parejas e hijos.',
              );
            }}
          >
            {coupleBranchesEnabled ? 'Parejas: ramas' : 'Parejas: directas'}
          </button>

          <button type="button" className="btn btn-primary" onClick={handleExportVCard}>
            Exportar .vcf
          </button>
        </div>
      </header>

      <div className="workspace">
        <aside className="tray" aria-label="Bandeja de agenda">
          <div className="tray-header">
            <h2 className="panel-heading">Agenda</h2>
            <span className="count-badge">{trayContacts.length}</span>
          </div>

          <fieldset className="segmented segmented-full" aria-label="Filtro de agenda">
            <legend className="visually-hidden">Filtro de agenda</legend>
            <label className="segmented-option">
              <input
                type="radio"
                name="tray-filter"
                value="unlinked"
                checked={trayFilter === 'unlinked'}
                onChange={() => setTrayFilter('unlinked')}
              />
              <span>Libres</span>
            </label>
            <label className="segmented-option">
              <input
                type="radio"
                name="tray-filter"
                value="all"
                checked={trayFilter === 'all'}
                onChange={() => setTrayFilter('all')}
              />
              <span>Todos</span>
            </label>
          </fieldset>

          <p className="muted-text">
            {trayFilter === 'unlinked'
              ? 'Personas todavía sin vínculos en el mapa.'
              : 'Listado completo de contactos cargados en modo demo.'}
          </p>

          {trayContacts.length > 0 ? (
            <ul className="tray-list" role="list">
              {trayContacts.map((contact) => {
                const contactName = getContactFullName(contact);
                const isSelected = contact.id === selectedContact?.id;
                return (
                  <li key={contact.id}>
                    <button
                      type="button"
                      className={`tray-card ${isSelected ? 'is-selected' : ''}`}
                      aria-pressed={isSelected}
                      onClick={() => setSelectedContactId(contact.id)}
                    >
                      <span
                        className="avatar"
                        aria-hidden="true"
                        style={{ '--avatar-bg': getAvatarColor(contact.id) } as React.CSSProperties}
                      >
                        {getContactInitials(contact)}
                      </span>
                      <span className="tray-card-body">
                        <span className="tray-card-name">{contactName}</span>
                        <span className="tray-card-sub">
                          {contact.organizationName || contact.jobTitle || 'Sin organización'}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="empty-state">No hay contactos que coincidan con la búsqueda.</p>
          )}

          <div className="tray-footer">
            <p className="muted-text">
              Datos de prueba cargados localmente. La sincronización con Google Contacts y la
              edición interactiva llegarán en las próximas entregas.
            </p>
          </div>
        </aside>

        <main className="canvas-stage" aria-labelledby="mapa-principal">
          <h2 id="mapa-principal" tabIndex={-1} className="visually-hidden">
            Mapa visual de contactos
          </h2>

          <div className="canvas-viewport" ref={canvasViewportRef}>
            <div className="canvas-board">
              <svg
                className="edges-svg"
                role="img"
                aria-label={`Red de ${visibleGraph.contacts.length} contactos y ${visibleGraph.edges.length} vínculos`}
                viewBox={`${canvasBounds.minX} ${canvasBounds.minY} ${canvasBounds.width} ${canvasBounds.height}`}
                preserveAspectRatio="none"
              >
                {coupleRenderData.geometries.map((geometry) => {
                  const isHighlighted = Boolean(
                    selectedContact &&
                      (geometry.branch.partnerA === selectedContact.id ||
                        geometry.branch.partnerB === selectedContact.id ||
                        geometry.branch.childIds.includes(selectedContact.id)),
                  );
                  const stateClass = isHighlighted
                    ? 'is-highlighted'
                    : selectedContact
                      ? 'is-dimmed'
                      : '';
                  const partnerPillWidth = Math.max(58, geometry.partnerLabel.length * 7.6 + 18);
                  const familyPillWidth = Math.max(58, geometry.familyLabel.length * 7.6 + 18);

                  return (
                    <g
                      key={geometry.branch.partnerEdge.id}
                      className={`edge-group ${stateClass}`}
                    >
                      <path
                        d={geometry.partnerPath}
                        stroke={EDGE_COLORS.partner}
                        className="edge-path"
                      />
                      <rect
                        x={geometry.partnerLabelPoint.x - partnerPillWidth / 2}
                        y={geometry.partnerLabelPoint.y - 12}
                        width={partnerPillWidth}
                        height={24}
                        rx={12}
                        className="edge-label-bg"
                      />
                      <text
                        x={geometry.partnerLabelPoint.x}
                        y={geometry.partnerLabelPoint.y}
                        className="edge-label-text"
                      >
                        {geometry.partnerLabel}
                      </text>

                      <path
                        d={geometry.familyPath}
                        stroke={EDGE_COLORS.family}
                        className="edge-path"
                      />
                      <rect
                        x={geometry.familyLabelPoint.x - familyPillWidth / 2}
                        y={geometry.familyLabelPoint.y - 12}
                        width={familyPillWidth}
                        height={24}
                        rx={12}
                        className="edge-label-bg"
                      />
                      <text
                        x={geometry.familyLabelPoint.x}
                        y={geometry.familyLabelPoint.y}
                        className="edge-label-text"
                      >
                        {geometry.familyLabel}
                      </text>

                      <circle
                        cx={geometry.hubPoint.x}
                        cy={geometry.hubPoint.y}
                        r={5.5}
                        className="couple-hub"
                      />
                    </g>
                  );
                })}

                {visibleGraph.edges
                  .filter((edge) => !coupleRenderData.consumedEdgeIds.has(edge.id))
                  .map((edge) => {
                    const start = visibleGraph.positions[edge.fromId];
                    const end = visibleGraph.positions[edge.toId];
                    if (!start || !end) {
                      return null;
                    }

                    const deltaX = end.x - start.x;
                    const deltaY = end.y - start.y;
                    const distance = Math.hypot(deltaX, deltaY) || 1;
                    const midX = (start.x + end.x) / 2;
                    const midY = (start.y + end.y) / 2;
                    const curveOffset = Math.min(34, distance * 0.12);
                    const controlX = midX + (-deltaY / distance) * curveOffset;
                    const controlY = midY + (deltaX / distance) * curveOffset;
                    const labelX = 0.25 * start.x + 0.5 * controlX + 0.25 * end.x;
                    const labelY = 0.25 * start.y + 0.5 * controlY + 0.25 * end.y;

                    const activeLabel =
                      selectedContact?.id === edge.toId ? edge.toLabel : edge.fromLabel;
                    const relationInfo = getRelationInfo(activeLabel);
                    const strokeColor = EDGE_COLORS[relationInfo.category];
                    const touchesSelected = Boolean(
                      selectedContact &&
                        (edge.fromId === selectedContact.id || edge.toId === selectedContact.id),
                    );
                    const stateClass = touchesSelected
                      ? 'is-highlighted'
                      : selectedContact
                        ? 'is-dimmed'
                        : '';
                    const pillWidth = Math.max(58, relationInfo.label.length * 7.6 + 18);

                    return (
                      <g key={edge.id} className={`edge-group ${stateClass}`}>
                        <path
                          d={`M ${start.x} ${start.y} Q ${controlX} ${controlY} ${end.x} ${end.y}`}
                          stroke={strokeColor}
                          className="edge-path"
                        />
                        <rect
                          x={labelX - pillWidth / 2}
                          y={labelY - 12}
                          width={pillWidth}
                          height={24}
                          rx={12}
                          className="edge-label-bg"
                        />
                        <text x={labelX} y={labelY} className="edge-label-text">
                          {relationInfo.label}
                        </text>
                      </g>
                    );
                  })}
              </svg>

              <div className="nodes-layer">
                {visibleGraph.contacts.map((contact) => {
                  const position = visibleGraph.positions[contact.id];
                  if (!position) {
                    return null;
                  }
                  const leftPercent =
                    ((position.x - canvasBounds.minX) / canvasBounds.width) * 100;
                  const topPercent =
                    ((position.y - canvasBounds.minY) / canvasBounds.height) * 100;
                  const isSelected = contact.id === selectedContact?.id;
                  const isDimmed = Boolean(matchingIds && !matchingIds.has(contact.id));
                  const contactName = getContactFullName(contact);

                  return (
                    <button
                      key={contact.id}
                      type="button"
                      className={`contact-node ${isSelected ? 'is-selected' : ''} ${isDimmed ? 'is-dimmed' : ''}`}
                      aria-pressed={isSelected}
                      style={
                        {
                          '--node-x': `${leftPercent}%`,
                          '--node-y': `${topPercent}%`,
                        } as React.CSSProperties
                      }
                      onClick={() => setSelectedContactId(contact.id)}
                    >
                      <span
                        className="avatar"
                        aria-hidden="true"
                        style={{ '--avatar-bg': getAvatarColor(contact.id) } as React.CSSProperties}
                      >
                        {getContactInitials(contact)}
                      </span>
                      <span className="contact-node-text">
                        <span className="contact-node-name">{contactName}</span>
                        <span className="contact-node-role">
                          {contact.jobTitle || contact.organizationName || 'Contacto'}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="canvas-hud">
            <div className="legend" aria-label="Tipos de vínculo">
              <span className="legend-item">
                <span className="legend-dot legend-dot-partner" aria-hidden="true" />
                Pareja
              </span>
              <span className="legend-item">
                <span className="legend-dot legend-dot-family" aria-hidden="true" />
                Familia
              </span>
              <span className="legend-item">
                <span className="legend-dot legend-dot-work" aria-hidden="true" />
                Trabajo
              </span>
              <span className="legend-item">
                <span className="legend-dot legend-dot-social" aria-hidden="true" />
                Social
              </span>
            </div>

            <div className="canvas-summary">
              {visibleGraph.contacts.length} en mapa · {visibleGraph.edges.length} vínculos ·{' '}
              {coupleRenderData.geometries.length} ramas de pareja
            </div>
          </div>
        </main>

        <aside className="inspector" aria-label="Ficha del contacto">
          {selectedContact ? (
            <>
              <div className="inspector-header">
                <span
                  className="avatar avatar-lg"
                  aria-hidden="true"
                  style={
                    { '--avatar-bg': getAvatarColor(selectedContact.id) } as React.CSSProperties
                  }
                >
                  {getContactInitials(selectedContact)}
                </span>
                <div className="inspector-identity">
                  <h2 className="inspector-name">{getContactFullName(selectedContact)}</h2>
                  <p className="muted-text">
                    {[selectedContact.jobTitle, selectedContact.organizationName]
                      .filter(Boolean)
                      .join(', ') || 'Sin datos laborales'}
                  </p>
                  <p className="inspector-origin">Origen: {selectedContact.containerName}</p>
                </div>
              </div>

              <section className="inspector-section" aria-labelledby="vinculos-heading">
                <h3 id="vinculos-heading" className="subsection-heading">
                  Vínculos bidireccionales ({selectedBidirectionalLinks.length})
                </h3>
                {selectedBidirectionalLinks.length > 0 ? (
                  <ul className="relations-list" role="list">
                    {selectedBidirectionalLinks.map((link) => (
                      <li key={link.edgeId}>
                        <button
                          type="button"
                          className="relation-item"
                          onClick={() => setSelectedContactId(link.otherId)}
                        >
                          <span className="relation-main">
                            {link.forwardLabel}: {link.otherName}
                          </span>
                          <span className="relation-inverse">
                            En {link.otherGivenName}: {link.inverseLabel}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="muted-text">
                    Todavía no tiene vínculos cargados en el mapa de prueba.
                  </p>
                )}
              </section>

              <section className="inspector-section" aria-labelledby="datos-heading">
                <h3 id="datos-heading" className="subsection-heading">
                  Datos de la ficha
                </h3>
                <dl className="detail-list">
                  {selectedContact.nickname ? (
                    <div className="detail-row">
                      <dt>Apodo</dt>
                      <dd>{selectedContact.nickname}</dd>
                    </div>
                  ) : null}
                  {selectedContact.phones[0]?.value ? (
                    <div className="detail-row">
                      <dt>Teléfono</dt>
                      <dd>{selectedContact.phones[0].value}</dd>
                    </div>
                  ) : null}
                  {selectedContact.emails[0]?.value ? (
                    <div className="detail-row">
                      <dt>Correo</dt>
                      <dd>{selectedContact.emails[0].value}</dd>
                    </div>
                  ) : null}
                  {selectedContact.birthday ? (
                    <div className="detail-row">
                      <dt>Cumpleaños</dt>
                      <dd>{selectedContact.birthday}</dd>
                    </div>
                  ) : null}
                  {selectedContact.notes ? (
                    <div className="detail-row">
                      <dt>Notas</dt>
                      <dd>{selectedContact.notes}</dd>
                    </div>
                  ) : null}
                </dl>
              </section>
            </>
          ) : null}
        </aside>
      </div>

      <p className="visually-hidden" aria-live="polite" aria-atomic="true">
        {statusMessage}
      </p>
    </div>
  );
}
