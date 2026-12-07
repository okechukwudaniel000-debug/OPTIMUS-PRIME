'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { MotionConfig } from 'motion/react';
import {
  HangarSceneController,
  HudSnapshot,
  LoaderSnapshot,
} from '@/lib/hangar/HangarSceneController';
import { CALLOUT_DEFS } from '@/lib/kinematics';
import { HangarBezel } from './HangarBezel';
import { TopHudBar } from './TopHudBar';
import { TelemetryPlacards } from './TelemetryPlacards';
import { RightViewAndInspector } from './RightViewAndInspector';
import { BottomCarousel } from './BottomCarousel';
import { CleanroomLoader } from './CleanroomLoader';

const INITIAL_CALLOUT = CALLOUT_DEFS[1];

const INITIAL_HUD: HudSnapshot = {
  ready: false,
  t: 1.0,
  playing: false,
  direction: -1,
  slomo: false,
  wireframe: false,
  exploded: false,
  xray: false,
  doorOpen: false,
  calloutsVisible: false,
  uiClean: false,
  selectedCallout: '02',
  activeCamPreset: 'hero',
  activeSlide: 1,
  brandModeClass: 'robot',
  brandStateLabel: 'ROBOT MODE',
  specHeader: 'OPTIMUS PRIME — COMMANDER',
  specDesc:
    'AUTOBOT HEAVY COMMANDER ENGINEERED FROM ONE UNIFIED 97-JOINT ARTICULATED CHASSIS. REINFORCED POLYGLASS SPLIT-CABIN CHEST ARMOR, INTERNAL STERNUM CORE, TELESCOPIC SPINE & BIPEDAL LOCOMOTION.',
  stageCode: '08',
  jointCount: 97,
  meshCount: 542,
  groundMinY: 0,
  powerVal: 920,
  armorVal: 960,
  speedValLabel: 'IDLE',
  speedFrac: 0.14,
  jointsValLabel: '097',
  ctaLabel: 'TO TRUCK',
  badgeLabel: 'DEPLOY TRUCK',
  revertMode: true,
  scrubTimeSec: 3.2,
  carouselCaption: 'ROBOT MODE',
  compTitle: INITIAL_CALLOUT.cardTitle,
  compCode: INITIAL_CALLOUT.code,
  compDesc: INITIAL_CALLOUT.cardDesc,
  compMat: `FINISH: ${INITIAL_CALLOUT.material}`,
  compJnt: INITIAL_CALLOUT.jointRobot,
  driveSpeed: 0,
  robotWalking: false,
};

const INITIAL_LOADER: LoaderSnapshot = {
  done: false,
  progressPct: 12,
  statusText: 'Initializing Autobot Stage 01…',
  errorText: null,
};

export function AutobotHangarApp() {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const calloutsLayerRef = useRef<HTMLDivElement | null>(null);
  const calloutSvgRef = useRef<SVGSVGElement | null>(null);
  const controllerRef = useRef<HangarSceneController | null>(null);

  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [loader, setLoader] = useState<LoaderSnapshot>(INITIAL_LOADER);

  useEffect(() => {
    const stageEl = stageRef.current;
    const calloutsEl = calloutsLayerRef.current;
    const svgEl = calloutSvgRef.current;
    if (!stageEl || !calloutsEl || !svgEl) return;

    document.body.classList.add('callouts-hidden');

    const ctrl = new HangarSceneController(stageEl, calloutsEl, svgEl, {
      onHudUpdate: (nextHud) => setHud(nextHud),
      onLoaderUpdate: (nextLoader) => setLoader(nextLoader),
    });
    controllerRef.current = ctrl;

    return () => {
      ctrl.dispose();
      controllerRef.current = null;
    };
  }, []);

  const handleTransform = useCallback(() => {
    controllerRef.current?.triggerTransformReverse();
  }, []);

  const handleToggleWireframe = useCallback(() => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    ctrl.setWireframe(!hud.wireframe);
  }, [hud.wireframe]);

  const handleToggleExploded = useCallback(() => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    ctrl.setExploded(!hud.exploded);
  }, [hud.exploded]);

  const handleToggleXray = useCallback(() => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    ctrl.setXray(!hud.xray);
  }, [hud.xray]);

  const handleToggleDoor = useCallback(() => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    ctrl.setDoorOpen(!hud.doorOpen);
  }, [hud.doorOpen]);

  const handleToggleCallouts = useCallback(() => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    ctrl.setCalloutsVisible(!hud.calloutsVisible);
  }, [hud.calloutsVisible]);

  const handleToggleSlomo = useCallback(() => {
    const ctrl = controllerRef.current;
    if (!ctrl) return;
    ctrl.setSlowMo(!hud.slomo);
  }, [hud.slomo]);

  const handleScrub = useCallback((val: number) => {
    controllerRef.current?.handleScrubInput(val);
  }, []);

  const handleSelectCam = useCallback((camId: string) => {
    controllerRef.current?.setCameraPreset(camId, false);
  }, []);

  const handleSelectSlide = useCallback((slideIdx: number) => {
    controllerRef.current?.activateCarouselSlide(slideIdx);
  }, []);

  const handleRetry = useCallback(() => {
    void controllerRef.current?.loadAssets();
  }, []);

  return (
    <MotionConfig reducedMotion="user">
      <div
        id="hangar-root"
        data-ready={hud.ready ? 'true' : 'false'}
        data-mode={hud.brandModeClass}
        data-t={hud.t.toFixed(3)}
      >
        <div ref={stageRef} id="stage" data-testid="hangar-stage" />

        <HangarBezel />

        <TopHudBar
          hud={hud}
          onTransform={handleTransform}
          onToggleWireframe={handleToggleWireframe}
          onToggleExploded={handleToggleExploded}
          onToggleXray={handleToggleXray}
          onToggleDoor={handleToggleDoor}
          onToggleCallouts={handleToggleCallouts}
        />

        <TelemetryPlacards
          hud={hud}
          onToggleSlomo={handleToggleSlomo}
          onScrub={handleScrub}
        />

        <RightViewAndInspector
          hud={hud}
          onSelectCam={handleSelectCam}
          onTransform={handleTransform}
        />

        <BottomCarousel
          hud={hud}
          onScrub={handleScrub}
          onSelectSlide={handleSelectSlide}
        />

        <div ref={calloutsLayerRef} id="callouts-layer">
          <svg ref={calloutSvgRef} id="callout-svg" xmlns="http://www.w3.org/2000/svg" />
        </div>

        <CleanroomLoader loader={loader} onRetry={handleRetry} />
      </div>
    </MotionConfig>
  );
}
