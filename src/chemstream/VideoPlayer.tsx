import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { clsx } from "clsx";
import type Hls from "hls.js";
import {
  AudioLines,
  Captions,
  ChevronLeft,
  ChevronRight,
  Gauge,
  ListVideo,
  LoaderCircle,
  Maximize,
  Minimize,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  TriangleAlert,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { isHlsUrl, type SubtitleTrack } from "@/lib/media/source";
import {
  ResignError,
  ResignScheduler,
  capturePlaybackSnapshot,
  type SchedulerStatus,
  type SignedMediaBatch,
} from "@/lib/media/player-resign";

export type PlayerEpisode = {
  no: number;
  title?: string;
  hasFile?: boolean;
};

export type VideoPlayerProps = {
  /** Main playback URL; empty when the episode has no file yet. */
  primarySrc: string;
  /** Optional fallback URL the player switches to when the primary fails. */
  fallbackSrc?: string;
  poster?: string;
  title: string;
  episodeNo: number;
  episodeTitle?: string;
  sourceType?: "url" | "hdd" | "upload";
  sourceLabel?: string;
  /** HDD SMB media source id: signs a fresh URL on open and before expiry. */
  mediaSourceId?: number | null;
  subtitleTracks?: SubtitleTrack[];
  episodes?: PlayerEpisode[];
  /** Saved position for this episode in seconds. */
  savedTime?: number;
  onProgress?: (seconds: number) => void;
  onEnded?: () => void;
  onSelectEpisode?: (no: number) => void;
  onFallbackChange?: (usingFallback: boolean) => void;
};

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];

async function requestSignedMedia(input: { videoId: number; subtitleIds: number[] }): Promise<SignedMediaBatch> {
  let res: Response;
  try {
    res = await fetch("/api/media/sign", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
    });
  } catch {
    throw new ResignError("network", "network error");
  }
  if (res.status === 401) throw new ResignError("expired", "expired", 401);
  if (res.status === 403) throw new ResignError("forbidden", "forbidden", 403);
  if (!res.ok) throw new ResignError("network", `sign failed (${res.status})`, res.status);
  try {
    const data = (await res.json()) as Partial<SignedMediaBatch>;
    if (!data || typeof data.url !== "string" || !data.url || typeof data.expiresAt !== "string") {
      throw new Error("bad payload");
    }
    return {
      url: data.url,
      expiresAt: data.expiresAt,
      ttlSeconds: Number(data.ttlSeconds) || 0,
      subtitles: Array.isArray(data.subtitles) ? data.subtitles : [],
    };
  } catch {
    throw new ResignError("unknown", "bad sign response");
  }
}

type BrowserAudioTrack = { label?: string; language?: string; enabled?: boolean };

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0:00";
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function errorMessageFor(
  sourceType: "url" | "hdd" | "upload" | undefined,
  url: string,
  code: number | undefined,
): string {
  if (sourceType === "hdd" || sourceType === "upload") {
    return "เปิดไฟล์จาก HDD/เซิร์ฟเวอร์ไม่ได้ ไฟล์อาจถูกย้ายหรือลบ หรือการเชื่อมต่อ HDD ขาดหาย ตรวจสอบแล้วกดลองใหม่";
  }
  if (isHlsUrl(url)) {
    return "เล่นสตรีม .m3u8 นี้ไม่ได้ ตรวจลิงก์สตรีมหรือเพิ่มลิงก์ .mp4 สำรองไว้";
  }
  if (code === 2) return "เชื่อมต่อวิดีโอไม่ได้ ตรวจอินเทอร์เน็ตหรือลิงก์วิดีโอ แล้วกดลองใหม่";
  if (code === 3) return "ไฟล์วิดีโอนี้เบราว์เซอร์ถอดรหัสไม่ได้ ลองใช้ไฟล์ MP4 (H.264) หรือ HLS";
  if (code === 4) return "ไม่พบไฟล์หรือรูปแบบวิดีโอนี้ไม่รองรับ ตรวจลิงก์วิดีโออีกครั้ง";
  return "เล่นวิดีโอนี้ไม่ได้ ตรวจลิงก์หรือไฟล์ของตอนนี้ แล้วกดลองใหม่";
}

/**
 * ChemStream+ custom video player.
 *
 * Works with direct files (.mp4/.webm), HLS streams (.m3u8 via native support
 * or hls.js), and server/HDD streams through `/api/media/hdd` (which serves
 * HTTP 206 byte ranges for smooth seeking without loading whole files in RAM).
 * All controls are ours so the look matches the dark site theme on phones and
 * desktops.
 */
