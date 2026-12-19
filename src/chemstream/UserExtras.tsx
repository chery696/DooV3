import { useEffect, useRef, useState } from "react";
import { clsx } from "clsx";
import { Gift, MessageSquare, Send, X } from "lucide-react";
import { redeemVipCode, type Mine } from "./api";

const field =
  "w-full rounded-xl border border-line bg-panel-2 px-3 py-2.5 text-sm text-fg outline-none";

/** Signed-in member: redeem a VIP code (hash checked server-side, atomic). */
export function VipRedeemCard({ onMineUpdated }: { onMineUpdated: (mine: Mine) => void }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [ok, setOk] = useState(false);
  return (
    <form
      className="flex flex-col gap-2 rounded-2xl border border-gold/40 bg-panel p-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!code.trim() || busy) return;
        setBusy(true);
        setMessage("");
        void redeemVipCode({ data: { code } })
          .then((result) => {
            onMineUpdated(result.mine);
            setCode("");
            setOk(true);
            setMessage(`ใช้โค้ดสำเร็จ รับสิทธิ์ VIP ${result.vipDays} วัน ถึง ${new Date(result.vipUntil).toLocaleDateString("th-TH")}`);
          })
          .catch((err: unknown) => {
            setOk(false);
            setMessage(err instanceof Error ? err.message : "ใช้โค้ดไม่สำเร็จ");
          })
          .finally(() => setBusy(false));
      }}
    >
      <h2 className="flex items-center gap-2 font-bold text-gold">
        <Gift className="size-4" /> ใช้โค้ด VIP
      </h2>
      <div className="flex flex-wrap gap-2">
        <input
          className={clsx(field, "min-w-48 flex-1 uppercase")}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="XXXX-XXXX-XXXX-XXXX-XXXX"
          maxLength={120}
          autoComplete="off"
        />
        <button
          type="submit"
          disabled={busy || !code.trim()}
          className="h-11 rounded-xl bg-gold px-5 font-semibold text-on-accent disabled:opacity-50"
        >
          {busy ? "กำลังตรวจสอบ…" : "ใช้โค้ด"}
        </button>
      </div>
      {message ? (
        <p className={clsx("text-xs", ok ? "text-ok" : "text-danger")}>{message}</p>
      ) : (
        <p className="text-xs text-muted">กรอกโค้ดที่ได้รับจากแอดมิน ระบบจะเพิ่มวัน VIP ให้บัญชีนี้ทันที</p>
      )}
    </form>
  );
}

type ChatMessage = {
  id: number;
  sender: string;
  body: string;
  name: string;
  time: string;
};

type ChatResponse = {
  ok: boolean;
  enabled?: boolean;
  welcome?: string;
  messages?: ChatMessage[];
  error?: string;
  message?: ChatMessage;
};

