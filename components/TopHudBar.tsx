import type { HudSnapshot } from '@/lib/hangar/HangarSceneController';

interface TopHudBarProps {
  hud: HudSnapshot;
  onTransform: () => void;
  onToggleWireframe: () => void;
  onToggleExploded: () => void;
  onToggleXray: () => void;
  onToggleDoor: () => void;
  onToggleCallouts: () => void;
}

export function TopHudBar({
  hud,
  onTransform,
  onToggleWireframe,
  onToggleExploded,
  onToggleXray,
  onToggleDoor,
  onToggleCallouts,
}: TopHudBarProps) {
  return (
    <header className="hud-top-bar hud-chrome">
      <div className="brand-frame">
        <div className="brand-frame-inner">
          <div className="brand-title">OPTIMUS PRIME</div>
          <div className="brand-subbar">
            <span className="brand-status-wrap">
              <span id="brand-dot" className={`brand-dot ${hud.brandModeClass}`} />
              <span id="brand-state-lbl">{hud.brandStateLabel}</span>
            </span>
            <span className="brand-pip" />
          </div>
        </div>
      </div>

      <div className="top-nav-wrap">
        <div className="top-nav-row">
          <button
            id="btn-transform"
            className={`nav-tab primary-cta${hud.revertMode ? ' revert-mode' : ''}`}
            type="button"
            title="Transform / Revert (Space)"
            onClick={onTransform}
          >
            <span className="tab-pip" />
            <span id="btn-transform-lbl">{hud.ctaLabel}</span>
            <span className="kbd">SPC</span>
          </button>
          <button
            id="btn-wireframe"
            className={`nav-tab${hud.wireframe ? ' active-wire' : ''}`}
            type="button"
            aria-pressed={hud.wireframe}
            title="CAD Wireframe (F)"
            onClick={onToggleWireframe}
          >
            <span>WIRE</span>
            <span className="kbd">F</span>
          </button>
          <button
            id="btn-explode"
            className={`nav-tab${hud.exploded ? ' active-explode' : ''}`}
            type="button"
            aria-pressed={hud.exploded}
            title="Exploded Assembly (E)"
            onClick={onToggleExploded}
          >
            <span>EXPLODE</span>
            <span className="kbd">E</span>
          </button>
          <button
            id="btn-xray"
            className={`nav-tab${hud.xray ? ' active-xray' : ''}`}
            type="button"
            aria-pressed={hud.xray}
            title="Inner Mechanism X-Ray (X)"
            onClick={onToggleXray}
          >
            <span>X-RAY</span>
            <span className="kbd">X</span>
          </button>
          <button
            id="btn-door"
            className={`nav-tab${hud.doorOpen ? ' active-amber' : ''}`}
            type="button"
            aria-pressed={hud.doorOpen}
            title="Open / Close Hangar Bay Door (O)"
            onClick={onToggleDoor}
          >
            <span>DOOR</span>
            <span className="kbd">O</span>
          </button>
          <button
            id="btn-callouts-toggle"
            className={`nav-tab${hud.calloutsVisible ? ' active-amber' : ''}`}
            type="button"
            aria-pressed={hud.calloutsVisible}
            title="Show / Hide 3D Engineering Labels (L)"
            onClick={onToggleCallouts}
          >
            <span>LABELS</span>
            <span className="kbd">L</span>
          </button>
        </div>
      </div>
    </header>
  );
}