export function VideoPlayer({
  primarySrc,
  fallbackSrc = "",
  poster,
  title,
  episodeNo,
  episodeTitle,
  sourceType,
  sourceLabel,
  mediaSourceId = null,
  subtitleTracks = [],
  episodes = [],
  savedTime = 0,
  onProgress,
  onEnded,
  onSelectEpisode,
  onFallbackChange,
}: VideoPlayerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hideTimer = useRef<number | null>(null);
  const resumeTimer = useRef<number | null>(null);
  const lastReport = useRef(0);
  const timeRef = useRef(0);
  const lastTimeRef = useRef(0);
  const hasPlayedRef = useRef(false);
  const schedulerRef = useRef<ResignScheduler | null>(null);
  const hlsRef = useRef<{ instance: Hls; episodeNo: number } | null>(null);
  const pendingRestoreRef = useRef<{ currentTime: number; wasPlaying: boolean; episodeNo: number } | null>(null);

  const [signedVideo, setSignedVideo] = useState<{ url: string; expiresAt: string } | null>(null);
  const [signedSubs, setSignedSubs] = useState<Record<number, string>>({});
  const [signLoading, setSignLoading] = useState(false);
  const [resigning, setResigning] = useState(false);
  const [signNonce, setSignNonce] = useState(0);
  const subtitleIds = useMemo(
    () =>
      subtitleTracks
        .map((track) => Number(track.mediaSourceId))
        .filter((id) => Number.isInteger(id) && id > 0),
    [subtitleTracks],
  );
  const subtitleIdsKey = subtitleIds.join(",");

  const needsSign = Boolean(mediaSourceId && mediaSourceId > 0);
  const activePrimary = needsSign ? (signedVideo?.url ?? "") : primarySrc;
  const candidates = useMemo(
    () => [activePrimary, fallbackSrc].map((s) => s.trim()).filter(Boolean),
    [activePrimary, fallbackSrc],
  );

  const [candidate, setCandidate] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<"idle" | "loading" | "ready" | "error">(
    candidates.length ? "loading" : "idle",
  );
  const [buffering, setBuffering] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [rate, setRate] = useState(1);
  const [fullscreen, setFullscreen] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [showEpisodes, setShowEpisodes] = useState(false);
  const [showTracks, setShowTracks] = useState(false);
  const [subIndex, setSubIndex] = useState(-1);
  const [audioTracks, setAudioTracks] = useState<BrowserAudioTrack[]>([]);
  const [resumeNote, setResumeNote] = useState("");

  const currentUrl = candidates[Math.min(candidate, Math.max(0, candidates.length - 1))] ?? "";
  const usingFallback = candidate > 0 && currentUrl !== "";

  // Keep callbacks in refs so the unmount/episode-switch cleanup always reports
  // the latest position to the current page.
  const progressCbRef = useRef(onProgress);
  progressCbRef.current = onProgress;
  const endedCbRef = useRef(onEnded);
  endedCbRef.current = onEnded;
  const fallbackCbRef = useRef(onFallbackChange);
  fallbackCbRef.current = onFallbackChange;
  const savedTimeRef = useRef(savedTime);
  savedTimeRef.current = savedTime;

  // Reset per-episode state when the selected episode or its source changes.
  useEffect(() => {
    schedulerRef.current?.dispose();
    schedulerRef.current = null;
    if (hlsRef.current) {
      hlsRef.current.instance.destroy();
      hlsRef.current = null;
    }
    hasPlayedRef.current = false;
    pendingRestoreRef.current = null;
    setSignedVideo(null);
    setSignedSubs({});
    setSignLoading(false);
    setResigning(false);
    setCandidate(0);
    setAttempt(0);
    setStatus(needsSign ? "loading" : candidates.length ? "loading" : "idle");
    setBuffering(false);
    setErrorMsg("");
    setPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setBufferedEnd(0);
    setResumeNote("");
    setShowEpisodes(false);
    setShowTracks(false);
    lastReport.current = 0;
    timeRef.current = 0;
    lastTimeRef.current = 0;
    fallbackCbRef.current?.(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [episodeNo, primarySrc, fallbackSrc]);

  // On-demand signing: request a fresh signed URL when the player opens (or
  // the episode/media source changes), then keep it alive with ResignScheduler.
  useEffect(() => {
    if (!needsSign || !mediaSourceId) return;
    let cancelled = false;
    setSignLoading(true);
    setResigning(false);
    setErrorMsg("");
    setSignedSubs({});
    const input = { videoId: mediaSourceId, subtitleIds };

    function applyBatch(batch: SignedMediaBatch, preserve: boolean) {
      if (preserve) {
        const video = videoRef.current;
        if (video) {
          pendingRestoreRef.current = {
            ...capturePlaybackSnapshot(video),
            episodeNo,
          };
        }
      }
      setSignedVideo({ url: batch.url, expiresAt: batch.expiresAt });
      if (batch.subtitles.length > 0) {
        setSignedSubs((prev) => {
          const next = { ...prev };
          for (const sub of batch.subtitles) {
            if (sub && Number.isInteger(sub.mediaSourceId) && sub.url) next[sub.mediaSourceId] = sub.url;
          }
          return next;
        });
      }
      setStatus("loading");
      setCandidate(0);
    }

    function handleStatus(next: SchedulerStatus) {
      if (cancelled) return;
      setResigning(next === "refreshing" || next === "resigning");
      if (next === "resigning" || next === "refreshing") {
        setStatus((prev) => (prev === "error" ? "loading" : prev));
      }
    }

    function handleFatal(kind: "forbidden" | "retry") {
      if (cancelled) return;
      setResigning(false);
      setStatus("error");
      setErrorMsg(
        kind === "forbidden"
          ? "บัญชีนี้ไม่มีสิทธิ์ดูเนื้อหานี้ หรือสิทธิ์ VIP หมดอายุ กรุณาเข้าสู่ระบบใหม่"
          : "ต่ออายุลิงก์เล่นวิดีโอไม่สำเร็จ กรุณากดลองใหม่อีกครั้ง",
      );
    }

    requestSignedMedia(input)
      .then((batch) => {
        if (cancelled) return;
        setSignLoading(false);
        applyBatch(batch, false);
        const scheduler = new ResignScheduler({
          videoId: mediaSourceId,
          subtitleIds,
          initial: batch,
          sign: requestSignedMedia,
          onSigned: (next) => {
            if (cancelled) return;
            applyBatch(next, true);
          },
          onStatus: handleStatus,
          onFatal: handleFatal,
        });
        schedulerRef.current = scheduler;
        scheduler.start();
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setSignLoading(false);
        setStatus("error");
        setErrorMsg(
          err instanceof ResignError && err.kind === "forbidden"
            ? "บัญชีนี้ไม่มีสิทธิ์ดูเนื้อหานี้ หรือสิทธิ์ VIP หมดอายุ กรุณาเข้าสู่ระบบใหม่"
            : "ขอสิทธิ์เล่นวิดีโอไม่สำเร็จ กรุณากดลองใหม่อีกครั้ง",
        );
      });

    return () => {
      cancelled = true;
      schedulerRef.current?.dispose();
      schedulerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [episodeNo, mediaSourceId, subtitleIdsKey, signNonce]);

  // Cleanup HLS + scheduler on unmount (component never unmounts on re-sign).
  useEffect(() => {
    return () => {
      schedulerRef.current?.dispose();
      schedulerRef.current = null;
      if (hlsRef.current) {
        hlsRef.current.instance.destroy();
        hlsRef.current = null;
      }
    };
  }, []);

  // Pause proactive timers while the tab is hidden; refresh on return.
  useEffect(() => {
    const onVisibility = () => schedulerRef.current?.onVisibility(document.hidden);
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  const displayTracks = useMemo<SubtitleTrack[]>(
    () =>
      subtitleTracks
        .map((track) =>
          track.mediaSourceId && Number(track.mediaSourceId) > 0
            ? { ...track, url: signedSubs[Number(track.mediaSourceId)] ?? "" }
            : track,
        )
        .filter((track) => Boolean(track.url)),
    [subtitleTracks, signedSubs],
  );
  const displayTracksKey = displayTracks.map((track) => `${track.mediaSourceId ?? ""}:${track.url}`).join("|");

  // Default subtitle: first track marked default, else the first one. Kept
  // stable across URL re-sign swaps (same track count = keep user's CC choice).
  useEffect(() => {
    const def = displayTracks.findIndex((t) => t.default);
    setSubIndex(displayTracks.length ? (def >= 0 ? def : 0) : -1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [episodeNo, displayTracks.length]);

  // Save the last position when leaving an episode or the page. The callback
  // is captured from the render of that episode so the saved time always goes
  // to the episode that was actually playing.
  useEffect(() => {
    const saveForEpisode = onProgress;
    return () => {
      if (timeRef.current > 0.5) saveForEpisode?.(timeRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [episodeNo]);

  // Clean timers on unmount.
  useEffect(() => {
    return () => {
      if (hideTimer.current) window.clearTimeout(hideTimer.current);
      if (resumeTimer.current) window.clearTimeout(resumeTimer.current);
    };
  }, []);

  // Fullscreen state follows the browser, including Escape.
  useEffect(() => {
    const onChange = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  function scheduleHide() {
    if (hideTimer.current) window.clearTimeout(hideTimer.current);
    const hidden = Boolean(videoRef.current && !videoRef.current.paused);
    if (hidden) {
      hideTimer.current = window.setTimeout(() => setControlsVisible(false), 3000);
    }
  }

  function wakeControls() {
    setControlsVisible(true);
    scheduleHide();
  }

  useEffect(() => {
    setControlsVisible(true);
    scheduleHide();
  }, [playing, episodeNo]);

  // Keep the controls visible while a panel is open.
  useEffect(() => {
    if (showEpisodes || showTracks) {
      setControlsVisible(true);
      if (hideTimer.current) window.clearTimeout(hideTimer.current);
    }
  }, [showEpisodes, showTracks]);

  // Attach the media source: native for mp4/webm and Safari HLS, hls.js for
  // Chrome/Firefox/Edge HLS. A re-sign swap keeps the same <video> element and
  // the same hls.js instance (loadSource only); HLS is destroyed per episode.
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !currentUrl || status === "error") return;
    let disposed = false;
    setStatus("loading");
    setBuffering(false);
    setErrorMsg("");

    function switchToFallbackOrFail(message: string) {
      if (disposed) return;
      if (candidate + 1 < candidates.length) {
        setCandidate(candidate + 1);
        setAttempt(0);
        return;
      }
      setStatus("error");
      setErrorMsg(message);
    }

    if (isHlsUrl(currentUrl) && !video.canPlayType("application/vnd.apple.mpegurl")) {
      void (async () => {
        try {
          const mod = await import("hls.js");
          if (disposed) return;
          const HlsCtor = mod.default;
          if (!HlsCtor.isSupported()) {
            switchToFallbackOrFail(
              "เบราว์เซอร์นี้เล่นสตรีม .m3u8 ไม่ได้ และโหลด hls.js ไม่สำเร็จ ลองใช้ลิงก์ .mp4",
            );
            return;
          }
          const existing = hlsRef.current && hlsRef.current.episodeNo === episodeNo ? hlsRef.current.instance : null;
          if (existing) {
            existing.loadSource(currentUrl);
            return;
          }
          if (hlsRef.current) {
            hlsRef.current.instance.destroy();
            hlsRef.current = null;
          }
          const hls = new HlsCtor({ enableWorker: true });
          hlsRef.current = { instance: hls, episodeNo };
          hls.on(HlsCtor.Events.ERROR, (_event, data) => {
            if (!data.fatal) return;
            const httpStatus = Number(data.response?.code) || undefined;
            if (httpStatus === 401) {
              schedulerRef.current?.onHttpExpired();
              return;
            }
            if (httpStatus === 403) {
              schedulerRef.current?.onForbidden();
              return;
            }
            if (data.type === HlsCtor.ErrorTypes.MEDIA_ERROR) {
              try {
                hls.recoverMediaError();
                return;
              } catch {
                /* fall through to the friendly error */
              }
            }
            if (
              needsSign &&
              hasPlayedRef.current &&
              data.type === HlsCtor.ErrorTypes.NETWORK_ERROR &&
              schedulerRef.current
            ) {
              schedulerRef.current.onMediaError(2, true);
              return;
            }
            const message =
              data.type === HlsCtor.ErrorTypes.NETWORK_ERROR
                ? "โหลดสตรีม .m3u8 ไม่ได้ ตรวจลิงก์สตรีมหรืออินเทอร์เน็ต แล้วกดลองใหม่"
                : "เล่นสตรีม .m3u8 นี้ไม่ได้ ลองใช้ลิงก์ .mp4 สำรอง";
            switchToFallbackOrFail(message);
          });
          hls.attachMedia(video);
          hls.loadSource(currentUrl);
        } catch {
          switchToFallbackOrFail("โหลดตัวเล่น HLS ไม่สำเร็จ ลองใช้ลิงก์ .mp4 แทน");
        }
      })();
    } else {
      if (hlsRef.current && hlsRef.current.episodeNo !== episodeNo) {
        hlsRef.current.instance.destroy();
        hlsRef.current = null;
      } else if (hlsRef.current && !isHlsUrl(currentUrl)) {
        hlsRef.current.instance.destroy();
        hlsRef.current = null;
      }
      video.src = currentUrl;
      video.load();
    }

    return () => {
      disposed = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUrl, attempt, episodeNo]);

  // Keep the selected subtitle track in sync with the rendered <track> list.
  // Keys include the signed URL, so React removes the old <track> and inserts
  // a new one on re-sign; this effect then restores the user's CC mode.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const tracks = video.textTracks;
    for (let i = 0; i < tracks.length; i += 1) {
      tracks[i].mode = i === subIndex ? "showing" : "disabled";
    }
  }, [subIndex, currentUrl, status, displayTracksKey]);

  function reportProgress(force = false) {
    const video = videoRef.current;
    if (!video) return;
    const t = video.currentTime;
    if (!Number.isFinite(t)) return;
    if (force || Math.abs(t - lastReport.current) >= 5) {
      lastReport.current = t;
      progressCbRef.current?.(t);
    }
  }

  function seekTo(seconds: number) {
    const video = videoRef.current;
    if (!video || !Number.isFinite(video.duration)) return;
    schedulerRef.current?.ensureFreshForAction();
    const next = Math.min(Math.max(seconds, 0), video.duration);
    video.currentTime = next;
    setCurrentTime(next);
    timeRef.current = next;
    if (video.paused) reportProgress(true);
  }

  function skip(delta: number) {
    const video = videoRef.current;
    if (!video) return;
    seekTo(video.currentTime + delta);
  }

  async function togglePlay() {
    const video = videoRef.current;
    if (!video || !currentUrl || status === "error") return;
    if (video.paused || video.ended) {
      schedulerRef.current?.ensureFreshForAction();
      try {
        await video.play();
      } catch (err) {
        const name = (err as { name?: string } | null)?.name;
        if (name && name !== "AbortError" && name !== "NotAllowedError") {
          setErrorMsg("เริ่มเล่นวิดีโอไม่ได้ กดปุ่มเล่นอีกครั้งหรือตรวจไฟล์ของตอนนี้");
        }
      }
    } else {
      video.pause();
    }
  }

  function toggleMute() {
    const video = videoRef.current;
    if (!video) return;
    video.muted = !video.muted;
  }

  function changeVolume(next: number) {
    const video = videoRef.current;
    if (!video) return;
    const value = Math.min(Math.max(next, 0), 1);
    video.volume = value;
    video.muted = value === 0;
    setVolume(value);
    setMuted(value === 0);
  }

  function cycleSpeed() {
    const video = videoRef.current;
    if (!video) return;
    const index = SPEEDS.indexOf(video.playbackRate);
    const next = SPEEDS[(index + 1) % SPEEDS.length] ?? 1;
    video.playbackRate = next;
    setRate(next);
  }

  function toggleFullscreen() {
    const el = containerRef.current;
    const video = videoRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
      return;
    }
    if (el.requestFullscreen) {
      void el.requestFullscreen().catch(() => {
        const ios = video as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
        ios?.webkitEnterFullscreen?.();
      });
    } else {
      const ios = video as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
      ios?.webkitEnterFullscreen?.();
    }
  }

  function togglePlayClick() {
    if (!controlsVisible && playing) {
      wakeControls();
      return;
    }
    wakeControls();
    void togglePlay();
  }

  function handleVideoError() {
    const video = videoRef.current;
    const code = video?.error?.code;
    if (code === 1) return; // aborted by the browser during a source switch
    // Browser media errors do not expose the HTTP status. If playback worked
    // before and we hold an SMB signed URL, let the scheduler try one re-sign.
    if (needsSign && hasPlayedRef.current && (code === 2 || code === 4) && schedulerRef.current) {
      schedulerRef.current.onMediaError(code, hasPlayedRef.current);
      return;
    }
    const message = errorMessageFor(sourceType, currentUrl, code);
    if (candidate + 1 < candidates.length) {
      setCandidate(candidate + 1);
      setAttempt(0);
      return;
    }
    setStatus("error");
    setErrorMsg(message);
  }

  function retry() {
    setErrorMsg("");
    if (needsSign && !signedVideo) {
      setStatus("loading");
      setSignNonce((v) => v + 1);
      return;
    }
    if (schedulerRef.current) {
      // Fresh sign (and reset reactive counters); onSigned swaps the source
      // without remounting the player.
      setCandidate(0);
      setStatus("loading");
      schedulerRef.current.retryManual();
      return;
    }
    setCandidate(0);
    setAttempt((v) => v + 1);
    setStatus(candidates.length ? "loading" : "idle");
  }

  function applyAudioTrack(index: number) {
    const video = videoRef.current as
      | (HTMLVideoElement & { audioTracks?: ArrayLike<BrowserAudioTrack> })
      | null;
    const list = video?.audioTracks;
    if (!list) return;
    for (let i = 0; i < list.length; i += 1) {
      const track = list[i] as BrowserAudioTrack & { enabled: boolean };
      track.enabled = i === index;
    }
    setAudioTracks((prev) => prev.map((t, i) => ({ ...t, enabled: i === index })));
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === "INPUT" || target.tagName === "BUTTON" || target.tagName === "SELECT")) {
      return;
    }
    if (e.key === " " || e.key === "k" || e.key === "K") {
      e.preventDefault();
      void togglePlay();
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      skip(5);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      skip(-5);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      changeVolume((muted ? 0 : volume) + 0.05);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      changeVolume((muted ? 0 : volume) - 0.05);
    } else if (e.key === "m" || e.key === "M") {
      toggleMute();
    } else if (e.key === "f" || e.key === "F") {
      toggleFullscreen();
    }
  }

  function onLoadedMetadata() {
    const video = videoRef.current;
    if (!video) return;
    const total = Number.isFinite(video.duration) ? video.duration : 0;
    setDuration(total);
    video.playbackRate = rate;
    video.volume = volume;
    video.muted = muted;
    // After a signed-URL swap, restore the exact position + play state so
    // seeking/playback continues without a visible jump.
    const pending = pendingRestoreRef.current;
    if (pending && pending.episodeNo === episodeNo) {
      pendingRestoreRef.current = null;
      if (pending.currentTime > 0 && (!total || pending.currentTime < total - 0.5)) {
        try {
          video.currentTime = pending.currentTime;
          setCurrentTime(pending.currentTime);
          timeRef.current = pending.currentTime;
          lastTimeRef.current = pending.currentTime;
        } catch {
          /* seeking is best effort */
        }
      }
      if (pending.wasPlaying) {
        void video.play().catch(() => undefined);
      }
    } else {
      // Resume per-episode position (or the position before a fallback switch).
      const target = lastTimeRef.current > 3 ? lastTimeRef.current : savedTimeRef.current;
      if (target > 3 && (!total || target < total - 3)) {
        try {
          video.currentTime = target;
          setCurrentTime(target);
          timeRef.current = target;
          setResumeNote(`เล่นต่อจาก ${formatTime(target)}`);
          if (resumeTimer.current) window.clearTimeout(resumeTimer.current);
          resumeTimer.current = window.setTimeout(() => setResumeNote(""), 4000);
        } catch {
          /* seeking is best effort */
        }
      }
    }
    // Audio tracks: only browsers that expose HTMLVideoElement.audioTracks
    // (for example Safari with multi-language HLS) allow switching them.
    const withAudio = video as HTMLVideoElement & { audioTracks?: ArrayLike<BrowserAudioTrack> };
    const list = withAudio.audioTracks;
    if (list && list.length > 0) {
      const next: BrowserAudioTrack[] = [];
      for (let i = 0; i < list.length; i += 1) {
        const track = list[i] as BrowserAudioTrack | undefined;
        next.push({
          label: track?.label || track?.language || `เสียง ${i + 1}`,
          language: track?.language ?? "",
          enabled: Boolean(track?.enabled),
        });
      }
      setAudioTracks(next);
    } else {
      setAudioTracks([]);
    }
    // Apply the current subtitle choice as soon as the tracks exist.
    const tracks = video.textTracks;
    for (let i = 0; i < tracks.length; i += 1) {
      tracks[i].mode = i === subIndex ? "showing" : "disabled";
    }
  }

  const previousEp = useMemo(() => {
    const index = episodes.findIndex((e) => e.no === episodeNo);
    return index > 0 ? episodes[index - 1] : undefined;
  }, [episodes, episodeNo]);
  const nextEp = useMemo(() => {
    const index = episodes.findIndex((e) => e.no === episodeNo);
    return index >= 0 && index < episodes.length - 1 ? episodes[index + 1] : undefined;
  }, [episodes, episodeNo]);

  const playedPct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const bufferedPct = duration > 0 ? Math.min(100, (bufferedEnd / duration) * 100) : 0;
  const controlsShown = controlsVisible || !playing || showEpisodes || showTracks;
  const trackCount = displayTracks.length + (audioTracks.length > 1 ? 1 : 0);
  const hasTracks = displayTracks.length > 0 || audioTracks.length > 1;

  return (
    <div
      ref={containerRef}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onMouseMove={wakeControls}
      onTouchStart={wakeControls}
      onMouseLeave={() => {
        if (videoRef.current && !videoRef.current.paused) setControlsVisible(false);
      }}
      className="group relative aspect-video w-full overflow-hidden rounded-2xl border border-line bg-black text-white outline-none focus-visible:ring-2 focus-visible:ring-accent"
      aria-label={`ตัวเล่นวิดีโอ ${title} ตอนที่ ${episodeNo}`}
    >
      {currentUrl && status !== "error" ? (
        <video
          key={episodeNo}
          ref={videoRef}
          className="h-full w-full bg-black object-contain"
          poster={poster || undefined}
          playsInline
          preload="metadata"
          onClick={togglePlayClick}
          onDoubleClick={toggleFullscreen}
          onLoadedMetadata={onLoadedMetadata}
          onLoadedData={() => {
            setStatus("ready");
            setBuffering(false);
          }}
          onCanPlay={() => {
            setStatus("ready");
            setBuffering(false);
          }}
          onWaiting={() => setBuffering(true)}
          onPlaying={() => {
            hasPlayedRef.current = true;
            setPlaying(true);
            setBuffering(false);
            setStatus("ready");
            setErrorMsg("");
          }}
          onPlay={() => setPlaying(true)}
          onPause={() => {
            setPlaying(false);
            wakeControls();
            reportProgress(true);
          }}
          onTimeUpdate={(e) => {
            const t = e.currentTarget.currentTime;
            setCurrentTime(t);
            timeRef.current = t;
            lastTimeRef.current = t;
            const b = e.currentTarget.buffered;
            if (b.length > 0) setBufferedEnd(b.end(b.length - 1));
            reportProgress(false);
          }}
          onSeeked={(e) => {
            setCurrentTime(e.currentTarget.currentTime);
            timeRef.current = e.currentTarget.currentTime;
            lastTimeRef.current = e.currentTarget.currentTime;
            reportProgress(true);
          }}
          onProgress={(e) => {
            const b = e.currentTarget.buffered;
            if (b.length > 0) setBufferedEnd(b.end(b.length - 1));
          }}
          onDurationChange={(e) => {
            const total = e.currentTarget.duration;
            if (Number.isFinite(total)) setDuration(total);
          }}
          onVolumeChange={(e) => {
            setVolume(e.currentTarget.volume);
            setMuted(e.currentTarget.muted);
          }}
          onRateChange={(e) => setRate(e.currentTarget.playbackRate || 1)}
          onError={handleVideoError}
          onEnded={() => {
            setPlaying(false);
            timeRef.current = 0;
            lastTimeRef.current = 0;
            reportProgress(false);
            progressCbRef.current?.(0);
            endedCbRef.current?.();
          }}
        >
          {displayTracks.map((track, index) => (
            <track
              key={`${track.mediaSourceId ?? "url"}-${track.url}-${index}`}
              kind="subtitles"
              src={track.url}
              srcLang={track.lang}
              label={track.label}
              default={index === subIndex}
            />
          ))}
        </video>
      ) : null}

      {/* Poster / empty / error background */}
      {!currentUrl || status === "error" ? (
        <div className="absolute inset-0">
          {poster ? (
            <img src={poster} alt="" className="h-full w-full object-cover opacity-40" />
          ) : (
            <div className="h-full w-full bg-gradient-to-br from-panel to-black" />
          )}
        </div>
      ) : null}

      {/* Loading spinner */}
      {(status === "loading" || buffering) && status !== "error" && (currentUrl || signLoading || needsSign) ? (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
          <div className="flex items-center gap-2 rounded-full bg-black/65 px-3 py-1.5 text-xs text-white/90">
            <LoaderCircle className="size-4 animate-spin" />{" "}
            {resigning ? "กำลังต่ออายุลิงก์เล่น…" : signLoading ? "กำลังขอสิทธิ์เล่น…" : "กำลังโหลด…"}
          </div>
        </div>
      ) : null}

      {/* Empty state: no source attached */}
      {!currentUrl && status === "idle" ? (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 px-6 text-center">
          <TriangleAlert className="size-8 text-gold" />
          <p className="font-semibold">{title}</p>
          <p className="max-w-sm text-sm leading-relaxed text-white/70">
            ยังไม่ได้ผูกไฟล์ตอนนี้ ใส่ลิงก์ https, .m3u8 หรือไฟล์บน HDD แล้วเล่นได้ทันที
          </p>
        </div>
      ) : null}

      {/* Error state */}
      {status === "error" ? (
        <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-2 bg-bg/85 px-6 text-center backdrop-blur-sm">
          <TriangleAlert className="size-8 text-danger" />
          <p className="font-semibold text-fg">เล่นวิดีโอไม่ได้</p>
          <p role="alert" className="max-w-md text-sm leading-relaxed text-muted">
            {errorMsg || "ไฟล์นี้อาจหาไม่เจอหรือเล่นไม่ได้"}
          </p>
          <div className="mt-1 flex flex-wrap justify-center gap-2">
            <button
              type="button"
              onClick={retry}
              className="h-10 rounded-xl bg-accent px-4 text-sm font-semibold text-on-accent"
            >
              ลองใหม่
            </button>
            {nextEp && onSelectEpisode ? (
              <button
                type="button"
                onClick={() => onSelectEpisode(nextEp.no)}
                className="h-10 rounded-xl border border-line px-4 text-sm text-fg"
              >
                ไปตอนที่ {nextEp.no}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Big paused play button */}
      {status === "ready" && !playing && !buffering && currentUrl && !showEpisodes && !showTracks ? (
        <button
          type="button"
          aria-label="เล่นวิดีโอ"
          onClick={(e) => {
            e.stopPropagation();
            wakeControls();
            void togglePlay();
          }}
          className="absolute left-1/2 top-1/2 z-10 grid size-16 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-white/25 bg-black/55 text-white backdrop-blur-sm transition hover:bg-accent hover:text-on-accent"
        >
          <Play className="size-7 translate-x-0.5 fill-current" />
        </button>
      ) : null}

      {/* Resume note + fallback notice */}
      <div className="pointer-events-none absolute left-2.5 top-16 z-10 flex flex-col gap-1">
        {resumeNote ? (
          <span className="w-fit rounded-full bg-black/70 px-2.5 py-1 text-[11px] text-accent-2">
            {resumeNote}
          </span>
        ) : null}
        {usingFallback && status !== "error" ? (
          <span className="w-fit rounded-full border border-gold/50 bg-black/70 px-2.5 py-1 text-[11px] text-gold">
            ลิงก์หลักเล่นไม่ได้ กำลังเล่นจากลิงก์สำรอง
          </span>
        ) : null}
      </div>

      {/* Top bar: title + episode switch */}
      <div
        className={clsx(
          "absolute inset-x-0 top-0 z-20 flex items-start justify-between gap-2 bg-gradient-to-b from-black/85 via-black/45 to-transparent p-2.5 transition-opacity duration-200",
          controlsShown ? "opacity-100" : "pointer-events-none opacity-0",
        )}
      >
        <div className="min-w-0 pt-0.5">
          <p className="truncate text-xs font-semibold sm:text-sm">{title}</p>
          <p className="truncate text-[11px] text-white/70">
            ตอนที่ {episodeNo}
            {episodeTitle ? ` · ${episodeTitle}` : ""}
            {sourceLabel ? ` · ${sourceLabel}` : ""}
          </p>
        </div>
        {episodes.length > 0 && onSelectEpisode ? (
          <div className="flex shrink-0 items-center gap-1 rounded-xl border border-white/10 bg-black/55 p-1 backdrop-blur-sm">
            <button
              type="button"
              aria-label="ตอนก่อนหน้า"
              title="ตอนก่อนหน้า"
              disabled={!previousEp}
              onClick={() => previousEp && onSelectEpisode(previousEp.no)}
              className="grid size-8 place-items-center rounded-lg text-white disabled:opacity-35"
            >
              <ChevronLeft className="size-4" />
            </button>
            <button
              type="button"
              aria-label="เลือกตอน"
              onClick={() => {
                setShowEpisodes((v) => !v);
                setShowTracks(false);
              }}
              className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-white hover:bg-white/10"
            >
              <ListVideo className="size-4" />
              <span>
                {episodeNo}/{episodes.length}
              </span>
            </button>
            <button
              type="button"
              aria-label="ตอนถัดไป"
              title="ตอนถัดไป"
              disabled={!nextEp}
              onClick={() => nextEp && onSelectEpisode(nextEp.no)}
              className="grid size-8 place-items-center rounded-lg text-white disabled:opacity-35"
            >
              <ChevronRight className="size-4" />
            </button>
          </div>
        ) : null}
      </div>

      {/* Episode picker panel (1, 2, 3, ...) */}
      {showEpisodes && episodes.length > 0 && onSelectEpisode ? (
        <div className="absolute inset-x-2 bottom-16 top-14 z-30 flex flex-col overflow-hidden rounded-2xl border border-line bg-bg/95 text-fg shadow-2xl sm:inset-x-auto sm:right-2 sm:w-80">
          <div className="flex items-center justify-between border-b border-line px-3 py-2">
            <p className="text-sm font-bold">เลือกตอน ({episodes.length} ตอน)</p>
            <button
              type="button"
              aria-label="ปิดรายการตอน"
              onClick={() => setShowEpisodes(false)}
              className="grid size-8 place-items-center rounded-lg border border-line text-muted"
            >
              <X className="size-4" />
            </button>
          </div>
          <div className="grid flex-1 grid-cols-5 content-start gap-1.5 overflow-y-auto p-3 sm:grid-cols-6">
            {episodes.map((item) => (
              <button
                key={item.no}
                type="button"
                title={item.title || `ตอนที่ ${item.no}`}
                onClick={() => {
                  onSelectEpisode(item.no);
                  setShowEpisodes(false);
                }}
                className={clsx(
                  "relative h-10 rounded-lg border text-sm font-semibold",
                  item.no === episodeNo
                    ? "border-accent bg-accent text-on-accent"
                    : item.hasFile === false
                      ? "border-line bg-panel text-muted"
                      : "border-line bg-panel-2 text-fg",
                )}
              >
                {item.no}
                {item.hasFile === false ? (
                  <span className="absolute right-1 top-1 size-1.5 rounded-full bg-gold" />
                ) : null}
              </button>
            ))}
          </div>
          <div className="flex items-center justify-between gap-2 border-t border-line px-3 py-2 text-xs text-muted">
            <span>จุดสีทอง = ยังไม่มีไฟล์</span>
            <div className="flex gap-1.5">
              <button
                type="button"
                disabled={!previousEp}
                onClick={() => previousEp && onSelectEpisode(previousEp.no)}
                className="h-9 rounded-lg border border-line px-3 text-fg disabled:opacity-40"
              >
                ก่อนหน้า
              </button>
              <button
                type="button"
                disabled={!nextEp}
                onClick={() => nextEp && onSelectEpisode(nextEp.no)}
                className="h-9 rounded-lg border border-line px-3 text-fg disabled:opacity-40"
              >
                ถัดไป
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Subtitle / audio track panel */}
      {showTracks && hasTracks ? (
        <div className="absolute bottom-16 right-2 z-30 max-h-72 w-60 overflow-y-auto rounded-2xl border border-line bg-bg/95 p-2 text-fg shadow-2xl">
          <div className="flex items-center justify-between px-2 py-1">
            <p className="text-xs font-semibold text-muted">คำบรรยาย / เสียง</p>
            <button
              type="button"
              aria-label="ปิดเมนูคำบรรยาย"
              onClick={() => setShowTracks(false)}
              className="grid size-7 place-items-center rounded-md text-muted"
            >
              <X className="size-3.5" />
            </button>
          </div>
          {displayTracks.length > 0 ? (
            <>
              <p className="px-2 pt-1 text-[11px] text-muted">คำบรรยาย (CC)</p>
              <button
                type="button"
                onClick={() => setSubIndex(-1)}
                className={clsx(
                  "mt-1 flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-sm",
                  subIndex < 0 ? "bg-accent text-on-accent" : "hover:bg-panel-2",
                )}
              >
                ปิดคำบรรยาย
              </button>
              {displayTracks.map((track, index) => (
                <button
                  key={`${track.mediaSourceId ?? track.url}-${index}`}
                  type="button"
                  onClick={() => setSubIndex(index)}
                  className={clsx(
                    "mt-1 flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-sm",
                    subIndex === index ? "bg-accent text-on-accent" : "hover:bg-panel-2",
                  )}
                >
                  <span className="truncate">{track.label}</span>
                  <span className="text-[11px] opacity-70">{track.lang.toUpperCase()}</span>
                </button>
              ))}
            </>
          ) : null}
          {audioTracks.length > 1 ? (
            <>
              <p className="px-2 pt-2 text-[11px] text-muted">เสียง</p>
              {audioTracks.map((track, index) => (
                <button
                  key={`${track.label}-${index}`}
                  type="button"
                  onClick={() => applyAudioTrack(index)}
                  className={clsx(
                    "mt-1 flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-sm",
                    track.enabled ? "bg-accent text-on-accent" : "hover:bg-panel-2",
                  )}
                >
                  <span className="truncate">{track.label}</span>
                  <span className="text-[11px] opacity-70">{(track.language ?? "").toUpperCase()}</span>
                </button>
              ))}
            </>
          ) : null}
        </div>
      ) : null}

      {/* Bottom controls */}
      <div
        className={clsx(
          "absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/95 via-black/65 to-transparent px-2.5 pb-2.5 pt-9 transition-opacity duration-200 sm:px-3",
          controlsShown ? "opacity-100" : "pointer-events-none opacity-0",
        )}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-1 flex items-center justify-between px-0.5 text-[11px] tabular-nums text-white/85">
          <span>
            {formatTime(currentTime)} / {formatTime(duration)}
          </span>
          <span className="flex items-center gap-2">
            {rate !== 1 ? <span className="text-accent-2">{rate}x</span> : null}
            {buffering ? <span className="text-white/60">บัฟเฟอร์…</span> : null}
          </span>
        </div>

        {/* Seek bar with buffered + played fill */}
        <div className="relative flex h-6 items-center">
          <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-white/25">
            <div
              className="absolute inset-y-0 left-0 rounded-full bg-white/35"
              style={{ width: `${bufferedPct}%` }}
            />
            <div
              className="absolute inset-y-0 left-0 rounded-full bg-accent"
              style={{ width: `${playedPct}%` }}
            />
          </div>
          <input
            type="range"
            aria-label="แถบเวลา"
            min={0}
            max={duration > 0 ? duration : 0}
            step={0.1}
            value={duration > 0 ? Math.min(currentTime, duration) : 0}
            disabled={!duration || status === "error"}
            onChange={(e) => seekTo(Number(e.target.value))}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-default"
          />
        </div>

        <div className="mt-1 flex items-center gap-1 sm:gap-1.5">
          <button
            type="button"
            aria-label={playing ? "หยุดชั่วคราว" : "เล่น"}
            title={playing ? "หยุดชั่วคราว (Space)" : "เล่น (Space)"}
            disabled={!currentUrl || status === "error"}
            onClick={() => {
              wakeControls();
              void togglePlay();
            }}
            className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent text-on-accent disabled:opacity-40"
          >
            {playing ? <Pause className="size-5 fill-current" /> : <Play className="size-5 translate-x-0.5 fill-current" />}
          </button>
          <button
            type="button"
            aria-label="ถอยหลัง 10 วินาที"
            title="ถอยหลัง 10 วินาที (←)"
            disabled={!currentUrl || status === "error"}
            onClick={() => skip(-10)}
            className="grid size-9 shrink-0 place-items-center rounded-lg border border-white/15 bg-black/40 text-white disabled:opacity-40"
          >
            <RotateCcw className="size-4" />
          </button>
          <button
            type="button"
            aria-label="เดินหน้า 10 วินาที"
            title="เดินหน้า 10 วินาที (→)"
            disabled={!currentUrl || status === "error"}
            onClick={() => skip(10)}
            className="grid size-9 shrink-0 place-items-center rounded-lg border border-white/15 bg-black/40 text-white disabled:opacity-40"
          >
            <RotateCw className="size-4" />
          </button>

          <div className="ml-auto flex min-w-0 items-center gap-1 sm:gap-1.5">
            <button
              type="button"
              aria-label={`ความเร็วเล่น ${rate}x`}
              title="ปรับความเร็วเล่น"
              disabled={!currentUrl || status === "error"}
              onClick={cycleSpeed}
              className="inline-flex h-9 min-w-11 shrink-0 items-center justify-center gap-1 rounded-lg border border-white/15 bg-black/40 px-1.5 text-xs font-semibold text-white disabled:opacity-40"
            >
              <Gauge className="size-4" />
              {rate}x
            </button>
            <button
              type="button"
              aria-label={muted ? "เปิดเสียง" : "ปิดเสียง"}
              title={muted ? "เปิดเสียง (M)" : "ปิดเสียง (M)"}
              disabled={!currentUrl || status === "error"}
              onClick={toggleMute}
              className="grid size-9 shrink-0 place-items-center rounded-lg border border-white/15 bg-black/40 text-white disabled:opacity-40"
            >
              {muted || volume === 0 ? <VolumeX className="size-4" /> : <Volume2 className="size-4" />}
            </button>
            <input
              type="range"
              aria-label="ระดับเสียง"
              min={0}
              max={1}
              step={0.05}
              value={muted ? 0 : volume}
              disabled={!currentUrl || status === "error"}
              onChange={(e) => changeVolume(Number(e.target.value))}
              className="hidden h-1 w-16 cursor-pointer sm:block disabled:opacity-40"
            />
            {hasTracks ? (
              <button
                type="button"
                aria-label="คำบรรยายและเสียง"
                title={`คำบรรยาย/เสียง (${trackCount})`}
                onClick={() => {
                  setShowTracks((v) => !v);
                  setShowEpisodes(false);
                }}
                className={clsx(
                  "grid size-9 shrink-0 place-items-center rounded-lg border bg-black/40 text-white",
                  subIndex >= 0 ? "border-accent text-accent-2" : "border-white/15",
                )}
              >
                {displayTracks.length > 0 ? (
                  <Captions className="size-4" />
                ) : (
                  <AudioLines className="size-4" />
                )}
              </button>
            ) : null}
            <button
              type="button"
              aria-label={fullscreen ? "ออกจากเต็มจอ" : "เต็มจอ"}
              title={fullscreen ? "ออกจากเต็มจอ (F)" : "เต็มจอ (F)"}
              onClick={toggleFullscreen}
              className="grid size-9 shrink-0 place-items-center rounded-lg border border-white/15 bg-black/40 text-white"
            >
              {fullscreen ? <Minimize className="size-4" /> : <Maximize className="size-4" />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
