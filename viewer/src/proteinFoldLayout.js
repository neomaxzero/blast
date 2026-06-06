import { buildProteinFoldContacts, directoryId, domainId } from "./contactEdges.js";
import { unitHash } from "./deterministicHash.js";

const ITERATIONS = 140;
const MAX_STEP = 0.42;

export function createProteinFoldLayout({ nodes, edges = [], reviewPriority = [] }) {
  const sequence = [...nodes].sort(sequenceCompare);
  const indexByPath = new Map(sequence.map((node, index) => [node.path, index]));
  const contacts = buildProteinFoldContacts({ nodes: sequence, edges, reviewPriority });
  const domains = [...new Set(sequence.map(domainId))].sort();
  const domainAnchors = new Map(domains.map((domain, index) => [domain, domainAnchor(domain, index, domains.length)]));
  const positions = sequence.map((node, index) => initialPosition(node, index, sequence, domainAnchors));
  const initialPositions = positions.map(clonePoint);
  const contactIndexes = contacts
    .map((contact) => ({
      ...contact,
      sourceIndex: indexByPath.get(contact.source),
      targetIndex: indexByPath.get(contact.target),
    }))
    .filter((contact) => Number.isInteger(contact.sourceIndex) && Number.isInteger(contact.targetIndex));
  const sequenceEdges = buildSequenceEdges(sequence, indexByPath);

  for (let iteration = 0; iteration < ITERATIONS; iteration += 1) {
    const deltas = sequence.map(() => ({ x: 0, y: 0, z: 0 }));
    applyContactAttraction(positions, deltas, contactIndexes);
    applyContactAttraction(positions, deltas, sequenceEdges);
    applyRepulsion(positions, deltas);
    applyDomainAnchors(sequence, positions, deltas, domainAnchors);
    applyDeltas(positions, deltas);
  }

  const normalized = normalizePositions(positions);
  const initialNormalized = normalizePositions(initialPositions);
  const contactsByPath = contactStats(sequence, contacts);
  const positionByPath = new Map();
  const debugByPath = new Map();

  sequence.forEach((node, index) => {
    const finalPosition = normalized[index];
    const initialPositionValue = initialNormalized[index];
    positionByPath.set(node.path, finalPosition);
    debugByPath.set(node.path, {
      sequenceIndex: index,
      domainId: domainId(node),
      directoryId: directoryId(node),
      initialPosition: roundPoint(initialPositionValue),
      finalPosition: roundPoint(finalPosition),
      contactEdgeCount: contactsByPath.get(node.path)?.count || 0,
      strongestContacts: contactsByPath.get(node.path)?.strongest || [],
      layoutMode: "protein-fold",
    });
  });

  return {
    mode: "protein-fold",
    sequence,
    contacts,
    positionByPath,
    debugByPath,
  };
}

export function summarizeProteinFoldDomains(nodes, positionByPath) {
  const grouped = new Map();
  for (const node of [...nodes].sort(sequenceCompare)) {
    const position = positionByPath.get(node.path);
    if (!position) {
      continue;
    }
    const id = domainId(node);
    if (!grouped.has(id)) {
      grouped.set(id, []);
    }
    grouped.get(id).push({ node, position });
  }

  return [...grouped.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([id, items]) => {
      const center = items.reduce((sum, item) => {
        sum.x += item.position.x;
        sum.y += item.position.y;
        sum.z += item.position.z;
        return sum;
      }, { x: 0, y: 0, z: 0 });
      center.x /= items.length;
      center.y /= items.length;
      center.z /= items.length;

      const span = items.reduce((max, item) => ({
        x: Math.max(max.x, Math.abs(item.position.x - center.x)),
        y: Math.max(max.y, Math.abs(item.position.y - center.y)),
        z: Math.max(max.z, Math.abs(item.position.z - center.z)),
      }), { x: 0, y: 0, z: 0 });
      const radius = Math.max(4.5, Math.sqrt(span.x * span.x + span.y * span.y + span.z * span.z) + 2.8);

      return {
        id,
        count: items.length,
        center: roundPoint(center),
        span: roundPoint(span),
        radius: round(radius),
      };
    });
}

