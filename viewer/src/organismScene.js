import * as THREE from "three";

const ROLE_COLORS = {
  source: 0x4f95d4,
  test: 0x68b985,
  "config/build/CI": 0xc79a43,
  docs: 0x8977c8,
  asset: 0xb57f3d,
  "dependency/lockfile": 0xd47f54,
  generated: 0x6e8794,
  unknown: 0x8997a5,
};

export function createOrganismScene({ canvas, data: mapData, scope }) {
  canvas.dataset.rendered = "false";

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x090b0f);

  const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.1, 5000);

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const isAtlas = scope === "full";
  scene.add(new THREE.AmbientLight(0xb8c7d8, isAtlas ? 0.76 : 0.42));
  const keyLight = new THREE.DirectionalLight(0xffffff, isAtlas ? 1.1 : 1.35);
  keyLight.position.set(32, 40, 54);
  scene.add(keyLight);
  const rimLight = new THREE.PointLight(0x55c7ff, 1.4, 170);
  rimLight.position.set(-46, -20, 30);
  scene.add(rimLight);

  const organism = new THREE.Group();
  scene.add(organism);

  const riskIntensity = mapData.risk.level === "HIGH" ? 1.35 : mapData.risk.level === "MEDIUM" ? 0.9 : 0.55;
  const roleOrder = { changed: 0, impacted: 1, unchanged: 2 };
  const nodes = [...mapData.nodes].sort((a, b) => {
    const roleDiff = (roleOrder[a.role] ?? 9) - (roleOrder[b.role] ?? 9);
    return roleDiff || a.path.localeCompare(b.path);
  });
  const nodeByPath = new Map(mapData.nodes.map((node) => [node.path, node]));
  const visibleNodes = isAtlas ? chooseAtlasInteractiveNodes(nodes) : chooseVisibleNodes(nodes);
  const visiblePaths = new Set((isAtlas ? nodes : visibleNodes).map((node) => node.path));
  const layoutNodes = isAtlas ? nodes : visibleNodes;
  const modules = [...new Set(layoutNodes.map((node) => node.module))].sort();
  const moduleCenters = new Map(modules.map((name, index) => [name, moduleCenter(name, index, modules.length)]));
  const moduleCounts = new Map();
  for (const node of layoutNodes) {
    moduleCounts.set(node.module, (moduleCounts.get(node.module) || 0) + 1);
  }
  const largestModuleCount = Math.max(1, ...moduleCounts.values());
  const cameraBounds = cameraDistanceBounds(isAtlas, nodes.length, modules.length, largestModuleCount);
  camera.position.set(0, 4, cameraBounds.initial);
  canvas.dataset.cameraInitial = String(Math.round(cameraBounds.initial));
  canvas.dataset.cameraMax = String(Math.round(cameraBounds.max));

  const positionByPath = new Map();
  const cellObjects = [];
  const raycastTargets = [];
  const disposables = [];
  const sharedGeometry = track(new THREE.SphereGeometry(1, 28, 18));
  const nucleusGeometry = track(new THREE.SphereGeometry(0.33, 18, 12));
  const ringGeometry = track(new THREE.TorusGeometry(1.05, 0.035, 10, 42));
  const priorityGeometry = track(new THREE.TorusGeometry(1.22, 0.028, 10, 42));
  const heatGeometry = track(new THREE.OctahedronGeometry(0.34, 0));
  let passiveCells = null;
  let passiveNodes = [];
  let passiveBaseColors = [];
  const lineObjects = [];
  let activeLegendFilter = null;

  if (isAtlas) {
    const passiveGeometry = track(new THREE.SphereGeometry(1, 8, 6));
    const passiveMaterial = track(
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        toneMapped: false,
      }),
    );
    passiveCells = new THREE.InstancedMesh(passiveGeometry, passiveMaterial, nodes.length);
    passiveCells.instanceMatrix.setUsage(THREE.StaticDrawUsage);
    const matrix = new THREE.Matrix4();
    const color = new THREE.Color();
    passiveNodes = nodes;
    passiveNodes.forEach((node, index) => {
      const position = nodePosition(node, moduleCenters, moduleCounts);
      positionByPath.set(node.path, position);
      const scale = atlasScale(node);
      matrix.compose(position, new THREE.Quaternion(), new THREE.Vector3(scale, scale, scale));
      passiveCells.setMatrixAt(index, matrix);
      const baseColor = atlasColor(node, true);
      passiveBaseColors.push(baseColor);
      color.setHex(baseColor);
      passiveCells.setColorAt(index, color);
    });
    if (passiveCells.instanceColor) {
      passiveCells.instanceColor.needsUpdate = true;
    }
    organism.add(passiveCells);
  }

  if (!isAtlas) {
    for (const moduleName of modules) {
      const count = moduleCounts.get(moduleName) || 1;
      const center = moduleCenters.get(moduleName);
      const radius = 4.4 + Math.sqrt(count) * 1.45;
      const halo = new THREE.Mesh(
        track(new THREE.SphereGeometry(radius, 26, 14)),
        track(
          new THREE.MeshBasicMaterial({
            color: 0x6d7f91,
            transparent: true,
            opacity: 0.034,
            depthWrite: false,
            wireframe: true,
          }),
        ),
      );
      halo.position.copy(center);
      organism.add(halo);
    }
  }

  visibleNodes.forEach((node) => {
    const position = positionByPath.get(node.path) || nodePosition(node, moduleCenters, moduleCounts);
    positionByPath.set(node.path, position);

    const material = track(
      new THREE.MeshStandardMaterial({
        color: isAtlas ? atlasImpactColor(node) : cellColor(node),
        emissive: isAtlas ? atlasImpactEmissive(node) : cellEmissive(node),
        emissiveIntensity: isAtlas ? (node.role === "changed" ? 0.12 : 0.08) : node.role === "changed" ? 0.42 * riskIntensity : node.role === "impacted" ? 0.28 : 0.06,
        roughness: isAtlas ? 0.68 : 0.44,
        metalness: 0.02,
        transparent: !isAtlas,
        opacity: isAtlas ? 1 : node.role === "unchanged" ? 0.46 : 0.88,
        depthWrite: true,
      }),
    );

    const cell = new THREE.Mesh(sharedGeometry, material);
    const baseScale = isAtlas ? atlasScale(node) * 1.2 : cellScale(node);
    cell.scale.setScalar(baseScale);
    cell.userData.node = node;

    const group = new THREE.Group();
    group.position.copy(position);
    group.add(cell);

    if (node.isBoundary && !isAtlas) {
      const nucleus = new THREE.Mesh(
        nucleusGeometry,
        track(
          new THREE.MeshStandardMaterial({
            color: 0xf6c86a,
            emissive: 0x7a4c16,
            emissiveIntensity: 0.54,
            roughness: 0.3,
          }),
        ),
      );
      nucleus.scale.setScalar(Math.min(1.8, 0.72 + baseScale * 0.28));
      group.add(nucleus);

      const ring = new THREE.Mesh(
        ringGeometry,
        track(new THREE.MeshBasicMaterial({ color: 0xf6c86a, transparent: true, opacity: 0.78 })),
      );
      ring.rotation.set(unit(node.path, 8) * Math.PI, unit(node.path, 9) * Math.PI, unit(node.path, 10) * Math.PI);
      ring.scale.setScalar(baseScale * 1.05);
      group.add(ring);
    }

    if (node.isTest && !isAtlas) {
      const immune = new THREE.Mesh(
        track(new THREE.IcosahedronGeometry(0.38, 1)),
        track(
          new THREE.MeshStandardMaterial({
            color: 0xc8f2dc,
            emissive: 0x2f8f67,
            emissiveIntensity: 0.34,
            roughness: 0.5,
            transparent: true,
            opacity: 0.9,
          }),
        ),
      );
      immune.position.set(baseScale * 1.18, baseScale * 0.2, 0);
      group.add(immune);
    }

    if (node.reviewPriority) {
      const priority = new THREE.Mesh(
        priorityGeometry,
        track(new THREE.MeshBasicMaterial({ color: isAtlas ? 0xfff2bd : 0xffffff })),
      );
      priority.rotation.set(Math.PI / 2, unit(node.path, 24) * Math.PI, unit(node.path, 25) * Math.PI);
      priority.scale.setScalar(baseScale * (isAtlas ? 0.88 : 1.08));
      group.add(priority);
    }

    const coverage = coverageColor(node);
    if (coverage) {
      const aura = new THREE.Mesh(
        ringGeometry,
        track(new THREE.MeshBasicMaterial({ color: coverage })),
      );
      aura.rotation.set(unit(node.path, 26) * Math.PI, Math.PI / 2, unit(node.path, 27) * Math.PI);
      aura.scale.setScalar(baseScale * (isAtlas ? 0.98 : 1.24));
      group.add(aura);
    }

    if (node.riskTraits?.length) {
      const heat = new THREE.Mesh(
        heatGeometry,
        track(
          new THREE.MeshStandardMaterial({
            color: 0xff7043,
            emissive: 0x7f1d1d,
            emissiveIntensity: isAtlas ? 0.22 : 0.46,
            roughness: 0.38,
          }),
        ),
      );
      heat.position.set(baseScale * -1.06, baseScale * 0.72, baseScale * 0.18);
      heat.scale.setScalar(Math.min(1.4, 0.58 + node.riskTraits.length * 0.12));
      group.add(heat);
    }

    organism.add(group);
    cellObjects.push({
      group,
      cell,
      node,
      material,
      baseScale,
      baseColor: material.color.getHex(),
      baseEmissive: material.emissive.getHex(),
      baseOpacity: material.opacity,
      phase: unit(node.path, 11) * Math.PI * 2,
    });
    raycastTargets.push(cell);
  });

  const veinGroup = new THREE.Group();
  organism.add(veinGroup);
  const edgeLimit = isAtlas ? mapData.edges.length : 180;
  mapData.edges
    .filter((edge) => visiblePaths.has(edge.source) && visiblePaths.has(edge.target))
    .filter((edge) => isAtlas || isHighlighted(nodeByPath, edge.source) || isHighlighted(nodeByPath, edge.target) || unit(edge.source + edge.target, 12) > 0.82)
    .slice(0, edgeLimit)
    .forEach((edge) => {
      const start = positionByPath.get(edge.source);
      const end = positionByPath.get(edge.target);
      if (!start || !end) {
        return;
      }

      const middle = start.clone().lerp(end, 0.5);
      const lift = 3.5 + unit(edge.source + edge.target, 14) * 7;
      middle.z += lift;
      middle.x += (unit(edge.source, 15) - 0.5) * 5;
      middle.y += (unit(edge.target, 16) - 0.5) * 5;

      const curve = new THREE.CatmullRomCurve3([start, middle, end]);
      const geometry = track(new THREE.BufferGeometry().setFromPoints(curve.getPoints(18)));
      const hot = isHighlighted(nodeByPath, edge.source) || isHighlighted(nodeByPath, edge.target);
      const line = new THREE.Line(
        geometry,
        track(new THREE.LineBasicMaterial(edgeLineMaterial(edge, hot, isAtlas))),
      );
      veinGroup.add(line);
      lineObjects.push({ line, edge, baseColor: line.material.color.getHex(), baseOpacity: line.material.opacity });
    });

  const reviewPathGroup = new THREE.Group();
  organism.add(reviewPathGroup);
  const reviewPaths = (mapData.reviewPriority || []).filter((path) => visiblePaths.has(path) && positionByPath.has(path));
  for (let index = 0; index < reviewPaths.length - 1; index += 1) {
    const start = positionByPath.get(reviewPaths[index]);
    const end = positionByPath.get(reviewPaths[index + 1]);
    if (!start || !end) {
      continue;
    }
    const middle = start.clone().lerp(end, 0.5);
    middle.z += 8 + unit(reviewPaths[index] + reviewPaths[index + 1], 28) * 8;
    const curve = new THREE.CatmullRomCurve3([start, middle, end]);
    const geometry = track(new THREE.BufferGeometry().setFromPoints(curve.getPoints(20)));
    const line = new THREE.Line(
      geometry,
      track(
        new THREE.LineBasicMaterial({
          color: 0xfff2bd,
          transparent: !isAtlas,
          opacity: isAtlas ? 1 : 0.58,
        }),
      ),
    );
    reviewPathGroup.add(line);
    lineObjects.push({ line, edge: { source: reviewPaths[index], target: reviewPaths[index + 1], kind: "review" }, baseColor: line.material.color.getHex(), baseOpacity: line.material.opacity });
  }

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2(-2, -2);
  const tooltip = document.getElementById("tooltip");
  let hovered = null;
  let selected = null;
  let lastTooltipNode = null;
  let lastHitAt = 0;
  let isDragging = false;
  let lastPointer = { x: 0, y: 0 };
  let animationFrame = 0;
  let disposed = false;

  const onPointerDown = (event) => {
    isDragging = true;
    lastPointer = { x: event.clientX, y: event.clientY };
    canvas.setPointerCapture(event.pointerId);
  };

  const onPointerUp = (event) => {
    isDragging = false;
    canvas.releasePointerCapture(event.pointerId);
    if (hovered) {
      selected = hovered;
    }
  };

  const onPointerMove = (event) => {
    updatePointer(pointer, event);
    if (isDragging) {
      const dx = event.clientX - lastPointer.x;
      const dy = event.clientY - lastPointer.y;
      organism.rotation.y += dx * 0.006;
      organism.rotation.x += dy * 0.004;
      organism.rotation.x = Math.max(-0.85, Math.min(0.85, organism.rotation.x));
      lastPointer = { x: event.clientX, y: event.clientY };
    }
    moveTooltip(tooltip, event);
  };

  const onWheel = (event) => {
    event.preventDefault();
    camera.position.z = Math.max(cameraBounds.min, Math.min(cameraBounds.max, camera.position.z + event.deltaY * cameraBounds.wheelFactor));
  };

  const onLegendHighlight = (event) => {
    activeLegendFilter = event.detail?.filter || null;
    canvas.dataset.legendFilter = activeLegendFilter || "";
    applyLegendHighlight();
  };

  const onResize = () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  };

  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("wheel", onWheel, { passive: false });
  window.addEventListener("resize", onResize);
  window.addEventListener("pr-impact-map:legend-highlight", onLegendHighlight);
  applyLegendHighlight();

  const startedAt = performance.now();
  animate();

  return {
    dispose() {
      disposed = true;
      cancelAnimationFrame(animationFrame);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("wheel", onWheel);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("pr-impact-map:legend-highlight", onLegendHighlight);
      renderTooltip(tooltip, null);
      disposables.forEach((item) => item.dispose?.());
      renderer.dispose();
    },
  };

  function animate() {
    if (disposed) {
      return;
    }

    const elapsed = (performance.now() - startedAt) / 1000;
    if (!isDragging) {
      organism.rotation.y += 0.0012;
      organism.rotation.x += Math.sin(elapsed * 0.27) * 0.0005;
    }

    raycaster.setFromCamera(pointer, camera);
    const hit = raycaster.intersectObjects(raycastTargets, false)[0]?.object || null;
    hovered = hit;
    if (hit) {
      lastTooltipNode = hit.userData.node;
      lastHitAt = elapsed;
      renderTooltip(tooltip, lastTooltipNode);
    } else if (selected) {
      renderTooltip(tooltip, selected.userData.node);
    } else if (lastTooltipNode && elapsed - lastHitAt < 0.7) {
      renderTooltip(tooltip, lastTooltipNode);
    } else {
      renderTooltip(tooltip, null);
    }

    for (const item of cellObjects) {
      const filterMatched = activeLegendFilter && legendMatchesNode(item.node, activeLegendFilter);
      const filterDimmed = activeLegendFilter && !filterMatched;
      const active = item.cell === hovered || item.cell === selected || filterMatched;
      const rolePulse = isAtlas ? (item.node.role === "changed" ? 0.028 : 0.018) : item.node.role === "changed" ? 0.09 * riskIntensity : item.node.role === "impacted" ? 0.045 : 0.014;
      const pulse = 1 + Math.sin(elapsed * (item.node.role === "changed" ? 3.2 : 1.8) + item.phase) * rolePulse;
      item.group.scale.setScalar(active ? pulse * (isAtlas ? 1.06 : 1.18) : pulse);
      item.material.opacity = filterDimmed ? (isAtlas ? 0.22 : 0.16) : item.baseOpacity;
      item.material.emissiveIntensity =
        (isAtlas ? (item.node.role === "changed" ? 0.12 : 0.08) : item.node.role === "changed" ? 0.42 * riskIntensity : item.node.role === "impacted" ? 0.28 : 0.06) +
        (active ? (isAtlas ? 0.08 : 0.35) : 0);
    }

    renderer.render(scene, camera);
    canvas.dataset.rendered = "true";
    animationFrame = requestAnimationFrame(animate);
  }

  function track(item) {
    disposables.push(item);
    return item;
  }

  function applyLegendHighlight() {
    updatePassiveCellHighlight();
    updateLineHighlight();
    updateActiveCellColors();
  }

  function updatePassiveCellHighlight() {
    if (!passiveCells) {
      return;
    }

    const color = new THREE.Color();
    passiveNodes.forEach((node, index) => {
      const baseColor = passiveBaseColors[index];
      if (!activeLegendFilter) {
        color.setHex(baseColor);
      } else if (legendMatchesNode(node, activeLegendFilter)) {
        color.setHex(baseColor).lerp(new THREE.Color(0xffffff), 0.32);
      } else {
        color.setHex(baseColor).multiplyScalar(0.2);
      }
      passiveCells.setColorAt(index, color);
    });
    if (passiveCells.instanceColor) {
      passiveCells.instanceColor.needsUpdate = true;
    }
  }

  function updateLineHighlight() {
    for (const item of lineObjects) {
      const matched = legendMatchesEdge(item.edge, activeLegendFilter, nodeByPath);
      const dimmed = activeLegendFilter && !matched;
      item.line.material.color.setHex(!activeLegendFilter ? item.baseColor : matched ? 0xfff2bd : item.baseColor);
      item.line.material.opacity = !activeLegendFilter ? item.baseOpacity : matched ? 1 : isAtlas ? 0.12 : 0.04;
      item.line.material.transparent = Boolean(activeLegendFilter || !isAtlas);
    }
  }

  function updateActiveCellColors() {
    for (const item of cellObjects) {
      const matched = legendMatchesNode(item.node, activeLegendFilter);
      item.material.color.setHex(!activeLegendFilter ? item.baseColor : matched ? lightenHex(item.baseColor, 0.28) : item.baseColor);
      item.material.emissive.setHex(!activeLegendFilter ? item.baseEmissive : matched ? 0x2a3f4f : item.baseEmissive);
      item.material.transparent = Boolean(activeLegendFilter || !isAtlas);
    }
  }
}

