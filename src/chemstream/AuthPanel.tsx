import { useState, type FormEvent } from "react";
import { authClient, setBearerToken } from "@/lib/auth/client";
import { isEmailAddress, resolveLoginIdentifier } from "@/lib/auth/login-id";
import { useCurrentUserState } from "@/lib/auth/use-current-user";

const field =
  "w-full rounded-xl border border-line bg-panel-2 px-3 py-3 text-sm text-fg outline-none placeholder:text-muted focus:border-accent";

/** True when the sign-in reply says a second factor is still required. */
function needsTwoFactor(data: unknown): boolean {
  return Boolean(data && typeof data === "object" && (data as { twoFactorRedirect?: boolean }).twoFactorRedirect);
}

/** Pull a readable message from a Better Auth result, with a fallback. */
function errorText(error: unknown, fallback: string): string {
  if (error && typeof error === "object") {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message.trim()) return message;
  }
  return fallback;
}

export function AuthPanel() {
  const { user, isPending } = useCurrentUserState();
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [pass, setPass] = useState("");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  // Sign-in step 2: the password was accepted, a 6-digit code is required.
  const [challenge, setChallenge] = useState(false);
  const [code, setCode] = useState("");

  if (isPending) {
    return <div className="mx-auto h-40 max-w-md animate-pulse rounded-2xl bg-panel" />;
  }
  if (user && !challenge) {
    return (
      <div className="mx-auto max-w-md rounded-2xl border border-line bg-panel p-5">
        <h1 className="text-xl font-extrabold">เข้าสู่ระบบแล้ว</h1>
        <p className="mt-2 text-sm text-muted">{user.displayName ?? user.primaryEmail}</p>
      </div>
    );
  }

  async function refreshSession(): Promise<void> {
    try {
      const out = await authClient.getSession();
      const token = (out.data as { session?: { token?: string } } | null)?.session?.token;
      if (token) setBearerToken(token);
    } catch {
      /* the session store recovers on the next request */
    }
  }

  async function submit(mode: "in" | "up") {
    setBusy(true);
    setError("");
    setNote("");
    const id = resolveLoginIdentifier(email);
    if (!id) {
      setError("กรอกอีเมลหรือชื่อผู้ใช้");
      setBusy(false);
      return;
    }
    if (mode === "up" && (id.kind !== "email" || !isEmailAddress(id.value))) {
      setError("สมัครสมาชิกต้องใช้อีเมล");
      setBusy(false);
      return;
    }
    if (mode === "up" && pass.length < 8) {
      setError("รหัสผ่านต้องมีอย่างน้อย 8 ตัวอักษร");
      setBusy(false);
      return;
    }
    const cleanUsername = username.trim().toLowerCase();
    if (mode === "up" && cleanUsername && !/^[a-z0-9_.]{3,32}$/.test(cleanUsername)) {
      setError("ชื่อผู้ใช้ใช้ได้เฉพาะ a-z, 0-9, _ และ . ความยาว 3–32 ตัวอักษร");
      setBusy(false);
      return;
    }
    const result =
      mode === "up"
        ? await authClient.signUp.email({
            email: id.value,
            password: pass,
            name: name.trim() || cleanUsername || id.value.split("@")[0] || "สมาชิก",
            ...(cleanUsername ? { username: cleanUsername } : {}),
            callbackURL: "/",
          })
        : id.kind === "email"
          ? await authClient.signIn.email({ email: id.value, password: pass, callbackURL: "/" })
          : await authClient.signIn.username({ username: id.value, password: pass, callbackURL: "/" });
    setBusy(false);
    if (result.error) {
      setError(errorText(result.error, mode === "up" ? "สมัครสมาชิกไม่สำเร็จ" : "เข้าสู่ระบบไม่สำเร็จ"));
      return;
    }
    if (mode === "in" && needsTwoFactor(result.data)) {
      setChallenge(true);
      setPass("");
      setCode("");
      return;
    }
    if (mode === "up") {
      setNote("สมัครสมาชิกสำเร็จ เข้าสู่ระบบให้อัตโนมัติแล้ว");
      setPass("");
    }
    await refreshSession();
  }

  async function verify() {
    setBusy(true);
    setError("");
    const out = await authClient.twoFactor.verifyTotp({ code: code.trim() });
    setBusy(false);
    if (out.error) {
      setError(errorText(out.error, "รหัสไม่ถูกต้อง"));
      setCode("");
      return;
    }
    setChallenge(false);
    // Pull the new session so the rest of the app sees the signed-in user.
    await refreshSession();
  }

  if (challenge) {
    return (
      <form
        className="mx-auto flex max-w-md flex-col gap-3 rounded-2xl border border-line bg-panel p-5"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          void verify();
        }}
      >
        <h1 className="text-xl font-extrabold">ยืนยันตัวตนขั้นที่ 2</h1>
        <p className="text-sm leading-relaxed text-muted">
          เปิดแอปยืนยันตัวตน (Google Authenticator, Authy, 1Password) แล้วกรอกรหัส 6 หลักของบัญชีนี้
        </p>
        <input
          className={field}
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
          placeholder="รหัส 6 หลัก"
          inputMode="numeric"
          autoComplete="one-time-code"
          autoFocus
          maxLength={6}
          required
        />
        {error ? <p className="text-sm text-danger">{error}</p> : null}
        <div className="flex flex-wrap gap-2">
          <button
            type="submit"
            disabled={busy || code.length < 6}
            className="h-11 rounded-xl bg-accent px-4 font-semibold text-on-accent disabled:opacity-60"
          >
            {busy ? "กำลังตรวจรหัส…" : "ยืนยันรหัส"}
          </button>
          <button
            type="button"
            disabled={busy}
            className="h-11 rounded-xl border border-line px-4 text-sm"
            onClick={() => {
              setChallenge(false);
              setCode("");
              setError("");
            }}
          >
            ยกเลิก
          </button>
        </div>
      </form>
    );
  }

  return (
    <form
      className="mx-auto flex max-w-md flex-col gap-3 rounded-2xl border border-line bg-panel p-5"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        void submit("in");
      }}
    >
      <h1 className="text-xl font-extrabold">เข้าสู่ระบบ / สมัครสมาชิก</h1>
      <p className="text-sm leading-relaxed text-muted">
        ใช้บัญชีอีเมลหรือชื่อผู้ใช้ของเว็บนี้ รหัสผ่านอย่างน้อย 8 ตัว สมัครแล้วใช้งานได้ทันทีไม่ต้องยืนยันอีเมล
        สิทธิ์แอดมินกำหนดจาก ADMIN_EMAILS บนเซิร์ฟเวอร์เท่านั้น
      </p>
      <input className={field} value={name} onChange={(e) => setName(e.target.value)} placeholder="ชื่อที่แสดง (ไม่บังคับ)" autoComplete="nickname" />
      <input
        className={field}
        value={username}
        onChange={(e) => setUsername(e.target.value)}
        placeholder="ชื่อผู้ใช้สำหรับสมัคร (ไม่บังคับ เช่น somchai)"
        autoComplete="username"
      />
      <input
        className={field}
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        placeholder="อีเมลสำหรับสมัคร หรือ อีเมล/ชื่อผู้ใช้สำหรับเข้าใช้"
        autoComplete="username"
        required
      />
      <input
        className={field}
        type="password"
        value={pass}
        onChange={(e) => setPass(e.target.value)}
        placeholder="รหัสผ่านอย่างน้อย 8 ตัว"
        autoComplete="current-password"
        required
        minLength={8}
      />
      {error ? <p className="text-sm text-danger">{error}</p> : null}
      {note ? <p role="status" className="text-sm text-accent-2">{note}</p> : null}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy} className="h-11 rounded-xl bg-accent px-4 font-semibold text-on-accent disabled:opacity-60">
          {busy ? "กำลังดำเนินการ…" : "เข้าสู่ระบบ"}
        </button>
        <button type="button" disabled={busy} className="h-11 rounded-xl border border-line px-4 text-sm disabled:opacity-60" onClick={() => void submit("up")}>
          สมัคร รับ 50 แต้ม
        </button>
      </div>
      <p className="text-xs leading-relaxed text-muted">
        ลืมรหัสผ่าน? ติดต่อแอดมินเพื่อรีเซ็ตรหัสผ่านในหน้าจัดการสมาชิก แล้วเข้าสู่ระบบใหม่
      </p>
    </form>
  );
}
