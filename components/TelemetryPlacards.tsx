import { Crosshair, Gauge, Shield, Zap } from 'lucide-react';
import type { HudSnapshot } from '@/lib/hangar/HangarSceneController';

const TOTAL_SEGMENTS = 24;

function SegmentedMeter({ fraction }: { fraction: number }) {
  const litCount = Math.max(0, Math.min(TOTAL_SEGMENTS, Math.round(fraction * TOTAL_SEGMENTS)));
  return (
    <div className="stat-segs">
      {Array.from({ length: TOTAL_SEGMENTS }, (_, i) => (
        <span key={i} className={`stat-seg${i < litCount ? ' on' : ''}`} />
      ))}
    </div>
  );
}

interface TelemetryPlacardsProps {
  hud: HudSnapshot;
  onToggleSlomo: () => void;
  onScrub: (val: number) => void;
}

export function TelemetryPlacards({ hud, onToggleSlomo, onScrub }: TelemetryPlacardsProps) {
  const pct = Math.round(hud.t * 100);
  const sliderVal = Math.round(hud.t * 1000);

  return (
    <>
      <div className="hangar-warning hud-chrome">
        <div className="warn-title">
          <span>SPARK INTEGRITY</span>
          <span id="warn-stage-badge" className="warn-badge">
            STAGE {hud.stageCode}
          </span>
        </div>
        <div className="warn-sub">
          SINGLE SHARED ASSEMBLY &middot; ZERO MESH SWAPS &middot; 100% MECHANICAL REVERSIBILITY
        </div>
        <div className="warn-dark">
          <span id="warn-mesh-lbl">
            {hud.jointCount} JNT / {hud.meshCount} MESH
          </span>
          <span id="warn-gnd-val" className="amber">
            GND {hud.groundMinY.toFixed(2)}M
          </span>
        </div>
      </div>

      <aside className="spec-card hud-chrome">
        <div id="spec-header" className="spec-header">
          {hud.specHeader}
        </div>
        <p id="spec-desc" className="spec-desc">
          {hud.specDesc}
        </p>
        <div className="stat-list">
          <div className="stat-box">
            <div className="stat-top">
              <span className="stat-name">
                <Zap className="stat-icon" />
                SPARK POWER
              </span>
              <span id="stat-power-val" className="stat-val">
                {hud.powerVal}
              </span>
            </div>
            <SegmentedMeter fraction={hud.powerVal / 1000} />
          </div>

          <div className="stat-box">
            <div className="stat-top">
              <span className="stat-name">
                <Shield className="stat-icon" />
                ARMOR
              </span>
              <span id="stat-armor-val" className="stat-val">
                {hud.armorVal}
              </span>
            </div>
            <SegmentedMeter fraction={hud.armorVal / 1000} />
          </div>

          <div className="stat-box">
            <div className="stat-top">
              <span className="stat-name">
                <Gauge className="stat-icon" />
                VELOCITY
              </span>
              <span id="stat-speed-val" className="stat-val">
                {hud.speedValLabel}
              </span>
            </div>
            <SegmentedMeter fraction={hud.speedFrac} />
          </div>

          <div className="stat-box">
            <div className="stat-top">
              <span className="stat-name">
                <Crosshair className="stat-icon" />
                JOINTS
              </span>
              <span id="stat-joints-val" className="stat-val">
                {hud.jointsValLabel}
              </span>
            </div>
            <SegmentedMeter fraction={Math.min(1, hud.jointCount / 97)} />
          </div>
        </div>

        <div className="spec-scrub-wrap">
          <div className="spec-scrub-head">
            <span>CYCLE SCRUB</span>
            <button
              id="btn-slomo-card"
              className={`slomo-chip${hud.slomo ? ' active' : ''}`}
              type="button"
              aria-pressed={hud.slomo}
              title="Toggle 0.25x Slow-Mo (T)"
              onClick={onToggleSlomo}
            >
              {hud.slomo ? '0.25×' : '1.0×'}
            </button>
            <strong id="scrub-pct-lbl">
              {pct}% &middot; {hud.scrubTimeSec.toFixed(2)}S
            </strong>
          </div>
          <div className="slim-scrub" title="Drag to scrub mechanical transformation (0% – 100%)">
            <div id="scrub-fill" className="slim-scrub-fill" style={{ width: `${hud.t * 100}%` }} />
            <input
              id="scrub-slider"
              className="scrub-input"
              type="range"
              min={0}
              max={1000}
              step={1}
              value={sliderVal}
              data-scrub="true"
              aria-label="Scrub Transformation"
              onChange={(e) => onScrub(Number(e.target.value))}
            />
          </div>
        </div>
      </aside>
    </>
  );
}