function chooseVisibleNodes(allNodes) {
  return allNodes.filter((node) => node.role !== "unchanged").sort((a, b) => a.module.localeCompare(b.module) || a.path.localeCompare(b.path));
}

function chooseAtlasInteractiveNodes(allNodes) {
  return chooseVisibleNodes(allNodes);
}

export function cameraDistanceBounds(isAtlas, nodeCount, moduleCount, largestModuleCount = 1) {
  if (!isAtlas) {
    return { initial: 94, min: 34, max: 180, wheelFactor: 0.045 };
  }

  const totalNodes = Math.max(nodeCount, 1);
  const totalModules = Math.max(moduleCount, 1);
  const densestModule = Math.max(largestModuleCount, 1);
  const moduleCloudRadius = (2.3 + Math.sqrt(densestModule) * 1.25) * 1.42;
  const atlasRadius = 36 + moduleCloudRadius;
  const frameDistance = atlasRadius / Math.tan((42 * Math.PI) / 360);
  const densityDistance = 112 + Math.sqrt(totalNodes) * 2.25 + Math.sqrt(totalModules) * 3.5;
  const initial = Math.max(118, Math.min(420, Math.max(densityDistance * 0.9, frameDistance * 0.78)));
  return {
    initial,
    min: 34,
    max: Math.max(320, Math.min(1800, Math.max(densityDistance * 2.15, frameDistance * 1.45))),
    wheelFactor: 0.12,
  };
}

