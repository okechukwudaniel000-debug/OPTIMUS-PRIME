export interface StageDef {
  id: number;
  code: string;
  name: string;
  t: number;
  t0?: number;
  t1?: number;
}

export interface CalloutDef {
  id: string;
  code: string;
  jointRobot: string;
  jointTruck: string;
  offsetRobot: [number, number, number];
  offsetTruck: [number, number, number];
  side: 'left' | 'right';
  title: string;
  sub: string;
  cardTitle: string;
  cardDesc: string;
  material: string;
  zoomCam: string;
}

export interface JointSegment {
  t0: number;
  t1: number;
  p0: [number, number, number];
  p1: [number, number, number];
  r0: [number, number, number];
  r1: [number, number, number];
  easing: string;
}

export interface JointConfig {
  name: string;
  parent: string | null;
  type: string;
  axis: [number, number, number] | string;
  explodeVec: [number, number, number] | null;
  basePos: [number, number, number];
  baseRot: [number, number, number];
  segments: JointSegment[];
}

export interface JointEvalResult {
  pos: [number, number, number];
  rotDeg: [number, number, number];
  moving: boolean;
}

export const HANGAR_CONFIG = {
  SPEC_URL: '/scripts/sentinel_01/kinematics_spec.json',
  GLB_MANIFEST_URL: '/model/sentinel_01/manifest.json',
  GLB_BASE_URL: '/model/sentinel_01/',
  DEFAULT_DURATION_SEC: 3.2,
  HANGAR_BG_HEX: 0xc2c8d1,
  HANGAR_HALF: 26.0,
  HANGAR_H: 16.8,
  CAM_SAFE_XZ: 22.8,
  CAM_SAFE_MAX_Y: 13.8,
  RIG_BOUNDS_XZ: 13.2,
} as const;

export const DEFAULT_STAGES: StageDef[] = [
  { id: 1, code: '01', name: 'Vehicle Mode', t: 0.0 },
  { id: 2, code: '02', name: 'Cabin Split & Lift', t: 0.14 },
  { id: 3, code: '03', name: 'Arms Deploy', t: 0.28 },
  { id: 4, code: '04', name: 'Legs Unfold', t: 0.44 },
  { id: 5, code: '05', name: 'Torso Locks', t: 0.6 },
  { id: 6, code: '06', name: 'Panels Reconfigure', t: 0.74 },
  { id: 7, code: '07', name: 'Head Deploys', t: 0.88 },
  { id: 8, code: '08', name: 'Robot Mode', t: 1.0 },
];

export const CALLOUT_DEFS: CalloutDef[] = [
  {
    id: '01',
    code: 'SYS-01',
    jointRobot: 'JNT_HEAD',
    jointTruck: 'JNT_ROOF_HATCH',
    offsetRobot: [0.0, 0.35, 0.15],
    offsetTruck: [0.0, 0.28, 0.35],
    side: 'left',
    title: 'HEAD & OPTICS',
    sub: 'PRIME OS v4.2',
    cardTitle: 'HEAD UNIT — OPTICS',
    cardDesc:
      'MULTI-FACETED COBALT HELMET HOUSING LUMINOUS CYAN OPTIC ARRAYS, 4-SLAT COMMAND CREST, AND ARMORED TELESCOPIC NECK ELEVATOR WITH 63-POINT SEALED COLLAR DECK.',
    material: 'TITANIUM / COBALT',
    zoomCam: 'head',
  },
  {
    id: '02',
    code: 'SYS-02',
    jointRobot: 'JNT_CHEST_PANEL_L',
    jointTruck: 'JNT_CHEST_PANEL_L',
    offsetRobot: [0.35, 0.12, 0.35],
    offsetTruck: [0.35, 0.12, 0.35],
    side: 'right',
    title: 'CABIN CHEST',
    sub: 'REINFORCED POLYGLASS',
    cardTitle: 'CABIN CHEST MODULE',
    cardDesc:
      'RECONFIGURABLE CLASS-8 CABIN SPLIT INTO RAKED V-CHEST ARMOR WITH ARMORED BLUE-STEEL POLYGLASS WINDSHIELDS, DUAL-LINK WIPERS, AND RECESSED MECHANICAL STERNUM CORE.',
    material: 'CRIMSON / POLYGLASS',
    zoomCam: 'chest',
  },
  {
    id: '03',
    code: 'SYS-03',
    jointRobot: 'JNT_ELBOW_R',
    jointTruck: 'JNT_DOOR_R',
    offsetRobot: [-0.45, -0.35, 0.2],
    offsetTruck: [-0.45, 0.05, 0.0],
    side: 'left',
    title: 'ARM GAUNTLET',
    sub: 'HYDRAULIC SERVO',
    cardTitle: 'ARTICULATED ARM UNIT',
    cardDesc:
      'CAB DOOR PANELS AND SLEEPER FAIRINGS FOLD INTO HEAVY FOREARM GAUNTLETS WITH SERVO-DRIVEN ELBOW ACTUATORS, HEXAGONAL PROWS, AND CLENCHED COMBAT FISTS.',
    material: 'FORGED STEEL',
    zoomCam: 'arm',
  },
  {
    id: '04',
    code: 'SYS-04',
    jointRobot: 'JNT_KNEE_GUARD_L',
    jointTruck: 'JNT_WHEEL_REAR1_L',
    offsetRobot: [0.35, -0.35, 0.35],
    offsetTruck: [0.5, 0.0, 0.0],
    side: 'right',
    title: 'GREAVE & BOGIE',
    sub: 'TANDEM DRIVE UNIT',
    cardTitle: 'KNIGHT GREAVE & DRIVE',
    cardDesc:
      'REINFORCED COBALT ALLOY LOWER LEG ARMOR INTEGRATING TIGHTLY-TUCKED CLASS-8 TANDEM DRIVE BOGIES, SHOCK ABSORBERS, AND ZERO-SLIP SELF-LEVELING BOOT SOLES.',
    material: 'COBALT / RUBBER',
    zoomCam: 'legs',
  },
];

