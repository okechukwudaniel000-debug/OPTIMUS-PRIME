import type { HudSnapshot } from '@/lib/hangar/HangarSceneController';

const CAM_PRESETS = [
  { id: 'hero', label: '01', title: '01 — Hero Hangar 3/4' },
  { id: 'head', label: '02', title: '02 — Head & Chest Armor Close-Up' },
  { id: 'legs', label: '03', title: '03 — Legs, Wheels & Lower Drive' },
  { id: 'top34', label: '04', title: '04 — High Collar & Gantry Overview' },
] as const;

type CellColor = 0 | 1 | 2; // 0 = light (#F4F6F9), 1 = ink (#111317), 2 = amber (#F08A24)

const MATRIX_GRID: CellColor[][] = (() => {
  const g: CellColor[][] = Array.from({ length: 21 }, () => Array<CellColor>(21).fill(0));
  const fill = (x: number, y: number, w: number, h: number, c: CellColor) => {
    for (let yy = y; yy < y + h; yy++) {
      for (let xx = x; xx < x + w; xx++) {
        if (yy >= 0 && yy < 21 && xx >= 0 && xx < 21) g[yy][xx] = c;
      }
    }
  };
  // Finder patterns
  fill(0, 0, 7, 7, 1);
  fill(1, 1, 5, 5, 0);
  fill(2, 2, 3, 3, 1);

  fill(14, 0, 7, 7, 1);
  fill(15, 1, 5, 5, 0);
  fill(16, 2, 3, 3, 1);

  fill(0, 14, 7, 7, 1);
  fill(1, 15, 5, 5, 0);
  fill(2, 16, 3, 3, 1);

  // Data modules & center Spark emblem
  fill(8, 1, 2, 2, 1);
  fill(11, 2, 2, 3, 1);
  fill(8, 5, 3, 2, 1);

  fill(1, 8, 3, 2, 1);
  fill(5, 9, 2, 3, 1);

  fill(8, 8, 5, 5, 2);
  fill(9, 9, 3, 3, 1);
  fill(10, 10, 1, 1, 0);

  fill(14, 8, 2, 3, 1);
  fill(17, 9, 4, 2, 1);
  fill(15, 12, 3, 2, 1);

  fill(8, 14, 2, 3, 1);
  fill(11, 15, 3, 2, 1);
  fill(9, 18, 4, 3, 1);

  fill(15, 15, 2, 2, 1);
  fill(18, 14, 3, 3, 1);
  fill(14, 18, 3, 3, 1);
  fill(18, 18, 3, 3, 1);
  return g;
})();

interface RightViewAndInspectorProps {
  hud: HudSnapshot;
  onSelectCam: (camId: string) => void;
  onTransform: () => void;
}

export function RightViewAndInspector({
  hud,
  onSelectCam,
  onTransform,
}: RightViewAndInspectorProps) {
  return (
    <>
      <div className="view-selector hud-chrome">
        <div className="view-label">
          <span>VIEW</span>
          <span className="tri" />
        </div>
        <div className="view-stack">
          {CAM_PRESETS.map((cam) => (
            <button
              key={cam.id}
              className={`view-btn${hud.activeCamPreset === cam.id ? ' active' : ''}`}
              type="button"
              data-cam={cam.id}
              title={cam.title}
              onClick={() => onSelectCam(cam.id)}
            >
              {cam.label}
            </button>
          ))}
        </div>
      </div>

      <div className="bottom-right-dock hud-chrome">
        <div className="comp-card">
          <div className="comp-card-top">
            <span id="comp-title" className="comp-card-title">
              {hud.compTitle}
            </span>
            <span id="comp-code" className="comp-card-code">
              {hud.compCode}
            </span>
          </div>
          <div className="comp-card-body">
            <div id="comp-desc">{hud.compDesc}</div>
            <div className="comp-card-meta">
              <span id="comp-mat">{hud.compMat}</span>
              <span id="comp-jnt" className="amber">
                {hud.compJnt}
              </span>
            </div>
          </div>
        </div>

        <div className="unit-badge-card">
          <div className="unit-badge-head">
            <span className="pill-blk" />
            <span>OP-01 &middot; 8.6M</span>
          </div>

          <div className="matrix-grid" aria-hidden="true">
            {MATRIX_GRID.flatMap((row, r) =>
              row.map((cell, c) => (
                <span
                  key={`${r}-${c}`}
                  className={
                    cell === 1 ? 'matrix-cell-ink' : cell === 2 ? 'matrix-cell-amber' : 'matrix-cell-bg'
                  }
                />
              ))
            )}
          </div>

          <button
            id="btn-badge-transform"
            className={`unit-cta-btn${hud.revertMode ? ' revert-mode' : ''}`}
            type="button"
            title="Toggle Vehicle / Robot Mode (Space)"
            onClick={onTransform}
          >
            <span id="btn-badge-lbl">{hud.badgeLabel}</span>
          </button>
          <div className="unit-barcode">
            <span>|||| ||| || ||||</span>
            <span>28,000 KG</span>
          </div>
        </div>
      </div>
    </>
  );
}
