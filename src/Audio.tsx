import { useEffect, useRef, useState } from "react";
import { useAuth } from "@workos-inc/authkit-react";
import { ChevronDown, Pause, Play } from "lucide-react";

function fmt(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

export function AudioReview({
  checkId,
  turns,
  seekRequest,
}: {
  checkId: string;
  turns: Array<{ seq: number; questionId: string | null; finalText: string; startMs: number; endMs: number }>;
  seekRequest?: { ms: number; n: number } | null;
}) {
  const { getAccessToken } = useAuth();
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [playing, setPlaying] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [durationMs, setDurationMs] = useState(0);
  const [transcriptOpen, setTranscriptOpen] = useState(true);
  const ref = useRef<HTMLAudioElement | null>(null);
  const lastSeek = useRef<number>(0);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    (async () => {
      try {
        const token = await getAccessToken();
        if (!token) {
          if (active) setError("Sign in again to listen.");
          return;
        }
        const base = (import.meta.env.VITE_CONVEX_SITE_URL as string | undefined) ?? "";
        const res = await fetch(`${base}/media/${checkId}/audio`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) {
          if (active) setError(res.status === 404 ? "Audio is not available." : "Could not load audio.");
          return;
        }
        const blob = await res.blob();
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      } catch {
        if (active) setError("Could not load audio. Check the connection and try again.");
      }
    })();
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [checkId, getAccessToken]);

  useEffect(() => {
    if (!seekRequest || !url) return;
    if (lastSeek.current === seekRequest.n) return;
    lastSeek.current = seekRequest.n;
    const el = ref.current;
    if (!el) return;
    el.currentTime = Math.max(0, seekRequest.ms / 1000);
    setElapsedMs(seekRequest.ms);
    void el.play().catch(() => undefined);
  }, [seekRequest, url]);

  useEffect(() => {
    // Pause when leaving the page or hiding the tab.
    const onVis = () => {
      if (document.hidden) ref.current?.pause();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      ref.current?.pause();
    };
  }, []);

  const toggle = () => {
    const el = ref.current;
    if (!el) return;
    if (el.paused) void el.play().catch(() => setError("Could not start playback."));
    else el.pause();
  };

  const seekToMs = (ms: number, autoplay = false) => {
    const el = ref.current;
    if (!el) return;
    const max = Number.isFinite(el.duration) ? el.duration * 1000 : durationMs;
    const next = Math.max(0, Math.min(max || ms, ms));
    el.currentTime = next / 1000;
    setElapsedMs(next);
    if (autoplay) void el.play().catch(() => undefined);
  };

  const onScrub = (clientX: number, rect: DOMRect) => {
    const el = ref.current;
    if (!el || !durationMs) return;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    seekToMs(ratio * durationMs, playing);
  };

  const activeTurn = (() => {
    if (!turns.length || !elapsedMs) return null;
    let seq: number | null = null;
    for (const t of turns) {
      if (t.startMs <= elapsedMs + 200) seq = t.seq;
    }
    return seq;
  })();

  if (error) {
    return (
      <div className="player-card">
        <h2 className="player-title">Listen to the call</h2>
        <p className="hint" role="status">{error}</p>
      </div>
    );
  }
  if (!url) {
    return (
      <div className="player-card" role="status">
        <h2 className="player-title">Listen to the call</h2>
        <p className="player-time">Loading audio…</p>
        <div className="player-skeleton" aria-hidden="true" />
      </div>
    );
  }

  return (
    <div className="player-card">
      <h2 className="player-title">Listen to the call</h2>
      <p className="player-time tabular">{fmt(elapsedMs)} / {fmt(durationMs || 1)}</p>
      <audio
        ref={ref}
        src={url}
        preload="metadata"
        className="sr-only"
        onLoadedMetadata={(e) => setDurationMs(Math.floor(e.currentTarget.duration * 1000))}
        onTimeUpdate={(e) => setElapsedMs(Math.floor(e.currentTarget.currentTime * 1000))}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => { setPlaying(false); setElapsedMs(durationMs || elapsedMs); }}
        aria-label="Call recording for review"
      />
      <div className="player-controls">
        <button
          type="button"
          className="btn-play"
          onClick={toggle}
          aria-label={playing ? "Pause call recording" : "Play call recording"}
        >
          {playing ? <Pause size={15} strokeWidth={1.75} /> : <Play size={15} strokeWidth={1.75} fill="currentColor" />}
        </button>
        <div
          className="scrub-wrap"
          role="slider"
          tabIndex={0}
          aria-label="Call playback position"
          aria-valuemin={0}
          aria-valuemax={Math.max(1, Math.round((durationMs || 0) / 1000))}
          aria-valuenow={Math.round(elapsedMs / 1000)}
          onClick={(e) => onScrub(e.clientX, e.currentTarget.getBoundingClientRect())}
          onKeyDown={(e) => {
            if (e.key === "ArrowRight") { e.preventDefault(); seekToMs(elapsedMs + 3000, playing); }
            if (e.key === "ArrowLeft") { e.preventDefault(); seekToMs(elapsedMs - 3000, playing); }
            if (e.key === "Home") { e.preventDefault(); seekToMs(0, playing); }
            if (e.key === "End") { e.preventDefault(); seekToMs(durationMs, playing); }
          }}
        >
          <div className="scrub-track">
            <div
              className="scrub-fill"
              style={{ width: `${durationMs ? Math.min(100, (elapsedMs / durationMs) * 100) : 0}%` }}
            />
            {durationMs > 0
              ? turns.map((t) => (
                  <span
                    key={t.seq}
                    className="scrub-mark"
                    style={{ left: `${Math.max(0, Math.min(100, (t.startMs / durationMs) * 100))}%` }}
                    title={fmt(t.startMs)}
                  />
                ))
              : null}
          </div>
        </div>
      </div>

      <div className="transcript-section">
        <button
          type="button"
          className="btn-transcript"
          aria-expanded={transcriptOpen}
          aria-controls="transcript-list"
          onClick={() => setTranscriptOpen((v) => !v)}
        >
          <span className="chevron-box" aria-hidden="true"><ChevronDown size={13} strokeWidth={1.75} /></span>
          <span>Unreviewed transcript with timestamps</span>
        </button>
        {transcriptOpen ? (
          <ol id="transcript-list" className="transcript-list">
            {turns.length === 0 ? (
              <li className="transcript-row"><span className="transcript-btn">No finalized staff turns were captured.</span></li>
            ) : turns.map((t) => (
              <li key={t.seq} className={`transcript-row${activeTurn === t.seq ? " is-active" : ""}`}>
                <button type="button" className="transcript-btn" onClick={() => seekToMs(t.startMs, true)}>
                  <span className="transcript-time">{fmt(t.startMs)}</span>
                  <span className="transcript-text">{t.finalText}</span>
                </button>
              </li>
            ))}
          </ol>
        ) : null}
      </div>
    </div>
  );
}

export function ListenLink({ startMs, onSeek }: { startMs: number; onSeek: (ms: number) => void }) {
  return (
    <button type="button" className="btn-link tabular" onClick={() => onSeek(startMs)}>
      Listen from {fmt(startMs)}
    </button>
  );
}

export { fmt };
