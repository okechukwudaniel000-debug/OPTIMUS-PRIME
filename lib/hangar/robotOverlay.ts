import * as THREE from 'three';
import { KinematicsEngineCore, applyEasing, clamp01 } from '@/lib/kinematics';

export interface JointGizmoEntry {
  name: string;
  group: THREE.Group;
  coreMat: THREE.MeshBasicMaterial;
  haloMat: THREE.MeshBasicMaterial;
  activeCol: THREE.Color;
  idleCol: THREE.Color;
}

export interface FootContactEntry {
  joint: THREE.Object3D;
  solePoints: THREE.Vector3[];
}

export interface RobotOverlayState {
  speed: number;
  turnRate: number;
  walkPhase: number;
  walkBlend: number;
  idleTime: number;
  autoWalk: boolean;
  autoWalkTime: number;
  move: string;
  moveTime: number;
  moveBlend: number;
  combatBlend: number;
  blend: number;
  pendingRevert: boolean;
  debugHold: boolean;
  stompShake: number;
  prevShakeY: number;
  activelyMoving: boolean;
  maxFwdSpeed: number;
  maxRevSpeed: number;
  maxTurnRate: number;
  inputs: { fwd: boolean; rev: boolean; left: boolean; right: boolean };
}

export interface DriveState {
  x: number;
  z: number;
  yaw: number;
  speed: number;
  prevSpeed: number;
  steer: number;
  wheelAngle: number;
  suspPitch: number;
  suspRoll: number;
  braking: boolean;
  cruise: boolean;
  cruiseTime: number;
  pendingTransform: boolean;
  debugHold: boolean;
  wheelbase: number;
  trackWidth: number;
  maxSteerRad: number;
  maxFwdSpeed: number;
  maxRevSpeed: number;
  inputs: { fwd: boolean; rev: boolean; left: boolean; right: boolean; brake: boolean };
  wheelBindings: Array<{ name: string; node: THREE.Object3D; localSpinAxis: THREE.Vector3 }>;
  steerBindings: Array<{ name: string; side: 'L' | 'R'; node: THREE.Object3D; localUpAxis: THREE.Vector3 }>;
}

const _qTemp = new THREE.Quaternion();
const _footCorner = new THREE.Vector3();
const _overlayRotPool: Record<string, [number, number, number, number]> = Object.create(null);
const _overlayPosPool: Record<string, [number, number, number, number]> = Object.create(null);
const _overlayRotKeys: string[] = [];
const _overlayPosKeys: string[] = [];

