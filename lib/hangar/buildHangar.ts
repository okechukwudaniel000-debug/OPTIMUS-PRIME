import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { HANGAR_CONFIG } from '@/lib/kinematics';
import {
  createContactAOTexture,
  createPhotorealBayDoorPBR,
  createPhotorealFloorPBR,
  createPhotorealWallPBR,
} from './textures';

export interface HangarEnvRefs {
  hangarGroup: THREE.Group;
  floorMesh: THREE.Mesh;
  shadowCatcher: THREE.Mesh;
  contactAOPlane: THREE.Mesh;
  stompWaveMesh: THREE.Mesh;
  stompWaveMat: THREE.MeshBasicMaterial;
  runwayLedMats: THREE.MeshBasicMaterial[];
  doorShutter: THREE.Mesh;
  doorExteriorBackdrop: THREE.Mesh;
  doorSpillLight: THREE.PointLight;
  doorStrobeMatA: THREE.MeshBasicMaterial;
  doorStrobeMatB: THREE.MeshBasicMaterial;
}

export function buildAutobotHangar(scene: THREE.Scene, maxAniso: number): HangarEnvRefs {
  const HALF = HANGAR_CONFIG.HANGAR_HALF;
  const H = HANGAR_CONFIG.HANGAR_H;

  const hangarGroup = new THREE.Group();
  hangarGroup.name = 'STAGE_01_HANGAR';
  scene.add(hangarGroup);

  // 1A. Full Opaque PBR Concrete Floor
  const floorPBR = createPhotorealFloorPBR(maxAniso);
  const floorGeo = new THREE.PlaneGeometry(52, 52);
  floorGeo.rotateX(-Math.PI / 2);
  const floorMat = new THREE.MeshStandardMaterial({
    map: floorPBR.map,
    roughnessMap: floorPBR.roughnessMap,
    normalMap: floorPBR.normalMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    color: 0xffffff,
    roughness: 0.84,
    metalness: 0.08,
    envMapIntensity: 0.3,
  });
  const floorMesh = new THREE.Mesh(floorGeo, floorMat);
  floorMesh.position.set(0, 0.0, 0);
  floorMesh.receiveShadow = true;
  floorMesh.userData.isStage = true;
  hangarGroup.add(floorMesh);

  // 1C. Compact 16x16m Directional Shadow Catcher
  const shadowCatcherGeo = new THREE.PlaneGeometry(16, 16);
  shadowCatcherGeo.rotateX(-Math.PI / 2);
  const shadowCatcher = new THREE.Mesh(
    shadowCatcherGeo,
    new THREE.ShadowMaterial({ opacity: 0.52, depthWrite: false })
  );
  shadowCatcher.position.set(0, 0.002, 0);
  shadowCatcher.receiveShadow = true;
  shadowCatcher.userData.isStage = true;
  hangarGroup.add(shadowCatcher);

  // 1D. Soft Grounded Contact AO Pad
  const contactAOPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(6.8, 6.2),
    new THREE.MeshBasicMaterial({
      map: createContactAOTexture(),
      transparent: true,
      depthWrite: false,
    })
  );
  contactAOPlane.rotation.x = -Math.PI / 2;
  contactAOPlane.position.set(0, 0.004, 0);
  contactAOPlane.userData.isStage = true;
  hangarGroup.add(contactAOPlane);

  // 1E. Stomp Seismic Shockwave Ring
  const stompWaveMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0xf08a24).multiplyScalar(1.8),
    transparent: true,
    opacity: 0.0,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const stompWaveMesh = new THREE.Mesh(new THREE.RingGeometry(0.65, 1.0, 48), stompWaveMat);
  stompWaveMesh.rotation.x = -Math.PI / 2;
  stompWaveMesh.position.set(0, 0.018, 0);
  stompWaveMesh.visible = false;
  hangarGroup.add(stompWaveMesh);

  // 1F. 12 Flush Animated Runway Guide LEDs
  const runwayLedMats: THREE.MeshBasicMaterial[] = [];
  for (let p = 0; p < 4; p++) {
    runwayLedMats.push(
      new THREE.MeshBasicMaterial({ color: new THREE.Color(0xd6f4ff).multiplyScalar(1.4) })
    );
  }
  const runwayHousingMat = new THREE.MeshStandardMaterial({
    color: 0x2c323d,
    roughness: 0.45,
    metalness: 0.82,
  });
  const runwayCoords: Array<[number, number]> = [
    [4.2, -10.5],
    [12.8, -10.5],
    [4.2, -14.5],
    [12.8, -14.5],
    [4.2, -18.5],
    [12.8, -18.5],
    [4.2, -22.5],
    [12.8, -22.5],
    [-5.2, -5.2],
    [5.2, -5.2],
    [-5.2, 5.2],
    [5.2, 5.2],
  ];
  for (let i = 0; i < runwayCoords.length; i++) {
    const [lx, lz] = runwayCoords[i];
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.014, 0.24), runwayHousingMat);
    base.position.set(lx, 0.007, lz);
    hangarGroup.add(base);

    const strip = new THREE.Mesh(new THREE.PlaneGeometry(0.36, 0.12), runwayLedMats[i % 4]);
    strip.rotation.x = -Math.PI / 2;
    strip.position.set(lx, 0.016, lz);
    hangarGroup.add(strip);
  }

  // 2. Symmetrical 52m x 52m Architectural Hangar Walls
  const wallStagePBR = createPhotorealWallPBR(maxAniso, 'stage01');
  const wallBackPBR = createPhotorealWallPBR(maxAniso, 'backwall');
  const wallPlainPBR = createPhotorealWallPBR(maxAniso, 'plain');

  const makeWallMat = (pbr: ReturnType<typeof createPhotorealWallPBR>) =>
    new THREE.MeshStandardMaterial({
      map: pbr.map,
      roughnessMap: pbr.roughnessMap,
      normalMap: pbr.normalMap,
      normalScale: new THREE.Vector2(0.75, 0.75),
      color: 0xffffff,
      roughness: 0.78,
      metalness: 0.12,
      envMapIntensity: 0.34,
    });

  const wallMatStage01 = makeWallMat(wallStagePBR);
  const wallMatBack = makeWallMat(wallBackPBR);
  const wallMatPlain = makeWallMat(wallPlainPBR);

  const beamSteelMat = new THREE.MeshStandardMaterial({
    color: 0x9ca4b2,
    roughness: 0.48,
    metalness: 0.56,
    envMapIntensity: 0.58,
  });
  const darkSteelMat = new THREE.MeshStandardMaterial({
    color: 0x3d4450,
    roughness: 0.42,
    metalness: 0.78,
    envMapIntensity: 0.65,
  });
  const conduitMat = new THREE.MeshStandardMaterial({
    color: 0xb4bcc8,
    roughness: 0.38,
    metalness: 0.65,
    envMapIntensity: 0.62,
  });
  const craneYellowMat = new THREE.MeshStandardMaterial({
    color: 0xd6a018,
    roughness: 0.4,
    metalness: 0.32,
    envMapIntensity: 0.48,
  });
  const ledEmitMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0xffffff).multiplyScalar(2.45),
  });
  const safetyRedMat = new THREE.MeshStandardMaterial({
    color: 0xba2626,
    roughness: 0.32,
    metalness: 0.35,
  });
  const beaconRedMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0xff3326).multiplyScalar(2.6),
  });
  const doorStrobeMatA = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x3a2510) });
  const doorStrobeMatB = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x3a2510) });
  const steelDrumMat = new THREE.MeshStandardMaterial({
    color: 0x9fa8b6,
    roughness: 0.28,
    metalness: 0.85,
    envMapIntensity: 0.78,
  });

  const leftWall = new THREE.Mesh(new THREE.PlaneGeometry(52, H), wallMatStage01);
  leftWall.position.set(-HALF, H * 0.5, 0);
  leftWall.rotation.y = Math.PI / 2;
  leftWall.receiveShadow = true;
  hangarGroup.add(leftWall);

  const backWall = new THREE.Mesh(new THREE.PlaneGeometry(52, H), wallMatBack);
  backWall.position.set(0, H * 0.5, -HALF);
  backWall.receiveShadow = true;
  hangarGroup.add(backWall);

  const rightWall = new THREE.Mesh(new THREE.PlaneGeometry(52, H), wallMatPlain);
  rightWall.position.set(HALF, H * 0.5, 0);
  rightWall.rotation.y = -Math.PI / 2;
  rightWall.receiveShadow = true;
  hangarGroup.add(rightWall);

  const frontWall = new THREE.Mesh(new THREE.PlaneGeometry(52, H), wallMatPlain);
  frontWall.position.set(0, H * 0.5, HALF);
  frontWall.rotation.y = Math.PI;
  frontWall.receiveShadow = true;
  hangarGroup.add(frontWall);

  const ceilingMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(52, 52),
    new THREE.MeshStandardMaterial({
      color: 0x8d95a3,
      roughness: 0.68,
      metalness: 0.38,
      envMapIntensity: 0.32,
    })
  );
  ceilingMesh.position.set(0, H, 0);
  ceilingMesh.rotation.x = Math.PI / 2;
  hangarGroup.add(ceilingMesh);

  // 3. Flanged 3D Steel H-Beam Columns
  const addIBeamColumn = (x: number, z: number, rotY = 0) => {
    const grp = new THREE.Group();
    grp.position.set(x, 0, z);
    grp.rotation.y = rotY;
    const web = new THREE.Mesh(new THREE.BoxGeometry(0.18, H, 0.72), darkSteelMat);
    web.position.y = H * 0.5;
    grp.add(web);
    const f1 = new THREE.Mesh(new THREE.BoxGeometry(0.68, H, 0.14), beamSteelMat);
    f1.position.set(0, H * 0.5, 0.34);
    grp.add(f1);
    const f2 = new THREE.Mesh(new THREE.BoxGeometry(0.68, H, 0.14), beamSteelMat);
    f2.position.set(0, H * 0.5, -0.34);
    grp.add(f2);
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.38, 0.96), darkSteelMat);
    base.position.y = 0.19;
    grp.add(base);
    hangarGroup.add(grp);
  };
  for (const pos of [-18, -9, 0, 9, 18]) {
    addIBeamColumn(-25.55, pos, Math.PI / 2);
    addIBeamColumn(25.55, pos, Math.PI / 2);
    addIBeamColumn(pos, 25.55, 0);
    if (pos < 2 || pos > 15) {
      addIBeamColumn(pos, -25.55, 0);
    }
  }

  const pipeLongGeo = new THREE.CylinderGeometry(0.12, 0.12, 51.0, 10);
  for (const py of [13.5, 14.1]) {
    for (const side of [-1, 1]) {
      const pZ = new THREE.Mesh(pipeLongGeo, conduitMat);
      pZ.rotation.z = Math.PI / 2;
      pZ.position.set(0, py, side * 25.35);
      hangarGroup.add(pZ);

      const pX = new THREE.Mesh(pipeLongGeo, conduitMat);
      pX.rotation.x = Math.PI / 2;
      pX.position.set(side * 25.35, py, 0);
      hangarGroup.add(pX);
    }
  }

  // 4. Interactive Animated Roll-Up Bay Door
  const doorGroup = new THREE.Group();
  doorGroup.position.set(8.5, 0, -25.9);
  hangarGroup.add(doorGroup);

  const doorW = 11.2;
  const doorH = 11.6;

  const doorExteriorBackdrop = new THREE.Mesh(
    new THREE.PlaneGeometry(doorW - 0.15, doorH - 0.1),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(0xe8f1fa).multiplyScalar(1.38) })
  );
  doorExteriorBackdrop.position.set(0, doorH * 0.5, 0.02);
  doorGroup.add(doorExteriorBackdrop);

  const doorExteriorFloor = new THREE.Mesh(
    new THREE.PlaneGeometry(doorW - 0.2, 2.2),
    new THREE.MeshBasicMaterial({ color: 0x98a2b0 })
  );
  doorExteriorFloor.position.set(0, 1.1, 0.03);
  doorGroup.add(doorExteriorFloor);

  const doorPBR = createPhotorealBayDoorPBR(maxAniso);
  const doorShutterGeo = new THREE.PlaneGeometry(doorW, doorH);
  doorShutterGeo.translate(0, -doorH * 0.5, 0);
  const doorShutter = new THREE.Mesh(
    doorShutterGeo,
    new THREE.MeshStandardMaterial({
      map: doorPBR.map,
      normalMap: doorPBR.normalMap,
      normalScale: new THREE.Vector2(1.1, 1.1),
      color: 0xffffff,
      roughness: 0.44,
      metalness: 0.58,
      envMapIntensity: 0.62,
    })
  );
  doorShutter.position.set(0, doorH, 0.1);
  doorShutter.name = 'INTERACTIVE_BAY_DOOR';
  doorGroup.add(doorShutter);

  const doorSpillLight = new THREE.PointLight(0xe8f4ff, 0, 28, 1.4);
  doorSpillLight.position.set(0, 5.5, 2.2);
  doorGroup.add(doorSpillLight);

  const jambGeo = new THREE.BoxGeometry(0.7, doorH + 0.6, 1.1);
  const jambL = new THREE.Mesh(jambGeo, beamSteelMat);
  jambL.position.set(-doorW * 0.5 - 0.35, (doorH + 0.6) * 0.5, 0.55);
  doorGroup.add(jambL);
  const jambR = new THREE.Mesh(jambGeo, beamSteelMat);
  jambR.position.set(doorW * 0.5 + 0.35, (doorH + 0.6) * 0.5, 0.55);
  doorGroup.add(jambR);
  const headerDrum = new THREE.Mesh(new THREE.BoxGeometry(doorW + 1.8, 1.35, 1.25), darkSteelMat);
  headerDrum.position.set(0, doorH + 0.72, 0.62);
  doorGroup.add(headerDrum);

  const strobePairs: Array<[number, THREE.MeshBasicMaterial]> = [
    [-doorW * 0.5 - 1.15, doorStrobeMatA],
    [doorW * 0.5 + 1.15, doorStrobeMatB],
  ];
  for (const [bx, strobeMat] of strobePairs) {
    const bol = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.2, 1.45, 14), craneYellowMat);
    bol.position.set(bx, 0.725, 0.95);
    doorGroup.add(bol);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.19, 0.22, 14), darkSteelMat);
    cap.position.set(bx, 1.25, 0.95);
    doorGroup.add(cap);

    const strobeBase = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.18, 0.14, 12), darkSteelMat);
    strobeBase.position.set(bx, doorH - 0.8, 0.5);
    doorGroup.add(strobeBase);
    const strobeDome = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.14, 0.24, 12), strobeMat);
    strobeDome.position.set(bx, doorH - 0.62, 0.5);
    doorGroup.add(strobeDome);
  }

  const beaconBox = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.62, 0.24), darkSteelMat);
  beaconBox.position.set(-doorW * 0.5 - 1.25, 5.8, 0.2);
  doorGroup.add(beaconBox);
  const beaconLed = new THREE.Mesh(new THREE.SphereGeometry(0.12, 10, 10), beaconRedMat);
  beaconLed.position.set(-doorW * 0.5 - 1.25, 5.9, 0.34);
  doorGroup.add(beaconLed);

  (() => {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 96;
    const g = c.getContext('2d')!;
    g.fillStyle = '#242A34';
    g.fillRect(0, 0, 512, 96);
    g.strokeStyle = '#586274';
    g.lineWidth = 4;
    g.strokeRect(2, 2, 508, 92);
    g.fillStyle = '#E6EBF2';
    g.font = '800 30px "Chakra Petch", sans-serif';
    g.fillText('ROLLOUT BAY · OP-01', 34, 59);
    g.fillStyle = '#F08A24';
    g.fillRect(438, 34, 34, 24);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    const plaque = new THREE.Mesh(new THREE.PlaneGeometry(4.8, 0.9), new THREE.MeshBasicMaterial({ map: t }));
    plaque.position.set(0, doorH + 1.95, 0.18);
    doorGroup.add(plaque);
  })();

  // 5. Glass-Walled Upper Control Mezzanine
  const mezzGroup = new THREE.Group();
  mezzGroup.position.set(-14.2, 7.6, -25.15);
  hangarGroup.add(mezzGroup);

  const mezzW = 11.4;
  const mezzH = 3.5;
  const mezzD = 1.65;
  const mezzDeck = new THREE.Mesh(new THREE.BoxGeometry(mezzW + 0.8, 0.36, mezzD + 0.55), darkSteelMat);
  mezzDeck.position.set(0, 0, 0.25);
  mezzGroup.add(mezzDeck);
  const mezzRoof = new THREE.Mesh(new THREE.BoxGeometry(mezzW + 0.6, 0.3, mezzD + 0.35), darkSteelMat);
  mezzRoof.position.set(0, mezzH + 0.15, 0.15);
  mezzGroup.add(mezzRoof);
  for (const sx of [-4.6, 0, 4.6]) {
    const strut = new THREE.Mesh(new THREE.BoxGeometry(0.28, 1.4, 0.32), darkSteelMat);
    strut.position.set(sx, -0.78, 0.42);
    strut.rotation.x = 0.58;
    mezzGroup.add(strut);
  }
  const mezzBack = new THREE.Mesh(
    new THREE.PlaneGeometry(mezzW - 0.3, mezzH - 0.2),
    new THREE.MeshStandardMaterial({ color: 0x394352, roughness: 0.75, metalness: 0.2 })
  );
  mezzBack.position.set(0, mezzH * 0.5, -0.42);
  mezzGroup.add(mezzBack);
  for (const mx of [-3.6, -1.2, 1.2, 3.6]) {
    const mon = new THREE.Mesh(
      new THREE.PlaneGeometry(1.55, 0.72),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(mx < 0 ? 0x67e8f9 : 0xfbbf24).multiplyScalar(1.35),
      })
    );
    mon.position.set(mx, 1.45, -0.25);
    mezzGroup.add(mon);
  }
  const mezzGlass = new THREE.Mesh(
    new THREE.PlaneGeometry(mezzW, mezzH - 0.2),
    new THREE.MeshPhysicalMaterial({
      color: 0x1d2a3a,
      roughness: 0.06,
      metalness: 0.15,
      clearcoat: 1.0,
      transparent: true,
      opacity: 0.52,
      envMapIntensity: 1.4,
    })
  );
  mezzGlass.position.set(0, mezzH * 0.5, 0.88);
  mezzGlass.rotation.x = 0.08;
  mezzGroup.add(mezzGlass);
  for (let mx = -mezzW * 0.5; mx <= mezzW * 0.5 + 0.01; mx += mezzW / 4) {
    const mullion = new THREE.Mesh(new THREE.BoxGeometry(0.14, mezzH, 0.18), darkSteelMat);
    mullion.position.set(mx, mezzH * 0.5, 0.9);
    mezzGroup.add(mullion);
  }
  const railTop = new THREE.Mesh(new THREE.BoxGeometry(mezzW + 0.8, 0.06, 0.06), craneYellowMat);
  railTop.position.set(0, 1.05, 1.26);
  mezzGroup.add(railTop);

  // 6. Overhead Bridge Gantry Crane
  const gantryGroup = new THREE.Group();
  gantryGroup.position.set(0, 14.35, -9.8);
  hangarGroup.add(gantryGroup);

  for (const side of [-1, 1]) {
    const runwayRail = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.55, 51.0), darkSteelMat);
    runwayRail.position.set(side * 25.15, 14.15, 0);
    hangarGroup.add(runwayRail);
  }
  for (const bz of [-0.95, 0.95]) {
    const girder = new THREE.Mesh(new THREE.BoxGeometry(50.2, 0.92, 0.44), craneYellowMat);
    girder.position.set(0, 0, bz);
    gantryGroup.add(girder);
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(50.24, 0.18, 0.46), darkSteelMat);
    stripe.position.set(0, -0.34, bz);
    gantryGroup.add(stripe);
  }
  const trolley = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.72, 2.35), darkSteelMat);
  trolley.position.set(-9.5, 0.52, 0);
  gantryGroup.add(trolley);
  for (const cx of [-0.32, 0.32]) {
    const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 2.4, 8), beamSteelMat);
    cable.position.set(-9.5 + cx, -1.0, 0);
    gantryGroup.add(cable);
  }
  const hookBlock = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.65, 0.48), craneYellowMat);
  hookBlock.position.set(-9.5, -2.2, 0);
  gantryGroup.add(hookBlock);

  // 7. Ceiling Trusses & High-Bay Linear Cleanroom LED Fixtures
  for (const tz of [-16.0, -5.5, 5.5, 16.0]) {
    const topChord = new THREE.Mesh(new THREE.BoxGeometry(51.0, 0.3, 0.34), beamSteelMat);
    topChord.position.set(0, H - 0.3, tz);
    hangarGroup.add(topChord);

    const botChord = new THREE.Mesh(new THREE.BoxGeometry(51.0, 0.28, 0.34), darkSteelMat);
    botChord.position.set(0, H - 1.35, tz);
    hangarGroup.add(botChord);

    for (let tx = -22; tx <= 22; tx += 4.4) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.05, 0.18), beamSteelMat);
      post.position.set(tx, H - 0.82, tz);
      hangarGroup.add(post);
    }

    for (const lx of [-11.5, 0.0, 11.5]) {
      const shroud = new THREE.Mesh(new THREE.BoxGeometry(7.2, 0.28, 1.05), darkSteelMat);
      shroud.position.set(lx, H - 1.56, tz);
      hangarGroup.add(shroud);

      const diffuser = new THREE.Mesh(new THREE.PlaneGeometry(6.8, 0.82), ledEmitMat);
      diffuser.rotation.x = Math.PI / 2;
      diffuser.position.set(lx, H - 1.71, tz);
      hangarGroup.add(diffuser);
    }
  }

  // 8. Perimeter Power Umbilical Cables, Junction Cabinet & Lab Equipment
  const pwrCabinet = new THREE.Mesh(new THREE.BoxGeometry(0.65, 2.4, 1.55), darkSteelMat);
  pwrCabinet.position.set(-25.4, 1.2, -3.0);
  hangarGroup.add(pwrCabinet);
  const pwrStripe = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.16, 1.5), craneYellowMat);
  pwrStripe.position.set(-25.4, 2.05, -3.0);
  hangarGroup.add(pwrStripe);

  const cableMatDark = new THREE.MeshStandardMaterial({
    color: 0x1d2129,
    roughness: 0.72,
    metalness: 0.15,
  });
  const cableCurveA = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-25.1, 0.65, -3.25),
    new THREE.Vector3(-22.2, 0.09, -3.8),
    new THREE.Vector3(-16.5, 0.08, -4.6),
    new THREE.Vector3(-11.2, 0.08, -2.8),
    new THREE.Vector3(-8.4, 0.05, -1.6),
  ]);
  const cableCurveB = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-25.1, 0.65, -2.75),
    new THREE.Vector3(-21.8, 0.08, -2.5),
    new THREE.Vector3(-16.0, 0.07, -3.2),
    new THREE.Vector3(-11.0, 0.07, -1.5),
    new THREE.Vector3(-8.4, 0.05, -0.7),
  ]);
  hangarGroup.add(new THREE.Mesh(new THREE.TubeGeometry(cableCurveA, 32, 0.075, 8, false), cableMatDark));
  hangarGroup.add(new THREE.Mesh(new THREE.TubeGeometry(cableCurveB, 32, 0.055, 8, false), craneYellowMat));

  const cableRamp = new THREE.Mesh(new THREE.BoxGeometry(0.85, 0.12, 2.8), darkSteelMat);
  cableRamp.position.set(-16.2, 0.06, -3.9);
  hangarGroup.add(cableRamp);

  const addWallInspectionCam = (x: number, y: number, z: number) => {
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 1.2, 8), darkSteelMat);
    arm.rotation.z = Math.PI / 2;
    arm.position.set(x, y, z);
    hangarGroup.add(arm);
    const pod = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.48, 0.78), beamSteelMat);
    pod.position.set(x + (x < 0 ? 0.65 : -0.65), y - 0.15, z);
    pod.lookAt(0, 4.2, 0);
    hangarGroup.add(pod);
    const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.14, 0.2, 12), darkSteelMat);
    lens.rotation.x = Math.PI / 2;
    lens.position.set(0, 0, 0.42);
    pod.add(lens);
  };
  addWallInspectionCam(-25.1, 10.6, -11.5);
  addWallInspectionCam(-25.1, 10.6, 8.5);

  const ext = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 1.15, 14), safetyRedMat);
  ext.position.set(-4.2, 2.4, -25.45);
  hangarGroup.add(ext);
  for (const [dx, dz] of [
    [-0.6, -24.6],
    [0.45, -24.8],
  ]) {
    const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.46, 1.38, 18), steelDrumMat);
    drum.position.set(dx, 0.69, dz);
    drum.castShadow = true;
    drum.receiveShadow = true;
    hangarGroup.add(drum);
  }

  // Batch static hangar meshes by shared material
  (() => {
    hangarGroup.updateMatrixWorld(true);
    const dynamicSkip = new Set<THREE.Object3D>([
      floorMesh,
      shadowCatcher,
      contactAOPlane,
      stompWaveMesh,
      doorShutter,
      doorExteriorBackdrop,
    ]);
    const buckets = new Map<
      string,
      {
        mat: THREE.Material;
        castShadow: boolean;
        receiveShadow: boolean;
        meshes: THREE.Mesh[];
      }
    >();
    const staticCandidates: THREE.Mesh[] = [];
    hangarGroup.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh || dynamicSkip.has(obj)) return;
      const m = obj as THREE.Mesh;
      if (!m.geometry || Array.isArray(m.material)) return;
      staticCandidates.push(m);
    });

    for (const mesh of staticCandidates) {
      const mat = mesh.material as THREE.Material;
      const key = `${mat.uuid}_${mesh.castShadow ? 1 : 0}_${mesh.receiveShadow ? 1 : 0}`;
      let b = buckets.get(key);
      if (!b) {
        b = {
          mat,
          castShadow: mesh.castShadow,
          receiveShadow: mesh.receiveShadow,
          meshes: [],
        };
        buckets.set(key, b);
      }
      b.meshes.push(mesh);
    }

    for (const b of buckets.values()) {
      if (b.meshes.length < 2) {
        b.meshes[0].matrixAutoUpdate = false;
        b.meshes[0].updateMatrix();
        continue;
      }
      const geos: THREE.BufferGeometry[] = [];
      for (const m of b.meshes) {
        const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
        g.applyMatrix4(m.matrixWorld);
        if (!g.attributes.normal) g.computeVertexNormals();
        if (!g.attributes.uv) {
          g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
        }
        for (const attrName of Object.keys(g.attributes)) {
          if (attrName !== 'position' && attrName !== 'normal' && attrName !== 'uv') {
            g.deleteAttribute(attrName);
          }
        }
        geos.push(g);
      }
      const merged = mergeGeometries(geos, false);
      for (const g of geos) g.dispose();
      if (merged) {
        const batchMesh = new THREE.Mesh(merged, b.mat);
        batchMesh.castShadow = b.castShadow;
        batchMesh.receiveShadow = b.receiveShadow;
        batchMesh.matrixAutoUpdate = false;
        batchMesh.updateMatrix();
        hangarGroup.add(batchMesh);
        for (const m of b.meshes) {
          if (m.parent) m.parent.remove(m);
          m.geometry.dispose();
        }
      }
    }
    floorMesh.matrixAutoUpdate = false;
    floorMesh.updateMatrix();
  })();

  return {
    hangarGroup,
    floorMesh,
    shadowCatcher,
    contactAOPlane,
    stompWaveMesh,
    stompWaveMat,
    runwayLedMats,
    doorShutter,
    doorExteriorBackdrop,
    doorSpillLight,
    doorStrobeMatA,
    doorStrobeMatB,
  };
}
