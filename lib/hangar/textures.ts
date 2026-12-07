import * as THREE from 'three';
import { HANGAR_CONFIG, fbm, hash2 } from '@/lib/kinematics';

export function heightCanvasToNormalTexture(
  heightCanvas: HTMLCanvasElement,
  strength = 2.2
): THREE.CanvasTexture {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const srcCtx = heightCanvas.getContext('2d');
  if (!srcCtx) {
    const empty = new THREE.CanvasTexture(heightCanvas);
    empty.colorSpace = THREE.NoColorSpace;
    return empty;
  }
  const src = srcCtx.getImageData(0, 0, w, h).data;
  const outCanvas = document.createElement('canvas');
  outCanvas.width = w;
  outCanvas.height = h;
  const outCtx = outCanvas.getContext('2d')!;
  const img = outCtx.createImageData(w, h);
  const dst = img.data;

  const sample = (x: number, y: number) => {
    const cx = (x + w) % w;
    const cy = (y + h) % h;
    return src[(cy * w + cx) * 4] / 255.0;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (sample(x + 1, y) - sample(x - 1, y)) * strength;
      const dy = (sample(x, y + 1) - sample(x, y - 1)) * strength;
      let nx = -dx;
      let ny = -dy;
      let nz = 1.0;
      const inv = 1.0 / Math.hypot(nx, ny, nz);
      nx *= inv;
      ny *= inv;
      nz *= inv;
      const idx = (y * w + x) * 4;
      dst[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      dst[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      dst[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      dst[idx + 3] = 255;
    }
  }
  outCtx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(outCanvas);
  tex.colorSpace = THREE.NoColorSpace;
  return tex;
}

export function createDaylightMetallicStudioIBL(renderer: THREE.WebGLRenderer): THREE.Texture {
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x161b24);

  const roomMesh = new THREE.Mesh(
    new THREE.BoxGeometry(44, 26, 44),
    new THREE.MeshBasicMaterial({ color: 0x202734, side: THREE.BackSide })
  );
  roomMesh.position.y = 6;
  envScene.add(roomMesh);

  const envFloor = new THREE.Mesh(
    new THREE.PlaneGeometry(44, 44),
    new THREE.MeshBasicMaterial({ color: 0x10141c })
  );
  envFloor.rotation.x = -Math.PI / 2;
  envFloor.position.y = -5.5;
  envScene.add(envFloor);

  const addPanel = (
    pos: [number, number, number],
    target: [number, number, number],
    w: number,
    h: number,
    colorHex: number,
    mult = 1.0
  ) => {
    const col = new THREE.Color(colorHex).multiplyScalar(mult);
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ color: col, side: THREE.DoubleSide })
    );
    mesh.position.set(...pos);
    mesh.lookAt(...target);
    envScene.add(mesh);
  };

  addPanel([0.0, 15.5, 2.5], [0, 2, 0], 18, 5.5, 0xffffff, 3.6);
  addPanel([7.5, 14.8, 1.0], [0, 2, 0], 3.2, 16, 0xffffff, 4.4);
  addPanel([-11.5, 13.5, 4.0], [0, 2, 0], 4.2, 13, 0xd8ecff, 2.5);
  addPanel([15.0, 8.5, 11.0], [0, 3, 0], 9.0, 3.6, 0xfff9ee, 2.8);
  addPanel([-15.5, 7.5, 9.5], [0, 3, 0], 8.5, 3.4, 0xd6e9ff, 2.2);
  addPanel([-2.0, 11.2, -16.0], [0, 3, 0], 22, 2.8, 0xfff0dc, 3.4);
  addPanel([0.0, 3.2, 17.2], [0, 2, 0], 20, 1.0, 0xe8eef6, 1.3);
  addPanel([0.0, 2.8, -17.2], [0, 2, 0], 22, 1.2, 0xe6f2ff, 1.9);

  addPanel([17.5, 1.0, 0.0], [0, 1.0, 0], 24, 7.5, 0x0a0d12, 1.0);
  addPanel([-17.5, 1.0, 0.0], [0, 1.0, 0], 24, 7.5, 0x0a0d12, 1.0);
  addPanel([0.0, 6.4, 16.8], [0, 2.5, 0], 28, 3.8, 0x0a0d12, 1.0);
  addPanel([0.0, -0.8, 16.8], [0, 1.0, 0], 28, 3.2, 0x0a0d12, 1.0);
  addPanel([12.5, 9.0, -12.5], [0, 2.5, 0], 13, 6.0, 0x0a0d12, 1.0);
  addPanel([-12.5, 9.0, -12.5], [0, 2.5, 0], 13, 6.0, 0x0a0d12, 1.0);
  addPanel([0.0, -2.5, 0.0], [0, 10, 0], 36, 36, 0x12161e, 1.0);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const rt = pmrem.fromScene(envScene, 0.024);
  pmrem.dispose();
  return rt.texture;
}