/** Floating chat tab available on every page; guests chat via anon cookie. */
export function ChatWidget({
  enabled,
  welcome,
  signedIn,
}: {
  enabled: boolean;
  welcome: string;
  signedIn: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [welcomeText, setWelcomeText] = useState(welcome);
  const [isEnabled, setIsEnabled] = useState(enabled);
  const [body, setBody] = useState("");
  const [name, setName] = useState("");
  const [contact, setContact] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [unseen, setUnseen] = useState(0);
  const listRef = useRef<HTMLDivElement | null>(null);

  async function load(markSeen: boolean) {
    try {
      const res = await fetch("/api/chat", { credentials: "same-origin", headers: { accept: "application/json" } });
      if (!res.ok) return;
      const data = (await res.json()) as ChatResponse;
      const next = data.messages ?? [];
      setIsEnabled(data.enabled !== false);
      if (data.welcome) setWelcomeText(data.welcome);
      setMessages((prev) => {
        if (markSeen) return next;
        const lastAdmin = [...next].reverse().find((m) => m.sender === "admin");
        const prevLastAdmin = [...prev].reverse().find((m) => m.sender === "admin");
        if (lastAdmin && lastAdmin.id !== prevLastAdmin?.id && prev.length > 0) {
          setUnseen((n) => n + 1);
        }
        return next;
      });
    } catch {
      /* keep last messages */
    }
  }

  useEffect(() => {
    setIsEnabled(enabled);
    if (welcome) setWelcomeText(welcome);
  }, [enabled, welcome]);

  useEffect(() => {
    void load(false);
    const timer = window.setInterval(() => {
      if (!document.hidden) void load(open);
    }, 15000);
    const onVisible = () => {
      if (!document.hidden) void load(open);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [open]);

  useEffect(() => {
    if (open && listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [messages, open]);

  if (!isEnabled) return null;

  async function send() {
    if (!body.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ body, name, contact }),
      });
      const data = (await res.json()) as ChatResponse;
      if (!res.ok || !data.ok || !data.message) {
        setError(data.error || "ส่งข้อความไม่สำเร็จ");
        return;
      }
      setBody("");
      setMessages((prev) => [...prev, data.message as ChatMessage]);
    } catch {
      setError("ส่งข้อความไม่สำเร็จ กรุณาลองใหม่");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        aria-label="แชทติดต่อแอดมิน"
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) {
            setUnseen(0);
            void load(true);
          }
        }}
        className="fixed bottom-20 right-4 z-40 flex size-12 items-center justify-center gap-2 rounded-full bg-accent px-0 text-sm font-semibold text-on-accent shadow-lg sm:w-auto sm:px-4 lg:bottom-6"
      >
        {open ? <X className="size-4" /> : <MessageSquare className="size-4" />}
        <span className="hidden sm:inline">{open ? "ปิดแชท" : "แชทกับแอดมิน"}</span>
        {!open && unseen > 0 ? (
          <span className="grid min-w-5 place-items-center rounded-full bg-danger px-1 text-[10px] font-bold text-white">
            {unseen}
          </span>
        ) : null}
      </button>
      {open ? (
        <section
          aria-label="แชทติดต่อแอดมิน"
          className="fixed bottom-36 right-4 z-40 flex h-[460px] max-h-[70vh] w-[min(92vw,360px)] flex-col overflow-hidden rounded-2xl border border-line bg-panel shadow-2xl lg:bottom-20"
        >
          <header className="border-b border-line px-4 py-3">
            <p className="text-sm font-bold">ติดต่อแอดมิน</p>
            <p className="text-xs text-muted">
              {signedIn ? "แชทในชื่อบัญชีของคุณ" : "แชทได้โดยไม่ต้องเข้าสู่ระบบ"}
            </p>
          </header>
          <div ref={listRef} className="flex flex-1 flex-col gap-2 overflow-y-auto p-3 text-sm">
            {welcomeText ? (
              <p className="rounded-xl bg-panel-2 px-3 py-2 text-xs leading-relaxed text-muted">{welcomeText}</p>
            ) : null}
            {messages.length === 0 ? (
              <p className="text-xs text-muted">พิมพ์ข้อความด้านล่างเพื่อติดต่อแอดมิน</p>
            ) : null}
            {messages.map((m) => {
              const mine = m.sender !== "admin";
              return (
                <div
                  key={m.id}
                  className={clsx(
                    "max-w-[85%] rounded-2xl px-3 py-2 text-sm leading-relaxed",
                    mine ? "self-end bg-accent text-on-accent" : "self-start border border-line bg-panel-2 text-fg",
                  )}
                >
                  <p className="whitespace-pre-wrap break-words">{m.body}</p>
                  <p className={clsx("mt-1 text-[10px]", mine ? "text-on-accent/70" : "text-muted")}>
                    {mine ? m.name : "แอดมิน"} · {m.time}
                  </p>
                </div>
              );
            })}
          </div>
          {error ? <p className="px-3 pb-1 text-xs text-danger">{error}</p> : null}
          {!signedIn ? (
            <div className="grid gap-1 border-t border-line p-3 pb-1 sm:grid-cols-2">
              <input
                className={clsx(field, "py-1.5 text-xs")}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="ชื่อของคุณ (ไม่บังคับ)"
                maxLength={60}
              />
              <input
                className={clsx(field, "py-1.5 text-xs")}
                value={contact}
                onChange={(e) => setContact(e.target.value)}
                placeholder="อีเมล/ไลน์ติดต่อกลับ"
                maxLength={120}
              />
            </div>
          ) : null}
          <form
            className="flex gap-2 border-t border-line p-3"
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
          >
            <input
              className={clsx(field, "py-2")}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="พิมพ์ข้อความ…"
              maxLength={1000}
              aria-label="ข้อความแชท"
            />
            <button
              type="submit"
              disabled={busy || !body.trim()}
              aria-label="ส่งข้อความ"
              className="grid size-11 shrink-0 place-items-center rounded-xl bg-accent text-on-accent disabled:opacity-50"
            >
              <Send className="size-4" />
            </button>
          </form>
        </section>
      ) : null}
    </>
  );
}
