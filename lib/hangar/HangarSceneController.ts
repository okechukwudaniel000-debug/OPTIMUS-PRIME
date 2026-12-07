import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  CALLOUT_DEFS,
  CalloutDef,
  HANGAR_CONFIG,
  KinematicsEngineCore,
  MaterialPalette,
  RawKinematicsSpec,
  applyEasing,
  clamp01,
  classifyMaterialPalette,
  computeAutoDistScale,
  computeAutoTargetY,
} from '@/lib/kinematics';
import { buildAutobotHangar, HangarEnvRefs } from './buildHangar';
import { loadChunkedGlbBuffer } from './loadModel';
import { createDaylightMetallicStudioIBL, createSoftRadialGlowTexture } from './textures';
import {
  DriveState,
  FootContactEntry,
  JointGizmoEntry,
  RobotOverlayState,
  applyDrivingWheelOverlays,
  applyRobotActionOverlays,
  buildJointGizmos,
  extractSoleContactPoints,
} from './robotOverlay';

export interface HudSnapshot {
  ready: boolean;
  t: number;
  playing: boolean;
  direction: number;
  slomo: boolean;
  wireframe: boolean;
  exploded: boolean;
  xray: boolean;
  doorOpen: boolean;
  calloutsVisible: boolean;
  uiClean: boolean;
  selectedCallout: string;
  activeCamPreset: string;
  activeSlide: number;
  brandModeClass: 'truck' | 'robot' | 'transition';
  brandStateLabel: string;
  specHeader: string;
  specDesc: string;
  stageCode: string;
  jointCount: number;
  meshCount: number;
  groundMinY: number;
  powerVal: number;
  armorVal: number;
  speedValLabel: string;
  speedFrac: number;
  jointsValLabel: string;
  ctaLabel: string;
  badgeLabel: string;
  revertMode: boolean;
  scrubTimeSec: number;
  carouselCaption: string;
  compTitle: string;
  compCode: string;
  compDesc: string;
  compMat: string;
  compJnt: string;
  driveSpeed: number;
  robotWalking: boolean;
}

export interface LoaderSnapshot {
  done: boolean;
  progressPct: number;
  statusText: string;
  errorText: string | null;
}

export interface ControllerCallbacks {
  onHudUpdate: (hud: HudSnapshot) => void;
  onLoaderUpdate: (loader: LoaderSnapshot) => void;
}

interface ModelMeshEntry {
  mesh: THREE.SkinnedMesh;
  origMat: THREE.Material;
  xrayMat: THREE.Material;
  palette: MaterialPalette;
  hasVertexColors: boolean;
}

interface WireSourcePart {
  parentJoint: THREE.Object3D;
  geometry: THREE.BufferGeometry;
  palette: MaterialPalette;
}

interface WireEdgeEntry {
  joint: THREE.Object3D;
  lines: THREE.LineSegments;
}

const MOVE_DURATIONS: Record<string, number> = {
  punch: 1.65,
  salute: 2.15,
  stomp: 1.9,
};