export function sequenceCompare(a, b) {
  return (
    domainId(a).localeCompare(domainId(b)) ||
    directoryId(a).localeCompare(directoryId(b)) ||
    a.path.localeCompare(b.path)
  );
}

function initialPosition(node, index, sequence, domainAnchors) {
  const anchor = domainAnchors.get(domainId(node)) || { x: 0, y: 0, z: 0 };
  const domainNodes = sequence.filter((candidate) => domainId(candidate) === domainId(node));
  const localIndex = domainNodes.findIndex((candidate) => candidate.path === node.path);
  const localTotal = Math.max(domainNodes.length, 1);
  const t = localIndex / Math.max(localTotal - 1, 1);
  const angle = t * Math.PI * 2.8 + unitHash(node.path, 1) * 0.38;
  const radius = 5.4 + Math.sqrt(localTotal) * 0.36;
  const pitch = (t - 0.5) * Math.max(8, Math.sqrt(localTotal) * 2.4);
  return {
    x: anchor.x + Math.cos(angle) * radius,
    y: anchor.y + pitch,
    z: anchor.z + Math.sin(angle) * radius + (unitHash(node.path, 2) - 0.5) * 1.6,
  };
}

function domainAnchor(domain, index, total) {
  const angle = (index / Math.max(total, 1)) * Math.PI * 2;
  const ring = 22 + Math.sqrt(total) * 3.8;
  return {
    x: Math.cos(angle) * ring,
    y: Math.sin(angle) * ring * 0.52,
    z: (unitHash(domain, 3) - 0.5) * 18,
  };
}

function buildSequenceEdges(sequence, indexByPath) {
  const edges = [];
  for (let index = 0; index < sequence.length - 1; index += 1) {
    const source = sequence[index];
    const target = sequence[index + 1];
    const sameDomain = domainId(source) === domainId(target);
    edges.push({
      source: source.path,
      target: target.path,
      sourceIndex: indexByPath.get(source.path),
      targetIndex: indexByPath.get(target.path),
      weight: sameDomain ? 0.95 : 0.35,
      desiredDistance: sameDomain ? 3.2 : 8.5,
      reasons: ["sequence-continuity"],
    });
  }
  return edges;
}

function applyContactAttraction(positions, deltas, contacts) {
  for (const contact of contacts) {
    const a = positions[contact.sourceIndex];
    const b = positions[contact.targetIndex];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dz = b.z - a.z;
    const distance = Math.max(0.001, Math.sqrt(dx * dx + dy * dy + dz * dz));
    const desired = contact.desiredDistance || Math.max(3.4, 7.2 - Math.min(contact.weight, 4.5));
    const force = (distance - desired) * 0.012 * Math.min(contact.weight, 4.5);
    const fx = (dx / distance) * force;
    const fy = (dy / distance) * force;
    const fz = (dz / distance) * force;
    deltas[contact.sourceIndex].x += fx;
    deltas[contact.sourceIndex].y += fy;
    deltas[contact.sourceIndex].z += fz;
    deltas[contact.targetIndex].x -= fx;
    deltas[contact.targetIndex].y -= fy;
    deltas[contact.targetIndex].z -= fz;
  }
}

function applyRepulsion(positions, deltas) {
  const cellSize = 5.5;
  const grid = new Map();
  positions.forEach((position, index) => {
    const key = gridKey(position, cellSize);
    if (!grid.has(key)) {
      grid.set(key, []);
    }
    grid.get(key).push(index);
  });

  for (const [key, indexes] of grid.entries()) {
    for (const neighborKey of neighborKeys(key)) {
      const otherIndexes = grid.get(neighborKey);
      if (!otherIndexes) {
        continue;
      }
      for (const left of indexes) {
        for (const right of otherIndexes) {
          if (right <= left) {
            continue;
          }
          repelPair(positions, deltas, left, right);
        }
      }
    }
  }
}

