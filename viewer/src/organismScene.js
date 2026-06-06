import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { createProteinFoldLayout, summarizeProteinFoldDomains } from "./proteinFoldLayout.js";
import { getVisualizationAlgorithm } from "./visualizationAlgorithms.js";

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

const AUTO_ROTATION_Y_STEP = 0.00065;
const AUTO_ROTATION_X_DRIFT = 0.00025;
const COMMIT_TRANSITION_MS = 950;
const SCENE_REVEAL_MS = 1250;
const MIN_UNIT_SEPARATION = 0.75;
const MAX_UNIT_SEPARATION = 2.5;

export function normalizeUnitSeparation(value) {
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue)) {
    return 1;
  }
  return Math.min(MAX_UNIT_SEPARATION, Math.max(MIN_UNIT_SEPARATION, numericValue));
}

function cameraScaleForUnitSeparation(value) {
  const separation = normalizeUnitSeparation(value);
  return 1 + (separation - 1) * 0.72;
}

const FocusCompositeShader = {
  uniforms: {
    tDiffuse: { value: null },
    resolution: { value: new THREE.Vector2(1, 1) },
    vignetteStrength: { value: 0.42 },
    edgeTint: { value: new THREE.Color(0x071017) },
    chromaStrength: { value: 0.0007 },
    grainStrength: { value: 0.008 },
    streakStrength: { value: 0.12 },
    flareStrength: { value: 0.026 },
    halationStrength: { value: 0.035 },
    rayStrength: { value: 0.034 },
    lightSweepStrength: { value: 0.018 },
    clarityStrength: { value: 0.08 },
    focusDepthStrength: { value: 0.04 },
    pointerRippleStrength: { value: 0.018 },
    pointerTrailStrength: { value: 0.08 },
    focusPoint: { value: new THREE.Vector2(0.5, 0.5) },
    focusTint: { value: new THREE.Color(0xcaf4ff) },
    focusStrength: { value: 0 },
    pointerPoint: { value: new THREE.Vector2(0.5, 0.5) },
    pointerVelocity: { value: new THREE.Vector2(0, 0) },
    pointerStrength: { value: 0 },
    time: { value: 0 },
  },
  vertexShader: `
    varying vec2 vUv;

    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform vec2 resolution;
    uniform float vignetteStrength;
    uniform vec3 edgeTint;
    uniform float chromaStrength;
    uniform float grainStrength;
    uniform float streakStrength;
    uniform float flareStrength;
    uniform float halationStrength;
    uniform float rayStrength;
    uniform float lightSweepStrength;
    uniform float clarityStrength;
    uniform float focusDepthStrength;
    uniform float pointerRippleStrength;
    uniform float pointerTrailStrength;
    uniform vec2 focusPoint;
    uniform vec3 focusTint;
    uniform float focusStrength;
    uniform vec2 pointerPoint;
    uniform vec2 pointerVelocity;
    uniform float pointerStrength;
    uniform float time;
    varying vec2 vUv;

    float luma(vec3 color) {
      return dot(color, vec3(0.299, 0.587, 0.114));
    }

    float random(vec2 point) {
      return fract(sin(dot(point, vec2(12.9898, 78.233))) * 43758.5453123);
    }

    void main() {
      vec2 centered = vUv - 0.5;
      vec3 semanticFocus = focusTint;
      vec3 semanticWarm = mix(focusTint, vec3(1.0, 0.84, 0.56), 0.44);
      float radial = length(centered * vec2(resolution.x / max(resolution.y, 1.0), 1.0));
      vec2 chromaOffset = normalize(centered + vec2(0.0001)) * chromaStrength * smoothstep(0.18, 0.74, radial);
      vec2 lensDelta = (vUv - focusPoint) * vec2(resolution.x / max(resolution.y, 1.0), 1.0);
      float lensDistance = length(lensDelta);
      float lensMask = smoothstep(0.52, 0.0, lensDistance) * smoothstep(0.03, 0.2, lensDistance) * focusStrength;
      vec2 sceneUv = clamp(vUv - (vUv - focusPoint) * lensMask * 0.016, vec2(0.001), vec2(0.999));
      vec4 base = texture2D(tDiffuse, sceneUv);
      float red = texture2D(tDiffuse, sceneUv + chromaOffset * (1.0 + lensMask * 1.8)).r;
      float blue = texture2D(tDiffuse, sceneUv - chromaOffset * (1.0 + lensMask * 1.8)).b;
      vec3 color = vec3(red, base.g, blue);
      vec2 pixel = 1.0 / max(resolution, vec2(1.0));
      vec3 streak = vec3(0.0);
      streak += texture2D(tDiffuse, sceneUv + vec2(pixel.x * 10.0, 0.0)).rgb * 0.34;
      streak += texture2D(tDiffuse, sceneUv - vec2(pixel.x * 10.0, 0.0)).rgb * 0.34;
      streak += texture2D(tDiffuse, sceneUv + vec2(pixel.x * 24.0, 0.0)).rgb * 0.18;
      streak += texture2D(tDiffuse, sceneUv - vec2(pixel.x * 24.0, 0.0)).rgb * 0.18;
      float bright = smoothstep(0.62, 1.28, luma(streak));
      color += streak * bright * streakStrength * vec3(0.72, 0.88, 1.0);
      vec2 mirrorUv = 1.0 - vUv;
      vec3 lensGhost = texture2D(tDiffuse, mix(vUv, mirrorUv, 0.42)).rgb * 0.46;
      lensGhost += texture2D(tDiffuse, mix(vUv, mirrorUv, 0.64) + centered * 0.035).rgb * 0.28;
      lensGhost += texture2D(tDiffuse, mix(vUv, mirrorUv, 0.78) - centered * 0.025).rgb * 0.18;
      float ghostMask = smoothstep(0.7, 1.36, luma(lensGhost)) * smoothstep(0.08, 0.72, radial);
      color += lensGhost * ghostMask * flareStrength * vec3(0.7, 0.92, 1.08);
      vec2 raySource = mix(vec2(0.5), focusPoint, clamp(focusStrength * 0.45, 0.0, 0.45));
      vec2 rayVector = raySource - vUv;
      vec3 rayGlow = vec3(0.0);
      rayGlow += texture2D(tDiffuse, sceneUv + rayVector * 0.10).rgb * 0.34;
      rayGlow += texture2D(tDiffuse, sceneUv + rayVector * 0.22).rgb * 0.27;
      rayGlow += texture2D(tDiffuse, sceneUv + rayVector * 0.36).rgb * 0.2;
      rayGlow += texture2D(tDiffuse, sceneUv + rayVector * 0.52).rgb * 0.14;
      float rayMask = smoothstep(0.58, 1.18, luma(rayGlow)) * smoothstep(0.06, 0.66, length(rayVector));
      color += rayGlow * rayMask * rayStrength * mix(vec3(0.56, 0.82, 1.0), semanticFocus, 0.46);
      vec2 sweepUv = vUv - focusPoint;
      float sweepLine = abs(dot(sweepUv, normalize(vec2(0.72, -0.42))) + sin(time * 0.28) * 0.035);
      float sweepBand = smoothstep(0.085, 0.0, sweepLine) * smoothstep(0.84, 0.06, length(sweepUv));
      float sweepPulse = 0.54 + sin(time * 0.72 + focusPoint.x * 4.0) * 0.18 + pointerStrength * 0.28;
      color += mix(vec3(0.72, 0.9, 1.0), semanticFocus, 0.52) * sweepBand * lightSweepStrength * focusStrength * sweepPulse;
      color += semanticWarm * sweepBand * lightSweepStrength * focusStrength * 0.24;
      vec2 focusDelta = (vUv - focusPoint) * vec2(resolution.x / max(resolution.y, 1.0), 1.0);
      float focusDistance = length(focusDelta);
      float focusGlow = smoothstep(0.34, 0.0, focusDistance);
      color += mix(vec3(0.82, 0.92, 1.0), semanticFocus, 0.5) * focusGlow * focusStrength * 0.045;
      color *= 1.0 + focusGlow * focusStrength * 0.018;
      float focusQuality = smoothstep(0.014, 0.03, rayStrength);
      float focusStreakCore = smoothstep(0.028, 0.0, abs(focusDelta.y));
      float focusStreakFalloff = smoothstep(0.74, 0.04, abs(focusDelta.x));
      float focusStreakBreaks = 0.72 + sin(focusDelta.x * 42.0 + time * 0.82) * 0.14 + sin(focusDelta.x * 93.0 - time * 0.35) * 0.08;
      float focusStreak = focusStreakCore * focusStreakFalloff * focusStrength * focusQuality * focusStreakBreaks;
      color += mix(vec3(0.74, 0.9, 1.0), semanticFocus, 0.54) * focusStreak * 0.038;
      color += semanticWarm * focusStreak * 0.012;
      float focusAngle = atan(focusDelta.y, focusDelta.x);
      float causticRingA = smoothstep(0.012, 0.0, abs(focusDistance - (0.18 + sin(time * 0.62) * 0.008)));
      float causticRingB = smoothstep(0.018, 0.0, abs(focusDistance - (0.285 + cos(time * 0.44) * 0.012)));
      float causticBreaks = smoothstep(0.18, 0.95, sin(focusAngle * 7.0 + time * 0.7) * 0.5 + sin(focusAngle * 11.0 - time * 0.38) * 0.5);
      float causticQuality = focusQuality;
      float caustic = (causticRingA * 0.72 + causticRingB * 0.42) * causticBreaks * smoothstep(0.04, 0.2, focusDistance) * focusStrength * causticQuality;
      color += mix(vec3(0.74, 0.92, 1.0), semanticFocus, 0.56) * caustic * 0.026;
      color += semanticWarm * caustic * 0.008;
      float apertureQuality = smoothstep(0.012, 0.032, rayStrength);
      float apertureInner = smoothstep(0.28, 0.08, focusDistance) * focusStrength * apertureQuality;
      float apertureOuter = smoothstep(0.02, 0.0, abs(focusDistance - 0.34)) * focusStrength * apertureQuality;
      float apertureFacets = 0.62 + sin(focusAngle * 6.0 + time * 0.24) * 0.2 + sin(focusAngle * 12.0 - time * 0.16) * 0.1;
      color += mix(vec3(0.68, 0.88, 1.0), semanticFocus, 0.58) * apertureOuter * apertureFacets * 0.024;
      color = mix(color, color * (0.94 + semanticFocus * 0.045), clamp(apertureInner * 0.085, 0.0, 0.085));
      float irisVeil = smoothstep(0.14, 0.56, focusDistance) * smoothstep(0.72, 0.2, focusDistance) * focusStrength * apertureQuality;
      float irisTexture = 0.56 + sin(focusAngle * 18.0 + time * 0.22) * 0.12 + sin(focusAngle * 7.0 - time * 0.31) * 0.09;
      color += mix(vec3(0.46, 0.78, 1.0), semanticFocus, 0.58) * irisVeil * irisTexture * 0.014;
      color = mix(color, color * (0.92 + semanticFocus * 0.06), clamp(irisVeil * 0.055, 0.0, 0.055));
      float depthBlurMask = smoothstep(0.22, 0.72, focusDistance) * focusStrength * focusDepthStrength;
      vec2 depthBlurVector = normalize(focusDelta + vec2(0.0001)) * pixel * (4.0 + focusDistance * 22.0);
      vec3 depthBlur = base.rgb * 0.22;
      depthBlur += texture2D(tDiffuse, sceneUv + depthBlurVector).rgb * 0.18;
      depthBlur += texture2D(tDiffuse, sceneUv - depthBlurVector).rgb * 0.18;
      depthBlur += texture2D(tDiffuse, sceneUv + vec2(-depthBlurVector.y, depthBlurVector.x) * 0.74).rgb * 0.14;
      depthBlur += texture2D(tDiffuse, sceneUv - vec2(-depthBlurVector.y, depthBlurVector.x) * 0.74).rgb * 0.14;
      depthBlur += texture2D(tDiffuse, sceneUv + depthBlurVector * 1.85).rgb * 0.07;
      depthBlur += texture2D(tDiffuse, sceneUv - depthBlurVector * 1.85).rgb * 0.07;
      color = mix(color, depthBlur, clamp(depthBlurMask, 0.0, 0.18));
      vec2 bokehAxis = vec2(cos(focusAngle + time * 0.08), sin(focusAngle + time * 0.08)) * pixel * (6.0 + focusDistance * 18.0);
      vec2 bokehOrtho = vec2(-bokehAxis.y, bokehAxis.x);
      vec3 bokehSample = texture2D(tDiffuse, sceneUv + bokehAxis * 1.2).rgb * 0.24;
      bokehSample += texture2D(tDiffuse, sceneUv - bokehAxis * 1.2).rgb * 0.24;
      bokehSample += texture2D(tDiffuse, sceneUv + bokehOrtho * 1.05).rgb * 0.2;
      bokehSample += texture2D(tDiffuse, sceneUv - bokehOrtho * 1.05).rgb * 0.2;
      bokehSample += base.rgb * 0.12;
      float bokehMask = smoothstep(0.26, 0.78, focusDistance) * focusStrength * focusDepthStrength * focusQuality;
      float bokehBright = smoothstep(0.58, 1.18, luma(bokehSample));
      color += bokehSample * bokehBright * bokehMask * mix(vec3(0.7, 0.88, 1.0), semanticFocus, 0.46) * 0.052;
      vec2 pointerDelta = (vUv - pointerPoint) * vec2(resolution.x / max(resolution.y, 1.0), 1.0);
      float pointerDistance = length(pointerDelta);
      float pointerGlow = smoothstep(0.26, 0.0, pointerDistance);
      color += vec3(0.42, 0.76, 1.0) * pointerGlow * pointerStrength * 0.07;
      float pointerRingRadius = 0.155 + sin(time * 1.8) * 0.012;
      float pointerRing = smoothstep(0.014, 0.0, abs(pointerDistance - pointerRingRadius)) * pointerStrength;
      color += vec3(0.7, 0.92, 1.0) * pointerRing * pointerRippleStrength;
      float pointerSpeed = length(pointerVelocity);
      float pointerTrailMask = smoothstep(0.002, 0.018, pointerSpeed) * smoothstep(0.32, 0.0, pointerDistance) * pointerStrength;
      vec3 pointerTrail = texture2D(tDiffuse, sceneUv - pointerVelocity * 1.45).rgb * 0.58;
      pointerTrail += texture2D(tDiffuse, sceneUv - pointerVelocity * 2.55).rgb * 0.28;
      pointerTrail += base.rgb * 0.14;
      color = mix(color, pointerTrail, pointerTrailMask * pointerTrailStrength);
      vec3 halationSample = texture2D(tDiffuse, sceneUv + vec2(pixel.x * 5.0, pixel.y * 2.0)).rgb * 0.24;
      halationSample += texture2D(tDiffuse, sceneUv - vec2(pixel.x * 5.0, pixel.y * 2.0)).rgb * 0.24;
      halationSample += texture2D(tDiffuse, sceneUv + vec2(pixel.x * 2.0, -pixel.y * 5.0)).rgb * 0.2;
      halationSample += texture2D(tDiffuse, sceneUv - vec2(pixel.x * 2.0, -pixel.y * 5.0)).rgb * 0.2;
      halationSample += base.rgb * 0.12;
      float halationMask = smoothstep(0.54, 1.16, luma(halationSample)) * (0.72 + focusStrength * 0.38 + pointerStrength * 0.16);
      vec3 halationTint = mix(vec3(1.0, 0.74, 0.48), semanticFocus, 0.42 + focusStrength * 0.22);
      color += halationSample * halationTint * halationMask * halationStrength;
      float highlight = max(max(color.r, color.g), color.b);
      float highlightExcess = max(0.0, highlight - 0.62);
      vec3 compressed = color / (1.0 + highlightExcess * 0.52);
      float colorfulness = length(color - vec3(luma(color)));
      vec3 preservedChroma = compressed + normalize(color - vec3(luma(color)) + vec3(0.0001)) * colorfulness * 0.055 * smoothstep(0.62, 1.22, highlight);
      color = mix(color, preservedChroma, smoothstep(0.58, 1.32, highlight));
      float gradeLuma = luma(color);
      vec3 coolShadow = color * vec3(0.9, 0.98, 1.08);
      vec3 warmHighlight = color * vec3(1.08, 1.03, 0.92);
      vec3 gradedColor = mix(coolShadow, warmHighlight, smoothstep(0.16, 0.82, gradeLuma));
      color = mix(color, gradedColor, 0.085 + focusStrength * 0.025);
      float cohesionLuma = luma(color);
      vec3 focusPalette = mix(mix(vec3(0.62, 0.86, 1.0), semanticFocus, 0.42), semanticWarm, smoothstep(0.48, 0.92, cohesionLuma));
      vec3 paletteMapped = mix(vec3(cohesionLuma), focusPalette * (0.24 + cohesionLuma * 0.98), 0.58);
      float cohesionMask = clamp(focusGlow * focusStrength * 0.14 + smoothstep(0.74, 1.28, highlight) * 0.07, 0.0, 0.18);
      color = mix(color, paletteMapped, cohesionMask);
      vec3 blurSample = texture2D(tDiffuse, sceneUv + vec2(pixel.x * 1.25, 0.0)).rgb * 0.22;
      blurSample += texture2D(tDiffuse, sceneUv - vec2(pixel.x * 1.25, 0.0)).rgb * 0.22;
      blurSample += texture2D(tDiffuse, sceneUv + vec2(0.0, pixel.y * 1.25)).rgb * 0.22;
      blurSample += texture2D(tDiffuse, sceneUv - vec2(0.0, pixel.y * 1.25)).rgb * 0.22;
      blurSample += base.rgb * 0.12;
      float clarityMask = (1.0 - smoothstep(0.0, 0.48, length(focusDelta))) * (0.34 + focusStrength * 0.66);
      color += (color - blurSample) * clarityStrength * clarityMask;
      float focusSpotlight = smoothstep(0.18, 0.72, focusDistance) * focusStrength;
      float focusCore = smoothstep(0.34, 0.0, focusDistance) * focusStrength;
      color = mix(color, color * (0.9 + semanticFocus * 0.08), clamp(focusSpotlight * 0.16, 0.0, 0.16));
      color += mix(vec3(0.76, 0.9, 1.0), semanticFocus, 0.46) * focusCore * 0.022;
      float focusFalloff = smoothstep(0.28, 0.82, radial);
      float luminance = luma(color);
      vec3 focusedColor = mix(vec3(luminance), color, 1.0 - focusFalloff * 0.16);
      color = mix(focusedColor, focusedColor * 0.88, focusFalloff * 0.12);
      float vignette = smoothstep(0.18, 0.88, radial);
      color = mix(color, color * edgeTint, vignette * vignetteStrength);
      color *= 1.0 + (1.0 - vignette) * 0.035;
      float grain = random(vUv * resolution + time * 37.0) - 0.5;
      color += grain * grainStrength * (0.3 + vignette * 0.45);
      gl_FragColor = vec4(color, base.a);
    }
  `,
};

function createRenderQualityProfile() {
  const viewportWidth = typeof window === "undefined" ? 1440 : window.innerWidth;
  const viewportHeight = typeof window === "undefined" ? 900 : window.innerHeight;
  const devicePixelRatio = typeof window === "undefined" ? 1 : window.devicePixelRatio || 1;
  const reducedMotion = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  const compactViewport = Math.min(viewportWidth, viewportHeight) < 720 || viewportWidth < 980;
  const clarityProfile = {
    bloomStrength: 0,
    bloomRadius: 0,
    bloomThreshold: 1,
    focusBloomStrength: 0,
    focusBloomRadius: 0,
    focusBloomThreshold: 0,
    vignetteStrength: 0.18,
    chromaStrength: 0,
    grainStrength: 0,
    streakStrength: 0,
    flareStrength: 0,
    halationStrength: 0,
    rayStrength: 0,
    lightSweepStrength: 0,
    clarityStrength: 0.025,
    focusDepthStrength: 0,
    pointerRippleStrength: 0,
    pointerTrailStrength: 0,
    starRatio: 0,
    fieldRatio: 0,
    companionRatio: 0,
    matrixRatio: 0,
    flowRatio: 0,
    focusFieldParallaxScale: 0,
    rippleEnabled: false,
    decorativeEffects: false,
  };
  if (reducedMotion || compactViewport) {
    return {
      name: reducedMotion ? "reduced-motion" : "compact",
      pixelRatio: Math.min(devicePixelRatio, 1.35),
      ...clarityProfile,
      motionScale: reducedMotion ? 0.35 : 0.68,
      cameraDistanceScale: 1.42,
      reticleScale: 0.62,
    };
  }
  return {
    name: "clarity",
    pixelRatio: Math.min(devicePixelRatio, 1.5),
    ...clarityProfile,
    motionScale: 0.45,
    cameraDistanceScale: 1,
    reticleScale: 0.18,
  };
}

function currentRenderPixelRatio(quality) {
  const devicePixelRatio = typeof window === "undefined" ? 1 : window.devicePixelRatio || 1;
  return Math.min(devicePixelRatio, quality.name === "clarity" ? 1.5 : 1.35);
}

export function createOrganismScene({ canvas, data: mapData, scope, visualization, onSelectNode, isAutoRotationPaused = false, transitionFromData = null, unitSeparation = 1 }) {
  canvas.dataset.rendered = "false";
  const algorithm = getVisualizationAlgorithm(visualization);
  const normalizedUnitSeparation = normalizeUnitSeparation(unitSeparation);
  canvas.dataset.visualization = algorithm.id;
  canvas.dataset.unitSeparation = normalizedUnitSeparation.toFixed(2);
  canvas.dataset.autoRotationPaused = String(isAutoRotationPaused);
  const quality = createRenderQualityProfile();
  canvas.dataset.renderQuality = quality.name;
  canvas.dataset.effectProfile = "functional-files-and-relationships";

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x090b0f);
  const baseBackgroundColor = scene.background.clone();
  scene.fog = new THREE.FogExp2(0x080c11, 0.0068);
  const baseFogDensity = scene.fog.density;

  const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.1, 5000);
  camera.lookAt(0, 0, 0);

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
  renderer.setPixelRatio(quality.pixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = quality.name === "cinematic" ? 1.04 : 1;
  const composer = new EffectComposer(renderer);
  composer.setPixelRatio(quality.pixelRatio);
  composer.setSize(window.innerWidth, window.innerHeight);
  const renderPass = new RenderPass(scene, camera);
  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(window.innerWidth, window.innerHeight),
    quality.bloomStrength,
    quality.bloomRadius,
    quality.bloomThreshold,
  );
  const outputPass = new OutputPass();
  const focusPass = new ShaderPass(FocusCompositeShader);
  focusPass.uniforms.resolution.value.set(window.innerWidth, window.innerHeight);
  focusPass.uniforms.vignetteStrength.value = quality.vignetteStrength;
  focusPass.uniforms.chromaStrength.value = quality.chromaStrength;
  focusPass.uniforms.grainStrength.value = quality.grainStrength;
  focusPass.uniforms.streakStrength.value = quality.streakStrength;
  focusPass.uniforms.flareStrength.value = quality.flareStrength;
  focusPass.uniforms.halationStrength.value = quality.halationStrength;
  focusPass.uniforms.rayStrength.value = quality.rayStrength;
  focusPass.uniforms.lightSweepStrength.value = quality.lightSweepStrength;
  focusPass.uniforms.clarityStrength.value = quality.clarityStrength;
  focusPass.uniforms.focusDepthStrength.value = quality.focusDepthStrength;
  focusPass.uniforms.pointerRippleStrength.value = quality.pointerRippleStrength;
  focusPass.uniforms.pointerTrailStrength.value = quality.pointerTrailStrength;
  focusPass.uniforms.focusStrength.value = 0;
  focusPass.uniforms.pointerStrength.value = 0;
  composer.addPass(renderPass);
  composer.addPass(bloomPass);
  composer.addPass(focusPass);
  composer.addPass(outputPass);
  canvas.dataset.postprocessing = "semantic-focus";

  const isAtlas = scope === "full";
  const isHealth = scope === "health";
  const isWholeOrganism = isAtlas || isHealth;
  const isProteinFold = algorithm.id === "protein-fold";
  scene.add(new THREE.AmbientLight(0xb8c7d8, isWholeOrganism ? 0.76 : 0.42));
  const keyLight = new THREE.DirectionalLight(0xffffff, isAtlas ? 1.1 : 1.35);
  keyLight.position.set(32, 40, 54);
  scene.add(keyLight);
  const rimLight = new THREE.PointLight(0x55c7ff, 1.4, 170);
  rimLight.position.set(-46, -20, 30);
  rimLight.userData.baseIntensity = rimLight.intensity;
  rimLight.userData.basePosition = rimLight.position.clone();
  scene.add(rimLight);
  const warmEdgeLight = new THREE.PointLight(0xffc36e, 0.75, 190);
  warmEdgeLight.position.set(42, 28, -22);
  warmEdgeLight.userData.baseIntensity = warmEdgeLight.intensity;
  warmEdgeLight.userData.basePosition = warmEdgeLight.position.clone();
  scene.add(warmEdgeLight);
  const focusLight = new THREE.PointLight(0xcaf4ff, 0, 46);
  focusLight.position.set(0, 0, 18);
  focusLight.userData.baseIntensity = quality.name === "cinematic" ? 0.68 : 0.24;
  scene.add(focusLight);

  const organism = new THREE.Group();
  scene.add(organism);

  const riskIntensity = mapData.risk.level === "HIGH" ? 1.35 : mapData.risk.level === "MEDIUM" ? 0.9 : 0.55;
  const roleOrder = { changed: 0, impacted: 1, unchanged: 2 };
  const nodes = [...mapData.nodes].sort((a, b) => {
    const roleDiff = (roleOrder[a.role] ?? 9) - (roleOrder[b.role] ?? 9);
    return roleDiff || a.path.localeCompare(b.path);
  });
  const nodeByPath = new Map(mapData.nodes.map((node) => [node.path, node]));
  const visibleNodes = isProteinFold ? chooseProteinFoldInteractiveNodes(nodes, isWholeOrganism) : isWholeOrganism ? chooseAtlasInteractiveNodes(nodes, isHealth) : chooseVisibleNodes(nodes);
  const visiblePaths = new Set((isWholeOrganism ? nodes : visibleNodes).map((node) => node.path));
  const layoutNodes = isWholeOrganism || isProteinFold ? nodes : visibleNodes;
  const modules = [...new Set(layoutNodes.map((node) => organName(node)))].sort();
  const proteinFoldLayout = algorithm.id === "protein-fold" ? createProteinFoldLayout({ nodes: layoutNodes, edges: mapData.edges || [], reviewPriority: mapData.reviewPriority || [] }) : null;
  const moduleCenters = new Map(modules.map((name, index) => [name, moduleCenter(name, index, modules.length, algorithm, normalizedUnitSeparation)]));
  const moduleCounts = new Map();
  for (const node of layoutNodes) {
    const name = organName(node);
    moduleCounts.set(name, (moduleCounts.get(name) || 0) + 1);
  }
  const layoutContext = proteinFoldLayout || buildLayoutContext(layoutNodes, mapData.edges || [], algorithm);
  const largestModuleCount = Math.max(1, ...moduleCounts.values());
  const cameraBounds = isProteinFold ? proteinCameraDistanceBounds(nodes.length) : cameraDistanceBounds(isWholeOrganism, nodes.length, modules.length, largestModuleCount);
  const cinematicFrameScale = quality.name === "cinematic" ? (isProteinFold ? 0.72 : isWholeOrganism ? 0.88 : 0.7) : 1;
  const cameraSeparationScale = cameraScaleForUnitSeparation(normalizedUnitSeparation);
  const cameraInitial = cameraBounds.initial * quality.cameraDistanceScale * cinematicFrameScale * cameraSeparationScale;
  const cameraMax = cameraBounds.max * quality.cameraDistanceScale * Math.max(1, cameraSeparationScale);
  camera.position.set(0, 4, cameraInitial);
  canvas.dataset.cameraInitial = String(Math.round(cameraInitial));
  canvas.dataset.cameraMax = String(Math.round(cameraMax));

  const positionByPath = new Map();
  const cellObjects = [];
  const cellObjectByPath = new Map();
  const cellObjectByMesh = new WeakMap();
  const raycastTargets = [];
  const disposables = [];
  const atmosphere = quality.decorativeEffects ? addSceneAtmosphere({ scene, track, quality }) : null;
  const sharedGeometry = track(isProteinFold ? new THREE.CapsuleGeometry(0.42, 1.35, 8, 18) : new THREE.SphereGeometry(1, 28, 18));
  const nucleusGeometry = track(new THREE.SphereGeometry(0.33, 18, 12));
  const ringGeometry = track(new THREE.TorusGeometry(1.05, 0.035, 10, 42));
  const priorityGeometry = track(new THREE.TorusGeometry(1.22, 0.028, 10, 42));
  const heatGeometry = track(new THREE.OctahedronGeometry(0.34, 0));
  const glowTexture = track(createRadialGlowTexture());
  const glintTexture = track(createCellGlintTexture());
  const contactShadowTexture = track(createContactShadowTexture());
  const cellularVeilTexture = track(createCellularVeilTexture());
  const clusterCoronaTexture = track(createClusterCoronaTexture());
  const rippleTexture = track(createRippleTexture());
  const depthAnchor = quality.decorativeEffects ? createDepthAnchorLayer({ organism, texture: contactShadowTexture, isProteinFold, isWholeOrganism, quality, track }) : null;
  const labelObjects = [];
  const labelLeaderObjects = [];
  const clusterLightObjects = [];
  const clusterCurrentObjects = [];
  const organicMaterials = [];
  let passiveCells = null;
  let passiveNodes = [];
  let passiveBaseColors = [];
  const passiveTransitionItems = [];
  const lineObjects = [];
  const flowObjects = [];
  const rippleObjects = [];
  let activeLegendFilter = null;
  let activeTrace = null;
  let activeAttentionPaths = new Set();
  let activeTimelineShift = null;
  let activeHoverPath = null;
  let activeSelectedPath = null;
  let activeSelectedNeighborPaths = new Set();
  let activeDecision = null;
  let activeInspectedPaths = new Set();
  let activeResolvedPaths = new Set();
  let activeNextReviewPath = null;
  let activeProof = null;
  let activeVerdict = null;
  const transition = transitionFromData ? buildCommitTransition({ previousData: transitionFromData, scope, algorithm, isWholeOrganism, isHealth, isProteinFold, unitSeparation: normalizedUnitSeparation }) : null;

  if (isWholeOrganism || isProteinFold) {
    const passiveDisplayNodes = isProteinFold && !isWholeOrganism ? visibleNodes : nodes;
    const passiveGeometry = track(isProteinFold ? new THREE.CapsuleGeometry(0.32, 0.95, 4, 8) : new THREE.SphereGeometry(1, 8, 6));
    const passiveMaterial = track(
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 1,
        toneMapped: false,
      }),
    );
    passiveCells = new THREE.InstancedMesh(passiveGeometry, passiveMaterial, passiveDisplayNodes.length);
    passiveCells.instanceMatrix.setUsage(transition ? THREE.DynamicDrawUsage : THREE.StaticDrawUsage);
    const matrix = new THREE.Matrix4();
    const color = new THREE.Color();
    passiveNodes = passiveDisplayNodes;
    passiveNodes.forEach((node, index) => {
      const position = nodePosition(node, moduleCenters, moduleCounts, layoutContext, algorithm, normalizedUnitSeparation);
      positionByPath.set(node.path, position);
      if (proteinFoldLayout?.debugByPath.has(node.path)) {
        node.layoutDebug = proteinFoldLayout.debugByPath.get(node.path);
      }
      const scale = atlasScale(node);
      const transitionStart = transition?.positionByPath.get(node.path) || null;
      const rotation = proteinResidueRotation(node, isProteinFold);
      const targetScale = proteinResidueScale(scale, isProteinFold);
      const scaleFrom = transition ? (transitionStart ? 1 : 0.04) : 1;
      matrix.compose(transitionStart || position, rotation, targetScale.clone().multiplyScalar(scaleFrom));
      passiveCells.setMatrixAt(index, matrix);
      if (transition) {
        passiveTransitionItems.push({ index, start: transitionStart || position, target: position.clone(), rotation, targetScale, scaleFrom });
      }
      const baseColor = isHealth ? healthColor(node) : atlasColor(node, true);
      passiveBaseColors.push(baseColor);
      color.setHex(baseColor);
      passiveCells.setColorAt(index, color);
    });
    if (passiveCells.instanceColor) {
      passiveCells.instanceColor.needsUpdate = true;
    }
    organism.add(passiveCells);
  }

  if (isProteinFold) {
    labelObjects.push(...addProteinFoldDomainMembranes({ organism, layoutNodes, positionByPath, track, organicMaterials, labelLeaderObjects }));
  }

  if (!isWholeOrganism && !isProteinFold && algorithm.showClusters) {
    for (const moduleName of modules) {
      const count = moduleCounts.get(moduleName) || 1;
      const center = moduleCenters.get(moduleName);
      const radius = 4.4 + Math.sqrt(count) * 1.45;
      const shellColor = clusterLightColor(moduleName, isProteinFold, isWholeOrganism, isHealth);
      if (quality.decorativeEffects) {
        const cloud = new THREE.Mesh(
          track(new THREE.SphereGeometry(1, 36, 18)),
          track(
            createOrganicMembraneMaterial({
              color: shellColor,
              opacity: 0.012,
              phase: unit(moduleName, 92) * 10,
              registry: organicMaterials,
              side: THREE.DoubleSide,
            }),
          ),
        );
        cloud.position.copy(center);
        cloud.rotation.set(unit(moduleName, 87) * Math.PI, unit(moduleName, 88) * Math.PI, unit(moduleName, 89) * Math.PI);
        cloud.scale.set(radius * 1.1, radius * 0.86, radius * 0.62);
        organism.add(cloud);
        const halo = new THREE.Mesh(
          track(new THREE.SphereGeometry(1, 30, 14)),
          track(createOrganicMembraneMaterial({ color: shellColor, opacity: 0.03, wireframe: true, phase: unit(moduleName, 93) * 10, registry: organicMaterials })),
        );
        halo.position.copy(center);
        halo.rotation.copy(cloud.rotation);
        halo.scale.set(radius * 1.04, radius * 0.82, radius * 0.64);
        organism.add(halo);
      }
      const labelScale = labelScaleForCount(count, false);
      const label = createSceneLabel({
        title: moduleName,
        subtitle: `${count} file${count === 1 ? "" : "s"}`,
        color: 0x9bd6e3,
        scale: labelScale,
        meta: "module",
        track,
      });
      label.position.copy(center).add(clusterLabelOffset(radius, labelScale, false));
      const leader = createLabelLeader({ start: center, end: label.position, color: 0x9bd6e3, track });
      organism.add(leader);
      labelLeaderObjects.push(leader);
      organism.add(label);
      labelObjects.push(label);
    }
  }

  if (isWholeOrganism && !isProteinFold && algorithm.showClusters) {
    labelObjects.push(...addOrganTissueClusters({ organism, layoutNodes, moduleCenters, moduleCounts, positionByPath, track, isHealth, algorithm, organicMaterials, labelLeaderObjects }));
  }

  if (quality.decorativeEffects) {
    clusterLightObjects.push(...addClusterLightFields({ organism, modules, moduleCenters, moduleCounts, isProteinFold, isWholeOrganism, isHealth, algorithm, texture: glowTexture, veilTexture: cellularVeilTexture, coronaTexture: clusterCoronaTexture, quality, track }));
    clusterCurrentObjects.push(...addClusterCurrents({ organism, modules, moduleCenters, moduleCounts, isProteinFold, isWholeOrganism, isHealth, algorithm, texture: glowTexture, quality, track }));
  }

  visibleNodes.forEach((node) => {
    const position = positionByPath.get(node.path) || nodePosition(node, moduleCenters, moduleCounts, layoutContext, algorithm, normalizedUnitSeparation);
    positionByPath.set(node.path, position);
    if (proteinFoldLayout?.debugByPath.has(node.path)) {
      node.layoutDebug = proteinFoldLayout.debugByPath.get(node.path);
    }

    const material = track(
      new THREE.MeshStandardMaterial({
        color: isWholeOrganism ? atlasImpactColor(node, isHealth) : cellColor(node),
        emissive: isWholeOrganism ? atlasImpactEmissive(node, isHealth) : cellEmissive(node),
        emissiveIntensity: baseCellEmissiveIntensity(node, { isWholeOrganism, isHealth, riskIntensity }),
        roughness: isWholeOrganism ? 0.68 : 0.44,
        metalness: 0.02,
        transparent: !isAtlas,
        opacity: isAtlas ? 1 : node.role === "unchanged" ? 0.46 : 0.88,
        depthWrite: true,
      }),
    );
    applyCellRimMaterial(material, { node, isWholeOrganism, isProteinFold, quality });

    const cell = new THREE.Mesh(sharedGeometry, material);
    const baseScale = isWholeOrganism ? atlasScale(node) * 1.2 : cellScale(node);
    cell.scale.copy(proteinResidueScale(baseScale, isProteinFold));
    cell.userData.node = node;

    const transitionStart = transition?.positionByPath.get(node.path) || null;
    const group = new THREE.Group();
    group.position.copy(transitionStart || position);
    group.quaternion.copy(proteinResidueRotation(node, isProteinFold));
    const aura = quality.decorativeEffects ? createNodeAura({ node, baseScale, isWholeOrganism, isProteinFold, texture: glowTexture, track }) : null;
    if (aura) {
      group.add(aura);
    }
    const contactShadow = quality.decorativeEffects ? createCellContactShadow({ node, baseScale, isWholeOrganism, isProteinFold, texture: contactShadowTexture, track }) : null;
    if (contactShadow) {
      group.add(contactShadow);
    }
    const glint = quality.decorativeEffects ? createCellGlint({ node, baseScale, isWholeOrganism, isProteinFold, texture: glintTexture, track }) : null;
    const orbitals = quality.decorativeEffects ? createCellOrbitals({ node, baseScale, isWholeOrganism, isProteinFold, texture: glowTexture, quality, track }) : [];
    const ripple = createMutationRipple({ node, baseScale, isWholeOrganism, isProteinFold, texture: rippleTexture, quality, track });
    if (ripple) {
      group.add(ripple.sprite);
      rippleObjects.push(ripple);
    }
    group.add(cell);
    if (glint) {
      group.add(glint);
    }
    for (const orbital of orbitals) {
      group.add(orbital.sprite);
    }

    if (node.isBoundary && !isWholeOrganism) {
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
      ring.scale.setScalar(baseScale * 0.66);
      group.add(ring);
    }

    if (node.isTest && !isWholeOrganism) {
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
        track(new THREE.MeshBasicMaterial({ color: isWholeOrganism ? 0xfff2bd : 0xffffff })),
      );
      priority.rotation.set(Math.PI / 2, unit(node.path, 24) * Math.PI, unit(node.path, 25) * Math.PI);
      priority.scale.setScalar(baseScale * (isWholeOrganism ? 0.62 : 0.68));
      group.add(priority);
    }

    const coverage = coverageColor(node);
    if (coverage) {
      const aura = new THREE.Mesh(
        ringGeometry,
        track(new THREE.MeshBasicMaterial({ color: coverage })),
      );
      aura.rotation.set(unit(node.path, 26) * Math.PI, Math.PI / 2, unit(node.path, 27) * Math.PI);
      aura.scale.setScalar(baseScale * (isWholeOrganism ? 0.68 : 0.76));
      group.add(aura);
    }

    if (node.riskTraits?.length) {
      const heat = new THREE.Mesh(
        heatGeometry,
        track(
          new THREE.MeshStandardMaterial({
            color: 0xff7043,
            emissive: 0x7f1d1d,
            emissiveIntensity: isWholeOrganism ? 0.22 : 0.46,
            roughness: 0.38,
          }),
        ),
      );
      heat.position.set(baseScale * -1.06, baseScale * 0.72, baseScale * 0.18);
      heat.scale.setScalar(Math.min(1.4, 0.58 + node.riskTraits.length * 0.12));
      group.add(heat);
    }

    organism.add(group);
    const cellObject = {
      group,
      cell,
      node,
      material,
      baseScale,
      baseColor: material.color.getHex(),
      baseEmissive: material.emissive.getHex(),
      baseOpacity: material.opacity,
      phase: unit(node.path, 11) * Math.PI * 2,
      transitionStart,
      transitionTarget: position.clone(),
      transitionScaleFrom: transition ? (transitionStart ? 1 : 0.04) : 1,
      aura,
      auraBaseOpacity: aura?.material.opacity || 0,
      auraBaseScale: aura?.userData.baseScale || 1,
      contactShadow,
      contactShadowBaseOpacity: contactShadow?.material.opacity || 0,
      contactShadowBaseScale: contactShadow?.userData.baseScale || 1,
      glint,
      glintBaseOpacity: glint?.material.opacity || 0,
      glintBaseScale: glint?.userData.baseScale || 1,
      orbitals,
      ripple,
    };
    cellObjects.push(cellObject);
    cellObjectByPath.set(node.path, cellObject);
    cellObjectByMesh.set(cell, cellObject);
    raycastTargets.push(cell);
  });

  if (algorithm.showBackbone) {
    addProteinFoldBackbones({ organism, visibleNodes, positionByPath, track });
  }

  const ambientCompanions = quality.decorativeEffects ? addAmbientCompanions({ organism, nodes: visibleNodes, positionByPath, isProteinFold, isWholeOrganism, quality, track }) : null;
  const cellularMatrix = quality.decorativeEffects ? addCellularMatrix({ organism, nodes: visibleNodes, positionByPath, isProteinFold, isWholeOrganism, texture: glowTexture, quality, track }) : null;
  const clusterConstellationWeb = quality.decorativeEffects ? addClusterConstellationWeb({ organism, nodes: visibleNodes, positionByPath, isProteinFold, isWholeOrganism, texture: glowTexture, quality, track }) : null;

  const veinGroup = new THREE.Group();
  organism.add(veinGroup);
  const edgeLimit = isWholeOrganism ? mapData.edges.length : 180;
  const renderedEdges = isProteinFold ? proteinFoldLayout.contacts.map((contact) => ({ ...contact, kind: "contact", inferred: false, contactWeight: contact.weight })) : mapData.edges;
  const selectionConstellation = createSelectionConstellation({ organism, texture: glowTexture, quality, track });
  let selectionConstellationPath = null;
  renderedEdges
    .filter((edge) => visiblePaths.has(edge.source) && visiblePaths.has(edge.target))
    .filter((edge) => isWholeOrganism || isHighlighted(nodeByPath, edge.source) || isHighlighted(nodeByPath, edge.target) || unit(edge.source + edge.target, 12) > 0.82)
    .slice(0, edgeLimit)
    .forEach((edge) => {
      const start = positionByPath.get(edge.source);
      const end = positionByPath.get(edge.target);
      if (!start || !end) {
        return;
      }

      const middle = start.clone().lerp(end, 0.5);
      const lift = algorithm.edgeLiftBase + unit(edge.source + edge.target, 14) * algorithm.edgeLiftRange;
      middle.z += lift;
      middle.x += (unit(edge.source, 15) - 0.5) * algorithm.edgeSpread;
      middle.y += (unit(edge.target, 16) - 0.5) * algorithm.edgeSpread;

      const curve = new THREE.CatmullRomCurve3([start, middle, end]);
      const geometry = track(new THREE.BufferGeometry().setFromPoints(curve.getPoints(18)));
      const hot = isHighlighted(nodeByPath, edge.source) || isHighlighted(nodeByPath, edge.target);
      const line = new THREE.Line(geometry, track(new THREE.LineBasicMaterial(edgeLineMaterial(edge, hot, isWholeOrganism))));
      veinGroup.add(line);
      const glow = createEnergyTube({ curve, edge, hot, isWholeOrganism, isProteinFold, track });
      if (glow) {
        veinGroup.add(glow);
      }
      const flows = [];
      const flow = quality.decorativeEffects ? createFlowBead({ curve, edge, hot, isWholeOrganism, isProteinFold, texture: glowTexture, quality, track }) : null;
      if (flow) {
        flows.push(flow);
      }
      const secondaryFlow = quality.decorativeEffects && (hot || edge.kind === "contact") ? createFlowBead({ curve, edge, hot, isWholeOrganism, isProteinFold, texture: glowTexture, quality, track, force: true, phaseOffset: 0.47, opacityScale: 0.58, scaleScale: 0.72 }) : null;
      if (secondaryFlow) {
        flows.push(secondaryFlow);
      }
      for (const bead of flows) {
        veinGroup.add(bead.sprite);
        if (bead.wake) {
          veinGroup.add(bead.wake);
        }
        flowObjects.push(bead);
      }
      lineObjects.push({
        line,
        glow,
        flows,
        edge,
        waveAnchor: curve.getPoint(0.5),
        baseColor: line.material.color.getHex(),
        targetColor: line.material.color.clone(),
        baseOpacity: line.material.opacity,
        baseGlowOpacity: glow?.material.opacity || 0,
        targetLineOpacity: line.material.opacity,
        targetGlowOpacity: glow?.material.opacity || 0,
        pulseStrength: hot ? 0.2 : edge.kind === "contact" ? 0.16 : 0.1,
        pulseSpeed: 0.54 + unit(edge.source + edge.target, 51) * 0.42,
        phase: unit(edge.source + edge.target, 52) * Math.PI * 2,
        focusWeight: 0,
        transitionScaleFrom: transition ? transitionEdgeScale(edge, transition.positionByPath) : 1,
      });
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
          transparent: !isWholeOrganism,
          opacity: isWholeOrganism ? 1 : 0.58,
        }),
      ),
    );
    reviewPathGroup.add(line);
    const glow = createEnergyTube({ curve, edge: { kind: "review" }, hot: true, isWholeOrganism, isProteinFold, track });
    if (glow) {
      reviewPathGroup.add(glow);
    }
    const edge = { source: reviewPaths[index], target: reviewPaths[index + 1], kind: "review" };
    const flows = quality.decorativeEffects
      ? [
          createFlowBead({ curve, edge, hot: true, isWholeOrganism, isProteinFold, texture: glowTexture, quality, track }),
          createFlowBead({ curve, edge, hot: true, isWholeOrganism, isProteinFold, texture: glowTexture, quality, track, force: true, phaseOffset: 0.5, opacityScale: 0.62, scaleScale: 0.76 }),
        ].filter(Boolean)
      : [];
    for (const bead of flows) {
      reviewPathGroup.add(bead.sprite);
      if (bead.wake) {
        reviewPathGroup.add(bead.wake);
      }
      flowObjects.push(bead);
    }
    lineObjects.push({
      line,
      glow,
      flows,
      edge,
      waveAnchor: curve.getPoint(0.5),
      baseColor: line.material.color.getHex(),
      targetColor: line.material.color.clone(),
      baseOpacity: line.material.opacity,
      baseGlowOpacity: glow?.material.opacity || 0.28,
      targetLineOpacity: line.material.opacity,
      targetGlowOpacity: glow?.material.opacity || 0.28,
      pulseStrength: 0.28,
      pulseSpeed: 0.72 + unit(edge.source + edge.target, 51) * 0.28,
      phase: unit(edge.source + edge.target, 52) * Math.PI * 2,
      focusWeight: 0,
      transitionScaleFrom: transition ? transitionEdgeScale(edge, transition.positionByPath) : 1,
    });
  }

  centerOrganismContents(organism);
  const introRevealWave = quality.decorativeEffects ? createIntroRevealWave({ organism, texture: rippleTexture, quality, track }) : null;

  const lockOn = createLockOnReticle({ scene, track });
  const hoverHalo = createHoverHalo({ scene, rippleTexture, glowTexture, quality, track });
  const selectionBurst = createSelectionBurst({ scene, rippleTexture, glowTexture, quality, track });
  const apertureTexture = track(createFocusApertureTexture());
  const selectionBeacon = createSelectionBeacon({ scene, texture: glowTexture, apertureTexture, quality, organicMaterials, track });
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2(-2, -2);
  const lockOnPosition = new THREE.Vector3();
  const selectionBeaconPosition = new THREE.Vector3();
  const selectionBurstPosition = new THREE.Vector3();
  const tooltip = document.getElementById("tooltip");
  let hovered = null;
  let selected = null;
  let selectionBurstStartedAt = -Infinity;
  let lastTooltipNode = null;
  let lastHitAt = 0;
  let isDragging = false;
  let pointerInside = false;
  let autoRotationPaused = isAutoRotationPaused;
  let lastPointer = { x: 0, y: 0 };
  let cameraDistance = cameraInitial;
  let revealDetailOpacity = 1;
  const pointerTarget = new THREE.Vector2(0, 0);
  const pointerDepth = new THREE.Vector2(0, 0);
  const cameraTarget = new THREE.Vector3(0, 0, 0);
  const cameraFocus = new THREE.Vector3(0, 0, 0);
  const cameraFocusPosition = new THREE.Vector3(0, 0, 0);
  const cameraFocusCameraTarget = new THREE.Vector3(0, 0, 0);
  const hoverFocusCameraTarget = new THREE.Vector3(0, 0, 0);
  const hoverFocusPosition = new THREE.Vector3(0, 0, 0);
  const hoverProximityPosition = new THREE.Vector3(0, 0, 0);
  const cameraDrift = new THREE.Vector3(0, 0, 0);
  const cameraDriftTarget = new THREE.Vector3(0, 0, 0);
  const focusProjection = new THREE.Vector3(0, 0, 0);
  const focusPointTarget = new THREE.Vector2(0.5, 0.5);
  const pointerPointTarget = new THREE.Vector2(0.5, 0.5);
  const pointerVelocity = new THREE.Vector2(0, 0);
  const pointerVelocityTarget = new THREE.Vector2(0, 0);
  const focusFieldOffset = new THREE.Vector2(0, 0);
  const focusFieldTarget = new THREE.Vector2(0, 0);
  const cameraFocusWorldPosition = new THREE.Vector3(0, 0, 0);
  const labelWorldPosition = new THREE.Vector3(0, 0, 0);
  const clusterWorldPosition = new THREE.Vector3(0, 0, 0);
  const edgeWavePosition = new THREE.Vector3(0, 0, 0);
  const currentWavePosition = new THREE.Vector3(0, 0, 0);
  const curveSamplePosition = new THREE.Vector3(0, 0, 0);
  const curveWakePosition = new THREE.Vector3(0, 0, 0);
  const selectionImpulseVector = new THREE.Vector2(0, 0);
  const zeroVector = new THREE.Vector3(0, 0, 0);
  const rimLightTarget = new THREE.Vector3();
  const warmEdgeLightTarget = new THREE.Vector3();
  const focusLightTarget = new THREE.Vector3();
  const focusLightColorTarget = new THREE.Color(0xcaf4ff);
  const hoverHaloColorTarget = new THREE.Color(0xcaf4ff);
  const selectionBurstColorTarget = new THREE.Color(0xcaf4ff);
  const selectionConstellationColorTarget = new THREE.Color(0xcaf4ff);
  const selectionConstellationWarmTarget = new THREE.Color(0xfff2bd);
  const selectionConstellationGold = new THREE.Color(0xfff2bd);
  const focusPassColorTarget = new THREE.Color(0xcaf4ff);
  const fogColorTarget = new THREE.Color(0x080c11);
  const backgroundColorTarget = new THREE.Color(0x090b0f);
  const atmosphereTintTarget = new THREE.Color(0xcaf4ff);
  const matrixTintTarget = new THREE.Color(0xcaf4ff);
  const clusterTintTarget = new THREE.Color(0xcaf4ff);
  const currentTintTarget = new THREE.Color(0xcaf4ff);
  const edgeTintTarget = new THREE.Color(0xcaf4ff);
  const labelTintTarget = new THREE.Color(0xffffff);
  const leaderTintTarget = new THREE.Color(0xcaf4ff);
  let animationFrame = 0;
  let disposed = false;
  let selectionImpulse = 0;
  let selectionWaveStartedAt = -Infinity;
  let focusArrivalStartedAt = -Infinity;
  let focusStrengthTarget = 0;
  let constellationFieldFocus = 0;
  let constellationImpulseEnvelope = 0;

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
      hovered.getWorldPosition(selectionBurstPosition);
      triggerSelectionBurst(selectionBurstPosition, hovered.userData.node);
      onSelectNode?.(hovered.userData.node);
    }
  };

  const onPointerMove = (event) => {
    updatePointer(pointer, event);
    pointerInside = true;
    pointerTarget.set(pointer.x, pointer.y);
    const nextPointerX = pointer.x * 0.5 + 0.5;
    const nextPointerY = pointer.y * 0.5 + 0.5;
    pointerVelocityTarget.set(
      Math.max(-0.018, Math.min(0.018, nextPointerX - pointerPointTarget.x)),
      Math.max(-0.018, Math.min(0.018, nextPointerY - pointerPointTarget.y)),
    );
    pointerPointTarget.set(nextPointerX, nextPointerY);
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

  const onPointerLeave = () => {
    pointer.set(-2, -2);
    pointerInside = false;
    pointerTarget.set(0, 0);
    pointerVelocityTarget.set(0, 0);
    renderTooltip(tooltip, null);
  };

  const onWheel = (event) => {
    event.preventDefault();
    cameraDistance = Math.max(cameraBounds.min, Math.min(cameraMax, cameraDistance + event.deltaY * cameraBounds.wheelFactor));
  };

  const onLegendHighlight = (event) => {
    activeLegendFilter = event.detail?.filter || null;
    canvas.dataset.legendFilter = activeLegendFilter || "";
    applyLegendHighlight();
  };

  const onPathHighlight = (event) => {
    activeTrace = normalizeTraceHighlight(event.detail);
    canvas.dataset.traceNodes = activeTrace ? String(activeTrace.nodes.size) : "";
    applyLegendHighlight();
  };

  const onSelectedHighlight = (event) => {
    const nextSelectedPath = typeof event.detail?.path === "string" ? event.detail.path : null;
    const selectionChanged = nextSelectedPath !== activeSelectedPath;
    activeSelectedPath = nextSelectedPath;
    canvas.dataset.selectedPath = activeSelectedPath || "";
    const target = activeSelectedPath ? cellObjectByPath.get(activeSelectedPath) : null;
    if (target && selectionChanged) {
      target.group.getWorldPosition(selectionBurstPosition);
      triggerSelectionBurst(selectionBurstPosition, target.node);
    }
    applyLegendHighlight();
  };

  const onDecisionHighlight = (event) => {
    const path = typeof event.detail?.path === "string" ? event.detail.path : null;
    const status = typeof event.detail?.status === "string" ? event.detail.status : "";
    activeDecision = path ? { path, status } : null;
    canvas.dataset.decisionPath = path || "";
    canvas.dataset.decisionStatus = status || "";
    applyLegendHighlight();
  };

  const onAttentionHighlight = (event) => {
    activeAttentionPaths = new Set(Array.isArray(event.detail) ? event.detail : []);
    canvas.dataset.attentionNodes = String(activeAttentionPaths.size);
    applyLegendHighlight();
  };

  const onTimelineHighlight = (event) => {
    activeTimelineShift = normalizeTimelineHighlight(event.detail);
    canvas.dataset.timelineTrend = activeTimelineShift?.trend || "";
    canvas.dataset.timelineNodes = activeTimelineShift ? String(activeTimelineShift.all.size) : "";
    applyLegendHighlight();
  };

  const onReviewState = (event) => {
    activeInspectedPaths = new Set(Array.isArray(event.detail?.inspected) ? event.detail.inspected : []);
    activeResolvedPaths = new Set(Array.isArray(event.detail?.resolved) ? event.detail.resolved : []);
    activeNextReviewPath = typeof event.detail?.nextPath === "string" ? event.detail.nextPath : null;
    const proofPath = typeof event.detail?.proofPath === "string" ? event.detail.proofPath : null;
    const proofStatus = typeof event.detail?.proofStatus === "string" ? event.detail.proofStatus : "";
    const verdictPath = typeof event.detail?.verdictPath === "string" ? event.detail.verdictPath : null;
    const verdictStatus = typeof event.detail?.verdictStatus === "string" ? event.detail.verdictStatus : "";
    activeProof = proofPath ? { path: proofPath, status: proofStatus } : null;
    activeVerdict = verdictPath ? { path: verdictPath, status: verdictStatus } : null;
    canvas.dataset.inspectedNodes = String(activeInspectedPaths.size);
    canvas.dataset.resolvedNodes = String(activeResolvedPaths.size);
    canvas.dataset.nextReviewPath = activeNextReviewPath || "";
    canvas.dataset.proofPath = activeProof?.path || "";
    canvas.dataset.proofStatus = activeProof?.status || "";
    canvas.dataset.verdictPath = activeVerdict?.path || "";
    canvas.dataset.verdictStatus = activeVerdict?.status || "";
    applyLegendHighlight();
  };

  const onResize = () => {
    const pixelRatio = currentRenderPixelRatio(quality);
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(window.innerWidth, window.innerHeight);
    composer.setPixelRatio(pixelRatio);
    composer.setSize(window.innerWidth, window.innerHeight);
    bloomPass.resolution.set(window.innerWidth, window.innerHeight);
    focusPass.uniforms.resolution.value.set(window.innerWidth, window.innerHeight);
    if (atmosphere?.stars?.material?.uniforms?.uPixelRatio) {
      atmosphere.stars.material.uniforms.uPixelRatio.value = pixelRatio;
    }
  };

  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerleave", onPointerLeave);
  canvas.addEventListener("wheel", onWheel, { passive: false });
  window.addEventListener("resize", onResize);
  window.addEventListener("pr-impact-map:legend-highlight", onLegendHighlight);
  window.addEventListener("pr-impact-map:selected-highlight", onSelectedHighlight);
  window.addEventListener("pr-impact-map:decision-highlight", onDecisionHighlight);
  window.addEventListener("pr-impact-map:path-highlight", onPathHighlight);
  window.addEventListener("pr-impact-map:attention-highlight", onAttentionHighlight);
  window.addEventListener("pr-impact-map:review-state", onReviewState);
  window.addEventListener("pr-impact-map:timeline-highlight", onTimelineHighlight);
  applyLegendHighlight();

  const startedAt = performance.now();
  let lastFrameAt = startedAt;
  animate();

  return {
    setAutoRotationPaused(nextPaused) {
      autoRotationPaused = Boolean(nextPaused);
      canvas.dataset.autoRotationPaused = String(autoRotationPaused);
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(animationFrame);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerleave", onPointerLeave);
      canvas.removeEventListener("wheel", onWheel);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("pr-impact-map:legend-highlight", onLegendHighlight);
      window.removeEventListener("pr-impact-map:selected-highlight", onSelectedHighlight);
      window.removeEventListener("pr-impact-map:decision-highlight", onDecisionHighlight);
      window.removeEventListener("pr-impact-map:path-highlight", onPathHighlight);
      window.removeEventListener("pr-impact-map:attention-highlight", onAttentionHighlight);
      window.removeEventListener("pr-impact-map:review-state", onReviewState);
      window.removeEventListener("pr-impact-map:timeline-highlight", onTimelineHighlight);
      renderTooltip(tooltip, null);
      disposables.forEach((item) => item.dispose?.());
      composer.dispose();
      renderer.dispose();
    },
  };

  function animate() {
    if (disposed) {
      return;
    }

    const now = performance.now();
    const elapsed = (now - startedAt) / 1000;
    const frameDeltaSeconds = Math.max(0, Math.min(3, (now - lastFrameAt) / 1000));
    const focusEase = 1 - Math.exp(-frameDeltaSeconds * (quality.name === "cinematic" ? 8.4 : 10.2));
    const reticleEase = 1 - Math.exp(-frameDeltaSeconds * (quality.name === "cinematic" ? 7.2 : 8.8));
    lastFrameAt = now;
    focusPass.uniforms.time.value = elapsed;
    focusPass.uniforms.pointerPoint.value.lerp(pointerPointTarget, 0.2);
    pointerVelocity.lerp(pointerVelocityTarget, 0.28);
    pointerVelocityTarget.multiplyScalar(0.82);
    focusPass.uniforms.pointerVelocity.value.copy(pointerVelocity);
    focusPass.uniforms.pointerStrength.value = lerp(focusPass.uniforms.pointerStrength.value, pointerInside ? (quality.name === "cinematic" ? 1 : 0.45) : 0, 0.14);
    const focusArrivalDuration = quality.name === "cinematic" ? 0.64 : 0.42;
    const focusArrivalRaw = quality.name === "reduced-motion" ? 1 : Math.max(0, Math.min(1, (now - focusArrivalStartedAt) / 1000 / focusArrivalDuration));
    const focusArrivalEnvelope = focusArrivalRaw < 1 ? Math.sin(focusArrivalRaw * Math.PI) * (quality.name === "cinematic" ? 0.7 : 0.24) : 0;
    focusPass.uniforms.focusDepthStrength.value = lerp(
      focusPass.uniforms.focusDepthStrength.value,
      quality.focusDepthStrength * (quality.name === "cinematic" ? 1 + selectionImpulse * 0.18 + focusArrivalEnvelope * 0.24 : 1 + focusArrivalEnvelope * 0.08),
      0.08,
    );
    selectionImpulse *= Math.exp(-frameDeltaSeconds * (quality.name === "cinematic" ? 3.8 : 5.4));
    const transitionProgress = transition ? easeInOutCubic(Math.min(1, (now - transition.startedAt) / COMMIT_TRANSITION_MS)) : 1;
    const revealProgress = transition ? 1 : easeOutCubic(Math.min(1, (performance.now() - startedAt) / SCENE_REVEAL_MS));
    const atmosphereReveal = transition ? 1 : easeOutCubic(Math.min(1, (performance.now() - startedAt - 120) / SCENE_REVEAL_MS));
    const detailReveal = transition ? 1 : easeOutCubic(Math.min(1, (performance.now() - startedAt - 260) / SCENE_REVEAL_MS));
    const revealBloomProgress = transition || quality.name === "reduced-motion" ? 1 : Math.min(1, elapsed / 1.15);
    const revealBloom = Math.sin(revealBloomProgress * Math.PI) * (1 - easeInOutCubic(Math.max(0, revealBloomProgress - 0.18) / 0.82));
    const focusBloom = focusPass.uniforms.focusStrength.value * quality.focusBloomStrength;
    const atmosphereImpulse = Math.min(1, easeOutCubic(Math.min(1, selectionImpulse))) * (quality.name === "cinematic" ? 0.86 : 0.28);
    const selectionWaveDuration = quality.name === "cinematic" ? 1.12 : 0.78;
    const selectionWaveRaw = quality.name === "reduced-motion" ? 1 : Math.max(0, Math.min(1, (now - selectionWaveStartedAt) / 1000 / selectionWaveDuration));
    const selectionWaveProgress = easeOutCubic(selectionWaveRaw);
    const selectionWaveEnvelope = selectionWaveRaw < 1 ? Math.sin(selectionWaveRaw * Math.PI) * (quality.name === "cinematic" ? 0.9 : 0.36) : 0;
    constellationImpulseEnvelope = quality.name === "reduced-motion" ? 0 : Math.max(atmosphereImpulse * 0.54, selectionWaveEnvelope * 0.62);
    const selectionWaveRadius = selectionWaveProgress * (isWholeOrganism ? 76 : isProteinFold ? 44 : 58);
    const selectionWaveWidth = isWholeOrganism ? 18 : isProteinFold ? 12 : 14;
    bloomPass.strength = quality.bloomStrength * (1 + revealBloom * (quality.name === "cinematic" ? 0.18 : 0.07) + selectionImpulse * (quality.name === "cinematic" ? 0.14 : 0.06) + focusArrivalEnvelope * (quality.name === "cinematic" ? 0.1 : 0.035) + focusBloom);
    bloomPass.radius = quality.bloomRadius * (1 + focusBloom * quality.focusBloomRadius + selectionImpulse * (quality.name === "cinematic" ? 0.08 : 0.03) + focusArrivalEnvelope * (quality.name === "cinematic" ? 0.055 : 0.02));
    bloomPass.threshold = Math.max(0.68, quality.bloomThreshold - focusBloom * quality.focusBloomThreshold - selectionImpulse * (quality.name === "cinematic" ? 0.018 : 0.008) - focusArrivalEnvelope * (quality.name === "cinematic" ? 0.012 : 0.004));
    canvas.dataset.bloomStrength = bloomPass.strength.toFixed(3);
    canvas.dataset.bloomRadius = bloomPass.radius.toFixed(3);
    canvas.dataset.bloomThreshold = bloomPass.threshold.toFixed(3);
    canvas.dataset.revealBloom = revealBloom.toFixed(3);
    canvas.dataset.selectionImpulse = selectionImpulse.toFixed(3);
    canvas.dataset.focusDepthStrength = focusPass.uniforms.focusDepthStrength.value.toFixed(3);
    revealDetailOpacity = detailReveal;
    if (introRevealWave) {
      const waveProgress = transition ? 1 : Math.min(1, Math.max(0, elapsed / (quality.name === "cinematic" ? 1.62 : 1.28)));
      const waveFade = 1 - easeInOutCubic(waveProgress);
      const waveBloom = 0.72 + Math.sin(waveProgress * Math.PI) * 0.28;
      introRevealWave.material.opacity = introRevealWave.userData.baseOpacity * waveFade * waveBloom;
      introRevealWave.scale.setScalar(introRevealWave.userData.baseScale * (0.32 + easeOutCubic(waveProgress) * 1.58));
      introRevealWave.rotation.z += 0.0025 * quality.motionScale;
      introRevealWave.visible = waveProgress < 1 && introRevealWave.material.opacity > 0.004;
      if (introRevealWave.userData.warmRing) {
        const warmRing = introRevealWave.userData.warmRing;
        const warmProgress = Math.min(1, Math.max(0, (waveProgress - 0.08) * 1.16));
        const warmFade = Math.sin(warmProgress * Math.PI) * waveFade;
        warmRing.visible = warmFade > 0.01;
        warmRing.material.opacity = warmRing.userData.baseOpacity * warmFade;
        warmRing.scale.setScalar(warmRing.userData.baseScale * (0.28 + easeOutCubic(warmProgress) * 1.26));
        warmRing.rotation.z -= 0.0032 * quality.motionScale;
      }
      for (const spark of introRevealWave.userData.sparks || []) {
        const localProgress = Math.max(0, Math.min(1, (waveProgress - spark.delay) / (1 - spark.delay)));
        const localEase = easeOutCubic(localProgress);
        const sparkFade = Math.sin(localProgress * Math.PI) * waveFade;
        spark.sprite.visible = localProgress > 0 && localProgress < 1 && sparkFade > 0.01;
        spark.sprite.position.set(
          Math.cos(spark.angle + localEase * spark.twist) * spark.distance * localEase,
          Math.sin(spark.angle + localEase * spark.twist) * spark.distance * localEase * spark.squash,
          spark.z + Math.sin(localEase * Math.PI) * spark.lift,
        );
        spark.sprite.material.opacity = spark.baseOpacity * sparkFade * (quality.name === "cinematic" ? 1.16 : 1);
        spark.sprite.scale.setScalar(spark.baseScale * (0.56 + localEase * (quality.name === "cinematic" ? 0.92 : 0.72)));
      }
    }
    pointerDepth.lerp(pointerTarget, isDragging ? 0.08 : 0.045);
    organism.position.x = pointerDepth.x * (isProteinFold ? 1.1 : isWholeOrganism ? 1.6 : 1.3);
    organism.position.y = pointerDepth.y * (isProteinFold ? 0.62 : 0.78);
    const breathStrength = quality.name === "reduced-motion" || isDragging ? 0 : quality.name === "cinematic" ? 0.006 : 0.0025;
    const organismBreath = Math.sin(elapsed * 0.62) * breathStrength * detailReveal;
    const revealLift = transition ? 0 : Math.sin(Math.min(1, elapsed / 1.1) * Math.PI) * (quality.name === "cinematic" ? 0.018 : 0.006);
    organism.scale.setScalar((0.88 + revealProgress * 0.12 + revealLift) * (1 + organismBreath));
    if (depthAnchor) {
      const anchorPulse = 0.86 + Math.sin(elapsed * 0.54) * 0.08 + Math.cos(elapsed * 0.19) * 0.04;
      depthAnchor.group.position.x = pointerDepth.x * -1.15;
      depthAnchor.group.position.y = depthAnchor.baseY + pointerDepth.y * -0.42;
      depthAnchor.cool.material.opacity = depthAnchor.coolBaseOpacity * detailReveal * anchorPulse;
      depthAnchor.warm.material.opacity = depthAnchor.warmBaseOpacity * detailReveal * (0.72 + anchorPulse * 0.28);
      depthAnchor.cool.scale.set(depthAnchor.coolBaseScaleX * (0.96 + anchorPulse * 0.06), depthAnchor.coolBaseScaleY * (0.94 + anchorPulse * 0.07), 1);
      depthAnchor.warm.scale.set(depthAnchor.warmBaseScaleX * (0.94 + anchorPulse * 0.08), depthAnchor.warmBaseScaleY * (0.94 + anchorPulse * 0.06), 1);
      depthAnchor.group.rotation.z = Math.sin(elapsed * 0.08) * 0.035;
    }
    const lightBreath = 1 + Math.sin(elapsed * 0.62 + 0.7) * (quality.name === "cinematic" ? 0.055 : 0.025) * detailReveal;
    const pointerLightStrength = pointerInside ? (quality.name === "cinematic" ? 1 : 0.45) : 0;
    rimLightTarget.copy(rimLight.userData.basePosition);
    rimLightTarget.x += pointerDepth.x * -10 * pointerLightStrength;
    rimLightTarget.y += pointerDepth.y * -5.6 * pointerLightStrength;
    rimLightTarget.z += pointerDepth.x * 2.4 * pointerLightStrength;
    rimLight.position.lerp(rimLightTarget, 0.06);
    warmEdgeLightTarget.copy(warmEdgeLight.userData.basePosition);
    warmEdgeLightTarget.x += pointerDepth.x * 8.2 * pointerLightStrength;
    warmEdgeLightTarget.y += pointerDepth.y * 4.2 * pointerLightStrength;
    warmEdgeLightTarget.z += pointerDepth.y * -2.2 * pointerLightStrength;
    warmEdgeLight.position.lerp(warmEdgeLightTarget, 0.06);
    rimLight.intensity = rimLight.userData.baseIntensity * lightBreath * (1 + Math.abs(pointerDepth.x) * 0.035 * pointerLightStrength);
    warmEdgeLight.intensity = warmEdgeLight.userData.baseIntensity * (1 + (lightBreath - 1) * 0.58 + Math.abs(pointerDepth.y) * 0.025 * pointerLightStrength);
    if (!isDragging && !autoRotationPaused) {
      organism.rotation.y += AUTO_ROTATION_Y_STEP * quality.motionScale;
      organism.rotation.x += Math.sin(elapsed * 0.27) * AUTO_ROTATION_X_DRIFT * quality.motionScale;
    }
    const cameraFocusTarget = lockOnTarget(cellObjectByPath, null, selected, activeSelectedPath, activeVerdict?.path, activeDecision?.path, activeProof?.path, activeNextReviewPath);
    if (cameraFocusTarget && !isDragging) {
      cameraFocusTarget.group.getWorldPosition(cameraFocusPosition);
      cameraFocusWorldPosition.copy(cameraFocusPosition);
      cameraFocusCameraTarget.copy(cameraFocusPosition).multiplyScalar(isWholeOrganism ? 0.16 : isProteinFold ? 0.2 : 0.18);
      cameraFocus.lerp(cameraFocusCameraTarget, 0.045);
    } else if (hovered && !isDragging) {
      hovered.getWorldPosition(hoverFocusPosition);
      hoverFocusCameraTarget.copy(hoverFocusPosition).multiplyScalar(isWholeOrganism ? 0.045 : isProteinFold ? 0.06 : 0.052);
      cameraFocus.lerp(hoverFocusCameraTarget, 0.034);
    } else {
      cameraFocus.lerp(zeroVector, 0.055);
    }
    if (cameraFocusTarget) {
      focusLightTarget.copy(cameraFocusPosition);
      focusLightTarget.z += isProteinFold ? 10 : isWholeOrganism ? 12 : 9;
      focusLightTarget.x += pointerDepth.x * 2.4;
      focusLightTarget.y += pointerDepth.y * 1.4;
      focusLight.position.lerp(focusLightTarget, 0.16);
      focusLightColorTarget.setHex(focusLightColor(cameraFocusTarget.node));
      focusLightColorTarget.lerp(focusPass.uniforms.focusTint.value, 0.58);
      focusLight.color.lerp(focusLightColorTarget, 0.09);
      focusLight.intensity = lerp(focusLight.intensity, focusLight.userData.baseIntensity * detailReveal * (0.82 + Math.sin(elapsed * 1.5) * 0.08), 0.1);
    } else {
      focusLight.intensity = lerp(focusLight.intensity, 0, 0.12);
    }
    const fieldFocus = cameraFocusTarget && !isDragging ? (quality.name === "cinematic" ? 1 : 0.54) : 0;
    constellationFieldFocus = fieldFocus;
    const hoverAtmosphereFocus = !cameraFocusTarget && hovered && !isDragging ? (quality.name === "cinematic" ? 0.34 : 0.18) : 0;
    const focusZoom = cameraFocusTarget && !isDragging
      ? (isWholeOrganism ? 0.965 : isProteinFold ? 0.94 : 0.955)
      : hoverAtmosphereFocus > 0 ? (quality.name === "cinematic" ? 0.988 : 0.995) : 1;
    const atmosphereFocusStrength = Math.max(fieldFocus, hoverAtmosphereFocus);
    const ambientMotionDiscipline = 1 - atmosphereFocusStrength * (quality.name === "cinematic" ? 0.16 : 0.08);
    if (scene.fog) {
      const fogFocusLift = atmosphereFocusStrength * (quality.name === "cinematic" ? 0.1 : 0.04) + selectionWaveEnvelope * (quality.name === "cinematic" ? 0.045 : 0.018);
      scene.fog.density = lerp(scene.fog.density, baseFogDensity * (1 + fogFocusLift), 0.035);
      fogColorTarget.setHex(0x080c11).lerp(focusPass.uniforms.focusTint.value, atmosphereFocusStrength * (quality.name === "cinematic" ? 0.12 : 0.05));
      scene.fog.color.lerp(fogColorTarget, 0.025);
    }
    if (scene.background?.isColor) {
      backgroundColorTarget.copy(baseBackgroundColor).lerp(focusPass.uniforms.focusTint.value, atmosphereFocusStrength * (quality.name === "cinematic" ? 0.034 : 0.014));
      scene.background.lerp(backgroundColorTarget, 0.018);
    }
    const focusFieldSource = cameraFocusTarget ? cameraFocusWorldPosition : hoverAtmosphereFocus > 0 ? hoverFocusPosition : null;
    if (focusFieldSource) {
      focusFieldTarget.set(
        Math.max(-1, Math.min(1, focusFieldSource.x / (isWholeOrganism ? 58 : isProteinFold ? 34 : 42))) * atmosphereFocusStrength * quality.focusFieldParallaxScale,
        Math.max(-1, Math.min(1, focusFieldSource.y / (isWholeOrganism ? 40 : isProteinFold ? 26 : 32))) * atmosphereFocusStrength * quality.focusFieldParallaxScale,
      );
    } else {
      focusFieldTarget.set(0, 0);
    }
    focusFieldOffset.lerp(focusFieldTarget, 0.045);
    const focusMode = cameraFocusTarget && !isDragging ? "selected" : hoverAtmosphereFocus > 0 ? "hover" : "idle";
    const focusPath = cameraFocusTarget?.node?.path || hovered?.userData?.node?.path || "";
    const driftStrength = !isDragging && !autoRotationPaused ? (quality.name === "cinematic" ? 1 : 0.35) : 0;
    cameraDriftTarget.set(
      Math.sin(elapsed * 0.11) * (isWholeOrganism ? 1.25 : isProteinFold ? 0.72 : 0.88) * driftStrength,
      Math.cos(elapsed * 0.09) * (isWholeOrganism ? 0.48 : 0.32) * driftStrength,
      Math.sin(elapsed * 0.075) * cameraDistance * 0.0065 * driftStrength,
    );
    cameraDriftTarget.x += selectionImpulseVector.x * selectionImpulse * (isWholeOrganism ? 1.1 : isProteinFold ? 0.62 : 0.82);
    cameraDriftTarget.y += selectionImpulseVector.y * selectionImpulse * (isWholeOrganism ? 0.52 : isProteinFold ? 0.32 : 0.42);
    cameraDriftTarget.z -= selectionImpulse * cameraDistance * (isProteinFold ? 0.0045 : 0.006);
    cameraDrift.lerp(cameraDriftTarget, 0.035);
    camera.position.x = cameraDrift.x;
    camera.position.y = 4 + cameraDrift.y;
    camera.position.z = lerp(cameraDistance * 1.18, cameraDistance * focusZoom, revealProgress) + cameraDrift.z;
    cameraTarget.set(pointerDepth.x * 1.8 + cameraFocus.x + cameraDrift.x * 0.1, pointerDepth.y * 0.92 + cameraFocus.y + cameraDrift.y * 0.08, cameraFocus.z * 0.18);
    camera.lookAt(cameraTarget);
    const cameraRollTarget = cameraFocusTarget && !isDragging
      ? Math.max(-0.018, Math.min(0.018, -cameraFocus.x * 0.0018 + pointerDepth.x * 0.006)) * fieldFocus
      : hoverAtmosphereFocus > 0 ? Math.max(-0.008, Math.min(0.008, -cameraFocus.x * 0.0012 + pointerDepth.x * 0.004)) * hoverAtmosphereFocus : 0;
    camera.rotation.z = lerp(camera.rotation.z, cameraRollTarget, quality.name === "cinematic" ? 0.045 : 0.026);
    canvas.dataset.fieldFocus = fieldFocus.toFixed(2);
    canvas.dataset.effectState = [
      `quality:${quality.name}`,
      `focus:${focusPass.uniforms.focusStrength.value.toFixed(2)}`,
      `depth:${focusPass.uniforms.focusDepthStrength.value.toFixed(3)}`,
      `field:${fieldFocus.toFixed(2)}`,
      `atmo:${atmosphereFocusStrength.toFixed(2)}`,
      `mode:${focusMode}`,
      `path:${focusPath}`,
      `tint:${focusPass.uniforms.focusTint.value.getHexString()}`,
      `fieldOffset:${focusFieldOffset.x.toFixed(2)},${focusFieldOffset.y.toFixed(2)}`,
      `parallax:${quality.focusFieldParallaxScale.toFixed(2)}`,
      `ripple:${quality.rippleEnabled ? "on" : "off"}`,
      `roll:${camera.rotation.z.toFixed(3)}`,
      `bloom:${bloomPass.strength.toFixed(3)}`,
      `fog:${scene.fog?.density.toFixed(4) || "none"}`,
      `impulse:${selectionImpulse.toFixed(3)}`,
      `atmoImpulse:${atmosphereImpulse.toFixed(3)}`,
      `wave:${selectionWaveProgress.toFixed(2)}`,
      `arrival:${focusArrivalEnvelope.toFixed(3)}`,
    ].join("|");
    if (atmosphere?.stars) {
      atmosphere.stars.rotation.y -= AUTO_ROTATION_Y_STEP * 0.34 * quality.motionScale * ambientMotionDiscipline;
      atmosphere.stars.rotation.x = Math.sin(elapsed * 0.05) * 0.018 * quality.motionScale * ambientMotionDiscipline;
      atmosphere.stars.position.x = pointerDepth.x * -3.4 + focusFieldOffset.x * -2.2;
      atmosphere.stars.position.y = pointerDepth.y * -1.4 + focusFieldOffset.y * -1.1;
      atmosphere.stars.material.uniforms.uTime.value = elapsed;
      atmosphere.stars.material.uniforms.uOpacity.value = atmosphere.stars.userData.baseOpacity * atmosphereReveal * (1 - atmosphereFocusStrength * 0.16 + atmosphereImpulse * 0.08);
      atmosphere.stars.material.uniforms.uFocusPoint.value.copy(focusPass.uniforms.focusPoint.value);
      atmosphere.stars.material.uniforms.uFocusStrength.value = atmosphereFocusStrength * focusPass.uniforms.focusStrength.value;
      atmosphere.stars.material.uniforms.uPointerPoint.value.copy(focusPass.uniforms.pointerPoint.value);
      atmosphere.stars.material.uniforms.uPointerStrength.value = focusPass.uniforms.pointerStrength.value * (quality.name === "cinematic" ? 0.42 : 0.22);
    }
    if (atmosphere?.field) {
      atmosphere.field.rotation.z = Math.sin(elapsed * 0.06) * 0.018 * quality.motionScale * ambientMotionDiscipline;
      atmosphere.field.rotation.y = Math.sin(elapsed * 0.04) * 0.025 * quality.motionScale * ambientMotionDiscipline;
      atmosphere.field.position.x = Math.sin(elapsed * 0.05) * 3.2 + pointerDepth.x * -9.5 + focusFieldOffset.x * -4.6 + selectionImpulseVector.x * selectionWaveEnvelope * (quality.name === "cinematic" ? -2.2 : -0.8);
      atmosphere.field.position.y = -2 + pointerDepth.y * -4.6 + focusFieldOffset.y * -2.2 + selectionImpulseVector.y * selectionWaveEnvelope * (quality.name === "cinematic" ? -1.1 : -0.42);
      const fieldBreath = 1 + Math.sin(elapsed * 0.18) * 0.008 * quality.motionScale + atmosphereFocusStrength * 0.012 + pointerLightStrength * 0.004 + selectionWaveEnvelope * (quality.name === "cinematic" ? 0.012 : 0.004);
      atmosphere.field.scale.set(fieldBreath, fieldBreath, 1);
      for (const item of atmosphere.field.userData.materials || []) {
        const fieldPresence = 1 - fieldFocus * 0.16 + hoverAtmosphereFocus * 0.1 + pointerLightStrength * 0.035 + atmosphereImpulse * 0.08 + selectionWaveEnvelope * 0.045;
        atmosphereTintTarget.copy(item.baseColor).lerp(focusPass.uniforms.focusTint.value, atmosphereFocusStrength * item.tintWeight);
        item.material.color.lerp(atmosphereTintTarget, 0.035);
        item.material.opacity = item.baseOpacity * atmosphereReveal * fieldPresence;
        if (item.baseSize && item.material.size) {
          item.material.size = item.baseSize * (1 + atmosphereFocusStrength * 0.08 + pointerLightStrength * 0.035 + selectionWaveEnvelope * 0.035);
        }
      }
      for (const sweep of atmosphere.field.userData.sweeps || []) {
        sweep.sweep.rotation.z += sweep.speed * quality.motionScale * (1 + selectionWaveEnvelope * 0.18);
        sweep.material.opacity = sweep.baseOpacity * atmosphereReveal * (1 + fieldFocus * 0.22 + atmosphereImpulse * 0.18 + selectionWaveEnvelope * 0.18) * (0.72 + Math.sin(elapsed * 0.42 + sweep.phase) * 0.28);
      }
      for (const foreground of atmosphere.field.userData.foregroundArcs || []) {
        foreground.arc.rotation.z += foreground.speed * quality.motionScale * (1 + selectionWaveEnvelope * 0.14);
        foreground.arc.position.x = foreground.baseX + pointerDepth.x * -2.8 + Math.sin(elapsed * 0.18 + foreground.phase) * foreground.drift + selectionImpulseVector.x * selectionWaveEnvelope * -0.9;
        foreground.arc.position.y = foreground.baseY + pointerDepth.y * -1.1 + Math.cos(elapsed * 0.14 + foreground.phase) * foreground.drift * 0.32 + selectionImpulseVector.y * selectionWaveEnvelope * -0.42;
        foreground.material.opacity = foreground.baseOpacity * atmosphereReveal * (1 + fieldFocus * 0.34 + atmosphereImpulse * 0.22 + selectionWaveEnvelope * 0.16) * (0.7 + Math.sin(elapsed * 0.36 + foreground.phase) * 0.22);
      }
      for (const runner of atmosphere.field.userData.runners || []) {
        const progress = (elapsed * runner.speed + runner.phase) % 1;
        const angle = runner.angleOffset + progress * Math.PI * 2;
        const position = depthFieldPoint(angle, runner.radius, runner.yScale, runner.zOffset, runner.ring);
        const pulse = Math.sin(progress * Math.PI);
        runner.sprite.position.set(
          position.x + pointerDepth.x * -1.4 + focusFieldOffset.x * -0.9 + selectionImpulseVector.x * selectionWaveEnvelope * -0.38,
          position.y + pointerDepth.y * -0.6 + focusFieldOffset.y * -0.42 + selectionImpulseVector.y * selectionWaveEnvelope * -0.18,
          position.z + selectionWaveEnvelope * (0.34 + runner.ring * 0.08),
        );
        runner.sprite.material.opacity = runner.baseOpacity * atmosphereReveal * (1 + fieldFocus * 0.18 + atmosphereImpulse * 0.16 + selectionWaveEnvelope * 0.18) * (0.18 + pulse * 0.82);
        runner.sprite.scale.setScalar(runner.baseScale * (0.72 + pulse * 0.62 + atmosphereImpulse * 0.04 + selectionWaveEnvelope * 0.035));
      }
    }
    if (atmosphere?.nebula) {
      atmosphere.nebula.rotation.z = Math.sin(elapsed * 0.025) * 0.025 * quality.motionScale * ambientMotionDiscipline;
      atmosphere.nebula.position.x = pointerDepth.x * -7.5 + focusFieldOffset.x * -3.8;
      atmosphere.nebula.position.y = pointerDepth.y * -3.2 + focusFieldOffset.y * -1.8;
      atmosphereTintTarget.copy(atmosphere.nebula.userData.baseColor).lerp(focusPass.uniforms.focusTint.value, atmosphereFocusStrength * 0.58);
      atmosphere.nebula.material.color.lerp(atmosphereTintTarget, 0.035);
      atmosphere.nebula.material.opacity = atmosphere.nebula.userData.baseOpacity * atmosphereReveal * (1 + atmosphereFocusStrength * 0.18 + atmosphereImpulse * 0.12);
    }
    if (atmosphere?.lightShafts) {
      atmosphere.lightShafts.rotation.z = Math.sin(elapsed * 0.034) * 0.018 * quality.motionScale * ambientMotionDiscipline;
      atmosphere.lightShafts.position.x = pointerDepth.x * -5.8 + focusFieldOffset.x * -3.2;
      atmosphere.lightShafts.position.y = 2 + pointerDepth.y * -2.4 + focusFieldOffset.y * -1.4;
      for (const shaft of atmosphere.lightShafts.userData.shafts || []) {
        const pulse = 0.76 + Math.sin(elapsed * shaft.speed + shaft.phase) * 0.18 + Math.sin(elapsed * shaft.speed * 0.37 + shaft.phase) * 0.06;
        shaft.sprite.position.x = shaft.x + Math.sin(elapsed * shaft.speed * 0.32 + shaft.phase) * shaft.drift;
        shaft.sprite.position.y = shaft.y + Math.cos(elapsed * shaft.speed * 0.24 + shaft.phase) * shaft.drift * 0.35;
        atmosphereTintTarget.copy(shaft.baseColor).lerp(focusPass.uniforms.focusTint.value, atmosphereFocusStrength * 0.5);
        shaft.material.color.lerp(atmosphereTintTarget, 0.025);
        shaft.material.opacity = shaft.baseOpacity * atmosphereReveal * (1 + atmosphereFocusStrength * 0.1 + atmosphereImpulse * 0.16) * Math.max(0, pulse);
      }
    }
    if (atmosphere?.haze) {
      atmosphereTintTarget.copy(atmosphere.haze.userData.baseColor).lerp(focusPass.uniforms.focusTint.value, atmosphereFocusStrength * 0.5);
      atmosphere.haze.material.color.lerp(atmosphereTintTarget, 0.02);
      atmosphere.haze.material.opacity = atmosphere.haze.userData.baseOpacity * atmosphereReveal * (1 + atmosphereFocusStrength * 0.12 + atmosphereImpulse * 0.08);
    }
    if (atmosphere?.focalMist) {
      atmosphere.focalMist.rotation.z = Math.sin(elapsed * 0.038) * 0.018 * quality.motionScale * ambientMotionDiscipline;
      atmosphere.focalMist.position.x = pointerDepth.x * -4.4 + cameraFocus.x * -0.04 + focusFieldOffset.x * -2.4;
      atmosphere.focalMist.position.y = pointerDepth.y * -1.8 + cameraFocus.y * -0.035 + focusFieldOffset.y * -1.1;
      for (const mist of atmosphere.focalMist.userData.mist || []) {
        const breath = 0.68 + Math.sin(elapsed * mist.speed + mist.phase) * 0.18 + Math.cos(elapsed * mist.speed * 0.41 + mist.phase) * 0.08;
        mist.sprite.position.x = mist.baseX + Math.sin(elapsed * mist.speed * 0.2 + mist.phase) * mist.drift + pointerDepth.x * mist.parallaxX + cameraFocus.x * mist.focusParallax;
        mist.sprite.position.y = mist.baseY + Math.cos(elapsed * mist.speed * 0.16 + mist.phase) * mist.drift * 0.34 + pointerDepth.y * mist.parallaxY + cameraFocus.y * mist.focusParallax * 0.72;
        atmosphereTintTarget.copy(mist.baseColor).lerp(focusPass.uniforms.focusTint.value, atmosphereFocusStrength * 0.56);
        mist.sprite.material.color.lerp(atmosphereTintTarget, 0.035);
        mist.sprite.material.opacity = mist.baseOpacity * atmosphereReveal * mist.depthPresence * (1 + atmosphereFocusStrength * 0.24 + pointerLightStrength * mist.depthBloom * 0.16 + atmosphereImpulse * mist.depthBloom * 0.18) * Math.max(0, breath);
        mist.sprite.scale.set(mist.baseScaleX * mist.depthScale * (0.96 + breath * 0.08 + pointerLightStrength * mist.depthBloom * 0.025), mist.baseScaleY * mist.depthScale * (0.96 + breath * 0.06 + pointerLightStrength * mist.depthBloom * 0.018), 1);
      }
    }
    if (atmosphere?.motes) {
      atmosphere.motes.position.x = pointerDepth.x * -5.2 + focusFieldOffset.x * -2.6;
      atmosphere.motes.position.y = pointerDepth.y * -2.8 + focusFieldOffset.y * -1.4;
      for (const mote of atmosphere.motes.userData.motes || []) {
        const pulse = 0.56 + Math.sin(elapsed * mote.speed + mote.phase) * 0.22 + Math.sin(elapsed * mote.speed * 0.37 + mote.phase * 1.7) * 0.12;
        const depthBloom = 1 + pointerLightStrength * mote.depthWeight * 0.2 + atmosphereFocusStrength * mote.depthWeight * 0.18 + atmosphereImpulse * mote.depthWeight * 0.22;
        mote.sprite.position.x = mote.x + Math.sin(elapsed * mote.speed + mote.phase) * mote.drift + pointerDepth.x * mote.parallaxX;
        mote.sprite.position.y = mote.y + Math.cos(elapsed * mote.speed * 0.82 + mote.phase) * mote.drift * 0.54 + pointerDepth.y * mote.parallaxY;
        mote.sprite.position.z = mote.z + Math.sin(elapsed * mote.speed * 0.43 + mote.phase) * (1.4 + mote.depthWeight * 0.8);
        mote.sprite.material.opacity = mote.baseOpacity * mote.depthPresence * atmosphereReveal * Math.max(0, pulse) * depthBloom;
        mote.sprite.scale.setScalar(mote.baseScale * mote.depthScale * (0.82 + pulse * 0.34 + pointerLightStrength * mote.depthWeight * 0.08 + atmosphereImpulse * mote.depthWeight * 0.06));
      }
    }
    if (atmosphere?.aurora) {
      atmosphere.aurora.rotation.z = Math.sin(elapsed * 0.045) * 0.02 * quality.motionScale * ambientMotionDiscipline;
      atmosphere.aurora.position.x = pointerDepth.x * -6.8 + focusFieldOffset.x * -3.4;
      atmosphere.aurora.position.y = pointerDepth.y * -2.6 + focusFieldOffset.y * -1.6;
      for (const ribbon of atmosphere.aurora.userData.ribbons || []) {
        ribbon.material.opacity = ribbon.baseOpacity * atmosphereReveal * (0.8 + Math.sin(elapsed * ribbon.speed + ribbon.phase) * 0.2 + atmosphereImpulse * 0.14);
      }
      for (const spark of atmosphere.aurora.userData.sparks || []) {
        const t = (elapsed * spark.speed + spark.phase) % 1;
        const pulse = Math.sin(t * Math.PI);
        spark.sprite.position.copy(spark.curve.getPointAt(t, curveSamplePosition));
        spark.sprite.material.opacity = spark.baseOpacity * atmosphereReveal * (0.32 + pulse * 0.68);
        spark.sprite.scale.setScalar(spark.baseScale * (0.82 + pulse * 0.34));
      }
    }
    if (ambientCompanions) {
      ambientCompanions.rotation.y -= AUTO_ROTATION_Y_STEP * 0.42 * quality.motionScale * ambientMotionDiscipline;
      ambientCompanions.rotation.z = Math.sin(elapsed * 0.12) * 0.025 * quality.motionScale * ambientMotionDiscipline;
    }
    if (cellularMatrix) {
      cellularMatrix.rotation.y = Math.sin(elapsed * 0.18) * 0.035;
      for (const item of cellularMatrix.userData.cells || []) {
        const matrixFocusOrigin = cameraFocusTarget ? cameraFocusWorldPosition : hovered && !isDragging ? hoverFocusPosition : null;
        const matrixFocusDistance = matrixFocusOrigin ? item.group.getWorldPosition(clusterWorldPosition).distanceTo(matrixFocusOrigin) : Infinity;
        const matrixSelectedFocus = cameraFocusTarget ? Math.max(0, 1 - matrixFocusDistance / item.focusRadius) * fieldFocus : 0;
        const matrixHoverFocus = !cameraFocusTarget && hovered && !isDragging ? Math.max(0, 1 - matrixFocusDistance / (item.focusRadius * 0.74)) * hoverAtmosphereFocus : 0;
        const matrixFocus = Math.max(matrixSelectedFocus, matrixHoverFocus);
        const matrixWave = cameraFocusTarget && selectionWaveEnvelope > 0.001
          ? Math.pow(Math.max(0, 1 - Math.abs(matrixFocusDistance - selectionWaveRadius) / selectionWaveWidth), 1.45) * selectionWaveEnvelope
          : 0;
        item.group.rotation.z = elapsed * item.speed * quality.motionScale * (1 + matrixFocus * 0.38 + matrixWave * 0.18) + item.phase;
        item.group.rotation.y = Math.sin(elapsed * 0.42 + item.phase) * (0.18 + matrixFocus * 0.06 + matrixWave * 0.025) * quality.motionScale;
        item.group.scale.setScalar(1 + matrixFocus * (quality.name === "cinematic" ? 0.12 : 0.06) + matrixWave * (quality.name === "cinematic" ? 0.08 : 0.035));
        matrixTintTarget.copy(item.baseColor).lerp(focusPass.uniforms.focusTint.value, Math.min(0.82, matrixFocus * 0.62 + matrixWave * 0.34));
        item.pointMaterial.color.lerp(matrixTintTarget, 0.08);
        item.lineMaterial.opacity = item.baseLineOpacity * detailReveal * (0.74 + Math.sin(elapsed * 0.9 + item.phase) * 0.18 + matrixFocus * 0.42 + matrixWave * 0.42);
        item.pointMaterial.opacity = item.basePointOpacity * detailReveal * (0.78 + Math.cos(elapsed * 1.1 + item.phase) * 0.16 + matrixFocus * 0.55 + matrixWave * 0.62);
      }
    }
    if (clusterConstellationWeb) {
      for (const layer of clusterConstellationWeb.userData.layers || []) {
        const pulse = 0.78 + Math.sin(elapsed * layer.speed + layer.phase) * 0.18 + Math.cos(elapsed * layer.speed * 0.47 + layer.phase) * 0.04;
        const webFocusOrigin = cameraFocusTarget ? cameraFocusWorldPosition : hovered && !isDragging ? hoverFocusPosition : null;
        const webFocusDistance = webFocusOrigin ? layer.center.distanceTo(webFocusOrigin) : Infinity;
        const webSelectedFocus = cameraFocusTarget ? Math.max(0, 1 - webFocusDistance / layer.focusRadius) * fieldFocus : 0;
        const webHoverFocus = !cameraFocusTarget && hovered && !isDragging ? Math.max(0, 1 - webFocusDistance / (layer.focusRadius * 0.78)) * hoverAtmosphereFocus : 0;
        const webFocus = Math.max(webSelectedFocus, webHoverFocus * 0.72);
        const webWave = cameraFocusTarget && selectionWaveEnvelope > 0.001
          ? Math.pow(Math.max(0, 1 - Math.abs(webFocusDistance - selectionWaveRadius) / selectionWaveWidth), 1.45) * selectionWaveEnvelope
          : 0;
        layer.tintTarget.copy(layer.baseColor).lerp(focusPass.uniforms.focusTint.value, Math.min(0.86, webFocus * 0.62 + webWave * 0.38));
        layer.pointMaterial.color.lerp(layer.tintTarget, 0.08);
        layer.lineMaterial.opacity = layer.baseLineOpacity * detailReveal * pulse * (1 + webFocus * 0.55 + webWave * 0.7);
        layer.pointMaterial.opacity = layer.basePointOpacity * detailReveal * (0.82 + pulse * 0.18 + webFocus * 0.48 + webWave * 0.65);
        layer.pointMaterial.size = layer.basePointSize * (1 + webFocus * (quality.name === "cinematic" ? 0.16 : 0.08) + webWave * (quality.name === "cinematic" ? 0.16 : 0.07));
      }
    }
    for (const label of labelObjects) {
      if (!label.userData.basePositionCaptured) {
        label.userData.baseZ = label.position.z;
        label.userData.basePositionCaptured = true;
      }
      label.quaternion.copy(camera.quaternion);
      const drift = Math.sin(elapsed * 0.8 + label.userData.phase) * 0.04;
      label.getWorldPosition(labelWorldPosition);
      const focusOrigin = cameraFocusTarget ? cameraFocusWorldPosition : hovered && !isDragging ? hoverFocusPosition : null;
      const focusDistance = focusOrigin ? labelWorldPosition.distanceTo(focusOrigin) : 0;
      const focusRadius = isProteinFold ? 38 : isWholeOrganism ? 58 : 46;
      const selectedFocusLift = cameraFocusTarget ? Math.max(0, 1 - focusDistance / focusRadius) : 0;
      const hoverFocusLift = !cameraFocusTarget && hovered && !isDragging ? Math.max(0, 1 - focusDistance / (focusRadius * 0.78)) : 0;
      const focusLift = Math.max(selectedFocusLift, hoverFocusLift * 0.62);
      const contextFade = cameraFocusTarget ? 0.44 + selectedFocusLift * 0.56 : 0.88 + hoverFocusLift * 0.14;
      const labelDepthLift = selectedFocusLift * fieldFocus + hoverFocusLift * hoverAtmosphereFocus;
      const labelClarity = Math.min(1, labelDepthLift * (cameraFocusTarget ? 1 : 0.72));
      labelTintTarget.copy(label.userData.baseColor).lerp(focusPass.uniforms.focusTint.value, labelDepthLift * 0.28);
      label.material.color.lerp(labelTintTarget, 0.08);
      label.material.opacity = Math.min(0.94, Math.max(0.08, (label.userData.opacity + drift + hoverFocusLift * 0.035) * detailReveal * contextFade * (1 + labelClarity * 0.12)));
      label.position.z = label.userData.baseZ + labelDepthLift * (isProteinFold ? 1.6 : isWholeOrganism ? 2.2 : 1.8);
      label.renderOrder = labelClarity > 0.08 ? 6 : 2;
      label.scale.set(label.userData.baseScaleX * (1 + focusLift * (cameraFocusTarget ? 0.088 : 0.052)), label.userData.baseScaleY * (1 + focusLift * (cameraFocusTarget ? 0.088 : 0.052)), 1);
    }
    for (const item of clusterLightObjects) {
      const breath = 0.84 + Math.sin(elapsed * item.speed + item.phase) * 0.16;
      const drift = Math.sin(elapsed * item.driftSpeed + item.phase) * item.drift;
      item.sprite.getWorldPosition(clusterWorldPosition);
      const clusterFocusOrigin = cameraFocusTarget ? cameraFocusWorldPosition : hovered && !isDragging ? hoverFocusPosition : null;
      const clusterFocusDistance = clusterFocusOrigin ? clusterWorldPosition.distanceTo(clusterFocusOrigin) : Infinity;
      const clusterFocusRadius = item.focusRadius || (isProteinFold ? 34 : isWholeOrganism ? 52 : 38);
      const clusterSelectedFocus = cameraFocusTarget ? Math.max(0, 1 - clusterFocusDistance / clusterFocusRadius) * fieldFocus : 0;
      const clusterHoverFocus = !cameraFocusTarget && hovered && !isDragging ? Math.max(0, 1 - clusterFocusDistance / clusterFocusRadius) * hoverAtmosphereFocus : 0;
      const clusterFocus = Math.max(clusterSelectedFocus, clusterHoverFocus);
      const clusterMotionFocus = Math.max(clusterSelectedFocus, clusterHoverFocus * 0.46);
      const clusterLens = 1 + clusterMotionFocus * (quality.name === "cinematic" ? 0.18 : 0.08);
      const clusterGlowLift = 1 + clusterFocus * (quality.name === "cinematic" ? 0.72 : 0.34);
      clusterTintTarget.copy(item.baseColor).lerp(focusPass.uniforms.focusTint.value, clusterFocus * 0.52);
      item.sprite.material.color.lerp(clusterTintTarget, 0.045);
      item.sprite.material.opacity = item.baseOpacity * breath * detailReveal * clusterGlowLift;
      item.sprite.scale.set(item.baseScaleX * (1 + breath * 0.035) * clusterLens, item.baseScaleY * (1 + breath * 0.035) * clusterLens, 1);
      item.sprite.position.z = item.baseZ + drift;
      if (item.corona) {
        clusterTintTarget.copy(item.coronaBaseColor).lerp(focusPass.uniforms.focusTint.value, clusterFocus * 0.58);
        item.corona.material.color.lerp(clusterTintTarget, 0.045);
        item.corona.material.opacity = item.coronaBaseOpacity * (0.74 + breath * 0.26) * detailReveal * (1 + clusterFocus * 0.9);
        item.corona.rotation.z += item.coronaRotationSpeed * quality.motionScale * (1 + clusterMotionFocus * 0.72);
        item.corona.scale.set(item.coronaBaseScaleX * (1 + breath * 0.018) * clusterLens, item.coronaBaseScaleY * (1 + breath * 0.018) * clusterLens, 1);
      }
      if (item.veil) {
        clusterTintTarget.copy(item.veilBaseColor).lerp(focusPass.uniforms.focusTint.value, clusterFocus * 0.44);
        item.veil.material.color.lerp(clusterTintTarget, 0.04);
        item.veil.material.opacity = item.veilBaseOpacity * (0.78 + breath * 0.22) * detailReveal * (1 + clusterFocus * 0.56);
        item.veil.rotation.z += item.veilRotationSpeed * quality.motionScale * (1 + clusterMotionFocus * 0.45);
        item.veil.scale.set(item.veilBaseScaleX * (1 + breath * 0.025) * clusterLens, item.veilBaseScaleY * (1 + breath * 0.025) * clusterLens, 1);
      }
      if (item.ring) {
        item.ring.rotation.z += item.rotationSpeed * quality.motionScale * (1 + clusterMotionFocus * 0.62);
        clusterTintTarget.copy(item.ringBaseColor).lerp(focusPass.uniforms.focusTint.value, clusterFocus * 0.6);
        item.ring.material.color.lerp(clusterTintTarget, 0.045);
        item.ring.material.opacity = item.ringBaseOpacity * (0.74 + breath * 0.26) * detailReveal * (1 + clusterFocus * 0.86);
      }
      if (item.sweep) {
        item.sweep.rotation.z += item.sweepRotationSpeed * quality.motionScale * (1 + clusterMotionFocus * 0.9);
        clusterTintTarget.copy(item.sweepBaseColor).lerp(focusPass.uniforms.focusTint.value, clusterFocus * 0.64);
        item.sweepMaterial.color.lerp(clusterTintTarget, 0.045);
        item.sweepMaterial.opacity = item.sweepBaseOpacity * (0.64 + breath * 0.36) * detailReveal * (1 + clusterFocus * 1.15);
      }
      for (const contour of item.contours || []) {
        contour.line.rotation.z += contour.rotationSpeed * quality.motionScale * (1 + clusterMotionFocus * 0.74);
        contour.line.rotation.x = contour.baseRotationX + Math.sin(elapsed * contour.driftSpeed + contour.phase) * (0.035 + clusterMotionFocus * 0.024) * quality.motionScale;
        clusterTintTarget.copy(contour.baseColor).lerp(focusPass.uniforms.focusTint.value, clusterFocus * 0.62);
        contour.material.color.lerp(clusterTintTarget, 0.045);
        contour.material.opacity = contour.baseOpacity * (0.68 + breath * 0.24 + Math.sin(elapsed * contour.pulseSpeed + contour.phase) * (0.08 + clusterFocus * 0.06)) * detailReveal * (1 + clusterFocus * 1.25);
        contour.line.scale.set(contour.baseScaleX * (0.98 + breath * 0.018 + clusterMotionFocus * 0.045), contour.baseScaleY * (0.98 + breath * 0.014 + clusterMotionFocus * 0.036), 1);
      }
      for (const spark of item.surfaceSparks || []) {
        const angle = elapsed * spark.speed * quality.motionScale + spark.phase;
        const depth = Math.sin(angle * 0.7 + spark.phase);
        spark.sprite.position.set(
          spark.center.x + Math.cos(angle) * spark.orbitX,
          spark.center.y + Math.sin(angle) * spark.orbitY,
          spark.center.z + depth * spark.orbitZ,
        );
        const sparkle = 0.52 + Math.sin(elapsed * 1.7 + spark.phase) * 0.22 + Math.max(0, depth) * 0.26;
        clusterTintTarget.copy(spark.baseColor).lerp(focusPass.uniforms.focusTint.value, clusterFocus * 0.64);
        spark.sprite.material.color.lerp(clusterTintTarget, 0.045);
        spark.sprite.material.opacity = spark.baseOpacity * sparkle * detailReveal * (1 + clusterFocus * 0.9);
        spark.sprite.scale.setScalar(spark.baseScale * (0.78 + sparkle * 0.34 + clusterMotionFocus * 0.18));
      }
    }
    for (const current of clusterCurrentObjects) {
      const pulse = 0.78 + Math.sin(elapsed * current.speed + current.phase) * 0.22;
      if (current.tube.material.uniforms?.uTime) {
        current.tube.material.uniforms.uTime.value = elapsed;
      }
      const currentFocusDistance = cameraFocusTarget && selectionWaveEnvelope > 0.001 && current.waveAnchor
        ? current.tube.localToWorld(currentWavePosition.copy(current.waveAnchor)).distanceTo(cameraFocusWorldPosition)
        : Infinity;
      const currentWave = Math.pow(Math.max(0, 1 - Math.abs(currentFocusDistance - selectionWaveRadius) / selectionWaveWidth), 1.45) * selectionWaveEnvelope;
      const currentFocusLift = 1 + fieldFocus * (quality.name === "cinematic" ? 0.28 : 0.12);
      currentTintTarget.copy(current.baseColor).lerp(focusPass.uniforms.focusTint.value, Math.min(0.8, fieldFocus * 0.48 + currentWave * 0.36));
      setEnergyTubeColor(current.tube.material, currentTintTarget);
      current.line.material.color.lerp(currentTintTarget, 0.06);
      setEnergyTubeOpacity(current.tube.material, current.baseTubeOpacity * pulse * detailReveal * currentFocusLift * (1 + currentWave * 0.75));
      current.line.material.opacity = current.baseLineOpacity * (0.68 + pulse * 0.32 + currentWave * 0.46) * detailReveal * currentFocusLift;
      for (const bead of current.beads) {
        const t = (elapsed * bead.speed * (1 + fieldFocus * 0.08 + currentWave * 0.12) + bead.phase) % 1;
        const beadPulse = Math.sin(t * Math.PI);
        bead.sprite.position.copy(current.curve.getPointAt(t, curveSamplePosition));
        bead.sprite.material.color.lerp(currentTintTarget, 0.06);
        bead.sprite.material.opacity = bead.baseOpacity * (0.3 + beadPulse * 0.7 + currentWave * 0.42) * detailReveal * currentFocusLift;
        bead.sprite.scale.setScalar(bead.baseScale * (0.74 + beadPulse * (0.5 + fieldFocus * 0.08) + currentWave * 0.12));
      }
    }
    for (const item of lineObjects) {
      const edgeFocus = item.focusWeight * fieldFocus;
      const edgeFocusDistance = cameraFocusTarget && selectionWaveEnvelope > 0.001 && item.waveAnchor
        ? item.line.localToWorld(edgeWavePosition.copy(item.waveAnchor)).distanceTo(cameraFocusWorldPosition)
        : Infinity;
      const edgeWave = Math.pow(Math.max(0, 1 - Math.abs(edgeFocusDistance - selectionWaveRadius) / selectionWaveWidth), 1.45) * selectionWaveEnvelope;
      const edgePulse = 1 + Math.sin(elapsed * item.pulseSpeed * (1 + edgeFocus * 0.18) + item.phase) * (item.pulseStrength + edgeFocus * 0.055);
      edgeTintTarget.copy(item.targetColor).lerp(focusPass.uniforms.focusTint.value, Math.min(0.78, edgeFocus * 0.5 + edgeWave * 0.34));
      item.line.material.color.lerp(edgeTintTarget, 0.08);
      item.line.material.opacity = Math.min(1, item.targetLineOpacity * edgePulse * (1 + edgeFocus * 0.18 + edgeWave * 0.52));
      if (item.glow) {
        if (item.glow.material.uniforms?.uTime) {
          item.glow.material.uniforms.uTime.value = elapsed;
        }
        setEnergyTubeColor(item.glow.material, edgeTintTarget);
        setEnergyTubeOpacity(item.glow.material, Math.min(0.78, item.targetGlowOpacity * (0.82 + edgePulse * 0.18 + edgeFocus * 0.22 + edgeWave * 0.42)));
      }
      for (const flow of item.flows || []) {
        flow.sprite.material.color.lerp(edgeTintTarget, 0.08);
        flow.wake?.material.color.lerp(edgeTintTarget, 0.08);
        flow.waveWeight = edgeWave;
      }
    }
    for (const leader of labelLeaderObjects) {
      const leaderFocusOrigin = cameraFocusTarget ? cameraFocusWorldPosition : hovered && !isDragging ? hoverFocusPosition : null;
      const leaderFocusDistance = leaderFocusOrigin && leader.userData.midpoint ? leader.userData.midpoint.distanceTo(leaderFocusOrigin) : 0;
      const leaderFocusRadius = isProteinFold ? 40 : isWholeOrganism ? 60 : 48;
      const leaderSelectedFocus = cameraFocusTarget ? Math.max(0, 1 - leaderFocusDistance / leaderFocusRadius) * fieldFocus : 0;
      const leaderHoverFocus = !cameraFocusTarget && hovered && !isDragging ? Math.max(0, 1 - leaderFocusDistance / (leaderFocusRadius * 0.78)) * hoverAtmosphereFocus : 0;
      const leaderFocus = Math.max(leaderSelectedFocus, leaderHoverFocus * 0.72);
      const leaderPulse = 0.86 + Math.sin(elapsed * 0.6 + leader.userData.phase) * (0.08 + leaderFocus * 0.06);
      leaderTintTarget.copy(leader.userData.baseColor).lerp(focusPass.uniforms.focusTint.value, leaderFocus * 0.55);
      leader.material.color?.lerp?.(leaderTintTarget, 0.08);
      leader.material.opacity = leader.userData.baseOpacity * detailReveal * leaderPulse * (cameraFocusTarget ? 0.48 + leaderFocus * 0.72 : 0.86 + leaderFocus * 0.34);
      leader.material.depthTest = leaderFocus < 0.18;
      leader.renderOrder = leaderFocus >= 0.18 ? 5 : 0;
      leader.scale.setScalar(1 + leaderFocus * 0.028);
    }
    for (const material of organicMaterials) {
      material.uniforms.uTime.value = elapsed;
    }
    for (const item of cellObjects) {
      if (item.material.userData.cellRimShader?.uniforms?.uCellRimTime) {
        item.material.userData.cellRimShader.uniforms.uCellRimTime.value = elapsed;
      }
    }
    for (const flow of flowObjects) {
      const focusLift = flow.focusWeight || 0;
      const waveLift = flow.waveWeight || 0;
      const t = (elapsed * flow.speed * (1 + focusLift * fieldFocus * 0.2 + waveLift * 0.12) + flow.phase) % 1;
      const pulse = Math.sin(t * Math.PI);
      flow.sprite.position.copy(flow.curve.getPointAt(t, curveSamplePosition));
      flow.sprite.material.opacity = flow.targetOpacity * detailReveal * (0.36 + pulse * 0.64 + focusLift * fieldFocus * 0.18 + waveLift * 0.42);
      flow.sprite.scale.setScalar(flow.baseScale * (0.82 + pulse * 0.42 + focusLift * fieldFocus * 0.12 + waveLift * 0.14));
      if (flow.wake) {
        const wakeT = (t - flow.wakeLag + 1) % 1;
        const wakePulse = Math.sin(wakeT * Math.PI);
        flow.wake.position.copy(flow.curve.getPointAt(wakeT, curveWakePosition));
        flow.wake.material.opacity = flow.targetOpacity * flow.wakeOpacity * detailReveal * (0.24 + wakePulse * 0.56 + focusLift * fieldFocus * 0.14 + waveLift * 0.3);
        flow.wake.scale.setScalar(flow.baseScale * flow.wakeScale * (0.84 + wakePulse * 0.28 + focusLift * fieldFocus * 0.08 + waveLift * 0.1));
      }
    }
    for (const ripple of rippleObjects) {
      const wave = (elapsed * ripple.speed + ripple.phase) % 1;
      if (ripple.direction === "reduction") {
        const fade = Math.sin(wave * Math.PI);
        ripple.sprite.material.opacity = ripple.targetOpacity * detailReveal * fade * fade;
        ripple.sprite.scale.setScalar(ripple.baseScale * (1.12 - wave * 0.68));
      } else {
        const fade = 1 - wave;
        ripple.sprite.material.opacity = ripple.targetOpacity * detailReveal * fade * fade;
        ripple.sprite.scale.setScalar(ripple.baseScale * (0.56 + wave * 1.04));
      }
    }
    updateSelectionBurst(performance.now(), detailReveal);
    const selectedFocusPath = activeSelectedPath || selected?.userData?.node?.path || null;
    if (selectionConstellationPath !== selectedFocusPath) {
      selectionConstellationPath = selectedFocusPath;
      layoutSelectionConstellation(selectedFocusPath);
      if (selectedFocusPath && quality.name !== "reduced-motion") {
        focusArrivalStartedAt = now;
      }
    }
    updateSelectionConstellation(elapsed, detailReveal);

    if (passiveCells && passiveTransitionItems.length && transitionProgress < 1) {
      updatePassiveCellTransition(transitionProgress);
    }
    if (passiveCells) {
      passiveCells.material.opacity = revealProgress;
    }

    let hit = null;
    if (pointerInside) {
      raycaster.setFromCamera(pointer, camera);
      hit = raycaster.intersectObjects(raycastTargets, false)[0]?.object || null;
    }
    hovered = hit;
    const nextHoverPath = hovered?.userData?.node?.path || null;
    if (nextHoverPath !== activeHoverPath) {
      activeHoverPath = nextHoverPath;
      updateLineHighlight();
    }
    if (hit) {
      lastTooltipNode = hit.userData.node;
      lastHitAt = elapsed;
      renderTooltip(tooltip, lastTooltipNode, reviewTooltipState(lastTooltipNode.path), timelineHighlightKind(activeTimelineShift, lastTooltipNode.path), decisionTooltipStatus(activeDecision, lastTooltipNode.path), proofTooltipStatus(activeProof, lastTooltipNode.path), verdictTooltipStatus(activeVerdict, lastTooltipNode.path));
    } else if (selected) {
      renderTooltip(tooltip, selected.userData.node, reviewTooltipState(selected.userData.node.path), timelineHighlightKind(activeTimelineShift, selected.userData.node.path), decisionTooltipStatus(activeDecision, selected.userData.node.path), proofTooltipStatus(activeProof, selected.userData.node.path), verdictTooltipStatus(activeVerdict, selected.userData.node.path));
    } else if (lastTooltipNode && elapsed - lastHitAt < 0.7) {
      renderTooltip(tooltip, lastTooltipNode, reviewTooltipState(lastTooltipNode.path), timelineHighlightKind(activeTimelineShift, lastTooltipNode.path), decisionTooltipStatus(activeDecision, lastTooltipNode.path), proofTooltipStatus(activeProof, lastTooltipNode.path), verdictTooltipStatus(activeVerdict, lastTooltipNode.path));
    } else {
      renderTooltip(tooltip, null);
    }

    const lockTarget = lockOnTarget(cellObjectByPath, hovered, selected, activeSelectedPath, activeVerdict?.path, activeDecision?.path, activeProof?.path, activeNextReviewPath);
    if (hovered) {
      const hoverItem = cellObjectByMesh.get(hovered);
      hoverHaloColorTarget.setHex(focusLightColor(hovered.userData.node));
      hoverHalo.targetColor.copy(focusPass.uniforms.focusTint.value).lerp(hoverHaloColorTarget, 0.38);
      hovered.getWorldPosition(hoverHalo.positionTarget);
      hoverHalo.group.position.lerp(hoverHalo.positionTarget, 0.32);
      hoverHalo.group.quaternion.copy(camera.quaternion);
      const haloScale = (hoverItem?.baseScale || 1.4) * (isProteinFold ? 3.35 : isWholeOrganism ? 2.85 : 3.1) * quality.reticleScale;
      hoverHalo.group.scale.setScalar(haloScale);
      hoverHalo.opacity = lerp(hoverHalo.opacity, 1, reticleEase * 1.22);
      hoverHalo.group.visible = hoverHalo.opacity > 0.015;
    } else {
      hoverHalo.opacity = lerp(hoverHalo.opacity, 0, reticleEase);
      hoverHalo.group.visible = hoverHalo.opacity > 0.015;
    }
    updateHoverHalo(hoverHalo, elapsed, detailReveal);

    if (lockTarget) {
      lockTarget.group.getWorldPosition(lockOnPosition);
      lockOn.group.position.lerp(lockOnPosition, 0.24);
      lockOn.group.quaternion.copy(camera.quaternion);
      const lockScale = lockTarget.baseScale * (isProteinFold ? 2.85 : isWholeOrganism ? 2.55 : 2.72) * quality.reticleScale;
      const lockPulse = 1 + Math.sin(elapsed * 3.4 + lockTarget.phase) * 0.055;
      lockOn.group.scale.setScalar(lockScale * lockPulse);
      lockOn.opacity = lerp(lockOn.opacity, 1, reticleEase);
    } else {
      lockOn.opacity = lerp(lockOn.opacity, 0, reticleEase * 0.82);
    }
    lockOn.group.visible = lockOn.opacity > 0.015;
    for (const item of lockOn.materials) {
      item.material.opacity = item.baseOpacity * lockOn.opacity * detailReveal;
    }
    lockOn.outer.rotation.z = elapsed * 0.42;
    lockOn.inner.rotation.z = -elapsed * 0.58;
    lockOn.cross.rotation.z = Math.sin(elapsed * 1.1) * 0.08;

    const beaconTarget = lockOnTarget(cellObjectByPath, null, selected, activeSelectedPath, activeVerdict?.path, activeDecision?.path, activeProof?.path, activeNextReviewPath);
    if (beaconTarget) {
      beaconTarget.group.getWorldPosition(selectionBeaconPosition);
      selectionBeacon.group.position.lerp(selectionBeaconPosition, 0.18);
      selectionBeacon.group.quaternion.copy(camera.quaternion);
      const beaconScale = beaconTarget.baseScale * (isProteinFold ? 2.7 : isWholeOrganism ? 2.35 : 2.6) * quality.reticleScale;
      selectionBeacon.group.scale.setScalar(beaconScale);
      focusPassColorTarget.setHex(focusLightColor(beaconTarget.node));
      selectionBeacon.targetColor.copy(focusPass.uniforms.focusTint.value).lerp(focusPassColorTarget, 0.34);
      selectionBeacon.opacity = lerp(selectionBeacon.opacity, 1, focusEase * 0.72);
      selectionBeacon.group.visible = selectionBeacon.opacity > 0.015;
      focusStrengthTarget = quality.decorativeEffects ? (quality.name === "cinematic" ? 0.72 : 0.42) : 0.16;
      focusProjection.copy(selectionBeaconPosition).project(camera);
      if (Number.isFinite(focusProjection.x) && Number.isFinite(focusProjection.y) && focusProjection.z < 1) {
        focusPointTarget.set(focusProjection.x * 0.5 + 0.5, focusProjection.y * 0.5 + 0.5);
        focusPass.uniforms.focusPoint.value.lerp(focusPointTarget, 0.18);
      }
    } else {
      selectionBeacon.opacity = lerp(selectionBeacon.opacity, 0, focusEase * 0.8);
      selectionBeacon.group.visible = selectionBeacon.opacity > 0.015;
      if (hovered && !isDragging) {
        focusPassColorTarget.setHex(focusLightColor(hovered.userData.node));
        focusStrengthTarget = quality.name === "cinematic" ? 0.28 : 0.16;
        hovered.getWorldPosition(hoverFocusPosition);
        focusProjection.copy(hoverFocusPosition).project(camera);
        if (Number.isFinite(focusProjection.x) && Number.isFinite(focusProjection.y) && focusProjection.z < 1) {
          focusPointTarget.set(focusProjection.x * 0.5 + 0.5, focusProjection.y * 0.5 + 0.5);
          focusPass.uniforms.focusPoint.value.lerp(focusPointTarget, 0.12);
        }
      } else {
        focusPassColorTarget.setHex(0xcaf4ff);
        focusStrengthTarget = 0;
      }
    }
    focusPass.uniforms.focusStrength.value = lerp(focusPass.uniforms.focusStrength.value, focusStrengthTarget, focusEase * (focusStrengthTarget > focusPass.uniforms.focusStrength.value ? 0.82 : 0.68));
    focusPass.uniforms.focusTint.value.lerp(focusPassColorTarget, 0.08);
    updateSelectionBeacon(selectionBeacon, elapsed, detailReveal);

    for (const item of cellObjects) {
      if (transition && transitionProgress < 1) {
        item.group.position.lerpVectors(item.transitionStart || item.transitionTarget, item.transitionTarget, transitionProgress);
      }
      const filterMatched = activeLegendFilter && legendMatchesNode(item.node, activeLegendFilter);
      const filterDimmed = activeLegendFilter && !filterMatched;
      const traceMatched = activeTrace?.nodes.has(item.node.path);
      const attentionMatched = activeAttentionPaths.has(item.node.path);
      const inspectedMatched = activeInspectedPaths.has(item.node.path);
      const resolvedMatched = activeResolvedPaths.has(item.node.path);
      const nextMatched = item.node.path === activeNextReviewPath;
      const timelineMatched = timelineHighlightKind(activeTimelineShift, item.node.path);
      const selectedMatched = item.node.path === activeSelectedPath;
      const selectedNeighborMatched = activeSelectedNeighborPaths.has(item.node.path);
      const decisionMatched = item.node.path === activeDecision?.path;
      const proofMatched = item.node.path === activeProof?.path;
      const verdictMatched = item.node.path === activeVerdict?.path;
      const hoverProximity = hoverAtmosphereFocus > 0 && item.cell !== hovered && !cameraFocusTarget
        ? Math.max(0, 1 - item.group.getWorldPosition(hoverProximityPosition).distanceTo(hoverFocusPosition) / (isProteinFold ? 20 : isWholeOrganism ? 34 : 24))
        : 0;
      const hoverProximityMatched = hoverProximity > 0.02;
      const active = item.cell === hovered || item.cell === selected || selectedMatched || selectedNeighborMatched || verdictMatched || decisionMatched || proofMatched || filterMatched || traceMatched || attentionMatched || resolvedMatched || nextMatched || timelineMatched || hoverProximityMatched;
      const rimShader = item.material.userData.cellRimShader;
      if (rimShader?.uniforms?.uCellSheenStrength && rimShader.uniforms?.uCellRimStrength) {
        const selectedSurface = selectedMatched || verdictMatched || decisionMatched || proofMatched || nextMatched;
        const contextualSurface = selectedNeighborMatched || attentionMatched || timelineMatched || traceMatched || resolvedMatched || item.cell === hovered || item.cell === selected || hoverProximityMatched;
        const focusSurface = selectedSurface && fieldFocus > 0;
        const hoverSurface = item.cell === hovered && !cameraFocusTarget && !isDragging;
        const proximityLift = hoverProximity * (quality.name === "cinematic" ? 0.48 : 0.24);
        const selectedNeighborhoodLift = selectedNeighborMatched && fieldFocus > 0 ? fieldFocus * (quality.name === "cinematic" ? 0.34 : 0.16) : 0;
        const hoverLift = hoverSurface ? (quality.name === "cinematic" ? 0.42 : 0.2) : 0;
        const arrivalSurfaceLift = focusSurface ? focusArrivalEnvelope * (quality.name === "cinematic" ? 0.72 : 0.24) : selectedNeighborMatched ? focusArrivalEnvelope * (quality.name === "cinematic" ? 0.24 : 0.08) : 0;
        const surfaceLift = (focusSurface ? (quality.name === "cinematic" ? 2.28 : 1.48) : selectedSurface ? (quality.name === "cinematic" ? 1.92 : 1.32) : contextualSurface ? (quality.name === "cinematic" ? 1.34 : 1.12) + proximityLift + selectedNeighborhoodLift + hoverLift : activeLegendFilter || activeTrace ? 0.72 : 1) + arrivalSurfaceLift;
        const surfaceBreath = 0.94 + Math.sin(elapsed * (selectedSurface ? 1.85 : hoverProximityMatched ? 1.45 : 1.12) + item.phase) * (focusSurface ? 0.2 : selectedSurface ? 0.16 : contextualSurface ? 0.08 + hoverProximity * 0.04 : 0.035);
        rimShader.uniforms.uCellSheenStrength.value = item.material.userData.cellRimBaseSheenStrength * surfaceLift * surfaceBreath;
        rimShader.uniforms.uCellRimStrength.value = item.material.userData.cellRimBaseStrength * ((focusSurface ? 1.42 : selectedSurface ? 1.22 : contextualSurface ? 1.08 + hoverProximity * 0.18 + hoverLift * 0.2 : activeLegendFilter || activeTrace ? 0.82 : 1) + arrivalSurfaceLift * 0.22);
        if (rimShader.uniforms.uCellDepthStrength) {
          const depthLift = (focusSurface ? (quality.name === "cinematic" ? 2.28 : 1.54) : selectedSurface ? 1.68 : contextualSurface ? 1.24 + hoverProximity * 0.24 + selectedNeighborhoodLift * 0.32 + hoverLift * 0.34 : activeLegendFilter || activeTrace ? 0.76 : 1) + arrivalSurfaceLift * 0.42;
          rimShader.uniforms.uCellDepthStrength.value = item.material.userData.cellDepthBaseStrength * depthLift * (0.9 + surfaceBreath * 0.1);
        }
        if (rimShader.uniforms.uCellLensStrength) {
          const lensLift = (focusSurface ? (quality.name === "cinematic" ? 2.2 : 1.42) : selectedSurface ? 1.48 : contextualSurface ? 1.06 + hoverProximity * 0.18 + selectedNeighborhoodLift * 0.24 + hoverLift * 0.42 : activeLegendFilter || activeTrace ? 0.64 : 0.86) + arrivalSurfaceLift * 0.5;
          rimShader.uniforms.uCellLensStrength.value = item.material.userData.cellLensBaseStrength * lensLift * (0.92 + surfaceBreath * 0.08);
        }
      }
      const changeDirection = diffChangeDirection(item.node);
      const rolePulse = isWholeOrganism ? (item.node.role === "changed" ? (changeDirection === "reduction" ? 0.018 : 0.028) : 0.018) : item.node.role === "changed" ? (changeDirection === "reduction" ? 0.052 : 0.09) * riskIntensity : item.node.role === "impacted" ? 0.045 : 0.014;
      const timelinePulse = timelineMatched ? (timelineMatched === "recovered" ? 0.045 : 0.07) : 0;
      const reviewPulse = nextMatched ? 0.075 : resolvedMatched ? 0.035 : 0;
      const selectedPulse = selectedMatched ? 0.08 : 0;
      const selectedNeighborPulse = selectedNeighborMatched ? 0.055 : 0;
      const verdictPulse = verdictMatched ? 0.095 : 0;
      const decisionPulse = decisionMatched ? 0.09 : 0;
      const proofPulse = proofMatched ? 0.085 : 0;
      const hoverPulse = hoverProximity * (quality.name === "cinematic" ? 0.072 : 0.036);
      const pulseWave = Math.sin(elapsed * (item.node.role === "changed" ? (changeDirection === "reduction" ? 2.35 : 3.2) : hoverProximityMatched ? 2.25 : 1.8) + item.phase);
      const interactionPulse = timelinePulse + reviewPulse + selectedPulse + selectedNeighborPulse + verdictPulse + decisionPulse + proofPulse + hoverPulse;
      const pulse = 1 + pulseWave * interactionPulse + (changeDirection === "reduction" ? -Math.max(0, pulseWave) * rolePulse : pulseWave * rolePulse);
      const transitionScale = transition ? lerp(item.transitionScaleFrom, 1, transitionProgress) : 1;
      const arrivalScaleLift = focusArrivalEnvelope * (selectedMatched ? (isWholeOrganism ? 0.035 : 0.055) : selectedNeighborMatched ? 0.018 : 0);
      item.group.scale.setScalar((active ? pulse * (selectedMatched ? (isWholeOrganism ? 1.12 : 1.28) : selectedNeighborMatched ? (isWholeOrganism ? 1.08 : 1.16) : verdictMatched ? (isWholeOrganism ? 1.15 : 1.32) : decisionMatched ? (isWholeOrganism ? 1.14 : 1.3) : proofMatched ? (isWholeOrganism ? 1.13 : 1.27) : nextMatched ? (isWholeOrganism ? 1.12 : 1.24) : resolvedMatched ? (isWholeOrganism ? 1.07 : 1.16) : timelineMatched ? (isWholeOrganism ? 1.08 : 1.22) : hoverProximityMatched ? 1 + hoverProximity * (isWholeOrganism ? 0.07 : 0.12) : isWholeOrganism ? 1.06 : 1.18) : pulse) * (1 + arrivalScaleLift) * transitionScale);
      const targetOpacity = filterDimmed ? (isWholeOrganism ? 0.22 : 0.16) : inspectedMatched && !attentionMatched && !resolvedMatched && !selectedMatched && !selectedNeighborMatched && !verdictMatched && !decisionMatched && !proofMatched && !nextMatched ? Math.min(item.baseOpacity, isWholeOrganism ? 0.54 : 0.42) : activeTrace && !traceMatched && !timelineMatched && !selectedNeighborMatched && !verdictMatched && !decisionMatched && !proofMatched && !nextMatched ? Math.min(item.baseOpacity, isWholeOrganism ? 0.42 : 0.28) : item.baseOpacity;
      const focusOpacityDim = fieldFocus > 0 && !active && !selectedNeighborMatched ? 1 - fieldFocus * (isWholeOrganism ? 0.2 : 0.26) : 1;
      const focusOpacityLift = fieldFocus > 0 && (selectedMatched || selectedNeighborMatched) ? 1 + fieldFocus * (selectedMatched ? 0.08 : 0.045) : 1;
      item.material.opacity = Math.min(1, targetOpacity * transitionScale * revealProgress * focusOpacityDim * focusOpacityLift);
      item.material.emissiveIntensity =
        baseCellEmissiveIntensity(item.node, { isWholeOrganism, isHealth, riskIntensity }) +
        (attentionMatched ? 0.42 : selectedMatched ? 0.54 + fieldFocus * 0.12 + focusArrivalEnvelope * 0.18 : selectedNeighborMatched ? 0.28 + fieldFocus * 0.075 + focusArrivalEnvelope * 0.055 : verdictMatched ? 0.52 + fieldFocus * 0.08 : decisionMatched ? 0.5 + fieldFocus * 0.08 : proofMatched ? 0.46 + fieldFocus * 0.07 : nextMatched ? 0.44 + fieldFocus * 0.06 : resolvedMatched ? 0.28 : timelineMatched ? (timelineMatched === "recovered" ? 0.24 : 0.36) : hoverProximityMatched ? hoverProximity * (isWholeOrganism ? 0.14 : 0.28) : active ? (isWholeOrganism ? 0.08 : 0.35) : 0);
      if (item.contactShadow) {
        const shadowDim = targetOpacity <= 0.2 || (fieldFocus > 0 && !active) ? 0.35 : 1;
        const shadowPulse = 0.92 + Math.sin(elapsed * 1.2 + item.phase) * 0.06;
        item.contactShadow.material.opacity = item.contactShadowBaseOpacity * shadowDim * transitionScale * detailReveal;
        item.contactShadow.scale.set(
          item.contactShadow.userData.baseScaleX * shadowPulse * (active ? 1.08 : 1),
          item.contactShadow.userData.baseScaleY * shadowPulse * (active ? 1.08 : 1),
          1,
        );
      }
      if (item.aura) {
        const auraLift = (attentionMatched || selectedMatched || verdictMatched || decisionMatched || proofMatched || nextMatched ? 0.28 : selectedNeighborMatched ? 0.18 : timelineMatched || traceMatched ? 0.16 : hoverProximityMatched ? hoverProximity * 0.14 : active ? 0.1 : 0) + focusArrivalEnvelope * (selectedMatched ? 0.12 : selectedNeighborMatched ? 0.04 : 0);
        const auraPulse = 1 + Math.sin(elapsed * 1.9 + item.phase) * 0.12;
        item.aura.material.opacity = Math.min(0.72, (item.auraBaseOpacity + auraLift) * transitionScale) * detailReveal;
        item.aura.scale.setScalar(item.auraBaseScale * auraPulse * (active ? 1.18 + hoverProximity * 0.08 : 1));
      }
      if (item.glint) {
        const glintLift = (attentionMatched || selectedMatched || verdictMatched || decisionMatched || proofMatched || nextMatched ? 0.22 : selectedNeighborMatched || timelineMatched || traceMatched ? 0.12 : hoverProximityMatched ? hoverProximity * 0.16 : active ? 0.08 : 0) + focusArrivalEnvelope * (selectedMatched ? 0.1 : selectedNeighborMatched ? 0.035 : 0);
        const glintPulse = 0.72 + Math.sin(elapsed * 2.6 + item.phase) * 0.18 + Math.sin(elapsed * 0.86 + item.phase * 1.7) * 0.1;
        item.glint.material.opacity = Math.min(0.42, (item.glintBaseOpacity + glintLift) * Math.max(0, glintPulse) * transitionScale) * detailReveal;
        item.glint.scale.setScalar(item.glintBaseScale * (0.92 + glintPulse * 0.16));
      }
      for (const orbital of item.orbitals) {
        const hotLift = attentionMatched || selectedMatched || verdictMatched || decisionMatched || proofMatched || nextMatched ? 0.22 : selectedNeighborMatched || timelineMatched || traceMatched ? 0.11 : hoverProximityMatched ? hoverProximity * 0.12 : active ? 0.08 : 0;
        const orbitAngle = elapsed * orbital.speed * quality.motionScale + orbital.phase;
        const depth = Math.sin(orbitAngle * 0.72 + orbital.phase);
        orbital.sprite.position.set(
          Math.cos(orbitAngle) * orbital.radiusX,
          Math.sin(orbitAngle) * orbital.radiusY,
          orbital.z + depth * orbital.depth,
        );
        const sparkle = 0.46 + Math.sin(elapsed * orbital.twinkle + orbital.phase) * 0.18 + Math.max(0, depth) * 0.36;
        orbital.sprite.material.opacity = Math.min(0.5, (orbital.baseOpacity + hotLift) * Math.max(0, sparkle) * transitionScale) * detailReveal;
        orbital.sprite.scale.setScalar(orbital.baseScale * (0.78 + sparkle * 0.42) * (active ? 1.12 : 1));
      }
      if (item.ripple) {
        const rippleBoost = attentionMatched || selectedMatched || verdictMatched || decisionMatched || proofMatched || nextMatched ? 0.18 : timelineMatched || traceMatched ? 0.1 : hoverProximityMatched ? hoverProximity * 0.08 : active ? 0.06 : 0;
        const rippleDim = targetOpacity <= 0.2 ? 0.34 : 1;
        item.ripple.targetOpacity = Math.min(0.46, (item.ripple.baseOpacity + rippleBoost) * rippleDim * transitionScale);
      }
    }

    if ((transition && transitionProgress < 1) || detailReveal < 1) {
      updateLineHighlight();
    }

    composer.render();
    canvas.dataset.rendered = "true";
    animationFrame = requestAnimationFrame(animate);
  }

  function track(item) {
    disposables.push(item);
    return item;
  }

  function triggerSelectionBurst(position, node = null) {
    selectionBurst.group.position.copy(position);
    selectionBurst.group.visible = true;
    if (node) {
      selectionBurstColorTarget.setHex(focusLightColor(node));
      selectionBurst.targetColor.copy(focusPass.uniforms.focusTint.value).lerp(selectionBurstColorTarget, 0.46);
    }
    selectionBurstStartedAt = performance.now();
    if (quality.name !== "reduced-motion") {
      selectionImpulse = Math.max(selectionImpulse, quality.name === "cinematic" ? 1 : 0.48);
      selectionWaveStartedAt = performance.now();
      selectionImpulseVector.set(
        Math.max(-1, Math.min(1, position.x / (isWholeOrganism ? 42 : isProteinFold ? 28 : 34))),
        Math.max(-1, Math.min(1, position.y / (isWholeOrganism ? 30 : isProteinFold ? 20 : 24))),
      );
    }
  }

  function updateSelectionBurst(now, detailReveal) {
    const ageMs = now - selectionBurstStartedAt;
    const duration = quality.rippleEnabled ? 820 : 360;
    if (!Number.isFinite(ageMs) || ageMs < 0 || ageMs > duration) {
      selectionBurst.group.visible = false;
      return;
    }

    const progress = Math.min(1, ageMs / duration);
    const eased = easeOutCubic(progress);
    const fade = (1 - progress) * detailReveal;
    selectionBurst.currentColor.lerp(selectionBurst.targetColor, 0.18);
    selectionBurst.warmTint.copy(selectionBurst.currentColor).lerp(selectionBurst.warmColor, 0.48);
    selectionBurst.group.quaternion.copy(camera.quaternion);
    selectionBurst.group.visible = fade > 0.01;

    for (let index = 0; index < selectionBurst.rings.length; index += 1) {
      const ring = selectionBurst.rings[index];
      const localProgress = Math.max(0, Math.min(1, (progress - ring.delay) / (1 - ring.delay)));
      const localFade = (1 - localProgress) * fade;
      ring.sprite.visible = localProgress > 0 && localProgress < 1;
      ring.sprite.material.color.copy(index === 0 ? selectionBurst.warmTint : selectionBurst.currentColor);
      ring.sprite.material.opacity = ring.baseOpacity * localFade * localFade;
      ring.sprite.scale.setScalar(ring.baseScale * (0.42 + easeOutCubic(localProgress) * ring.expand));
    }

    selectionBurst.core.material.color.copy(selectionBurst.currentColor);
    selectionBurst.core.material.opacity = selectionBurst.core.userData.baseOpacity * Math.pow(1 - progress, 2.4) * detailReveal;
    selectionBurst.core.scale.setScalar(selectionBurst.core.userData.baseScale * (1 + eased * 0.72));
    if (selectionBurst.aperture) {
      const apertureFade = Math.sin(progress * Math.PI) * fade;
      selectionBurst.aperture.material.opacity = selectionBurst.aperture.userData.baseOpacity * apertureFade;
      selectionBurst.aperture.rotation.z = progress * Math.PI * (quality.name === "cinematic" ? 0.56 : 0.34);
      selectionBurst.aperture.scale.setScalar(0.72 + eased * (quality.name === "cinematic" ? 1.18 : 0.72));
    }
    for (const shockwave of selectionBurst.depthShockwaves || []) {
      const localProgress = Math.max(0, Math.min(1, (progress - shockwave.delay) / (1 - shockwave.delay)));
      const localFade = Math.sin(localProgress * Math.PI) * fade;
      shockwave.ring.visible = localProgress > 0 && localProgress < 1;
      shockwave.material.color.lerp(shockwave.warm ? selectionBurst.warmTint : selectionBurst.currentColor, 0.18);
      shockwave.material.opacity = shockwave.baseOpacity * localFade * localFade;
      shockwave.ring.rotation.z += shockwave.spin;
      shockwave.ring.position.z = shockwave.baseZ + localProgress * shockwave.depthTravel;
      shockwave.ring.scale.set(shockwave.baseScaleX + eased * shockwave.expandX, shockwave.baseScaleY + eased * shockwave.expandY, 1);
    }
    selectionBurst.rays.material.color?.copy?.(selectionBurst.currentColor);
    selectionBurst.rays.material.opacity = selectionBurst.rays.userData.baseOpacity * Math.sin(progress * Math.PI) * fade;
    selectionBurst.rays.scale.setScalar(0.52 + eased * 1.38);
    for (const spark of selectionBurst.sparks) {
      const localProgress = Math.max(0, Math.min(1, (progress - spark.delay) / (1 - spark.delay)));
      const sparkFade = Math.sin(localProgress * Math.PI) * fade;
      spark.sprite.visible = localProgress > 0 && localProgress < 1;
      spark.sprite.position.set(
        Math.cos(spark.angle) * spark.distance * easeOutCubic(localProgress),
        Math.sin(spark.angle) * spark.distance * easeOutCubic(localProgress),
        Math.sin(localProgress * Math.PI + spark.depthPhase) * spark.depthTravel * (0.32 + localProgress * 0.68),
      );
      spark.sprite.material.color.copy(spark.angle > Math.PI ? selectionBurst.warmTint : selectionBurst.currentColor);
      spark.sprite.material.opacity = spark.baseOpacity * sparkFade * (1 + Math.abs(spark.depthTravel) * 0.08);
      spark.sprite.scale.setScalar(spark.baseScale * (0.72 + localProgress * 0.42 + Math.max(0, spark.sprite.position.z) * 0.035));
    }
  }

  function layoutSelectionConstellation(selectedPath) {
    if (!quality.decorativeEffects) {
      activeSelectedNeighborPaths = new Set();
      selectionConstellation.field.active = false;
      selectionConstellation.field.targetOpacity = 0;
      for (const anchor of selectionConstellation.anchors) {
        anchor.active = false;
      }
      for (const filament of selectionConstellation.filaments) {
        filament.active = false;
        filament.curve = null;
        filament.line.material.opacity = 0;
        for (const bead of filament.beads) {
          bead.sprite.material.opacity = 0;
        }
      }
      return;
    }

    let relatedEdges = selectedPath
      ? renderedEdges
          .filter((edge) => edge.kind !== "review" && (edge.source === selectedPath || edge.target === selectedPath))
          .filter((edge) => positionByPath.has(edge.source) && positionByPath.has(edge.target))
          .sort((a, b) => {
            const otherA = a.source === selectedPath ? a.target : a.source;
            const otherB = b.source === selectedPath ? b.target : b.source;
            const nodeA = nodeByPath.get(otherA);
            const nodeB = nodeByPath.get(otherB);
            return selectedNeighborRank(nodeA) - selectedNeighborRank(nodeB) || (positionByPath.get(selectedPath)?.distanceTo(positionByPath.get(otherA)) || 0) - (positionByPath.get(selectedPath)?.distanceTo(positionByPath.get(otherB)) || 0);
          })
          .slice(0, selectionConstellation.filaments.length)
      : [];

    if (selectedPath && relatedEdges.length < Math.min(3, selectionConstellation.filaments.length) && positionByPath.has(selectedPath)) {
      const seen = new Set(relatedEdges.map((edge) => (edge.source === selectedPath ? edge.target : edge.source)));
      const selectedPosition = positionByPath.get(selectedPath);
      const fallbackEdges = visibleNodes
        .filter((node) => node.path !== selectedPath && positionByPath.has(node.path) && !seen.has(node.path))
        .sort((a, b) => {
          const rankDiff = selectedNeighborRank(a) - selectedNeighborRank(b);
          if (rankDiff) return rankDiff;
          return selectedPosition.distanceTo(positionByPath.get(a.path)) - selectedPosition.distanceTo(positionByPath.get(b.path));
        })
        .slice(0, Math.min(3, selectionConstellation.filaments.length) - relatedEdges.length)
        .map((node) => ({ source: selectedPath, target: node.path, kind: "focus" }));
      relatedEdges = [...relatedEdges, ...fallbackEdges].slice(0, selectionConstellation.filaments.length);
    }

    activeSelectedNeighborPaths = new Set(relatedEdges.map((edge) => (edge.source === selectedPath ? edge.target : edge.source)));

    const field = selectionConstellation.field;
    if (!selectedPath || !positionByPath.has(selectedPath)) {
      field.active = false;
      field.targetOpacity = 0;
      for (const anchor of selectionConstellation.anchors) {
        anchor.active = false;
      }
    } else {
      const fieldPoints = [positionByPath.get(selectedPath)];
      for (const edge of relatedEdges) {
        const otherPath = edge.source === selectedPath ? edge.target : edge.source;
        const point = positionByPath.get(otherPath);
        if (point) {
          fieldPoints.push(point);
        }
      }
      const fieldCenter = fieldPoints.reduce((center, point) => center.add(point), new THREE.Vector3()).divideScalar(fieldPoints.length);
      const fieldRadius = fieldPoints.reduce((radius, point) => Math.max(radius, fieldCenter.distanceTo(point)), 0);
      const selectedNode = nodeByPath.get(selectedPath);
      const fieldScale = Math.min(
        isProteinFold ? 18 : isWholeOrganism ? 30 : 22,
        Math.max(isProteinFold ? 5.6 : isWholeOrganism ? 9.5 : 7, fieldRadius * (isProteinFold ? 1.18 : isWholeOrganism ? 1.85 : 2.15)),
      );
      field.active = true;
      field.targetOpacity = (quality.name === "cinematic" ? 0.18 : 0.095) * (isProteinFold ? 0.46 : 1) * (relatedEdges.length ? 1 : 0.72);
      field.targetScale = fieldScale;
      field.targetPosition.copy(fieldCenter);
      field.targetPosition.z += isProteinFold ? 1.2 : isWholeOrganism ? 2.2 : 1.6;
      field.targetColor.setHex(focusLightColor(selectedNode));
      const anchorPaths = [selectedPath, ...relatedEdges.map((edge) => (edge.source === selectedPath ? edge.target : edge.source))];
      for (let index = 0; index < selectionConstellation.anchors.length; index += 1) {
        const anchor = selectionConstellation.anchors[index];
        const path = anchorPaths[index];
        const position = path ? positionByPath.get(path) : null;
        const node = path ? nodeByPath.get(path) : null;
        if (!position || !node) {
          anchor.active = false;
          continue;
        }
        anchor.active = true;
        anchor.targetPosition.copy(position);
        anchor.targetPosition.z += isProteinFold ? 0.7 : isWholeOrganism ? 1.1 : 0.9;
        anchor.targetColor.setHex(index === 0 ? 0xfff2bd : focusLightColor(node));
        anchor.targetScale = (index === 0 ? 1.36 : 0.92) * (isProteinFold ? 0.82 : isWholeOrganism ? 1.08 : 1);
        anchor.phase = unit(path, 211) * Math.PI * 2;
      }
      for (let index = anchorPaths.length; index < selectionConstellation.anchors.length; index += 1) {
        selectionConstellation.anchors[index].active = false;
      }
    }

    for (let index = 0; index < selectionConstellation.filaments.length; index += 1) {
      const filament = selectionConstellation.filaments[index];
      const edge = relatedEdges[index];
      if (!edge) {
        filament.active = false;
        filament.curve = null;
        filament.line.material.opacity = 0;
        for (const bead of filament.beads) {
          bead.sprite.material.opacity = 0;
        }
        continue;
      }

      const start = positionByPath.get(edge.source);
      const end = positionByPath.get(edge.target);
      const middle = start.clone().lerp(end, 0.5);
      const lift = (isProteinFold ? 7 : isWholeOrganism ? 12 : 8) + unit(edge.source + edge.target, 142) * (isWholeOrganism ? 8 : 5);
      middle.z += lift;
      middle.x += (unit(edge.source, 143) - 0.5) * algorithm.edgeSpread * 0.9;
      middle.y += (unit(edge.target, 144) - 0.5) * algorithm.edgeSpread * 0.9;
      const curve = new THREE.CatmullRomCurve3([start.clone(), middle, end.clone()]);
      const points = curve.getPoints(selectionConstellation.segments - 1);
      const positions = filament.geometry.attributes.position.array;
      for (let pointIndex = 0; pointIndex < selectionConstellation.segments; pointIndex += 1) {
        const point = points[pointIndex] || points[points.length - 1];
        positions[pointIndex * 3] = point.x;
        positions[pointIndex * 3 + 1] = point.y;
        positions[pointIndex * 3 + 2] = point.z;
      }
      filament.geometry.attributes.position.needsUpdate = true;
      filament.geometry.computeBoundingSphere();
      filament.curve = curve;
      filament.active = true;
      filament.phase = unit(edge.source + edge.target, 145);
      const otherPath = edge.source === selectedPath ? edge.target : edge.source;
      const otherNode = nodeByPath.get(otherPath);
      const color = otherNode?.role === "changed" ? 0xfff2bd : otherNode?.isTest ? 0xa7f0c2 : edge.kind === "contact" ? 0x9ee7ff : 0x8fe8ff;
      filament.targetColor.setHex(color);
      filament.focusColor.setHex(focusLightColor(otherNode || nodeByPath.get(selectedPath)));
      for (const bead of filament.beads) {
        bead.targetColor.setHex(color);
        bead.focusColor.copy(filament.focusColor);
      }
    }
  }

  function updateSelectionConstellation(elapsed, detailReveal) {
    if (!quality.decorativeEffects) {
      selectionConstellation.field.sprite.visible = false;
      selectionConstellation.field.rim.visible = false;
      for (const anchor of selectionConstellation.anchors) {
        anchor.sprite.visible = false;
        anchor.rim.visible = false;
      }
      return;
    }

    const field = selectionConstellation.field;
    const constellationImpulse = constellationImpulseEnvelope;
    const constellationTintMix = Math.min(0.62, constellationFieldFocus * 0.34 + constellationImpulse * 0.24);
    const fieldTargetOpacity = field.active ? field.targetOpacity * detailReveal : 0;
    field.opacity = lerp(field.opacity, fieldTargetOpacity, 0.12);
    field.sprite.visible = field.opacity > 0.005;
    field.rim.visible = field.opacity > 0.005;
    field.sprite.position.lerp(field.targetPosition, 0.1);
    field.rim.position.copy(field.sprite.position);
    field.sprite.material.opacity = field.opacity * (0.78 + Math.sin(elapsed * 0.72 + field.phase) * 0.16 + constellationImpulse * 0.28);
    field.rim.material.opacity = field.opacity * 0.42 * (0.72 + Math.cos(elapsed * 0.9 + field.phase) * 0.2 + constellationImpulse * 0.32);
    selectionConstellationColorTarget.copy(field.targetColor).lerp(focusPass.uniforms.focusTint.value, constellationTintMix);
    selectionConstellationWarmTarget.copy(field.targetColor).lerp(focusPass.uniforms.focusTint.value, Math.min(0.72, constellationTintMix + 0.12)).lerp(selectionConstellationGold, 0.18);
    field.sprite.material.color.lerp(selectionConstellationColorTarget, 0.08);
    field.rim.material.color.lerp(selectionConstellationWarmTarget, 0.08);
    field.scale = lerp(field.scale, field.targetScale, 0.1);
    field.sprite.scale.set(field.scale * (1.28 + constellationImpulse * 0.1), field.scale * (0.88 + constellationImpulse * 0.06), 1);
    field.rim.scale.set(field.scale * (1.52 + constellationImpulse * 0.18), field.scale * (0.42 + constellationImpulse * 0.04), 1);
    field.rim.material.rotation = elapsed * (0.08 + constellationImpulse * 0.05) * quality.motionScale + field.phase;

    for (const filament of selectionConstellation.filaments) {
      const targetOpacity = filament.active ? filament.baseOpacity * detailReveal : 0;
      filament.opacity = lerp(filament.opacity, targetOpacity, 0.16);
      filament.line.renderOrder = filament.opacity > 0.06 ? 4 : 0;
      filament.currentColor.copy(filament.targetColor).lerp(filament.focusColor, Math.min(0.82, constellationFieldFocus * 0.62 + constellationImpulse * 0.18));
      filament.currentColor.lerp(focusPass.uniforms.focusTint.value, Math.min(0.46, constellationFieldFocus * 0.18 + constellationImpulse * 0.16));
      filament.line.material.color.lerp(filament.currentColor, 0.08);
      filament.line.material.opacity = filament.opacity * (0.72 + Math.sin(elapsed * filament.speed + filament.phase) * 0.28 + constellationImpulse * 0.34);
      for (const bead of filament.beads) {
        if (!filament.curve || filament.opacity < 0.01) {
          bead.sprite.material.opacity = 0;
          continue;
        }
        const t = (elapsed * bead.speed * (1 + constellationImpulse * 0.16) + bead.phase + filament.phase) % 1;
        const beadPulse = Math.sin(t * Math.PI);
        bead.sprite.position.copy(filament.curve.getPointAt(t, curveSamplePosition));
        bead.currentColor.copy(bead.targetColor).lerp(bead.focusColor, Math.min(0.9, constellationFieldFocus * 0.7 + constellationImpulse * 0.22));
        bead.currentColor.lerp(focusPass.uniforms.focusTint.value, Math.min(0.52, constellationFieldFocus * 0.2 + constellationImpulse * 0.18));
        bead.sprite.material.color.lerp(bead.currentColor, 0.08);
        bead.sprite.material.opacity = filament.opacity * bead.baseOpacity * (0.38 + beadPulse * 0.62 + constellationImpulse * 0.36);
        bead.sprite.scale.setScalar(bead.baseScale * (0.78 + beadPulse * 0.48 + constellationImpulse * 0.16));
        bead.sprite.renderOrder = filament.opacity > 0.06 ? 6 : 0;
      }
    }
    for (const anchor of selectionConstellation.anchors) {
      const targetOpacity = anchor.active ? anchor.baseOpacity * detailReveal : 0;
      anchor.opacity = lerp(anchor.opacity, targetOpacity, 0.14);
      anchor.sprite.visible = anchor.opacity > 0.006;
      anchor.rim.visible = anchor.opacity > 0.006;
      anchor.sprite.renderOrder = anchor.opacity > 0.06 ? 7 : 0;
      anchor.rim.renderOrder = anchor.opacity > 0.06 ? 6 : 0;
      anchor.sprite.position.lerp(anchor.targetPosition, 0.16);
      anchor.rim.position.copy(anchor.sprite.position);
      selectionConstellationColorTarget.copy(anchor.targetColor).lerp(focusPass.uniforms.focusTint.value, Math.min(0.5, constellationFieldFocus * 0.22 + constellationImpulse * 0.14));
      selectionConstellationWarmTarget.copy(anchor.targetColor).lerp(focusPass.uniforms.focusTint.value, Math.min(0.58, constellationFieldFocus * 0.18 + constellationImpulse * 0.16)).lerp(selectionConstellationGold, 0.12);
      anchor.sprite.material.color.lerp(selectionConstellationColorTarget, 0.1);
      anchor.rim.material.color.lerp(selectionConstellationWarmTarget, 0.1);
      const anchorPulse = 0.74 + Math.sin(elapsed * 2.1 + anchor.phase) * 0.18 + Math.sin(elapsed * 0.72 + anchor.phase) * 0.08 + constellationImpulse * 0.22;
      anchor.sprite.material.opacity = anchor.opacity * Math.max(0, anchorPulse);
      anchor.rim.material.opacity = anchor.opacity * 0.46 * (0.72 + anchorPulse * 0.28 + constellationImpulse * 0.24);
      anchor.sprite.scale.setScalar(anchor.baseScale * anchor.targetScale * (0.82 + anchorPulse * 0.28 + constellationImpulse * 0.08));
      anchor.rim.scale.setScalar(anchor.baseScale * anchor.targetScale * (1.18 + anchorPulse * 0.22 + constellationImpulse * 0.12));
      anchor.rim.material.rotation = elapsed * (0.18 + constellationImpulse * 0.08) + anchor.phase;
    }
  }

  function applyLegendHighlight() {
    updatePassiveCellHighlight();
    updateLineHighlight();
    updateActiveCellColors();
  }

  function updatePassiveCellTransition(progress) {
    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    for (const item of passiveTransitionItems) {
      position.lerpVectors(item.start, item.target, progress);
      matrix.compose(position, item.rotation, item.targetScale.clone().multiplyScalar(lerp(item.scaleFrom, 1, progress)));
      passiveCells.setMatrixAt(item.index, matrix);
    }
    passiveCells.instanceMatrix.needsUpdate = true;
  }

  function updatePassiveCellHighlight() {
    if (!passiveCells) {
      return;
    }

    const color = new THREE.Color();
    passiveNodes.forEach((node, index) => {
      const baseColor = passiveBaseColors[index];
      if (activeAttentionPaths.has(node.path)) {
        color.setHex(baseColor).lerp(new THREE.Color(0xff7043), 0.58);
      } else if (node.path === activeVerdict?.path) {
        color.setHex(baseColor).lerp(new THREE.Color(verdictHighlightColor(activeVerdict.status)), 0.78);
      } else if (node.path === activeNextReviewPath) {
        color.setHex(baseColor).lerp(new THREE.Color(0xfff2bd), 0.74);
      } else if (node.path === activeProof?.path) {
        color.setHex(baseColor).lerp(new THREE.Color(proofHighlightColor(activeProof.status)), 0.72);
      } else if (activeResolvedPaths.has(node.path)) {
        color.setHex(baseColor).lerp(new THREE.Color(0xa7f0c2), 0.62);
      } else if (node.path === activeDecision?.path) {
        color.setHex(baseColor).lerp(new THREE.Color(decisionHighlightColor(activeDecision.status)), 0.72);
      } else if (node.path === activeSelectedPath) {
        color.setHex(baseColor).lerp(new THREE.Color(0xfff2bd), 0.7);
      } else if (activeSelectedNeighborPaths.has(node.path)) {
        color.setHex(baseColor).lerp(new THREE.Color(0xcaf4ff), 0.46);
      } else if (activeInspectedPaths.has(node.path)) {
        color.setHex(baseColor).lerp(new THREE.Color(0x78cfa4), 0.3).multiplyScalar(0.72);
      } else if (timelineHighlightKind(activeTimelineShift, node.path) === "mutation") {
        color.setHex(baseColor).lerp(new THREE.Color(0xff7043), 0.68);
      } else if (timelineHighlightKind(activeTimelineShift, node.path) === "impact") {
        color.setHex(baseColor).lerp(new THREE.Color(0x55c7ff), 0.58);
      } else if (timelineHighlightKind(activeTimelineShift, node.path) === "recovered") {
        color.setHex(baseColor).lerp(new THREE.Color(0x78cfa4), 0.5);
      } else if (activeTimelineShift && !activeLegendFilter && !activeTrace) {
        color.setHex(baseColor).multiplyScalar(0.5);
      } else if (activeTrace?.nodes.has(node.path)) {
        color.setHex(baseColor).lerp(new THREE.Color(0xfff2bd), 0.45);
      } else if (activeTrace && !activeLegendFilter) {
        color.setHex(baseColor).multiplyScalar(0.36);
      } else if (activeLegendFilter === "state:reviewed" && activeInspectedPaths.has(node.path)) {
        color.setHex(baseColor).lerp(new THREE.Color(0x78cfa4), 0.7);
      } else if (activeLegendFilter === "state:resolved" && activeResolvedPaths.has(node.path)) {
        color.setHex(baseColor).lerp(new THREE.Color(0xa7f0c2), 0.78);
      } else if (!activeLegendFilter) {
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
      const traceMatched = traceMatchesEdge(item.edge, activeTrace);
      const timelineMatched = timelineMatchesEdge(item.edge, activeTimelineShift);
      const selectedMatched = selectedMatchesEdge(item.edge, activeSelectedPath);
      const hoverMatched = selectedMatchesEdge(item.edge, activeHoverPath);
      const verdictMatched = selectedMatchesEdge(item.edge, activeVerdict?.path);
      const decisionMatched = selectedMatchesEdge(item.edge, activeDecision?.path);
      const proofMatched = selectedMatchesEdge(item.edge, activeProof?.path);
      const nextMatched = selectedMatchesEdge(item.edge, activeNextReviewPath);
      const focusActive = Boolean(activeSelectedPath || activeVerdict || activeDecision || activeProof || activeNextReviewPath);
      const focusMatched = selectedMatched || verdictMatched || decisionMatched || proofMatched || nextMatched || hoverMatched;
      const dimmed = activeLegendFilter && !matched;
      item.focusWeight = focusMatched || traceMatched ? 1 : timelineMatched || matched ? 0.54 : 0;
      item.targetColor.setHex(traceMatched ? 0xfff2bd : verdictMatched ? verdictHighlightColor(activeVerdict?.status) : decisionMatched ? decisionHighlightColor(activeDecision?.status) : proofMatched ? proofHighlightColor(activeProof?.status) : nextMatched ? 0xfff2bd : selectedMatched ? 0xcaf4ff : hoverMatched ? 0x9ee7ff : timelineMatched ? 0x9ee7ff : !activeLegendFilter ? item.baseColor : matched ? 0xfff2bd : item.baseColor);
      item.line.material.color.copy(item.targetColor);
      const transitionProgress = transition ? easeInOutCubic(Math.min(1, (performance.now() - transition.startedAt) / COMMIT_TRANSITION_MS)) : 1;
      const transitionScale = transition ? lerp(item.transitionScaleFrom, 1, transitionProgress) : 1;
      const quietOpacity = focusActive ? (isWholeOrganism ? 0.065 : isProteinFold ? 0.045 : 0.055) : 0.1;
      const targetOpacity = traceMatched ? 1 : verdictMatched ? 1 : decisionMatched ? 0.96 : proofMatched ? 0.92 : nextMatched ? 0.94 : selectedMatched ? 0.92 : hoverMatched ? Math.max(item.baseOpacity, isWholeOrganism ? 0.48 : 0.56) : timelineMatched ? Math.max(item.baseOpacity, 0.72) : !activeLegendFilter ? (activeTrace || activeTimelineShift || focusActive ? Math.min(item.baseOpacity, quietOpacity) : item.baseOpacity) : matched ? 1 : isWholeOrganism ? 0.12 : 0.04;
      item.targetLineOpacity = targetOpacity * transitionScale * revealDetailOpacity;
      item.line.material.opacity = item.targetLineOpacity;
      item.line.material.transparent = Boolean(activeLegendFilter || activeTrace || activeTimelineShift || activeHoverPath || focusActive || !isWholeOrganism || (transition && transitionProgress < 1));
      if (item.glow) {
        setEnergyTubeColor(item.glow.material, item.targetColor);
        const glowBoost = traceMatched || verdictMatched || decisionMatched || proofMatched || nextMatched || selectedMatched ? 0.34 : hoverMatched ? 0.2 : timelineMatched ? 0.18 : matched ? 0.14 : 0;
        const glowFocusDim = focusActive && !focusMatched && !traceMatched && !timelineMatched && !matched ? 0.18 : 1;
        item.targetGlowOpacity = Math.min(0.58, (item.baseGlowOpacity + glowBoost) * glowFocusDim * transitionScale) * revealDetailOpacity;
        setEnergyTubeOpacity(item.glow.material, item.targetGlowOpacity);
      }
      for (const flow of item.flows || []) {
        flow.sprite.material.color.copy(item.targetColor);
        flow.wake?.material.color.copy(item.targetColor);
        const flowBoost = traceMatched || verdictMatched || decisionMatched || proofMatched || nextMatched || selectedMatched ? 0.2 : hoverMatched ? 0.14 : timelineMatched || matched ? 0.1 : 0;
        const dimFactor = targetOpacity <= 0.12 ? (focusActive && !focusMatched ? 0.12 : 0.22) : 1;
        flow.targetOpacity = Math.min(0.72, (flow.baseOpacity + flowBoost) * dimFactor * transitionScale);
        flow.focusWeight = item.focusWeight;
      }
    }
  }

  function updateActiveCellColors() {
    for (const item of cellObjects) {
      const matched = legendMatchesNode(item.node, activeLegendFilter);
      const traceMatched = activeTrace?.nodes.has(item.node.path);
      const attentionMatched = activeAttentionPaths.has(item.node.path);
      const inspectedMatched = activeInspectedPaths.has(item.node.path);
      const resolvedMatched = activeResolvedPaths.has(item.node.path);
      const nextMatched = item.node.path === activeNextReviewPath;
      const timelineMatched = timelineHighlightKind(activeTimelineShift, item.node.path);
      const selectedMatched = item.node.path === activeSelectedPath;
      const selectedNeighborMatched = activeSelectedNeighborPaths.has(item.node.path);
      const verdictMatched = item.node.path === activeVerdict?.path;
      const decisionMatched = item.node.path === activeDecision?.path;
      const proofMatched = item.node.path === activeProof?.path;
      const reviewMatched = activeLegendFilter === "state:reviewed" && inspectedMatched;
      const resolvedLegendMatched = activeLegendFilter === "state:resolved" && resolvedMatched;
      item.material.color.setHex(attentionMatched ? 0xff8a5b : verdictMatched ? verdictHighlightColor(activeVerdict.status) : nextMatched ? 0xfff2bd : proofMatched ? proofHighlightColor(activeProof.status) : resolvedMatched || resolvedLegendMatched ? 0xa7f0c2 : decisionMatched ? decisionHighlightColor(activeDecision.status) : selectedMatched ? lightenHex(item.baseColor, 0.6) : selectedNeighborMatched ? blendHex(item.baseColor, 0xcaf4ff, 0.48) : reviewMatched ? 0x78cfa4 : inspectedMatched ? blendHex(item.baseColor, 0x78cfa4, 0.26) : timelineMatched ? timelineHighlightColor(timelineMatched, item.baseColor) : traceMatched ? lightenHex(item.baseColor, 0.42) : !activeLegendFilter ? item.baseColor : matched ? lightenHex(item.baseColor, 0.28) : item.baseColor);
      item.material.emissive.setHex(attentionMatched ? 0x7f1d1d : verdictMatched ? verdictHighlightEmissive(activeVerdict.status) : nextMatched ? 0x5a4620 : proofMatched ? proofHighlightEmissive(activeProof.status) : resolvedMatched || resolvedLegendMatched ? 0x1b6d4a : decisionMatched ? decisionHighlightEmissive(activeDecision.status) : selectedMatched ? 0x5a4620 : selectedNeighborMatched ? 0x163441 : reviewMatched ? 0x1b6d4a : timelineMatched === "mutation" ? 0x8d2410 : timelineMatched === "impact" ? 0x0b5378 : timelineMatched === "recovered" ? 0x1b6d4a : traceMatched ? 0x5a4620 : !activeLegendFilter ? item.baseEmissive : matched ? 0x2a3f4f : item.baseEmissive);
      item.material.transparent = Boolean(activeLegendFilter || activeTrace || activeTimelineShift || activeSelectedPath || activeVerdict || activeDecision || activeProof || !isWholeOrganism);
    }
  }

  function reviewTooltipState(path) {
    return {
      attention: activeAttentionPaths.has(path),
      inspected: activeInspectedPaths.has(path),
      resolved: activeResolvedPaths.has(path),
      next: path === activeNextReviewPath,
      verdict: path === activeVerdict?.path,
      proof: path === activeProof?.path,
    };
  }
}

function addSceneAtmosphere({ scene, track, quality }) {
  const starCount = Math.max(260, Math.round(900 * quality.starRatio));
  const positions = new Float32Array(starCount * 3);
  const colors = new Float32Array(starCount * 3);
  const phases = new Float32Array(starCount);
  const sizes = new Float32Array(starCount);
  const color = new THREE.Color();
  for (let index = 0; index < starCount; index += 1) {
    const radius = 92 + unit(`star-${index}`, 1) * 220;
    const theta = unit(`star-${index}`, 2) * Math.PI * 2;
    const phi = Math.acos(unit(`star-${index}`, 3) * 2 - 1);
    positions[index * 3] = Math.sin(phi) * Math.cos(theta) * radius;
    positions[index * 3 + 1] = Math.sin(phi) * Math.sin(theta) * radius * 0.56;
    positions[index * 3 + 2] = Math.cos(phi) * radius;
    color.setHSL(0.56 + unit(`star-${index}`, 4) * 0.08, 0.34, 0.34 + unit(`star-${index}`, 5) * 0.28);
    colors[index * 3] = color.r;
    colors[index * 3 + 1] = color.g;
    colors[index * 3 + 2] = color.b;
    phases[index] = unit(`star-${index}`, 6) * Math.PI * 2;
    sizes[index] = 0.34 + unit(`star-${index}`, 7) * 0.42;
  }
  const geometry = track(new THREE.BufferGeometry());
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute("phase", new THREE.BufferAttribute(phases, 1));
  geometry.setAttribute("sizeScale", new THREE.BufferAttribute(sizes, 1));
  const stars = new THREE.Points(
    geometry,
    track(createTwinkleStarMaterial({ pixelRatio: quality.pixelRatio })),
  );
  stars.userData.baseOpacity = 0.34;
  scene.add(stars);

  const field = createDepthField({ track, quality });
  scene.add(field);

  const nebula = createAmbientNebula({ track, quality });
  nebula.userData.baseColor = nebula.material.color.clone();
  scene.add(nebula);

  const lightShafts = createVolumetricLightShafts({ track, quality });
  scene.add(lightShafts);

  const haze = new THREE.Mesh(
    track(new THREE.SphereGeometry(128, 48, 24)),
    track(
      new THREE.MeshBasicMaterial({
        color: 0x173142,
        transparent: true,
        opacity: 0.035,
        blending: THREE.AdditiveBlending,
        side: THREE.BackSide,
        depthWrite: false,
      }),
    ),
  );
  haze.scale.set(1.6, 0.86, 1.1);
  haze.userData.baseOpacity = haze.material.opacity;
  haze.userData.baseColor = haze.material.color.clone();
  scene.add(haze);
  const focalMist = createFocalMist({ track, quality });
  scene.add(focalMist);
  const aurora = createAuroraRibbons({ track, quality });
  scene.add(aurora);
  const motes = createForegroundMotes({ track, quality });
  scene.add(motes);
  return { stars, field, nebula, lightShafts, haze, focalMist, aurora, motes };
}

function createAmbientNebula({ track, quality }) {
  const texture = track(createAmbientNebulaTexture());
  const material = track(
    new THREE.SpriteMaterial({
      map: texture,
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: false,
    }),
  );
  const sprite = new THREE.Sprite(material);
  sprite.position.set(0, 0, -92);
  sprite.scale.set(142, 80, 1);
  sprite.userData.baseOpacity = (quality.name === "cinematic" ? 0.088 : 0.044) * quality.fieldRatio;
  return sprite;
}

function createAmbientNebulaTexture() {
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  context.clearRect(0, 0, size, size);
  context.globalCompositeOperation = "screen";

  const clouds = [
    { x: 178, y: 230, radius: 218, core: "rgba(85,199,255,0.16)", edge: "rgba(85,199,255,0.035)" },
    { x: 336, y: 174, radius: 184, core: "rgba(255,242,189,0.11)", edge: "rgba(255,242,189,0.03)" },
    { x: 296, y: 336, radius: 232, core: "rgba(167,240,194,0.085)", edge: "rgba(167,240,194,0.024)" },
    { x: 98, y: 350, radius: 162, core: "rgba(255,138,91,0.052)", edge: "rgba(255,138,91,0.014)" },
  ];

  for (const cloud of clouds) {
    const gradient = context.createRadialGradient(cloud.x, cloud.y, 0, cloud.x, cloud.y, cloud.radius);
    gradient.addColorStop(0, cloud.core);
    gradient.addColorStop(0.52, cloud.edge);
    gradient.addColorStop(1, "rgba(0,0,0,0)");
    context.fillStyle = gradient;
    context.fillRect(0, 0, size, size);
  }

  for (let index = 0; index < 96; index += 1) {
    const seed = `nebula:${index}`;
    const x = unit(seed, 1) * size;
    const y = unit(seed, 2) * size;
    const radius = 1.2 + unit(seed, 3) * 4.4;
    const alpha = 0.008 + unit(seed, 4) * 0.024;
    const gradient = context.createRadialGradient(x, y, 0, x, y, radius);
    gradient.addColorStop(0, `rgba(255,255,255,${alpha})`);
    gradient.addColorStop(1, "rgba(255,255,255,0)");
    context.fillStyle = gradient;
    context.beginPath();
    context.arc(x, y, radius, 0, Math.PI * 2);
    context.fill();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function createVolumetricLightShafts({ track, quality }) {
  const group = new THREE.Group();
  group.position.set(0, 2, -72);
  group.rotation.set(-0.04, 0.02, 0);
  group.userData.shafts = [];
  const texture = track(createLightShaftTexture());
  const colors = [0x79d8ff, 0xfff2bd, 0xa7f0c2, 0xff8a5b];
  const count = Math.max(3, Math.round(5 * quality.fieldRatio));

  for (let index = 0; index < count; index += 1) {
    const seed = `shaft:${index}`;
    const material = track(
      new THREE.SpriteMaterial({
        map: texture,
        color: colors[index % colors.length],
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: false,
        rotation: -0.5 + unit(seed, 1) * 1.0,
      }),
    );
    const sprite = new THREE.Sprite(material);
    const x = (unit(seed, 2) - 0.5) * 44;
    const y = -5 + unit(seed, 3) * 18;
    const z = -index * 5.8 + unit(seed, 4) * 6;
    sprite.position.set(x, y, z);
    sprite.scale.set(12 + unit(seed, 5) * 18, 54 + unit(seed, 6) * 36, 1);
    group.add(sprite);
    group.userData.shafts.push({
      sprite,
      material,
      baseColor: material.color.clone(),
      x,
      y,
      z,
      baseOpacity: (0.032 + unit(seed, 7) * 0.034) * (quality.name === "cinematic" ? 1 : 0.34),
      phase: unit(seed, 8) * Math.PI * 2,
      speed: 0.18 + unit(seed, 9) * 0.18,
      drift: 0.44 + unit(seed, 10) * 1.1,
    });
  }

  return group;
}

function createLightShaftTexture() {
  const width = 160;
  const height = 512;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  context.clearRect(0, 0, width, height);

  const vertical = context.createLinearGradient(0, 0, 0, height);
  vertical.addColorStop(0, "rgba(255,255,255,0)");
  vertical.addColorStop(0.18, "rgba(255,255,255,0.065)");
  vertical.addColorStop(0.46, "rgba(255,255,255,0.22)");
  vertical.addColorStop(0.72, "rgba(255,255,255,0.075)");
  vertical.addColorStop(1, "rgba(255,255,255,0)");
  context.fillStyle = vertical;
  context.fillRect(0, 0, width, height);

  context.globalCompositeOperation = "destination-in";
  const horizontal = context.createLinearGradient(0, 0, width, 0);
  horizontal.addColorStop(0, "rgba(255,255,255,0)");
  horizontal.addColorStop(0.38, "rgba(255,255,255,0.22)");
  horizontal.addColorStop(0.5, "rgba(255,255,255,0.85)");
  horizontal.addColorStop(0.62, "rgba(255,255,255,0.22)");
  horizontal.addColorStop(1, "rgba(255,255,255,0)");
  context.fillStyle = horizontal;
  context.fillRect(0, 0, width, height);

  context.globalCompositeOperation = "screen";
  for (let index = 0; index < 18; index += 1) {
    const y = unit(`shaft-grain:${index}`, 1) * height;
    const alpha = 0.01 + unit(`shaft-grain:${index}`, 2) * 0.022;
    const line = context.createLinearGradient(0, y, width, y);
    line.addColorStop(0, "rgba(255,255,255,0)");
    line.addColorStop(0.48, `rgba(255,255,255,${alpha})`);
    line.addColorStop(1, "rgba(255,255,255,0)");
    context.strokeStyle = line;
    context.lineWidth = 1 + unit(`shaft-grain:${index}`, 3) * 2.2;
    context.beginPath();
    context.moveTo(width * 0.2, y);
    context.lineTo(width * 0.8, y + (unit(`shaft-grain:${index}`, 4) - 0.5) * 18);
    context.stroke();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function createFocusApertureTexture() {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  const center = size / 2;
  context.clearRect(0, 0, size, size);
  context.globalCompositeOperation = "screen";

  const core = context.createRadialGradient(center, center, 0, center, center, center * 0.56);
  core.addColorStop(0, "rgba(255,255,255,0.11)");
  core.addColorStop(0.34, "rgba(158,231,255,0.055)");
  core.addColorStop(0.72, "rgba(158,231,255,0.012)");
  core.addColorStop(1, "rgba(0,0,0,0)");
  context.fillStyle = core;
  context.fillRect(0, 0, size, size);

  for (let ring = 0; ring < 3; ring += 1) {
    const radius = center * (0.28 + ring * 0.12);
    const alpha = 0.18 - ring * 0.045;
    const gradient = context.createRadialGradient(center, center, radius - 1, center, center, radius + 4);
    gradient.addColorStop(0, "rgba(255,255,255,0)");
    gradient.addColorStop(0.5, `rgba(202,244,255,${alpha})`);
    gradient.addColorStop(1, "rgba(255,255,255,0)");
    context.strokeStyle = gradient;
    context.lineWidth = 7 - ring * 1.6;
    context.beginPath();
    context.ellipse(center, center, radius * 1.16, radius * 0.68, 0, 0, Math.PI * 2);
    context.stroke();
  }

  for (let index = 0; index < 28; index += 1) {
    const seed = `focus-aperture:${index}`;
    const angle = (index / 28) * Math.PI * 2 + (unit(seed, 1) - 0.5) * 0.08;
    const inner = center * (0.23 + unit(seed, 2) * 0.12);
    const outer = center * (0.42 + unit(seed, 3) * 0.2);
    const alpha = 0.025 + unit(seed, 4) * 0.075;
    const x1 = center + Math.cos(angle) * inner * 1.08;
    const y1 = center + Math.sin(angle) * inner * 0.66;
    const x2 = center + Math.cos(angle + 0.08) * outer * 1.08;
    const y2 = center + Math.sin(angle + 0.08) * outer * 0.66;
    const line = context.createLinearGradient(x1, y1, x2, y2);
    line.addColorStop(0, "rgba(255,255,255,0)");
    line.addColorStop(0.55, `rgba(255,242,189,${alpha})`);
    line.addColorStop(1, "rgba(158,231,255,0)");
    context.strokeStyle = line;
    context.lineWidth = 1 + unit(seed, 5) * 1.8;
    context.beginPath();
    context.moveTo(x1, y1);
    context.lineTo(x2, y2);
    context.stroke();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function createFocalMist({ track, quality }) {
  const group = new THREE.Group();
  group.position.set(0, -2, -18);
  group.userData.mist = [];
  const texture = track(createFocalMistTexture());
  const colors = [0x79d8ff, 0xfff2bd, 0xa7f0c2];
  const count = Math.max(3, Math.round(6 * quality.fieldRatio));

  for (let index = 0; index < count; index += 1) {
    const seed = `focal-mist:${index}`;
    const material = track(
      new THREE.SpriteMaterial({
        map: texture,
        color: colors[index % colors.length],
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: false,
        rotation: unit(seed, 1) * Math.PI * 2,
      }),
    );
    const sprite = new THREE.Sprite(material);
    const x = (unit(seed, 2) - 0.5) * 44;
    const y = -2 + (unit(seed, 3) - 0.5) * 22;
    const z = -index * 3.8 + unit(seed, 4) * 3.5;
    const scaleX = 30 + unit(seed, 5) * 34;
    const scaleY = 12 + unit(seed, 6) * 18;
    sprite.position.set(x, y, z);
    sprite.scale.set(scaleX, scaleY, 1);
    group.add(sprite);
    group.userData.mist.push({
      sprite,
      baseX: x,
      baseY: y,
      baseOpacity: (0.018 + unit(seed, 7) * 0.024) * (quality.name === "cinematic" ? 1 : 0.42),
      baseColor: material.color.clone(),
      baseScaleX: scaleX,
      baseScaleY: scaleY,
      parallaxX: -1.6 - unit(seed, 11) * 2.8,
      parallaxY: -0.7 - unit(seed, 12) * 1.5,
      focusParallax: -0.012 - unit(seed, 13) * 0.018,
      depthBloom: 0.45 + unit(seed, 14) * 0.55,
      depthPresence: 0.82 + Math.max(0, z) * 0.014,
      depthScale: 0.92 + Math.max(0, z) * 0.008,
      phase: unit(seed, 8) * Math.PI * 2,
      speed: 0.12 + unit(seed, 9) * 0.16,
      drift: 0.6 + unit(seed, 10) * 1.8,
    });
  }

  return group;
}

function createFocalMistTexture() {
  const width = 512;
  const height = 192;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  context.clearRect(0, 0, width, height);
  context.globalCompositeOperation = "screen";

  const horizontal = context.createLinearGradient(0, 0, width, 0);
  horizontal.addColorStop(0, "rgba(255,255,255,0)");
  horizontal.addColorStop(0.28, "rgba(255,255,255,0.11)");
  horizontal.addColorStop(0.5, "rgba(255,255,255,0.24)");
  horizontal.addColorStop(0.72, "rgba(255,255,255,0.1)");
  horizontal.addColorStop(1, "rgba(255,255,255,0)");
  context.fillStyle = horizontal;
  context.fillRect(0, 0, width, height);

  context.globalCompositeOperation = "destination-in";
  const vertical = context.createLinearGradient(0, 0, 0, height);
  vertical.addColorStop(0, "rgba(255,255,255,0)");
  vertical.addColorStop(0.36, "rgba(255,255,255,0.42)");
  vertical.addColorStop(0.5, "rgba(255,255,255,0.92)");
  vertical.addColorStop(0.66, "rgba(255,255,255,0.42)");
  vertical.addColorStop(1, "rgba(255,255,255,0)");
  context.fillStyle = vertical;
  context.fillRect(0, 0, width, height);

  context.globalCompositeOperation = "screen";
  for (let index = 0; index < 44; index += 1) {
    const seed = `mist-grain:${index}`;
    const x = unit(seed, 1) * width;
    const y = height * (0.34 + unit(seed, 2) * 0.32);
    const radiusX = 18 + unit(seed, 3) * 48;
    const radiusY = 4 + unit(seed, 4) * 14;
    const alpha = 0.012 + unit(seed, 5) * 0.034;
    const gradient = context.createRadialGradient(x, y, 0, x, y, radiusX);
    gradient.addColorStop(0, `rgba(255,255,255,${alpha})`);
    gradient.addColorStop(1, "rgba(255,255,255,0)");
    context.save();
    context.scale(1, radiusY / radiusX);
    context.fillStyle = gradient;
    context.beginPath();
    context.arc(x, y / (radiusY / radiusX), radiusX, 0, Math.PI * 2);
    context.fill();
    context.restore();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function createForegroundMotes({ track, quality }) {
  const group = new THREE.Group();
  group.position.z = 4;
  group.userData.motes = [];
  const texture = track(createRadialGlowTexture());
  const count = Math.max(8, Math.round(26 * quality.companionRatio));
  const colorA = new THREE.Color(0x79d8ff);
  const colorB = new THREE.Color(0xfff2bd);

  for (let index = 0; index < count; index += 1) {
    const seed = `mote-${index}`;
    const material = track(
      new THREE.SpriteMaterial({
        map: texture,
        color: colorA.clone().lerp(colorB, unit(seed, 5) * 0.34),
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: false,
      }),
    );
    const sprite = new THREE.Sprite(material);
    const x = (unit(seed, 1) - 0.5) * 78;
    const y = (unit(seed, 2) - 0.5) * 46;
    const z = -12 + unit(seed, 3) * 34;
    const scale = 0.34 + unit(seed, 4) * 1.65;
    sprite.position.set(x, y, z);
    sprite.scale.setScalar(scale);
    group.add(sprite);
    group.userData.motes.push({
      sprite,
      x,
      y,
      z,
      baseScale: scale,
      baseOpacity: (0.028 + unit(seed, 6) * 0.072) * (quality.name === "cinematic" ? 1 : 0.42),
      phase: unit(seed, 7) * Math.PI * 2,
      speed: 0.16 + unit(seed, 8) * 0.22,
      drift: 0.38 + unit(seed, 9) * 0.86,
      parallaxX: -2.4 - unit(seed, 10) * 4.2,
      parallaxY: -1.1 - unit(seed, 11) * 2.1,
      depthWeight: 0.35 + unit(seed, 12) * 0.65,
      depthPresence: 0.74 + Math.max(0, z) * 0.016,
      depthScale: 0.82 + Math.max(0, z) * 0.012,
    });
  }

  return group;
}

function createTwinkleStarMaterial({ pixelRatio }) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 0.34 },
      uPixelRatio: { value: pixelRatio || 1 },
      uFocusPoint: { value: new THREE.Vector2(0.5, 0.5) },
      uFocusStrength: { value: 0 },
      uPointerPoint: { value: new THREE.Vector2(0.5, 0.5) },
      uPointerStrength: { value: 0 },
    },
    vertexShader: `
      attribute float phase;
      attribute float sizeScale;
      varying vec3 vColor;
      varying float vAlpha;
      uniform float uTime;
      uniform float uPixelRatio;
      uniform vec2 uFocusPoint;
      uniform float uFocusStrength;
      uniform vec2 uPointerPoint;
      uniform float uPointerStrength;

      void main() {
        vColor = color;
        float pulse = sin(uTime * (0.42 + phase * 0.035) + phase);
        float glint = sin(uTime * 1.18 + phase * 2.7);
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        vec4 clipPosition = projectionMatrix * mvPosition;
        vec2 screenPosition = clipPosition.xy / max(0.0001, clipPosition.w) * 0.5 + 0.5;
        vec2 focusDelta = screenPosition - uFocusPoint;
        float focusDistance = length(focusDelta);
        float gravityRing = smoothstep(0.62, 0.08, focusDistance) * smoothstep(0.015, 0.18, focusDistance) * uFocusStrength;
        vec2 pointerDelta = screenPosition - uPointerPoint;
        float pointerDistance = length(pointerDelta);
        float pointerRipple = smoothstep(0.42, 0.02, pointerDistance) * smoothstep(0.0, 0.08, pointerDistance) * uPointerStrength;
        float shimmer = 0.72 + sin(uTime * 0.74 + phase * 3.1) * 0.18;
        clipPosition.xy -= normalize(focusDelta + vec2(0.0001)) * gravityRing * shimmer * clipPosition.w * 0.018;
        clipPosition.xy -= normalize(pointerDelta + vec2(0.0001)) * pointerRipple * shimmer * clipPosition.w * 0.0065;
        vAlpha = 0.68 + pulse * 0.22 + max(0.0, glint) * (0.1 + gravityRing * 0.28 + pointerRipple * 0.16) + gravityRing * 0.26 + pointerRipple * 0.16;
        gl_PointSize = sizeScale * uPixelRatio * (118.0 / max(24.0, -mvPosition.z)) * (1.0 + gravityRing * 0.46 + pointerRipple * 0.2);
        gl_Position = clipPosition;
      }
    `,
    fragmentShader: `
      varying vec3 vColor;
      varying float vAlpha;
      uniform float uOpacity;

      void main() {
        vec2 coord = gl_PointCoord - 0.5;
        float distanceToCenter = length(coord);
        float core = smoothstep(0.5, 0.0, distanceToCenter);
        float sparkle = smoothstep(0.18, 0.0, abs(coord.x)) * smoothstep(0.5, 0.0, abs(coord.y));
        sparkle += smoothstep(0.18, 0.0, abs(coord.y)) * smoothstep(0.5, 0.0, abs(coord.x));
        float alpha = uOpacity * vAlpha * min(1.0, core + sparkle * 0.18);
        gl_FragColor = vec4(vColor, alpha);
      }
    `,
    vertexColors: true,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: true,
  });
}

function createAuroraRibbons({ track, quality }) {
  const group = new THREE.Group();
  group.position.set(-10, 4, -78);
  group.rotation.set(-0.08, 0.12, -0.08);
  group.userData.ribbons = [];
  group.userData.sparks = [];
  const sparkTexture = track(createRadialGlowTexture());

  const ribbonCount = Math.max(2, Math.round(4 * quality.fieldRatio));
  for (let index = 0; index < ribbonCount; index += 1) {
    const seed = `aurora:${index}`;
    const points = [];
    const width = 52 + unit(seed, 1) * 34;
    const y = -18 + index * 10 + unit(seed, 2) * 8;
    const z = -index * 7 + unit(seed, 3) * 8;
    for (let step = 0; step < 7; step += 1) {
      const progress = step / 6;
      points.push(
        new THREE.Vector3(
          -width * 0.5 + width * progress,
          y + Math.sin(progress * Math.PI * 2 + unit(seed, 4) * Math.PI) * (4.5 + index * 0.9),
          z + Math.cos(progress * Math.PI * 1.4 + index) * 8,
        ),
      );
    }
    const curve = new THREE.CatmullRomCurve3(points);
    const color = new THREE.Color(index % 2 ? 0x55c7ff : 0xa7f0c2).lerp(new THREE.Color(0xfff2bd), unit(seed, 5) * 0.2);
    const tubeMaterial = track(
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true,
      }),
    );
    const tube = new THREE.Mesh(track(new THREE.TubeGeometry(curve, 48, 0.065 + unit(seed, 6) * 0.035, 5, false)), tubeMaterial);
    group.add(tube);
    group.userData.ribbons.push({
      material: tubeMaterial,
      baseOpacity: (0.055 + index * 0.012) * (quality.name === "cinematic" ? 1 : 0.58),
      speed: 0.28 + unit(seed, 7) * 0.18,
      phase: unit(seed, 8) * Math.PI * 2,
    });

    if (unit(seed, 9) <= quality.flowRatio) {
      const sparkMaterial = track(
        new THREE.SpriteMaterial({
          map: sparkTexture,
          color,
          transparent: true,
          opacity: 0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          depthTest: true,
        }),
      );
      const sprite = new THREE.Sprite(sparkMaterial);
      sprite.scale.setScalar(1.3);
      group.add(sprite);
      group.userData.sparks.push({
        sprite,
        curve,
        baseOpacity: quality.name === "cinematic" ? 0.22 : 0.12,
        baseScale: 1.3 + unit(seed, 10) * 0.7,
        speed: (0.035 + unit(seed, 11) * 0.02) * quality.motionScale,
        phase: unit(seed, 12),
      });
    }
  }

  return group;
}

function createDepthField({ track, quality }) {
  const group = new THREE.Group();
  group.position.set(8, -2, -58);
  group.rotation.x = -0.18;

  const linePositions = [];
  const lineColors = [];
  const pointPositions = [];
  const baseColor = new THREE.Color(0x4a9ec2);
  const fadeColor = new THREE.Color(0x182c3a);
  const rings = Math.max(5, Math.round(9 * quality.fieldRatio));
  const segments = Math.max(48, Math.round(112 * quality.fieldRatio));

  for (let ring = 0; ring < rings; ring += 1) {
    const radius = 22 + ring * 10.5;
    const yScale = 0.38 + ring * 0.018;
    const zOffset = -ring * 3.8;
    for (let index = 0; index < segments; index += 1) {
      const startAngle = (index / segments) * Math.PI * 2;
      const endAngle = ((index + 1) / segments) * Math.PI * 2;
      if (unit(`field:${ring}:${index}`, 1) < 0.2) {
        continue;
      }
      const start = depthFieldPoint(startAngle, radius, yScale, zOffset, ring);
      const end = depthFieldPoint(endAngle, radius, yScale, zOffset, ring);
      const colorA = baseColor.clone().lerp(fadeColor, Math.min(0.82, ring / rings + unit(`field:${ring}:${index}`, 2) * 0.16));
      const colorB = baseColor.clone().lerp(fadeColor, Math.min(0.88, ring / rings + unit(`field:${ring}:${index}`, 3) * 0.18));
      pushLineSegment(linePositions, lineColors, start, end, colorA, colorB);
      if (index % 7 === 0) {
        pointPositions.push(start.x, start.y, start.z);
      }
    }
  }

  for (let spoke = 0; spoke < 28; spoke += 1) {
    const angle = (spoke / 28) * Math.PI * 2 + unit(`field-spoke:${spoke}`, 4) * 0.08;
    const start = depthFieldPoint(angle, 20, 0.38, 0, 0);
    const end = depthFieldPoint(angle, 108 + unit(`field-spoke:${spoke}`, 5) * 16, 0.5, -28, rings);
    const colorA = baseColor.clone().multiplyScalar(0.58);
    const colorB = fadeColor.clone().multiplyScalar(0.82);
    pushLineSegment(linePositions, lineColors, start, end, colorA, colorB);
  }

  const lineGeometry = track(new THREE.BufferGeometry());
  lineGeometry.setAttribute("position", new THREE.Float32BufferAttribute(linePositions, 3));
  lineGeometry.setAttribute("color", new THREE.Float32BufferAttribute(lineColors, 3));
  const lineMaterial = track(
    new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.17,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true,
    }),
  );
  group.add(new THREE.LineSegments(lineGeometry, lineMaterial));

  const pointGeometry = track(new THREE.BufferGeometry());
  pointGeometry.setAttribute("position", new THREE.Float32BufferAttribute(pointPositions, 3));
  const pointMaterial = track(
    new THREE.PointsMaterial({
      color: 0x5ac8fa,
      size: 0.34,
      transparent: true,
      opacity: 0.22,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true,
      sizeAttenuation: true,
    }),
  );
  group.add(new THREE.Points(pointGeometry, pointMaterial));
  group.userData.sweeps = [];
  group.userData.foregroundArcs = [];
  group.userData.runners = [];
  const sweepCount = Math.max(1, Math.round(3 * quality.fieldRatio));
  for (let index = 0; index < sweepCount; index += 1) {
    const sweepGeometry = track(createDepthFieldSweepGeometry({ radius: 44 + index * 13, yScale: 0.42 + index * 0.03, zOffset: -12 - index * 5, track }));
    const sweepMaterial = track(
      new THREE.LineBasicMaterial({
        color: index % 2 ? 0xfff2bd : 0x79d8ff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true,
      }),
    );
    const sweep = new THREE.Line(sweepGeometry, sweepMaterial);
    sweep.rotation.z = unit(`field-sweep:${index}`, 1) * Math.PI * 2;
    group.add(sweep);
    group.userData.sweeps.push({
      sweep,
      material: sweepMaterial,
      baseOpacity: (0.026 + index * 0.008) * (quality.name === "cinematic" ? 1 : 0.45),
      speed: (0.0014 + unit(`field-sweep:${index}`, 2) * 0.0012) * (unit(`field-sweep:${index}`, 3) > 0.5 ? 1 : -1),
      phase: unit(`field-sweep:${index}`, 4) * Math.PI * 2,
    });
  }
  const arcCount = Math.max(2, Math.round(5 * quality.fieldRatio));
  for (let index = 0; index < arcCount; index += 1) {
    const arcGeometry = track(createDepthFieldSweepGeometry({ radius: 36 + index * 11, yScale: 0.34 + index * 0.025, zOffset: 7 + index * 2.4, track }));
    const arcMaterial = track(
      new THREE.LineBasicMaterial({
        color: index % 2 ? 0xa7f0c2 : 0x79d8ff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: false,
      }),
    );
    const arc = new THREE.Line(arcGeometry, arcMaterial);
    arc.rotation.z = unit(`field-foreground:${index}`, 1) * Math.PI * 2;
    arc.position.set((unit(`field-foreground:${index}`, 2) - 0.5) * 8, (unit(`field-foreground:${index}`, 3) - 0.5) * 3, 0);
    group.add(arc);
    group.userData.foregroundArcs.push({
      arc,
      material: arcMaterial,
      baseX: arc.position.x,
      baseY: arc.position.y,
      baseOpacity: (0.014 + index * 0.003) * (quality.name === "cinematic" ? 1 : 0.38),
      speed: (0.002 + unit(`field-foreground:${index}`, 4) * 0.0016) * (unit(`field-foreground:${index}`, 5) > 0.5 ? 1 : -1),
      phase: unit(`field-foreground:${index}`, 6) * Math.PI * 2,
      drift: 0.4 + unit(`field-foreground:${index}`, 7) * 1.2,
    });
  }
  const runnerTexture = track(createRadialGlowTexture());
  const runnerCount = Math.max(3, Math.round(11 * quality.fieldRatio));
  for (let index = 0; index < runnerCount; index += 1) {
    const seed = `field-runner:${index}`;
    const ring = 1 + Math.floor(unit(seed, 1) * Math.max(2, rings - 1));
    const radius = 22 + ring * 10.5;
    const yScale = 0.38 + ring * 0.018;
    const zOffset = -ring * 3.8;
    const material = track(
      new THREE.SpriteMaterial({
        map: runnerTexture,
        color: unit(seed, 2) > 0.62 ? 0xfff2bd : 0x79d8ff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true,
      }),
    );
    const sprite = new THREE.Sprite(material);
    sprite.visible = true;
    sprite.scale.setScalar(0.82);
    group.add(sprite);
    group.userData.runners.push({
      sprite,
      radius,
      yScale,
      zOffset,
      ring,
      angleOffset: unit(seed, 3) * Math.PI * 2,
      phase: unit(seed, 4),
      speed: (0.018 + unit(seed, 5) * 0.026) * quality.motionScale,
      baseOpacity: (0.072 + unit(seed, 6) * 0.068) * (quality.name === "cinematic" ? 1 : 0.42),
      baseScale: 0.56 + unit(seed, 7) * 0.74,
    });
  }
  group.userData.materials = [
    { material: lineMaterial, baseOpacity: lineMaterial.opacity, baseColor: lineMaterial.color.clone(), tintWeight: 0.18 },
    { material: pointMaterial, baseOpacity: pointMaterial.opacity, baseColor: pointMaterial.color.clone(), tintWeight: 0.32, baseSize: pointMaterial.size },
  ];

  return group;
}

function createDepthFieldSweepGeometry({ radius, yScale, zOffset, track }) {
  const positions = [];
  const arc = Math.PI * 0.72;
  const start = -arc * 0.5;
  const segments = 42;
  for (let index = 0; index <= segments; index += 1) {
    const progress = index / segments;
    const angle = start + progress * arc;
    const lift = Math.sin(progress * Math.PI) * 2.8;
    positions.push(Math.cos(angle) * radius, Math.sin(angle) * radius * yScale, zOffset + lift);
  }
  const geometry = track(new THREE.BufferGeometry());
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  return geometry;
}

function depthFieldPoint(angle, radius, yScale, zOffset, ring) {
  const wobble = Math.sin(angle * 3 + ring * 0.6) * 1.8;
  return new THREE.Vector3(
    Math.cos(angle) * (radius + wobble),
    Math.sin(angle) * radius * yScale,
    zOffset + Math.sin(angle * 1.4 + ring) * 2.2,
  );
}

function createRadialGlowTexture() {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  const gradient = context.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gradient.addColorStop(0, "rgba(255,255,255,0.92)");
  gradient.addColorStop(0.18, "rgba(255,255,255,0.48)");
  gradient.addColorStop(0.48, "rgba(255,255,255,0.12)");
  gradient.addColorStop(1, "rgba(255,255,255,0)");
  context.fillStyle = gradient;
  context.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function createCellularVeilTexture() {
  const size = 192;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  const center = size / 2;
  const gradient = context.createRadialGradient(center, center, 0, center, center, center);
  gradient.addColorStop(0, "rgba(255,255,255,0.18)");
  gradient.addColorStop(0.24, "rgba(255,255,255,0.105)");
  gradient.addColorStop(0.62, "rgba(255,255,255,0.05)");
  gradient.addColorStop(1, "rgba(255,255,255,0)");
  context.fillStyle = gradient;
  context.fillRect(0, 0, size, size);
  context.globalCompositeOperation = "screen";
  for (let index = 0; index < 42; index += 1) {
    const angle = unit(`veil-${index}`, 1) * Math.PI * 2;
    const distance = Math.pow(unit(`veil-${index}`, 2), 0.72) * center * 0.82;
    const x = center + Math.cos(angle) * distance;
    const y = center + Math.sin(angle) * distance * 0.72;
    const radius = 5 + unit(`veil-${index}`, 3) * 18;
    const opacity = 0.02 + unit(`veil-${index}`, 4) * 0.04;
    const spot = context.createRadialGradient(x, y, 0, x, y, radius);
    spot.addColorStop(0, `rgba(255,255,255,${opacity})`);
    spot.addColorStop(1, "rgba(255,255,255,0)");
    context.fillStyle = spot;
    context.beginPath();
    context.arc(x, y, radius, 0, Math.PI * 2);
    context.fill();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function createClusterCoronaTexture() {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  const center = size / 2;
  const core = context.createRadialGradient(center, center, size * 0.08, center, center, center);
  core.addColorStop(0, "rgba(255,255,255,0.09)");
  core.addColorStop(0.36, "rgba(255,255,255,0.11)");
  core.addColorStop(0.67, "rgba(255,255,255,0.052)");
  core.addColorStop(1, "rgba(255,255,255,0)");
  context.fillStyle = core;
  context.fillRect(0, 0, size, size);

  context.globalCompositeOperation = "screen";
  for (let index = 0; index < 58; index += 1) {
    const angle = (index / 58) * Math.PI * 2 + (unit(`corona:${index}`, 1) - 0.5) * 0.22;
    const distance = center * (0.34 + unit(`corona:${index}`, 2) * 0.46);
    const x = center + Math.cos(angle) * distance;
    const y = center + Math.sin(angle) * distance * (0.74 + unit(`corona:${index}`, 3) * 0.18);
    const radius = 7 + unit(`corona:${index}`, 4) * 22;
    const alpha = 0.012 + unit(`corona:${index}`, 5) * 0.04;
    const spot = context.createRadialGradient(x, y, 0, x, y, radius);
    spot.addColorStop(0, `rgba(255,255,255,${alpha})`);
    spot.addColorStop(1, "rgba(255,255,255,0)");
    context.fillStyle = spot;
    context.beginPath();
    context.arc(x, y, radius, 0, Math.PI * 2);
    context.fill();
  }

  context.globalCompositeOperation = "destination-in";
  const mask = context.createRadialGradient(center, center, size * 0.12, center, center, center);
  mask.addColorStop(0, "rgba(255,255,255,0.6)");
  mask.addColorStop(0.55, "rgba(255,255,255,0.95)");
  mask.addColorStop(1, "rgba(255,255,255,0)");
  context.fillStyle = mask;
  context.fillRect(0, 0, size, size);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function createCellGlintTexture() {
  const size = 96;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  const center = size / 2;
  const core = context.createRadialGradient(center, center, 0, center, center, center);
  core.addColorStop(0, "rgba(255,255,255,0.92)");
  core.addColorStop(0.14, "rgba(255,255,255,0.42)");
  core.addColorStop(0.34, "rgba(255,255,255,0.12)");
  core.addColorStop(1, "rgba(255,255,255,0)");
  context.fillStyle = core;
  context.fillRect(0, 0, size, size);

  context.globalCompositeOperation = "screen";
  const ray = context.createLinearGradient(0, center, size, center);
  ray.addColorStop(0, "rgba(255,255,255,0)");
  ray.addColorStop(0.44, "rgba(255,255,255,0.12)");
  ray.addColorStop(0.5, "rgba(255,255,255,0.36)");
  ray.addColorStop(0.56, "rgba(255,255,255,0.12)");
  ray.addColorStop(1, "rgba(255,255,255,0)");
  context.fillStyle = ray;
  context.fillRect(0, center - 1, size, 2);
  context.save();
  context.translate(center, center);
  context.rotate(Math.PI / 2);
  context.fillStyle = ray;
  context.fillRect(-center, -1, size, 2);
  context.restore();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function createContactShadowTexture() {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  const center = size / 2;
  const gradient = context.createRadialGradient(center, center, 0, center, center, center);
  gradient.addColorStop(0, "rgba(0,0,0,0.42)");
  gradient.addColorStop(0.28, "rgba(0,0,0,0.2)");
  gradient.addColorStop(0.62, "rgba(0,0,0,0.06)");
  gradient.addColorStop(1, "rgba(0,0,0,0)");
  context.fillStyle = gradient;
  context.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function createRippleTexture() {
  const size = 192;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  const center = size / 2;
  const gradient = context.createRadialGradient(center, center, size * 0.24, center, center, size * 0.5);
  gradient.addColorStop(0, "rgba(255,255,255,0)");
  gradient.addColorStop(0.52, "rgba(255,255,255,0)");
  gradient.addColorStop(0.67, "rgba(255,255,255,0.78)");
  gradient.addColorStop(0.75, "rgba(255,255,255,0.16)");
  gradient.addColorStop(1, "rgba(255,255,255,0)");
  context.fillStyle = gradient;
  context.fillRect(0, 0, size, size);

  context.strokeStyle = "rgba(255,255,255,0.28)";
  context.lineWidth = 1.4;
  context.beginPath();
  context.arc(center, center, size * 0.34, 0, Math.PI * 2);
  context.stroke();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function createNodeAura({ node, baseScale, isWholeOrganism, isProteinFold, texture, track }) {
  if (node.role === "unchanged" && !node.reviewPriority && !node.isBoundary && !node.isTest) {
    return null;
  }
  const color = node.reviewPriority ? 0xfff2bd : node.role === "changed" ? 0xff7f5f : node.role === "impacted" ? 0x5ad0ff : node.isTest ? 0xa7f0c2 : 0xf6c86a;
  const opacity = node.role === "changed" ? 0.28 : node.role === "impacted" ? 0.2 : node.reviewPriority ? 0.24 : 0.13;
  const size = baseScale * (isProteinFold ? 5.8 : isWholeOrganism ? 4.6 : 6.2);
  const aura = new THREE.Sprite(
    track(
      new THREE.SpriteMaterial({
        map: texture,
        color,
        transparent: true,
        opacity,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true,
      }),
    ),
  );
  aura.scale.setScalar(size);
  aura.userData.baseScale = size;
  return aura;
}

function createCellGlint({ node, baseScale, isWholeOrganism, isProteinFold, texture, track }) {
  const notable = node.role === "changed" || node.role === "impacted" || node.reviewPriority || node.isBoundary || node.isTest || node.riskTraits?.length;
  if (!notable) {
    return null;
  }

  const color = node.reviewPriority ? 0xfff2bd : node.role === "changed" ? 0xffd4bd : node.role === "impacted" ? 0xcaf4ff : node.isTest ? 0xd8ffe8 : 0xffefbd;
  const opacity = isWholeOrganism ? 0.12 : node.role === "changed" ? 0.2 : 0.15;
  const scale = baseScale * (isProteinFold ? 1.5 : isWholeOrganism ? 1.05 : 1.34);
  const glint = new THREE.Sprite(
    track(
      new THREE.SpriteMaterial({
        map: texture,
        color,
        transparent: true,
        opacity,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true,
      }),
    ),
  );
  glint.position.set(baseScale * -0.24, baseScale * 0.32, baseScale * 0.38);
  glint.scale.setScalar(scale);
  glint.userData.baseScale = scale;
  return glint;
}

function createCellOrbitals({ node, baseScale, isWholeOrganism, isProteinFold, texture, quality, track }) {
  const notable = node.role === "changed" || node.reviewPriority || node.riskTraits?.length || (!isWholeOrganism && node.role === "impacted" && node.impactDepth <= 1);
  if (!notable || quality.name === "reduced-motion") {
    return [];
  }

  const count = node.reviewPriority || node.role === "changed" ? (quality.name === "cinematic" ? 3 : 1) : quality.name === "cinematic" ? 2 : 1;
  const orbitals = [];
  for (let index = 0; index < count; index += 1) {
    const seed = `cell-orbital:${node.path}:${index}`;
    const color = node.reviewPriority ? 0xfff2bd : node.role === "changed" ? 0xffb99e : node.role === "impacted" ? 0x9ee7ff : 0xa7f0c2;
    const material = track(
      new THREE.SpriteMaterial({
        map: texture,
        color,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true,
      }),
    );
    const sprite = new THREE.Sprite(material);
    const radius = baseScale * (isProteinFold ? 1.34 : isWholeOrganism ? 1.08 : 1.22) * (0.82 + unit(seed, 1) * 0.42);
    const baseScaleValue = baseScale * (isProteinFold ? 0.26 : isWholeOrganism ? 0.16 : 0.22) * (0.72 + unit(seed, 2) * 0.58);
    sprite.scale.setScalar(baseScaleValue);
    sprite.visible = true;
    orbitals.push({
      sprite,
      radiusX: radius,
      radiusY: radius * (0.52 + unit(seed, 3) * 0.18),
      depth: baseScale * (0.32 + unit(seed, 4) * 0.44),
      z: baseScale * (unit(seed, 5) - 0.5) * 0.52,
      phase: unit(seed, 6) * Math.PI * 2,
      speed: (0.78 + unit(seed, 7) * 0.72) * (unit(seed, 8) > 0.5 ? 1 : -1),
      twinkle: 1.7 + unit(seed, 9) * 1.4,
      baseOpacity: (node.reviewPriority ? 0.18 : node.role === "changed" ? 0.16 : 0.12) * (quality.name === "cinematic" ? 1 : 0.62),
      baseScale: baseScaleValue,
    });
  }
  return orbitals;
}

function createCellContactShadow({ node, baseScale, isWholeOrganism, isProteinFold, texture, track }) {
  const notable = node.role === "changed" || node.role === "impacted" || node.reviewPriority || node.isBoundary || node.isTest || node.riskTraits?.length;
  if (!notable || isWholeOrganism) {
    return null;
  }

  const opacity = node.role === "changed" ? 0.16 : node.role === "impacted" ? 0.12 : 0.1;
  const scale = baseScale * (isProteinFold ? 2.25 : 2.65);
  const shadow = new THREE.Sprite(
    track(
      new THREE.SpriteMaterial({
        map: texture,
        color: 0x02070a,
        transparent: true,
        opacity,
        blending: THREE.NormalBlending,
        depthWrite: false,
        depthTest: true,
      }),
    ),
  );
  shadow.position.set(0, -baseScale * 0.14, -baseScale * 0.42);
  shadow.scale.set(scale * 1.18, scale * 0.62, 1);
  shadow.userData.baseScale = scale;
  shadow.userData.baseScaleX = scale * 1.18;
  shadow.userData.baseScaleY = scale * 0.62;
  return shadow;
}

function createDepthAnchorLayer({ organism, texture, isProteinFold, isWholeOrganism, quality, track }) {
  if (quality.name === "reduced-motion") {
    return null;
  }

  const group = new THREE.Group();
  const baseWidth = isProteinFold ? 46 : isWholeOrganism ? 64 : 42;
  const baseHeight = isProteinFold ? 18 : isWholeOrganism ? 24 : 15;
  const baseY = isProteinFold ? -5.2 : isWholeOrganism ? -6.6 : -4.2;
  group.position.set(0, baseY, isProteinFold ? -6 : -8);
  group.rotation.z = -0.08;

  const cool = new THREE.Sprite(
    track(
      new THREE.SpriteMaterial({
        map: texture,
        color: 0x183849,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true,
      }),
    ),
  );
  cool.scale.set(baseWidth, baseHeight, 1);
  group.add(cool);

  const warm = new THREE.Sprite(
    track(
      new THREE.SpriteMaterial({
        map: texture,
        color: 0x5a4522,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true,
      }),
    ),
  );
  warm.position.set(baseWidth * -0.08, baseHeight * 0.04, 0.4);
  warm.scale.set(baseWidth * 0.58, baseHeight * 0.48, 1);
  group.add(warm);

  organism.add(group);
  return {
    group,
    cool,
    warm,
    baseY,
    coolBaseOpacity: (quality.name === "cinematic" ? 0.075 : 0.034) * (isWholeOrganism ? 0.78 : 1),
    warmBaseOpacity: (quality.name === "cinematic" ? 0.035 : 0.016) * (isWholeOrganism ? 0.74 : 1),
    coolBaseScaleX: baseWidth,
    coolBaseScaleY: baseHeight,
    warmBaseScaleX: baseWidth * 0.58,
    warmBaseScaleY: baseHeight * 0.48,
  };
}

function createMutationRipple({ node, baseScale, isWholeOrganism, isProteinFold, texture, quality, track }) {
  const isMutation = node.role === "changed";
  const isReduction = diffChangeDirection(node) === "reduction";
  const isReviewTarget = Boolean(node.reviewPriority);
  const isBoundary = Boolean(node.isBoundary);
  if ((!quality.rippleEnabled && !isReduction) || (!isMutation && !isReviewTarget && !isBoundary)) {
    return null;
  }
  const color = isReviewTarget ? 0xfff2bd : isReduction ? 0x9bb7c8 : isMutation ? 0xff7f5f : 0xf6c86a;
  const baseOpacity = isReduction ? 0.22 : isMutation ? 0.18 : isReviewTarget ? 0.14 : 0.1;
  const baseSize = baseScale * (isReduction ? (isProteinFold ? 3.9 : isWholeOrganism ? 3.0 : 3.8) : isProteinFold ? 4.8 : isWholeOrganism ? 3.5 : 4.6);
  const sprite = new THREE.Sprite(
    track(
      new THREE.SpriteMaterial({
        map: texture,
        color,
        transparent: true,
        opacity: baseOpacity,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true,
      }),
    ),
  );
  sprite.scale.setScalar(baseSize);
  return {
    sprite,
    baseScale: baseSize,
    baseOpacity,
    targetOpacity: baseOpacity,
    direction: isReduction ? "reduction" : "growth",
    speed: isReduction ? 0.22 : isMutation ? 0.28 : 0.18,
    phase: unit(node.path, 46),
  };
}

function createLockOnReticle({ scene, track }) {
  const group = new THREE.Group();
  group.visible = false;

  const outerMaterial = track(
    new THREE.MeshBasicMaterial({
      color: 0xfff2bd,
      transparent: true,
      opacity: 0.18,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true,
    }),
  );
  const innerMaterial = track(
    new THREE.MeshBasicMaterial({
      color: 0x9ee7ff,
      transparent: true,
      opacity: 0.14,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true,
    }),
  );
  const crossMaterial = track(
    new THREE.LineBasicMaterial({
      color: 0xfff2bd,
      transparent: true,
      opacity: 0.12,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true,
    }),
  );

  const outer = new THREE.Mesh(track(new THREE.TorusGeometry(1.18, 0.014, 8, 80)), outerMaterial);
  const inner = new THREE.Mesh(track(new THREE.TorusGeometry(0.82, 0.01, 8, 64)), innerMaterial);
  const crossGeometry = track(new THREE.BufferGeometry());
  crossGeometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(
      [
        -1.46, 0, 0, -1.1, 0, 0,
        1.1, 0, 0, 1.46, 0, 0,
        0, -1.46, 0, 0, -1.1, 0,
        0, 1.1, 0, 0, 1.46, 0,
      ],
      3,
    ),
  );
  const cross = new THREE.LineSegments(crossGeometry, crossMaterial);
  group.add(outer, inner, cross);
  scene.add(group);

  return {
    group,
    outer,
    inner,
    cross,
    opacity: 0,
    materials: [
      { material: outerMaterial, baseOpacity: outerMaterial.opacity },
      { material: innerMaterial, baseOpacity: innerMaterial.opacity },
      { material: crossMaterial, baseOpacity: crossMaterial.opacity },
    ],
  };
}

function createHoverHalo({ scene, rippleTexture, glowTexture, quality, track }) {
  const group = new THREE.Group();
  group.visible = false;

  const glow = new THREE.Sprite(
    track(
      new THREE.SpriteMaterial({
        map: glowTexture,
        color: 0xcaf4ff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: false,
      }),
    ),
  );
  glow.scale.setScalar(1.28);
  group.add(glow);

  const ring = new THREE.Sprite(
    track(
      new THREE.SpriteMaterial({
        map: rippleTexture,
        color: 0xfff2bd,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: false,
      }),
    ),
  );
  ring.scale.setScalar(1.58);
  group.add(ring);

  const rayGeometry = track(new THREE.BufferGeometry());
  rayGeometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(
      [
        -1.22, 0, 0, -0.78, 0, 0,
        0.78, 0, 0, 1.22, 0, 0,
        0, -1.22, 0, 0, -0.78, 0,
        0, 0.78, 0, 0, 1.22, 0,
      ],
      3,
    ),
  );
  const rays = new THREE.LineSegments(
    rayGeometry,
    track(
      new THREE.LineBasicMaterial({
        color: 0xcaf4ff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: false,
      }),
    ),
  );
  group.add(rays);

  const glints = [];
  const glintCount = quality.name === "cinematic" ? 4 : 2;
  for (let index = 0; index < glintCount; index += 1) {
    const material = track(
      new THREE.SpriteMaterial({
        map: glowTexture,
        color: index % 2 ? 0xfff2bd : 0x9ee7ff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: false,
      }),
    );
    const sprite = new THREE.Sprite(material);
    sprite.scale.setScalar(0.18 + index * 0.025);
    group.add(sprite);
    glints.push({
      sprite,
      angle: (index / glintCount) * Math.PI * 2,
      speed: 0.82 + index * 0.18,
      radius: 1.14 + index * 0.08,
      baseScale: sprite.scale.x,
      baseOpacity: quality.name === "cinematic" ? 0.32 : 0.18,
    });
  }

  scene.add(group);
  return {
    group,
    glow,
    ring,
    rays,
    glints,
    opacity: 0,
    positionTarget: new THREE.Vector3(),
    baseGlowOpacity: quality.name === "cinematic" ? 0.16 : 0.08,
    baseRingOpacity: quality.name === "cinematic" ? 0.18 : 0.09,
    baseRayOpacity: quality.name === "cinematic" ? 0.12 : 0.06,
    targetColor: new THREE.Color(0xcaf4ff),
    currentColor: new THREE.Color(0xcaf4ff),
    warmColor: new THREE.Color(0xfff2bd),
    warmTint: new THREE.Color(0xfff2bd),
  };
}

function updateHoverHalo(halo, elapsed, detailReveal) {
  const opacity = halo.opacity * detailReveal;
  const pulse = 0.78 + Math.sin(elapsed * 4.1) * 0.14 + Math.sin(elapsed * 1.7) * 0.08;
  halo.currentColor.lerp(halo.targetColor, 0.12);
  halo.warmTint.copy(halo.currentColor).lerp(halo.warmColor, 0.46);
  halo.glow.material.color.copy(halo.currentColor);
  halo.glow.material.opacity = halo.baseGlowOpacity * opacity * pulse;
  halo.glow.scale.setScalar(1.12 + pulse * 0.2);
  halo.ring.material.color.copy(halo.warmTint);
  halo.ring.material.opacity = halo.baseRingOpacity * opacity * (0.74 + pulse * 0.26);
  halo.ring.rotation.z = elapsed * 0.22;
  halo.ring.scale.setScalar(1.42 + Math.sin(elapsed * 2.6) * 0.045);
  halo.rays.material.color.copy(halo.currentColor);
  halo.rays.material.opacity = halo.baseRayOpacity * opacity * (0.78 + pulse * 0.22);
  halo.rays.rotation.z = Math.sin(elapsed * 1.4) * 0.12;
  for (const glint of halo.glints || []) {
    const angle = glint.angle + elapsed * glint.speed;
    const glintPulse = 0.74 + Math.sin(elapsed * 3.1 + glint.angle) * 0.18;
    glint.sprite.position.set(Math.cos(angle) * glint.radius, Math.sin(angle) * glint.radius * 0.82, 0.04);
    glint.sprite.material.color.copy(glint.angle > Math.PI ? halo.warmTint : halo.currentColor);
    glint.sprite.material.opacity = glint.baseOpacity * opacity * Math.max(0, glintPulse);
    glint.sprite.scale.setScalar(glint.baseScale * (0.86 + glintPulse * 0.28));
  }
}

function createSelectionBurst({ scene, rippleTexture, glowTexture, quality, track }) {
  const group = new THREE.Group();
  group.visible = false;

  const ringColors = [0xfff2bd, 0x9ee7ff, 0xff8b78];
  const rings = ringColors.map((color, index) => {
    const material = track(
      new THREE.SpriteMaterial({
        map: rippleTexture,
        color,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: false,
      }),
    );
    const sprite = new THREE.Sprite(material);
    sprite.scale.setScalar(1);
    group.add(sprite);
    return {
      sprite,
      baseOpacity: quality.rippleEnabled ? 0.58 - index * 0.12 : 0.28,
      baseScale: 3.8 + index * 0.74,
      expand: quality.rippleEnabled ? 3.2 + index * 0.95 : 1.28,
      delay: index * 0.08,
    };
  });

  const core = new THREE.Sprite(
    track(
      new THREE.SpriteMaterial({
        map: glowTexture,
        color: 0xfff2bd,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true,
      }),
    ),
  );
  core.userData.baseOpacity = quality.rippleEnabled ? 0.78 : 0.44;
  core.userData.baseScale = 4.4;
  core.scale.setScalar(core.userData.baseScale);
  group.add(core);

  const rayGeometry = track(new THREE.BufferGeometry());
  const positions = [];
  const colors = [];
  const warm = new THREE.Color(0xfff2bd);
  const cool = new THREE.Color(0x55c7ff);
  const rayCount = quality.rippleEnabled ? 18 : 8;
  for (let index = 0; index < rayCount; index += 1) {
    const angle = (index / rayCount) * Math.PI * 2;
    const inner = 0.72 + (index % 3) * 0.1;
    const outer = 1.62 + (index % 4) * 0.22;
    const start = new THREE.Vector3(Math.cos(angle) * inner, Math.sin(angle) * inner, 0);
    const end = new THREE.Vector3(Math.cos(angle) * outer, Math.sin(angle) * outer, 0);
    positions.push(start.x, start.y, start.z, end.x, end.y, end.z);
    const color = index % 2 ? warm : cool;
    colors.push(color.r, color.g, color.b, 0, 0, 0);
  }
  rayGeometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  rayGeometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  const rayMaterial = track(
    new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true,
    }),
  );
  rayMaterial.userData.baseOpacity = quality.rippleEnabled ? 0.48 : 0.22;
  const rays = new THREE.LineSegments(rayGeometry, rayMaterial);
  rays.userData.baseOpacity = rayMaterial.userData.baseOpacity;
  group.add(rays);

  const apertureGeometry = track(new THREE.BufferGeometry());
  const aperturePositions = [];
  const apertureColors = [];
  const apertureTickCount = quality.rippleEnabled ? 28 : 14;
  for (let index = 0; index < apertureTickCount; index += 1) {
    const angle = (index / apertureTickCount) * Math.PI * 2;
    const tickLength = index % 4 === 0 ? 0.38 : 0.22;
    const radius = 1.86 + (index % 3) * 0.04;
    const tangent = angle + Math.PI / 2;
    const centerX = Math.cos(angle) * radius;
    const centerY = Math.sin(angle) * radius;
    aperturePositions.push(
      centerX - Math.cos(tangent) * tickLength,
      centerY - Math.sin(tangent) * tickLength,
      0.02,
      centerX + Math.cos(tangent) * tickLength,
      centerY + Math.sin(tangent) * tickLength,
      0.02,
    );
    const color = index % 3 === 0 ? warm : cool;
    apertureColors.push(color.r, color.g, color.b, color.r, color.g, color.b);
  }
  apertureGeometry.setAttribute("position", new THREE.Float32BufferAttribute(aperturePositions, 3));
  apertureGeometry.setAttribute("color", new THREE.Float32BufferAttribute(apertureColors, 3));
  const apertureMaterial = track(
    new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true,
    }),
  );
  const aperture = new THREE.LineSegments(apertureGeometry, apertureMaterial);
  aperture.userData.baseOpacity = quality.rippleEnabled ? 0.38 : 0.18;
  group.add(aperture);

  const depthShockwaves = [];
  const shockwaveCount = quality.name === "reduced-motion" ? 0 : quality.rippleEnabled ? 3 : 1;
  for (let index = 0; index < shockwaveCount; index += 1) {
    const ringGeometry = track(createSelectionShockwaveGeometry(96));
    const material = track(
      new THREE.LineBasicMaterial({
        color: index % 2 ? 0xfff2bd : 0x9ee7ff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true,
      }),
    );
    const ring = new THREE.LineLoop(ringGeometry, material);
    ring.visible = false;
    ring.rotation.x = (index - 1) * 0.18;
    group.add(ring);
    depthShockwaves.push({
      ring,
      material,
      warm: index % 2 === 1,
      delay: index * 0.07,
      baseOpacity: quality.rippleEnabled ? 0.22 - index * 0.045 : 0.12,
      baseScaleX: 1.2 + index * 0.22,
      baseScaleY: 0.76 + index * 0.12,
      expandX: quality.rippleEnabled ? 4.2 + index * 0.85 : 2.2,
      expandY: quality.rippleEnabled ? 2.5 + index * 0.52 : 1.28,
      baseZ: -0.22 - index * 0.16,
      depthTravel: 0.56 + index * 0.18,
      spin: (0.006 + index * 0.002) * (index % 2 ? -1 : 1),
    });
  }

  const sparkCount = quality.rippleEnabled ? 12 : 5;
  const sparks = [];
  for (let index = 0; index < sparkCount; index += 1) {
    const material = track(
      new THREE.SpriteMaterial({
        map: glowTexture,
        color: index % 3 === 0 ? 0xfff2bd : index % 3 === 1 ? 0x9ee7ff : 0xff8b78,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: false,
      }),
    );
    const sprite = new THREE.Sprite(material);
    sprite.visible = false;
    group.add(sprite);
    sparks.push({
      sprite,
      angle: (index / sparkCount) * Math.PI * 2 + (unit(`selection-spark:${index}`, 1) - 0.5) * 0.38,
      distance: 2.4 + unit(`selection-spark:${index}`, 2) * 2.6,
      delay: unit(`selection-spark:${index}`, 3) * 0.18,
      depthTravel: (unit(`selection-spark:${index}`, 5) - 0.5) * (quality.rippleEnabled ? 2.2 : 0.8),
      depthPhase: unit(`selection-spark:${index}`, 6) * Math.PI * 2,
      baseOpacity: quality.rippleEnabled ? 0.42 : 0.2,
      baseScale: 0.46 + unit(`selection-spark:${index}`, 4) * 0.34,
    });
  }

  scene.add(group);
  return {
    group,
    rings,
    core,
    rays,
    aperture,
    depthShockwaves,
    sparks,
    targetColor: new THREE.Color(0xcaf4ff),
    currentColor: new THREE.Color(0xcaf4ff),
    warmColor: new THREE.Color(0xfff2bd),
    warmTint: new THREE.Color(0xfff2bd),
  };
}

function createSelectionShockwaveGeometry(segments) {
  const positions = [];
  for (let index = 0; index < segments; index += 1) {
    const angle = (index / segments) * Math.PI * 2;
    const radiusJitter = 1 + Math.sin(angle * 5.0) * 0.018 + Math.cos(angle * 9.0) * 0.012;
    positions.push(Math.cos(angle) * radiusJitter, Math.sin(angle) * radiusJitter, 0);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  return geometry;
}

function createIntroRevealWave({ organism, texture, quality, track }) {
  if (quality.name === "reduced-motion") {
    return null;
  }

  const material = track(
    new THREE.SpriteMaterial({
      map: texture,
      color: 0xcaf4ff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: false,
    }),
  );
  const sprite = new THREE.Sprite(material);
  sprite.position.set(0, 0, 5);
  sprite.userData.baseOpacity = quality.name === "cinematic" ? 0.22 : 0.11;
  sprite.userData.baseScale = quality.name === "cinematic" ? 26 : 18;
  sprite.scale.setScalar(sprite.userData.baseScale * 0.38);
  organism.add(sprite);
  const warmRing = new THREE.Sprite(
    track(
      new THREE.SpriteMaterial({
        map: texture,
        color: 0xffe2a8,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: false,
      }),
    ),
  );
  warmRing.visible = false;
  warmRing.position.set(0, 0, 4.6);
  warmRing.userData.baseOpacity = quality.name === "cinematic" ? 0.13 : 0.06;
  warmRing.userData.baseScale = sprite.userData.baseScale * 0.78;
  warmRing.scale.setScalar(warmRing.userData.baseScale * 0.34);
  organism.add(warmRing);
  const sparks = [];
  const sparkCount = quality.name === "cinematic" ? 18 : 8;
  for (let index = 0; index < sparkCount; index += 1) {
    const seed = `intro-resolve:${index}`;
    const sparkMaterial = track(
      new THREE.SpriteMaterial({
        map: texture,
        color: unit(seed, 1) > 0.58 ? 0xffe2a8 : 0x8fe8ff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: false,
      }),
    );
    const spark = new THREE.Sprite(sparkMaterial);
    spark.visible = false;
    spark.scale.setScalar(0.42 + unit(seed, 2) * 0.42);
    organism.add(spark);
    sparks.push({
      sprite: spark,
      angle: (index / sparkCount) * Math.PI * 2 + (unit(seed, 3) - 0.5) * 0.28,
      distance: sprite.userData.baseScale * (0.28 + unit(seed, 4) * 0.54),
      squash: 0.58 + unit(seed, 5) * 0.22,
      lift: 1.2 + unit(seed, 6) * 2.8,
      z: 3.2 + unit(seed, 7) * 3.2,
      twist: (unit(seed, 8) > 0.5 ? 1 : -1) * (0.24 + unit(seed, 9) * 0.42),
      delay: unit(seed, 10) * 0.22,
      baseOpacity: quality.name === "cinematic" ? 0.34 : 0.2,
      baseScale: spark.scale.x,
    });
  }
  sprite.userData.warmRing = warmRing;
  sprite.userData.sparks = sparks;
  return sprite;
}

function createSelectionBeacon({ scene, texture, apertureTexture, quality, organicMaterials = [], track }) {
  const group = new THREE.Group();
  group.visible = false;

  const aperture = new THREE.Sprite(
    track(
      new THREE.SpriteMaterial({
        map: apertureTexture,
        color: 0xcaf4ff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: false,
      }),
    ),
  );
  aperture.scale.set(3.1, 2.15, 1);
  group.add(aperture);

  const volume = new THREE.Mesh(
    track(new THREE.SphereGeometry(1, 30, 16)),
    track(
      createOrganicMembraneMaterial({
        color: 0xcaf4ff,
        opacity: 0,
        phase: unit("focus-volume", 1) * Math.PI * 2,
        registry: organicMaterials,
        side: THREE.DoubleSide,
      }),
    ),
  );
  volume.scale.set(1.34, 0.88, 0.7);
  volume.renderOrder = -1;
  group.add(volume);

  const glow = new THREE.Sprite(
    track(
      new THREE.SpriteMaterial({
        map: texture,
        color: 0xcaf4ff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: false,
      }),
    ),
  );
  glow.scale.set(2.15, 2.15, 1);
  group.add(glow);

  const ringMaterials = [0x9ee7ff, 0xfff2bd, 0xffffff].map((color, index) =>
    track(
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: false,
      }),
    ),
  );
  const rings = ringMaterials.map((material, index) => {
    const ring = new THREE.Mesh(track(new THREE.TorusGeometry(0.82 + index * 0.25, 0.01 - index * 0.0015, 8, 96)), material);
    ring.rotation.z = index * 0.7;
    group.add(ring);
    return ring;
  });

  const depthOrbitMaterials = [0xcaf4ff, 0xfff2bd].map((color, index) =>
    track(
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: false,
      }),
    ),
  );
  const depthOrbits = depthOrbitMaterials.map((material, index) => {
    const orbit = new THREE.Mesh(track(new THREE.TorusGeometry(1.18 + index * 0.18, 0.006, 8, 128)), material);
    orbit.rotation.set(Math.PI / 2 + index * 0.42, index ? -0.48 : 0.36, index * 0.9);
    orbit.scale.set(1, 0.62 + index * 0.08, 1);
    group.add(orbit);
    return {
      orbit,
      baseOpacity: quality.name === "cinematic" ? 0.075 - index * 0.018 : 0.035 - index * 0.01,
      baseRotationX: orbit.rotation.x,
      baseRotationY: orbit.rotation.y,
      speed: (0.0014 + index * 0.0008) * (index % 2 ? -1 : 1),
      phase: index * Math.PI * 0.68,
    };
  });

  const beamGeometry = track(new THREE.BufferGeometry());
  beamGeometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(
      [
        0, -1.42, 0, 0, -0.7, 0,
        0, 0.7, 0, 0, 1.42, 0,
        -1.42, 0, 0, -0.7, 0, 0,
        0.7, 0, 0, 1.42, 0, 0,
      ],
      3,
    ),
  );
  const beam = new THREE.LineSegments(
    beamGeometry,
    track(
      new THREE.LineBasicMaterial({
        color: 0xe8f7ff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: false,
      }),
    ),
  );
  group.add(beam);

  const tickGeometry = track(new THREE.BufferGeometry());
  const tickPositions = [];
  for (let index = 0; index < 16; index += 1) {
    const angle = (index / 16) * Math.PI * 2;
    const inner = index % 4 === 0 ? 1.04 : 1.16;
    const outer = index % 4 === 0 ? 1.34 : 1.28;
    tickPositions.push(Math.cos(angle) * inner, Math.sin(angle) * inner, 0, Math.cos(angle) * outer, Math.sin(angle) * outer, 0);
  }
  tickGeometry.setAttribute("position", new THREE.Float32BufferAttribute(tickPositions, 3));
  const ticks = new THREE.LineSegments(
    tickGeometry,
    track(
      new THREE.LineBasicMaterial({
        color: 0x9ee7ff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: false,
      }),
    ),
  );
  group.add(ticks);

  const glintCount = quality.name === "cinematic" ? 7 : 3;
  const glints = [];
  for (let index = 0; index < glintCount; index += 1) {
    const seed = `selection-beacon-glint:${index}`;
    const material = track(
      new THREE.SpriteMaterial({
        map: texture,
        color: unit(seed, 1) > 0.58 ? 0xfff2bd : 0x9ee7ff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: false,
      }),
    );
    const sprite = new THREE.Sprite(material);
    sprite.visible = false;
    group.add(sprite);
    glints.push({
      sprite,
      angle: (index / glintCount) * Math.PI * 2 + (unit(seed, 2) - 0.5) * 0.34,
      radius: 1.28 + unit(seed, 3) * 0.36,
      lift: (unit(seed, 4) - 0.5) * 0.18,
      speed: 0.38 + unit(seed, 5) * 0.22,
      phase: unit(seed, 6) * Math.PI * 2,
      baseOpacity: quality.name === "cinematic" ? 0.42 : 0.24,
      baseScale: 0.22 + unit(seed, 7) * 0.18,
    });
  }

  scene.add(group);
  return {
    group,
    aperture,
    volume,
    glow,
    rings,
    depthOrbits,
    beam,
    ticks,
    glints,
    opacity: 0,
    baseApertureOpacity: quality.name === "cinematic" ? 0.145 : 0.078,
    baseVolumeOpacity: quality.name === "cinematic" ? 0.034 : 0.018,
    baseGlowOpacity: quality.name === "cinematic" ? 0.095 : 0.064,
    baseRingOpacity: quality.name === "cinematic" ? 0.19 : 0.12,
    baseBeamOpacity: quality.name === "cinematic" ? 0.095 : 0.06,
    baseGlintOpacity: quality.name === "cinematic" ? 1 : 0.72,
    minimal: !quality.decorativeEffects,
    targetColor: new THREE.Color(0xcaf4ff),
    currentColor: new THREE.Color(0xcaf4ff),
    warmColor: new THREE.Color(0xfff2bd),
    warmTint: new THREE.Color(0xfff2bd),
  };
}

function updateSelectionBeacon(beacon, elapsed, detailReveal) {
  const opacity = beacon.opacity * detailReveal;
  const pulse = 0.82 + Math.sin(elapsed * 3.2) * 0.18;
  beacon.currentColor.lerp(beacon.targetColor, 0.08);
  beacon.warmTint.copy(beacon.currentColor).lerp(beacon.warmColor, 0.42);

  if (beacon.minimal) {
    beacon.aperture.material.opacity = 0;
    beacon.volume.material.uniforms.uOpacity.value = 0;
    beacon.glow.material.opacity = 0;
    beacon.beam.material.opacity = 0;
    beacon.ticks.material.opacity = 0;
    for (let index = 0; index < beacon.rings.length; index += 1) {
      const ring = beacon.rings[index];
      ring.material.color.copy(index === 1 ? beacon.warmTint : beacon.currentColor);
      ring.material.opacity = index === 1 ? 0.1 * opacity : 0;
      ring.scale.set(0.54, 0.54, 1);
    }
    for (const item of beacon.depthOrbits || []) {
      item.orbit.material.opacity = 0;
    }
    for (const glint of beacon.glints) {
      glint.sprite.visible = false;
    }
    return;
  }

  beacon.aperture.material.color.copy(beacon.currentColor);
  beacon.aperture.material.opacity = beacon.baseApertureOpacity * opacity * (0.74 + pulse * 0.26);
  beacon.aperture.material.rotation = elapsed * 0.055;
  beacon.aperture.scale.set(3.05 + pulse * 0.28, 2.02 + pulse * 0.18, 1);
  if (beacon.volume.material.uniforms?.uColor) {
    beacon.volume.material.uniforms.uColor.value.copy(beacon.currentColor);
  }
  beacon.volume.material.uniforms.uOpacity.value = beacon.baseVolumeOpacity * opacity * (0.72 + pulse * 0.28);
  beacon.volume.rotation.x = Math.sin(elapsed * 0.34) * 0.16;
  beacon.volume.rotation.y = elapsed * 0.18;
  beacon.volume.rotation.z = Math.cos(elapsed * 0.22) * 0.12;
  beacon.volume.scale.set(1.32 + pulse * 0.08, 0.84 + pulse * 0.06, 0.68 + pulse * 0.05);
  beacon.glow.material.color.copy(beacon.currentColor);
  beacon.glow.material.opacity = beacon.baseGlowOpacity * opacity * pulse;
  beacon.glow.scale.setScalar(1.9 + pulse * 0.34);
  beacon.beam.material.color.copy(beacon.warmTint);
  beacon.beam.material.opacity = beacon.baseBeamOpacity * opacity * (0.8 + pulse * 0.2);
  beacon.beam.rotation.z = Math.sin(elapsed * 0.9) * 0.08;
  beacon.ticks.material.color.copy(beacon.currentColor);
  beacon.ticks.material.opacity = beacon.baseBeamOpacity * 0.62 * opacity;
  beacon.ticks.rotation.z = -elapsed * 0.34;
  beacon.ticks.scale.setScalar(1 + Math.sin(elapsed * 2.2) * 0.035);
  for (let index = 0; index < beacon.rings.length; index += 1) {
    const ring = beacon.rings[index];
    ring.material.color.copy(index === 1 ? beacon.warmTint : beacon.currentColor);
    ring.material.opacity = beacon.baseRingOpacity * opacity * (0.78 - index * 0.14 + Math.sin(elapsed * (1.4 + index * 0.28)) * 0.08);
    ring.rotation.z += (0.004 + index * 0.002) * (index % 2 ? -1 : 1);
    ring.scale.setScalar(1 + Math.sin(elapsed * 1.6 + index) * 0.035);
  }
  for (const item of beacon.depthOrbits || []) {
    const orbitPulse = 0.76 + Math.sin(elapsed * 1.18 + item.phase) * 0.18;
    item.orbit.material.color.copy(item.phase > 1 ? beacon.warmTint : beacon.currentColor);
    item.orbit.material.opacity = item.baseOpacity * opacity * orbitPulse;
    item.orbit.rotation.x = item.baseRotationX + Math.sin(elapsed * 0.42 + item.phase) * 0.08;
    item.orbit.rotation.y = item.baseRotationY + Math.cos(elapsed * 0.36 + item.phase) * 0.06;
    item.orbit.rotation.z += item.speed;
    item.orbit.scale.set(1 + orbitPulse * 0.035, 0.62 + orbitPulse * 0.055, 1);
  }
  for (const glint of beacon.glints) {
    const angle = glint.angle + elapsed * glint.speed;
    const pulsePhase = 0.5 + Math.sin(elapsed * 2.8 + glint.phase) * 0.5;
    const radius = glint.radius + Math.sin(elapsed * 1.35 + glint.phase) * 0.08;
    glint.sprite.visible = opacity > 0.02;
    glint.sprite.position.set(Math.cos(angle) * radius, Math.sin(angle) * radius, glint.lift);
    glint.sprite.material.color.copy(glint.phase > Math.PI ? beacon.warmTint : beacon.currentColor);
    glint.sprite.material.opacity = glint.baseOpacity * beacon.baseGlintOpacity * opacity * (0.24 + pulsePhase * 0.76);
    glint.sprite.scale.setScalar(glint.baseScale * (0.72 + pulsePhase * 0.72));
  }
}

function createSelectionConstellation({ organism, texture, quality, track }) {
  const group = new THREE.Group();
  const segments = 36;
  const filamentCount = quality.name === "cinematic" ? 6 : 3;
  const filaments = [];
  const fieldSprite = new THREE.Sprite(
    track(
      new THREE.SpriteMaterial({
        map: texture,
        color: 0xcaf4ff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true,
      }),
    ),
  );
  fieldSprite.visible = false;
  fieldSprite.renderOrder = -1;
  group.add(fieldSprite);

  const fieldRim = new THREE.Sprite(
    track(
      new THREE.SpriteMaterial({
        map: texture,
        color: 0xfff2bd,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true,
      }),
    ),
  );
  fieldRim.visible = false;
  fieldRim.renderOrder = -1;
  group.add(fieldRim);

  for (let index = 0; index < filamentCount; index += 1) {
    const geometry = track(new THREE.BufferGeometry());
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(segments * 3), 3));
    const material = track(
      new THREE.LineBasicMaterial({
        color: 0xcaf4ff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true,
      }),
    );
    const line = new THREE.Line(geometry, material);
    group.add(line);

    const beads = [];
    const beadCount = quality.name === "cinematic" ? 2 : 1;
    for (let beadIndex = 0; beadIndex < beadCount; beadIndex += 1) {
      const beadMaterial = track(
        new THREE.SpriteMaterial({
          map: texture,
          color: 0xcaf4ff,
          transparent: true,
          opacity: 0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          depthTest: false,
        }),
      );
      const sprite = new THREE.Sprite(beadMaterial);
      sprite.scale.setScalar(1.45);
      group.add(sprite);
      beads.push({
        sprite,
        targetColor: new THREE.Color(0xcaf4ff),
        focusColor: new THREE.Color(0xcaf4ff),
        currentColor: new THREE.Color(0xcaf4ff),
        baseOpacity: 0.78,
        baseScale: 1.45 + beadIndex * 0.24,
        speed: 0.18 + index * 0.012 + beadIndex * 0.035,
        phase: beadIndex / beadCount,
      });
    }

    filaments.push({
      line,
      geometry,
      beads,
      active: false,
      curve: null,
      opacity: 0,
      targetColor: new THREE.Color(0xcaf4ff),
      focusColor: new THREE.Color(0xcaf4ff),
      currentColor: new THREE.Color(0xcaf4ff),
      baseOpacity: quality.name === "cinematic" ? 0.9 : 0.5,
      speed: 1.2 + index * 0.16,
      phase: index / filamentCount,
    });
  }

  const anchors = [];
  const anchorCount = filamentCount + 1;
  for (let index = 0; index < anchorCount; index += 1) {
    const spriteMaterial = track(
      new THREE.SpriteMaterial({
        map: texture,
        color: index === 0 ? 0xfff2bd : 0xcaf4ff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true,
      }),
    );
    const rimMaterial = track(
      new THREE.SpriteMaterial({
        map: texture,
        color: index === 0 ? 0xfff2bd : 0x9ee7ff,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true,
      }),
    );
    const sprite = new THREE.Sprite(spriteMaterial);
    const rim = new THREE.Sprite(rimMaterial);
    sprite.visible = false;
    rim.visible = false;
    group.add(rim);
    group.add(sprite);
    anchors.push({
      sprite,
      rim,
      active: false,
      opacity: 0,
      baseOpacity: quality.name === "cinematic" ? (index === 0 ? 0.46 : 0.3) : (index === 0 ? 0.24 : 0.16),
      baseScale: index === 0 ? 2.15 : 1.42,
      targetScale: 1,
      targetPosition: new THREE.Vector3(),
      targetColor: new THREE.Color(index === 0 ? 0xfff2bd : 0xcaf4ff),
      phase: index * Math.PI * 0.27,
    });
  }

  organism.add(group);
  return {
    group,
    filaments,
    anchors,
    segments,
    field: {
      sprite: fieldSprite,
      rim: fieldRim,
      active: false,
      opacity: 0,
      scale: 1,
      targetOpacity: 0,
      targetScale: 1,
      targetPosition: new THREE.Vector3(),
      targetColor: new THREE.Color(0xcaf4ff),
      phase: unit("selection-field", 1) * Math.PI * 2,
    },
  };
}

function lockOnTarget(cellObjectByPath, hovered, selected, selectedPath, verdictPath, decisionPath, proofPath, nextPath) {
  const priorityPath = hovered?.userData?.node?.path || selectedPath || verdictPath || decisionPath || proofPath || nextPath || selected?.userData?.node?.path || null;
  if (!priorityPath) {
    return null;
  }
  return cellObjectByPath.get(priorityPath) || null;
}

function createEnergyTube({ curve, edge, hot, isWholeOrganism, isProteinFold, track }) {
  const isContact = edge.kind === "contact";
  const isReview = edge.kind === "review";
  if (!hot && !isContact && !isReview && !isProteinFold && !isWholeOrganism) {
    return null;
  }
  const radius = isReview ? 0.075 : isContact ? 0.04 : 0.035;
  const color = isReview ? 0xfff2bd : isContact ? 0x79d8ff : hot ? 0x8fe8ff : 0x6e8794;
  const opacity = isReview ? 0.26 : isContact ? 0.13 : hot ? 0.18 : 0.07;
  return new THREE.Mesh(
    track(new THREE.TubeGeometry(curve, 28, radius, 6, false)),
    track(createEnergyTubeMaterial({ color, opacity, phase: unit(`${edge.source || "review"}:${edge.target || "path"}:${edge.kind || "edge"}`, 87) * Math.PI * 2 })),
  );
}

function createEnergyTubeMaterial({ color, opacity, phase }) {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uOpacity: { value: opacity },
      uTime: { value: 0 },
      uPhase: { value: phase },
    },
    vertexShader: `
      varying vec2 vUv;
      varying float vRim;

      void main() {
        vUv = uv;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        vec3 normalView = normalize(normalMatrix * normal);
        vRim = pow(1.0 - abs(dot(normalView, normalize(-mvPosition.xyz))), 1.4);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uTime;
      uniform float uPhase;
      varying vec2 vUv;
      varying float vRim;

      void main() {
        float endFade = smoothstep(0.0, 0.18, vUv.x) * smoothstep(1.0, 0.76, vUv.x);
        float vein = 0.64 + sin(vUv.x * 14.0 - uTime * 1.8 + uPhase) * 0.18;
        float runner = smoothstep(0.82, 1.0, sin(vUv.x * 22.0 - uTime * 2.4 + uPhase));
        float alpha = uOpacity * endFade * (0.42 + vRim * 0.78 + runner * 0.34) * vein;
        gl_FragColor = vec4(uColor * (0.78 + runner * 0.28), alpha);
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: true,
  });
  material.opacity = opacity;
  return material;
}

function setEnergyTubeColor(material, color) {
  if (material.uniforms?.uColor) {
    material.uniforms.uColor.value.copy(color);
    return;
  }
  material.color?.copy(color);
}

function setEnergyTubeOpacity(material, opacity) {
  material.opacity = opacity;
  if (material.uniforms?.uOpacity) {
    material.uniforms.uOpacity.value = opacity;
  }
}

function createFlowBead({ curve, edge, hot, isWholeOrganism, isProteinFold, texture, quality, track, force = false, phaseOffset = 0, opacityScale = 1, scaleScale = 1 }) {
  const isContact = edge.kind === "contact";
  const isReview = edge.kind === "review";
  const seed = unit(`${edge.source || "review"}:${edge.target || "path"}:${edge.kind || "edge"}`, 41);
  if (!force && !isReview && seed > quality.flowRatio) {
    return null;
  }
  if (!force && !isReview && !hot && !isProteinFold && !isWholeOrganism && seed < 0.58) {
    return null;
  }
  if (!force && !isReview && isWholeOrganism && !hot && seed < 0.72) {
    return null;
  }
  if (!force && isContact && seed < 0.42) {
    return null;
  }

  const color = isReview ? 0xfff2bd : isContact ? 0x79d8ff : hot ? 0x8fe8ff : 0x8aa2ae;
  const baseOpacity = (isReview ? 0.54 : isContact ? 0.28 : hot ? 0.34 : 0.18) * opacityScale;
  const baseScale = (isReview ? 2.15 : isProteinFold ? 1.32 : isWholeOrganism ? 1.42 : 1.62) * scaleScale;
  const speed = (isReview ? 0.18 : isContact ? 0.095 : hot ? 0.13 : 0.085) + seed * 0.035 + phaseOffset * 0.018;
  const sprite = new THREE.Sprite(
    track(
      new THREE.SpriteMaterial({
        map: texture,
        color,
        transparent: true,
        opacity: baseOpacity,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true,
      }),
    ),
  );
  const wake = quality.name === "reduced-motion"
    ? null
    : new THREE.Sprite(
        track(
          new THREE.SpriteMaterial({
            map: texture,
            color,
            transparent: true,
            opacity: 0,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
            depthTest: true,
          }),
        ),
      );
  sprite.position.copy(curve.getPointAt((seed + phaseOffset) % 1));
  sprite.scale.setScalar(baseScale);
  if (wake) {
    wake.position.copy(curve.getPointAt((seed + phaseOffset + 0.94) % 1));
    wake.scale.setScalar(baseScale * 1.58);
  }
  return {
    sprite,
    wake,
    curve,
    baseOpacity,
    targetOpacity: baseOpacity,
    baseScale,
    speed,
    phase: (seed + phaseOffset) % 1,
    wakeLag: isReview ? 0.045 : isContact ? 0.035 : 0.028,
    wakeOpacity: isReview ? 0.34 : isContact ? 0.24 : hot ? 0.28 : 0.18,
    wakeScale: isReview ? 1.7 : isContact ? 1.45 : 1.52,
  };
}

function createOrganicMembraneMaterial({ color, opacity, wireframe = false, phase = 0, registry = [], side = THREE.FrontSide, blending = THREE.AdditiveBlending }) {
  const baseColor = new THREE.Color(color);
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: baseColor },
      uOpacity: { value: opacity },
      uTime: { value: 0 },
      uPhase: { value: phase },
    },
    vertexShader: `
      uniform float uTime;
      uniform float uPhase;
      varying vec3 vNormalView;
      varying float vRim;
      varying float vPattern;
      varying float vVein;
      varying float vDepth;

      void main() {
        vec3 transformed = position;
        float waveA = sin((position.x * 1.7) + (position.y * 0.8) + uTime * 0.72 + uPhase);
        float waveB = cos((position.z * 1.25) - (position.y * 1.1) + uTime * 0.48 + uPhase * 0.7);
        transformed += normal * (waveA * 0.035 + waveB * 0.026);
        vec4 mvPosition = modelViewMatrix * vec4(transformed, 1.0);
        vec3 normalView = normalize(normalMatrix * normal);
        vNormalView = normalView;
        vRim = pow(1.0 - abs(dot(normalView, normalize(-mvPosition.xyz))), 1.7);
        float cellularA = sin(position.x * 4.2 + position.y * 2.1 + uTime * 0.34 + uPhase);
        float cellularB = cos(position.z * 3.7 - position.y * 2.8 + uTime * 0.22 + uPhase * 0.73);
        float cellularC = sin((position.x - position.z) * 6.3 + position.y * 1.4 - uTime * 0.18 + uPhase * 1.3);
        vPattern = smoothstep(-0.46, 0.82, cellularA * 0.56 + cellularB * 0.44);
        vVein = smoothstep(0.54, 0.92, abs(cellularA * 0.48 + cellularB * 0.3 + cellularC * 0.22));
        vDepth = smoothstep(22.0, 78.0, -mvPosition.z);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uTime;
      varying float vRim;
      varying float vPattern;
      varying float vVein;
      varying float vDepth;

      void main() {
        float tissue = 0.52 + vPattern * 0.36;
        float cellularEdge = smoothstep(0.62, 0.95, vPattern) * 0.2;
        float rimGlow = vRim * (1.42 + vDepth * 0.34);
        float alpha = uOpacity * (0.24 + rimGlow + vVein * 0.3 + cellularEdge) * tissue;
        vec3 warmEdge = mix(uColor, vec3(1.0, 0.88, 0.62), 0.22 + vRim * 0.28);
        vec3 color = mix(uColor * (0.78 + vDepth * 0.16), warmEdge, vRim * 0.42 + vVein * 0.12);
        float shimmer = 0.5 + sin(uTime * 0.55 + vPattern * 5.2 + vDepth * 3.4) * 0.5;
        float iridescentRim = smoothstep(0.34, 1.0, vRim) * (0.32 + shimmer * 0.68);
        vec3 spectralEdge = mix(vec3(0.34, 0.78, 1.0), vec3(1.0, 0.72, 0.36), shimmer);
        color += spectralEdge * iridescentRim * (0.11 + vVein * 0.06);
        alpha += uOpacity * iridescentRim * 0.16;
        gl_FragColor = vec4(color, alpha);
      }
    `,
    transparent: true,
    blending,
    depthWrite: false,
    side,
    wireframe,
  });
  registry.push(material);
  return material;
}

function applyCellRimMaterial(material, { node, isWholeOrganism, isProteinFold, quality }) {
  const changeDirection = diffChangeDirection(node);
  const rimColor = new THREE.Color(changeDirection === "reduction" ? 0xd8edf2 : node.role === "changed" ? 0xffd4bd : node.role === "impacted" ? 0xa9edff : node.isTest ? 0xc8f6dc : 0xffefbd);
  const baseStrength = node.role === "changed" ? (changeDirection === "reduction" ? 0.12 : 0.16) : node.role === "impacted" ? 0.12 : node.reviewPriority ? 0.13 : node.isBoundary ? 0.1 : 0.065;
  const strength = baseStrength * (isProteinFold ? 1.15 : isWholeOrganism ? 0.72 : 1) * (quality.name === "cinematic" ? 1 : 0.54);
  const power = isProteinFold ? 1.8 : isWholeOrganism ? 2.4 : 2.05;
  material.userData.cellRimBaseStrength = strength;
  material.userData.cellRimBaseSheenStrength = strength * (quality.name === "cinematic" ? 0.78 : 0.28);
  material.userData.cellDepthBaseStrength = strength * (quality.name === "cinematic" ? 0.42 : 0.16);
  material.userData.cellLensBaseStrength = strength * (quality.name === "cinematic" ? 0.28 : 0.09);
  material.onBeforeCompile = (shader) => {
    material.userData.cellRimShader = shader;
    shader.uniforms.uCellRimColor = { value: rimColor };
    shader.uniforms.uCellRimStrength = { value: strength };
    shader.uniforms.uCellRimPower = { value: power };
    shader.uniforms.uCellRimTime = { value: 0 };
    shader.uniforms.uCellSheenStrength = { value: material.userData.cellRimBaseSheenStrength };
    shader.uniforms.uCellDepthStrength = { value: material.userData.cellDepthBaseStrength };
    shader.uniforms.uCellLensStrength = { value: material.userData.cellLensBaseStrength };
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <common>",
      `#include <common>
      uniform vec3 uCellRimColor;
      uniform float uCellRimStrength;
      uniform float uCellRimPower;
      uniform float uCellRimTime;
      uniform float uCellSheenStrength;
      uniform float uCellDepthStrength;
      uniform float uCellLensStrength;`,
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <lights_fragment_begin>",
      `float cellRim = pow(1.0 - saturate(abs(dot(normalize(normal), normalize(vViewPosition)))), uCellRimPower);
      totalEmissiveRadiance += uCellRimColor * uCellRimStrength * cellRim;
      float cellFacing = saturate(dot(normalize(normal), normalize(vViewPosition)));
      float cellCore = pow(1.0 - cellRim * 0.42, 2.0) * smoothstep(0.08, 0.86, cellFacing);
      float cellDepthPulse = 0.82 + sin(uCellRimTime * 0.72 + normal.x * 4.1 + normal.y * 2.6) * 0.18;
      totalEmissiveRadiance += mix(uCellRimColor, vec3(0.72, 0.9, 1.0), 0.38) * uCellDepthStrength * cellCore * cellDepthPulse;
      float cellLensRipple = 0.78 + sin(uCellRimTime * 0.92 + normal.x * 7.8 - normal.y * 4.6 + normal.z * 2.4) * 0.14 + sin(uCellRimTime * 0.38 - normal.x * 3.2 + normal.z * 5.6) * 0.08;
      float cellLensCore = pow(saturate(1.0 - cellRim * 0.54), 1.8) * smoothstep(0.12, 0.92, cellFacing);
      totalEmissiveRadiance += mix(vec3(0.48, 0.8, 1.0), uCellRimColor, 0.46) * uCellLensStrength * cellLensCore * cellLensRipple;
      float cellSheenBand = sin(normal.x * 5.8 + normal.y * 3.1 - normal.z * 2.4 + uCellRimTime * 1.15);
      float cellSheen = smoothstep(0.76, 0.98, cellSheenBand) * pow(cellRim, 0.62);
      totalEmissiveRadiance += mix(uCellRimColor, vec3(1.0, 0.92, 0.72), 0.28) * uCellSheenStrength * cellSheen;
      #include <lights_fragment_begin>`,
    );
  };
  material.customProgramCacheKey = () => `cell-rim-${isProteinFold ? "protein" : isWholeOrganism ? "whole" : "impact"}-${quality.name}`;
}

function addAmbientCompanions({ organism, nodes, positionByPath, isProteinFold, isWholeOrganism, quality, track }) {
  if (!nodes.length || nodes.length > 36) {
    return null;
  }
  const companionsPerNode = Math.max(4, Math.round((isProteinFold ? 16 : isWholeOrganism ? 8 : 18) * quality.companionRatio));
  const total = nodes.length * companionsPerNode;
  const group = new THREE.Group();
  const geometry = track(new THREE.SphereGeometry(1, 7, 5));
  const material = track(
    new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: isProteinFold ? 0.42 : 0.34,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  const mesh = new THREE.InstancedMesh(geometry, material, total);
  const matrix = new THREE.Matrix4();
  const color = new THREE.Color();
  let index = 0;

  for (const node of nodes) {
    const anchor = positionByPath.get(node.path);
    if (!anchor) {
      continue;
    }
    const clusterRadius = (isProteinFold ? 4.2 : isWholeOrganism ? 3.4 : 5.4) + Math.min(4, Math.sqrt(node.dependentCount || 1));
    for (let local = 0; local < companionsPerNode; local += 1) {
      const seed = `${node.path}:companion:${local}`;
      const angle = unit(seed, 1) * Math.PI * 2;
      const ring = clusterRadius * (0.28 + unit(seed, 2) * 0.72);
      const height = (unit(seed, 3) - 0.5) * clusterRadius * 0.72;
      const position = new THREE.Vector3(
        anchor.x + Math.cos(angle) * ring,
        anchor.y + Math.sin(angle) * ring * 0.62 + height * 0.2,
        anchor.z + Math.sin(angle * 1.7) * ring * 0.42 + height,
      );
      const scale = 0.055 + unit(seed, 4) * (node.role === "changed" ? 0.11 : 0.075);
      matrix.compose(position, new THREE.Quaternion(), new THREE.Vector3(scale, scale, scale));
      mesh.setMatrixAt(index, matrix);
      color.setHex(node.role === "changed" ? 0xff9b78 : node.role === "impacted" ? 0x71d5ff : node.isTest ? 0xa7f0c2 : 0x9fb2bf);
      color.lerp(new THREE.Color(0xffffff), unit(seed, 5) * 0.22);
      mesh.setColorAt(index, color);
      index += 1;
    }
  }

  mesh.count = index;
  if (mesh.instanceColor) {
    mesh.instanceColor.needsUpdate = true;
  }
  group.add(mesh);
  organism.add(group);
  return group;
}

function addCellularMatrix({ organism, nodes, positionByPath, isProteinFold, isWholeOrganism, texture, quality, track }) {
  const activeLimit = Math.max(8, Math.round((isWholeOrganism ? 48 : 28) * quality.matrixRatio));
  const activeNodes = nodes.filter((node) => node.role !== "unchanged" || node.reviewPriority || node.isBoundary || node.isTest).slice(0, activeLimit);
  if (!activeNodes.length) {
    return null;
  }

  const matrix = new THREE.Group();
  matrix.userData.cells = [];
  for (const node of activeNodes) {
    const position = positionByPath.get(node.path);
    if (!position) {
      continue;
    }

    const satelliteCount = Math.max(3, Math.round((node.role === "changed" ? 9 : node.reviewPriority ? 8 : isProteinFold ? 6 : 5) * quality.matrixRatio));
    const radius = (isProteinFold ? 2.1 : isWholeOrganism ? 1.55 : 2.45) + unit(node.path, 67) * (isProteinFold ? 1.2 : 1.6);
    const points = [];
    for (let index = 0; index < satelliteCount; index += 1) {
      const theta = (index / satelliteCount) * Math.PI * 2 + unit(node.path, 68 + index) * 0.55;
      const phi = Math.acos(2 * unit(node.path, 81 + index) - 1);
      const localRadius = radius * (0.72 + unit(node.path, 96 + index) * 0.52);
      points.push(
        new THREE.Vector3(
          Math.sin(phi) * Math.cos(theta) * localRadius,
          Math.sin(phi) * Math.sin(theta) * localRadius,
          Math.cos(phi) * localRadius * 0.74,
        ),
      );
    }

    const linePositions = [];
    const lineColors = [];
    const baseColor = new THREE.Color(matrixColor(node));
    const dimColor = baseColor.clone().multiplyScalar(0.42);
    const origin = new THREE.Vector3(0, 0, 0);
    for (let index = 0; index < points.length; index += 1) {
      const current = points[index];
      const next = points[(index + 1) % points.length];
      pushLineSegment(linePositions, lineColors, origin, current, baseColor, dimColor);
      if (index % 2 === 0 || node.role === "changed") {
        pushLineSegment(linePositions, lineColors, current, next, dimColor, baseColor);
      }
    }

    const pointPositions = [];
    for (const point of points) {
      pointPositions.push(point.x, point.y, point.z);
    }

    const cellGroup = new THREE.Group();
    cellGroup.position.copy(position);

    const lineGeometry = track(new THREE.BufferGeometry());
    lineGeometry.setAttribute("position", new THREE.Float32BufferAttribute(linePositions, 3));
    lineGeometry.setAttribute("color", new THREE.Float32BufferAttribute(lineColors, 3));
    const lineMaterial = track(
      new THREE.LineBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: node.role === "changed" ? 0.22 : isProteinFold ? 0.16 : 0.12,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true,
      }),
    );
    cellGroup.add(new THREE.LineSegments(lineGeometry, lineMaterial));

    const pointGeometry = track(new THREE.BufferGeometry());
    pointGeometry.setAttribute("position", new THREE.Float32BufferAttribute(pointPositions, 3));
    const pointMaterial = track(
      new THREE.PointsMaterial({
        map: texture,
        color: matrixColor(node),
        size: node.role === "changed" ? 0.72 : isProteinFold ? 0.46 : 0.52,
        transparent: true,
        opacity: node.role === "changed" ? 0.54 : 0.34,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true,
        sizeAttenuation: true,
      }),
    );
    cellGroup.add(new THREE.Points(pointGeometry, pointMaterial));
    matrix.add(cellGroup);
    matrix.userData.cells.push({
      group: cellGroup,
      lineMaterial,
      pointMaterial,
      baseColor: pointMaterial.color.clone(),
      baseLineOpacity: lineMaterial.opacity,
      basePointOpacity: pointMaterial.opacity,
      focusRadius: radius * (isProteinFold ? 6.8 : isWholeOrganism ? 9.4 : 7.6),
      speed: 0.035 + unit(node.path, 117) * 0.045,
      phase: unit(node.path, 118) * Math.PI * 2,
    });
  }

  if (!matrix.userData.cells.length) {
    return null;
  }
  organism.add(matrix);
  return matrix;
}

function addClusterConstellationWeb({ organism, nodes, positionByPath, isProteinFold, isWholeOrganism, texture, quality, track }) {
  const byModule = new Map();
  for (const node of nodes) {
    const position = positionByPath.get(node.path);
    if (!position) {
      continue;
    }
    const key = organName(node);
    if (!byModule.has(key)) {
      byModule.set(key, []);
    }
    byModule.get(key).push({ node, position });
  }

  const group = new THREE.Group();
  group.userData.layers = [];
  const maxNodesPerModule = Math.max(6, Math.round((isWholeOrganism ? 34 : isProteinFold ? 40 : 28) * quality.matrixRatio));
  const maxSegmentsPerModule = Math.max(8, Math.round((isWholeOrganism ? 72 : isProteinFold ? 84 : 48) * quality.matrixRatio));

  for (const [moduleName, entries] of byModule.entries()) {
    if (entries.length < 2) {
      continue;
    }
    const ranked = [...entries]
      .sort((a, b) => selectedNeighborRank(a.node) - selectedNeighborRank(b.node) || a.node.path.localeCompare(b.node.path))
      .slice(0, maxNodesPerModule);

    const linePositions = [];
    const lineColors = [];
    const pointPositions = [];
    const pointColors = [];
    const connected = new Set();
    let segmentCount = 0;

    for (const entry of ranked) {
      const baseColor = new THREE.Color(matrixColor(entry.node));
      pointPositions.push(entry.position.x, entry.position.y, entry.position.z);
      pointColors.push(baseColor.r, baseColor.g, baseColor.b);
      const nearest = ranked
        .filter((candidate) => candidate !== entry)
        .map((candidate) => ({
          candidate,
          distance: entry.position.distanceTo(candidate.position),
        }))
        .sort((a, b) => a.distance - b.distance)
        .slice(0, entry.node.role === "changed" || entry.node.reviewPriority ? 3 : 2);

      for (const { candidate, distance } of nearest) {
        if (segmentCount >= maxSegmentsPerModule) {
          break;
        }
        const key = entry.node.path < candidate.node.path ? `${entry.node.path}:${candidate.node.path}` : `${candidate.node.path}:${entry.node.path}`;
        if (connected.has(key)) {
          continue;
        }
        connected.add(key);
        const fade = Math.min(0.76, distance / (isProteinFold ? 22 : isWholeOrganism ? 30 : 18));
        const startColor = baseColor.clone().lerp(new THREE.Color(0xffffff), entry.node.role === "changed" ? 0.24 : 0.08);
        const endColor = new THREE.Color(matrixColor(candidate.node)).lerp(new THREE.Color(0x0b1820), fade);
        pushLineSegment(linePositions, lineColors, entry.position, candidate.position, startColor, endColor);
        segmentCount += 1;
      }
    }

    if (!linePositions.length || !pointPositions.length) {
      continue;
    }

    const lineGeometry = track(new THREE.BufferGeometry());
    lineGeometry.setAttribute("position", new THREE.Float32BufferAttribute(linePositions, 3));
    lineGeometry.setAttribute("color", new THREE.Float32BufferAttribute(lineColors, 3));
    const lineMaterial = track(
      new THREE.LineBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true,
      }),
    );
    group.add(new THREE.LineSegments(lineGeometry, lineMaterial));

    const pointGeometry = track(new THREE.BufferGeometry());
    pointGeometry.setAttribute("position", new THREE.Float32BufferAttribute(pointPositions, 3));
    pointGeometry.setAttribute("color", new THREE.Float32BufferAttribute(pointColors, 3));
    const pointMaterial = track(
      new THREE.PointsMaterial({
        map: texture,
        vertexColors: true,
        size: isProteinFold ? 0.5 : isWholeOrganism ? 0.42 : 0.58,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true,
        sizeAttenuation: true,
      }),
    );
    group.add(new THREE.Points(pointGeometry, pointMaterial));
    const layerCenter = ranked.reduce((center, entry) => center.add(entry.position), new THREE.Vector3()).divideScalar(ranked.length);
    const layerRadius = ranked.reduce((radius, entry) => Math.max(radius, layerCenter.distanceTo(entry.position)), 0);
    const moduleTint = ranked.reduce((tint, entry) => tint.add(new THREE.Color(matrixColor(entry.node))), new THREE.Color()).multiplyScalar(1 / ranked.length);
    group.userData.layers.push({
      lineMaterial,
      pointMaterial,
      baseColor: moduleTint,
      tintTarget: moduleTint.clone(),
      center: layerCenter,
      focusRadius: Math.max(isProteinFold ? 22 : isWholeOrganism ? 34 : 26, layerRadius * 1.8),
      baseLineOpacity: (isProteinFold ? 0.13 : isWholeOrganism ? 0.085 : 0.11) * (quality.name === "cinematic" ? 1 : 0.48),
      basePointOpacity: (isProteinFold ? 0.34 : isWholeOrganism ? 0.24 : 0.3) * (quality.name === "cinematic" ? 1 : 0.52),
      basePointSize: pointMaterial.size,
      speed: 0.32 + unit(moduleName, 151) * 0.22,
      phase: unit(moduleName, 152) * Math.PI * 2,
    });
  }

  if (!group.userData.layers.length) {
    return null;
  }
  organism.add(group);
  return group;
}

function addClusterLightFields({ organism, modules, moduleCenters, moduleCounts, isProteinFold, isWholeOrganism, isHealth, algorithm, texture, veilTexture, coronaTexture, quality, track }) {
  if (!modules.length) {
    return [];
  }

  const fields = [];
  const group = new THREE.Group();
  const maxFields = Math.max(3, Math.round((isWholeOrganism ? 18 : isProteinFold ? 10 : 8) * quality.companionRatio));
  const visibleModules = modules.slice(0, maxFields);

  for (const moduleName of visibleModules) {
    const center = moduleCenters.get(moduleName);
    if (!center) {
      continue;
    }

    const count = moduleCounts.get(moduleName) || 1;
    const seed = unit(moduleName, 123);
    const color = clusterLightColor(moduleName, isProteinFold, isWholeOrganism, isHealth);
    const radius = (isProteinFold ? 7.8 : isWholeOrganism ? 8.8 : 6.8) + Math.sqrt(count) * (isWholeOrganism ? 1.34 : 1.12);
    const material = track(
      new THREE.SpriteMaterial({
        map: texture,
        color,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true,
      }),
    );
    const sprite = new THREE.Sprite(material);
    sprite.position.copy(center);
    sprite.position.z -= radius * (0.18 + seed * 0.1);
    sprite.scale.set(radius * 2.18, radius * (isProteinFold ? 1.35 : 1.78), 1);
    group.add(sprite);

    const coronaMaterial = track(
      new THREE.SpriteMaterial({
        map: coronaTexture,
        color: new THREE.Color(color).lerp(new THREE.Color(0xffffff), 0.12),
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true,
      }),
    );
    const corona = new THREE.Sprite(coronaMaterial);
    corona.position.copy(center);
    corona.position.z -= radius * (0.24 + seed * 0.12);
    corona.rotation.z = unit(moduleName, 135) * Math.PI * 2;
    corona.scale.set(radius * 2.52, radius * (isProteinFold ? 1.48 : 1.92), 1);
    group.add(corona);

    const veilMaterial = track(
      new THREE.SpriteMaterial({
        map: veilTexture,
        color: new THREE.Color(color).lerp(new THREE.Color(0xffffff), 0.18),
        transparent: true,
        opacity: 0,
        blending: THREE.NormalBlending,
        depthWrite: false,
        depthTest: true,
      }),
    );
    const veil = new THREE.Sprite(veilMaterial);
    veil.position.copy(center);
    veil.position.z -= radius * (0.28 + seed * 0.16);
    veil.rotation.z = unit(moduleName, 131) * Math.PI * 2;
    veil.scale.set(radius * 2.76, radius * (isProteinFold ? 1.62 : 2.06), 1);
    group.add(veil);

    const ringMaterial = track(
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true,
      }),
    );
    const ring = new THREE.Mesh(track(new THREE.TorusGeometry(1, 0.01, 8, 96)), ringMaterial);
    ring.position.copy(center);
    ring.rotation.set(Math.PI / 2 + (unit(moduleName, 124) - 0.5) * 0.45, (unit(moduleName, 125) - 0.5) * 0.34, unit(moduleName, 126) * Math.PI);
    ring.scale.set(radius * 0.82, radius * (isProteinFold ? 0.52 : 0.68), 1);
    group.add(ring);

    const sweep = new THREE.Group();
    sweep.position.copy(center);
    sweep.rotation.copy(ring.rotation);
    const sweepMaterial = track(
      new THREE.LineBasicMaterial({
        color: new THREE.Color(color).lerp(new THREE.Color(0xffffff), 0.36),
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true,
      }),
    );
    const sweepLine = new THREE.Line(createClusterSweepGeometry({ radius, isProteinFold, track }), sweepMaterial);
    sweep.add(sweepLine);
    group.add(sweep);

    const baseOpacity = (isProteinFold ? 0.13 : isWholeOrganism ? 0.1 : 0.14) * (quality.name === "cinematic" ? 1 : 0.7);
    const contourCount = Math.max(2, Math.round((isWholeOrganism ? 3 : isProteinFold ? 4 : 4) * quality.fieldRatio));
    const contours = [];
    for (let contourIndex = 0; contourIndex < contourCount; contourIndex += 1) {
      const contourSeed = `${moduleName}:contour:${contourIndex}`;
      const contourMaterial = track(
        new THREE.LineBasicMaterial({
          color: new THREE.Color(color).lerp(new THREE.Color(contourIndex % 2 ? 0xfff2bd : 0xcaf4ff), 0.24),
          transparent: true,
          opacity: 0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          depthTest: true,
        }),
      );
      const contour = new THREE.LineLoop(
        createClusterContourGeometry({
          radius: radius * (0.74 + contourIndex * 0.1),
          yScale: isProteinFold ? 0.54 + contourIndex * 0.035 : 0.66 + contourIndex * 0.045,
          seed: contourSeed,
          track,
        }),
        contourMaterial,
      );
      contour.position.copy(center);
      contour.rotation.set(
        Math.PI / 2 + (unit(contourSeed, 6) - 0.5) * 0.52,
        (unit(contourSeed, 7) - 0.5) * 0.42,
        unit(contourSeed, 8) * Math.PI * 2,
      );
      group.add(contour);
      contours.push({
        line: contour,
        material: contourMaterial,
        baseColor: contourMaterial.color.clone(),
        baseOpacity: baseOpacity * (0.28 + contourIndex * 0.06) * (quality.name === "cinematic" ? 1 : 0.54),
        baseScaleX: 1,
        baseScaleY: 1,
        baseRotationX: contour.rotation.x,
        phase: unit(contourSeed, 9) * Math.PI * 2,
        pulseSpeed: 0.36 + unit(contourSeed, 10) * 0.28,
        driftSpeed: 0.18 + unit(contourSeed, 11) * 0.16,
        rotationSpeed: (0.00035 + unit(contourSeed, 12) * 0.00065) * (unit(contourSeed, 13) > 0.5 ? 1 : -1),
      });
    }
    const surfaceSparks = [];
    const sparkCount = Math.max(1, Math.round((isWholeOrganism ? 2 : isProteinFold ? 3 : 4) * quality.companionRatio));
    for (let sparkIndex = 0; sparkIndex < sparkCount; sparkIndex += 1) {
      const sparkSeed = `${moduleName}:surface-spark:${sparkIndex}`;
      const sparkMaterial = track(
        new THREE.SpriteMaterial({
          map: texture,
          color: new THREE.Color(color).lerp(new THREE.Color(0xffffff), 0.28),
          transparent: true,
          opacity: 0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          depthTest: true,
        }),
      );
      const spark = new THREE.Sprite(sparkMaterial);
      const orbitX = radius * (0.58 + unit(sparkSeed, 1) * 0.26);
      const orbitY = radius * (isProteinFold ? 0.38 : 0.5) * (0.74 + unit(sparkSeed, 2) * 0.28);
      const orbitZ = radius * (0.12 + unit(sparkSeed, 3) * 0.22);
      spark.scale.setScalar(0.72 + unit(sparkSeed, 4) * 0.58);
      group.add(spark);
      surfaceSparks.push({
        sprite: spark,
        baseColor: sparkMaterial.color.clone(),
        center: center.clone(),
        orbitX,
        orbitY,
        orbitZ,
        baseScale: spark.scale.x,
        baseOpacity: baseOpacity * (0.7 + unit(sparkSeed, 5) * 0.45),
        phase: unit(sparkSeed, 6) * Math.PI * 2,
        speed: (0.18 + unit(sparkSeed, 7) * 0.16) * (unit(sparkSeed, 8) > 0.5 ? 1 : -1),
      });
    }
    fields.push({
      sprite,
      baseColor: material.color.clone(),
      baseOpacity,
      baseScaleX: radius * 2.18,
      baseScaleY: radius * (isProteinFold ? 1.35 : 1.78),
      baseZ: sprite.position.z,
      focusRadius: radius * (isProteinFold ? 3.8 : isWholeOrganism ? 4.8 : 4.2),
      corona,
      coronaBaseColor: coronaMaterial.color.clone(),
      coronaBaseOpacity: baseOpacity * (isProteinFold ? 0.72 : isWholeOrganism ? 0.56 : 0.64),
      coronaBaseScaleX: radius * 2.52,
      coronaBaseScaleY: radius * (isProteinFold ? 1.48 : 1.92),
      coronaRotationSpeed: (0.00028 + unit(moduleName, 136) * 0.00042) * (unit(moduleName, 137) > 0.5 ? 1 : -1),
      veil,
      veilBaseColor: veilMaterial.color.clone(),
      veilBaseOpacity: baseOpacity * (isProteinFold ? 0.62 : 0.5),
      veilBaseScaleX: radius * 2.76,
      veilBaseScaleY: radius * (isProteinFold ? 1.62 : 2.06),
      veilRotationSpeed: (0.00055 + unit(moduleName, 132) * 0.00065) * (unit(moduleName, 133) > 0.5 ? 1 : -1),
      phase: seed * Math.PI * 2,
      speed: 0.42 + unit(moduleName, 127) * 0.26,
      driftSpeed: 0.18 + unit(moduleName, 128) * 0.12,
      drift: radius * 0.04,
      ring,
      ringBaseColor: ringMaterial.color.clone(),
      ringBaseOpacity: baseOpacity * 0.7,
      rotationSpeed: (0.0008 + unit(moduleName, 129) * 0.0012) * (seed > 0.5 ? 1 : -1),
      sweep,
      sweepMaterial,
      sweepBaseColor: sweepMaterial.color.clone(),
      sweepBaseOpacity: baseOpacity * 1.35,
      sweepRotationSpeed: (0.0028 + unit(moduleName, 134) * 0.0022) * (seed > 0.5 ? 1 : -1),
      contours,
      surfaceSparks,
    });
  }

  if (fields.length) {
    organism.add(group);
  }
  return fields;
}

function createClusterSweepGeometry({ radius, isProteinFold, track }) {
  const positions = [];
  const arc = Math.PI * 0.58;
  const start = -arc * 0.5;
  const segments = 36;
  const radiusX = radius * 0.82;
  const radiusY = radius * (isProteinFold ? 0.52 : 0.68);
  for (let index = 0; index <= segments; index += 1) {
    const progress = index / segments;
    const angle = start + progress * arc;
    positions.push(Math.cos(angle) * radiusX, Math.sin(angle) * radiusY, Math.sin(progress * Math.PI) * radius * 0.035);
  }
  const geometry = track(new THREE.BufferGeometry());
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  return geometry;
}

function createClusterContourGeometry({ radius, yScale, seed, track }) {
  const positions = [];
  const segments = 112;
  for (let index = 0; index < segments; index += 1) {
    const progress = index / segments;
    const angle = progress * Math.PI * 2;
    const wobble =
      Math.sin(angle * 3 + unit(seed, 1) * Math.PI * 2) * radius * 0.035 +
      Math.cos(angle * 5 + unit(seed, 2) * Math.PI * 2) * radius * 0.018 +
      Math.sin(angle * 8 + unit(seed, 3) * Math.PI * 2) * radius * 0.01;
    const localRadius = radius + wobble;
    positions.push(
      Math.cos(angle) * localRadius * (0.94 + unit(seed, 4) * 0.08),
      Math.sin(angle) * localRadius * yScale,
      Math.sin(angle * 2 + unit(seed, 5) * Math.PI * 2) * radius * 0.028,
    );
  }
  const geometry = track(new THREE.BufferGeometry());
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  return geometry;
}

function clusterLightColor(moduleName, isProteinFold, isWholeOrganism, isHealth) {
  if (isHealth) {
    return unit(moduleName, 130) > 0.5 ? 0xa7f0c2 : 0xf6c86a;
  }
  if (isProteinFold) {
    return domainColor(moduleName);
  }
  if (isWholeOrganism) {
    return unit(moduleName, 131) > 0.62 ? 0xf6c86a : unit(moduleName, 132) > 0.36 ? 0x55c7ff : 0x78cfa4;
  }
  return unit(moduleName, 133) > 0.58 ? 0xf6c86a : 0x55c7ff;
}

function addClusterCurrents({ organism, modules, moduleCenters, moduleCounts, isProteinFold, isWholeOrganism, isHealth, algorithm, texture, quality, track }) {
  if (modules.length < 2 || quality.name === "reduced-motion") {
    return [];
  }

  const currents = [];
  const group = new THREE.Group();
  const orderedModules = [...modules].sort((a, b) => {
    const centerA = moduleCenters.get(a) || new THREE.Vector3();
    const centerB = moduleCenters.get(b) || new THREE.Vector3();
    return Math.atan2(centerA.y, centerA.x) - Math.atan2(centerB.y, centerB.x);
  });
  const maxConnections = Math.min(orderedModules.length, Math.max(2, Math.round((isWholeOrganism ? 7 : isProteinFold ? 5 : 4) * quality.flowRatio)));

  for (let index = 0; index < maxConnections; index += 1) {
    const sourceName = orderedModules[index];
    const targetName = orderedModules[(index + 1) % orderedModules.length];
    if (!sourceName || !targetName || sourceName === targetName) {
      continue;
    }

    const start = moduleCenters.get(sourceName);
    const end = moduleCenters.get(targetName);
    if (!start || !end) {
      continue;
    }

    const distance = start.distanceTo(end);
    if (!Number.isFinite(distance) || distance < 6) {
      continue;
    }

    const seed = unit(`${sourceName}:${targetName}:current`, 134);
    const middle = start.clone().lerp(end, 0.5);
    const lift = (isProteinFold ? 10 : isWholeOrganism ? 16 : 9) + distance * 0.16 + seed * 8;
    middle.z += lift;
    middle.x += (unit(sourceName, 135) - 0.5) * algorithm.edgeSpread * 1.4;
    middle.y += (unit(targetName, 136) - 0.5) * algorithm.edgeSpread * 1.4;
    const curve = new THREE.CatmullRomCurve3([start.clone(), middle, end.clone()]);
    const color = clusterCurrentColor(sourceName, targetName, isHealth, isProteinFold);
    const countBoost = Math.min(1.8, Math.sqrt((moduleCounts.get(sourceName) || 1) + (moduleCounts.get(targetName) || 1)) / 4);
    const tubeRadius = (isWholeOrganism ? 0.12 : isProteinFold ? 0.085 : 0.075) + countBoost * 0.018;
    const tubeMaterial = track(createEnergyTubeMaterial({ color, opacity: 0, phase: unit(`${sourceName}:${targetName}:current-phase`, 141) * Math.PI * 2 }));
    const tube = new THREE.Mesh(track(new THREE.TubeGeometry(curve, 42, tubeRadius, 7, false)), tubeMaterial);
    group.add(tube);

    const lineMaterial = track(
      new THREE.LineBasicMaterial({
        color,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true,
      }),
    );
    const line = new THREE.Line(track(new THREE.BufferGeometry().setFromPoints(curve.getPoints(42))), lineMaterial);
    group.add(line);

    const beads = [];
    const beadCount = quality.name === "cinematic" ? 3 : 1;
    for (let beadIndex = 0; beadIndex < beadCount; beadIndex += 1) {
      const beadMaterial = track(
        new THREE.SpriteMaterial({
          map: texture,
          color,
          transparent: true,
          opacity: 0,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          depthTest: true,
        }),
      );
      const sprite = new THREE.Sprite(beadMaterial);
      sprite.position.copy(curve.getPointAt((seed + beadIndex / beadCount) % 1));
      sprite.scale.setScalar(isWholeOrganism ? 2.4 : isProteinFold ? 1.85 : 1.65);
      group.add(sprite);
      beads.push({
        sprite,
        baseOpacity: isWholeOrganism ? 0.34 : isProteinFold ? 0.4 : 0.36,
        baseScale: isWholeOrganism ? 2.4 : isProteinFold ? 1.85 : 1.65,
        speed: (0.055 + seed * 0.025) * quality.motionScale,
        phase: (seed + beadIndex / beadCount) % 1,
      });
    }

    currents.push({
      curve,
      tube,
      line,
      beads,
      waveAnchor: curve.getPoint(0.5),
      baseColor: lineMaterial.color.clone(),
      baseTubeOpacity: (isWholeOrganism ? 0.1 : isProteinFold ? 0.13 : 0.12) * (quality.name === "cinematic" ? 1 : 0.7),
      baseLineOpacity: (isWholeOrganism ? 0.28 : isProteinFold ? 0.34 : 0.32) * (quality.name === "cinematic" ? 1 : 0.7),
      speed: 0.44 + seed * 0.22,
      phase: seed * Math.PI * 2,
    });
  }

  if (currents.length) {
    organism.add(group);
  }
  return currents;
}

function clusterCurrentColor(sourceName, targetName, isHealth, isProteinFold) {
  if (isHealth) {
    return unit(`${sourceName}:${targetName}`, 137) > 0.5 ? 0xa7f0c2 : 0xffd166;
  }
  if (isProteinFold) {
    return unit(`${sourceName}:${targetName}`, 138) > 0.5 ? 0x9ee7ff : 0xfff2bd;
  }
  return unit(`${sourceName}:${targetName}`, 139) > 0.54 ? 0xfff2bd : 0x55c7ff;
}

function pushLineSegment(positions, colors, start, end, startColor, endColor) {
  positions.push(start.x, start.y, start.z, end.x, end.y, end.z);
  colors.push(startColor.r, startColor.g, startColor.b, endColor.r, endColor.g, endColor.b);
}

function matrixColor(node) {
  if (node.reviewPriority) return 0xfff2bd;
  if (node.role === "changed") return 0xff8b78;
  if (node.role === "impacted") return 0x5ad0ff;
  if (node.isTest) return 0xa7f0c2;
  if (node.isBoundary) return 0xf6c86a;
  return 0x8aa2ae;
}

function createSceneLabel({ title, subtitle, color = 0xcfe9f3, scale = 7, meta = "module", track }) {
  const width = 512;
  const height = 184;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  context.clearRect(0, 0, width, height);
  const accent = colorToCss(color, 0.82);
  const glow = context.createRadialGradient(18, 68, 0, 18, 68, 140);
  glow.addColorStop(0, colorToCss(color, 0.16));
  glow.addColorStop(0.46, colorToCss(color, 0.055));
  glow.addColorStop(1, "rgba(255,255,255,0)");
  context.fillStyle = glow;
  context.fillRect(0, 0, width * 0.56, height);
  context.fillStyle = accent;
  context.fillRect(0, 112, 52, 1.5);
  context.fillStyle = colorToCss(color, 0.26);
  context.fillRect(58, 112, 96, 1);
  context.font = "700 34px system-ui, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif";
  context.shadowColor = "rgba(0,0,0,0.55)";
  context.shadowBlur = 10;
  context.shadowOffsetY = 2;
  context.fillStyle = "rgba(238,246,248,0.92)";
  context.fillText(trimLabel(title, 24), 0, 58);
  context.font = "500 24px system-ui, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif";
  context.shadowBlur = 8;
  context.shadowOffsetY = 1;
  context.fillStyle = "rgba(159,178,191,0.82)";
  context.fillText(trimLabel(subtitle, 30), 0, 94);
  context.shadowBlur = 0;
  context.shadowOffsetY = 0;
  context.fillStyle = accent;
  context.beginPath();
  context.arc(8, 113, 4, 0, Math.PI * 2);
  context.fill();

  const texture = track(new THREE.CanvasTexture(canvas));
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = track(
    new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
      depthTest: false,
    }),
  );
  const sprite = new THREE.Sprite(material);
  sprite.scale.set(scale * (width / height), scale, 1);
  sprite.userData.phase = unit(title, 88) * Math.PI * 2;
  sprite.userData.opacity = material.opacity;
  sprite.userData.baseColor = material.color.clone();
  sprite.userData.baseScaleX = sprite.scale.x;
  sprite.userData.baseScaleY = sprite.scale.y;
  sprite.userData.baseZ = 0;
  sprite.userData.basePositionCaptured = false;
  return sprite;
}

function createLabelLeader({ start, end, color = 0x9bd6e3, track }) {
  const startVector = toVector3(start);
  const endVector = toVector3(end);
  const direction = endVector.clone().sub(startVector);
  const length = direction.length() || 1;
  const insetStart = startVector.clone().add(direction.clone().multiplyScalar(0.18));
  const insetEnd = startVector.clone().add(direction.clone().multiplyScalar(Math.max(0.32, 1 - 2.4 / length)));
  const mid = insetStart.clone().lerp(insetEnd, 0.58);
  mid.z += Math.min(7, Math.max(1.6, length * 0.1));
  mid.x += (unit(`${startVector.x}:${endVector.x}`, 122) - 0.5) * Math.min(3.2, length * 0.08);
  const curve = new THREE.CatmullRomCurve3([insetStart, mid, insetEnd]);
  const points = curve.getPoints(12);
  const positions = [];
  const colors = [];
  const geometry = track(new THREE.BufferGeometry());
  const lineColor = new THREE.Color(color);
  const dimColor = lineColor.clone().multiplyScalar(0.16);
  points.forEach((point, index) => {
    const mix = index / Math.max(1, points.length - 1);
    const pointColor = lineColor.clone().lerp(dimColor, mix);
    positions.push(point.x, point.y, point.z);
    colors.push(pointColor.r, pointColor.g, pointColor.b);
  });
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  const material = track(
    new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.22,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true,
    }),
  );
  const leader = new THREE.Line(geometry, material);
  leader.userData.baseOpacity = material.opacity;
  leader.userData.baseColor = lineColor.clone();
  leader.userData.phase = unit(`${startVector.x}:${startVector.y}:${endVector.x}:${endVector.y}`, 121) * Math.PI * 2;
  leader.userData.midpoint = insetStart.clone().lerp(insetEnd, 0.58);
  return leader;
}

function toVector3(value) {
  return value?.isVector3 ? value : new THREE.Vector3(value?.x || 0, value?.y || 0, value?.z || 0);
}

function labelScaleForCount(count, isAtlas) {
  const base = isAtlas ? 5.8 : 4.8;
  return Math.min(isAtlas ? 8.4 : 6.8, base + Math.sqrt(Math.max(count, 1)) * 0.45);
}

function clusterLabelOffset(radius, labelScale, isAtlas) {
  const horizontal = radius * (isAtlas ? 0.82 : 0.92) + labelScale * (isAtlas ? 1.2 : 1.35);
  const vertical = radius * (isAtlas ? 0.5 : 0.58) + labelScale * 0.24;
  return new THREE.Vector3(horizontal, vertical, radius * 0.12);
}

function trimLabel(value, maxLength) {
  const text = String(value || "root");
  return text.length > maxLength ? `${text.slice(0, Math.max(0, maxLength - 1))}…` : text;
}

function colorToCss(hex, alpha) {
  const color = new THREE.Color(hex);
  return `rgba(${Math.round(color.r * 255)},${Math.round(color.g * 255)},${Math.round(color.b * 255)},${alpha})`;
}

function centerOrganismContents(organism) {
  const bounds = new THREE.Box3().setFromObject(organism);
  if (bounds.isEmpty()) {
    return;
  }
  const center = new THREE.Vector3();
  bounds.getCenter(center);
  if (!Number.isFinite(center.x) || !Number.isFinite(center.y) || !Number.isFinite(center.z)) {
    return;
  }
  for (const child of organism.children) {
    child.position.sub(center);
  }
}

function chooseVisibleNodes(allNodes) {
  return allNodes.filter((node) => node.role !== "unchanged").sort((a, b) => a.module.localeCompare(b.module) || a.path.localeCompare(b.path));
}

function chooseAtlasInteractiveNodes(allNodes, includeHealthSignals = false) {
  if (!includeHealthSignals) {
    return chooseVisibleNodes(allNodes);
  }
  return allNodes
    .filter((node) => node.role !== "unchanged" || nodeHealthState(node) !== "healthy")
    .sort((a, b) => healthOrder(nodeHealthState(a)) - healthOrder(nodeHealthState(b)) || a.path.localeCompare(b.path));
}

function chooseProteinFoldInteractiveNodes(allNodes, includeAll = false) {
  if (includeAll) {
    return [...allNodes].sort((a, b) => a.path.localeCompare(b.path));
  }
  return allNodes
    .filter((node) => node.role !== "unchanged" || node.reviewPriority || nodeHealthState(node) === "scar-tissue")
    .sort((a, b) => (a.reviewPriority || 99) - (b.reviewPriority || 99) || a.path.localeCompare(b.path));
}

export function cameraDistanceBounds(isAtlas, nodeCount, moduleCount, largestModuleCount = 1) {
  if (!isAtlas) {
    const initial = nodeCount <= 8 ? 58 : nodeCount <= 28 ? 74 : 94;
    return { initial, min: 28, max: 180, wheelFactor: 0.045 };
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

function proteinCameraDistanceBounds(nodeCount) {
  const initial = nodeCount <= 8 ? 62 : nodeCount <= 28 ? 84 : 118;
  return { initial, min: 30, max: Math.max(180, initial * 2.6), wheelFactor: 0.06 };
}

function moduleCenter(name, index, total, algorithm, unitSeparation = 1) {
  const separation = normalizeUnitSeparation(unitSeparation);
  if (total <= 1) {
    return new THREE.Vector3(0, 0, 0);
  }
  const angle = (index / Math.max(total, 1)) * Math.PI * 2 + unit(name, 1) * 0.45;
  const ring = algorithm.organRingBase + unit(name, 2) * algorithm.organRingRange;
  const genomeBand = algorithm.moduleLayout === "genome-ring" ? (index - (total - 1) / 2) * 3.2 : 0;
  const x = Math.cos(angle) * ring;
  const y = Math.sin(angle) * ring * algorithm.organYScale + (unit(name, 3) - 0.5) * 10 + genomeBand;
  const z = (unit(name, 4) - 0.5) * algorithm.organZRange;
  return new THREE.Vector3(x, y, z).multiplyScalar(separation);
}

function nodePosition(node, moduleCenters, moduleCounts, layoutContext = buildLayoutContext([node], [], getVisualizationAlgorithm()), algorithm = getVisualizationAlgorithm(), unitSeparation = 1) {
  const separation = normalizeUnitSeparation(unitSeparation);
  if (algorithm.id === "protein-fold" && layoutContext.positionByPath?.has(node.path)) {
    const position = layoutContext.positionByPath.get(node.path);
    return new THREE.Vector3(position.x, position.y, position.z).multiplyScalar(separation);
  }
  const organ = organName(node);
  const center = moduleCenters.get(organ) || new THREE.Vector3();
  const count = moduleCounts.get(organ) || 1;
  const radius = (2.3 + Math.sqrt(count) * 1.25) * separation;
  const order = layoutContext.pathOrder.get(node.path) || { index: 0, total: 1 };
  const chromosome = (order.index + 0.5) / Math.max(order.total, 1);
  const theta = chromosome * Math.PI * 2 + (unit(node.path, 5) - 0.5) * 0.36;
  const phi = Math.acos(2 * unit(node.path, 6) - 1);
  const pathDepth = Math.min(5, node.path.split("/").length - 1);
  const jitter = radius * (0.42 + pathDepth * 0.08 + unit(node.path, 7) * 0.44) * algorithm.clusterScale;
  const base =
    algorithm.nodeLayout === "chromosome-band"
      ? new THREE.Vector3(
          center.x + Math.cos(theta) * jitter * 0.9,
          center.y + (chromosome - 0.5) * radius * 2.4,
          center.z + Math.sin(theta) * jitter * 0.34 + pathDepth * 0.9 * separation,
        )
      : new THREE.Vector3(
          center.x + Math.sin(phi) * Math.cos(theta) * jitter,
          center.y + Math.sin(phi) * Math.sin(theta) * jitter,
          center.z + Math.cos(phi) * jitter,
        );
  const fold = layoutContext.foldOffsets.get(node.path);
  if (fold) {
    base.add(fold.clone().multiplyScalar(separation));
  }
  return base;
}

export function cellScale(node) {
  const changeDirection = diffChangeDirection(node);
  const lineWeight = Math.min(1.8, Math.sqrt(node.changedLines || 0) / 8) * (changeDirection === "reduction" ? 0.58 : 1);
  const depthWeight = node.role === "impacted" ? Math.max(0.1, 0.45 - (node.impactDepth || 1) * 0.08) : 0;
  const boundaryWeight = node.isBoundary ? 0.34 : 0;
  const roleWeight = node.role === "changed" ? (changeDirection === "reduction" ? 0.22 : 0.42) : node.role === "impacted" ? 0.18 : 0;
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
  if (diffChangeDirection(node) === "reduction") return 0x9bb7c8;
  if (node.role === "changed") return 0xff7043;
  if (node.role === "impacted") return 0x55c7ff;
  if (node.isTest) return 0xc8f2dc;
  if (node.isBoundary) return 0xf6c86a;
  return 0x74808e;
}

function focusLightColor(node) {
  if (!node) return 0xcaf4ff;
  if (node.reviewPriority) return 0xf0ddae;
  if (diffChangeDirection(node) === "reduction") return 0xb9d1dc;
  if (node.role === "changed") return 0xf2b3a3;
  if (node.role === "impacted") return 0xa9e8ff;
  if (node.isTest) return 0xd4f1e2;
  if (node.isBoundary) return 0xeccf8d;
  return 0xcaf4ff;
}

function atlasColor(node, expressive = false) {
  let baseColor;
  if (diffChangeDirection(node) === "reduction") {
    baseColor = 0x8aa7b8;
  } else if (node.role === "changed") {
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

export function diffChangeDirection(node) {
  if (!node || node.role !== "changed") return "none";
  const status = typeof node.status === "string" ? node.status[0] : "";
  const added = Number.isFinite(node.added) ? node.added : 0;
  const deleted = Number.isFinite(node.deleted) ? node.deleted : 0;
  if (status === "D") return "reduction";
  if (status === "A") return "growth";
  if (deleted > 0 && added === 0) return "reduction";
  if (added > 0 && deleted === 0) return "growth";
  if (deleted > added * 1.25) return "reduction";
  if (added > deleted * 1.25) return "growth";
  if (added || deleted) return "mixed";
  return "none";
}

function atlasImpactColor(node, isHealth = false) {
  if (isHealth) return healthColor(node);
  if (diffChangeDirection(node) === "reduction") return 0x9bb7c8;
  if (node.role === "changed") return 0xff9a6b;
  if (node.role === "impacted") return 0x69c5d8;
  return atlasColor(node, true);
}

function atlasImpactEmissive(node, isHealth = false) {
  if (isHealth) {
    const state = nodeHealthState(node);
    if (state === "inflamed") return 0x3d1d12;
    if (state === "fragile") return 0x3b2b08;
    if (state === "control-risk") return 0x3a2210;
    return 0x101820;
  }
  if (diffChangeDirection(node) === "reduction") return 0x173040;
  if (node.role === "changed") return 0x3d1d12;
  if (node.role === "impacted") return 0x163441;
  return 0x101820;
}

function cellEmissive(node) {
  if (diffChangeDirection(node) === "reduction") return 0x173040;
  if (node.role === "changed") return 0x8d2410;
  if (node.role === "impacted") return 0x0b5378;
  if (node.isTest) return 0x1b6d4a;
  if (node.isBoundary) return 0x5a3911;
  return 0x111827;
}

function baseCellEmissiveIntensity(node, { isWholeOrganism, isHealth, riskIntensity }) {
  if (isWholeOrganism) {
    if (node.role === "changed") return diffChangeDirection(node) === "reduction" ? 0.11 : 0.16;
    return isHealth ? 0.12 : 0.08;
  }
  if (node.role === "changed") return (diffChangeDirection(node) === "reduction" ? 0.24 : 0.42) * riskIntensity;
  if (node.role === "impacted") return 0.28;
  return 0.06;
}

function edgeLineMaterial(edge, hot, isAtlas) {
  if (edge.kind === "contact") {
    const strength = Math.min(edge.contactWeight || edge.weight || 1, 4);
    return {
      color: hot ? 0x9ee7ff : 0x7aa9b6,
      transparent: true,
      opacity: Math.min(isAtlas ? 0.62 : 0.42, 0.08 + strength * 0.1),
    };
  }
  const color = isAtlas ? (edge.inferred ? 0x5e6d7a : hot ? 0x9bd6e3 : 0x6e8794) : edge.inferred ? 0xa4acb8 : hot ? 0x79d8ff : 0x516070;
  return {
    color,
    transparent: !isAtlas,
    opacity: isAtlas ? 1 : edge.inferred ? 0.18 : hot ? 0.34 : 0.1,
  };
}

function addProteinFoldBackbones({ organism, visibleNodes, positionByPath, track }) {
  const byOrgan = new Map();
  for (const node of visibleNodes) {
    const position = positionByPath.get(node.path);
    if (!position) {
      continue;
    }
    const key = organName(node);
    if (!byOrgan.has(key)) {
      byOrgan.set(key, []);
    }
    byOrgan.get(key).push(node);
  }

  for (const [organ, organNodes] of byOrgan.entries()) {
    const points = organNodes
      .sort((a, b) => a.path.localeCompare(b.path))
      .map((node) => positionByPath.get(node.path))
      .filter(Boolean);

    if (points.length < 2) {
      continue;
    }

    const curve = new THREE.CatmullRomCurve3(points, false, "catmullrom", 0.28);
    const tube = new THREE.Mesh(
      track(new THREE.TubeGeometry(curve, Math.max(16, points.length * 7), 0.055, 6, false)),
      track(
        new THREE.MeshBasicMaterial({
          color: 0x9bd6e3,
          transparent: true,
          opacity: 0.32 + unit(organ, 60) * 0.16,
          depthWrite: false,
        }),
      ),
    );
    organism.add(tube);
  }
}

function addProteinFoldDomainMembranes({ organism, layoutNodes, positionByPath, track, organicMaterials = [], labelLeaderObjects = [] }) {
  const domains = summarizeProteinFoldDomains(layoutNodes, positionByPath).filter((domain) => domain.count > 1);
  const labels = [];
  for (const domain of domains) {
    const color = domainColor(domain.id);
    const shellScale = [
      Math.max(4.5, domain.span.x + 3.2),
      Math.max(4.5, domain.span.y + 3.2),
      Math.max(4.5, domain.span.z + 3.2),
    ];
    const softShell = new THREE.Mesh(
      track(new THREE.SphereGeometry(1, 36, 18)),
      track(
        createOrganicMembraneMaterial({
          color,
          opacity: 0.044,
          phase: unit(domain.id, 94) * 10,
          registry: organicMaterials,
          side: THREE.DoubleSide,
        }),
      ),
    );
    softShell.position.set(domain.center.x, domain.center.y, domain.center.z);
    softShell.scale.set(shellScale[0] * 1.16, shellScale[1] * 1.16, shellScale[2] * 1.16);
    organism.add(softShell);

    const membrane = new THREE.Mesh(
      track(new THREE.SphereGeometry(1, 28, 14)),
      track(
        createOrganicMembraneMaterial({
          color,
          opacity: 0.09,
          wireframe: true,
          phase: unit(domain.id, 95) * 10,
          registry: organicMaterials,
        }),
      ),
    );
    membrane.position.set(domain.center.x, domain.center.y, domain.center.z);
    membrane.scale.set(shellScale[0], shellScale[1], shellScale[2]);
    membrane.userData.domain = domain;
    organism.add(membrane);
    const label = createSceneLabel({
      title: domain.id,
      subtitle: `${domain.count} residue${domain.count === 1 ? "" : "s"}`,
      color,
      scale: Math.min(3.9, labelScaleForCount(domain.count, false)),
      meta: "domain",
      track,
    });
    label.position.set(domain.center.x + shellScale[0] * 1.8, domain.center.y + shellScale[1] * 1.34, domain.center.z + shellScale[2] * 0.22);
    const leader = createLabelLeader({ start: domain.center, end: label.position, color, track });
    organism.add(leader);
    labelLeaderObjects.push(leader);
    organism.add(label);
    labels.push(label);
  }
  return labels;
}

function addOrganTissueClusters({ organism, layoutNodes, moduleCenters, moduleCounts, positionByPath, track, isHealth, algorithm, organicMaterials = [], labelLeaderObjects = [] }) {
  const labels = [];
  for (const [moduleName, center] of moduleCenters.entries()) {
    const count = moduleCounts.get(moduleName) || 1;
    const radius = (5.2 + Math.sqrt(count) * 1.55) * algorithm.clusterScale;
    const organ = new THREE.Mesh(
      track(new THREE.SphereGeometry(radius, 32, 16)),
      track(
        createOrganicMembraneMaterial({
          color: isHealth ? 0x5b6670 : 0x66778a,
          opacity: isHealth ? 0.072 : 0.06,
          wireframe: true,
          phase: unit(moduleName, 96) * 10,
          registry: organicMaterials,
        }),
      ),
    );
    organ.position.copy(center);
    organ.rotation.set(unit(moduleName, 40) * Math.PI, unit(moduleName, 41) * Math.PI, unit(moduleName, 42) * Math.PI);
    organism.add(organ);
    const cloud = new THREE.Mesh(
      track(new THREE.SphereGeometry(radius * 1.04, 32, 16)),
      track(
        createOrganicMembraneMaterial({
          color: isHealth ? 0x4f7363 : 0x365b72,
          opacity: isHealth ? 0.038 : 0.03,
          phase: unit(moduleName, 97) * 10,
          registry: organicMaterials,
          side: THREE.DoubleSide,
        }),
      ),
    );
    cloud.position.copy(center);
    cloud.rotation.copy(organ.rotation);
    organism.add(cloud);
    const labelScale = labelScaleForCount(count, true);
    const label = createSceneLabel({
      title: moduleName,
      subtitle: `${count} file${count === 1 ? "" : "s"}`,
      color: isHealth ? 0xa7f0c2 : 0x9bd6e3,
      scale: labelScale,
      meta: "module",
      track,
    });
    label.position.copy(center).add(clusterLabelOffset(radius, labelScale, true));
    const leader = createLabelLeader({ start: center, end: label.position, color: isHealth ? 0xa7f0c2 : 0x9bd6e3, track });
    organism.add(leader);
    labelLeaderObjects.push(leader);
    organism.add(label);
    labels.push(label);
  }

  const tissueGroups = new Map();
  for (const node of layoutNodes) {
    const key = tissueName(node);
    if (!tissueGroups.has(key)) {
      tissueGroups.set(key, []);
    }
    tissueGroups.get(key).push(node);
  }

  for (const [key, tissueNodes] of tissueGroups.entries()) {
    if (tissueNodes.length < 2) {
      continue;
    }
    const center = new THREE.Vector3();
    for (const node of tissueNodes) {
      center.add(positionByPath.get(node.path) || new THREE.Vector3());
    }
    center.divideScalar(tissueNodes.length);
    const radius = (1.6 + Math.sqrt(tissueNodes.length) * 0.95) * algorithm.clusterScale;
    const tissue = new THREE.Mesh(
      track(new THREE.SphereGeometry(radius, 18, 10)),
      track(
        createOrganicMembraneMaterial({
          color: isHealth ? 0x9a7d4f : 0x6d8794,
          opacity: isHealth ? 0.052 : 0.038,
          wireframe: true,
          phase: unit(key, 98) * 10,
          registry: organicMaterials,
        }),
      ),
    );
    tissue.position.copy(center);
    tissue.rotation.set(unit(key, 43) * Math.PI, unit(key, 44) * Math.PI, unit(key, 45) * Math.PI);
    organism.add(tissue);
  }
  return labels;
}

function proteinResidueScale(scale, isProteinFold) {
  if (!isProteinFold) {
    return new THREE.Vector3(scale, scale, scale);
  }
  return new THREE.Vector3(scale * 0.62, scale * 1.55, scale * 0.62);
}

function proteinResidueRotation(node, isProteinFold) {
  if (!isProteinFold) {
    return new THREE.Quaternion();
  }
  return new THREE.Quaternion().setFromEuler(
    new THREE.Euler(
      unit(node.path, 70) * Math.PI,
      unit(node.path, 71) * Math.PI,
      unit(node.path, 72) * Math.PI,
    ),
  );
}

function buildCommitTransition({ previousData, scope, algorithm, isWholeOrganism, isHealth, isProteinFold, unitSeparation = 1 }) {
  return {
    startedAt: performance.now(),
    positionByPath: buildPositionMapForData(previousData, scope, algorithm, isWholeOrganism, isHealth, isProteinFold, unitSeparation),
  };
}

export function buildPositionMapForData(data, scope, algorithm, isWholeOrganism, isHealth, isProteinFold, unitSeparation = 1) {
  const normalizedUnitSeparation = normalizeUnitSeparation(unitSeparation);
  const roleOrder = { changed: 0, impacted: 1, unchanged: 2 };
  const nodes = [...(data.nodes || [])].sort((a, b) => {
    const roleDiff = (roleOrder[a.role] ?? 9) - (roleOrder[b.role] ?? 9);
    return roleDiff || a.path.localeCompare(b.path);
  });
  const visibleNodes = isProteinFold ? chooseProteinFoldInteractiveNodes(nodes, isWholeOrganism) : isWholeOrganism ? chooseAtlasInteractiveNodes(nodes, isHealth) : chooseVisibleNodes(nodes);
  const layoutNodes = isWholeOrganism || isProteinFold ? nodes : visibleNodes;
  const modules = [...new Set(layoutNodes.map((node) => organName(node)))].sort();
  const proteinFoldLayout = isProteinFold ? createProteinFoldLayout({ nodes: layoutNodes, edges: data.edges || [], reviewPriority: data.reviewPriority || [] }) : null;
  const moduleCenters = new Map(modules.map((name, index) => [name, moduleCenter(name, index, modules.length, algorithm, normalizedUnitSeparation)]));
  const moduleCounts = new Map();
  for (const node of layoutNodes) {
    const name = organName(node);
    moduleCounts.set(name, (moduleCounts.get(name) || 0) + 1);
  }
  const layoutContext = proteinFoldLayout || buildLayoutContext(layoutNodes, data.edges || [], algorithm);
  const positionByPath = new Map();
  for (const node of layoutNodes) {
    positionByPath.set(node.path, nodePosition(node, moduleCenters, moduleCounts, layoutContext, algorithm, normalizedUnitSeparation));
  }
  return positionByPath;
}

function transitionEdgeScale(edge, previousPositionByPath) {
  return previousPositionByPath.has(edge.source) && previousPositionByPath.has(edge.target) ? 0.35 : 0.04;
}

function easeInOutCubic(value) {
  return value < 0.5 ? 4 * value * value * value : 1 - Math.pow(-2 * value + 2, 3) / 2;
}

function easeOutCubic(value) {
  const clamped = Math.max(0, Math.min(1, value));
  return 1 - Math.pow(1 - clamped, 3);
}

function lerp(start, end, amount) {
  return start + (end - start) * amount;
}

function buildLayoutContext(nodes, edges, algorithm) {
  const byOrgan = new Map();
  for (const node of nodes) {
    const name = organName(node);
    if (!byOrgan.has(name)) {
      byOrgan.set(name, []);
    }
    byOrgan.get(name).push(node.path);
  }

  const pathOrder = new Map();
  for (const paths of byOrgan.values()) {
    paths.sort((a, b) => a.localeCompare(b));
    paths.forEach((path, index) => pathOrder.set(path, { index, total: paths.length }));
  }

  const visible = new Set(nodes.map((node) => node.path));
  const degree = new Map();
  for (const edge of edges) {
    if (!visible.has(edge.source) || !visible.has(edge.target)) {
      continue;
    }
    degree.set(edge.source, (degree.get(edge.source) || 0) + 1);
    degree.set(edge.target, (degree.get(edge.target) || 0) + 1);
  }

  const foldOffsets = new Map();
  for (const node of nodes) {
    const contacts = degree.get(node.path) || 0;
    const strength = Math.min(5.8 * algorithm.clusterScale, Math.sqrt(contacts) * algorithm.foldStrength);
    foldOffsets.set(
      node.path,
      new THREE.Vector3(
        (unit(node.path, 51) - 0.5) * strength,
        (unit(node.path, 52) - 0.5) * strength,
        (unit(node.path, 53) - 0.5) * strength * algorithm.foldZScale,
      ),
    );
  }

  return { pathOrder, foldOffsets };
}

function organName(node) {
  return node.organ || node.module || "root";
}

function tissueName(node) {
  const parts = node.path.split("/");
  if (parts.length <= 1) {
    return "root";
  }
  return parts.slice(0, Math.min(parts.length - 1, 3)).join("/");
}

export function nodeHealthState(node) {
  if (node.fileRole === "config/build/CI" || node.fileRole === "dependency/lockfile") {
    return "control-risk";
  }
  if (node.fileRole === "generated" || (node.role === "unchanged" && node.isHighChurn && node.coverage?.status === "missing")) {
    return "scar-tissue";
  }
  if (node.role === "changed" || node.role === "impacted" || node.isHighChurn) {
    return "inflamed";
  }
  if ((node.dependentCount || 0) >= 3 || node.riskTraits?.includes("no-tests") || node.coverage?.status === "missing") {
    return "fragile";
  }
  if (node.isSource || node.isTest) {
    return "healthy";
  }
  return "unknown";
}

function healthColor(node) {
  const state = nodeHealthState(node);
  if (state === "healthy") return 0x78cfa4;
  if (state === "inflamed") return node.role === "impacted" ? 0x69c5d8 : 0xff8a5b;
  if (state === "fragile") return 0xffd166;
  if (state === "control-risk") return 0xf4a261;
  if (state === "scar-tissue") return 0xb96d78;
  return 0x8090a0;
}

function domainColor(id) {
  const palette = [0x58c7d8, 0x78cfa4, 0xf2c96d, 0xd8a6ff, 0xff9f6e, 0x8fb7ff];
  return palette[Math.floor(unit(id, 61) * palette.length) % palette.length];
}

function healthOrder(state) {
  return {
    "control-risk": 0,
    inflamed: 1,
    fragile: 2,
    "scar-tissue": 3,
    unknown: 4,
    healthy: 5,
  }[state] ?? 5;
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
  if (filter.startsWith("diff:")) {
    return diffChangeDirection(node) === filter.slice("diff:".length);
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
  if (filter.startsWith("health:")) {
    return nodeHealthState(node) === filter.slice("health:".length);
  }
  return false;
}

function legendMatchesEdge(edge, filter, nodeByPath) {
  if (!filter) {
    return false;
  }
  if (filter === "edge:dependency") {
    return edge.kind !== "review" && edge.kind !== "contact";
  }
  if (filter === "edge:contact") {
    return edge.kind === "contact";
  }
  if (filter === "signal:review") {
    return edge.kind === "review";
  }
  const source = nodeByPath.get(edge.source);
  const target = nodeByPath.get(edge.target);
  return Boolean((source && legendMatchesNode(source, filter)) || (target && legendMatchesNode(target, filter)));
}

function normalizeTraceHighlight(trace) {
  if (!trace?.nodes?.length) {
    return null;
  }
  const nodes = new Set(trace.nodes);
  const edges = new Set((trace.edges || []).map((edge) => edgeKey(edge.source, edge.target)));
  return { nodes, edges };
}

function normalizeTimelineHighlight(shift) {
  if (!shift) {
    return null;
  }
  const mutation = new Set(shift.newMutations || []);
  const impact = new Set(shift.newImpact || []);
  const recovered = new Set(shift.recovered || []);
  const all = new Set([...mutation, ...impact, ...recovered]);
  if (!all.size) {
    return null;
  }
  return {
    trend: shift.spreadTrend || "steady",
    mutation,
    impact,
    recovered,
    all,
  };
}

function timelineHighlightKind(highlight, path) {
  if (!highlight) {
    return null;
  }
  if (highlight.mutation.has(path)) {
    return "mutation";
  }
  if (highlight.impact.has(path)) {
    return "impact";
  }
  if (highlight.recovered.has(path)) {
    return "recovered";
  }
  return null;
}

function traceMatchesEdge(edge, trace) {
  if (!trace) {
    return false;
  }
  return trace.edges.has(edgeKey(edge.source, edge.target)) || (edge.kind === "contact" && trace.nodes.has(edge.source) && trace.nodes.has(edge.target));
}

function timelineMatchesEdge(edge, highlight) {
  if (!highlight) {
    return false;
  }
  return highlight.all.has(edge.source) && highlight.all.has(edge.target);
}

function selectedMatchesEdge(edge, selectedPath) {
  if (!selectedPath || edge.kind === "review") {
    return false;
  }
  return edge.source === selectedPath || edge.target === selectedPath;
}

function selectedNeighborRank(node) {
  if (!node) return 9;
  if (node.role === "changed") return 0;
  if (node.reviewPriority) return 1;
  if (node.role === "impacted") return 2;
  if (node.isBoundary) return 3;
  if (node.isTest) return 4;
  return 5;
}

function edgeKey(source, target) {
  return source < target ? `${source}--${target}` : `${target}--${source}`;
}

function lightenHex(hex, amount) {
  return new THREE.Color(hex).lerp(new THREE.Color(0xffffff), amount).getHex();
}

function blendHex(hex, targetHex, amount) {
  return new THREE.Color(hex).lerp(new THREE.Color(targetHex), amount).getHex();
}

function timelineHighlightColor(kind, baseColor) {
  const target = {
    mutation: 0xff7043,
    impact: 0x55c7ff,
    recovered: 0x78cfa4,
  }[kind];
  return target ? new THREE.Color(baseColor).lerp(new THREE.Color(target), 0.64).getHex() : baseColor;
}

function decisionHighlightColor(status) {
  if (status === "blocked" || status === "pending") {
    return 0xff8a5b;
  }
  if (status === "ready") {
    return 0x9ff0bd;
  }
  return 0xfff2bd;
}

function decisionHighlightEmissive(status) {
  if (status === "blocked" || status === "pending") {
    return 0x7f1d1d;
  }
  if (status === "ready") {
    return 0x1b6d4a;
  }
  return 0x5a4620;
}

function proofHighlightColor(status) {
  if (status === "blocked" || status === "pending") {
    return 0xff8a5b;
  }
  if (status === "clear") {
    return 0xa7f0c2;
  }
  return 0xfff2bd;
}

function proofHighlightEmissive(status) {
  if (status === "blocked" || status === "pending") {
    return 0x7f1d1d;
  }
  if (status === "clear") {
    return 0x1b6d4a;
  }
  return 0x5a4620;
}

function verdictHighlightColor(status) {
  if (status === "blocked" || status === "pending") {
    return 0xff7043;
  }
  if (status === "clear") {
    return 0xa7f0c2;
  }
  if (status === "sampled" || status === "guarded") {
    return 0xfff2bd;
  }
  return 0x9ee7ff;
}

function verdictHighlightEmissive(status) {
  if (status === "blocked" || status === "pending") {
    return 0x8d2410;
  }
  if (status === "clear") {
    return 0x1b6d4a;
  }
  if (status === "sampled" || status === "guarded") {
    return 0x5a4620;
  }
  return 0x0b5378;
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

function renderTooltip(tooltip, node, reviewState = false, timelineKind = null, decisionStatus = null, proofStatus = null, verdictStatus = null) {
  if (!tooltip) {
    return;
  }
  if (!node) {
    tooltip.style.opacity = "0";
    return;
  }
  const state = typeof reviewState === "object" && reviewState ? reviewState : { attention: Boolean(reviewState), inspected: false, next: false };
  const boundary = node.boundaryReasons?.length ? `<br>Boundary: ${escapeHtml(node.boundaryReasons.join(", "))}` : "";
  const impact = node.impactDepth ? `<br>Impact depth: ${node.impactDepth}` : "";
  const diff = node.changedLines ? `<br>Diff: +${node.added} / -${node.deleted}` : "";
  const changeDirection = diffChangeDirection(node);
  const direction = changeDirection !== "none" ? `<br>Change: ${escapeHtml(changeDirection)}` : "";
  const coverage = node.coverage?.status && node.coverage.status !== "not-applicable" ? `<br>Coverage: ${escapeHtml(node.coverage.status)}` : "";
  const risk = node.riskTraits?.length ? `<br>Risk: ${escapeHtml(node.riskTraits.join(", "))}` : "";
  const priority = node.reviewPriority ? `<br>Review priority: ${node.reviewPriority}` : "";
  const review = reviewStateTooltip(state);
  const timeline = timelineKind ? `<br>Timeline: ${escapeHtml(timelineTooltipLabel(timelineKind))}` : "";
  const decision = decisionStatus ? `<br>Decision: ${escapeHtml(decisionTooltipLabel(decisionStatus))}` : "";
  const proof = proofStatus ? `<br>Proof: ${escapeHtml(decisionTooltipLabel(proofStatus))}` : "";
  const verdict = verdictStatus ? `<br>Verdict: ${escapeHtml(verdictTooltipLabel(verdictStatus))}` : "";
  const health = `<br>Health: ${escapeHtml(nodeHealthState(node).replace("-", " "))}`;
  tooltip.innerHTML = `<strong>${escapeHtml(node.path)}</strong>${escapeHtml(organName(node))} / ${escapeHtml(node.fileRole || "unknown")} / ${escapeHtml(node.role)}${health}${verdict}${decision}${proof}${timeline}${diff}${direction}${impact}${coverage}${boundary}${risk}${priority}${review}`;
  tooltip.style.opacity = "1";
}

function reviewStateTooltip(state) {
  const labels = [];
  if (state.next) {
    labels.push("next target");
  }
  if (state.verdict) {
    labels.push("verdict target");
  }
  if (state.proof) {
    labels.push("proof target");
  }
  if (state.inspected) {
    labels.push("reviewed");
  }
  if (state.resolved) {
    labels.push("resolved");
  }
  if (state.attention) {
    labels.push("needs attention");
  }
  return labels.length ? `<br>Review: ${escapeHtml(labels.join(", "))}` : "";
}

function decisionTooltipStatus(decision, path) {
  return decision?.path === path ? decision.status || "target" : null;
}

function proofTooltipStatus(proof, path) {
  return proof?.path === path ? proof.status || "target" : null;
}

function verdictTooltipStatus(verdict, path) {
  return verdict?.path === path ? verdict.status || "target" : null;
}

function verdictTooltipLabel(status) {
  return {
    blocked: "verdict blocker",
    pending: "verdict evidence target",
    guarded: "guarded verdict context",
    sampled: "sampled verdict target",
    clear: "clear verdict",
  }[status] || "review verdict target";
}

function decisionTooltipLabel(status) {
  return {
    blocked: "approval blocked here",
    pending: "next review target",
    guarded: "guarded approval context",
    sampled: "sampled scope target",
    ready: "ready decision target",
  }[status] || "review decision target";
}

function timelineTooltipLabel(kind) {
  return {
    mutation: "new mutation",
    impact: "newly affected",
    recovered: "recovered",
  }[kind] || kind;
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