export function clamp01(x: number): number {
  return x <= 0 ? 0 : x >= 1 ? 1 : x;
}

export function applyEasing(u: number, mode = 'smootherstep'): number {
  const t = clamp01(u);
  switch (mode) {
    case 'linear':
      return t;
    case 'smoothstep':
      return t * t * (3 - 2 * t);
    case 'smootherstep':
    case 'quintic':
      return t * t * t * (t * (t * 6 - 15) + 10);
    case 'cubic':
    case 'cubic_in_out':
    case 'ease_in_out_cubic':
      return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) * 0.5;
    case 'quad':
    case 'ease_in_out_quad':
      return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) * 0.5;
    default:
      return t * t * (3 - 2 * t);
  }
}

export function hash2(x: number, y: number): number {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

export function valueNoise(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

export function fbm(x: number, y: number, oct = 4): number {
  let val = 0;
  let amp = 0.5;
  let freq = 1.0;
  for (let i = 0; i < oct; i++) {
    val += amp * valueNoise(x * freq, y * freq);
    freq *= 2.02;
    amp *= 0.5;
  }
  return val;
}

export function computeAutoTargetY(t: number): number {
  const uRise = applyEasing((t - 0.14) / 0.36, 'smoothstep');
  const hoodLift = Math.sin(clamp01(t) * Math.PI) * 0.42;
  return 1.75 + (4.15 - 1.75) * uRise + hoodLift;
}

export function computeAutoDistScale(t: number): number {
  const u = applyEasing((t - 0.1) / 0.65, 'smoothstep');
  return (1.0 + (1.22 - 1.0) * u) * (1.0 + Math.sin(t * Math.PI) * 0.2);
}

export type MaterialPalette = 'crimson' | 'cobalt' | 'cyan' | 'amber' | 'silver' | 'steel';

export function classifyMaterialPalette(matName?: string | null): MaterialPalette {
  const n = (matName || '').toLowerCase();
  if (n.includes('red') || n.includes('crimson') || n.includes('primary') || n.includes('tail') || n.includes('brake')) {
    return 'crimson';
  }
  if (n.includes('blue') || n.includes('cobalt') || n.includes('accent')) return 'cobalt';
  if (n.includes('optic') || n.includes('cyan') || n.includes('glass') || n.includes('windshield')) return 'cyan';
  if (n.includes('amber') || n.includes('marker') || n.includes('gold') || n.includes('headlight')) return 'amber';
  if (
    n.includes('chrome') ||
    n.includes('silver') ||
    n.includes('titanium') ||
    n.includes('white') ||
    n.includes('secondary') ||
    n.includes('emblem')
  ) {
    return 'silver';
  }
  return 'steel';
}

export interface RawKinematicsSpec {
  coordinate_system?: { euler_order?: string };
  euler_order?: string;
  transformation_duration_s?: number;
  duration_sec?: number;
  driving_contract?: {
    wheel_radius_m?: number;
    wheelbase_m?: number;
    track_width_m?: number;
    max_steer_deg?: number;
    spin_joints?: string[];
    steer_joints?: string[];
  };
  dimensional_validation?: {
    vehicle_mode?: { wheel_radius_m?: number };
  };
  stages?: Array<Record<string, unknown>>;
  phases?: Array<Record<string, unknown>>;
  joints?: Array<Record<string, unknown>> | Record<string, Record<string, unknown>>;
}

export class KinematicsEngineCore {
  spec: RawKinematicsSpec | null = null;
  eulerOrder = 'XYZ';
  duration: number = HANGAR_CONFIG.DEFAULT_DURATION_SEC;
  wheelRadius = 0.64;
  drivingContract: NonNullable<RawKinematicsSpec['driving_contract']> = {};
  stages: StageDef[] = DEFAULT_STAGES.slice();
  joints = new Map<string, JointConfig>();
  lastEval = new Map<string, JointEvalResult>();

  loadSpec(rawSpec: RawKinematicsSpec): void {
    this.spec = rawSpec;
    this.joints.clear();
    this.lastEval.clear();
    this.eulerOrder = rawSpec.coordinate_system?.euler_order || rawSpec.euler_order || 'XYZ';
    this.duration = Number(
      rawSpec.transformation_duration_s || rawSpec.duration_sec || HANGAR_CONFIG.DEFAULT_DURATION_SEC
    );
    const dc = rawSpec.driving_contract || {};
    this.wheelRadius = Number(dc.wheel_radius_m || rawSpec.dimensional_validation?.vehicle_mode?.wheel_radius_m || 0.64);
    this.drivingContract = dc;

    const rawStages = rawSpec.stages || rawSpec.phases;
    if (Array.isArray(rawStages) && rawStages.length >= 2) {
      this.stages = rawStages.map((s, idx) => {
        const t0 = Number(s.t_start ?? s.t0 ?? idx / Math.max(1, rawStages.length - 1));
        const t1 = Number(s.t_end ?? s.t1 ?? t0);
        const tSnap = Number(s.t_marker ?? s.t ?? (idx === 0 ? 0 : idx === rawStages.length - 1 ? 1 : 0.5 * (t0 + t1)));
        const num = String(s.code ?? s.id ?? idx + 1).padStart(2, '0');
        return {
          id: Number(s.id ?? idx + 1),
          code: num,
          name: String(s.name || s.label || `Phase ${num}`),
          t: clamp01(tSnap),
          t0: clamp01(t0),
          t1: clamp01(t1),
        };
      });
    } else {
      this.stages = DEFAULT_STAGES.slice();
    }

    const rawJoints = rawSpec.joints || [];
    const entries: Array<[string, Record<string, unknown>]> = Array.isArray(rawJoints)
      ? rawJoints.map((j) => [String(j.name || j.id || ''), j])
      : Object.entries(rawJoints);

    for (const [name, cfg] of entries) {
      if (!name || !cfg) continue;
      const rawSegs = (Array.isArray(cfg.segments) ? cfg.segments : []) as Array<Record<string, unknown>>;
      const segments: JointSegment[] = rawSegs
        .map((s) => {
          const p0Raw = (s.pos0 || s.p0 || [0, 0, 0]) as number[];
          const p1Raw = (s.pos1 || s.p1 || p0Raw) as number[];
          const r0Raw = (s.rot0 || s.r0 || [0, 0, 0]) as number[];
          const r1Raw = (s.rot1 || s.r1 || r0Raw) as number[];
          const p0: [number, number, number] = [Number(p0Raw[0] ?? 0), Number(p0Raw[1] ?? 0), Number(p0Raw[2] ?? 0)];
          const p1: [number, number, number] = [Number(p1Raw[0] ?? 0), Number(p1Raw[1] ?? 0), Number(p1Raw[2] ?? 0)];
          const r0: [number, number, number] = [Number(r0Raw[0] ?? 0), Number(r0Raw[1] ?? 0), Number(r0Raw[2] ?? 0)];
          const r1: [number, number, number] = [Number(r1Raw[0] ?? 0), Number(r1Raw[1] ?? 0), Number(r1Raw[2] ?? 0)];
          return {
            t0: Number(s.t0 ?? 0),
            t1: Number(s.t1 ?? 1),
            p0,
            p1,
            r0,
            r1,
            easing: String(s.ease || s.easing || 'smootherstep'),
          };
        })
        .sort((a, b) => a.t0 - b.t0);

      const exRaw = cfg.explode_vec;
      const explodeVec: [number, number, number] | null = Array.isArray(exRaw)
        ? [Number(exRaw[0] ?? 0), Number(exRaw[1] ?? 0), Number(exRaw[2] ?? 0)]
        : null;

      this.joints.set(name, {
        name,
        parent: cfg.parent ? String(cfg.parent) : null,
        type: String(cfg.type || 'hinge').toLowerCase(),
        axis: (cfg.axis as [number, number, number] | string) || [1, 0, 0],
        explodeVec,
        basePos: segments.length > 0 ? ([...segments[0].p0] as [number, number, number]) : [0, 0, 0],
        baseRot: segments.length > 0 ? ([...segments[0].r0] as [number, number, number]) : [0, 0, 0],
        segments,
      });
    }
  }

  evaluateJoint(name: string, tVal: number): JointEvalResult {
    let res = this.lastEval.get(name);
    if (!res) {
      res = { pos: [0, 0, 0], rotDeg: [0, 0, 0], moving: false };
      this.lastEval.set(name, res);
    }
    const j = this.joints.get(name);
    if (!j || j.segments.length === 0) {
      res.pos[0] = 0;
      res.pos[1] = 0;
      res.pos[2] = 0;
      res.rotDeg[0] = 0;
      res.rotDeg[1] = 0;
      res.rotDeg[2] = 0;
      res.moving = false;
      return res;
    }
    const t = clamp01(tVal);
    const segs = j.segments;
    let moving = false;

    if (t <= segs[0].t0) {
      const p0 = segs[0].p0;
      const r0 = segs[0].r0;
      res.pos[0] = p0[0];
      res.pos[1] = p0[1];
      res.pos[2] = p0[2];
      res.rotDeg[0] = r0[0];
      res.rotDeg[1] = r0[1];
      res.rotDeg[2] = r0[2];
    } else {
      let matched = false;
      for (let i = 0; i < segs.length; i++) {
        const seg = segs[i];
        if (t <= seg.t1 || i === segs.length - 1) {
          matched = true;
          const dtSeg = seg.t1 - seg.t0;
          const p0 = seg.p0;
          const p1 = seg.p1;
          const r0 = seg.r0;
          const r1 = seg.r1;
          if (dtSeg <= 1e-12) {
            res.pos[0] = p1[0];
            res.pos[1] = p1[1];
            res.pos[2] = p1[2];
            res.rotDeg[0] = r1[0];
            res.rotDeg[1] = r1[1];
            res.rotDeg[2] = r1[2];
          } else {
            const rawU = clamp01((t - seg.t0) / dtSeg);
            const f = applyEasing(rawU, seg.easing);
            res.pos[0] = p0[0] + (p1[0] - p0[0]) * f;
            res.pos[1] = p0[1] + (p1[1] - p0[1]) * f;
            res.pos[2] = p0[2] + (p1[2] - p0[2]) * f;
            res.rotDeg[0] = r0[0] + (r1[0] - r0[0]) * f;
            res.rotDeg[1] = r0[1] + (r1[1] - r0[1]) * f;
            res.rotDeg[2] = r0[2] + (r1[2] - r0[2]) * f;
            const changed =
              Math.abs(p1[0] - p0[0]) + Math.abs(p1[1] - p0[1]) + Math.abs(p1[2] - p0[2]) > 1e-4 ||
              Math.abs(r1[0] - r0[0]) + Math.abs(r1[1] - r0[1]) + Math.abs(r1[2] - r0[2]) > 1e-2;
            if (changed && t > 0.001 && t < 0.999) moving = true;
          }
          break;
        }
      }
      if (!matched) {
        const last = segs[segs.length - 1];
        res.pos[0] = last.p1[0];
        res.pos[1] = last.p1[1];
        res.pos[2] = last.p1[2];
        res.rotDeg[0] = last.r1[0];
        res.rotDeg[1] = last.r1[1];
        res.rotDeg[2] = last.r1[2];
      }
    }
    res.moving = moving;
    return res;
  }

  getStageAt(t: number): StageDef {
    if (t <= 0.005) return this.stages[0];
    if (t >= 0.995) return this.stages[this.stages.length - 1];
    let best = this.stages[0];
    let bestD = Infinity;
    for (const st of this.stages) {
      const d = Math.abs(st.t - t);
      if (d < bestD) {
        bestD = d;
        best = st;
      }
    }
    return best;
  }
}
