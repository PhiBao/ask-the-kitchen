import { useEffect, useRef, useState } from "react";
import { useAuth } from "@workos-inc/authkit-react";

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
  const [elapsed, setElapsed] = useState(0);
  const ref = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    if (!seekRequest) return;
    const el = ref.current;
    if (!el) return;
    el.currentTime = seekRequest.ms / 1000;
    void el.play().catch(() => undefined);
  }, [seekRequest]);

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
        if (active) setError("Could not load audio.");
      }
    })();
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [checkId, getAccessToken]);

  const seekTo = (ms: number) => {
    const el = ref.current;
    if (!el) return;
    el.currentTime = ms / 1000;
    void el.play().catch(() => undefined);
  };

  if (error) return <p className="hint" role="status">{error}</p>;
  if (!url) return <p className="hint" role="status">Loading audio…</p>;

  return (
    <div className="audio-review">
      <audio
        ref={ref}
        src={url}
        controls
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onTimeUpdate={(e) => setElapsed(Math.floor(e.currentTarget.currentTime * 1000))}
        aria-label="Call recording for review"
      />
      <p className="hint tabular">
        Player position {fmt(elapsed)} · {playing ? "Playing" : "Paused"}
      </p>
      <details className="transcript">
        <summary>Unreviewed transcript with timestamps</summary>
        <ol>
          {turns.map((t) => (
            <li key={t.seq} className="turn">
              <button type="button" className="btn-link tabular" onClick={() => seekTo(t.startMs)}>
                Listen from {fmt(t.startMs)}
              </button>{" "}
              <span className="turn-speaker">Staff</span>{" "}
              <span className="turn-text">{t.finalText}</span>
            </li>
          ))}
        </ol>
      </details>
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