export function extractSoleContactPoints(mesh: THREE.Mesh): THREE.Vector3[] {
  const geo = mesh.geometry;
  if (!geo) return [];
  const posAttr = geo.attributes && geo.attributes.position;
  if (!posAttr || posAttr.count === 0) {
    if (!geo.boundingBox) geo.computeBoundingBox();
    const bb = geo.boundingBox;
    if (!bb) return [];
    return [
      new THREE.Vector3(bb.min.x, bb.min.y, bb.min.z),
      new THREE.Vector3(bb.max.x, bb.min.y, bb.min.z),
      new THREE.Vector3(bb.min.x, bb.min.y, bb.max.z),
      new THREE.Vector3(bb.max.x, bb.min.y, bb.max.z),
    ];
  }
  const dirs: Array<[number, number, number]> = [
    [0.0, -1.0, 0.0],
    [-1.0, -4.0, -1.0],
    [1.0, -4.0, -1.0],
    [-1.0, -4.0, 1.0],
    [1.0, -4.0, 1.0],
    [0.0, -3.0, 1.0],
    [0.0, -3.0, -1.0],
    [-1.0, -3.0, 0.0],
    [1.0, -3.0, 0.0],
  ];
  const bestScore = new Float64Array(dirs.length).fill(-Infinity);
  const bestIdx = new Int32Array(dirs.length).fill(0);
  for (let i = 0; i < posAttr.count; i++) {
    const vx = posAttr.getX(i);
    const vy = posAttr.getY(i);
    const vz = posAttr.getZ(i);
    for (let d = 0; d < dirs.length; d++) {
      const s = vx * dirs[d][0] + vy * dirs[d][1] + vz * dirs[d][2];
      if (s > bestScore[d]) {
        bestScore[d] = s;
        bestIdx[d] = i;
      }
    }
  }
  const pts: THREE.Vector3[] = [];
  const seen = new Set<string>();
  for (let d = 0; d < bestIdx.length; d++) {
    const idx = bestIdx[d];
    const key = `${posAttr.getX(idx).toFixed(4)}_${posAttr.getY(idx).toFixed(4)}_${posAttr.getZ(idx).toFixed(4)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    pts.push(new THREE.Vector3(posAttr.getX(idx), posAttr.getY(idx), posAttr.getZ(idx)));
  }
  return pts;
}

export function applyDrivingWheelOverlays(
  t: number,
  drive: DriveState,
  jointNodes: Map<string, THREE.Object3D>
) {
  const steerFactor = t <= 0.001 ? 1.0 : Math.max(0, 1.0 - t * 25.0);
  const effSteer = drive.steer * steerFactor;

  if (Math.abs(effSteer) > 1e-5 && drive.steerBindings.length > 0) {
    const tanS = Math.tan(Math.abs(effSteer));
    const L = drive.wheelbase;
    const W = drive.trackWidth;
    const innerAng = Math.atan((L * tanS) / Math.max(0.5, L - 0.5 * W * tanS));
    const outerAng = Math.atan((L * tanS) / (L + 0.5 * W * tanS));
    const sign = effSteer >= 0 ? 1 : -1;

    for (const sb of drive.steerBindings) {
      const isInner = (sign > 0 && sb.side === 'L') || (sign < 0 && sb.side === 'R');
      const wheelSteer = sign * (isInner ? innerAng : outerAng);
      _qTemp.setFromAxisAngle(sb.localUpAxis, wheelSteer);
      sb.node.quaternion.multiply(_qTemp);
    }
  }

  if (Math.abs(drive.wheelAngle) > 1e-6 && drive.wheelBindings.length > 0) {
    for (const wb of drive.wheelBindings) {
      _qTemp.setFromAxisAngle(wb.localSpinAxis, drive.wheelAngle);
      wb.node.quaternion.multiply(_qTemp);
    }
  }

  if (t <= 0.001 && (Math.abs(drive.suspPitch) > 1e-4 || Math.abs(drive.suspRoll) > 1e-4)) {
    const torso = jointNodes.get('JNT_TORSO_UPPER');
    if (torso) {
      torso.rotation.x += drive.suspPitch;
      torso.rotation.z += drive.suspRoll;
    }
  }
}

export function applyRobotActionOverlays(
  t: number,
  explodeEase: number,
  robot: RobotOverlayState,
  jointNodes: Map<string, THREE.Object3D>,
  vehicleRig: THREE.Group,
  footContactMeshes: FootContactEntry[]
) {
  if (t < 0.999 || robot.blend <= 1e-4) return;
  const b = robot.blend;
  let modified = false;

  for (let i = 0; i < _overlayRotKeys.length; i++) {
    const a = _overlayRotPool[_overlayRotKeys[i]];
    a[0] = 0;
    a[1] = 0;
    a[2] = 0;
    a[3] = 0;
  }
  _overlayRotKeys.length = 0;
  for (let i = 0; i < _overlayPosKeys.length; i++) {
    const a = _overlayPosPool[_overlayPosKeys[i]];
    a[0] = 0;
    a[1] = 0;
    a[2] = 0;
    a[3] = 0;
  }
  _overlayPosKeys.length = 0;

  const rotD = _overlayRotPool;
  const posD = _overlayPosPool;
  const accRot = (name: string, rx = 0, ry = 0, rz = 0, w = 1.0) => {
    if (Math.abs(w) < 1e-5) return;
    let a = rotD[name];
    if (!a) {
      a = [0, 0, 0, 0];
      rotD[name] = a;
    }
    if (a[3] === 0) {
      a[3] = 1;
      _overlayRotKeys.push(name);
    }
    a[0] += rx * w;
    a[1] += ry * w;
    a[2] += rz * w;
  };
  const accPos = (name: string, dx = 0, dy = 0, dz = 0, w = 1.0) => {
    if (Math.abs(w) < 1e-5) return;
    let a = posD[name];
    if (!a) {
      a = [0, 0, 0, 0];
      posD[name] = a;
    }
    if (a[3] === 0) {
      a[3] = 1;
      _overlayPosKeys.push(name);
    }
    a[0] += dx * w;
    a[1] += dy * w;
    a[2] += dz * w;
  };

  const idleAmt =
    b * Math.max(0, 1.0 - robot.walkBlend * 0.85) * (robot.move === 'idle' ? 1.0 : 0.18);
  if (idleAmt > 1e-4 && (!robot.debugHold || robot.idleTime > 1e-4)) {
    const tIdle = robot.idleTime;
    const breath = Math.sin(tIdle * 1.48);
    const breathUp = 0.5 + 0.5 * breath;
    const shLag = 0.5 + 0.5 * Math.sin(tIdle * 1.48 - 0.38);
    const elbLag = 0.5 + 0.5 * Math.sin(tIdle * 1.48 - 0.72);
    const weightShift = Math.sin(tIdle * 0.52) * 0.55;
    const scanYaw = Math.tanh(2.4 * Math.sin(tIdle * 0.28)) * 8.2;
    const scanPitch = Math.sin(tIdle * 0.56 + 0.6) * 1.1;
    const fingerFlex = Math.sin(tIdle * 0.95) * 2.4;

    accRot('JNT_SPINE_BASE', 0.25 * (1.0 - breathUp), weightShift * 0.5, weightShift, idleAmt);
    accRot('JNT_TORSO_UPPER', -0.65 * breathUp, 0, 0, idleAmt);
    accRot('JNT_SHOULDER_L', -0.5 * shLag, 0, 0.75 * shLag + 0.25 * weightShift, idleAmt);
    accRot('JNT_SHOULDER_R', -0.5 * shLag, 0, -0.75 * shLag + 0.25 * weightShift, idleAmt);
    accRot('JNT_ELBOW_L', -1.1 * elbLag, 0, 0, idleAmt);
    accRot('JNT_ELBOW_R', -1.1 * elbLag, 0, 0, idleAmt);
    accRot('JNT_FINGERS_L', 0, 0, -4.0 - fingerFlex, idleAmt);
    accRot('JNT_FINGERS_R', 0, 0, 4.0 + fingerFlex, idleAmt);
    accRot('JNT_HEAD', breath * 0.55 + scanPitch, scanYaw, -weightShift * 0.6, idleAmt);
    modified = true;
  }

  const wb = b * robot.walkBlend;
  if (wb > 1e-4) {
    const ph = robot.walkPhase;
    const speedNorm = Math.min(1.0, Math.abs(robot.speed) / robot.maxFwdSpeed);
    const dirSign = robot.speed >= -0.05 ? 1.0 : -1.0;
    const turnNorm = THREE.MathUtils.clamp(robot.turnRate / robot.maxTurnRate, -1.0, 1.0);
    const turnOnly = Math.max(speedNorm, Math.min(0.65, Math.abs(turnNorm)));
    const strideGain = Math.max(0.32, turnOnly);

    const evalLeg = (phase: number) => {
      const s = Math.sin(phase) * dirSign;
      const c = Math.cos(phase);
      const hip =
        (-Math.pow(Math.max(0, s), 0.9) * 16.2 + Math.pow(Math.max(0, -s), 1.05) * 12.0) *
        strideGain;
      const swingKnee = Math.pow(Math.max(0, c), 1.3) * 21.5;
      const stanceLoad = Math.max(0, -c) * Math.max(0, (s + 0.25) / 1.25) * 11.0;
      const knee = Math.min(24.0, (swingKnee + stanceLoad) * strideGain);
      const heelPitch = Math.max(0, (s - 0.35) / 0.65) * Math.max(0, c + 0.25) * 2.8 * strideGain;
      const pushOff = Math.pow(Math.max(0, (-s - 0.25) / 0.75), 1.2) * 3.8 * strideGain;
      const ankle = THREE.MathUtils.clamp(-(hip + knee) * 0.94 - heelPitch + pushOff, -18.0, 4.5);
      const toe = Math.pow(Math.max(0, -s), 1.25) * 9.5 * strideGain;
      return { hip, knee, ankle, toe };
    };

    const legL = evalLeg(ph);
    const legR = evalLeg(ph + Math.PI);
    const sinL = Math.sin(ph);
    const cosL = Math.cos(ph);

    const swayRoll = cosL * 1.65 * strideGain;
    const hipShiftL = 1.5 * strideGain;
    const hipShiftR = -1.5 * strideGain;

    accRot('JNT_HIP_L', legL.hip, 0, hipShiftL, wb);
    accRot('JNT_HIP_R', legR.hip, 0, hipShiftR, wb);
    accRot('JNT_KNEE_L', legL.knee, 0, 0, wb);
    accRot('JNT_KNEE_R', legR.knee, 0, 0, wb);
    accRot('JNT_ANKLE_L', legL.ankle, 0, -hipShiftL, wb);
    accRot('JNT_ANKLE_R', legR.ankle, 0, -hipShiftR, wb);
    accRot('JNT_FOOT_TOE_L', legL.toe, 0, 0, wb);
    accRot('JNT_FOOT_TOE_R', legR.toe, 0, 0, wb);

    const stepImpact = Math.pow(Math.abs(Math.sin(ph - 0.18)), 6.0) * strideGain;
    const turnLead = turnNorm * 5.2;
    const turnBank = -turnNorm * 1.4 * Math.max(0.35, speedNorm);

    accRot(
      'JNT_SPINE_BASE',
      -1.2 * strideGain - 1.1 * stepImpact,
      -sinL * 7.8 * strideGain + turnLead,
      THREE.MathUtils.clamp(swayRoll + turnBank, -2.2, 2.2),
      wb
    );
    accRot(
      'JNT_HEAD',
      1.2 * strideGain + 0.9 * stepImpact,
      sinL * 6.5 * strideGain + turnNorm * 8.5,
      -swayRoll * 0.45,
      wb
    );

    const armL = Math.sin(ph - 0.12) * dirSign;
    const armR = Math.sin(ph + Math.PI - 0.12) * dirSign;
    const elbLagL = Math.sin(ph - 0.52) * dirSign;
    const elbLagR = Math.sin(ph + Math.PI - 0.52) * dirSign;

    accRot('JNT_SHOULDER_L', armL * 18.5 * strideGain + 1.2 * stepImpact, 0, 3.8 * strideGain, wb);
    accRot('JNT_SHOULDER_R', armR * 18.5 * strideGain + 1.2 * stepImpact, 0, -3.8 * strideGain, wb);
    accRot(
      'JNT_ELBOW_L',
      (-12.5 - Math.max(0, -elbLagL) * 16.5) * strideGain - 2.0 * stepImpact,
      0,
      0,
      wb
    );
    accRot(
      'JNT_ELBOW_R',
      (-12.5 - Math.max(0, -elbLagR) * 16.5) * strideGain - 2.0 * stepImpact,
      0,
      0,
      wb
    );
    accRot('JNT_FINGERS_L', 0, 0, -16.0 * strideGain, wb);
    accRot('JNT_FINGERS_R', 0, 0, 16.0 * strideGain, wb);
    modified = true;
  }

  if (modified) {
    for (const sfx of ['L', 'R'] as const) {
      if (rotD[`JNT_HIP_${sfx}`]) {
        rotD[`JNT_HIP_${sfx}`][0] = THREE.MathUtils.clamp(rotD[`JNT_HIP_${sfx}`][0], -17.5, 12.5);
      }
      if (rotD[`JNT_KNEE_${sfx}`]) {
        rotD[`JNT_KNEE_${sfx}`][0] = THREE.MathUtils.clamp(rotD[`JNT_KNEE_${sfx}`][0], 0.0, 24.5);
      }
      if (rotD[`JNT_ANKLE_${sfx}`]) {
        rotD[`JNT_ANKLE_${sfx}`][0] = THREE.MathUtils.clamp(rotD[`JNT_ANKLE_${sfx}`][0], -18.0, 4.5);
      }
      if (rotD[`JNT_ELBOW_${sfx}`]) {
        rotD[`JNT_ELBOW_${sfx}`][0] = THREE.MathUtils.clamp(rotD[`JNT_ELBOW_${sfx}`][0], -86.0, 0.0);
      }
    }
    if (rotD.JNT_SPINE_BASE) {
      rotD.JNT_SPINE_BASE[0] = THREE.MathUtils.clamp(rotD.JNT_SPINE_BASE[0], -5.0, 0.0);
      rotD.JNT_SPINE_BASE[1] = THREE.MathUtils.clamp(rotD.JNT_SPINE_BASE[1], -14.0, 14.0);
      rotD.JNT_SPINE_BASE[2] = THREE.MathUtils.clamp(rotD.JNT_SPINE_BASE[2], -2.6, 2.6);
    }

    const hipL = rotD.JNT_HIP_L ? rotD.JNT_HIP_L[0] : 0;
    const hipR = rotD.JNT_HIP_R ? rotD.JNT_HIP_R[0] : 0;
    const kneeL = rotD.JNT_KNEE_L ? rotD.JNT_KNEE_L[0] : 0;
    const kneeR = rotD.JNT_KNEE_R ? rotD.JNT_KNEE_R[0] : 0;
    const waistTwist =
      Math.abs(rotD.JNT_SPINE_BASE ? rotD.JNT_SPINE_BASE[1] : 0) +
      Math.abs(rotD.JNT_LOWER_YAW ? rotD.JNT_LOWER_YAW[1] : 0);

    const kneePairs: Array<[string, number]> = [
      ['L', kneeL],
      ['R', kneeR],
    ];
    for (const [sfx, kn] of kneePairs) {
      const knEx = Math.max(0, kn - 7.0);
      if (knEx > 0) {
        const u = clamp01(knEx / 17.0);
        accPos(`JNT_FUEL_TANK_${sfx}`, 0, 0.25 * u, 0, 1.0);
        if (kn > 17.0) {
          const u2 = clamp01((kn - 17.0) / 8.0);
          accRot(`JNT_FUEL_TANK_${sfx}`, -20.0 * u2, 0, 0, 1.0);
        }
      }
    }

    const maxHipFwd = Math.max(Math.max(0, -hipL), Math.max(0, -hipR));
    const maxHipBack = Math.max(Math.max(0, hipL), Math.max(0, hipR));
    const hipTriples: Array<[string, number, number]> = [
      ['L', hipL, 1.0],
      ['R', hipR, -1.0],
    ];
    for (const [sfx, hp, sgn] of hipTriples) {
      const hipRz = Math.abs(rotD[`JNT_HIP_${sfx}`] ? rotD[`JNT_HIP_${sfx}`][2] : 0);
      const fwd = Math.max(0, -hp);
      const skRx = -Math.min(36.0, fwd * 1.75 + waistTwist * 1.05 + hipRz * 1.5);
      const skRy = sgn * Math.min(18.0, fwd * 0.65 + waistTwist * 0.6 + hipRz * 0.9);
      if (Math.abs(skRx) > 0.01 || Math.abs(skRy) > 0.01) {
        accRot(`JNT_BUMPER_${sfx}`, skRx, skRy, 0, 1.0);
      }
      const wingRy = -sgn * Math.min(28.0, fwd * 1.25 + hipRz * 1.8 + waistTwist * 0.6);
      if (Math.abs(wingRy) > 0.01) {
        accRot(`JNT_BUMPER_WING_${sfx}`, 0, wingRy, 0, 1.0);
      }
    }

    const spRoll = Math.abs(rotD.JNT_SPINE_BASE ? rotD.JNT_SPINE_BASE[2] : 0);
    const waistNeed = Math.max(
      clamp01((maxHipFwd - 4.0) / 14.0),
      clamp01((maxHipBack - 9.0) / 8.0),
      clamp01(waistTwist / 14.0),
      clamp01((spRoll - 0.8) / 2.0)
    );
    if (waistNeed > 1e-4) {
      accPos('JNT_SPINE_TELE', 0, 0.14 * waistNeed, 0, 1.0);
      accPos('JNT_GRILLE_CARRIAGE', 0, 0, 0.16 * waistNeed, 1.0);
    }

    const shPairs: Array<[string, number]> = [
      ['L', 1.0],
      ['R', -1.0],
    ];
    for (const [sfx, sgn] of shPairs) {
      const sh = rotD[`JNT_SHOULDER_${sfx}`];
      if (sh) {
        const shNeed = Math.max(
          clamp01((-sh[0] - 54.0) / 30.0),
          clamp01((Math.abs(sh[2]) - 8.0) / 18.0),
          clamp01((sh[0] - 2.0) / 14.0)
        );
        if (shNeed > 1e-4) {
          accPos(`JNT_SHOULDER_MOUNT_${sfx}`, sgn * 0.13 * shNeed, 0, 0, 1.0);
        }
      }
    }

    const D2R = Math.PI / 180;
    for (let i = 0; i < _overlayPosKeys.length; i++) {
      const name = _overlayPosKeys[i];
      const p = posD[name];
      const node = jointNodes.get(name);
      if (node) {
        node.position.x += p[0];
        node.position.y += p[1];
        node.position.z += p[2];
      }
    }
    for (let i = 0; i < _overlayRotKeys.length; i++) {
      const name = _overlayRotKeys[i];
      const r = rotD[name];
      const node = jointNodes.get(name);
      if (node) {
        node.rotation.x += r[0] * D2R;
        node.rotation.y += r[1] * D2R;
        node.rotation.z += r[2] * D2R;
      }
    }

    if (explodeEase < 0.001) {
      const rootNode = jointNodes.get('JNT_ROOT');
      if (rootNode && footContactMeshes.length > 0) {
        vehicleRig.updateMatrixWorld(true);
        let minY = Infinity;
        for (let m = 0; m < footContactMeshes.length; m++) {
          const entry = footContactMeshes[m];
          const mat = entry.joint.matrixWorld;
          const pts = entry.solePoints;
          for (let i = 0; i < pts.length; i++) {
            _footCorner.copy(pts[i]).applyMatrix4(mat);
            if (_footCorner.y < minY) minY = _footCorner.y;
          }
        }
        if (Number.isFinite(minY) && Math.abs(minY) > 1e-5) {
          rootNode.position.y -= minY;
        }
      }
    }
  }
}

export function parseAxisVec(axis: [number, number, number] | string | undefined): THREE.Vector3 {
  if (Array.isArray(axis) && axis.length === 3) {
    const v = new THREE.Vector3(axis[0], axis[1], axis[2]);
    return v.lengthSq() > 1e-6 ? v.normalize() : new THREE.Vector3(1, 0, 0);
  }
  const s = String(axis || 'X').toUpperCase();
  if (s.includes('Y')) return new THREE.Vector3(0, 1, 0);
  if (s.includes('Z')) return new THREE.Vector3(0, 0, 1);
  return new THREE.Vector3(1, 0, 0);
}

export function buildJointGizmos(
  kinematics: KinematicsEngineCore,
  jointNodes: Map<string, THREE.Object3D>,
  jointGizmos: JointGizmoEntry[]
) {
  for (const g of jointGizmos) {
    if (g.group.parent) g.group.parent.remove(g.group);
  }
  jointGizmos.length = 0;

  const yUp = new THREE.Vector3(0, 1, 0);

  for (const [name, node] of jointNodes.entries()) {
    if (name === 'JNT_ROOT') continue;
    const j = kinematics.joints.get(name);
    if (!j) continue;

    const grp = new THREE.Group();
    grp.name = `GIZMO_${name}`;
    grp.visible = false;
    grp.userData.isHelper = true;

    const activeCol = 0xc22525;
    const idleCol =
      j.type === 'telescopic' ? 0xd97706 : j.type === 'slider' ? 0x0b7285 : 0x1d4b8a;

    const coreMat = new THREE.MeshBasicMaterial({
      color: idleCol,
      transparent: true,
      opacity: 0.92,
      depthTest: false,
    });
    const haloMat = new THREE.MeshBasicMaterial({
      color: idleCol,
      transparent: true,
      opacity: 0.36,
      depthTest: false,
      side: THREE.DoubleSide,
    });

    const e0Pos = kinematics.evaluateJoint(name, 0.0).pos.slice();
    const e1 = kinematics.evaluateJoint(name, 1.0);
    const dPos = new THREE.Vector3(
      e1.pos[0] - e0Pos[0],
      e1.pos[1] - e0Pos[1],
      e1.pos[2] - e0Pos[2]
    );
    const dLen = dPos.length();
    const axisVec = parseAxisVec(j.axis);
    const alignQuat = new THREE.Quaternion().setFromUnitVectors(yUp, axisVec);

    const lname = name.toLowerCase();
    const isSmall =
      lname.includes('finger') ||
      lname.includes('thumb') ||
      lname.includes('hand') ||
      lname.includes('cuff') ||
      lname.includes('wing') ||
      lname.includes('guard') ||
      lname.includes('heel') ||
      lname.includes('toe') ||
      lname.includes('fifth') ||
      lname.includes('steer');
    const gScale = isSmall ? 0.52 : 1.0;

    const pivotSphere = new THREE.Mesh(
      new THREE.SphereGeometry(0.062 * gScale, 12, 10),
      coreMat
    );
    pivotSphere.renderOrder = 20;
    pivotSphere.userData.isHelper = true;
    grp.add(pivotSphere);

    if (j.type === 'turntable') {
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(0.58 * gScale, 0.026 * gScale, 10, 42),
        coreMat
      );
      ring.quaternion
        .copy(alignQuat)
        .multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0)));
      ring.renderOrder = 20;
      ring.userData.isHelper = true;
      grp.add(ring);
    } else if (j.type === 'telescopic' || j.type === 'slider') {
      const travelDir = dLen > 0.02 ? dPos.clone().normalize() : axisVec;
      const travelLen = Math.min(1.05, Math.max(dLen, 0.38 * gScale));
      const qTravel = new THREE.Quaternion().setFromUnitVectors(yUp, travelDir);

      const rod = new THREE.Mesh(
        new THREE.CylinderGeometry(0.024 * gScale, 0.024 * gScale, travelLen, 10),
        coreMat
      );
      rod.quaternion.copy(qTravel);
      rod.position.copy(travelDir).multiplyScalar(-travelLen * 0.5);
      rod.renderOrder = 20;
      rod.userData.isHelper = true;
      grp.add(rod);

      const sleeve = new THREE.Mesh(
        new THREE.CylinderGeometry(0.056 * gScale, 0.056 * gScale, travelLen * 0.65, 12, 1, true),
        haloMat
      );
      sleeve.quaternion.copy(qTravel);
      sleeve.position.copy(travelDir).multiplyScalar(-travelLen * 0.32);
      sleeve.renderOrder = 19;
      sleeve.userData.isHelper = true;
      grp.add(sleeve);

      const cone = new THREE.Mesh(
        new THREE.ConeGeometry(0.066 * gScale, 0.15 * gScale, 12),
        coreMat
      );
      cone.quaternion.copy(qTravel);
      cone.position.copy(travelDir).multiplyScalar(0.1 * gScale);
      cone.renderOrder = 21;
      cone.userData.isHelper = true;
      grp.add(cone);
    } else {
      const pinLen = 0.54 * gScale;
      const pin = new THREE.Mesh(
        new THREE.CylinderGeometry(0.025 * gScale, 0.025 * gScale, pinLen, 12),
        coreMat
      );
      pin.quaternion.copy(alignQuat);
      pin.renderOrder = 20;
      pin.userData.isHelper = true;
      grp.add(pin);

      for (const s of [-pinLen * 0.5, pinLen * 0.5]) {
        const cap = new THREE.Mesh(
          new THREE.CylinderGeometry(0.05 * gScale, 0.05 * gScale, 0.03 * gScale, 12),
          haloMat
        );
        cap.quaternion.copy(alignQuat);
        cap.position.copy(axisVec).multiplyScalar(s);
        cap.renderOrder = 19;
        cap.userData.isHelper = true;
        grp.add(cap);
      }

      const arcRing = new THREE.Mesh(
        new THREE.TorusGeometry(0.23 * gScale, 0.016 * gScale, 8, 28, Math.PI * 1.35),
        haloMat
      );
      arcRing.quaternion
        .copy(alignQuat)
        .multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0)));
      arcRing.renderOrder = 19;
      arcRing.userData.isHelper = true;
      grp.add(arcRing);
    }

    node.add(grp);
    jointGizmos.push({
      name,
      group: grp,
      coreMat,
      haloMat,
      activeCol: new THREE.Color(activeCol),
      idleCol: new THREE.Color(idleCol),
    });
  }
}

export { applyEasing };
