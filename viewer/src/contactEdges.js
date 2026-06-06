export function buildProteinFoldContacts({ nodes, edges = [], reviewPriority = [] }) {
  const nodeByPath = new Map(nodes.map((node) => [node.path, node]));
  const contacts = new Map();
  const changed = nodes.filter((node) => node.role === "changed").map((node) => node.path).sort();
  const impacted = nodes.filter((node) => node.role === "impacted").map((node) => node.path).sort();

  for (const [domain, domainNodes] of groupBy(nodes, domainId)) {
    addNeighborContacts(contacts, domainNodes, 0.4, "same-domain", 3);
    for (const [, directoryNodes] of groupBy(domainNodes, directoryId)) {
      addNeighborContacts(contacts, directoryNodes, 0.6, "same-directory", 5);
    }
  }

  for (const edge of [...edges].sort((a, b) => `${a.source}:${a.target}`.localeCompare(`${b.source}:${b.target}`))) {
    if (!nodeByPath.has(edge.source) || !nodeByPath.has(edge.target)) {
      continue;
    }
    addContact(contacts, edge.source, edge.target, 1, "import-edge");
    addContact(contacts, edge.target, edge.source, 1.2, "reverse-dependency");
  }

  for (const node of nodes) {
    const tests = node.coverage?.relatedTests || [];
    for (const testPath of [...tests].sort()) {
      if (nodeByPath.has(testPath)) {
        addContact(contacts, node.path, testPath, 0.8, "test-adjacency");
      }
    }
  }

  for (const source of changed) {
    for (const target of impacted) {
      addContact(contacts, source, target, 1.4, "changed-to-impacted");
    }
  }

  const reviewPaths = [...reviewPriority].filter((path) => nodeByPath.has(path)).slice(0, 10);
  for (const reviewPath of reviewPaths) {
    for (const mutationPath of changed) {
      if (reviewPath !== mutationPath) {
        addContact(contacts, reviewPath, mutationPath, 1.5, "review-starting-point");
      }
    }
  }

  return [...contacts.values()].sort((a, b) => b.weight - a.weight || a.source.localeCompare(b.source) || a.target.localeCompare(b.target));
}

export function domainId(node) {
  const value = node.organ || node.module || node.path.split("/")[0] || "root";
  return value || "root";
}

export function directoryId(node) {
  const index = node.path.lastIndexOf("/");
  return index > 0 ? node.path.slice(0, index) : "root";
}

function addNeighborContacts(contacts, nodes, weight, reason, windowSize) {
  const sorted = [...nodes].sort((a, b) => a.path.localeCompare(b.path));
  for (let index = 0; index < sorted.length; index += 1) {
    for (let offset = 1; offset <= windowSize && index + offset < sorted.length; offset += 1) {
      addContact(contacts, sorted[index].path, sorted[index + offset].path, weight / offset, reason);
    }
  }
}

function addContact(contacts, source, target, weight, reason) {
  if (!source || !target || source === target) {
    return;
  }
  const [left, right] = source < target ? [source, target] : [target, source];
  const key = `${left}\u0000${right}`;
  const existing = contacts.get(key);
  if (existing) {
    existing.weight += weight;
    if (!existing.reasons.includes(reason)) {
      existing.reasons.push(reason);
      existing.reasons.sort();
    }
    return;
  }
  contacts.set(key, { source: left, target: right, weight, reasons: [reason] });
}

function groupBy(nodes, getKey) {
  const groups = new Map();
  for (const node of nodes) {
    const key = getKey(node);
    if (!groups.has(key)) {
      groups.set(key, []);
    }
    groups.get(key).push(node);
  }
  return [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]));
}
