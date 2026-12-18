/**
 * `/auth/popup` used to start the OAuth broker sign-in (Google / X) in a
 * top-level popup for the live preview. Social sign-in is removed, so this
 * endpoint now only returns a short notice. The Vite plugin still routes the
 * path here so an old bookmark cannot show the app shell in a popup.
 *
 * Sign-in is standalone: use `/login` with e-mail/username and password.
 */
export async function handleAuthPopupRequest(): Promise<Response> {
  return new Response(
    "<!doctype html><html lang=\"th\"><head><meta charset=\"utf-8\"><title>ChemStream</title></head>" +
      "<body style=\"font-family:sans-serif;padding:24px;line-height:1.6\">" +
      "<h1>ปิดการเข้าสู่ระบบด้วย Google / X แล้ว</h1>" +
      "<p>กรุณาเข้าสู่ระบบด้วยอีเมลหรือชื่อผู้ใช้และรหัสผ่านของเว็บที่หน้า <a href=\"/login\">/login</a></p>" +
      "</body></html>",
    { status: 410, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } },
  );
}
