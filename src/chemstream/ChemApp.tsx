import { Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { clsx } from "clsx";
import {
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Coins,
  Download,
  FolderOpen,
  Heart,
  House,
  KeyRound,
  Lock,
  Menu,
  MessageSquare,
  Moon,
  Search,
  Send,
  Shield,
  Star,
  SunMedium,
  Trash2,
  TriangleAlert,
  UserRound,
  X,
} from "lucide-react";
import { authClient, signOut } from "@/lib/auth/client";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { UserButton } from "@/lib/auth/gates";
import {
  DEFAULT_FILTERS,
  MENU,
  filterMovies,
  movieById,
  type Filters,
  type Movie,
} from "./catalog";
import { SOURCE_LABELS, resolveSrc, sanitizeHddKey, type SubtitleTrack } from "@/lib/media/source";
import { emptyPersist, type Account, type Persist } from "./storage";
import {
  addComment as postComment,
  dailyCheckin,
  deleteMyAccount,
  getCatalog,
  getCheckinStatus,
  getComments,
  getMine,
  getMyData,
  getMyDesk,
  getSettings,
  getTitleRatings,
  rateTitle,
  deleteMyRating,
  markDone as postDone,
  markNoticesRead,
  saveEpisode,
  saveProgress,
  sendReport as postReport,
  sendRequest as postRequest,
  clearWatchHistory,
  getWatchHistory,
  recordView,
  toggleFlag,
  unlockTitle,
  type Mine,
  type WatchHistoryRow,
} from "./api";
import { AuthPanel } from "./AuthPanel";
import { AdminDesk } from "./AdminDesk";
import { ChatWidget, VipRedeemCard } from "./UserExtras";
import { VideoPlayer } from "./VideoPlayer";
import { FeaturedCarousel } from "./FeaturedCarousel";
import { ContinueShelf, type ContinueEntry } from "./ContinueShelf";
import { formatAvg, type TitleRatings } from "@/lib/ratings/rating";
import { buildContinueWatching, watchedPercent } from "@/lib/discovery/continue-watching";
import { similarTitles } from "@/lib/discovery/similar";
import { sortTrending } from "@/lib/discovery/trending";
import { sameTitlePath } from "@/lib/discovery/watch-url";
import { episodePath, isSeriesKind } from "@/lib/seo/paths";
import type { FeaturedCard } from "@/lib/featured/featured-core";

type View =
  | { name: "home" }
  | { name: "browse"; cat: string }
  | { name: "watch"; id: number; ep: number }
  | { name: "profile" }
  | { name: "auth" }
  | { name: "admin" }
  | { name: "request" }
  | { name: "contact" }
  | { name: "faq" }
  | { name: "vip" }
  | { name: "points" };

type ReportDraft = { id: number; ep: number } | null;

const field =
  "w-full rounded-xl border border-line bg-panel-2 px-3 py-3 text-sm text-fg outline-none placeholder:text-muted focus:border-accent";

export function ChemApp({
  initialCatalog = [],
  initialFeatured = [],
  boot,
  seoLead,
}: {
  initialCatalog?: Movie[];
  /** Admin-managed carousel rows, server-rendered on the home route. */
  initialFeatured?: FeaturedCard[];
  boot?: { slug: string; ep: number };
  /** Server-rendered SEO content for movie/series/episode routes. */
  seoLead?: ReactNode;
}) {
  const session = useCurrentUserState();
  const [catalog, setCatalog] = useState<Movie[]>(initialCatalog);
  const [mine, setMine] = useState<Mine | null>(null);
  const [comments, setComments] = useState<Persist["comments"]>({});
  const [ratings, setRatings] = useState<Record<string, TitleRatings>>({});
  const [light, setLight] = useState(false);
  const [settings, setSettings] = useState<{
    ads: string;
    faq: { q: string; a: string }[];
    chatEnabled: boolean;
    chatWelcome: string;
  }>({ ads: "", faq: [], chatEnabled: true, chatWelcome: "" });
  const [desk, setDesk] = useState<Awaited<ReturnType<typeof getMyDesk>> | null>(null);
  const [view, setView] = useState<View>(() => {
    if (!boot) return { name: "home" };
    const movie = initialCatalog.find((m) => m.slug === boot.slug);
    return movie ? { name: "watch", id: movie.id, ep: boot.ep } : { name: "home" };
  });
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState<Filters>(DEFAULT_FILTERS);
  const [filters, setFilters] = useState<Filters>(DEFAULT_FILTERS);
  const [drawer, setDrawer] = useState(false);
  const [openAcc, setOpenAcc] = useState(0);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [report, setReport] = useState<ReportDraft>(null);
  const [playhead, setPlayhead] = useState<Record<string, number>>({});
  const [history, setHistory] = useState<WatchHistoryRow[]>([]);
  const toastTimer = useRef<number | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const viewedTitles = useRef<Set<number>>(new Set());
  const navigate = useNavigate();

  useEffect(() => {
    if (localStorage.getItem("cs_light") === "1") setLight(true);
    void getSettings().then(setSettings).catch(() => {});
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = light ? "light" : "dark";
  }, [light]);

  useEffect(() => {
    if (!mine) {
      setPlayhead({});
      return;
    }
    setPlayhead((prev) => ({ ...mine.progress, ...prev }));
  }, [mine]);

  useEffect(() => {
    if (session.isPending) return;
    if (!session.user) {
      setMine(null);
      return;
    }
    void getMine()
      .then((next) => {
        setMine(next);
        void getCatalog().then(setCatalog).catch(() => {});
      })
      .catch(() => setMine(null));
  }, [session.isPending, session.user?.id]);

  useEffect(() => {
    const userId = session.user?.id;
    if (session.isPending) return;
    if (!userId) {
      setHistory([]);
      return;
    }
    void getWatchHistory()
      .then(setHistory)
      .catch(() => setHistory([]));
  }, [session.isPending, session.user?.id]);

  // One counted view per title per mount; the server dedupes per viewer per day.
  useEffect(() => {
    if (view.name !== "watch") return;
    if (viewedTitles.current.has(view.id)) return;
    viewedTitles.current.add(view.id);
    void recordView({ data: { titleId: view.id } }).catch(() => {});
  }, [view]);

  // Presence heartbeat: members via session cookie, guests via anon cookie.
  useEffect(() => {
    let stopped = false;
    async function ping() {
      if (stopped || document.hidden) return;
      try {
        await fetch("/api/presence", {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ path: window.location.pathname || "/" }),
        });
      } catch {
        /* presence is best-effort */
      }
    }
    void ping();
    const timer = window.setInterval(() => void ping(), 60000);
    const onVisible = () => {
      if (!document.hidden) void ping();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  useEffect(() => {
    if (view.name !== "watch") return;
    void getComments({ data: view.id })
      .then((rows) => setComments((c) => ({ ...c, [String(view.id)]: rows })))
      .catch(() => {});
    void getTitleRatings({ data: { titleId: view.id } })
      .then((next) => setRatings((r) => ({ ...r, [String(view.id)]: next })))
      .catch(() => {});
  }, [view]);

  useEffect(() => {
    if (view.name !== "profile" || !session.user) return;
    void (async () => {
      await markNoticesRead().catch(() => {});
      const [next, mineDesk] = await Promise.all([
        getMine().catch(() => null),
        getMyDesk().catch(() => null),
      ]);
      if (next) setMine(next);
      setDesk(mineDesk);
    })();
  }, [view.name, session.user?.id]);

  // 2FA can be enabled while this page is open. Refresh the gate once when the
  // admin view opens, so the desk unlocks without a full reload.
  useEffect(() => {
    if (view.name !== "admin" || !mine || mine.role !== "admin" || mine.mfaEnabled) return;
    void getMine().then(setMine).catch(() => {});
  }, [view.name, mine?.role, mine?.mfaEnabled]);

  const me: Account | null = mine
    ? {
        user: mine.name,
        pass: "",
        coins: mine.coins,
        vipUnlocked: mine.unlocks,
        role: mine.role,
        banned: mine.banned,
      }
    : null;

  const db: Persist = {
    ...emptyPersist(),
    users: me ? [me] : [],
    session: me ? me.user : null,
    likes: me ? { [me.user]: mine?.likes ?? [] } : {},
    later: me ? { [me.user]: mine?.later ?? [] } : {},
    progress: { [me?.user ?? "guest"]: playhead },
    done: me ? { [me.user]: mine?.doneCodes ?? [] } : {},
    comments,
    light,
  };

  function toast(message: string) {
    setToastMsg(message);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToastMsg(null), 2600);
  }

  function refreshHistory() {
    if (!session.user) return;
    void getWatchHistory()
      .then(setHistory)
      .catch(() => {});
  }

  /**
   * Keep the address bar on the canonical SEO path so refresh, Back and sharing
   * all land on the same title. Episode switches replace the entry; moving to a
   * different title (or home) pushes one, so Back behaves like a page change.
   */
  function syncUrl(next: View) {
    if (next.name === "watch") {
      const movie = movieById(catalog, next.id);
      if (!movie?.slug) return;
      const current = window.location.pathname;
      const target = episodePath(movie.type, movie.slug, next.ep);
      if (current === target) return;
      const replace = sameTitlePath(current, target);
      if (isSeriesKind(movie.type)) {
        if (next.ep > 1) {
          void navigate({
            to: "/series/$slug/$",
            params: { slug: movie.slug, _splat: `ep-${next.ep}` },
            replace,
          });
        } else {
          void navigate({ to: "/series/$slug", params: { slug: movie.slug }, replace });
        }
      } else {
        void navigate({ to: "/movie/$slug", params: { slug: movie.slug }, replace });
      }
      return;
    }
    if (next.name === "home" && window.location.pathname !== "/") {
      void navigate({ to: "/" });
    }
  }

  function go(next: View) {
    if (view.name === "watch" && next.name !== "watch") refreshHistory();
    setView(next);
    setDrawer(false);
    window.scrollTo(0, 0);
    syncUrl(next);
  }

  function requireLogin(): boolean {
    if (session.user && me && !me.banned) return true;
    go({ name: "auth" });
    toast("กรุณาเข้าสู่ระบบก่อนใช้ฟีเจอร์นี้");
    return false;
  }

  async function refreshAll() {
    const [next, rows] = await Promise.all([getMine(), getCatalog()]);
    setMine(next);
    setCatalog(rows);
    return next;
  }

  async function logout() {
    try {
      await signOut();
    } catch {
      /* เกตของพรีวิวอาจปิดเซสชันฝั่งเซิร์ฟเวอร์ไม่สำเร็จ */
    }
    setMine(null);
    go({ name: "home" });
    toast("ออกจากระบบแล้ว");
  }

  async function toggleList(bucket: "likes" | "later", id: number) {
    if (!requireLogin()) return;
    try {
      const next = await toggleFlag({ data: { bucket, titleId: id } });
      setMine(next);
      toast(bucket === "likes" ? "อัปเดตหนังที่ชอบแล้ว" : "อัปเดตเก็บไว้ชมภายหลังแล้ว");
    } catch (e) {
      toast(e instanceof Error ? e.message : "บันทึกไม่สำเร็จ");
    }
  }


  async function submitRating(id: number, input: { stars: number; review: string; spoiler: boolean }) {
    if (!requireLogin()) return;
    try {
      const next = await rateTitle({ data: { titleId: id, ...input } });
      setRatings((r) => ({ ...r, [String(id)]: next }));
      setCatalog((list) =>
        list.map((item) =>
          item.id === id ? { ...item, ratingAvg: next.avg, ratingCount: next.count } : item,
        ),
      );
      toast(next.mine ? "บันทึกคะแนนแล้ว" : "ลบคะแนนแล้ว");
    } catch (e) {
      toast(e instanceof Error ? e.message : "บันทึกคะแนนไม่สำเร็จ");
    }
  }

  async function removeMyRating(id: number) {
    if (!requireLogin()) return;
    try {
      const next = await deleteMyRating({ data: id });
      setRatings((r) => ({ ...r, [String(id)]: next }));
      setCatalog((list) =>
        list.map((item) =>
          item.id === id ? { ...item, ratingAvg: next.avg, ratingCount: next.count } : item,
        ),
      );
      toast("ลบคะแนนของฉันแล้ว");
    } catch (e) {
      toast(e instanceof Error ? e.message : "ลบคะแนนไม่สำเร็จ");
    }
  }

  async function loadMoreReviews(id: number) {
    const current = ratings[String(id)];
    const page = Math.ceil((current?.reviews.length ?? 0) / 20);
    try {
      const next = await getTitleRatings({ data: { titleId: id, page } });
      setRatings((r) => ({
        ...r,
        [String(id)]: { ...next, reviews: [...(current?.reviews ?? []), ...next.reviews] },
      }));
    } catch {
      toast("โหลดรีวิวเพิ่มไม่สำเร็จ");
    }
  }

  async function addComment(id: number, text: string) {
    const clean = text.trim();
    if (!clean || !requireLogin()) return;
    try {
      const next = await postComment({ data: { titleId: id, text: clean } });
      setMine(next);
      const rows = await getComments({ data: id });
      setComments((c) => ({ ...c, [String(id)]: rows }));
      toast("ส่งคอมเม้นแล้ว +5 แต้ม");
    } catch (e) {
      toast(e instanceof Error ? e.message : "ส่งคอมเม้นไม่สำเร็จ");
    }
  }

  async function markDone(movieId: number, ep: number) {
    if (!requireLogin()) return;
    try {
      const next = await postDone({ data: { titleId: movieId, ep } });
      setMine(next);
      toast("ติ๊กว่าดูแล้ว +2 แต้ม");
    } catch (e) {
      toast(e instanceof Error ? e.message : "บันทึกความคืบหน้าไม่สำเร็จ");
    }
  }

  async function unlock(movie: Movie) {
    if (!requireLogin()) return;
    try {
      await unlockTitle({ data: movie.id });
      await refreshAll();
      toast("ปลดล็อกแล้ว รับชมได้เลย");
    } catch (e) {
      toast(e instanceof Error ? e.message : "ปลดล็อกไม่สำเร็จ");
    }
  }

  async function saveSource(movie: Movie, epNo: number, raw: string) {
    const episode = movie.eps.find((e) => e.no === epNo);
    if (!episode?.id) {
      toast("ยังไม่มีตอนนี้ในฐานข้อมูล");
      return;
    }
    const value = raw.trim();
    let sourceType: "url" | "hdd" = "url";
    let src = "";
    let hddKey = "";
    if (value) {
      const isHttp = /^https?:\/\//i.test(value);
      const isCid = /^(?:ipfs:\/\/)?(?:Qm[1-9A-HJ-NP-Za-km-z]{44,}|bafy[a-z2-7]{20,})$/.test(value);
      if (isHttp || isCid) {
        if (!resolveSrc(value)) {
          toast("ลิงก์ไม่ถูกต้อง ต้องเป็น https, .m3u8 หรือ CID ของ IPFS");
          return;
        }
        sourceType = "url";
        src = value;
      } else {
        const key = sanitizeHddKey(value);
        if (!key) {
          toast("พาธไฟล์ไม่ถูกต้อง ต้องเป็นพาธสัมพัทธ์ในโฟลเดอร์ที่อนุญาต (ห้าม .. หรือพาธเต็ม)");
          return;
        }
        sourceType = "hdd";
        hddKey = key;
      }
    }
    try {
      await saveEpisode({
        data: {
          id: episode.id,
          titleId: movie.id,
          no: epNo,
          title: episode.title ?? `ตอนที่ ${epNo}`,
          dur: episode.dur,
          durationMinutes: episode.durationMinutes ?? null,
          src,
          subtitle: episode.subtitle ?? "",
          sourceType,
          fallbackUrl: episode.fallback ?? "",
          hddKey,
          subtitles: (episode.subtitles ?? []).map((t) => `${t.label}|${t.lang}|${t.url}`).join("\n"),
          isVip: episode.isVip ?? false,
          isPublished: episode.isPublished ?? true,
        },
      });
      await getCatalog().then(setCatalog);
      toast(value ? "บันทึกแหล่งไฟล์แล้ว" : "เอาแหล่งไฟล์ออกแล้ว");
    } catch (e) {
      toast(e instanceof Error ? e.message : "บันทึกไฟล์ไม่สำเร็จ");
    }
  }

  async function sendRequest(title: string, type: string, detail: string): Promise<boolean> {
    if (!requireLogin()) return false;
    if (!title.trim()) {
      toast("กรอกชื่อเรื่องก่อน");
      return false;
    }
    try {
      await postRequest({ data: { title, kind: type, detail } });
      toast("ส่งคำขอแล้ว แอดมินจะเห็นในหน้าจัดการ");
      return true;
    } catch (e) {
      toast(e instanceof Error ? e.message : "ส่งคำขอไม่สำเร็จ");
      return false;
    }
  }

  async function sendReport(movie: Movie, ep: number, type: string, note: string) {
    if (!requireLogin()) return;
    try {
      await postReport({ data: { titleId: movie.id, ep, kind: type, note, movie: movie.title } });
      setReport(null);
      toast("ส่งรายงานแล้ว ขอบคุณครับ");
    } catch (e) {
      toast(e instanceof Error ? e.message : "ส่งรายงานไม่สำเร็จ");
    }
  }

  async function removeHistory(titleId: number) {
    try {
      await clearWatchHistory({ data: { titleId } });
      setHistory((rows) => rows.filter((row) => row.titleId !== titleId));
      toast("ลบออกจากประวัติแล้ว");
    } catch (e) {
      toast(e instanceof Error ? e.message : "ลบประวัติไม่สำเร็จ");
    }
  }

  async function clearHistory() {
    if (!window.confirm("ล้างประวัติการดูทั้งหมด?")) return;
    try {
      await clearWatchHistory({ data: {} });
      setHistory([]);
      toast("ล้างประวัติการดูแล้ว");
    } catch (e) {
      toast(e instanceof Error ? e.message : "ล้างประวัติไม่สำเร็จ");
    }
  }

  function openSearch() {
    if (view.name !== "home" && view.name !== "browse") go({ name: "home" });
    window.setTimeout(() => searchRef.current?.focus(), 50);
  }

  function onQuery(value: string) {
    setQuery(value);
    if (value.trim()) {
      setFilters(DEFAULT_FILTERS);
      if (view.name !== "home") setView({ name: "home" });
    }
  }

  const filtersClean =
    filters.cat === "ทั้งหมด" &&
    filters.genre === "ทั้งหมด" &&
    filters.score === "0" &&
    filters.year === "ทั้งหมด";
  const browseCat = view.name === "browse" ? view.cat : null;
  const visible = useMemo(
    () => filterMovies(catalog, browseCat, filters, query),
    [catalog, browseCat, filters, query],
  );

  const continueItems = useMemo<ContinueEntry[]>(
    () =>
      buildContinueWatching(history, { limit: 10 })
        .map((row) => {
          const movie = movieById(catalog, row.titleId);
          return movie ? { movie, ep: row.ep, percent: row.percent } : null;
        })
        .filter((item): item is ContinueEntry => Boolean(item)),
    [history, catalog],
  );
  const trending = useMemo(() => sortTrending(catalog, 8), [catalog]);
  const watchedMovie = view.name === "watch" ? movieById(catalog, view.id) : undefined;
  const similar = useMemo(
    () => (watchedMovie ? similarTitles(catalog, watchedMovie, 8) : []),
    [catalog, watchedMovie],
  );

  const unlocked = (movie: Movie) =>
    !movie.vip || mine?.role === "admin" || Boolean(mine?.vip) || Boolean(mine?.unlocks.includes(movie.id));

  const cats = ["ทั้งหมด", ...new Set(catalog.map((m) => m.cat))];
  const genres = ["ทั้งหมด", ...new Set(catalog.map((m) => m.genre))];
  const years = ["ทั้งหมด", ...new Set([...catalog.map((m) => String(m.year)), "2026", "2025", "2024", "2023"])].sort((a, b) =>
    a === "ทั้งหมด" ? -1 : b === "ทั้งหมด" ? 1 : Number(b) - Number(a),
  );
  const filterBits = [
    filters.cat !== "ทั้งหมด" ? filters.cat : null,
    filters.genre !== "ทั้งหมด" ? filters.genre : null,
    filters.score !== "0" ? `คะแนน ${filters.score}+` : null,
    filters.year !== "ทั้งหมด" ? `ปี ${filters.year}` : null,
  ].filter((part): part is string => Boolean(part));
  const headingText = query.trim()
    ? `ผลการค้นหา “${query.trim()}”`
    : view.name === "browse"
      ? `${view.cat} หมวดหมู่หนัง`
      : filterBits.length
        ? `${filterBits.join(" · ")} หมวดหมู่หนัง`
        : "แนะนำสำหรับคุณ";

  return (
    <div data-theme={db.light ? "light" : "dark"} className="min-h-dvh bg-bg text-fg">
      <header className="sticky top-0 z-30 border-b border-line bg-bg/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center gap-2 px-3 py-2.5 sm:gap-3 sm:px-5">
          <button
            type="button"
            className="grid size-11 place-items-center rounded-xl text-fg lg:hidden"
            aria-label="เปิดหมวดหมู่"
            onClick={() => setDrawer(true)}
          >
            <Menu className="size-6" />
          </button>
          <button type="button" onClick={() => go({ name: "home" })} className="shrink-0 text-base font-extrabold tracking-tight sm:text-xl">
            <span className="text-accent-2">Chem</span>
            <span className="text-gold">Stream+</span>
          </button>
          <nav className="ml-2 hidden items-center gap-1 lg:flex">
            <TopLink on={view.name === "home"} onClick={() => go({ name: "home" })}>หน้าแรก</TopLink>
            <TopLink on={view.name === "browse" && view.cat === "หนัง"} onClick={() => go({ name: "browse", cat: "หนัง" })}>หนัง</TopLink>
            <TopLink on={view.name === "browse" && view.cat === "ซีรี่ย์เกาหลี"} onClick={() => go({ name: "browse", cat: "ซีรี่ย์เกาหลี" })}>ซีรีส์</TopLink>
            <TopLink gold on={view.name === "vip"} onClick={() => go({ name: "vip" })}>VIP</TopLink>
            <TopLink on={view.name === "points"} onClick={() => go({ name: "points" })}>แลกแต้ม</TopLink>
            <TopLink on={view.name === "contact"} onClick={() => go({ name: "contact" })}>ติดต่อลงโฆษณา</TopLink>
          </nav>
          <div className="ml-auto flex min-w-0 flex-1 items-center justify-end gap-1.5 sm:gap-2">
            <label className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-full border border-line bg-panel-2 px-3 sm:max-w-56">
              <Search className="size-4 shrink-0 text-accent-2" />
              <input
                ref={searchRef}
                value={query}
                onChange={(e) => onQuery(e.target.value)}
                placeholder="ค้นหา..."
                className="w-full min-w-0 bg-transparent text-sm text-fg outline-none placeholder:text-muted"
                aria-label="ค้นหา"
              />
            </label>
            <button
              type="button"
              onClick={() => toast(me ? `แต้มสะสมของคุณ ${me.coins}` : "สมัครสมาชิกเพื่อเริ่มสะสมแต้ม")}
              className="flex h-11 shrink-0 items-center gap-1.5 rounded-full border border-gold bg-gold/10 px-2.5 font-bold text-gold sm:px-3"
            >
              <Coins className="size-4" />
              <span>{me?.coins ?? 0}</span>
            </button>
            <button
              type="button"
              aria-label={me ? "โปรไฟล์" : "เข้าสู่ระบบ"}
              onClick={() => go(me ? { name: "profile" } : { name: "auth" })}
              className="relative grid size-10 shrink-0 place-items-center rounded-full border-2 border-accent-2 bg-accent text-on-accent sm:size-11"
            >
              <UserRound className="size-5" />
              {mine && mine.unread > 0 ? (
                <span className="absolute -right-1 -top-1 grid min-w-5 place-items-center rounded-full bg-danger px-1 text-xs font-bold leading-5 text-white">{mine.unread}</span>
              ) : null}
            </button>
          </div>
        </div>
      </header>

      {drawer ? (
        <button
          type="button"
          aria-label="ปิดหมวดหมู่"
          className="fixed inset-0 z-40 bg-bg/70 lg:hidden"
          onClick={() => setDrawer(false)}
        />
      ) : null}
      <aside
        className={clsx(
          "fixed inset-y-0 left-0 z-50 w-72 overflow-y-auto border-r border-line bg-panel p-4 transition-transform lg:hidden",
          drawer ? "translate-x-0" : "-translate-x-full",
        )}
      >
        <button type="button" className="mb-3 flex items-center gap-2 text-sm text-muted" onClick={() => setDrawer(false)}>
          <X className="size-4" /> ปิด
        </button>
        <Accordion
          open={openAcc}
          setOpen={setOpenAcc}
          onPick={(sub) => {
            if (sub === "ขอหนัง") go({ name: "request" });
            else if (sub === "วิธีแก้ดูไม่ได้") go({ name: "faq" });
            else go({ name: "browse", cat: sub });
          }}
        />
        <button type="button" className="mt-3 h-11 w-full rounded-xl bg-accent font-semibold text-on-accent" onClick={() => go({ name: "request" })}>
          ขอหนัง
        </button>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <button type="button" className="h-11 rounded-xl border border-gold text-sm font-semibold text-gold" onClick={() => go({ name: "vip" })}>VIP</button>
          <button type="button" className="h-11 rounded-xl border border-line text-sm" onClick={() => go({ name: "points" })}>แลกแต้ม</button>
        </div>
      </aside>

      <div className="mx-auto grid max-w-7xl gap-5 px-3 py-4 pb-28 sm:px-5 lg:grid-cols-[15.5rem_minmax(0,1fr)] lg:pb-10">
        <aside className="sticky top-20 hidden self-start lg:block">
          <button type="button" className="mb-3 h-11 w-full rounded-xl bg-accent font-semibold text-on-accent" onClick={() => go({ name: "request" })}>
            ขอหนัง
          </button>
          <div className="mb-3 grid grid-cols-2 gap-2">
            <button type="button" className="h-11 rounded-xl border border-gold text-sm font-semibold text-gold" onClick={() => go({ name: "vip" })}>VIP</button>
            <button type="button" className="h-11 rounded-xl border border-line text-sm" onClick={() => go({ name: "points" })}>แลกแต้ม</button>
          </div>
          <Accordion
            open={openAcc}
            setOpen={setOpenAcc}
            onPick={(sub) => {
              if (sub === "ขอหนัง") go({ name: "request" });
              else if (sub === "วิธีแก้ดูไม่ได้") go({ name: "faq" });
              else go({ name: "browse", cat: sub });
            }}
          />
        </aside>
        {/* min-w-0: the grid column must be allowed to shrink below the carousel
            track's intrinsic width, otherwise every child lays out wider than the
            phone viewport and the dots/filters get clipped off-screen. */}
        <main className="min-w-0">
          {view.name === "home" || view.name === "browse" ? (
            <Library
              featured={view.name === "home" && !query && filtersClean}
              continueItems={continueItems}
              onContinue={(id, ep) => go({ name: "watch", id, ep })}
              trending={trending}
              title={headingText}
              movies={visible}
              featuredItems={initialFeatured}
              draft={draft}
              setDraft={setDraft}
              cats={cats}
              genres={genres}
              years={years}
              onApply={() => {
                setFilters(draft);
                setQuery("");
                if (view.name !== "home") setView({ name: "home" });
              }}
              onOpen={(id) => go({ name: "watch", id, ep: 1 })}
              onRequest={() => go({ name: "request" })}
            />
          ) : null}
          {view.name === "watch" ? (
            movieById(catalog, view.id) ? (
            <Watch
              seoLead={seoLead}
              movie={movieById(catalog, view.id) as Movie}
              ep={view.ep}
              db={db}
              me={me}
              locked={!unlocked(movieById(catalog, view.id) as Movie)}
              onEp={(ep) => go({ name: "watch", id: view.id, ep })}
              onLike={() => void toggleList("likes", view.id)}
              onLater={() => void toggleList("later", view.id)}
              onLight={() => {
                const next = !light;
                setLight(next);
                localStorage.setItem("cs_light", next ? "1" : "0");
                toast(next ? "เปิดโหมดแสงสว่าง" : "กลับโหมดมืด");
              }}
              onReport={() => setReport({ id: view.id, ep: view.ep })}
              onComment={(text) => void addComment(view.id, text)}
              ratings={ratings[String(view.id)]}
              onRate={(input) => void submitRating(view.id, input)}
              onDeleteRating={() => void removeMyRating(view.id)}
              onMoreReviews={() => void loadMoreReviews(view.id)}
              onDone={() => void markDone(view.id, view.ep)}
              onUnlock={() => void unlock(movieById(catalog, view.id) as Movie)}
              onSaveSource={(raw) => void saveSource(movieById(catalog, view.id) as Movie, view.ep, raw)}
              canEditSource={Boolean(me?.role === "admin" && mine?.mfaEnabled)}
              similar={similar}
              onOpenSimilar={(id) => go({ name: "watch", id, ep: 1 })}
              onProgress={(sec) => {
                setPlayhead((p) => ({ ...p, [`${view.id}:${view.ep}`]: sec }));
                if (!session.user) return;
                void saveProgress({ data: { titleId: view.id, ep: view.ep, seconds: sec } }).catch(() => {});
              }}
            />
            ) : (
              <p className="text-muted">ไม่พบเรื่องนี้ในคลัง</p>
            )
          ) : null}
          {view.name === "profile" ? (
            session.isPending ? (
              <div className="h-40 animate-pulse rounded-2xl bg-panel" />
            ) : me ? (
              <Profile
                me={me}
                db={db}
                catalog={catalog}
                mfaEnabled={Boolean(mine?.mfaEnabled)}
                vip={Boolean(mine?.vip)}
                vipUntil={mine?.vipUntil ?? null}
                desk={desk}
                history={history}
                onResume={(id, ep) => go({ name: "watch", id, ep })}
                onRemoveHistory={(titleId) => void removeHistory(titleId)}
                onClearHistory={() => void clearHistory()}
                onOpen={(id) => go({ name: "watch", id, ep: 1 })}
                onLogout={() => void logout()}
                onAdmin={() => go({ name: "admin" })}
                onMineUpdated={(next) => setMine(next)}
                onDeleted={() => {
                  setMine(null);
                  setDesk(null);
                  go({ name: "home" });
                  toast("ลบบัญชีและข้อมูลส่วนตัวแล้ว");
                }}
              />
            ) : (
              <AuthPanel />
            )
          ) : null}
          {view.name === "auth" ? <AuthPanel /> : null}
          {view.name === "request" ? <RequestForm onSend={sendRequest} /> : null}
          {view.name === "contact" ? <Contact ads={settings.ads} /> : null}
          {view.name === "faq" ? <Faq items={settings.faq} /> : null}
          {view.name === "vip" ? (
            <VipDesk
              movies={catalog.filter((m) => m.vip)}
              coins={me?.coins ?? null}
              memberVip={Boolean(mine?.vip)}
              until={mine?.vipUntil ?? null}
              onOpen={(id) => go({ name: "watch", id, ep: 1 })}
            />
          ) : null}
          {view.name === "points" ? (
            <PointsDesk
              coins={me?.coins ?? null}
              signedIn={Boolean(me)}
              movies={catalog.filter((m) => m.vip)}
              onOpen={(id) => go({ name: "watch", id, ep: 1 })}
              onAuth={() => go({ name: "auth" })}
            />
          ) : null}
          {view.name === "admin" ? (
            mine?.role === "admin" ? (
              mine.mfaEnabled ? (
                <AdminDesk
                  onToast={toast}
                  onChanged={() => {
                    void getCatalog().then(setCatalog).catch(() => {});
                  }}
                />
              ) : (
                <section className="mx-auto flex max-w-lg flex-col gap-3 rounded-2xl border border-gold/40 bg-panel p-5 text-center">
                  <Shield className="mx-auto size-8 text-gold" />
                  <h1 className="text-xl font-extrabold">ต้องเปิดใช้ 2FA ก่อน</h1>
                  <p className="text-sm leading-relaxed text-muted">
                    บัญชีแอดมินต้องยืนยันตัวตน 2 ขั้นก่อนใช้หน้าแอดมิน เพื่อไม่ให้รหัสผ่านที่หลุดไปเปิดจัดการเว็บได้
                    เปิดที่โปรไฟล์ → ความปลอดภัยของบัญชี แล้วกรอกรหัสจากแอปยืนยันตัวตน
                  </p>
                  <button
                    type="button"
                    className="h-11 rounded-xl bg-accent px-4 font-semibold text-on-accent"
                    onClick={() => go({ name: "profile" })}
                  >
                    ไปที่โปรไฟล์ → ความปลอดภัยของบัญชี
                  </button>
                </section>
              )
            ) : (
              <section className="mx-auto flex max-w-md flex-col items-center gap-3 rounded-2xl border border-line bg-panel p-6 text-center">
                <p className="text-4xl font-extrabold text-muted">404</p>
                <h1 className="text-xl font-extrabold">ไม่พบหน้าที่คุณต้องการ</h1>
                <p className="text-sm text-muted">ลิงก์นี้อาจถูกย้ายหรือไม่มีอยู่จริง</p>
                <button
                  type="button"
                  className="h-11 rounded-xl bg-accent px-4 font-semibold text-on-accent"
                  onClick={() => go({ name: "home" })}
                >
                  กลับหน้าแรก
                </button>
              </section>
            )
          ) : null}
        </main>
      </div>

      <ChatWidget
        enabled={settings.chatEnabled}
        welcome={settings.chatWelcome}
        signedIn={Boolean(session.user)}
      />

      <footer className="border-t border-line px-4 py-6 text-center text-xs leading-relaxed text-muted">
        ChemStream+ · เนื้อหาจากคลังของคุณเอง · เสิร์ฟผ่าน IPFS / Tor ได้
      </footer>

      <nav className="fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-panel/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md lg:hidden">
        <Dock on={drawer} icon={<FolderOpen />} label="หมวดหมู่" onClick={() => setDrawer(true)} />
        <Dock on={false} icon={<Search />} label="ค้นหา" onClick={openSearch} />
        <Dock on={view.name === "home"} icon={<House />} label="หน้าแรก" onClick={() => go({ name: "home" })} />
        <Dock on={view.name === "profile"} icon={<UserRound />} label="โปรไฟล์" onClick={() => go(me ? { name: "profile" } : { name: "auth" })} />
        <Dock on={view.name === "auth"} icon={<KeyRound />} label={me ? "บัญชี" : "เข้าสู่ระบบ"} onClick={() => go(me ? { name: "profile" } : { name: "auth" })} />
      </nav>

      {toastMsg ? (
        <div className="fixed bottom-24 left-1/2 z-50 -translate-x-1/2 rounded-full bg-accent px-5 py-2.5 text-sm font-medium text-on-accent shadow-lg">
          {toastMsg}
        </div>
      ) : null}

      {report ? (
        <ReportModal
          onClose={() => setReport(null)}
          onSend={(type, note) => {
            const movie = movieById(catalog, report.id);
            if (movie) sendReport(movie, report.ep, type, note);
          }}
        />
      ) : null}
    </div>
  );
}

function TopLink({ children, on, gold, onClick }: { children: ReactNode; on?: boolean; gold?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={clsx(
        "rounded-lg px-3 py-2 text-sm",
        gold ? "font-bold text-gold" : on ? "bg-panel-2 text-fg" : "text-muted hover:bg-panel-2 hover:text-fg",
      )}
    >
      {children}
    </button>
  );
}

function Dock({ icon, label, on, onClick }: { icon: ReactNode; label: string; on: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={clsx(
        "flex min-h-14 flex-1 flex-col items-center justify-center gap-1 px-1 py-2 text-xs leading-none",
        on ? "text-gold" : "text-muted",
      )}
    >
      <span className="[&_svg]:size-5">{icon}</span>
      {label}
    </button>
  );
}

function Accordion({ open, setOpen, onPick }: { open: number; setOpen: (n: number) => void; onPick: (sub: string) => void }) {
  return (
    <div className="flex flex-col gap-2">
      {MENU.map((group, i) => {
        const isOpen = open === i;
        return (
          <section key={group.h} className="overflow-hidden rounded-xl border border-line bg-panel">
            <button
              type="button"
              className="flex w-full items-center justify-between px-3 py-3 text-left text-sm font-semibold"
              aria-expanded={isOpen}
              onClick={() => setOpen(isOpen ? -1 : i)}
            >
              {group.h}
              <ChevronRight className={clsx("size-4 text-muted transition-transform", isOpen && "rotate-90")} />
            </button>
            {isOpen ? (
              <div className="pb-1">
                {group.subs.map((sub) => (
                  <button
                    key={sub}
                    type="button"
                    className="block w-full px-4 py-2.5 text-left text-sm text-muted hover:bg-panel-2 hover:text-accent-2"
                    onClick={() => onPick(sub)}
                  >
                    {sub}
                  </button>
                ))}
              </div>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}

function Library({
  featured,
  continueItems,
  onContinue,
  trending,
  title,
  movies,
  featuredItems,
  draft,
  setDraft,
  cats,
  genres,
  years,
  onApply,
  onOpen,
  onRequest,
}: {
  featured: boolean;
  continueItems: ContinueEntry[];
  onContinue: (id: number, ep: number) => void;
  trending: Movie[];
  title: string;
  movies: Movie[];
  featuredItems: FeaturedCard[];
  draft: Filters;
  setDraft: (f: Filters) => void;
  cats: string[];
  genres: string[];
  years: string[];
  onApply: () => void;
  onOpen: (id: number) => void;
  onRequest: () => void;
}) {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="sr-only">ดูหนัง ซีรีส์ พากย์ไทย/ซับไทย HD ฟรี</h1>
      {featured ? <FeaturedCarousel items={featuredItems} /> : null}
      {featured ? <ContinueShelf items={continueItems} onOpen={onContinue} /> : null}

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Select label="คลังหนัง" value={draft.cat} options={cats} onChange={(cat) => setDraft({ ...draft, cat })} />
        <Select label="หมวดหมู่ทั้งหมด" value={draft.genre} options={genres} onChange={(genre) => setDraft({ ...draft, genre })} />
        <Select
          label="เลือกจากคะแนน"
          value={draft.score}
          options={["0", "7", "8", "9"]}
          labels={["ทุกคะแนน", "7+", "8+", "9+"]}
          onChange={(score) => setDraft({ ...draft, score })}
        />
        <Select label="เลือกจากปี" value={draft.year} options={years} onChange={(year) => setDraft({ ...draft, year })} />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="h-11 w-fit rounded-xl bg-accent px-5 font-semibold text-on-accent" onClick={onApply}>
          ค้นหาแบบเลือกเอง
        </button>
        <Link to="/genres" className="text-sm text-muted underline-offset-4 hover:text-gold hover:underline">
          ดูหมวดหมู่ทั้งหมด ›
        </Link>
      </div>

      {featured && trending.length >= 4 ? (
        <Shelf title="กำลังมาแรง" movies={trending} onOpen={onOpen} />
      ) : null}

      <div className="flex items-end justify-between gap-3">
        <h2 className="text-lg font-bold">{title}</h2>
        <p className="text-xs text-muted">พบ {movies.length} เรื่อง</p>
      </div>

      {movies.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line px-4 py-12 text-center">
          <p className="text-muted">ยังไม่มีเรื่องในหมวดนี้</p>
          <button type="button" className="mt-4 h-11 rounded-xl bg-accent px-5 font-semibold text-on-accent" onClick={onRequest}>
            ส่งคำขอหนัง
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
          {movies.map((m) => (
            <Card key={m.id} movie={m} onOpen={() => onOpen(m.id)} />
          ))}
        </div>
      )}
    </div>
  );
}

function Select({
  label,
  value,
  options,
  labels,
  onChange,
}: {
  label: string;
  value: string;
  options: string[];
  labels?: string[];
  onChange: (v: string) => void;
}) {
  return (
    <label className="flex flex-col gap-1 text-xs text-muted">
      {label}
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-11 rounded-xl border border-line bg-panel px-3 text-sm text-fg"
      >
        {options.map((opt, i) => (
          <option key={opt} value={opt}>{labels?.[i] ?? opt}</option>
        ))}
      </select>
    </label>
  );
}

function Card({ movie, onOpen }: { movie: Movie; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className="cs-lift overflow-hidden rounded-xl border border-line bg-panel text-left transition-transform duration-200 hover:-translate-y-1 hover:border-accent">
      <span className="relative block aspect-[2/3]">
        <img src={movie.poster} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" />
        <span className="absolute top-2 left-2"><Badge vip={movie.vip} /></span>
        <span className="absolute top-2 right-2 rounded-md bg-bg/80 px-2 py-0.5 text-xs font-semibold">{movie.region}</span>
        <span className="absolute inset-x-0 bottom-0 flex gap-1 overflow-hidden bg-gradient-to-t from-bg/95 to-transparent p-2">
          {movie.audio.slice(0, 2).map((a) => (
            <span key={a} className={clsx("rounded px-1.5 py-0.5 text-xs font-semibold", a === "Original" ? "bg-panel-2 text-fg" : "bg-accent text-on-accent")}>
              {a}
            </span>
          ))}
        </span>
      </span>
      <span className="block px-2.5 py-2.5">
        <span className="block truncate text-sm font-semibold">{movie.title}</span>
        <span className="mt-0.5 block text-xs text-muted">
          {movie.type} · {movie.year} · {movie.score.toFixed(1)}
          {movie.ratingCount && movie.ratingCount > 0 ? (
            <span className="text-gold"> · ★ {formatAvg(movie.ratingAvg ?? 0)} ({movie.ratingCount})</span>
          ) : null}
        </span>
      </span>
    </button>
  );
}

function Badge({ vip }: { vip: boolean }) {
  return vip ? (
    <span className="rounded-md bg-gold px-2 py-0.5 text-xs font-extrabold text-on-gold">VIP</span>
  ) : (
    <span className="rounded-md bg-ok px-2 py-0.5 text-xs font-extrabold text-on-gold">ฟรี</span>
  );
}

function Watch({
  seoLead,
  movie,
  ep,
  db,
  me,
  locked,
  onEp,
  onLike,
  onLater,
  onLight,
  onReport,
  onComment,
  ratings,
  onRate,
  onDeleteRating,
  onMoreReviews,
  onDone,
  onUnlock,
  onSaveSource,
  canEditSource,
  similar,
  onOpenSimilar,
  onProgress,
}: {
  seoLead?: ReactNode;
  similar: Movie[];
  onOpenSimilar: (id: number) => void;
  movie: Movie;
  ep: number;
  db: Persist;
  me: Account | null;
  locked: boolean;
  onEp: (ep: number) => void;
  onLike: () => void;
  onLater: () => void;
  onLight: () => void;
  onReport: () => void;
  onComment: (text: string) => void;
  ratings?: TitleRatings;
  onRate: (input: { stars: number; review: string; spoiler: boolean }) => void;
  onDeleteRating: () => void;
  onMoreReviews: () => void;
  onDone: () => void;
  onUnlock: () => void;
  onSaveSource: (raw: string) => void;
  /** Only a signed-in admin with 2FA on sees the source editor. */
  canEditSource: boolean;
  onProgress: (sec: number) => void;
}) {
  const episode = movie.eps.find((item) => item.no === ep) ?? movie.eps[0];
  const index = episode ? movie.eps.findIndex((item) => item.no === episode.no) : -1;
  const prev = index > 0 ? movie.eps[index - 1] : undefined;
  const nextEp = index >= 0 && index < movie.eps.length - 1 ? movie.eps[index + 1] : undefined;
  const playingNo = episode?.no ?? ep;
  const raw = episode?.src || "";
  const mediaSourceId = episode?.mediaSourceId ?? null;
  const fallback = episode?.fallback || "";
  const sourceType = episode?.sourceType ?? "url";
  const durationLabel = episode?.durationMinutes
    ? `${episode.durationMinutes} นาที`
    : episode?.dur || movie.runtime || "—";
  // Subtitle tracks: episode.subtitles first, then the legacy single subtitle.
  const subtitleTracks = useMemo<SubtitleTrack[]>(() => {
    const list: SubtitleTrack[] = (episode?.subtitles ?? []).map((track) => ({
      label: track.label,
      lang: track.lang,
      url: track.url,
      mediaSourceId: track.mediaSourceId,
      default: track.default,
    }));
    if (episode?.subtitle) {
      list.push({
        label: "ไทย",
        lang: "th",
        url: episode.subtitle,
        default: list.length === 0,
      });
    }
    return list;
  }, [episode?.id, episode?.subtitle, episode?.subtitles]);
  const playerEpisodes = useMemo(
    () =>
      movie.eps.map((item) => ({
        no: item.no,
        title: item.title,
        hasFile: Boolean(item.src || item.mediaSourceId || item.fallback),
      })),
    [movie.eps],
  );
  const liked = Boolean(me && (db.likes[me.user] ?? []).includes(movie.id));
  const later = Boolean(me && (db.later[me.user] ?? []).includes(movie.id));
  const done = Boolean(me && (db.done[me.user] ?? []).includes(movie.id * 100 + playingNo));
  const comments = db.comments[String(movie.id)] ?? [];
  const owner = db.session ?? "guest";
  const progress = db.progress[owner]?.[`${movie.id}:${playingNo}`] ?? 0;
  const [draft, setDraft] = useState("");
  const [starDraft, setStarDraft] = useState(ratings?.mine?.stars ?? 0);
  const [reviewDraft, setReviewDraft] = useState(ratings?.mine?.review ?? "");
  const [spoilerDraft, setSpoilerDraft] = useState(ratings?.mine?.spoiler ?? false);
  const [source, setSource] = useState(sourceType === "url" ? raw : "");

  // A finished save (or a fresh load) replaces the draft with the stored values.
  useEffect(() => {
    setStarDraft(ratings?.mine?.stars ?? 0);
    setReviewDraft(ratings?.mine?.review ?? "");
    setSpoilerDraft(ratings?.mine?.spoiler ?? false);
  }, [ratings?.mine?.stars, ratings?.mine?.review, ratings?.mine?.spoiler]);

  useEffect(() => setSource(sourceType === "url" ? raw : ""), [raw, sourceType]);

  useEffect(() => {
    if (!movie.eps.length) return;
    if (!movie.eps.some((item) => item.no === ep)) onEp(movie.eps[0].no);
  }, [movie.id, ep, movie.eps, onEp]);

  return (
    <article className="mx-auto flex max-w-3xl flex-col gap-4">
      {seoLead}
      {locked ? (
        <div className="relative overflow-hidden rounded-2xl border border-line bg-panel">
          <div className="relative aspect-video">
            <img src={movie.poster} alt="" className="h-full w-full object-cover opacity-40" />
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center">
              <Lock className="size-8 text-gold" />
              <p className="font-bold">เรื่องนี้เป็น VIP</p>
              <p className="text-sm text-muted">ใช้ {movie.price} แต้มเพื่อปลดล็อกทั้งเรื่อง</p>
              <button type="button" className="h-11 rounded-xl bg-gold px-5 font-bold text-on-gold" onClick={onUnlock}>
                {me ? `ปลดล็อก ${movie.price} แต้ม` : "เข้าสู่ระบบเพื่อปลดล็อก"}
              </button>
            </div>
          </div>
        </div>
      ) : (
        <VideoPlayer
          primarySrc={raw}
          fallbackSrc={fallback}
          mediaSourceId={mediaSourceId}
          poster={movie.poster}
          title={movie.title}
          episodeNo={playingNo}
          episodeTitle={episode?.title}
          sourceType={sourceType}
          sourceLabel={SOURCE_LABELS[sourceType]}
          subtitleTracks={subtitleTracks}
          episodes={playerEpisodes}
          savedTime={progress}
          onProgress={onProgress}
          onSelectEpisode={onEp}
          onEnded={() => {
            // Auto-next: mark this episode watched, then continue the series.
            onDone();
            if (nextEp) onEp(nextEp.no);
          }}
        />
      )}

      <section className="rounded-2xl border border-line bg-panel p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-bold">{movie.title}</h2>
          <p className="text-sm text-muted">กำลังเล่นตอนที่ {playingNo} จาก {movie.eps.length} ตอน · {durationLabel}</p>
        </div>
        <div className="mb-3 flex max-h-40 flex-wrap gap-2 overflow-y-auto">
          {movie.eps.map((item) => {
            const isDone = Boolean(me && (db.done[me.user] ?? []).includes(movie.id * 100 + item.no));
            return (
              <button
                key={item.no}
                type="button"
                onClick={() => onEp(item.no)}
                title={item.title || `ตอนที่ ${item.no}`}
                aria-label={`ตอนที่ ${item.no}${item.title ? ` ${item.title}` : ""}`}
                className={clsx(
                  "h-10 min-w-14 rounded-lg border px-3 text-sm",
                  item.no === playingNo ? "border-accent bg-accent font-bold text-on-accent" : "border-line bg-panel-2 text-muted",
                )}
              >
                {item.no}{isDone ? " ✓" : ""}
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={!prev} className="inline-flex h-11 items-center gap-1 rounded-xl border border-line px-4 text-sm disabled:opacity-40" onClick={() => prev && onEp(prev.no)}>
            <ChevronLeft className="size-4" /> ตอนก่อนหน้า
          </button>
          <button type="button" disabled={!nextEp} className="inline-flex h-11 items-center gap-1 rounded-xl border border-line px-4 text-sm disabled:opacity-40" onClick={() => nextEp && onEp(nextEp.no)}>
            ตอนต่อไป <ChevronRight className="size-4" />
          </button>
          <button type="button" className="h-11 rounded-xl border border-line px-4 text-sm" onClick={onDone}>
            {done ? "ดูจบแล้ว" : "ทำเครื่องหมายว่าดูจบ"}
          </button>
        </div>
      </section>

      <div className="flex flex-wrap gap-2">
        <Tool on={db.light} icon={db.light ? <SunMedium className="size-4" /> : <Moon className="size-4" />} label="โหมดแสงสว่าง" onClick={onLight} />
        <Tool on={later} icon={<Bookmark className="size-4" />} label="เก็บไว้ชมภายหลัง" onClick={onLater} />
        <Tool on={liked} icon={<Heart className={clsx("size-4", liked && "fill-current")} />} label="เพิ่มเป็นหนังที่ชอบ" onClick={onLike} />
        <Tool on={false} icon={<TriangleAlert className="size-4" />} label="แจ้งหนังเสีย" danger onClick={onReport} />
      </div>

      <div className="flex flex-wrap gap-2 text-xs text-muted">
        <span className="rounded-full border border-line px-3 py-1">{movie.parentCat ? `${movie.parentCat} / ` : ""}{movie.cat}</span>
        <span className="rounded-full border border-line px-3 py-1">{movie.type} / Episode {playingNo}</span>
        <span className="rounded-full border border-line px-3 py-1">⏱ {durationLabel}</span>
        <span className="rounded-full border border-line px-3 py-1">แหล่ง: {SOURCE_LABELS[sourceType]}</span>
        <span className="rounded-full border border-line px-3 py-1">ปี {movie.year}</span>
        {movie.audio.map((a) => (
          <span key={a} className="rounded-full border border-line px-3 py-1">{a}</span>
        ))}
        <button type="button" className="inline-flex items-center gap-1 rounded-full border border-line px-3 py-1" onClick={() => document.getElementById("commentBox")?.scrollIntoView({ behavior: "smooth" })}>
          <MessageSquare className="size-3.5" /> {comments.length} คอมเม้นท์
        </button>
      </div>

      <section className="rounded-2xl border border-line bg-panel p-4 text-sm leading-relaxed">
        <h2 className="mb-2 font-bold">ข้อมูลภาพยนตร์</h2>
        {movie.full}
      </section>

      {/* The SEO page already renders its own related list; this is the fallback
          for the in-app render before that route takes over. */}
      {!seoLead && similar.length > 0 ? (
        <section>
          <h2 className="mb-3 font-bold">เรื่องที่เกี่ยวข้อง</h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
            {similar.map((item) => (
              <Card key={item.id} movie={item} onOpen={() => onOpenSimilar(item.id)} />
            ))}
          </div>
        </section>
      ) : null}

      {me?.role === "admin" && canEditSource ? (
        <form
          className="rounded-2xl border border-line bg-panel p-4"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            onSaveSource(source);
          }}
        >
          <label className="mb-2 flex items-center gap-2 text-sm font-semibold">
            <Shield className="size-4 text-accent-2" /> แหล่งไฟล์ตอนนี้
          </label>
          <p className="mb-3 text-xs leading-relaxed text-muted">
            วางลิงก์ mp4/m3u8 หรือ CID ของ IPFS หรือพาธไฟล์สัมพัทธ์บน HDD (เว้นว่างเพื่อเอาแหล่งไฟล์ออก)
            {sourceType !== "url" ? ` · ตอนนี้เล่นจาก${SOURCE_LABELS[sourceType]} ใส่ค่าใหม่ที่นี่ได้เลย` : ""}
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              className={field}
              value={source}
              onChange={(e) => setSource(e.target.value)}
              placeholder={sourceType === "url" ? "https://… หรือ Qm…" : "Movies/ep.mp4 หรือ https://…"}
            />
            <button type="submit" className="h-12 shrink-0 rounded-xl bg-accent px-4 font-semibold text-on-accent">บันทึก</button>
          </div>
        </form>
      ) : null}

      <section className="rounded-2xl border border-line bg-panel p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-bold">คะแนนและรีวิว</h2>
          {ratings && ratings.count > 0 ? (
            <p className="text-sm text-muted">
              <span className="font-bold text-gold">★ {formatAvg(ratings.avg)}</span> · {ratings.count} คนให้คะแนน
            </p>
          ) : (
            <p className="text-sm text-muted">ยังไม่มีใครให้คะแนน — เป็นคนแรกได้เลย</p>
          )}
        </div>

        <div className="mt-3 flex flex-col gap-2">
          <StarPicker value={starDraft} onChange={setStarDraft} />
          <textarea
            className={clsx(field, "min-h-20")}
            value={reviewDraft}
            maxLength={1000}
            onChange={(e) => setReviewDraft(e.target.value)}
            placeholder={me ? "เล่ารีวิวสั้น ๆ (ไม่บังคับ)…" : "เข้าสู่ระบบเพื่อให้คะแนน"}
          />
          <label className="flex items-center gap-2 text-xs text-muted">
            <input type="checkbox" checked={spoilerDraft} onChange={(e) => setSpoilerDraft(e.target.checked)} />
            รีวิวนี้มีสปอยล์ (ซ่อนไว้จนกว่าคนอ่านจะกดเปิด)
          </label>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={starDraft === 0}
              className="inline-flex h-11 items-center gap-2 rounded-xl bg-accent px-4 font-semibold text-on-accent disabled:opacity-50"
              onClick={() => onRate({ stars: starDraft, review: reviewDraft, spoiler: spoilerDraft })}
            >
              <Star className="size-4" /> {ratings?.mine ? "อัปเดตคะแนน" : "ส่งคะแนน"}
            </button>
            {ratings?.mine ? (
              <button
                type="button"
                className="inline-flex h-11 items-center rounded-xl border border-line px-4 text-sm"
                onClick={onDeleteRating}
              >
                ลบคะแนนของฉัน
              </button>
            ) : null}
          </div>
        </div>

        <div className="mt-4 flex flex-col gap-2">
          {ratings && ratings.reviews.length > 0 ? (
            ratings.reviews.map((row) => <ReviewItem key={row.id} row={row} />)
          ) : null}
          {ratings && ratings.reviews.length < ratings.total ? (
            <button
              type="button"
              className="h-10 self-start rounded-xl border border-line px-4 text-sm"
              onClick={onMoreReviews}
            >
              ดูรีวิวเพิ่ม
            </button>
          ) : null}
        </div>
      </section>

      <section id="commentBox">
        <h2 className="mb-2 font-bold">คอมเม้นต์</h2>
        <textarea
          className={clsx(field, "min-h-24")}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={me ? "เขียนความเห็น…" : "เข้าสู่ระบบเพื่อคอมเม้น"}
        />
        <button
          type="button"
          className="mt-2 inline-flex h-11 items-center gap-2 rounded-xl bg-accent px-4 font-semibold text-on-accent"
          onClick={() => {
            onComment(draft);
            setDraft("");
          }}
        >
          <Send className="size-4" /> ส่งคอมเม้น
        </button>
        <div className="mt-3 flex flex-col gap-2">
          {comments.length === 0 ? <p className="text-sm text-muted">ยังไม่มีคอมเม้น เป็นคนแรกได้เลย</p> : null}
          {[...comments].reverse().map((c, i) => (
            <article key={`${c.time}-${i}`} className="rounded-xl bg-panel px-3 py-3 text-sm">
              <p><span className="font-semibold text-accent-2">{c.user}</span> <span className="text-xs text-muted">{c.time}</span></p>
              <p className="mt-1 leading-relaxed">{c.text}</p>
            </article>
          ))}
        </div>
      </section>
    </article>
  );
}


/** Read-only stars; empty stars stay visible so the row never shifts. */
function Stars({ value, className }: { value: number; className?: string }) {
  return (
    <span className={clsx("tracking-tight", className)} aria-label={`${formatAvg(value)} จาก 5 ดาว`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <span key={n} className={n <= Math.round(value) ? "text-gold" : "text-muted"}>
          ★
        </span>
      ))}
    </span>
  );
}

function StarPicker({ value, onChange }: { value: number; onChange: (stars: number) => void }) {
  return (
    <div className="flex items-center gap-1" role="group" aria-label="ให้คะแนน 1 ถึง 5 ดาว">
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          aria-label={`${n} ดาว`}
          aria-pressed={value === n}
          className={clsx("text-2xl leading-none", n <= value ? "text-gold" : "text-muted hover:text-gold")}
          onClick={() => onChange(n)}
        >
          ★
        </button>
      ))}
      <span className="ml-2 text-sm text-muted">{value > 0 ? `${value}/5` : "ยังไม่ให้คะแนน"}</span>
    </div>
  );
}

function ReviewItem({ row }: { row: import("@/lib/ratings/rating").ReviewRow }) {
  const [revealed, setRevealed] = useState(!row.spoiler);
  return (
    <article className="rounded-xl bg-panel-2 px-3 py-3 text-sm">
      <p className="flex flex-wrap items-center gap-2">
        <span className="font-semibold text-accent-2">{row.user}</span>
        <Stars value={row.stars} className="text-xs" />
        {row.mine ? <span className="rounded bg-accent px-1.5 py-0.5 text-xs text-on-accent">ของฉัน</span> : null}
        <span className="text-xs text-muted">{row.time}</span>
      </p>
      {row.review ? (
        revealed ? (
          <p className="mt-1 whitespace-pre-line leading-relaxed">{row.review}</p>
        ) : (
          <button
            type="button"
            className="mt-1 rounded-lg border border-line px-3 py-1 text-xs text-muted"
            onClick={() => setRevealed(true)}
          >
            ⚠ รีวิวนี้มีสปอยล์ — กดเพื่อแสดง
          </button>
        )
      ) : null}
    </article>
  );
}

function Tool({ icon, label, on, danger, onClick }: { icon: ReactNode; label: string; on: boolean; danger?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={clsx(
        "inline-flex h-11 items-center gap-2 rounded-xl border px-3 text-sm",
        danger ? "border-danger/50 text-danger" : on ? "border-accent text-accent-2" : "border-line text-fg",
      )}
    >
      {icon}
      {label}
    </button>
  );
}

function Profile({
  me,
  db,
  catalog,
  mfaEnabled,
  vip,
  vipUntil,
  desk,
  history,
  onResume,
  onRemoveHistory,
  onClearHistory,
  onOpen,
  onLogout,
  onAdmin,
  onMineUpdated,
  onDeleted,
}: {
  me: Account;
  db: Persist;
  catalog: Movie[];
  history: WatchHistoryRow[];
  onResume: (id: number, ep: number) => void;
  onRemoveHistory: (titleId: number) => void;
  onClearHistory: () => void;
  mfaEnabled: boolean;
  vip: boolean;
  vipUntil: string | null;
  desk: Awaited<ReturnType<typeof getMyDesk>> | null;
  onOpen: (id: number) => void;
  onLogout: () => void;
  onAdmin: () => void;
  onMineUpdated: (mine: Mine) => void;
  onDeleted: () => void;
}) {
  const likes = (db.likes[me.user] ?? []).map((id) => movieById(catalog, id)).filter((m): m is Movie => Boolean(m));
  const later = (db.later[me.user] ?? []).map((id) => movieById(catalog, id)).filter((m): m is Movie => Boolean(m));
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold">โปรไฟล์ · {me.user}</h1>
          <p className="mt-2 text-sm text-gold">{me.coins} แต้ม · {vip ? `VIP ถึง ${vipUntil ?? "—"}` : "ยังไม่ใช่ VIP"} · ชอบ {likes.length} · ดูภายหลัง {later.length}{me.banned ? " · ถูกระงับ" : ""}</p>
        </div>
        <UserButton />
      </div>
      <CheckinCard coins={me.coins} onMineUpdated={onMineUpdated} />
      <VipRedeemCard onMineUpdated={onMineUpdated} />
      {me?.role === "admin" ? (
        <>
          {!mfaEnabled ? (
            <p className="rounded-xl border border-gold/40 bg-gold/10 px-3 py-2 text-xs leading-relaxed text-gold">
              หน้าแอดมินถูกล็อกจนกว่าจะเปิดใช้ 2FA — เปิดที่หัวข้อ “ความปลอดภัยของบัญชี” ด้านล่าง
            </p>
          ) : null}
          <button type="button" className="h-11 w-fit rounded-xl border border-accent px-4 text-sm font-semibold text-accent-2" onClick={onAdmin}>
            ไปหน้าแอดมิน
          </button>
        </>
      ) : null}
      <Shelf title="เรื่องที่ชอบ" movies={likes} onOpen={onOpen} />
      <Shelf title="เก็บไว้ดูภายหลัง" movies={later} onOpen={onOpen} />
      <section>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-bold">ประวัติการดู</h2>
          {history.length > 0 ? (
            <button type="button" className="text-xs text-danger underline-offset-4 hover:underline" onClick={onClearHistory}>
              ล้างประวัติทั้งหมด
            </button>
          ) : null}
        </div>
        {history.length === 0 ? (
          <p className="text-sm text-muted">ยังไม่มีประวัติการดู</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {history.map((row) => (
              <li
                key={`${row.titleId}:${row.ep}`}
                className="flex items-center gap-3 rounded-xl border border-line bg-panel p-2"
              >
                <img src={row.poster} alt="" loading="lazy" className="h-16 w-11 rounded-lg object-cover" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold">{row.title}</p>
                  <p className="mt-0.5 text-xs text-muted">
                    ตอนที่ {row.ep} · ดูแล้ว {Math.round(watchedPercent(row.seconds, row.durationMinutes) * 100)}%
                    {row.done ? " · ดูจบแล้ว" : ""}
                  </p>
                </div>
                <button
                  type="button"
                  className="h-9 shrink-0 rounded-lg bg-accent px-3 text-xs font-semibold text-on-accent"
                  onClick={() => onResume(row.titleId, row.ep)}
                >
                  เล่นต่อ
                </button>
                <button
                  type="button"
                  aria-label={`ลบ ${row.title} ออกจากประวัติ`}
                  className="grid size-9 shrink-0 place-items-center rounded-lg border border-line text-muted hover:text-danger"
                  onClick={() => onRemoveHistory(row.titleId)}
                >
                  <Trash2 className="size-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section>
        <h2 className="mb-3 font-bold">การแจ้งเตือน</h2>
        {!desk || desk.notices.length === 0 ? <p className="text-sm text-muted">ยังไม่มีการแจ้งเตือน</p> : (
          <ul className="flex flex-col gap-2">
            {desk.notices.map((n) => (
              <li key={n.id} className="rounded-xl border border-line bg-panel px-3 py-3 text-sm">{n.body}<br /><span className="text-xs text-muted">{n.time}</span></li>
            ))}
          </ul>
        )}
      </section>
      <section>
        <h2 className="mb-3 font-bold">คำขอหนังของฉัน</h2>
        {!desk || desk.requests.length === 0 ? <p className="text-sm text-muted">ยังไม่ได้ขอเรื่อง</p> : (
          <ul className="flex flex-col gap-2">
            {desk.requests.map((r) => (
              <li key={r.id} className="rounded-xl border border-line bg-panel px-3 py-3 text-sm">{r.title} · {r.kind} · <b className="text-gold">{r.status}</b></li>
            ))}
          </ul>
        )}
      </section>
      <section>
        <h2 className="mb-3 font-bold">รายงานหนังเสียของฉัน</h2>
        {!desk || desk.reports.length === 0 ? <p className="text-sm text-muted">ยังไม่ได้แจ้ง</p> : (
          <ul className="flex flex-col gap-2">
            {desk.reports.map((r) => (
              <li key={r.id} className="rounded-xl border border-line bg-panel px-3 py-3 text-sm">{r.movie_title} ตอน {r.episode_no} · {r.kind} · <b className="text-gold">{r.status}</b></li>
            ))}
          </ul>
        )}
      </section>
      <SecurityPanel />
      <AccountData onDeleted={onDeleted} />
      <button type="button" className="h-11 w-fit rounded-xl border border-danger px-4 text-sm text-danger" onClick={onLogout}>
        ออกจากระบบ
      </button>
    </div>
  );
}

type CheckinState = Awaited<ReturnType<typeof getCheckinStatus>>;

/**
 * Daily check-in card: one claim per day, consecutive-day streak and the live
 * points balance. The claim endpoint uses the verified session only, so no user
 * id is sent from the browser.
 */
function CheckinCard({
  coins,
  onMineUpdated,
}: {
  coins: number;
  onMineUpdated: (mine: Mine) => void;
}) {
  const [status, setStatus] = useState<CheckinState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");

  useEffect(() => {
    let alive = true;
    void getCheckinStatus()
      .then((next) => {
        if (alive) setStatus(next);
      })
      .catch((e: unknown) => {
        if (alive) setError(e instanceof Error ? e.message : "โหลดสถานะเช็คอินไม่สำเร็จ");
      });
    return () => {
      alive = false;
    };
  }, []);

  async function claim() {
    setBusy(true);
    setError("");
    setNote("");
    try {
      const result = await dailyCheckin();
      setStatus(result.checkin);
      onMineUpdated(result.mine);
      setNote(
        result.already
          ? "วันนี้เช็คอินแล้ว กลับมาพรุ่งนี้เพื่อรับแต้มต่อเนื่อง"
          : `เช็คอินสำเร็จ รับ +${result.granted} แต้ม (ต่อเนื่อง ${result.streak} วัน)`,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "เช็คอินไม่สำเร็จ");
    } finally {
      setBusy(false);
    }
  }

  const checked = Boolean(status?.checkedInToday);
  return (
    <section className="rounded-2xl border border-gold/40 bg-gold/5 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 font-bold">
            <Coins className="size-4 text-gold" /> เช็คอินประจำวันรับแต้ม
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-muted">
            เช็คอินได้วันละ 1 ครั้ง รับแต้มทันที ต่อเนื่องได้โบนัสเพิ่ม
          </p>
        </div>
        <p className="text-sm font-bold text-gold">แต้มปัจจุบัน {coins} แต้ม</p>
      </div>
      <div className="mt-3 grid gap-2 text-sm sm:grid-cols-3">
        <p className="rounded-xl border border-line bg-panel px-3 py-2">
          สถานะวันนี้:{" "}
          <b className={checked ? "text-ok" : "text-gold"}>
            {status ? (checked ? "เช็คอินแล้ว" : "ยังไม่เช็คอิน") : "กำลังโหลด…"}
          </b>
        </p>
        <p className="rounded-xl border border-line bg-panel px-3 py-2">
          ต่อเนื่อง: <b className="text-accent-2">{status?.streak ?? 0} วัน</b>
        </p>
        <p className="rounded-xl border border-line bg-panel px-3 py-2">
          รางวัลถัดไป: <b className="text-gold">+{status?.nextPoints ?? 0} แต้ม</b>
        </p>
      </div>
      {status ? (
        <p className="mt-2 text-xs leading-relaxed text-muted">
          แต้มพื้นฐาน {status.basePoints} ต่อวัน
          {status.streakBonus > 0
            ? ` · โบนัสต่อเนื่อง +${status.streakBonus}/วัน (สูงสุด ${status.bonusCap} วัน)`
            : " · ไม่มีโบนัสต่อเนื่อง"}
          {checked ? ` · เช็คอินล่าสุด ${status.today}` : status.nextStreak > 1 ? ` · เช็คอินวันนี้จะต่อเนื่องวันที่ ${status.nextStreak}` : ""}
        </p>
      ) : null}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={busy || !status || checked}
          onClick={() => void claim()}
          className="inline-flex h-11 items-center gap-2 rounded-xl bg-gold px-4 text-sm font-bold text-on-gold disabled:opacity-50"
        >
          <Coins className="size-4" />
          {busy ? "กำลังรับแต้ม…" : checked ? "เช็คอินวันนี้แล้ว" : status ? `เช็คอินรับ +${status.nextPoints} แต้ม` : "กำลังโหลด…"}
        </button>
        {note ? <span role="status" className="text-xs text-accent-2">{note}</span> : null}
        {error ? <span role="alert" className="text-xs text-danger">{error}</span> : null}
      </div>
    </section>
  );
}

/**
 * Account security: TOTP second factor (Better Auth `twoFactor`) and a password
 * change. The admin account should finish enrollment right after the first
 * sign-in; until the first 6-digit code is verified, 2FA stays off.
 */
function SecurityPanel() {
  const { data } = authClient.useSession();
  const enabled = Boolean(data?.user.twoFactorEnabled);
  const [step, setStep] = useState<"idle" | "password" | "confirm" | "disable">("idle");
  const [password, setPassword] = useState("");
  const [curPass, setCurPass] = useState("");
  const [newPass, setNewPass] = useState("");
  const [changeOpen, setChangeOpen] = useState(false);
  const [code, setCode] = useState("");
  const [totp, setTotp] = useState<{ uri: string; secret: string; codes: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  function reset() {
    setStep("idle");
    setPassword("");
    setCurPass("");
    setNewPass("");
    setChangeOpen(false);
    setCode("");
    setTotp(null);
    setError(null);
  }

  async function startEnroll() {
    setBusy(true);
    setError(null);
    setNote(null);
    const res = await authClient.twoFactor.enable({ password, issuer: "ChemStream" });
    setBusy(false);
    if (res.error || !res.data) {
      setError(res.error?.message || "เปิดใช้ไม่สำเร็จ");
      return;
    }
    const uri = res.data.totpURI ?? "";
    let secret = "";
    try {
      secret = new URL(uri).searchParams.get("secret") ?? "";
    } catch {
      secret = "";
    }
    setTotp({ uri, secret, codes: res.data.backupCodes ?? [] });
    setPassword("");
    setStep("confirm");
  }

  async function confirmEnroll() {
    setBusy(true);
    setError(null);
    const res = await authClient.twoFactor.verifyTotp({ code: code.trim() });
    setBusy(false);
    if (res.error) {
      setError(res.error.message || "รหัสไม่ถูกต้อง");
      setCode("");
      return;
    }
    await authClient.getSession().catch(() => undefined);
    reset();
    setNote("เปิดใช้การยืนยันตัวตน 2 ขั้นแล้ว ครั้งหน้าต้องกรอกรหัส 6 หลัก");
  }

  async function disable() {
    setBusy(true);
    setError(null);
    const res = await authClient.twoFactor.disable({ password });
    setBusy(false);
    if (res.error) {
      setError(res.error.message || "ปิดการยืนยันตัวตนไม่สำเร็จ");
      return;
    }
    await authClient.getSession().catch(() => undefined);
    reset();
    setNote("ปิดการยืนยันตัวตน 2 ขั้นแล้ว");
  }

  async function changePassword() {
    setBusy(true);
    setError(null);
    setNote(null);
    const res = await authClient.changePassword({
      currentPassword: curPass,
      newPassword: newPass,
      revokeOtherSessions: true,
    });
    setBusy(false);
    if (res.error) {
      setError(res.error.message || "เปลี่ยนรหัสผ่านไม่สำเร็จ");
      return;
    }
    reset();
    setNote("เปลี่ยนรหัสผ่านแล้ว และออกจากระบบทุกเครื่องอื่นให้");
  }

  return (
    <section className="rounded-2xl border border-line bg-panel p-4">
      <h2 className="flex items-center gap-2 font-bold">
        <Shield className="size-4" /> ความปลอดภัยของบัญชี
      </h2>
      <p className="mt-1 text-xs leading-relaxed text-muted">
        เปิดการยืนยันตัวตน 2 ขั้น (TOTP) เพื่อให้ต้องกรอกรหัส 6 หลักจากแอปยืนยันตัวตนทุกครั้งที่เข้าสู่ระบบ
        แอดมินควรเปิดไว้ก่อนใช้งานจริง
      </p>
      <p className="mt-2 text-sm">
        สถานะ: <b className={enabled ? "text-accent-2" : "text-gold"}>{enabled ? "เปิดใช้ 2FA แล้ว" : "ยังไม่เปิด 2FA"}</b>
      </p>

      {totp ? (
        <div className="mt-3 rounded-xl border border-line bg-panel-2 p-3">
          <p className="text-xs font-semibold">1) เพิ่มบัญชีนี้ในแอปยืนยันตัวตน</p>
          <p className="mt-1 text-xs text-muted">ใส่คีย์นี้ด้วยมือ (Time-based, 6 หลัก, 30 วินาที):</p>
          <code className="mt-1 block break-all rounded-lg bg-panel px-2 py-2 text-sm text-accent-2">{totp.secret}</code>
          <p className="mt-2 break-all text-[11px] text-muted">{totp.uri}</p>
          {totp.codes.length ? (
            <>
              <p className="mt-3 text-xs font-semibold">รหัสสำรอง (ใช้ครั้งเดียว) — เก็บไว้ให้ปลอดภัย</p>
              <div className="mt-1 grid grid-cols-2 gap-1 text-xs text-muted">
                {totp.codes.map((c) => (
                  <code key={c}>{c}</code>
                ))}
              </div>
            </>
          ) : null}
          <p className="mt-3 text-xs font-semibold">2) กรอกรหัส 6 หลักเพื่อเปิดใช้</p>
          <input
            className={clsx(field, "mt-1")}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
            placeholder="รหัส 6 หลัก"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
          />
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy || code.length < 6}
              onClick={() => void confirmEnroll()}
              className="h-10 rounded-xl bg-accent px-3 text-sm font-semibold text-on-accent disabled:opacity-50"
            >
              {busy ? "กำลังตรวจรหัส…" : "ยืนยันและเปิดใช้"}
            </button>
            <button type="button" disabled={busy} onClick={reset} className="h-10 rounded-xl border border-line px-3 text-sm">
              ยกเลิก
            </button>
          </div>
        </div>
      ) : null}

      {step === "password" ? (
        <div className="mt-3 flex flex-col gap-2 rounded-xl border border-line bg-panel-2 p-3">
          <p className="text-xs text-muted">ยืนยันด้วยรหัสผ่านปัจจุบันก่อนเปิดใช้ 2FA</p>
          <input
            className={field}
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="รหัสผ่านปัจจุบัน"
            autoComplete="current-password"
          />
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy || !password}
              onClick={() => void startEnroll()}
              className="h-10 rounded-xl bg-accent px-3 text-sm font-semibold text-on-accent disabled:opacity-50"
            >
              {busy ? "กำลังเปิด…" : "เปิดใช้ 2FA"}
            </button>
            <button type="button" disabled={busy} onClick={reset} className="h-10 rounded-xl border border-line px-3 text-sm">
              ยกเลิก
            </button>
          </div>
        </div>
      ) : null}

      {step === "disable" ? (
        <div className="mt-3 flex flex-col gap-2 rounded-xl border border-line bg-panel-2 p-3">
          <p className="text-xs text-muted">ยืนยันด้วยรหัสผ่านปัจจุบันเพื่อปิด 2FA</p>
          <input
            className={field}
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="รหัสผ่านปัจจุบัน"
            autoComplete="current-password"
          />
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy || !password}
              onClick={() => void disable()}
              className="h-10 rounded-xl border border-danger px-3 text-sm font-semibold text-danger disabled:opacity-50"
            >
              {busy ? "กำลังปิด…" : "ปิด 2FA"}
            </button>
            <button type="button" disabled={busy} onClick={reset} className="h-10 rounded-xl border border-line px-3 text-sm">
              ยกเลิก
            </button>
          </div>
        </div>
      ) : null}

      <div className="mt-3 flex flex-wrap gap-2">
        {!totp ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setError(null);
              setNote(null);
              setStep(enabled ? "disable" : "password");
              setPassword("");
            }}
            className="inline-flex h-11 items-center gap-2 rounded-xl border border-accent px-4 text-sm font-semibold text-accent-2 disabled:opacity-50"
          >
            <Lock className="size-4" />
            {enabled ? "ปิดการยืนยันตัวตน 2 ขั้น" : "เปิดการยืนยันตัวตน 2 ขั้น"}
          </button>
        ) : null}
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            setError(null);
            setNote(null);
            setStep("idle");
            setPassword("");
            setChangeOpen(true);
          }}
          className="inline-flex h-11 items-center gap-2 rounded-xl border border-line px-4 text-sm disabled:opacity-50"
        >
          <KeyRound className="size-4" />
          เปลี่ยนรหัสผ่าน
        </button>
      </div>

      {changeOpen ? (
        <div className="mt-3 flex flex-col gap-2 rounded-xl border border-line bg-panel-2 p-3">
          <p className="text-xs text-muted">ตั้งรหัสผ่านใหม่ (อย่างน้อย 8 ตัว) ระบบจะออกจากระบบทุกเครื่องอื่นให้</p>
          <input
            className={field}
            type="password"
            value={curPass}
            onChange={(e) => setCurPass(e.target.value)}
            placeholder="รหัสผ่านปัจจุบัน"
            autoComplete="current-password"
          />
          <input
            className={field}
            type="password"
            value={newPass}
            onChange={(e) => setNewPass(e.target.value)}
            placeholder="รหัสผ่านใหม่"
            autoComplete="new-password"
          />
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy || !newPass.trim()}
              onClick={() => void changePassword()}
              className="h-10 rounded-xl bg-accent px-3 text-sm font-semibold text-on-accent disabled:opacity-50"
            >
              {busy ? "กำลังบันทึก…" : "บันทึกรหัสใหม่"}
            </button>
            <button type="button" disabled={busy} onClick={reset} className="h-10 rounded-xl border border-line px-3 text-sm">
              ยกเลิก
            </button>
          </div>
        </div>
      ) : null}

      {error ? <p className="mt-2 text-xs text-danger">{error}</p> : null}
      {note ? (
        <p role="status" className="mt-2 text-xs text-accent-2">
          {note}
        </p>
      ) : null}
    </section>
  );
}

