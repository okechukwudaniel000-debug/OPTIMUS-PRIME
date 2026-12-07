import type { LoaderSnapshot } from '@/lib/hangar/HangarSceneController';

interface CleanroomLoaderProps {
  loader: LoaderSnapshot;
  onRetry: () => void;
}

export function CleanroomLoader({ loader, onRetry }: CleanroomLoaderProps) {
  return (
    <div id="loader" className={loader.done ? 'done' : undefined}>
      <div className="loader-title">OPTIMUS PRIME</div>
      <div id="loader-status" className="loader-status">
        {loader.statusText}
      </div>
      <div className="loader-track">
        <div id="loader-bar" style={{ width: `${loader.progressPct}%` }} />
      </div>
      <button
        id="loader-retry"
        type="button"
        style={{ display: loader.errorText ? 'inline-block' : 'none' }}
        onClick={onRetry}
      >
        RETRY LINK
      </button>
    </div>
  );
}