export function createPhotorealFloorPBR(maxAniso: number) {
  const S = 1024;
  const HALF = HANGAR_CONFIG.HANGAR_HALF;
  const albCanvas = document.createElement('canvas');
  albCanvas.width = S;
  albCanvas.height = S;
  const alb = albCanvas.getContext('2d')!;

  const rghCanvas = document.createElement('canvas');
  rghCanvas.width = S;
  rghCanvas.height = S;
  const rgh = rghCanvas.getContext('2d')!;

  const hgtCanvas = document.createElement('canvas');
  hgtCanvas.width = S;
  hgtCanvas.height = S;
  const hgt = hgtCanvas.getContext('2d')!;

  const toPx = (w: number) => ((w + HALF) / (HALF * 2)) * S;
  const mToPx = (m: number) => (m / (HALF * 2)) * S;

  const albImg = alb.createImageData(S, S);
  const rghImg = rgh.createImageData(S, S);
  const hgtImg = hgt.createImageData(S, S);

  for (let y = 0; y < S; y++) {
    const ny = (y / S) * 2 - 1;
    for (let x = 0; x < S; x++) {
      const nx = (x / S) * 2 - 1;
      const wallEdge = Math.max(Math.abs(nx), Math.abs(ny));
      const wallAO = wallEdge > 0.72 ? 1.0 - Math.pow((wallEdge - 0.72) / 0.28, 1.8) * 0.34 : 1.0;

      const nMacro = fbm(x * 0.014, y * 0.014, 3);
      const nFine = fbm(x * 0.095 + 17.3, y * 0.095 + 9.1, 3);
      const grain = (hash2(x, y) - 0.5) * 7.0;

      const baseLum = (122 + (nMacro - 0.5) * 26 + (nFine - 0.5) * 16 + grain) * wallAO;
      const idx = (y * S + x) * 4;
      albImg.data[idx] = Math.max(36, Math.min(186, baseLum * 0.972));
      albImg.data[idx + 1] = Math.max(36, Math.min(190, baseLum * 0.99));
      albImg.data[idx + 2] = Math.max(38, Math.min(196, baseLum * 1.024));
      albImg.data[idx + 3] = 255;

      const rVal = Math.max(92, Math.min(224, 134 + (nMacro - 0.5) * 52 + (nFine - 0.5) * 40));
      rghImg.data[idx] = rghImg.data[idx + 1] = rghImg.data[idx + 2] = rVal;
      rghImg.data[idx + 3] = 255;

      const hVal = Math.max(0, Math.min(255, 132 + (nFine - 0.5) * 30 + grain * 0.6));
      hgtImg.data[idx] = hgtImg.data[idx + 1] = hgtImg.data[idx + 2] = hVal;
      hgtImg.data[idx + 3] = 255;
    }
  }
  alb.putImageData(albImg, 0, 0);
  rgh.putImageData(rghImg, 0, 0);
  hgt.putImageData(hgtImg, 0, 0);

  alb.strokeStyle = 'rgba(42, 48, 58, 0.64)';
  alb.lineWidth = 2.0;
  rgh.strokeStyle = 'rgb(228, 228, 228)';
  rgh.lineWidth = 2.8;
  hgt.strokeStyle = 'rgb(42, 42, 42)';
  hgt.lineWidth = 3.0;
  for (const ctx of [alb, rgh, hgt]) {
    ctx.beginPath();
    for (let m = -24; m <= 24; m += 4) {
      const p = toPx(m);
      ctx.moveTo(p, 0);
      ctx.lineTo(p, S);
      ctx.moveTo(0, p);
      ctx.lineTo(S, p);
    }
    ctx.stroke();
  }

  function drawGrate(wx: number, wz: number, wm: number, dm: number, horiz = true) {
    const x = toPx(wx - wm * 0.5);
    const y = toPx(wz - dm * 0.5);
    const w = mToPx(wm);
    const h = mToPx(dm);

    alb.fillStyle = '#383E48';
    alb.fillRect(x, y, w, h);
    alb.strokeStyle = '#6A727E';
    alb.lineWidth = 2.5;
    alb.strokeRect(x, y, w, h);

    rgh.fillStyle = 'rgb(102, 102, 102)';
    rgh.fillRect(x, y, w, h);
    hgt.fillStyle = 'rgb(28, 28, 28)';
    hgt.fillRect(x, y, w, h);

    alb.fillStyle = '#8F98A6';
    hgt.fillStyle = 'rgb(198, 198, 198)';
    if (horiz) {
      const cnt = Math.max(5, Math.floor(h / 4.2));
      for (let i = 0; i < cnt; i++) {
        const sy = y + 2 + i * ((h - 4) / cnt);
        alb.fillRect(x + 2, sy, w - 4, 1.9);
        hgt.fillRect(x + 2, sy, w - 4, 1.9);
      }
    } else {
      const cnt = Math.max(5, Math.floor(w / 4.2));
      for (let i = 0; i < cnt; i++) {
        const sx = x + 2 + i * ((w - 4) / cnt);
        alb.fillRect(sx, y + 2, 1.9, h - 4);
        hgt.fillRect(sx, y + 2, 1.9, h - 4);
      }
    }
  }

  drawGrate(0.0, 5.6, 5.2, 1.55, true);
  drawGrate(0.0, -6.2, 5.6, 1.45, true);
  drawGrate(-6.2, 0.0, 1.45, 5.2, false);
  drawGrate(6.2, 0.0, 1.45, 5.2, false);

  function drawHazardBand(wx: number, wz: number, wm: number, dm: number, angleDeg = 45) {
    const x = toPx(wx - wm * 0.5);
    const y = toPx(wz - dm * 0.5);
    const w = mToPx(wm);
    const h = mToPx(dm);
    const pairs: Array<[CanvasRenderingContext2D, string]> = [
      [alb, 'rgba(210, 160, 26, 0.88)'],
      [rgh, 'rgb(176, 176, 176)'],
    ];
    for (const [ctx, col] of pairs) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, w, h);
      ctx.clip();
      ctx.fillStyle = col;
      const step = 16;
      const barW = 8;
      const span = w + h + 40;
      ctx.translate(x + w * 0.5, y + h * 0.5);
      ctx.rotate((angleDeg * Math.PI) / 180);
      for (let sx = -span; sx <= span; sx += step) {
        ctx.fillRect(sx, -span, barW, span * 2);
      }
      ctx.restore();
    }
    alb.fillStyle = 'rgba(145, 150, 158, 0.22)';
    for (let k = 0; k < 12; k++) {
      const rx = x + hash2(Math.round(wx * 10) + k, 11) * w;
      const ry = y + hash2(Math.round(wz * 10) + k, 29) * h;
      alb.fillRect(rx, ry, 5 + (k % 6), 2);
    }
  }

  drawHazardBand(-8.4, 0.0, 0.85, 14.5, 45);
  drawHazardBand(8.4, 0.0, 0.85, 14.5, -45);
  drawHazardBand(0.0, -8.4, 15.6, 0.82, -45);
  drawHazardBand(0.0, 8.4, 15.6, 0.72, 45);
  drawHazardBand(8.5, -24.2, 11.4, 0.9, 45);

  alb.strokeStyle = 'rgba(202, 154, 24, 0.65)';
  alb.lineWidth = 2.4;
  alb.strokeRect(toPx(-4.8), toPx(-4.8), mToPx(9.6), mToPx(9.6));

  alb.strokeStyle = 'rgba(56, 63, 74, 0.54)';
  alb.lineWidth = 2.0;
  const cx = toPx(0);
  alb.beginPath();
  alb.arc(cx, cx, mToPx(3.7), 0, Math.PI * 2);
  alb.stroke();

  alb.fillStyle = 'rgba(46, 52, 62, 0.72)';
  alb.font = '700 14px "Chakra Petch", sans-serif';
  alb.fillText('OP-01 · 28T MAX LOAD', toPx(-4.5), toPx(4.4));
  alb.fillText('AUTOBOT CLEARANCE', toPx(1.2), toPx(-4.1));

  const map = new THREE.CanvasTexture(albCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = maxAniso;

  const roughnessMap = new THREE.CanvasTexture(rghCanvas);
  roughnessMap.colorSpace = THREE.NoColorSpace;
  roughnessMap.anisotropy = maxAniso;

  const normalMap = heightCanvasToNormalTexture(hgtCanvas, 2.6);
  normalMap.anisotropy = maxAniso;

  return { map, roughnessMap, normalMap };
}