function detectSoftwareWebGL(): boolean {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

export class HangarSceneController {
  private container: HTMLElement;
  private calloutsLayer: HTMLElement;
  private calloutSvg: SVGSVGElement;
  private callbacks: ControllerCallbacks;

  private isSoftwareGl: boolean;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private env: HangarEnvRefs;

  private hemiLight: THREE.HemisphereLight;
  private keyLight: THREE.DirectionalLight;
  private rimLight: THREE.DirectionalLight;
  private readonly KEY_OFFSET = new THREE.Vector3(10.5, 16.2, 11.5);
  private readonly RIM_OFFSET = new THREE.Vector3(-11.0, 13.0, -12.5);

  private vehicleRig: THREE.Group;
  private headlightVisualGroup: THREE.Group;
  private brakeFloorPool: THREE.Mesh;
  private opticFlareMat: THREE.SpriteMaterial;
  private opticGlowSprites: THREE.Sprite[] = [];
  private brakeLightMats: THREE.MeshStandardMaterial[] = [];
  private opticMats: THREE.MeshStandardMaterial[] = [];

  private kinematics = new KinematicsEngineCore();
  private jointNodes = new Map<string, THREE.Object3D>();
  private unmappedJoints: string[] = [];

  private modelRoot: THREE.Group | null = null;
  private skinnedRigGroup: THREE.Group | null = null;
  private sharedSkeleton: THREE.Skeleton | null = null;
  private originalMeshCount = 0;
  private modelMeshes: ModelMeshEntry[] = [];
  private jointBounds: Array<{ joint: THREE.Object3D; box: THREE.Box3 }> = [];
  private wireSourceParts: WireSourcePart[] = [];
  private wireEdgeEntries: WireEdgeEntry[] = [];
  private jointGizmos: JointGizmoEntry[] = [];
  private footContactMeshes: FootContactEntry[] = [];
  private wireEdgesBuilt = false;
  private physMatCache = new Map<string, THREE.Material>();
  private xrayMatCache = new Map<THREE.Material, THREE.Material>();
  private readonly _identityMat4 = new THREE.Matrix4();

  private wireShellMat = new THREE.MeshStandardMaterial({
    color: 0xf5f7fa,
    roughness: 0.88,
    metalness: 0.04,
    polygonOffset: true,
    polygonOffsetFactor: 2.0,
    polygonOffsetUnits: 2.0,
  });

  private edgeLineMats: Record<MaterialPalette, THREE.LineBasicMaterial> = {
    crimson: new THREE.LineBasicMaterial({ color: 0xb82020 }),
    cobalt: new THREE.LineBasicMaterial({ color: 0x1a488a }),
    cyan: new THREE.LineBasicMaterial({ color: 0x0b7285 }),
    amber: new THREE.LineBasicMaterial({ color: 0xb45309 }),
    silver: new THREE.LineBasicMaterial({ color: 0x4a5769 }),
    steel: new THREE.LineBasicMaterial({ color: 0x263140 }),
  };

  private isReady = false;
  private readyResolvers: Array<(ok: boolean) => void> = [];
  private disposed = false;
  private frameId = 0;
  private timeoutId = 0;
  private maxAniso = 1;
  private shadowDirty = true;
  private shadowIdleCounter = 0;
  private lastUiUpdateMs = 0;
  private lastTimeMs = performance.now();
  private lastDoorEase = -1;
  private lastStrobeActive: boolean | null = null;
  private urlParamsApplied = false;

  private perfStats = { fps: 60, frameMs: 16.6, accFrames: 0, accMs: 0 };
  private stompWave = { active: false, time: 0, dur: 0.72 };

  private zoomState = { active: false, targetDist: 18 };
  private orbitSwipe = { velTheta: 0.0 };
  private camFollow = { pendingX: 0.0, pendingZ: 0.0 };
  private activePointers = new Set<number>();
  private readonly _zoomDir = new THREE.Vector3();
  private readonly _worldUp = new THREE.Vector3(0, 1, 0);
  private readonly _qTemp = new THREE.Quaternion();
  private readonly _footCorner = new THREE.Vector3();
  private readonly _projWorld = new THREE.Vector3();
  private readonly _projOff = new THREE.Vector3();
  private readonly _tmpBox = new THREE.Box3();
  private readonly _tmpVec = new THREE.Vector3();
  private readonly _invRigMat = new THREE.Matrix4();
  private readonly _relMat = new THREE.Matrix4();
  private readonly _corners = Array.from({ length: 8 }, () => new THREE.Vector3());

  private state = {
    t: 1.0,
    playing: false,
    direction: -1,
    targetT: null as number | null,
    loop: false,
    speed: 1.0,
    slomo: false,
    xray: false,
    wireframe: false,
    exploded: false,
    doorOpen: false,
    doorProgress: 0.0,
    calloutsVisible: false,
    uiClean: false,
    selectedCallout: '02',
    activeSlide: 1,
    explodeCurrent: 0.0,
    explodeTarget: 0.0,
    activeCamPreset: 'hero',
    userOrbited: false,
    autoTrackEnabled: true,
    lastTrackedT: 1.0,
    lastAutoY: 4.15,
    lastAutoDistScale: 1.22,
    movingJointCount: 0,
    lastDims: {
      height: 8.6,
      width: 5.59,
      length: 3.96,
      minY: 0,
      maxY: 8.6,
      minX: -2.8,
      maxX: 2.8,
      minZ: -1.98,
      maxZ: 1.98,
    },
  };

  private camAnim = {
    active: false,
    startPos: new THREE.Vector3(),
    endPos: new THREE.Vector3(),
    startTarget: new THREE.Vector3(),
    endTarget: new THREE.Vector3(),
    startFov: 37,
    endFov: 37,
    progress: 1.0,
    duration: 0.62,
  };

  private drive: DriveState = {
    x: 0.0,
    z: 0.0,
    yaw: 0.0,
    speed: 0.0,
    prevSpeed: 0.0,
    steer: 0.0,
    wheelAngle: 0.0,
    suspPitch: 0.0,
    suspRoll: 0.0,
    braking: false,
    cruise: false,
    cruiseTime: 0.0,
    pendingTransform: false,
    debugHold: false,
    wheelbase: 5.44,
    trackWidth: 2.42,
    maxSteerRad: THREE.MathUtils.degToRad(28),
    maxFwdSpeed: 12.0,
    maxRevSpeed: -5.0,
    inputs: { fwd: false, rev: false, left: false, right: false, brake: false },
    wheelBindings: [],
    steerBindings: [],
  };

  private robot: RobotOverlayState = {
    speed: 0.0,
    turnRate: 0.0,
    walkPhase: 0.0,
    walkBlend: 0.0,
    idleTime: 0.0,
    autoWalk: false,
    autoWalkTime: 0.0,
    move: 'idle',
    moveTime: 0.0,
    moveBlend: 0.0,
    combatBlend: 0.0,
    blend: 1.0,
    pendingRevert: false,
    debugHold: false,
    stompShake: 0.0,
    prevShakeY: 0.0,
    activelyMoving: false,
    maxFwdSpeed: 2.8,
    maxRevSpeed: -1.8,
    maxTurnRate: 1.05,
    inputs: { fwd: false, rev: false, left: false, right: false },
  };

  private calloutElements: Array<{
    def: CalloutDef;
    el: HTMLDivElement;
    line: SVGPolylineElement;
    ring: SVGCircleElement;
    dot: SVGCircleElement;
  }> = [];

  private raycaster = new THREE.Raycaster();
  private pointerDownPos = new THREE.Vector2();
  private gltfLoader = new GLTFLoader();

  private readonly driveKeyMap: Record<string, keyof DriveState['inputs']> = {
    KeyW: 'fwd',
    ArrowUp: 'fwd',
    KeyS: 'rev',
    ArrowDown: 'rev',
    KeyA: 'left',
    ArrowLeft: 'left',
    KeyD: 'right',
    ArrowRight: 'right',
    KeyB: 'brake',
    ShiftLeft: 'brake',
    ShiftRight: 'brake',
  };

  constructor(
    container: HTMLElement,
    calloutsLayer: HTMLElement,
    calloutSvg: SVGSVGElement,
    callbacks: ControllerCallbacks
  ) {
    this.container = container;
    this.calloutsLayer = calloutsLayer;
    this.calloutSvg = calloutSvg;
    this.callbacks = callbacks;

    this.isSoftwareGl = detectSoftwareWebGL();
    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      alpha: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 1.5)
    );
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping =
      THREE.AgXToneMapping !== undefined ? THREE.AgXToneMapping : THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = 0.99;
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.domElement.style.display = 'block';
    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(HANGAR_CONFIG.HANGAR_BG_HEX);

    this.camera = new THREE.PerspectiveCamera(
      37,
      window.innerWidth / window.innerHeight,
      0.35,
      140
    );
    this.camera.position.set(9.2, 5.0, 15.6);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = !this.isSoftwareGl;
    this.controls.dampingFactor = 0.12;
    this.controls.rotateSpeed = 1.25;
    this.controls.zoomSpeed = 0.95;
    this.controls.panSpeed = 0.85;
    this.controls.screenSpacePanning = true;
    this.controls.minDistance = 2.6;
    this.controls.maxDistance = 22.4;
    this.controls.maxPolarAngle = Math.PI * 0.68;
    this.controls.minPolarAngle = 0.12;
    this.controls.target.set(0, 4.15, 0);
    this.controls.update();

    this.zoomState.targetDist = this.camera.position.distanceTo(this.controls.target);

    this.scene.environment = createDaylightMetallicStudioIBL(this.renderer);
    this.scene.environmentIntensity = 1.04;

    this.hemiLight = new THREE.HemisphereLight(0xedf2f8, 0x454d5b, 0.64);
    this.scene.add(this.hemiLight);

    this.keyLight = new THREE.DirectionalLight(0xfffdf8, 2.68);
    this.keyLight.position.copy(this.KEY_OFFSET);
    this.keyLight.target.position.set(0, 3.0, 0);
    this.keyLight.castShadow = !this.isSoftwareGl;
    const shadowSize = Math.min(1024, this.renderer.capabilities.maxTextureSize || 1024);
    this.keyLight.shadow.mapSize.set(shadowSize, shadowSize);
    this.keyLight.shadow.camera.near = 3.0;
    this.keyLight.shadow.camera.far = 42.0;
    const sc = 9.0;
    this.keyLight.shadow.camera.left = -sc;
    this.keyLight.shadow.camera.right = sc;
    this.keyLight.shadow.camera.top = sc;
    this.keyLight.shadow.camera.bottom = -sc;
    this.keyLight.shadow.bias = -0.0004;
    this.keyLight.shadow.normalBias = 0.032;
    this.scene.add(this.keyLight);
    this.scene.add(this.keyLight.target);

    this.rimLight = new THREE.DirectionalLight(0xdcebff, 1.48);
    this.rimLight.position.copy(this.RIM_OFFSET);
    this.rimLight.target.position.set(0, 3.8, 0);
    this.scene.add(this.rimLight);
    this.scene.add(this.rimLight.target);

    this.maxAniso = Math.min(this.renderer.capabilities.getMaxAnisotropy(), 4);
    this.env = buildAutobotHangar(this.scene, this.maxAniso);

    this.vehicleRig = new THREE.Group();
    this.vehicleRig.name = 'OPTIMUS_VEHICLE_RIG';
    this.scene.add(this.vehicleRig);

    this.headlightVisualGroup = new THREE.Group();
    this.headlightVisualGroup.visible = false;
    this.vehicleRig.add(this.headlightVisualGroup);

    const headBeamTex = createSoftRadialGlowTexture(255, 246, 224, 0.42);
    const headFlareTex = createSoftRadialGlowTexture(255, 250, 232, 0.85);
    const headPoolMat = new THREE.MeshBasicMaterial({
      map: headBeamTex,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const headFlareMat = new THREE.SpriteMaterial({
      map: headFlareTex,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    for (const sx of [-0.95, 0.95]) {
      const pool = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 9.2), headPoolMat);
      pool.rotation.x = -Math.PI / 2;
      pool.position.set(sx * 1.05, 0.014, 9.2);
      this.headlightVisualGroup.add(pool);

      const flare = new THREE.Sprite(headFlareMat);
      flare.position.set(sx, 1.16, 4.52);
      flare.scale.set(0.92, 0.65, 1);
      this.headlightVisualGroup.add(flare);
    }

    const brakeGlowTex = createSoftRadialGlowTexture(255, 36, 28, 0.55);
    this.brakeFloorPool = new THREE.Mesh(
      new THREE.PlaneGeometry(3.8, 3.2),
      new THREE.MeshBasicMaterial({
        map: brakeGlowTex,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    this.brakeFloorPool.rotation.x = -Math.PI / 2;
    this.brakeFloorPool.position.set(0, 0.015, -5.8);
    this.brakeFloorPool.visible = false;
    this.vehicleRig.add(this.brakeFloorPool);

    const opticGlowTex = createSoftRadialGlowTexture(62, 232, 255, 0.72);
    this.opticFlareMat = new THREE.SpriteMaterial({
      map: opticGlowTex,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      opacity: 0.65,
    });

    this.buildCalloutPins();
    this.bindEvents();
    this.attachDebugApi();
    this.emitHudUpdate(true);
    this.scheduleNextTick();
    void this.loadAssets();
  }

  private scheduleNextTick() {
    if (this.disposed) return;
    if (this.isSoftwareGl) {
      this.frameId = requestAnimationFrame(this.animate);
    } else {
      this.frameId = requestAnimationFrame(this.animate);
    }
  }

  private afterDraw(cb: () => void) {
    if (this.disposed) return;
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (!gl || typeof gl.fenceSync !== 'function') {
      this.timeoutId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const status = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
      if (status === gl.UNSIGNALED) {
        this.timeoutId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.timeoutId = window.setTimeout(cb, 80);
      }
    };
    this.timeoutId = window.setTimeout(poll, 5);
  }

  private renderFrame() {
    if (this.shadowDirty && this.renderer.shadowMap.enabled) {
      this.renderer.shadowMap.needsUpdate = true;
      this.shadowDirty = false;
    }
    this.renderer.render(this.scene, this.camera);
  }

  private syncZoomToCamera() {
    this.zoomState.active = false;
    this.orbitSwipe.velTheta = 0.0;
    this.zoomState.targetDist = THREE.MathUtils.clamp(
      this.camera.position.distanceTo(this.controls.target),
      this.controls.minDistance,
      this.controls.maxDistance
    );
  }

  private updateDynamicPolarLimit() {
    const curDist = Math.max(1.0, this.camera.position.distanceTo(this.controls.target));
    const cosFloor = THREE.MathUtils.clamp((0.78 - this.controls.target.y) / curDist, -0.88, 0.25);
    this.controls.maxPolarAngle = Math.acos(cosFloor);
  }

  private computeHangarRayMaxDist(dirNorm: THREE.Vector3): number {
    let maxD = this.controls.maxDistance;
    if (dirNorm.x > 1e-5) {
      const limX = HANGAR_CONFIG.CAM_SAFE_XZ - this.controls.target.x;
      if (limX > 0) maxD = Math.min(maxD, limX / dirNorm.x);
    } else if (dirNorm.x < -1e-5) {
      const limX = HANGAR_CONFIG.CAM_SAFE_XZ + this.controls.target.x;
      if (limX > 0) maxD = Math.min(maxD, limX / -dirNorm.x);
    }
    if (dirNorm.z > 1e-5) {
      const limZ = HANGAR_CONFIG.CAM_SAFE_XZ - this.controls.target.z;
      if (limZ > 0) maxD = Math.min(maxD, limZ / dirNorm.z);
    } else if (dirNorm.z < -1e-5) {
      const limZ = HANGAR_CONFIG.CAM_SAFE_XZ + this.controls.target.z;
      if (limZ > 0) maxD = Math.min(maxD, limZ / -dirNorm.z);
    }
    if (dirNorm.y > 1e-5) {
      const limY = HANGAR_CONFIG.CAM_SAFE_MAX_Y - this.controls.target.y;
      if (limY > 0) maxD = Math.min(maxD, limY / dirNorm.y);
    } else if (dirNorm.y < -1e-5) {
      const limY = this.controls.target.y - 0.72;
      if (limY > 0) maxD = Math.min(maxD, limY / -dirNorm.y);
    }
    return Math.max(this.controls.minDistance, maxD);
  }

  private stepTrackpadOrbitSwipe(dt: number) {
    if (this.camAnim.active || Math.abs(this.orbitSwipe.velTheta) < 1e-4) {
      this.orbitSwipe.velTheta = 0.0;
      return;
    }
    const dTheta = this.orbitSwipe.velTheta * dt;
    this._zoomDir.subVectors(this.camera.position, this.controls.target);
    this._zoomDir.applyAxisAngle(this._worldUp, dTheta);
    this.camera.position.copy(this.controls.target).add(this._zoomDir);
    this.orbitSwipe.velTheta *= Math.exp(-9.5 * dt);
    if (Math.abs(this.orbitSwipe.velTheta) < 1e-4) this.orbitSwipe.velTheta = 0.0;
  }

  private stepSmoothZoom(dt: number) {
    if (this.camAnim.active) return;
    if (this.activePointers.size >= 2) {
      this.syncZoomToCamera();
      return;
    }
    this.controls.target.x = THREE.MathUtils.clamp(this.controls.target.x, -16.0, 16.0);
    this.controls.target.z = THREE.MathUtils.clamp(this.controls.target.z, -16.0, 16.0);
    this.controls.target.y = THREE.MathUtils.clamp(this.controls.target.y, 0.8, 10.5);

    this._zoomDir.subVectors(this.camera.position, this.controls.target);
    const curDist = this._zoomDir.length();
    if (curDist < 1e-4) return;
    this._zoomDir.multiplyScalar(1.0 / curDist);

    const wallMaxDist = this.computeHangarRayMaxDist(this._zoomDir);
    const effectiveTarget = Math.min(this.zoomState.targetDist, wallMaxDist);

    let nextDist = curDist;
    if (curDist > wallMaxDist) {
      nextDist = wallMaxDist;
    } else if (Math.abs(curDist - effectiveTarget) > 0.0015) {
      const alpha = 1.0 - Math.exp(-12.0 * dt);
      nextDist = THREE.MathUtils.lerp(curDist, effectiveTarget, alpha);
      if (Math.abs(nextDist - effectiveTarget) < 0.0018) {
        nextDist = effectiveTarget;
        this.zoomState.active = false;
      }
    } else {
      this.zoomState.active = false;
    }

    this.camera.position.copy(this.controls.target).addScaledVector(this._zoomDir, nextDist);
  }

  private stepCameraFollow(dt: number) {
    if (this.camAnim.active) {
      this.camFollow.pendingX = 0;
      this.camFollow.pendingZ = 0;
      return;
    }
    if (Math.abs(this.camFollow.pendingX) < 1e-5 && Math.abs(this.camFollow.pendingZ) < 1e-5) {
      return;
    }
    const alpha = 1.0 - Math.exp(-8.5 * dt);
    const stepX = this.camFollow.pendingX * alpha;
    const stepZ = this.camFollow.pendingZ * alpha;
    this.camFollow.pendingX -= stepX;
    this.camFollow.pendingZ -= stepZ;
    this.controls.target.x += stepX;
    this.controls.target.z += stepZ;
    this.camera.position.x += stepX;
    this.camera.position.z += stepZ;
  }

  private enforceCameraInsideHangar() {
    this.controls.target.x = THREE.MathUtils.clamp(this.controls.target.x, -16.0, 16.0);
    this.controls.target.z = THREE.MathUtils.clamp(this.controls.target.z, -16.0, 16.0);
    this.controls.target.y = THREE.MathUtils.clamp(this.controls.target.y, 0.8, 10.5);

    this._zoomDir.subVectors(this.camera.position, this.controls.target);
    const curDist = this._zoomDir.length();
    if (curDist < 1e-4) return;
    this._zoomDir.multiplyScalar(1.0 / curDist);

    const wallMaxDist = this.computeHangarRayMaxDist(this._zoomDir);
    if (curDist > wallMaxDist) {
      this.camera.position.copy(this.controls.target).addScaledVector(this._zoomDir, wallMaxDist);
    }
    if (this.camera.position.y < 0.72) {
      this.camera.position.y = 0.72;
    }
  }

  private bindJointsToScene(rootObj: THREE.Object3D) {
    this.jointNodes.clear();
    this.unmappedJoints = [];
    const byName = new Map<string, THREE.Object3D>();
    rootObj.traverse((node) => {
      if (node.name) byName.set(node.name, node);
    });
    for (const [name] of this.kinematics.joints.entries()) {
      const node = byName.get(name);
      if (node) {
        node.rotation.order = this.kinematics.eulerOrder as THREE.EulerOrder;
        this.jointNodes.set(name, node);
      } else {
        this.unmappedJoints.push(name);
      }
    }
  }

  private applyPose(t: number, explodeEase = 0.0): number {
    const DEG2RAD = Math.PI / 180;
    let movingCount = 0;

    for (const [name, node] of this.jointNodes.entries()) {
      const ev = this.kinematics.evaluateJoint(name, t);
      if (ev.moving) movingCount++;
      node.position.set(ev.pos[0], ev.pos[1], ev.pos[2]);
      node.rotation.set(
        ev.rotDeg[0] * DEG2RAD,
        ev.rotDeg[1] * DEG2RAD,
        ev.rotDeg[2] * DEG2RAD,
        this.kinematics.eulerOrder as THREE.EulerOrder
      );
    }

    applyDrivingWheelOverlays(t, this.drive, this.jointNodes);
    applyRobotActionOverlays(
      t,
      explodeEase,
      this.robot,
      this.jointNodes,
      this.vehicleRig,
      this.footContactMeshes
    );

    if (explodeEase > 0.0001 && this.modelRoot) {
      this.vehicleRig.updateMatrixWorld(true);
      const invParentQuat = new THREE.Quaternion();
      const rigQuat = this.vehicleRig.quaternion;
      const localOffset = new THREE.Vector3();
      const EXPLODE_GAIN = 0.3;

      for (const [name, node] of this.jointNodes.entries()) {
        if (name === 'JNT_ROOT' || name === 'JNT_PELVIS_CORE') continue;
        const j = this.kinematics.joints.get(name);
        const vecArr = j && j.explodeVec;
        if (!vecArr) continue;
        if (Math.abs(vecArr[0]) + Math.abs(vecArr[1]) + Math.abs(vecArr[2]) < 1e-5) continue;

        localOffset
          .set(vecArr[0], vecArr[1], vecArr[2])
          .multiplyScalar(explodeEase * EXPLODE_GAIN)
          .applyQuaternion(rigQuat);
        if (node.parent) {
          node.parent.getWorldQuaternion(invParentQuat);
          invParentQuat.invert();
          localOffset.applyQuaternion(invParentQuat);
        }
        node.position.add(localOffset);
      }

      const rootNode = this.jointNodes.get('JNT_ROOT');
      if (rootNode) {
        this.vehicleRig.updateMatrixWorld(true);
        let minY = Infinity;
        for (const jb of this.jointBounds) {
          const { min, max } = jb.box;
          const mat = jb.joint.matrixWorld;
          for (let xi = 0; xi < 2; xi++) {
            for (let yi = 0; yi < 2; yi++) {
              for (let zi = 0; zi < 2; zi++) {
                this._footCorner
                  .set(xi ? max.x : min.x, yi ? max.y : min.y, zi ? max.z : min.z)
                  .applyMatrix4(mat);
                if (this._footCorner.y < minY) minY = this._footCorner.y;
              }
            }
          }
        }
        if (minY < 0.08 && Number.isFinite(minY)) {
          rootNode.position.y += 0.08 - minY;
        }
      }
    }

    this.vehicleRig.updateMatrixWorld(true);
    return movingCount;
  }

  private calibrateDrivingJoints() {
    this.drive.wheelBindings = [];
    this.drive.steerBindings = [];
    if (!this.modelRoot) return;

    const savedPos = this.vehicleRig.position.clone();
    const savedYaw = this.vehicleRig.rotation.y;
    this.vehicleRig.position.set(0, 0, 0);
    this.vehicleRig.rotation.set(0, 0, 0);

    const DEG2RAD = Math.PI / 180;
    for (const [name, node] of this.jointNodes.entries()) {
      const ev = this.kinematics.evaluateJoint(name, 0.0);
      node.position.set(ev.pos[0], ev.pos[1], ev.pos[2]);
      node.rotation.set(
        ev.rotDeg[0] * DEG2RAD,
        ev.rotDeg[1] * DEG2RAD,
        ev.rotDeg[2] * DEG2RAD,
        this.kinematics.eulerOrder as THREE.EulerOrder
      );
    }
    this.vehicleRig.updateMatrixWorld(true);

    const worldLeft = new THREE.Vector3(1, 0, 0);
    const worldUp = new THREE.Vector3(0, 1, 0);
    const invNodeQ = new THREE.Quaternion();
    const dc = this.kinematics.drivingContract || {};

    if (dc.wheelbase_m) this.drive.wheelbase = Number(dc.wheelbase_m);
    if (dc.track_width_m) this.drive.trackWidth = Number(dc.track_width_m);
    if (dc.max_steer_deg) {
      this.drive.maxSteerRad = THREE.MathUtils.degToRad(Number(dc.max_steer_deg));
    }

    const spinNames =
      Array.isArray(dc.spin_joints) && dc.spin_joints.length > 0
        ? dc.spin_joints
        : Array.from(this.jointNodes.keys()).filter((n) => n.startsWith('JNT_WHEEL_'));

    for (const name of spinNames) {
      const node = this.jointNodes.get(name);
      if (!node) continue;
      node.getWorldQuaternion(invNodeQ).invert();
      this.drive.wheelBindings.push({
        name,
        node,
        localSpinAxis: worldLeft.clone().applyQuaternion(invNodeQ).normalize(),
      });
    }

    const steerNames =
      Array.isArray(dc.steer_joints) && dc.steer_joints.length > 0
        ? dc.steer_joints
        : this.jointNodes.has('JNT_STEER_L')
          ? ['JNT_STEER_L', 'JNT_STEER_R']
          : ['JNT_FRONT_WHEEL_PIVOT_L', 'JNT_FRONT_WHEEL_PIVOT_R'];

    for (const name of steerNames) {
      const node = this.jointNodes.get(name);
      if (!node) continue;
      const side = name.endsWith('_R') ? 'R' : 'L';
      node.getWorldQuaternion(invNodeQ).invert();
      this.drive.steerBindings.push({
        name,
        side,
        node,
        localUpAxis: worldUp.clone().applyQuaternion(invNodeQ).normalize(),
      });
    }

    this.vehicleRig.position.copy(savedPos);
    this.vehicleRig.rotation.y = savedYaw;
    this.vehicleRig.updateMatrixWorld(true);
  }

  private syncStageToVehicleRig() {
    this.vehicleRig.position.set(this.drive.x, 0, this.drive.z);
    this.vehicleRig.rotation.set(0, this.drive.yaw, 0);
    this.vehicleRig.updateMatrixWorld(true);

    this.env.shadowCatcher.position.set(this.drive.x, 0.002, this.drive.z);
    this.env.contactAOPlane.position.set(this.drive.x, 0.004, this.drive.z);
    this.env.contactAOPlane.rotation.z = -this.drive.yaw;
    const isTruck = this.state.t < 0.4;
    this.env.contactAOPlane.scale.set(isTruck ? 0.72 : 1.0, isTruck ? 1.68 : 0.92, 1.0);

    this.headlightVisualGroup.visible = this.state.t < 0.04;

    this.keyLight.position.set(
      this.drive.x + this.KEY_OFFSET.x,
      this.KEY_OFFSET.y,
      this.drive.z + this.KEY_OFFSET.z
    );
    this.keyLight.target.position.set(this.drive.x, 3.0, this.drive.z);
    this.rimLight.position.set(
      this.drive.x + this.RIM_OFFSET.x,
      this.RIM_OFFSET.y,
      this.drive.z + this.RIM_OFFSET.z
    );
    this.rimLight.target.position.set(this.drive.x, 3.6, this.drive.z);
  }

  private updateBrakeLights(isBraking: boolean) {
    const targetIntensity = isBraking ? 6.2 : 1.7;
    for (const mat of this.brakeLightMats) {
      if (Math.abs(mat.emissiveIntensity - targetIntensity) > 0.05) {
        mat.emissiveIntensity = targetIntensity;
      }
    }
    this.brakeFloorPool.visible = this.state.t < 0.04 && isBraking;
  }

  private updateOpticGlow(boosted: boolean) {
    const target = boosted ? 6.4 : 4.6;
    for (const mat of this.opticMats) {
      if (Math.abs(mat.emissiveIntensity - target) > 0.05) {
        mat.emissiveIntensity = target;
      }
    }
    this.opticFlareMat.opacity = boosted ? 0.92 : 0.62;
  }

  private triggerStompWave() {
    this.stompWave.active = true;
    this.stompWave.time = 0;
    this.env.stompWaveMesh.visible = true;
    this.env.stompWaveMesh.position.set(this.drive.x, 0.018, this.drive.z);
    this.env.stompWaveMesh.scale.setScalar(1.0);
    this.env.stompWaveMat.opacity = 0.85;
  }

  private stepDrivePhysics(dt: number, trackCamera = true): boolean {
    const inVehicleMode = this.state.t <= 0.001 && !this.state.playing;
    let dirty = false;

    if (!inVehicleMode) {
      this.drive.speed = 0;
      this.drive.prevSpeed = 0;
      this.drive.suspPitch = 0;
      this.drive.suspRoll = 0;
      this.drive.braking = false;
      this.drive.cruise = false;
      this.drive.debugHold = false;
      this.updateBrakeLights(false);
      return false;
    }

    if (this.drive.debugHold && !this.drive.pendingTransform && !this.drive.cruise) {
      return false;
    }

    this.drive.prevSpeed = this.drive.speed;
    let throttle = 0;
    let steerCmd = 0;
    let braking = this.drive.inputs.brake;

    if (this.drive.pendingTransform) {
      braking = true;
      steerCmd = 0;
      this.drive.cruise = false;
    } else if (this.drive.cruise) {
      this.drive.cruiseTime += dt;
      throttle = 0.44;
      const targetAngle = Math.atan2(-this.drive.x, -this.drive.z);
      const headingErr = Math.atan2(
        Math.sin(targetAngle - this.drive.yaw),
        Math.cos(targetAngle - this.drive.yaw)
      );
      steerCmd = THREE.MathUtils.clamp(0.48 + headingErr * 0.42, -0.85, 0.85);
    } else {
      if (this.drive.inputs.fwd) throttle += 1;
      if (this.drive.inputs.rev) throttle -= 1;
      if (this.drive.inputs.left) steerCmd += 1;
      if (this.drive.inputs.right) steerCmd -= 1;
    }

    const targetSteer = steerCmd * this.drive.maxSteerRad;
    const steerRate = Math.abs(steerCmd) > 0.01 ? 2.4 : 3.4;
    const maxDS = steerRate * dt;
    const diffS = targetSteer - this.drive.steer;
    if (Math.abs(diffS) > 1e-5) {
      this.drive.steer += Math.sign(diffS) * Math.min(Math.abs(diffS), maxDS);
      dirty = true;
    }

    let isBrakingNow = braking;
    if (
      braking ||
      (throttle < 0 && this.drive.speed > 0.25) ||
      (throttle > 0 && this.drive.speed < -0.25)
    ) {
      isBrakingNow = true;
      const decel = 18.0 * dt;
      if (Math.abs(this.drive.speed) <= decel) this.drive.speed = 0;
      else this.drive.speed -= Math.sign(this.drive.speed) * decel;
    } else if (throttle > 0) {
      this.drive.speed = Math.min(this.drive.maxFwdSpeed, this.drive.speed + 7.5 * throttle * dt);
    } else if (throttle < 0) {
      this.drive.speed = Math.max(this.drive.maxRevSpeed, this.drive.speed + 6.0 * throttle * dt);
    } else {
      const drag = 3.2 * dt;
      if (Math.abs(this.drive.speed) <= drag) this.drive.speed = 0;
      else this.drive.speed -= Math.sign(this.drive.speed) * drag;
    }

    this.drive.braking =
      isBrakingNow &&
      (Math.abs(this.drive.speed) > 0.05 || this.drive.inputs.brake || this.drive.pendingTransform);
    this.updateBrakeLights(this.drive.braking);

    const accel = (this.drive.speed - this.drive.prevSpeed) / Math.max(0.005, dt);
    const targetPitch = THREE.MathUtils.clamp(-accel * 0.0038, -0.032, 0.038);
    const targetRoll = THREE.MathUtils.clamp(
      this.drive.steer * this.drive.speed * 0.0085,
      -0.042,
      0.042
    );
    const suspAlpha = 1.0 - Math.exp(-7.0 * dt);
    const dp = (targetPitch - this.drive.suspPitch) * suspAlpha;
    const dr = (targetRoll - this.drive.suspRoll) * suspAlpha;
    if (Math.abs(dp) > 1e-5 || Math.abs(dr) > 1e-5) {
      this.drive.suspPitch += dp;
      this.drive.suspRoll += dr;
      dirty = true;
    }

    if (Math.abs(this.drive.speed) > 1e-4) {
      const ds = this.drive.speed * dt;
      const yawRate = (this.drive.speed / this.drive.wheelbase) * Math.tan(this.drive.steer);
      const midYaw = this.drive.yaw + yawRate * dt * 0.5;
      const nextX = THREE.MathUtils.clamp(
        this.drive.x + Math.sin(midYaw) * ds,
        -HANGAR_CONFIG.RIG_BOUNDS_XZ,
        HANGAR_CONFIG.RIG_BOUNDS_XZ
      );
      const nextZ = THREE.MathUtils.clamp(
        this.drive.z + Math.cos(midYaw) * ds,
        -HANGAR_CONFIG.RIG_BOUNDS_XZ,
        HANGAR_CONFIG.RIG_BOUNDS_XZ
      );
      const dx = nextX - this.drive.x;
      const dz = nextZ - this.drive.z;
      const moved = Math.hypot(dx, dz);

      this.drive.x = nextX;
      this.drive.z = nextZ;
      this.drive.yaw += yawRate * dt;
      this.drive.wheelAngle += (Math.sign(ds) * moved) / Math.max(0.1, this.kinematics.wheelRadius);

      if (trackCamera && !this.camAnim.active) {
        this.camFollow.pendingX += dx;
        this.camFollow.pendingZ += dz;
      }
      dirty = true;
    }

    if (dirty) {
      this.syncStageToVehicleRig();
    }

    if (
      this.drive.pendingTransform &&
      Math.abs(this.drive.speed) < 0.04 &&
      Math.abs(this.drive.steer) < 0.02
    ) {
      this.drive.speed = 0;
      this.drive.steer = 0;
      this.drive.suspPitch = 0;
      this.drive.suspRoll = 0;
      this.drive.braking = false;
      this.drive.pendingTransform = false;
      this.updateBrakeLights(false);
      this.state.direction = 1;
      this.state.targetT = null;
      this.state.playing = true;
      dirty = true;
    }

    return dirty;
  }

  private clearRobotStompShake() {
    if (Math.abs(this.robot.prevShakeY) > 1e-6) {
      this.camera.position.y -= this.robot.prevShakeY;
      this.controls.target.y -= this.robot.prevShakeY * 0.35;
      this.robot.prevShakeY = 0.0;
    }
    this.robot.stompShake = 0.0;
  }

  private stepRobotPhysics(dt: number, trackCamera = true): boolean {
    const inRobotMode = this.state.t >= 0.999 && !this.state.playing;
    if (!inRobotMode) {
      this.clearRobotStompShake();
      this.robot.speed = 0;
      this.robot.turnRate = 0;
      this.robot.walkBlend = 0;
      this.robot.autoWalk = false;
      this.robot.move = 'idle';
      this.robot.moveTime = 0;
      this.robot.combatBlend = 0;
      this.robot.pendingRevert = false;
      this.robot.blend = 0;
      this.robot.debugHold = false;
      this.robot.activelyMoving = false;
      this.updateOpticGlow(false);
      return false;
    }

    if (this.robot.pendingRevert) {
      this.clearRobotStompShake();
      this.robot.autoWalk = false;
      this.robot.speed = 0;
      this.robot.turnRate = 0;
      this.robot.activelyMoving = true;
      this.robot.blend = Math.max(0.0, this.robot.blend - dt / 0.25);
      if (this.robot.blend <= 0.001) {
        this.robot.blend = 0;
        this.robot.pendingRevert = false;
        this.robot.move = 'idle';
        this.robot.combatBlend = 0;
        this.robot.walkBlend = 0;
        this.updateOpticGlow(false);
        this.state.direction = -1;
        this.state.targetT = null;
        this.state.playing = true;
      }
      return true;
    }

    if (this.robot.blend < 1.0) {
      this.robot.blend = Math.min(1.0, this.robot.blend + dt * 4.5);
    }

    if (this.robot.debugHold && !this.robot.autoWalk) {
      this.robot.activelyMoving = false;
      return false;
    }

    this.robot.idleTime += dt;

    let fwdCmd = 0;
    let turnCmd = 0;
    if (this.robot.autoWalk) {
      this.robot.autoWalkTime += dt;
      const patrolTurn =
        Math.sin(this.robot.autoWalkTime * 0.4) * 0.42 +
        Math.cos(this.robot.autoWalkTime * 0.18) * 0.18;
      const distCenter = Math.hypot(this.drive.x, this.drive.z);
      const returnBlend = applyEasing(clamp01((distCenter - 5.0) / 4.2), 'smoothstep');
      let returnTurn = 0;
      if (returnBlend > 0.001) {
        const toCenter = Math.atan2(-this.drive.x, -this.drive.z);
        const err = Math.atan2(
          Math.sin(toCenter - this.drive.yaw),
          Math.cos(toCenter - this.drive.yaw)
        );
        returnTurn = THREE.MathUtils.clamp(err * 1.12, -0.88, 0.88);
      }
      turnCmd = THREE.MathUtils.lerp(patrolTurn, returnTurn, returnBlend);
      fwdCmd = 0.78 * (1.0 - Math.min(0.28, Math.abs(turnCmd) * 0.28));
    } else {
      if (this.robot.inputs.fwd) fwdCmd += 1;
      if (this.robot.inputs.rev) fwdCmd -= 1;
      if (this.robot.inputs.left) turnCmd += 1;
      if (this.robot.inputs.right) turnCmd -= 1;
    }

    const wantsMove = Math.abs(fwdCmd) > 0.01 || Math.abs(turnCmd) > 0.01;
    if (wantsMove && this.robot.move !== 'idle') {
      this.robot.move = 'idle';
      this.robot.moveTime = 0;
    }

    const targetSpeed =
      fwdCmd > 0 ? fwdCmd * this.robot.maxFwdSpeed : fwdCmd * Math.abs(this.robot.maxRevSpeed);
    const targetTurn = turnCmd * this.robot.maxTurnRate;
    const speedRate = Math.abs(targetSpeed) > Math.abs(this.robot.speed) ? 4.6 : 6.4;
    const turnSmoothRate = Math.abs(targetTurn) > Math.abs(this.robot.turnRate) ? 5.8 : 7.6;
    this.robot.speed += (targetSpeed - this.robot.speed) * (1.0 - Math.exp(-speedRate * dt));
    this.robot.turnRate +=
      (targetTurn - this.robot.turnRate) * (1.0 - Math.exp(-turnSmoothRate * dt));
    if (Math.abs(this.robot.speed) < 0.015 && Math.abs(targetSpeed) < 0.01) this.robot.speed = 0;
    if (Math.abs(this.robot.turnRate) < 0.008 && Math.abs(targetTurn) < 0.01) {
      this.robot.turnRate = 0;
    }

    const movingNow = Math.abs(this.robot.speed) > 0.03 || Math.abs(this.robot.turnRate) > 0.025;
    const targetWB = movingNow ? 1.0 : 0.0;
    const wbRate = movingNow ? 5.6 : 4.8;
    this.robot.walkBlend += (targetWB - this.robot.walkBlend) * (1.0 - Math.exp(-wbRate * dt));
    if (this.robot.walkBlend < 0.001 && !movingNow) this.robot.walkBlend = 0.0;

    if (movingNow || this.robot.walkBlend > 0.004) {
      if (movingNow) {
        const moveRatio = Math.max(
          Math.abs(this.robot.speed) / this.robot.maxFwdSpeed,
          (Math.abs(this.robot.turnRate) / this.robot.maxTurnRate) * 0.65
        );
        const strideHz = 0.5 + 0.28 * Math.min(1.0, moveRatio);
        this.robot.walkPhase += dt * strideHz * Math.PI * 2.0;
      } else {
        const nearestPlant = Math.round(this.robot.walkPhase / Math.PI) * Math.PI;
        this.robot.walkPhase +=
          (nearestPlant - this.robot.walkPhase) * (1.0 - Math.exp(-6.5 * dt));
      }

      const strideCadence = 0.78 + 0.36 * Math.abs(Math.cos(this.robot.walkPhase));
      const ds = this.robot.speed * strideCadence * dt;
      const midYaw = this.drive.yaw + this.robot.turnRate * dt * 0.5;
      let rawX = this.drive.x + Math.sin(midYaw) * ds;
      let rawZ = this.drive.z + Math.cos(midYaw) * ds;

      const softEdge = HANGAR_CONFIG.RIG_BOUNDS_XZ - 1.4;
      if (Math.abs(rawX) > softEdge && Math.sign(rawX - this.drive.x) === Math.sign(rawX)) {
        const cushion = clamp01((HANGAR_CONFIG.RIG_BOUNDS_XZ - Math.abs(this.drive.x)) / 1.4);
        rawX = this.drive.x + (rawX - this.drive.x) * (0.15 + 0.85 * cushion);
      }
      if (Math.abs(rawZ) > softEdge && Math.sign(rawZ - this.drive.z) === Math.sign(rawZ)) {
        const cushion = clamp01((HANGAR_CONFIG.RIG_BOUNDS_XZ - Math.abs(this.drive.z)) / 1.4);
        rawZ = this.drive.z + (rawZ - this.drive.z) * (0.15 + 0.85 * cushion);
      }

      const nextX = THREE.MathUtils.clamp(
        rawX,
        -HANGAR_CONFIG.RIG_BOUNDS_XZ,
        HANGAR_CONFIG.RIG_BOUNDS_XZ
      );
      const nextZ = THREE.MathUtils.clamp(
        rawZ,
        -HANGAR_CONFIG.RIG_BOUNDS_XZ,
        HANGAR_CONFIG.RIG_BOUNDS_XZ
      );
      const dx = nextX - this.drive.x;
      const dz = nextZ - this.drive.z;
      this.drive.x = nextX;
      this.drive.z = nextZ;
      this.drive.yaw += this.robot.turnRate * dt;

      if (trackCamera && !this.camAnim.active) {
        this.camFollow.pendingX += dx;
        this.camFollow.pendingZ += dz;
      }
      this.syncStageToVehicleRig();
    }

    const targetCombat = this.robot.move === 'combat' ? 1.0 : 0.0;
    this.robot.combatBlend +=
      (targetCombat - this.robot.combatBlend) * (1.0 - Math.exp(-5.5 * dt));
    if (Math.abs(targetCombat - this.robot.combatBlend) < 0.001) {
      this.robot.combatBlend = targetCombat;
    }

    if (this.robot.move === 'punch' || this.robot.move === 'salute' || this.robot.move === 'stomp') {
      const prevT = this.robot.moveTime;
      const dur = MOVE_DURATIONS[this.robot.move];
      this.robot.moveTime += dt;
      if (this.robot.move === 'stomp' && prevT < dur * 0.62 && this.robot.moveTime >= dur * 0.62) {
        this.robot.stompShake = 0.3;
        this.triggerStompWave();
      }
      if (this.robot.moveTime >= dur) {
        this.robot.move = 'idle';
        this.robot.moveTime = 0;
        this.updateOpticGlow(false);
        this.emitHudUpdate(true);
      }
    }

    if (Math.abs(this.robot.prevShakeY) > 1e-6) {
      this.camera.position.y -= this.robot.prevShakeY;
      this.controls.target.y -= this.robot.prevShakeY * 0.35;
      this.robot.prevShakeY = 0.0;
    }
    if (this.robot.stompShake > 0.001) {
      this.robot.stompShake = Math.max(0, this.robot.stompShake - dt);
      const env = this.robot.stompShake / 0.3;
      const nextShakeY = Math.sin(this.robot.stompShake * 68.0) * env * env * 0.14;
      this.camera.position.y += nextShakeY;
      this.controls.target.y += nextShakeY * 0.35;
      this.robot.prevShakeY = nextShakeY;
    }

    this.robot.activelyMoving =
      movingNow ||
      this.robot.walkBlend > 0.005 ||
      this.robot.move !== 'idle' ||
      this.robot.combatBlend > 0.005 ||
      this.robot.blend < 0.999;

    this.updateOpticGlow(this.robot.move === 'combat' || this.robot.move === 'stomp');
    return true;
  }

  private upgradeMaterial(mat: THREE.Material | null, hasVertexColors = false): THREE.Material {
    if (!mat) return new THREE.MeshStandardMaterial({ color: 0xffffff });
    const cacheKey = `${mat.uuid}_${hasVertexColors ? 1 : 0}`;
    const cached = this.physMatCache.get(cacheKey);
    if (cached) return cached;

    const std = mat as THREE.MeshStandardMaterial & Partial<THREE.MeshPhysicalMaterial>;
    const n = (mat.name || '').toLowerCase();
    const needsClearcoat =
      n.includes('red') ||
      n.includes('crimson') ||
      n.includes('blue') ||
      n.includes('cobalt') ||
      n.includes('glass') ||
      n.includes('windshield') ||
      n.includes('polyglass');

    const baseOpts: THREE.MeshStandardMaterialParameters = {
      name: mat.name || '',
      color: std.color ? std.color.clone() : new THREE.Color(0xffffff),
      map: std.map || null,
      normalMap: std.normalMap || null,
      normalScale: std.normalScale ? std.normalScale.clone() : new THREE.Vector2(1, 1),
      roughnessMap: std.roughnessMap || null,
      metalnessMap: std.metalnessMap || null,
      aoMap: std.aoMap || null,
      aoMapIntensity: 1.05,
      emissive: std.emissive ? std.emissive.clone() : new THREE.Color(0x000000),
      emissiveMap: std.emissiveMap || null,
      emissiveIntensity: std.emissiveIntensity !== undefined ? std.emissiveIntensity : 1.0,
      roughness: std.roughness !== undefined ? std.roughness : 0.36,
      metalness: std.metalness !== undefined ? std.metalness : 0.25,
      vertexColors: Boolean(hasVertexColors || mat.vertexColors),
      transparent: Boolean(mat.transparent),
      opacity: mat.opacity !== undefined ? mat.opacity : 1.0,
      depthWrite: mat.depthWrite !== undefined ? mat.depthWrite : !mat.transparent,
      side: mat.side !== undefined ? mat.side : THREE.FrontSide,
    };

    const pm = needsClearcoat
      ? new THREE.MeshPhysicalMaterial({
          ...baseOpts,
          clearcoat: std.clearcoat !== undefined ? std.clearcoat : 0.0,
          clearcoatRoughness: std.clearcoatRoughness !== undefined ? std.clearcoatRoughness : 0.0,
          clearcoatNormalMap: std.clearcoatNormalMap || null,
        })
      : new THREE.MeshStandardMaterial(baseOpts);

    const texKeys = [
      'map',
      'normalMap',
      'roughnessMap',
      'metalnessMap',
      'aoMap',
      'emissiveMap',
    ] as const;
    for (const key of texKeys) {
      const t = pm[key];
      if (t) {
        t.anisotropy = this.maxAniso;
        t.needsUpdate = true;
      }
    }

    if (n.includes('red') || n.includes('crimson')) {
      if (pm instanceof THREE.MeshPhysicalMaterial) {
        pm.clearcoat = Math.max(pm.clearcoat || 0, 0.68);
        pm.clearcoatRoughness =
          pm.clearcoatRoughness > 0 ? Math.min(pm.clearcoatRoughness, 0.14) : 0.11;
      }
      pm.envMapIntensity = 1.15;
    } else if (n.includes('blue') || n.includes('cobalt')) {
      if (pm instanceof THREE.MeshPhysicalMaterial) {
        pm.clearcoat = Math.max(pm.clearcoat || 0, 0.52);
        pm.clearcoatRoughness =
          pm.clearcoatRoughness > 0 ? Math.min(pm.clearcoatRoughness, 0.16) : 0.14;
      }
      pm.envMapIntensity = 1.15;
    } else if (n.includes('chrome') || n.includes('mirror')) {
      pm.envMapIntensity = 1.48;
    } else if (n.includes('emblem') || n.includes('brushed')) {
      pm.envMapIntensity = 1.32;
    } else if (n.includes('glass') || n.includes('windshield') || n.includes('polyglass')) {
      pm.color.setHex(0x162a40);
      pm.roughness = 0.04;
      pm.metalness = 0.24;
      if (pm instanceof THREE.MeshPhysicalMaterial) {
        pm.clearcoat = 1.0;
        pm.clearcoatRoughness = 0.03;
      }
      pm.transparent = false;
      pm.opacity = 1.0;
      pm.depthWrite = true;
      pm.envMapIntensity = 1.42;
    } else if (n.includes('tire') || n.includes('rubber')) {
      if (!pm.roughnessMap) pm.roughness = Math.max(pm.roughness, 0.84);
      pm.envMapIntensity = 0.48;
    } else if (n.includes('optic')) {
      pm.emissive.setHex(0x2ae6ff);
      pm.emissiveIntensity = 4.6;
      pm.envMapIntensity = 0.8;
      if (!this.opticMats.includes(pm)) this.opticMats.push(pm);
    } else if (n.includes('amber') || n.includes('marker')) {
      pm.emissive.setHex(0xff9800);
      pm.emissiveIntensity = 3.5;
      pm.envMapIntensity = 0.8;
    } else if (n.includes('tail') || n.includes('brake')) {
      pm.emissive.setHex(0xff1818);
      pm.emissiveIntensity = 2.6;
      pm.envMapIntensity = 0.8;
      if (!this.brakeLightMats.includes(pm)) this.brakeLightMats.push(pm);
    } else if (n.includes('headlight')) {
      pm.emissiveIntensity = 4.0;
      pm.envMapIntensity = 0.8;
    } else if (
      n.includes('titanium') ||
      n.includes('gunmetal') ||
      n.includes('dark_frame') ||
      n.includes('seam') ||
      n.includes('steel')
    ) {
      pm.envMapIntensity = 1.2;
    } else {
      pm.envMapIntensity = 1.15;
    }

    pm.needsUpdate = true;
    this.physMatCache.set(cacheKey, pm);
    return pm;
  }

  private createXrayMaterial(origMat: THREE.Material | THREE.Material[]): THREE.Material {
    const m = Array.isArray(origMat) ? origMat[0] : origMat;
    if (m && this.xrayMatCache.has(m)) return this.xrayMatCache.get(m)!;
    const std = m as THREE.MeshStandardMaterial;
    const n = (m?.name || '').toLowerCase();
    const isInternal =
      n.includes('steel') ||
      n.includes('gunmetal') ||
      n.includes('frame') ||
      n.includes('seam') ||
      n.includes('piston');
    const isEmissive =
      n.includes('optic') || n.includes('headlight') || n.includes('marker') || n.includes('tail');
    const baseCol = std?.color ? std.color.clone() : new THREE.Color(0x4a6a94);

    if (isEmissive && m) {
      this.xrayMatCache.set(m, m);
      return m;
    }

    const xm = new THREE.MeshStandardMaterial({
      color: baseCol.lerp(new THREE.Color(0x335b8c), isInternal ? 0.14 : 0.32),
      roughness: 0.3,
      metalness: 0.12,
      transparent: true,
      opacity: isInternal ? 0.46 : 0.15,
      depthWrite: false,
      side: THREE.FrontSide,
    });
    if (m) this.xrayMatCache.set(m, xm);
    return xm;
  }

  private ensureWireframeEdgesBuilt() {
    if (this.wireEdgesBuilt) return;
    this.wireEdgesBuilt = true;
    const buckets = new Map<
      string,
      { joint: THREE.Object3D; palette: MaterialPalette; geos: THREE.BufferGeometry[] }
    >();
    for (const part of this.wireSourceParts) {
      const key = `${part.parentJoint.uuid}_${part.palette}`;
      let b = buckets.get(key);
      if (!b) {
        b = { joint: part.parentJoint, palette: part.palette, geos: [] };
        buckets.set(key, b);
      }
      b.geos.push(new THREE.EdgesGeometry(part.geometry, 22));
    }
    for (const b of buckets.values()) {
      const merged = b.geos.length === 1 ? b.geos[0] : mergeGeometries(b.geos, false);
      if (b.geos.length > 1) {
        for (const g of b.geos) g.dispose();
      }
      if (!merged) continue;
      const lineMat = this.edgeLineMats[b.palette] || this.edgeLineMats.steel;
      const lines = new THREE.LineSegments(merged, lineMat);
      lines.renderOrder = 3;
      lines.userData.isHelper = true;
      this.wireEdgeEntries.push({ joint: b.joint, lines });
    }
  }

  private applyMaterialModes() {
    if (this.state.wireframe) this.ensureWireframeEdgesBuilt();
    for (const entry of this.modelMeshes) {
      if (this.state.wireframe) {
        entry.mesh.material = this.wireShellMat;
      } else if (this.state.xray) {
        entry.mesh.material = entry.xrayMat;
      } else {
        entry.mesh.material = entry.origMat;
      }
    }
    for (const we of this.wireEdgeEntries) {
      if (this.state.wireframe) {
        if (we.lines.parent !== we.joint) we.joint.add(we.lines);
      } else if (we.lines.parent) {
        we.lines.parent.remove(we.lines);
      }
    }
    for (const sp of this.opticGlowSprites) {
      sp.visible = !this.state.wireframe;
    }
    for (const g of this.jointGizmos) {
      g.group.visible = this.state.xray;
    }
    this.shadowDirty = true;
  }

  private buildCalloutPins() {
    this.calloutsLayer.querySelectorAll('.spatial-pin').forEach((n) => n.remove());
    this.calloutSvg.innerHTML = '';
    this.calloutElements = [];

    for (const def of CALLOUT_DEFS) {
      const el = document.createElement('div');
      el.className = 'spatial-pin';
      el.dataset.id = def.id;
      el.innerHTML = `
        <div class="pin-num-col">
          <span class="pin-num">${def.id}</span>
        </div>
        <div class="pin-body">
          <span class="pin-title">${def.title}</span>
          <span class="pin-sub">${def.sub}</span>
        </div>
        <span class="pin-plus" title="Inspect Subsystem Close-Up">+</span>
      `;
      const plusBtn = el.querySelector('.pin-plus')!;
      plusBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.selectCallout(def.id, true);
      });
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        const alreadyActive = this.state.selectedCallout === def.id;
        this.selectCallout(def.id, alreadyActive);
      });
      this.calloutsLayer.appendChild(el);

      const line = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
      line.setAttribute('fill', 'none');
      line.setAttribute('stroke', 'rgba(20,24,31,0.58)');
      line.setAttribute('stroke-width', '1.15');
      this.calloutSvg.appendChild(line);

      const ring = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      ring.setAttribute('r', '5.5');
      ring.setAttribute('fill', 'none');
      ring.setAttribute('stroke', '#111317');
      ring.setAttribute('stroke-width', '1.1');
      this.calloutSvg.appendChild(ring);

      const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      dot.setAttribute('r', '2.8');
      dot.setAttribute('fill', '#F08A24');
      this.calloutSvg.appendChild(dot);

      this.calloutElements.push({ def, el, line, ring, dot });
    }
    this.selectCallout(this.state.selectedCallout, false);
  }

  selectCallout(id: string, focusCam = false) {
    const def = CALLOUT_DEFS.find((d) => d.id === id) || CALLOUT_DEFS[1];
    this.state.selectedCallout = def.id;

    for (const item of this.calloutElements) {
      const active = item.def.id === def.id;
      item.el.classList.toggle('active', active);
      item.line.setAttribute('stroke', active ? '#D97706' : 'rgba(20,24,31,0.52)');
      item.line.setAttribute('stroke-width', active ? '1.5' : '1.1');
      item.ring.setAttribute('stroke', active ? '#D97706' : '#111317');
    }
    if (focusCam && def.zoomCam) {
      this.setCameraPreset(def.zoomCam, false);
    }
    this.emitHudUpdate(true);
  }

  private updateSpatialCallouts() {
    if (!this.isReady || !this.state.calloutsVisible || this.state.uiClean) return;

    const W = window.innerWidth;
    const H = window.innerHeight;
    const isRobot = this.state.t >= 0.5;
    const showPins = W >= 760;

    const pinW = 166;
    const pinH = 34;
    const safeMinX = W > 1260 ? 302 : W > 980 ? 256 : 18;
    const safeMaxX = W > 1120 ? W - 118 : W - 76;
    const safeMinY = 104;
    const safeMaxY = H - 178;

    type PinEntry = {
      item: HangarSceneController['calloutElements'][number];
      sx: number;
      sy: number;
      py: number;
    };
    const leftGroup: PinEntry[] = [];
    const rightGroup: PinEntry[] = [];

    for (const item of this.calloutElements) {
      const { def, el, line, ring, dot } = item;
      const jName = isRobot ? def.jointRobot : def.jointTruck;
      const node = this.jointNodes.get(jName);
      if (!node || !showPins) {
        el.style.display = 'none';
        line.style.display = 'none';
        ring.style.display = 'none';
        dot.style.display = 'none';
        continue;
      }

      node.getWorldPosition(this._projWorld);
      const offArr = isRobot ? def.offsetRobot : def.offsetTruck;
      this._projOff
        .set(offArr[0], offArr[1], offArr[2])
        .applyQuaternion(this.vehicleRig.quaternion);
      this._projWorld.add(this._projOff);

      const ndc = this._projWorld.clone().project(this.camera);
      if (ndc.z > 1.0 || ndc.x < -0.98 || ndc.x > 0.98 || ndc.y < -0.98 || ndc.y > 0.98) {
        el.style.display = 'none';
        line.style.display = 'none';
        ring.style.display = 'none';
        dot.style.display = 'none';
        continue;
      }

      const sx = (ndc.x * 0.5 + 0.5) * W;
      const sy = (-ndc.y * 0.5 + 0.5) * H;
      if (sx < 36 || sx > W - 36 || sy < 62 || sy > H - 72) {
        el.style.display = 'none';
        line.style.display = 'none';
        ring.style.display = 'none';
        dot.style.display = 'none';
        continue;
      }

      const entry: PinEntry = {
        item,
        sx,
        sy,
        py: Math.max(safeMinY, Math.min(safeMaxY - pinH, sy - pinH * 0.5)),
      };
      if (def.side === 'left') leftGroup.push(entry);
      else rightGroup.push(entry);
    }

    const minGap = pinH + 16;
    const layoutSide = (entries: PinEntry[], isLeft: boolean) => {
      entries.sort((a, b) => a.py - b.py);
      for (let i = 1; i < entries.length; i++) {
        if (entries[i].py < entries[i - 1].py + minGap) {
          entries[i].py = entries[i - 1].py + minGap;
        }
      }
      for (let i = entries.length - 1; i >= 0; i--) {
        if (entries[i].py > safeMaxY - pinH) {
          entries[i].py = safeMaxY - pinH;
        }
        if (i > 0 && entries[i - 1].py > entries[i].py - minGap) {
          entries[i - 1].py = Math.max(safeMinY, entries[i].py - minGap);
        }
      }

      for (const e of entries) {
        const { el, line, ring, dot } = e.item;
        const marginOffset = W > 1260 ? 220 : 155;
        let px: number;
        if (isLeft) {
          px = Math.max(safeMinX, Math.min(e.sx - pinW - 44, e.sx - marginOffset - pinW * 0.5));
        } else {
          px = Math.min(safeMaxX - pinW, Math.max(e.sx + 44, e.sx + marginOffset - pinW * 0.5));
        }

        el.style.display = 'flex';
        el.style.transform = `translate3d(${px.toFixed(1)}px, ${e.py.toFixed(1)}px, 0)`;

        const attachX = isLeft ? px + pinW : px;
        const attachY = e.py + pinH * 0.5;
        const elbowX = isLeft ? attachX + 20 : attachX - 20;

        line.style.display = '';
        line.setAttribute(
          'points',
          `${e.sx.toFixed(1)},${e.sy.toFixed(1)} ${elbowX.toFixed(1)},${attachY.toFixed(1)} ${attachX.toFixed(1)},${attachY.toFixed(1)}`
        );

        ring.style.display = '';
        ring.setAttribute('cx', e.sx.toFixed(1));
        ring.setAttribute('cy', e.sy.toFixed(1));

        dot.style.display = '';
        dot.setAttribute('cx', e.sx.toFixed(1));
        dot.setAttribute('cy', e.sy.toFixed(1));
      }
    };

    layoutSide(leftGroup, true);
    layoutSide(rightGroup, false);
  }

  private getCameraPresetPose(presetName: string, t = this.state.t) {
    const key = String(presetName || 'hero')
      .toLowerCase()
      .replace(/[\s\-]+/g, '_');
    const u = applyEasing((t - 0.1) / 0.65, 'smoothstep');
    const ty = computeAutoTargetY(t);
    const aspectBoost =
      this.camera.aspect < 1.28 ? Math.min(1.38, 1.28 / Math.max(this.camera.aspect, 0.65)) : 1.0;
    const midBoost = 1.0 + Math.sin(t * Math.PI) * 0.2;
    const expBoost = this.state.exploded ? 1.18 : 1.0;
    const distMul = aspectBoost * midBoost * expBoost;

    const frontDist = THREE.MathUtils.lerp(12.2, 16.4, u) * distMul;
    const sideDist = THREE.MathUtils.lerp(15.2, 16.4, u) * distMul;

    let localPos: THREE.Vector3;
    let localTarget: THREE.Vector3;
    let fov = 37;
    let canonical = 'hero';

    switch (key) {
      case 'front':
      case 'ortho_front':
        localPos = new THREE.Vector3(0.0, ty + 0.15, frontDist);
        localTarget = new THREE.Vector3(0.0, ty, 0.0);
        fov = 35;
        canonical = 'front';
        break;
      case 'side':
      case 'side_right':
      case 'ortho_side':
        localPos = new THREE.Vector3(sideDist, ty + 0.1, 0.0);
        localTarget = new THREE.Vector3(0.0, ty, 0.0);
        fov = 35;
        canonical = 'side';
        break;
      case 'side_left':
        localPos = new THREE.Vector3(-sideDist, ty + 0.1, 0.0);
        localTarget = new THREE.Vector3(0.0, ty, 0.0);
        fov = 35;
        canonical = 'side';
        break;
      case 'back':
      case 'rear':
      case 'ortho_back':
        localPos = new THREE.Vector3(0.0, ty + 0.15, -frontDist);
        localTarget = new THREE.Vector3(0.0, ty, 0.0);
        fov = 35;
        canonical = 'back';
        break;
      case 'top':
      case 'ortho_top':
        localPos = new THREE.Vector3(0.0, 13.4, 0.05);
        localTarget = new THREE.Vector3(0.0, THREE.MathUtils.lerp(1.2, 2.8, u), 0.0);
        fov = 40;
        canonical = 'top';
        break;
      case 'top34':
      case 'top_34':
      case 'high_top34':
        localPos = new THREE.Vector3(
          THREE.MathUtils.lerp(6.8, 7.6, u) * distMul,
          Math.min(13.2, THREE.MathUtils.lerp(10.8, 12.4, u)),
          THREE.MathUtils.lerp(11.4, 13.6, u) * distMul
        );
        localTarget = new THREE.Vector3(0.0, THREE.MathUtils.lerp(2.1, 4.7, u), 0.0);
        fov = 38;
        canonical = 'top34';
        break;
      case 'head':
      case 'head_chest':
        localPos = new THREE.Vector3(
          THREE.MathUtils.lerp(4.4, 3.3, u) * aspectBoost,
          THREE.MathUtils.lerp(3.2, 7.35, u),
          THREE.MathUtils.lerp(6.6, 7.4, u) * aspectBoost
        );
        localTarget = new THREE.Vector3(
          0.0,
          THREE.MathUtils.lerp(2.25, 6.85, u),
          THREE.MathUtils.lerp(1.2, 0.25, u)
        );
        fov = 34;
        canonical = 'head';
        break;
      case 'chest':
        localPos = new THREE.Vector3(
          THREE.MathUtils.lerp(3.6, 2.1, u) * aspectBoost,
          THREE.MathUtils.lerp(2.8, 6.55, u),
          THREE.MathUtils.lerp(5.8, 5.9, u) * aspectBoost
        );
        localTarget = new THREE.Vector3(
          0.0,
          THREE.MathUtils.lerp(2.2, 6.35, u),
          THREE.MathUtils.lerp(1.4, 0.55, u)
        );
        fov = 33;
        canonical = 'head';
        break;
      case 'arm':
        localPos = new THREE.Vector3(
          THREE.MathUtils.lerp(-5.6, -6.2, u) * aspectBoost,
          THREE.MathUtils.lerp(2.4, 5.2, u),
          THREE.MathUtils.lerp(5.2, 6.4, u) * aspectBoost
        );
        localTarget = new THREE.Vector3(
          THREE.MathUtils.lerp(-1.2, -2.1, u),
          THREE.MathUtils.lerp(1.9, 5.1, u),
          0.2
        );
        fov = 35;
        canonical = 'hero';
        break;
      case 'legs':
      case 'chassis_legs':
        localPos = new THREE.Vector3(
          THREE.MathUtils.lerp(6.4, 5.2, u) * aspectBoost,
          THREE.MathUtils.lerp(1.65, 2.35, u),
          THREE.MathUtils.lerp(5.8, 7.6, u) * aspectBoost
        );
        localTarget = new THREE.Vector3(
          0.0,
          THREE.MathUtils.lerp(1.05, 2.05, u),
          THREE.MathUtils.lerp(-0.8, 0.0, u)
        );
        fov = 36;
        canonical = 'legs';
        break;
      case 'hero':
      case 'hero_34':
      default:
        localPos = new THREE.Vector3(
          THREE.MathUtils.lerp(9.2, 8.8, u) * distMul,
          THREE.MathUtils.lerp(4.0, 5.0, u) * (this.state.exploded ? 1.1 : 1.0),
          THREE.MathUtils.lerp(11.2, 14.8, u) * distMul
        );
        localTarget = new THREE.Vector3(0.0, ty + (this.state.exploded ? 0.5 : 0.05), 0.0);
        fov = 37;
        canonical = 'hero';
        break;
    }

    const rigYAxis = new THREE.Vector3(0, 1, 0);
    localPos
      .applyAxisAngle(rigYAxis, this.drive.yaw)
      .add(new THREE.Vector3(this.drive.x, 0, this.drive.z));
    localTarget
      .applyAxisAngle(rigYAxis, this.drive.yaw)
      .add(new THREE.Vector3(this.drive.x, 0, this.drive.z));
    localPos.x = THREE.MathUtils.clamp(
      localPos.x,
      -HANGAR_CONFIG.CAM_SAFE_XZ,
      HANGAR_CONFIG.CAM_SAFE_XZ
    );
    localPos.z = THREE.MathUtils.clamp(
      localPos.z,
      -HANGAR_CONFIG.CAM_SAFE_XZ,
      HANGAR_CONFIG.CAM_SAFE_XZ
    );
    localPos.y = THREE.MathUtils.clamp(localPos.y, 0.75, HANGAR_CONFIG.CAM_SAFE_MAX_Y);
    return { pos: localPos, target: localTarget, fov, canonical };
  }

  setCameraPreset(
    presetOrObj: string | { pos: number[]; target?: number[]; fov?: number },
    instant = false
  ) {
    this.state.autoTrackEnabled = true;
    let pose: {
      pos: THREE.Vector3;
      target: THREE.Vector3;
      fov: number;
      canonical: string | null;
    };
    if (typeof presetOrObj === 'object' && presetOrObj !== null && Array.isArray(presetOrObj.pos)) {
      pose = {
        pos: new THREE.Vector3(...(presetOrObj.pos as [number, number, number])),
        target: new THREE.Vector3(
          ...((presetOrObj.target || [
            this.drive.x,
            computeAutoTargetY(this.state.t),
            this.drive.z,
          ]) as [number, number, number])
        ),
        fov: presetOrObj.fov || this.camera.fov,
        canonical: null,
      };
    } else {
      pose = this.getCameraPresetPose(String(presetOrObj), this.state.t);
    }

    if (pose.canonical) {
      this.state.activeCamPreset = pose.canonical;
    }
    this.state.lastTrackedT = this.state.t;
    this.state.lastAutoY = computeAutoTargetY(this.state.t);
    this.state.lastAutoDistScale = computeAutoDistScale(this.state.t);
    this.state.userOrbited = false;
    this.zoomState.active = false;
    this.orbitSwipe.velTheta = 0.0;
    this.camFollow.pendingX = 0;
    this.camFollow.pendingZ = 0;

    if (instant) {
      this.camAnim.active = false;
      this.camera.position.copy(pose.pos);
      this.controls.target.copy(pose.target);
      if (Math.abs(this.camera.fov - pose.fov) > 0.01) {
        this.camera.fov = pose.fov;
        this.camera.updateProjectionMatrix();
      }
      this.updateDynamicPolarLimit();
      this.controls.update();
      this.enforceCameraInsideHangar();
      this.syncZoomToCamera();
      this.renderFrame();
    } else {
      this.camAnim.active = true;
      this.camAnim.startPos.copy(this.camera.position);
      this.camAnim.endPos.copy(pose.pos);
      this.camAnim.startTarget.copy(this.controls.target);
      this.camAnim.endTarget.copy(pose.target);
      this.camAnim.startFov = this.camera.fov;
      this.camAnim.endFov = pose.fov;
      this.camAnim.progress = 0.0;
    }
    this.emitHudUpdate(true);
  }

  private computeModelBounds(exactVertices = false) {
    if (!this.modelRoot || this.jointBounds.length === 0) return this.state.lastDims;
    this._tmpBox.makeEmpty();
    this._invRigMat.copy(this.vehicleRig.matrixWorld).invert();

    if (exactVertices) {
      for (const part of this.wireSourceParts) {
        const geo = part.geometry;
        if (!geo || !geo.attributes || !geo.attributes.position) continue;
        this._relMat.multiplyMatrices(this._invRigMat, part.parentJoint.matrixWorld);
        const posAttr = geo.attributes.position;
        for (let i = 0; i < posAttr.count; i++) {
          this._tmpVec.fromBufferAttribute(posAttr, i).applyMatrix4(this._relMat);
          this._tmpBox.expandByPoint(this._tmpVec);
        }
      }
    } else {
      for (const jb of this.jointBounds) {
        this._relMat.multiplyMatrices(this._invRigMat, jb.joint.matrixWorld);
        const { min, max } = jb.box;
        this._corners[0].set(min.x, min.y, min.z);
        this._corners[1].set(min.x, min.y, max.z);
        this._corners[2].set(min.x, max.y, min.z);
        this._corners[3].set(min.x, max.y, max.z);
        this._corners[4].set(max.x, min.y, min.z);
        this._corners[5].set(max.x, min.y, max.z);
        this._corners[6].set(max.x, max.y, min.z);
        this._corners[7].set(max.x, max.y, max.z);
        for (let k = 0; k < 8; k++) {
          this._corners[k].applyMatrix4(this._relMat);
          this._tmpBox.expandByPoint(this._corners[k]);
        }
      }
    }

    if (this._tmpBox.isEmpty()) return this.state.lastDims;
    this.state.lastDims = {
      height: this._tmpBox.max.y - this._tmpBox.min.y,
      width: this._tmpBox.max.x - this._tmpBox.min.x,
      length: this._tmpBox.max.z - this._tmpBox.min.z,
      minY: this._tmpBox.min.y,
      maxY: this._tmpBox.max.y,
      minX: this._tmpBox.min.x,
      maxX: this._tmpBox.max.x,
      minZ: this._tmpBox.min.z,
      maxZ: this._tmpBox.max.z,
    };
    return this.state.lastDims;
  }

  private applyCurrentPose(trackCamera = true, forceUI = false) {
    const easeExplode = applyEasing(this.state.explodeCurrent, 'smoothstep');
    this.state.movingJointCount = this.applyPose(this.state.t, easeExplode);

    const isTruck = this.state.t < 0.4;
    this.env.contactAOPlane.scale.set(isTruck ? 0.72 : 1.0, isTruck ? 1.68 : 0.92, 1.0);
    this.headlightVisualGroup.visible = this.state.t < 0.04;

    if (
      trackCamera &&
      this.state.autoTrackEnabled &&
      !this.camAnim.active &&
      Math.abs(this.state.t - this.state.lastTrackedT) > 1e-5
    ) {
      const nextY = computeAutoTargetY(this.state.t);
      const dy = nextY - this.state.lastAutoY;
      const nextScale = computeAutoDistScale(this.state.t);
      const ratio = nextScale / Math.max(0.1, this.state.lastAutoDistScale);
      if (Math.abs(dy) > 1e-5 || Math.abs(ratio - 1.0) > 1e-4) {
        this.controls.target.y += dy;
        this.camera.position.y += dy * 0.82;
        if (Math.abs(ratio - 1.0) > 1e-4) {
          const off = this.camera.position.clone().sub(this.controls.target).multiplyScalar(ratio);
          this.camera.position.copy(this.controls.target).add(off);
          this.zoomState.targetDist = THREE.MathUtils.clamp(
            this.zoomState.targetDist * ratio,
            this.controls.minDistance,
            this.controls.maxDistance
          );
        }
        this.state.lastAutoY = nextY;
        this.state.lastAutoDistScale = nextScale;
      }
      this.state.lastTrackedT = this.state.t;
    }

    this.emitHudUpdate(forceUI);
  }

  setWireframe(next: boolean) {
    this.state.wireframe = Boolean(next);
    if (this.state.wireframe && this.state.xray) {
      this.state.xray = false;
    }
    this.applyMaterialModes();
    this.emitHudUpdate(true);
  }

  setXray(next: boolean) {
    this.state.xray = Boolean(next);
    if (this.state.xray && this.state.wireframe) {
      this.state.wireframe = false;
    }
    this.applyMaterialModes();
    if (this.state.xray) this.updateGizmoVisuals(performance.now() * 0.001);
    this.emitHudUpdate(true);
  }

  setExploded(next: boolean, instant = false) {
    this.state.exploded = Boolean(next);
    this.state.explodeTarget = this.state.exploded ? 1.0 : 0.0;
    if (instant) {
      this.state.explodeCurrent = this.state.explodeTarget;
      const ease = applyEasing(this.state.explodeCurrent, 'smoothstep');
      this.state.movingJointCount = this.applyPose(this.state.t, ease);
      this.shadowDirty = true;
    }
    this.emitHudUpdate(true);
  }

  setDoorOpen(next: boolean) {
    this.state.doorOpen = Boolean(next);
    this.emitHudUpdate(true);
  }

  setSlowMo(next: boolean) {
    this.state.slomo = Boolean(next);
    this.state.speed = this.state.slomo ? 0.25 : 1.0;
    this.emitHudUpdate(true);
  }

  setCalloutsVisible(next: boolean) {
    this.state.calloutsVisible = Boolean(next);
    document.body.classList.toggle('callouts-hidden', !this.state.calloutsVisible);
    if (this.state.calloutsVisible) this.updateSpatialCallouts();
    this.emitHudUpdate(true);
  }

  triggerTransformReverse() {
    this.state.targetT = null;
    if (this.state.playing) {
      this.state.direction = -this.state.direction;
    } else if (
      this.state.t <= 0.001 &&
      (Math.abs(this.drive.speed) > 0.08 || Math.abs(this.drive.steer) > 0.03)
    ) {
      this.drive.pendingTransform = true;
    } else if (
      this.state.t >= 0.999 &&
      (this.robot.move !== 'idle' ||
        this.robot.walkBlend > 0.04 ||
        this.robot.combatBlend > 0.04 ||
        this.robot.autoWalk)
    ) {
      this.robot.pendingRevert = true;
      this.robot.debugHold = false;
      this.robot.autoWalk = false;
    } else {
      this.drive.cruise = false;
      this.drive.speed = 0;
      this.drive.steer = 0;
      this.robot.autoWalk = false;
      this.robot.move = 'idle';
      this.robot.blend = 0;
      this.state.direction = this.state.t < 0.5 ? 1 : -1;
      this.state.playing = true;
    }
    this.emitHudUpdate(true);
  }

  handleScrubInput(val: number) {
    this.state.playing = false;
    this.state.targetT = null;
    this.drive.cruise = false;
    this.drive.pendingTransform = false;
    this.drive.speed = 0;
    this.drive.steer = 0;
    this.robot.autoWalk = false;
    this.robot.pendingRevert = false;
    this.robot.move = 'idle';
    this.state.t = clamp01(Number(val) / 1000);
    this.shadowDirty = true;
    this.applyCurrentPose(true, true);
  }

  activateCarouselSlide(idx: number) {
    const s = ((idx % 3) + 3) % 3;
    this.state.activeSlide = s;
    if (s === 0) {
      this.setXray(false);
      this.setWireframe(false);
      if (this.state.t > 0.01) {
        this.robot.autoWalk = false;
        this.robot.move = 'idle';
        this.robot.combatBlend = 0;
        this.robot.blend = 0;
        this.state.direction = -1;
        this.state.targetT = 0.0;
        this.state.playing = true;
      }
    } else if (s === 1) {
      this.setXray(false);
      this.setWireframe(false);
      this.robot.move = 'idle';
      if (this.state.t < 0.99) {
        this.drive.cruise = false;
        this.drive.speed = 0;
        this.state.direction = 1;
        this.state.targetT = 1.0;
        this.state.playing = true;
      }
    } else if (s === 2) {
      this.setXray(true);
    }
    this.emitHudUpdate(true);
  }

  recenterTruck(instantCam = false) {
    const dx = -this.drive.x;
    const dz = -this.drive.z;
    this.drive.x = 0;
    this.drive.z = 0;
    this.drive.yaw = 0;
    this.drive.speed = 0;
    this.drive.steer = 0;
    this.drive.suspPitch = 0;
    this.drive.suspRoll = 0;
    this.drive.wheelAngle = 0;
    this.drive.cruise = false;
    this.drive.pendingTransform = false;
    this.drive.debugHold = false;
    this.drive.braking = false;
    this.robot.speed = 0;
    this.robot.turnRate = 0;
    this.robot.walkBlend = 0;
    this.robot.autoWalk = false;
    this.robot.move = 'idle';
    this.robot.moveTime = 0;
    this.robot.combatBlend = 0;
    this.robot.pendingRevert = false;
    this.robot.debugHold = false;
    this.clearRobotStompShake();
    this.camFollow.pendingX = 0;
    this.camFollow.pendingZ = 0;
    this.updateBrakeLights(false);
    this.updateOpticGlow(false);
    this.syncStageToVehicleRig();
    this.shadowDirty = true;
    this.applyCurrentPose(false, true);
    if (instantCam) {
      this.setCameraPreset('hero', true);
    } else {
      this.controls.target.x += dx;
      this.controls.target.z += dz;
      this.camera.position.x += dx;
      this.camera.position.z += dz;
      this.setCameraPreset('hero', false);
    }
    this.emitHudUpdate(true);
  }

  private updateGizmoVisuals(timeSec: number) {
    if (!this.state.xray) return;
    const pulse = 0.78 + 0.22 * Math.sin(timeSec * 8.0);
    for (const g of this.jointGizmos) {
      const ev = this.kinematics.lastEval.get(g.name);
      const isMoving = Boolean(ev && ev.moving);
      if (isMoving) {
        g.coreMat.color.copy(g.activeCol);
        g.haloMat.color.copy(g.activeCol);
        g.coreMat.opacity = 1.0;
        g.haloMat.opacity = 0.5 * pulse;
        g.group.scale.setScalar(1.0 + 0.14 * pulse);
      } else {
        g.coreMat.color.copy(g.idleCol);
        g.haloMat.color.copy(g.idleCol);
        g.coreMat.opacity = 0.78;
        g.haloMat.opacity = 0.26;
        g.group.scale.setScalar(1.0);
      }
    }
  }

  private emitHudUpdate(force = false) {
    const now = performance.now();
    if (!force && now - this.lastUiUpdateMs < 85) return;
    this.lastUiUpdateMs = now;

    const t = this.state.t;
    const stage = this.kinematics.getStageAt(t);

    let brandModeClass: 'truck' | 'robot' | 'transition' = 'transition';
    let brandStateLabel = `TRANSFORM · ${Math.round(t * 100)}%`;
    let specHeader = 'OPTIMUS PRIME — COMMANDER';
    let specDesc =
      'AUTOBOT HEAVY COMMANDER ENGINEERED FROM ONE UNIFIED 97-JOINT ARTICULATED CHASSIS. REINFORCED POLYGLASS SPLIT-CABIN CHEST ARMOR, INTERNAL STERNUM CORE, TELESCOPIC SPINE & BIPEDAL LOCOMOTION.';

    if (t <= 0.005) {
      brandModeClass = 'truck';
      brandStateLabel = Math.abs(this.drive.speed) > 0.2 ? 'TRACTOR · DRIVING' : 'CLASS-8 TRACTOR';
      specHeader = 'CLASS-8 TRACTOR — HEAVY TRANSPORT';
      specDesc =
        'HEAVY-DUTY 6X4 CLASS-8 TRACTOR RIG BUILT FROM ONE CONTINUOUS 97-JOINT TRANSFORMING CHASSIS. ACKERMANN STEERING, SPRUNG SUSPENSION, XENON BEAMS & RAPID 3.2S AUTOBOT DEPLOYMENT.';
    } else if (t >= 0.995) {
      brandModeClass = 'robot';
      brandStateLabel =
        Math.abs(this.robot.speed) > 0.12 ||
        Math.abs(this.robot.turnRate) > 0.08 ||
        this.robot.autoWalk
          ? 'PRIME · WALKING'
          : 'ROBOT MODE';
    }

    const activeBoost = this.state.playing
      ? 65
      : this.robot.move === 'combat' || this.robot.move === 'stomp' || this.robot.move === 'punch'
        ? 75
        : 0;
    const powerVal = Math.min(999, Math.round(680 + t * 240 + activeBoost));
    const armorVal = Math.round(880 + t * 80);
    const speedMs = t <= 0.05 ? Math.abs(this.drive.speed) : Math.abs(this.robot.speed);
    const kmh = Math.round(speedMs * 3.6);
    const speedFrac =
      t <= 0.05
        ? clamp01(0.18 + (speedMs / this.drive.maxFwdSpeed) * 0.82)
        : clamp01(0.14 + (speedMs / this.robot.maxFwdSpeed) * 0.65);
    const jointsVal = this.jointNodes.size || 97;

    let ctaLabel = 'TO PRIME';
    let badgeLabel = 'DEPLOY PRIME';
    let revertMode = false;
    if (this.state.playing) {
      if (this.state.direction > 0) {
        ctaLabel = 'TO TRUCK';
        badgeLabel = 'DEPLOY TRUCK';
        revertMode = true;
      }
    } else if (this.drive.pendingTransform) {
      ctaLabel = 'BRAKING…';
      badgeLabel = 'BRAKING…';
    } else if (this.robot.pendingRevert) {
      ctaLabel = 'STOWING…';
      badgeLabel = 'STOWING…';
      revertMode = true;
    } else if (t >= 0.5) {
      ctaLabel = 'TO TRUCK';
      badgeLabel = 'DEPLOY TRUCK';
      revertMode = true;
    }

    let slide = 1;
    if (this.state.xray) slide = 2;
    else if (t <= 0.05) slide = 0;
    this.state.activeSlide = slide;
    const labels = ['TRUCK MODE', 'ROBOT MODE', 'X-RAY CORE'];

    const def = CALLOUT_DEFS.find((d) => d.id === this.state.selectedCallout) || CALLOUT_DEFS[1];

    this.callbacks.onHudUpdate({
      ready: this.isReady,
      t,
      playing: this.state.playing,
      direction: this.state.direction,
      slomo: this.state.slomo,
      wireframe: this.state.wireframe,
      exploded: this.state.exploded,
      xray: this.state.xray,
      doorOpen: this.state.doorOpen,
      calloutsVisible: this.state.calloutsVisible,
      uiClean: this.state.uiClean,
      selectedCallout: this.state.selectedCallout,
      activeCamPreset: this.state.activeCamPreset,
      activeSlide: slide,
      brandModeClass,
      brandStateLabel,
      specHeader,
      specDesc,
      stageCode: stage.code,
      jointCount: this.jointNodes.size || 97,
      meshCount: this.originalMeshCount || 542,
      groundMinY: Math.abs(this.state.lastDims.minY || 0),
      powerVal,
      armorVal,
      speedValLabel: kmh > 0 ? `${kmh} KM/H` : t <= 0.05 ? '120 MAX' : 'IDLE',
      speedFrac,
      jointsValLabel: String(jointsVal).padStart(3, '0'),
      ctaLabel,
      badgeLabel,
      revertMode,
      scrubTimeSec: t * (this.kinematics.duration || HANGAR_CONFIG.DEFAULT_DURATION_SEC),
      carouselCaption: labels[slide],
      compTitle: def.cardTitle,
      compCode: def.code,
      compDesc: def.cardDesc,
      compMat: `FINISH: ${def.material}`,
      compJnt: t < 0.5 ? def.jointTruck : def.jointRobot,
      driveSpeed: this.drive.speed,
      robotWalking: Math.abs(this.robot.speed) > 0.12 || Math.abs(this.robot.turnRate) > 0.08,
    });
  }

  private clearCurrentModel() {
    if (this.skinnedRigGroup) {
      for (const entry of this.modelMeshes) {
        if (entry.mesh && entry.mesh.geometry) entry.mesh.geometry.dispose();
      }
      this.scene.remove(this.skinnedRigGroup);
      this.skinnedRigGroup = null;
    }
    if (this.sharedSkeleton) {
      this.sharedSkeleton.dispose();
      this.sharedSkeleton = null;
    }
    for (const we of this.wireEdgeEntries) {
      if (we.lines.parent) we.lines.parent.remove(we.lines);
      if (we.lines.geometry) we.lines.geometry.dispose();
    }
    for (const sp of this.opticGlowSprites) {
      if (sp.parent) sp.parent.remove(sp);
    }
    if (this.modelRoot) {
      this.vehicleRig.remove(this.modelRoot);
      this.modelRoot = null;
    }
    this.modelMeshes = [];
    this.jointBounds = [];
    this.wireSourceParts = [];
    this.wireEdgeEntries = [];
    this.opticGlowSprites = [];
    this.jointGizmos = [];
    this.brakeLightMats = [];
    this.opticMats = [];
    this.footContactMeshes = [];
    this.originalMeshCount = 0;
    this.physMatCache.clear();
    this.xrayMatCache.clear();
    this.wireEdgesBuilt = false;
  }

  async loadAssets() {
    this.isReady = false;
    this.callbacks.onLoaderUpdate({
      done: false,
      progressPct: 18,
      statusText: 'Syncing 97-Joint Autobot Kinematics…',
      errorText: null,
    });

    try {
      const specResp = await fetch(HANGAR_CONFIG.SPEC_URL);
      if (!specResp.ok) throw new Error(`Spec unavailable (HTTP ${specResp.status})`);
      const rawSpec = (await specResp.json()) as RawKinematicsSpec;
      this.kinematics.loadSpec(rawSpec);

      this.callbacks.onLoaderUpdate({
        done: false,
        progressPct: 42,
        statusText: 'Mounting OPTIMUS PRIME Assembly…',
        errorText: null,
      });

      const glbBuffer = await loadChunkedGlbBuffer(
        HANGAR_CONFIG.GLB_MANIFEST_URL,
        HANGAR_CONFIG.GLB_BASE_URL,
        (loaded, total) => {
          if (total > 0) {
            const pct = 42 + (loaded / total) * 52;
            this.callbacks.onLoaderUpdate({
              done: false,
              progressPct: Math.min(94, pct),
              statusText: 'Mounting OPTIMUS PRIME Assembly…',
              errorText: null,
            });
          }
        }
      );

      if (this.disposed) return;

      const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
        this.gltfLoader.parse(glbBuffer, '/', resolve, reject);
      });

      if (this.disposed) return;

      this.clearCurrentModel();
      this.modelRoot = gltf.scene;
      this.modelRoot.name = 'OPTIMUS_PRIME_ASSEMBLY';

      const rawMeshes: THREE.Mesh[] = [];
      this.modelRoot.traverse((node) => {
        const m = node as THREE.Mesh;
        if (!m.isMesh || m.userData.isHelper) return;
        rawMeshes.push(m);
      });
      this.originalMeshCount = rawMeshes.length;

      const bones: THREE.Object3D[] = [];
      const boneIndexByNode = new Map<THREE.Object3D, number>();
      const getBoneIdx = (jointNode: THREE.Object3D) => {
        let idx = boneIndexByNode.get(jointNode);
        if (idx === undefined) {
          idx = bones.length;
          bones.push(jointNode);
          boneIndexByNode.set(jointNode, idx);
        }
        return idx;
      };

      const jointBoundsMap = new Map<THREE.Object3D, THREE.Box3>();
      const matBuckets = new Map<
        THREE.Material,
        {
          origMat: THREE.Material;
          xrayMat: THREE.Material;
          palette: MaterialPalette;
          hasVertexColors: boolean;
          geos: THREE.BufferGeometry[];
        }
      >();

      for (const node of rawMeshes) {
        const parentJoint = node.parent || this.modelRoot;
        const boneIdx = getBoneIdx(parentJoint);
        const geo = node.geometry;
        const hasVC = Boolean(geo && geo.attributes && geo.attributes.color);

        const upgraded = Array.isArray(node.material)
          ? this.upgradeMaterial(node.material[0], hasVC)
          : this.upgradeMaterial(node.material, hasVC);
        const palette = classifyMaterialPalette(upgraded.name);
        const xrayMat = this.createXrayMaterial(upgraded);

        if (geo) {
          if (!geo.boundingBox) geo.computeBoundingBox();
          if (geo.boundingBox) {
            let jb = jointBoundsMap.get(parentJoint);
            if (!jb) {
              jb = new THREE.Box3();
              jointBoundsMap.set(parentJoint, jb);
            }
            jb.union(geo.boundingBox);
          }
        }

        if ((upgraded?.name || '').toLowerCase().includes('optic') && geo && geo.boundingBox) {
          const center = new THREE.Vector3();
          geo.boundingBox.getCenter(center);
          const sp = new THREE.Sprite(this.opticFlareMat);
          sp.position.copy(center);
          sp.position.z += 0.04;
          sp.scale.set(0.3, 0.14, 1);
          sp.renderOrder = 4;
          parentJoint.add(sp);
          this.opticGlowSprites.push(sp);
        }

        let p: THREE.Object3D | null = parentJoint;
        while (p) {
          if (p.name && (p.name.startsWith('JNT_FOOT_TOE_') || p.name.startsWith('JNT_FOOT_HEEL_'))) {
            this.footContactMeshes.push({
              joint: parentJoint,
              solePoints: extractSoleContactPoints(node),
            });
            break;
          }
          p = p.parent;
        }

        if (geo) {
          this.wireSourceParts.push({ parentJoint, geometry: geo, palette });

          const gClone = geo.clone();
          const vCount = gClone.attributes.position.count;
          const skinIdx = new Uint16Array(vCount * 4);
          const skinWgt = new Float32Array(vCount * 4);
          for (let v = 0; v < vCount; v++) {
            skinIdx[v * 4] = boneIdx;
            skinWgt[v * 4] = 1.0;
          }
          gClone.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIdx, 4));
          gClone.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWgt, 4));

          let bucket = matBuckets.get(upgraded);
          if (!bucket) {
            bucket = {
              origMat: upgraded,
              xrayMat,
              palette,
              hasVertexColors: hasVC,
              geos: [],
            };
            matBuckets.set(upgraded, bucket);
          }
          bucket.geos.push(gClone);
        }

        if (node.parent) node.parent.remove(node);
      }

      for (const [joint, box] of jointBoundsMap.entries()) {
        this.jointBounds.push({ joint, box });
      }

      const boneInverses = bones.map(() => new THREE.Matrix4());
      this.sharedSkeleton = new THREE.Skeleton(bones as THREE.Bone[], boneInverses);

      this.skinnedRigGroup = new THREE.Group();
      this.skinnedRigGroup.name = 'OPTIMUS_SKINNED_BATCH';
      this.skinnedRigGroup.matrixAutoUpdate = false;
      this.skinnedRigGroup.updateMatrix();
      this.scene.add(this.skinnedRigGroup);

      for (const bucket of matBuckets.values()) {
        const merged =
          bucket.geos.length === 1 ? bucket.geos[0] : mergeGeometries(bucket.geos, false);
        if (bucket.geos.length > 1) {
          for (const g of bucket.geos) g.dispose();
        }
        if (!merged) continue;
        const sm = new THREE.SkinnedMesh(merged, bucket.origMat);
        sm.name = `PRIME_BATCH_${bucket.origMat.name || 'MAT'}`;
        sm.castShadow = true;
        sm.receiveShadow = true;
        sm.frustumCulled = false;
        sm.bindMode = THREE.DetachedBindMode;
        sm.matrixAutoUpdate = false;
        sm.updateMatrix();
        sm.bind(this.sharedSkeleton, this._identityMat4);
        this.skinnedRigGroup.add(sm);
        this.modelMeshes.push({
          mesh: sm,
          origMat: bucket.origMat,
          xrayMat: bucket.xrayMat,
          palette: bucket.palette,
          hasVertexColors: bucket.hasVertexColors,
        });
      }

      this.vehicleRig.add(this.modelRoot);

      this.bindJointsToScene(this.modelRoot);
      this.calibrateDrivingJoints();
      buildJointGizmos(this.kinematics, this.jointNodes, this.jointGizmos);

      this.applyUrlParams();
      this.syncStageToVehicleRig();
      this.applyMaterialModes();
      this.shadowDirty = true;
      this.applyCurrentPose(false, true);
      this.setCameraPreset(this.state.activeCamPreset || 'hero', true);

      if (!this.isSoftwareGl) {
        this.renderer.compile(this.scene, this.camera);
      }

      this.isReady = true;
      this.readyResolvers.forEach((fn) => fn(true));
      this.readyResolvers = [];
      this.updateSpatialCallouts();
      this.emitHudUpdate(true);
      this.callbacks.onLoaderUpdate({
        done: true,
        progressPct: 100,
        statusText: 'OPTIMUS PRIME Ready',
        errorText: null,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.callbacks.onLoaderUpdate({
        done: false,
        progressPct: 18,
        statusText: `Bay Link Interrupted — ${msg}`,
        errorText: msg,
      });
    }
  }

  private applyUrlParams() {
    if (this.urlParamsApplied) return;
    this.urlParamsApplied = true;
    const params = new URLSearchParams(window.location.search);
    if (params.has('t')) {
      const val = parseFloat(params.get('t') || '1');
      if (!Number.isNaN(val)) this.state.t = clamp01(val);
    }
    if (params.has('cam')) this.state.activeCamPreset = params.get('cam') || 'hero';
    if (params.get('hud') === '0' || params.get('clean') === '1') {
      this.state.uiClean = true;
      document.body.classList.add('ui-clean');
    }
    if (params.get('callouts') === '0') this.setCalloutsVisible(false);
    if (params.get('xray') === '1') this.setXray(true);
    if (params.get('wire') === '1') this.setWireframe(true);
    if (params.get('explode') === '1') this.setExploded(true, true);
    if (params.get('door') === '1') this.setDoorOpen(true);
    if (params.get('slomo') === '1') this.setSlowMo(true);
    if (params.get('cruise') === '1') this.drive.cruise = true;
  }

  private animate = (nowMs: number) => {
    if (this.disposed) return;

    const rawMs = Math.max(0.1, nowMs - this.lastTimeMs);
    const dt = Math.min(0.05, rawMs * 0.001);
    const animDt = this.isSoftwareGl ? Math.min(0.4, rawMs * 0.001) : dt;
    this.lastTimeMs = nowMs;
    const timeSec = nowMs * 0.001;

    this.perfStats.accFrames++;
    this.perfStats.accMs += rawMs;
    if (this.perfStats.accMs >= 500) {
      this.perfStats.frameMs = this.perfStats.accMs / this.perfStats.accFrames;
      this.perfStats.fps = 1000 / Math.max(1, this.perfStats.frameMs);
      this.perfStats.accFrames = 0;
      this.perfStats.accMs = 0;
    }

    let poseDirty = false;
    let needsShadowNow = false;

    if (this.isReady && this.stepDrivePhysics(dt, true)) {
      poseDirty = true;
      needsShadowNow = true;
    }

    if (this.isReady && this.stepRobotPhysics(dt, true)) {
      poseDirty = true;
      if (this.robot.activelyMoving) {
        needsShadowNow = true;
        this.shadowIdleCounter = 0;
      } else if (++this.shadowIdleCounter >= 8) {
        needsShadowNow = true;
        this.shadowIdleCounter = 0;
      }
    }

    if (this.isReady && this.state.playing) {
      const dur = Math.max(0.2, this.kinematics.duration || HANGAR_CONFIG.DEFAULT_DURATION_SEC);
      const step = (animDt / dur) * this.state.speed * this.state.direction;
      let nextT = this.state.t + step;

      if (this.state.targetT !== null) {
        if (
          (this.state.direction > 0 && nextT >= this.state.targetT) ||
          (this.state.direction < 0 && nextT <= this.state.targetT)
        ) {
          nextT = this.state.targetT;
          this.state.playing = false;
          this.state.targetT = null;
        }
      } else if (nextT >= 1.0) {
        nextT = 1.0;
        if (this.state.loop) this.state.direction = -1;
        else this.state.playing = false;
      } else if (nextT <= 0.0) {
        nextT = 0.0;
        if (this.state.loop) this.state.direction = 1;
        else this.state.playing = false;
      }

      this.state.t = clamp01(nextT);
      poseDirty = true;
      needsShadowNow = true;
    }

    if (this.isReady && Math.abs(this.state.explodeTarget - this.state.explodeCurrent) > 0.0004) {
      this.state.explodeCurrent +=
        (this.state.explodeTarget - this.state.explodeCurrent) * (1.0 - Math.exp(-8.5 * animDt));
      if (Math.abs(this.state.explodeTarget - this.state.explodeCurrent) <= 0.0004) {
        this.state.explodeCurrent = this.state.explodeTarget;
      }
      poseDirty = true;
      needsShadowNow = true;
    }

    if (poseDirty) {
      this.applyCurrentPose(true, false);
      if (needsShadowNow) this.shadowDirty = true;
    }

    const doorTarget = this.state.doorOpen ? 1.0 : 0.0;
    const doorMoving = Math.abs(doorTarget - this.state.doorProgress) > 0.001;
    if (doorMoving) {
      const dir = doorTarget > this.state.doorProgress ? 1 : -1;
      this.state.doorProgress = clamp01(this.state.doorProgress + dir * animDt * 0.58);
      this.shadowDirty = true;
    }
    const doorEase = applyEasing(this.state.doorProgress, 'smootherstep');
    if (Math.abs(doorEase - this.lastDoorEase) > 1e-5) {
      this.lastDoorEase = doorEase;
      this.env.doorShutter.scale.y = Math.max(0.03, 1.0 - doorEase * 0.94);
      this.env.doorSpillLight.intensity = doorEase * 125.0;
    }

    const strobeActive = doorMoving || this.state.doorOpen;
    if (strobeActive) {
      const blinkA = Math.sin(timeSec * 9.0) > 0 ? 1 : 0;
      this.env.doorStrobeMatA.color
        .setHex(blinkA ? 0xffa520 : 0x3a2510)
        .multiplyScalar(blinkA ? 2.1 : 1.0);
      this.env.doorStrobeMatB.color
        .setHex(blinkA ? 0x3a2510 : 0xffa520)
        .multiplyScalar(blinkA ? 1.0 : 2.1);
      this.lastStrobeActive = true;
    } else if (this.lastStrobeActive !== false) {
      this.env.doorStrobeMatA.color.setHex(0x3a2510);
      this.env.doorStrobeMatB.color.setHex(0x3a2510);
      this.lastStrobeActive = false;
    }

    for (let i = 0; i < this.env.runwayLedMats.length; i++) {
      const m = this.env.runwayLedMats[i];
      if (this.state.playing) {
        const wave = 0.5 + 0.5 * Math.sin(timeSec * 10.0 - i * 0.9);
        m.color.setHex(0xf08a24).multiplyScalar(0.75 + wave * 1.35);
      } else if (
        this.robot.move === 'combat' ||
        this.robot.move === 'stomp' ||
        this.state.doorOpen
      ) {
        const wave = 0.5 + 0.5 * Math.sin(timeSec * 7.0 - i * 0.7);
        m.color.setHex(this.state.doorOpen ? 0xf59e0b : 0xef4444).multiplyScalar(0.65 + wave * 1.25);
      } else {
        const wave = 0.5 + 0.5 * Math.sin(timeSec * 2.2 - i * 0.5);
        m.color.setHex(0xbcebff).multiplyScalar(0.95 + wave * 0.55);
      }
    }

    if (this.stompWave.active) {
      this.stompWave.time += dt;
      const u = clamp01(this.stompWave.time / this.stompWave.dur);
      const s = 1.0 + applyEasing(u, 'cubic') * 8.2;
      this.env.stompWaveMesh.scale.setScalar(s);
      this.env.stompWaveMat.opacity = (1.0 - u) * (1.0 - u) * 0.85;
      if (u >= 1.0) {
        this.stompWave.active = false;
        this.env.stompWaveMesh.visible = false;
      }
    }

    if (this.camAnim.active) {
      this.camAnim.progress = Math.min(1.0, this.camAnim.progress + animDt / this.camAnim.duration);
      const f = applyEasing(this.camAnim.progress, 'cubic');
      this.camera.position.lerpVectors(this.camAnim.startPos, this.camAnim.endPos, f);
      this.controls.target.lerpVectors(this.camAnim.startTarget, this.camAnim.endTarget, f);
      const nextFov = THREE.MathUtils.lerp(this.camAnim.startFov, this.camAnim.endFov, f);
      if (Math.abs(this.camera.fov - nextFov) > 0.01) {
        this.camera.fov = nextFov;
        this.camera.updateProjectionMatrix();
      }
      this.state.lastTrackedT = this.state.t;
      if (this.camAnim.progress >= 1.0) {
        this.camAnim.active = false;
        this.syncZoomToCamera();
      }
    }

    if (this.isReady && this.state.xray) {
      this.updateGizmoVisuals(timeSec);
    }

    this.controls.dampingFactor = 1.0 - Math.exp(-8.5 * dt);
    this.updateDynamicPolarLimit();
    this.stepCameraFollow(dt);
    this.stepTrackpadOrbitSwipe(dt);
    this.controls.update();
    this.stepSmoothZoom(dt);
    this.enforceCameraInsideHangar();
    this.updateSpatialCallouts();
    this.renderFrame();

    if (this.isSoftwareGl) {
      this.afterDraw(() => {
        if (!this.disposed) {
          this.frameId = requestAnimationFrame(this.animate);
        }
      });
    } else {
      this.frameId = requestAnimationFrame(this.animate);
    }
  };

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    e.stopImmediatePropagation();
    this.camAnim.active = false;
    this.state.userOrbited = true;

    let dx = e.deltaX;
    let dy = e.deltaY;
    if (e.deltaMode === 1) {
      dx *= 32;
      dy *= 32;
    } else if (e.deltaMode === 2) {
      dx *= 120;
      dy *= 120;
    }
    dx = THREE.MathUtils.clamp(dx, -260, 260);
    dy = THREE.MathUtils.clamp(dy, -260, 260);

    if (!e.ctrlKey && Math.abs(dx) > Math.abs(dy) * 1.15 && Math.abs(dx) > 0.25) {
      this.orbitSwipe.velTheta = THREE.MathUtils.clamp(
        this.orbitSwipe.velTheta - dx * 0.022,
        -4.5,
        4.5
      );
      return;
    }

    if (Math.abs(dy) < 0.05) return;

    const curDist = this.camera.position.distanceTo(this.controls.target);
    if (dy < 0 && this.zoomState.targetDist > curDist + 0.05) {
      this.zoomState.targetDist = curDist;
    }
    const sensitivity = e.ctrlKey ? 0.0042 : 0.00145;
    this.zoomState.targetDist = THREE.MathUtils.clamp(
      this.zoomState.targetDist * Math.exp(dy * sensitivity),
      this.controls.minDistance,
      this.controls.maxDistance
    );
    this.zoomState.active = true;
  };

  private onPointerDown = (e: PointerEvent) => {
    this.activePointers.add(e.pointerId);
    this.camAnim.active = false;
    this.orbitSwipe.velTheta = 0.0;
    this.pointerDownPos.set(e.clientX, e.clientY);
    if (e.button === 2 || e.shiftKey) this.state.autoTrackEnabled = false;
  };

  private onWindowPointerUp = (e: PointerEvent) => {
    this.activePointers.delete(e.pointerId);
  };

  private onCanvasPointerUp = (e: PointerEvent) => {
    if (e.button !== 0) return;
    if (Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y) > 5) {
      this.state.userOrbited = true;
      return;
    }
    const ndc = new THREE.Vector2(
      (e.clientX / window.innerWidth) * 2 - 1,
      -(e.clientY / window.innerHeight) * 2 + 1
    );
    this.raycaster.setFromCamera(ndc, this.camera);
    const hits = this.raycaster.intersectObjects(
      [this.env.doorShutter, this.env.doorExteriorBackdrop],
      false
    );
    if (hits.length > 0) {
      this.setDoorOpen(!this.state.doorOpen);
    }
  };

  private onResize = () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 1.5)
    );
    this.renderer.setSize(w, h);
    if (
      this.isReady &&
      this.state.activeCamPreset &&
      !this.camAnim.active &&
      !this.state.userOrbited
    ) {
      this.setCameraPreset(this.state.activeCamPreset, true);
    }
    this.updateSpatialCallouts();
  };

  private onKeyDown = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const activeEl = document.activeElement as HTMLElement | null;
    if (activeEl?.tagName === 'INPUT' && activeEl.dataset.scrub !== 'true') return;

    const inVehicle = this.state.t <= 0.001 && !this.state.playing;
    const inRobot = this.state.t >= 0.999 && !this.state.playing && !this.robot.pendingRevert;
    const dKey = this.driveKeyMap[e.code];

    if (dKey && inVehicle) {
      if (e.code.startsWith('Arrow')) e.preventDefault();
      this.drive.cruise = false;
      this.drive.pendingTransform = false;
      this.drive.debugHold = false;
      this.drive.inputs[dKey] = true;
      return;
    }

    if (dKey && inRobot && dKey !== 'brake') {
      if (e.code.startsWith('Arrow')) e.preventDefault();
      this.robot.autoWalk = false;
      this.robot.pendingRevert = false;
      this.robot.debugHold = false;
      this.robot.inputs[dKey] = true;
      return;
    }

    if (e.code === 'Space') {
      e.preventDefault();
      this.triggerTransformReverse();
    } else if (e.code === 'Escape') {
      this.setCameraPreset('hero', false);
    } else if (e.key === 'f' || e.key === 'F') {
      this.setWireframe(!this.state.wireframe);
    } else if (e.key === 'e' || e.key === 'E') {
      this.setExploded(!this.state.exploded);
    } else if (e.key === 'x' || e.key === 'X' || e.key === 'j' || e.key === 'J') {
      this.setXray(!this.state.xray);
    } else if (e.key === 'o' || e.key === 'O') {
      this.setDoorOpen(!this.state.doorOpen);
    } else if (e.key === 't' || e.key === 'T') {
      this.setSlowMo(!this.state.slomo);
    } else if (e.key === 'l' || e.key === 'L' || e.key === 'c' || e.key === 'C') {
      this.setCalloutsVisible(!this.state.calloutsVisible);
    } else if (e.key === 'h' || e.key === 'H') {
      this.state.uiClean = !document.body.classList.contains('ui-clean');
      document.body.classList.toggle('ui-clean', this.state.uiClean);
      this.emitHudUpdate(true);
    } else if (e.key === 'r' || e.key === 'R') {
      this.recenterTruck(false);
    }
  };

  private onKeyUp = (e: KeyboardEvent) => {
    const dKey = this.driveKeyMap[e.code];
    if (dKey) {
      this.drive.inputs[dKey] = false;
      if (dKey !== 'brake') {
        this.robot.inputs[dKey] = false;
      }
    }
  };

  private onWindowBlur = () => {
    this.drive.inputs.fwd = false;
    this.drive.inputs.rev = false;
    this.drive.inputs.left = false;
    this.drive.inputs.right = false;
    this.drive.inputs.brake = false;
    this.robot.inputs.fwd = false;
    this.robot.inputs.rev = false;
    this.robot.inputs.left = false;
    this.robot.inputs.right = false;
  };

  private bindEvents() {
    this.renderer.domElement.addEventListener('wheel', this.onWheel, {
      passive: false,
      capture: true,
    });
    this.renderer.domElement.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointerup', this.onWindowPointerUp);
    window.addEventListener('pointercancel', this.onWindowPointerUp);
    this.renderer.domElement.addEventListener('pointerup', this.onCanvasPointerUp);
    window.addEventListener('resize', this.onResize);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onWindowBlur);
  }

  private attachDebugApi() {
    const self = this;
    const debugApi = {
      get ready() {
        return self.isReady;
      },
      whenReady() {
        return self.isReady
          ? Promise.resolve(true)
          : new Promise<boolean>((res) => self.readyResolvers.push(res));
      },
      setT(tVal: number, opts: { snapCamera?: boolean } = {}) {
        self.state.playing = false;
        self.state.targetT = null;
        self.drive.pendingTransform = false;
        self.drive.cruise = false;
        self.state.t = clamp01(Number(tVal));
        if (self.state.t > 0.001) {
          self.drive.speed = 0;
          self.drive.steer = 0;
          self.drive.suspPitch = 0;
          self.drive.suspRoll = 0;
          self.updateBrakeLights(false);
        }
        self.robot.speed = 0;
        self.robot.turnRate = 0;
        self.robot.walkBlend = 0;
        self.robot.autoWalk = false;
        self.robot.move = 'idle';
        self.robot.moveTime = 0;
        self.robot.combatBlend = 0;
        self.robot.idleTime = 0;
        self.robot.pendingRevert = false;
        self.robot.blend = self.state.t >= 0.999 ? 1.0 : 0.0;
        self.robot.debugHold = true;
        self.updateOpticGlow(false);

        const trackCam = opts.snapCamera !== false;
        self.shadowDirty = true;
        self.applyCurrentPose(trackCam, true);
        if (self.state.xray) self.updateGizmoVisuals(performance.now() * 0.001);
        self.controls.update();
        self.enforceCameraInsideHangar();
        self.syncZoomToCamera();
        self.updateSpatialCallouts();
        self.renderFrame();
        return this.getStats();
      },
      setStage(stageNum1to8: number, opts: { snapCamera?: boolean } = {}) {
        const idx = Math.max(
          0,
          Math.min(self.kinematics.stages.length - 1, Number(stageNum1to8) - 1)
        );
        return this.setT(self.kinematics.stages[idx].t, opts);
      },
      setCamera(presetOrObj: string | { pos: number[]; target?: number[]; fov?: number }, instant = true) {
        self.setCameraPreset(presetOrObj, instant);
        self.updateSpatialCallouts();
        return {
          pos: self.camera.position.toArray(),
          target: self.controls.target.toArray(),
          fov: self.camera.fov,
        };
      },
      setMode(mode: string, value?: boolean) {
        const m = String(mode || '').toLowerCase();
        if (m === 'xray' || m === 'joints') {
          self.setXray(value === undefined ? !self.state.xray : Boolean(value));
        } else if (m === 'wireframe' || m === 'wire') {
          self.setWireframe(value === undefined ? !self.state.wireframe : Boolean(value));
        } else if (m === 'exploded' || m === 'explode') {
          self.setExploded(value === undefined ? !self.state.exploded : Boolean(value), true);
        } else if (m === 'callouts') {
          self.setCalloutsVisible(
            value === undefined ? !self.state.calloutsVisible : Boolean(value)
          );
        } else if (m === 'clean' || m === 'hide_ui') {
          const clean =
            value === undefined ? !document.body.classList.contains('ui-clean') : Boolean(value);
          self.state.uiClean = clean;
          document.body.classList.toggle('ui-clean', clean);
        } else if (m === 'solid' || m === 'default' || m === 'normal') {
          self.setXray(false);
          self.setWireframe(false);
          self.setExploded(false, true);
        }
        self.updateSpatialCallouts();
        self.renderFrame();
        return this.getStats().modes;
      },
      getStats() {
        const dims = self.computeModelBounds(true);
        const stage = self.kinematics.getStageAt(self.state.t);
        return {
          ready: self.isReady,
          unit: 'OPTIMUS PRIME (OP-01)',
          t: Number(self.state.t.toFixed(5)),
          stageIndex: stage.id,
          stageName: `${stage.code} · ${stage.name}`,
          dims,
          totalMeshes: self.originalMeshCount || self.modelMeshes.length,
          batchedSkinnedMeshes: self.modelMeshes.length,
          totalJoints: self.kinematics.joints.size,
          mappedJoints: self.jointNodes.size,
          modes: {
            xray: self.state.xray,
            wireframe: self.state.wireframe,
            exploded: self.state.exploded,
            doorOpen: self.state.doorOpen,
            slomo: self.state.slomo,
            callouts: self.state.calloutsVisible,
            uiClean: self.state.uiClean,
          },
        };
      },
    };
    (window as unknown as Record<string, unknown>).__optimusDebug = debugApi;
    (window as unknown as Record<string, unknown>).__sentinelDebug = debugApi;
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.timeoutId);
    this.renderer.domElement.removeEventListener('wheel', this.onWheel, { capture: true });
    this.renderer.domElement.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointerup', this.onWindowPointerUp);
    window.removeEventListener('pointercancel', this.onWindowPointerUp);
    this.renderer.domElement.removeEventListener('pointerup', this.onCanvasPointerUp);
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onWindowBlur);
    this.clearCurrentModel();
    this.controls.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
