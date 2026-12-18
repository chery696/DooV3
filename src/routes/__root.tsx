import { createRootRoute, HeadContent, Outlet, Scripts } from "@tanstack/react-router";
import { AuthProvider } from "@/lib/auth/provider";
import { AppErrorBoundary } from "@/lib/error-component";
import { PreviewHostBridge } from "@/components/preview-host-bridge";
import appCss from "../styles.css?url";

const APP_NAME = "ChemStream+";

function NotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-3 bg-bg px-6 text-center text-fg">
      <p className="text-4xl font-extrabold text-muted">404</p>
      <h1 className="text-2xl font-extrabold">ไม่พบหน้านี้</h1>
      <p className="text-sm text-muted">ลิงก์อาจเปลี่ยนไปแล้ว หรือหน้านี้ถูกย้ายหรือไม่มีอยู่จริง</p>
      <a
        href="/"
        className="mt-2 inline-flex h-11 items-center rounded-xl bg-accent px-4 text-sm font-semibold text-on-accent"
      >
        กลับหน้าแรก
      </a>
      <form action="/search" method="get" className="mt-1 flex w-full max-w-sm gap-2">
        <input name="q" type="search" aria-label="ค้นหาหนังและซีรีส์" placeholder="ค้นหาหนัง ซีรีส์…" className="h-11 flex-1 rounded-xl border border-line bg-panel px-3 text-sm text-fg" />
        <button type="submit" className="h-11 rounded-xl border border-line px-4 text-sm font-semibold">ค้นหา</button>
      </form>
    </main>
  );
}

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: `${APP_NAME} — ดูหนัง ซีรีส์ พากย์ไทย HD` },
      { name: "theme-color", content: "#0a0a11" },
      { name: "description", content: `${APP_NAME} ดูหนัง ซีรีส์ พากย์ไทย/ซับไทย ฟรี HD` },
    ],
    links: [
      { rel: "icon", type: "image/svg+xml", href: "/favicon.svg" },
      { rel: "stylesheet", href: appCss },
      { rel: "manifest", href: "/__grok/manifest.webmanifest" },
      { rel: "apple-touch-icon", href: "/__grok/icon-180.png" },
    ],
  }),
  component: () => (
    <html lang="th" suppressHydrationWarning>
      <head>
        <HeadContent />
      </head>
      <body>
        <PreviewHostBridge />
        <AuthProvider>
          <AppErrorBoundary>
            <Outlet />
          </AppErrorBoundary>
        </AuthProvider>
        <Scripts />
      </body>
    </html>
  ),
  notFoundComponent: () => <NotFound />,
});