function moduleCenter(name, index, total) {
  const angle = (index / Math.max(total, 1)) * Math.PI * 2 + unit(name, 1) * 0.45;
  const ring = 18 + unit(name, 2) * 18;
  const x = Math.cos(angle) * ring;
  const y = Math.sin(angle) * ring * 0.58 + (unit(name, 3) - 0.5) * 10;
  const z = (unit(name, 4) - 0.5) * 30;
  return new THREE.Vector3(x, y, z);
}

function nodePosition(node, moduleCenters, moduleCounts) {
  const center = moduleCenters.get(node.module) || new THREE.Vector3();
  const count = moduleCounts.get(node.module) || 1;
  const radius = 2.3 + Math.sqrt(count) * 1.25;
  const theta = unit(node.path, 5) * Math.PI * 2;
  const phi = Math.acos(2 * unit(node.path, 6) - 1);
  const jitter = radius * (0.52 + unit(node.path, 7) * 0.9);
  return new THREE.Vector3(
    center.x + Math.sin(phi) * Math.cos(theta) * jitter,
    center.y + Math.sin(phi) * Math.sin(theta) * jitter,
    center.z + Math.cos(phi) * jitter,
  );
}

function cellScale(node) {
  const lineWeight = Math.min(1.8, Math.sqrt(node.changedLines || 0) / 8);
  const depthWeight = node.role === "impacted" ? Math.max(0.1, 0.45 - (node.impactDepth || 1) * 0.08) : 0;
  const boundaryWeight = node.isBoundary ? 0.34 : 0;
  const roleWeight = node.role === "changed" ? 0.42 : node.role === "impacted" ? 0.18 : 0;
  const riskWeight = Math.min(0.38, (node.riskTraits?.length || 0) * 0.08);
  return 0.62 + lineWeight + depthWeight + boundaryWeight + roleWeight + riskWeight;
}