function AccountData({ onDeleted }: { onDeleted: () => void }) {
  const [busy, setBusy] = useState<"export" | "delete" | null>(null);
  const [open, setOpen] = useState(false);
  const [phrase, setPhrase] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  async function exportData() {
    setBusy("export");
    setError(null);
    setNote(null);
    try {
      const data = await getMyData();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `chemstream-my-data-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.append(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setNote(
        `ส่งออกแล้ว: บัญชี, ${data.likes.length} รายการโปรด, ${data.comments.length} คอมเมนท์, ${data.points.length} รายการแต้ม`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "ดาวน์โหลดข้อมูลไม่สำเร็จ");
    } finally {
      setBusy(null);
    }
  }

  async function removeAccount() {
    setBusy("delete");
    setError(null);
    try {
      await deleteMyAccount({ data: { confirm: phrase } });
      try {
        await signOut();
      } catch {
        /* session ถูกลบไปพร้อมบัญชีแล้ว */
      }
      onDeleted();
    } catch (err) {
      setError(err instanceof Error ? err.message : "ลบบัญชีไม่สำเร็จ");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="rounded-2xl border border-line bg-panel p-4">
      <h2 className="font-bold">ข้อมูลส่วนตัวของฉัน</h2>
      <p className="mt-1 text-xs leading-relaxed text-muted">
        ดาวน์โหลดข้อมูลที่ระบบเก็บเกี่ยวกับคุณเป็นไฟล์ JSON หรือลบบัญชีและข้อมูลส่วนตัวได้เอง
        การลบบัญชีถาวรและกู้คืนไม่ได้
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => void exportData()}
          className="inline-flex h-11 items-center gap-2 rounded-xl border border-accent px-4 text-sm font-semibold text-accent-2 disabled:opacity-50"
        >
          <Download className="size-4" />
          {busy === "export" ? "กำลังเตรียมไฟล์…" : "ดาวน์โหลดข้อมูล (JSON)"}
        </button>
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => {
            setOpen((v) => !v);
            setError(null);
            setNote(null);
          }}
          className="inline-flex h-11 items-center gap-2 rounded-xl border border-danger px-4 text-sm font-semibold text-danger disabled:opacity-50"
        >
          <Trash2 className="size-4" />
          ลบบัญชีของฉัน
        </button>
      </div>
      {note ? (
        <p role="status" className="mt-2 text-xs text-accent-2">
          {note}
        </p>
      ) : null}
      {open ? (
        <div className="mt-3 rounded-xl border border-danger/40 p-3">
          <p className="text-xs leading-relaxed text-muted">
            ระบบจะลบรายการโปรด ประวัติการดู ความคืบหน้า คอมเมนท์ และการแจ้งเตือน
            ทำให้คำขอหนังและรายงานไม่ระบุตัวตน และลบบัญชีออกจากระบบ
          </p>
          <label className="mt-2 block text-xs font-semibold" htmlFor="delete-phrase">
            พิมพ์ DELETE เพื่อยืนยัน
          </label>
          <input
            id="delete-phrase"
            className={clsx(field, "mt-1")}
            value={phrase}
            autoComplete="off"
            onChange={(e) => setPhrase(e.target.value)}
            placeholder="DELETE"
          />
          <button
            type="button"
            disabled={phrase !== "DELETE" || busy !== null}
            onClick={() => void removeAccount()}
            className="mt-2 h-11 w-full rounded-xl bg-danger px-4 text-sm font-bold text-on-accent disabled:opacity-50"
          >
            {busy === "delete" ? "กำลังลบบัญชี…" : "ยืนยันลบบัญชีถาวร"}
          </button>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="mt-2 text-xs text-danger">
          {error}
        </p>
      ) : null}
    </section>
  );
}

function Shelf({ title, movies, onOpen }: { title: string; movies: Movie[]; onOpen: (id: number) => void }) {
  return (
    <section>
      <h2 className="mb-3 font-bold">{title}</h2>
      {movies.length === 0 ? (
        <p className="text-sm text-muted">ยังไม่มี</p>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
          {movies.map((m) => (
            <Card key={m.id} movie={m} onOpen={() => onOpen(m.id)} />
          ))}
        </div>
      )}
    </section>
  );
}

function VipDesk({
  movies,
  coins,
  memberVip,
  until,
  onOpen,
}: {
  movies: Movie[];
  coins: number | null;
  memberVip: boolean;
  until: string | null;
  onOpen: (id: number) => void;
}) {
  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-2xl border border-gold/40 bg-panel p-5">
        <h1 className="text-2xl font-extrabold text-gold">VIP</h1>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          {memberVip
            ? `สิทธิ์ VIP ของคุณใช้ได้ถึง ${until ?? "—"} ดูเรื่องล็อกได้โดยไม่ต้องใช้แต้ม`
            : "เรื่องที่มีป้ายทองปลดล็อกด้วยแต้มทั้งเรื่อง หรือให้แอดมินต่ออายุ VIP จากหน้าสมาชิก"}
        </p>
        <p className="mt-2 text-sm font-semibold text-gold">{coins == null ? "เข้าสู่ระบบเพื่อดูยอดแต้ม" : `คงเหลือ ${coins} แต้ม`}</p>
      </div>
      {movies.length === 0 ? (
        <p className="text-sm text-muted">ยังไม่มีเรื่อง VIP</p>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
          {movies.map((m) => (
            <Card key={m.id} movie={m} onOpen={() => onOpen(m.id)} />
          ))}
        </div>
      )}
    </div>
  );
}

function PointsDesk({
  coins,
  signedIn,
  movies,
  onOpen,
  onAuth,
}: {
  coins: number | null;
  signedIn: boolean;
  movies: Movie[];
  onOpen: (id: number) => void;
  onAuth: () => void;
}) {
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <h1 className="text-2xl font-extrabold">แต้ม</h1>
      <p className="text-sm leading-relaxed text-muted">
        คอมเม้นได้ +5 แต้มต่อครั้ง ดูจบตอนแล้วกดทำเครื่องหมายได้ +2 แต้ม ใช้แต้มปลดล็อกเรื่อง VIP ทั้งเรื่อง
      </p>
      <div className="rounded-2xl border border-gold/40 bg-panel p-5">
        <p className="text-sm text-muted">ยอดปัจจุบัน</p>
        <p className="text-3xl font-extrabold text-gold">{coins ?? "—"}</p>
        {signedIn ? null : (
          <button type="button" className="mt-3 h-11 rounded-xl bg-accent px-4 font-semibold text-on-accent" onClick={onAuth}>
            สมัครเพื่อรับ 50 แต้ม
          </button>
        )}
      </div>
      <ul className="flex flex-col gap-2">
        {movies.map((m) => (
          <li key={m.id} className="flex items-center justify-between gap-3 rounded-2xl border border-line bg-panel p-3">
            <div className="min-w-0">
              <p className="truncate font-semibold">{m.title}</p>
              <p className="text-xs text-muted">{m.price} แต้ม</p>
            </div>
            <button type="button" className="h-11 shrink-0 rounded-xl bg-gold px-4 text-sm font-bold text-on-gold" onClick={() => onOpen(m.id)}>
              ไปปลดล็อก
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function RequestForm({ onSend }: { onSend: (title: string, type: string, detail: string) => Promise<boolean> }) {
  const [title, setTitle] = useState("");
  const [type, setType] = useState("ซีรี่ย์");
  const [detail, setDetail] = useState("");
  return (
    <form
      className="mx-auto flex max-w-lg flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        void onSend(title, type, detail).then((ok) => {
          if (ok) {
            setTitle("");
            setDetail("");
          }
        });
      }}
    >
      <h1 className="text-2xl font-extrabold">ขอหนัง / ขอซีรีส์</h1>
      <input className={field} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="ชื่อเรื่อง เช่น Squid Game ซีซัน 3" />
      <select className={field} value={type} onChange={(e) => setType(e.target.value)}>
        <option>ซีรี่ย์</option>
        <option>หนัง</option>
        <option>การ์ตูน</option>
      </select>
      <textarea className={clsx(field, "min-h-28")} value={detail} onChange={(e) => setDetail(e.target.value)} placeholder="ปี ประเทศ อยากได้พากย์ไทยหรือซับ" />
      <button type="submit" className="h-11 w-fit rounded-xl bg-accent px-5 font-semibold text-on-accent">ส่งคำขอ</button>
    </form>
  );
}

function Contact({ ads }: { ads: string }) {
  return (
    <article className="mx-auto max-w-xl">
      <h1 className="text-2xl font-extrabold">ติดต่อลงโฆษณา</h1>
      <p className="mt-4 whitespace-pre-line rounded-2xl border border-line bg-panel p-4 text-sm leading-relaxed">
        {ads || "ยังไม่ได้ตั้งข้อความติดต่อ"}
      </p>
    </article>
  );
}

function Faq({ items }: { items: { q: string; a: string }[] }) {
  const list = items.length
    ? items
    : [{ q: "วิดีโอไม่โหลด", a: "ตรวจลิงก์ตอนนั้นว่าเป็น https หรือ CID ที่ถูกต้อง แล้วให้แอดมินบันทึกใหม่" }];
  return (
    <div className="flex flex-col gap-3">
      <h1 className="text-2xl font-extrabold">วิธีแก้เมื่อดูไม่ได้</h1>
      {list.map((item) => (
        <article key={item.q} className="rounded-2xl border border-line bg-panel p-4">
          <h2 className="font-bold">{item.q}</h2>
          <p className="mt-1 text-sm leading-relaxed text-muted">{item.a}</p>
        </article>
      ))}
    </div>
  );
}

function ReportModal({ onClose, onSend }: { onClose: () => void; onSend: (type: string, note: string) => void }) {
  const [type, setType] = useState("วิดีโอเปิดไม่ได้");
  const [note, setNote] = useState("");
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-bg/80 p-4" role="dialog" aria-modal="true" aria-labelledby="report-title">
      <form
        className="w-full max-w-md rounded-2xl border border-line bg-panel p-5"
        onSubmit={(e) => {
          e.preventDefault();
          onSend(type, note);
        }}
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 id="report-title" className="text-lg font-bold">แจ้งเรื่องเสีย</h2>
          <button type="button" aria-label="ปิด" className="grid size-10 place-items-center rounded-full border border-line" onClick={onClose}>
            <X className="size-4" />
          </button>
        </div>
        <p className="mb-3 text-xs text-muted">รายงานไปที่หน้าแอดมินของคลังนี้</p>
        <select className={field} value={type} onChange={(e) => setType(e.target.value)}>
          <option>วิดีโอเปิดไม่ได้</option>
          <option>เสียงไม่ตรงหรือไม่มีเสียง</option>
          <option>ซับผิดหรือซับหาย</option>
          <option>ภาพกระตุก</option>
          <option>อื่น ๆ</option>
        </select>
        <textarea className={clsx(field, "mt-2 min-h-24")} value={note} onChange={(e) => setNote(e.target.value)} placeholder="รายละเอียดเพิ่ม ถ้ามี" />
        <button type="submit" className="mt-3 h-11 rounded-xl bg-accent px-4 font-semibold text-on-accent">ส่งรายงาน</button>
      </form>
    </div>
  );
}
