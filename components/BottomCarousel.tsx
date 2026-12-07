import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { HudSnapshot } from '@/lib/hangar/HangarSceneController';

const SLIDES = [
  { idx: 0, title: '01 — Class 8 Tractor Mode (WASD Drive)' },
  { idx: 1, title: '02 — Optimus Prime Robot Mode (WASD Walk)' },
  { idx: 2, title: '03 — Inner Mechanism X-Ray' },
] as const;

interface BottomCarouselProps {
  hud: HudSnapshot;
  onScrub: (val: number) => void;
  onSelectSlide: (slideIdx: number) => void;
}

export function BottomCarousel({ hud, onScrub, onSelectSlide }: BottomCarouselProps) {
  const pct = Math.round(hud.t * 100);
  const sliderVal = Math.round(hud.t * 1000);

  return (
    <div className="bottom-center-wrap hud-chrome">
      <div className="mobile-scrub-bar">
        <span>CYCLE</span>
        <div className="slim-scrub" style={{ flex: 1 }} title="Drag to scrub transformation">
          <div
            id="scrub-fill-mobile"
            className="slim-scrub-fill"
            style={{ width: `${hud.t * 100}%` }}
          />
          <input
            id="scrub-slider-mobile"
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
        <span id="scrub-pct-mobile">{pct}%</span>
      </div>

      <div className="carousel-dock">
        <button
          id="btn-carousel-prev"
          className="carousel-arrow"
          type="button"
          title="Previous Showcase Mode"
          aria-label="Previous Showcase Mode"
          onClick={() => onSelectSlide((hud.activeSlide + 2) % 3)}
        >
          <ChevronLeft size={15} strokeWidth={2.6} />
        </button>

        <div className="carousel-diamonds">
          {SLIDES.map((s) => (
            <button
              key={s.idx}
              className={`diamond-btn${hud.activeSlide === s.idx ? ' active' : ''}`}
              type="button"
              data-slide={s.idx}
              title={s.title}
              aria-label={s.title}
              onClick={() => onSelectSlide(s.idx)}
            />
          ))}
        </div>

        <button
          id="btn-carousel-next"
          className="carousel-arrow"
          type="button"
          title="Next Showcase Mode"
          aria-label="Next Showcase Mode"
          onClick={() => onSelectSlide((hud.activeSlide + 1) % 3)}
        >
          <ChevronRight size={15} strokeWidth={2.6} />
        </button>

        <span id="carousel-caption" className="carousel-caption">
          {hud.carouselCaption}
        </span>
      </div>
    </div>
  );
}