function atlasScale(node) {
  const boundaryWeight = node.isBoundary ? 0.18 : 0;
  const testWeight = node.isTest ? 0.1 : 0;
  const roleWeight = node.role === "changed" ? 0.16 : node.role === "impacted" ? 0.12 : 0;
  const churnWeight = node.isHighChurn ? 0.1 : 0;
  const riskWeight = Math.min(0.24, (node.riskTraits?.length || 0) * 0.06);
  return 0.64 + boundaryWeight + testWeight + roleWeight + churnWeight + riskWeight + unit(node.path, 20) * 0.24;
}

function cellColor(node) {
  if (node.role === "changed") return 0xff7043;
  if (node.role === "impacted") return 0x55c7ff;
  if (node.isTest) return 0xc8f2dc;
  if (node.isBoundary) return 0xf6c86a;
  return 0x74808e;
}

function atlasColor(node, expressive = false) {
  let baseColor;
  if (node.role === "changed") {
    baseColor = 0xd47f54;
  } else if (node.role === "impacted") {
    baseColor = 0x4d9ab0;
  } else if (node.isHighChurn) {
    baseColor = 0xb96d78;
  } else {
    baseColor = ROLE_COLORS[node.fileRole] || ROLE_COLORS.unknown;
  }

  if (!expressive) {
    return baseColor;
  }

  const color = new THREE.Color(baseColor);
  const hsl = {};
  color.getHSL(hsl);
  color.setHSL(
    (hsl.h + (unit(node.module || node.path, 31) - 0.5) * 0.05 + 1) % 1,
    Math.min(0.66, Math.max(0.38, hsl.s + 0.04)),
    Math.min(0.58, Math.max(0.36, hsl.l + 0.03 + unit(node.path, 32) * 0.06)),
  );
  return color.getHex();
}

