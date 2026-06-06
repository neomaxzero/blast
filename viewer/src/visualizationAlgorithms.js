export const VISUALIZATION_ALGORITHMS = [
  {
    id: "organism",
    label: "Organism",
    summary: "Organs, tissues, cells, and import nerves.",
    moduleLayout: "organ-ring",
    nodeLayout: "tissue-cloud",
    edgeStyle: "nerve",
    cellShape: "sphere",
    showClusters: true,
    showBackbone: false,
    organRingBase: 18,
    organRingRange: 18,
    organYScale: 0.58,
    organZRange: 30,
    foldStrength: 0.82,
    foldZScale: 1.6,
    edgeLiftBase: 3.5,
    edgeLiftRange: 7,
    edgeSpread: 5,
    clusterScale: 1,
  },
  {
    id: "genome",
    label: "Genome",
    summary: "Path-ordered chromosome bands with stable gene positions.",
    moduleLayout: "genome-ring",
    nodeLayout: "chromosome-band",
    edgeStyle: "arc",
    cellShape: "sphere",
    showClusters: true,
    showBackbone: false,
    organRingBase: 20,
    organRingRange: 26,
    organYScale: 0.42,
    organZRange: 18,
    foldStrength: 0.28,
    foldZScale: 0.8,
    edgeLiftBase: 7,
    edgeLiftRange: 12,
    edgeSpread: 2,
    clusterScale: 0.82,
  },
  {
    id: "protein-fold",
    label: "Protein Fold",
    summary: "Files become residues on folded path chains with import contacts.",
    moduleLayout: "protein-fold",
    nodeLayout: "protein-fold",
    edgeStyle: "contact",
    cellShape: "capsule",
    showClusters: false,
    showBackbone: true,
    organRingBase: 14,
    organRingRange: 14,
    organYScale: 0.7,
    organZRange: 42,
    foldStrength: 1.85,
    foldZScale: 2.4,
    edgeLiftBase: 2,
    edgeLiftRange: 5,
    edgeSpread: 8,
    clusterScale: 1.18,
  },
];

export const DEFAULT_VISUALIZATION_ALGORITHM = VISUALIZATION_ALGORITHMS[0].id;

export function getVisualizationAlgorithm(id) {
  const normalized = id === "fold" ? "protein-fold" : id;
  return VISUALIZATION_ALGORITHMS.find((algorithm) => algorithm.id === normalized) || VISUALIZATION_ALGORITHMS[0];
}

export function isVisualizationAlgorithm(id) {
  const normalized = id === "fold" ? "protein-fold" : id;
  return VISUALIZATION_ALGORITHMS.some((algorithm) => algorithm.id === normalized);
}