function repelPair(positions, deltas, left, right) {
  const a = positions[left];
  const b = positions[right];
  let dx = b.x - a.x;
  let dy = b.y - a.y;
  let dz = b.z - a.z;
  let distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (distance > 5.2) {
    return;
  }
  if (distance < 0.001) {
    dx = 0.01;
    dy = 0.02;
    dz = 0.03;
    distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
  }
  const force = (5.2 - distance) * 0.018;
  const fx = (dx / distance) * force;
  const fy = (dy / distance) * force;
  const fz = (dz / distance) * force;
  deltas[left].x -= fx;
  deltas[left].y -= fy;
  deltas[left].z -= fz;
  deltas[right].x += fx;
  deltas[right].y += fy;
  deltas[right].z += fz;
}

function applyDomainAnchors(sequence, positions, deltas, domainAnchors) {
  for (let index = 0; index < sequence.length; index += 1) {
    const anchor = domainAnchors.get(domainId(sequence[index]));
    if (!anchor) {
      continue;
    }
    deltas[index].x += (anchor.x - positions[index].x) * 0.006;
    deltas[index].y += (anchor.y - positions[index].y) * 0.006;
    deltas[index].z += (anchor.z - positions[index].z) * 0.006;
  }
}

function applyDeltas(positions, deltas) {
  for (let index = 0; index < positions.length; index += 1) {
    const delta = deltas[index];
    const length = Math.max(0.001, Math.sqrt(delta.x * delta.x + delta.y * delta.y + delta.z * delta.z));
    const scale = Math.min(1, MAX_STEP / length);
    positions[index].x += delta.x * scale;
    positions[index].y += delta.y * scale;
    positions[index].z += delta.z * scale;
  }
}

function normalizePositions(positions) {
  if (!positions.length) {
    return [];
  }
  const center = positions.reduce((sum, point) => ({ x: sum.x + point.x, y: sum.y + point.y, z: sum.z + point.z }), { x: 0, y: 0, z: 0 });
  center.x /= positions.length;
  center.y /= positions.length;
  center.z /= positions.length;
  const centered = positions.map((point) => ({ x: point.x - center.x, y: point.y - center.y, z: point.z - center.z }));
  const maxRadius = Math.max(1, ...centered.map((point) => Math.sqrt(point.x * point.x + point.y * point.y + point.z * point.z)));
  const targetRadius = Math.min(58, 18 + Math.sqrt(positions.length) * 5.2);
  const scale = targetRadius / maxRadius;
  return centered.map((point) => ({ x: point.x * scale, y: point.y * scale, z: point.z * scale }));
}

function contactStats(sequence, contacts) {
  const stats = new Map(sequence.map((node) => [node.path, { count: 0, strongest: [] }]));
  for (const contact of contacts) {
    for (const [path, other] of [
      [contact.source, contact.target],
      [contact.target, contact.source],
    ]) {
      const item = stats.get(path);
      if (!item) {
        continue;
      }
      item.count += 1;
      item.strongest.push({ path: other, weight: round(contact.weight), reasons: contact.reasons.slice(0, 2) });
      item.strongest.sort((a, b) => b.weight - a.weight || a.path.localeCompare(b.path));
      item.strongest = item.strongest.slice(0, 4);
    }
  }
  return stats;
}

function gridKey(point, cellSize) {
  return `${Math.floor(point.x / cellSize)},${Math.floor(point.y / cellSize)},${Math.floor(point.z / cellSize)}`;
}

function neighborKeys(key) {
  const [x, y, z] = key.split(",").map(Number);
  const keys = [];
  for (let dx = -1; dx <= 1; dx += 1) {
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dz = -1; dz <= 1; dz += 1) {
        keys.push(`${x + dx},${y + dy},${z + dz}`);
      }
    }
  }
  return keys;
}

function clonePoint(point) {
  return { x: point.x, y: point.y, z: point.z };
}

function roundPoint(point) {
  return { x: round(point.x), y: round(point.y), z: round(point.z) };
}

function round(value) {
  return Math.round(value * 1000) / 1000;
}