export function atlasCellColor(node) {
  return atlasColor(node, true);
}

function atlasImpactColor(node) {
  if (node.role === "changed") return 0xff9a6b;
  if (node.role === "impacted") return 0x69c5d8;
  return atlasColor(node, true);
}

function atlasImpactEmissive(node) {
  if (node.role === "changed") return 0x3d1d12;
  if (node.role === "impacted") return 0x163441;
  return 0x101820;
}

function cellEmissive(node) {
  if (node.role === "changed") return 0x8d2410;
  if (node.role === "impacted") return 0x0b5378;
  if (node.isTest) return 0x1b6d4a;
  if (node.isBoundary) return 0x5a3911;
  return 0x111827;
}

function edgeLineMaterial(edge, hot, isAtlas) {
  const color = isAtlas ? (edge.inferred ? 0x5e6d7a : hot ? 0x9bd6e3 : 0x6e8794) : edge.inferred ? 0xa4acb8 : hot ? 0x79d8ff : 0x516070;
  return {
    color,
    transparent: !isAtlas,
    opacity: isAtlas ? 1 : edge.inferred ? 0.18 : hot ? 0.34 : 0.1,
  };
}

function legendMatchesNode(node, filter) {
  if (!filter) {
    return false;
  }
  if (filter.startsWith("fileRole:")) {
    return node.fileRole === filter.slice("fileRole:".length);
  }
  if (filter.startsWith("impact:")) {
    return node.role === filter.slice("impact:".length);
  }
  if (filter === "signal:boundary") {
    return Boolean(node.isBoundary);
  }
  if (filter === "signal:test") {
    return Boolean(node.isTest);
  }
  if (filter === "signal:review") {
    return Boolean(node.reviewPriority);
  }
  if (filter === "signal:risk") {
    return Boolean(node.riskTraits?.length);
  }
  if (filter === "signal:coverage") {
    return node.role === "changed" && node.isSource && node.coverage?.status && node.coverage.status !== "not-applicable";
  }
  return false;
}