export function createPhotorealWallPBR(
  maxAniso: number,
  stencilType: 'plain' | 'stage01' | 'backwall' = 'plain'
) {
  const W = 1024;
  const H = 512;
  const albCanvas = document.createElement('canvas');
  albCanvas.width = W;
  albCanvas.height = H;
  const alb = albCanvas.getContext('2d')!;

  const rghCanvas = document.createElement('canvas');
  rghCanvas.width = W;
  rghCanvas.height = H;
  const rgh = rghCanvas.getContext('2d')!;

  const hgtCanvas = document.createElement('canvas');
  hgtCanvas.width = W;
  hgtCanvas.height = H;
  const hgt = hgtCanvas.getContext('2d')!;

  const albImg = alb.createImageData(W, H);
  const rghImg = rgh.createImageData(W, H);
  const hgtImg = hgt.createImageData(W, H);

  for (let y = 0; y < H; y++) {
    const ny = y / H;
    const topAO = ny < 0.22 ? 0.72 + (ny / 0.22) * 0.28 : 1.0;
    const botAO = ny > 0.8 ? 1.0 - ((ny - 0.8) / 0.2) * 0.3 : 1.0;
    const vShade = (0.94 + Math.sin(ny * Math.PI) * 0.08) * topAO * botAO;

    for (let x = 0; x < W; x++) {
      const n1 = fbm(x * 0.015, y * 0.015, 3);
      const n2 = fbm(x * 0.08, y * 0.08, 2);
      const lum = (204 + (n1 - 0.5) * 18 + (n2 - 0.5) * 10) * vShade;
      const idx = (y * W + x) * 4;
      albImg.data[idx] = Math.max(45, Math.min(235, lum * 0.985));
      albImg.data[idx + 1] = Math.max(45, Math.min(238, lum * 0.995));
      albImg.data[idx + 2] = Math.max(48, Math.min(242, lum * 1.015));
      albImg.data[idx + 3] = 255;

      const rv = Math.max(95, Math.min(220, 148 + (n1 - 0.5) * 35 + (n2 - 0.5) * 26));
      rghImg.data[idx] = rghImg.data[idx + 1] = rghImg.data[idx + 2] = rv;
      rghImg.data[idx + 3] = 255;

      const hv = Math.max(0, Math.min(255, 138 + (n2 - 0.5) * 18));
      hgtImg.data[idx] = hgtImg.data[idx + 1] = hgtImg.data[idx + 2] = hv;
      hgtImg.data[idx + 3] = 255;
    }
  }
  alb.putImageData(albImg, 0, 0);
  rgh.putImageData(rghImg, 0, 0);
  hgt.putImageData(hgtImg, 0, 0);

  alb.fillStyle = '#8E96A4';
  alb.fillRect(0, H - 56, W, 56);
  alb.fillStyle = '#4B525E';
  alb.fillRect(0, H - 62, W, 7);
  rgh.fillStyle = 'rgb(112, 112, 112)';
  rgh.fillRect(0, H - 56, W, 56);
  hgt.fillStyle = 'rgb(190, 190, 190)';
  hgt.fillRect(0, H - 62, W, 7);

  alb.fillStyle = '#A8B0BC';
  alb.fillRect(0, 0, W, 76);
  alb.fillStyle = '#5E6674';
  alb.fillRect(0, 74, W, 4);
  hgt.fillStyle = 'rgb(50, 50, 50)';
  hgt.fillRect(0, 74, W, 4);

  const cols = 10;
  const cw = W / cols;
  for (let i = 0; i <= cols; i++) {
    const x = i * cw;
    alb.fillStyle = '#6C7482';
    alb.fillRect(x - 1.5, 78, 3, H - 140);
    hgt.fillStyle = 'rgb(30, 30, 30)';
    hgt.fillRect(x - 2, 78, 4, H - 140);

    if (i < cols) {
      if (i % 3 === 1) {
        const gx = x + cw * 0.22;
        const gy = H - 135;
        const gw = cw * 0.56;
        const gh = 52;
        alb.fillStyle = '#525A66';
        alb.fillRect(gx, gy, gw, gh);
        hgt.fillStyle = 'rgb(40, 40, 40)';
        hgt.fillRect(gx, gy, gw, gh);
        alb.fillStyle = '#9EA7B5';
        hgt.fillStyle = 'rgb(180, 180, 180)';
        for (let s = 0; s < 7; s++) {
          alb.fillRect(gx + 3, gy + 4 + s * 7, gw - 6, 2.5);
          hgt.fillRect(gx + 3, gy + 4 + s * 7, gw - 6, 2.5);
        }
      }
      alb.fillStyle = '#636B78';
      hgt.fillStyle = 'rgb(225, 225, 225)';
      for (const [bx, by] of [
        [x + 9, 90],
        [x + cw - 13, 90],
        [x + 9, H - 76],
        [x + cw - 13, H - 76],
      ]) {
        alb.fillRect(bx, by, 4, 4);
        hgt.fillRect(bx, by, 4, 4);
      }
    }
  }

  alb.fillStyle = '#7C8492';
  alb.fillRect(0, H * 0.54, W, 2.5);
  hgt.fillStyle = 'rgb(45, 45, 45)';
  hgt.fillRect(0, H * 0.54, W, 3.5);

  if (stencilType === 'stage01') {
    alb.fillStyle = 'rgba(72, 79, 92, 0.72)';
    alb.font = '800 88px "Orbitron", "Arial Black", sans-serif';
    alb.fillText('01', 210, 198);
    alb.font = '700 30px "Chakra Petch", sans-serif';
    alb.fillText('STAGE', 214, 236);
    alb.fillStyle = 'rgba(92, 100, 114, 0.72)';
    alb.font = '600 12px "Share Tech Mono", monospace';
    alb.fillText('AUTOBOT COMMAND BAY · SECTOR A', 214, 258);
    alb.fillText('CLEARANCE 16.8M  ·  UNIT OP-01', 214, 275);
  } else if (stencilType === 'backwall') {
    alb.fillStyle = 'rgba(78, 86, 98, 0.65)';
    alb.font = '700 24px "Orbitron", sans-serif';
    alb.fillText('OP-01', 54, 154);
    alb.font = '600 12px "Share Tech Mono", monospace';
    alb.fillText('AUTOBOT BAY · SECTOR A1', 54, 174);
    alb.fillStyle = '#D4A419';
    alb.fillRect(54, 182, 52, 5);
  }

  const map = new THREE.CanvasTexture(albCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = maxAniso;

  const roughnessMap = new THREE.CanvasTexture(rghCanvas);
  roughnessMap.colorSpace = THREE.NoColorSpace;
  roughnessMap.anisotropy = maxAniso;

  const normalMap = heightCanvasToNormalTexture(hgtCanvas, 3.2);
  normalMap.anisotropy = maxAniso;

  return { map, roughnessMap, normalMap };
}

export function createPhotorealBayDoorPBR(maxAniso: number) {
  const W = 512;
  const H = 512;
  const albCanvas = document.createElement('canvas');
  albCanvas.width = W;
  albCanvas.height = H;
  const alb = albCanvas.getContext('2d')!;

  const hgtCanvas = document.createElement('canvas');
  hgtCanvas.width = W;
  hgtCanvas.height = H;
  const hgt = hgtCanvas.getContext('2d')!;

  alb.fillStyle = '#9EA6B3';
  alb.fillRect(0, 0, W, H);
  hgt.fillStyle = 'rgb(130, 130, 130)';
  hgt.fillRect(0, 0, W, H);

  const slats = 26;
  const sh = H / slats;
  for (let i = 0; i < slats; i++) {
    const y = i * sh;
    const shade = i < 4 ? 0.8 + i * 0.05 : 1.0;
    const v = Math.round((166 + (i % 2 === 0 ? 8 : -5)) * shade);
    alb.fillStyle = `rgb(${v}, ${v + 4}, ${v + 11})`;
    alb.fillRect(0, y, W, sh);
    alb.fillStyle = '#5D6573';
    alb.fillRect(0, y + sh - 3, W, 3);
    alb.fillStyle = '#C9D0DB';
    alb.fillRect(0, y + 1, W, 2);

    hgt.fillStyle = 'rgb(210, 210, 210)';
    hgt.fillRect(0, y + 2, W, sh * 0.55);
    hgt.fillStyle = 'rgb(30, 30, 30)';
    hgt.fillRect(0, y + sh - 3.5, W, 3.5);
  }

  alb.fillStyle = 'rgba(65, 72, 84, 0.35)';
  alb.fillRect(W * 0.25 - 5, 0, 10, H);
  alb.fillRect(W * 0.75 - 5, 0, 10, H);

  alb.fillStyle = '#D4A419';
  alb.fillRect(0, H - 24, W, 14);
  alb.fillStyle = '#1C2028';
  for (let x = -20; x < W + 20; x += 28) {
    alb.beginPath();
    alb.moveTo(x, H - 24);
    alb.lineTo(x + 14, H - 24);
    alb.lineTo(x + 4, H - 10);
    alb.lineTo(x - 10, H - 10);
    alb.closePath();
    alb.fill();
  }

  const map = new THREE.CanvasTexture(albCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = maxAniso;
  const normalMap = heightCanvasToNormalTexture(hgtCanvas, 3.8);
  normalMap.anisotropy = maxAniso;
  return { map, normalMap };
}

export function createContactAOTexture(): THREE.CanvasTexture {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const g = c.getContext('2d')!;
  const img = g.createImageData(S, S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const dx = (x / S) * 2 - 1;
      const dy = (y / S) * 2 - 1;
      const r = Math.hypot(dx, dy);
      const a = r >= 1.0 ? 0 : Math.pow(1.0 - r, 2.1) * 0.56;
      const idx = (y * S + x) * 4;
      img.data[idx] = 14;
      img.data[idx + 1] = 18;
      img.data[idx + 2] = 24;
      img.data[idx + 3] = Math.round(a * 255);
    }
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function createSoftRadialGlowTexture(
  r: number,
  g: number,
  b: number,
  innerA = 0.95
): THREE.CanvasTexture {
  const S = 64;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(S, S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const dx = (x / (S - 1)) * 2 - 1;
      const dy = (y / (S - 1)) * 2 - 1;
      const d = Math.min(1, Math.hypot(dx, dy));
      const fall = Math.pow(1 - d, 2.4) * innerA;
      const idx = (y * S + x) * 4;
      img.data[idx] = r;
      img.data[idx + 1] = g;
      img.data[idx + 2] = b;
      img.data[idx + 3] = Math.round(fall * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
