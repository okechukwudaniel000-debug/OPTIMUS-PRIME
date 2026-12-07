import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  KinematicsEngineCore,
  applyEasing,
  clamp01,
  classifyMaterialPalette,
  computeAutoDistScale,
  computeAutoTargetY,
} from './kinematics';
import { assembleModelChunks, ModelChunkManifest } from './hangar/loadModel';

test('clamp01 and applyEasing behave deterministically at boundaries and midpoints', () => {
  assert.equal(clamp01(-0.5), 0);
  assert.equal(clamp01(1.5), 1);
  assert.equal(clamp01(0.42), 0.42);

  assert.equal(applyEasing(0, 'smootherstep'), 0);
  assert.equal(applyEasing(1, 'smootherstep'), 1);
  assert.equal(applyEasing(0.5, 'smootherstep'), 0.5);
  assert.equal(applyEasing(0.5, 'cubic'), 0.5);
  assert.equal(applyEasing(0.25, 'linear'), 0.25);
});

test('KinematicsEngineCore loads full 97-joint spec and evaluates vehicle/mid/robot poses', () => {
  const specPath = path.resolve(process.cwd(), 'public/scripts/sentinel_01/kinematics_spec.json');
  const rawSpec = JSON.parse(fs.readFileSync(specPath, 'utf-8'));

  const engine = new KinematicsEngineCore();
  engine.loadSpec(rawSpec);

  assert.equal(engine.joints.size, 97);
  assert.equal(engine.stages.length, 8);
  assert.equal(engine.wheelRadius, 0.64);
  assert.equal(engine.getStageAt(0).code, '01');
  assert.equal(engine.getStageAt(1).code, '08');
  assert.equal(engine.getStageAt(0.45).code, '04');

  const headTruck = engine.evaluateJoint('JNT_ROOT', 0);
  const truckPos = [...headTruck.pos];
  const truckRot = [...headTruck.rotDeg];
  assert.equal(headTruck.moving, false);

  const headRobot = engine.evaluateJoint('JNT_ROOT', 1);
  assert.equal(headRobot.moving, false);
  assert.ok(
    truckPos[1] !== headRobot.pos[1] ||
      truckRot[0] !== headRobot.rotDeg[0] ||
      engine.evaluateJoint('JNT_SPINE_BASE', 1).pos[1] !== 0
  );

  const chestMid = engine.evaluateJoint('JNT_CHEST_PANEL_L', 0.5);
  assert.equal(chestMid.pos.length, 3);
  assert.equal(chestMid.rotDeg.length, 3);
});

test('auto camera target height and material palette classification match reference rules', () => {
  assert.ok(Math.abs(computeAutoTargetY(0) - 1.75) < 1e-6);
  assert.ok(Math.abs(computeAutoTargetY(1) - 4.15) < 1e-6);
  assert.ok(Math.abs(computeAutoDistScale(0) - 1.0) < 1e-6);
  assert.ok(Math.abs(computeAutoDistScale(1) - 1.22) < 1e-6);

  assert.equal(classifyMaterialPalette('Autobot_Crimson_Paint'), 'crimson');
  assert.equal(classifyMaterialPalette('Cobalt_Armor'), 'cobalt');
  assert.equal(classifyMaterialPalette('Optic_Cyan'), 'cyan');
  assert.equal(classifyMaterialPalette('Amber_Marker'), 'amber');
  assert.equal(classifyMaterialPalette('Chrome_Exhaust'), 'silver');
  assert.equal(classifyMaterialPalette('Dark_Steel_Frame'), 'steel');
});

test('chunked GLB manifest stays well below Cloud Run payload cap and reassembles bit-exact', () => {
  const modelDir = path.resolve(process.cwd(), 'public/model/sentinel_01');
  const manifest = JSON.parse(
    fs.readFileSync(path.join(modelDir, 'manifest.json'), 'utf-8')
  ) as ModelChunkManifest;

  assert.ok(manifest.parts.length >= 2);
  const chunks = manifest.parts.map((part) => {
    const fileBuf = fs.readFileSync(path.join(modelDir, part.name));
    assert.equal(fileBuf.byteLength, part.bytes);
    assert.ok(fileBuf.byteLength <= 8_000_000, `Chunk ${part.name} exceeds 8MB cap`);
    return new Uint8Array(fileBuf);
  });

  const combined = assembleModelChunks(chunks, manifest.totalBytes);
  assert.equal(combined.byteLength, manifest.totalBytes);
  if (manifest.sha256) {
    const hash = crypto.createHash('sha256').update(Buffer.from(combined)).digest('hex');
    assert.equal(hash, manifest.sha256);
  }
});