function legendMatchesEdge(edge, filter, nodeByPath) {
  if (!filter) {
    return false;
  }
  if (filter === "edge:dependency") {
    return edge.kind !== "review";
  }
  if (filter === "signal:review") {
    return edge.kind === "review";
  }
  const source = nodeByPath.get(edge.source);
  const target = nodeByPath.get(edge.target);
  return Boolean((source && legendMatchesNode(source, filter)) || (target && legendMatchesNode(target, filter)));
}

function lightenHex(hex, amount) {
  return new THREE.Color(hex).lerp(new THREE.Color(0xffffff), amount).getHex();
}

function isHighlighted(nodeByPath, path) {
  const node = nodeByPath.get(path);
  return node && (node.role === "changed" || node.role === "impacted");
}

function updatePointer(pointer, event) {
  pointer.x = (event.clientX / window.innerWidth) * 2 - 1;
  pointer.y = -(event.clientY / window.innerHeight) * 2 + 1;
}

function moveTooltip(tooltip, event) {
  if (!tooltip) {
    return;
  }
  tooltip.style.transform = `translate3d(${event.clientX + 14}px, ${event.clientY + 14}px, 0)`;
}

function renderTooltip(tooltip, node) {
  if (!tooltip) {
    return;
  }
  if (!node) {
    tooltip.style.opacity = "0";
    return;
  }
  const boundary = node.boundaryReasons.length ? `<br>Boundary: ${escapeHtml(node.boundaryReasons.join(", "))}` : "";
  const impact = node.impactDepth ? `<br>Impact depth: ${node.impactDepth}` : "";
  const diff = node.changedLines ? `<br>Diff: +${node.added} / -${node.deleted}` : "";
  const coverage = node.coverage?.status && node.coverage.status !== "not-applicable" ? `<br>Coverage: ${escapeHtml(node.coverage.status)}` : "";
  const risk = node.riskTraits?.length ? `<br>Risk: ${escapeHtml(node.riskTraits.join(", "))}` : "";
  const priority = node.reviewPriority ? `<br>Review priority: ${node.reviewPriority}` : "";
  tooltip.innerHTML = `<strong>${escapeHtml(node.path)}</strong>${escapeHtml(node.module)} / ${escapeHtml(node.fileRole || "unknown")} / ${escapeHtml(node.role)}${diff}${impact}${coverage}${boundary}${risk}${priority}`;
  tooltip.style.opacity = "1";
}

function coverageColor(node) {
  if (node.role !== "changed" || !node.isSource || node.isTest) {
    return null;
  }
  const status = node.coverage?.status;
  if (status === "changed") return 0xc8f2dc;
  if (status === "nearby") return 0xf6c86a;
  if (status === "missing") return 0xff7043;
  return null;
}

function hashString(value) {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function unit(value, salt) {
  return hashString(`${value}:${salt}`) / 4294967295;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
