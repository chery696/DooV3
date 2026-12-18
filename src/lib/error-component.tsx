import { Component, type ErrorInfo, type ReactNode } from "react";
import type { ErrorComponentProps } from "@tanstack/react-router";
import { TriangleAlert } from "lucide-react";

const FALLBACK_MESSAGE = "เกิดข้อผิดพลาดบางอย่าง กรุณาลองใหม่อีกครั้ง";

// When this is on, the local error page prints the real message + a short stack
// even in a production build. Production keeps it off by default.
const debugErrors =
  (import.meta.env as { CHEM_DEBUG_ERRORS?: string }).CHEM_DEBUG_ERRORS === "1";

function showDetails(): boolean {
  // `import.meta.env.PROD` is true for production builds. The debug switch
  // overrides it so a local `vite preview` can still reveal the real cause.
  return !import.meta.env.PROD || debugErrors;
}

function errorMessage(error: unknown): string {
  // Production shows a generic message only: a raw message can name tables,
  // SQL, file paths or environment keys. The detail stays in the server log.
  if (!showDetails()) return FALLBACK_MESSAGE;
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === "string" && error) return error;
  return FALLBACK_MESSAGE;
}

function shortStack(error: unknown): string {
  if (!showDetails()) return "";
  if (!(error instanceof Error) || !error.stack) return "";
  return error.stack.split("\n").slice(0, 6).join("\n");
}

/**
 * Friendly fallback shown when a route/component fails to render. The app shell
 * stays usable: the visitor can retry the page or go back home instead of seeing
 * a blank screen.
 */
export function AppErrorComponent({ error }: ErrorComponentProps) {
  const stack = shortStack(error);
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-3 bg-bg px-6 text-center text-fg">
      <span className="text-danger" aria-hidden="true">
        <TriangleAlert className="size-10" strokeWidth={2} />
      </span>
      <h1 className="text-lg font-bold">เกิดข้อผิดพลาดในการแสดงหน้านี้</h1>
      <p className="max-w-md break-words text-sm leading-relaxed text-muted">
        {errorMessage(error)}
      </p>
      {stack ? (
        <pre className="max-w-2xl overflow-auto rounded-md border border-line bg-panel p-3 text-left text-xs text-muted">
          {stack}
        </pre>
      ) : null}
      <div className="mt-2 flex flex-wrap justify-center gap-2">
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="h-11 rounded-xl bg-accent px-4 text-sm font-semibold text-on-accent"
        >
          ลองใหม่อีกครั้ง
        </button>
        <a
          href="/"
          className="inline-flex h-11 items-center rounded-xl border border-line px-4 text-sm"
        >
          กลับหน้าแรก
        </a>
      </div>
    </main>
  );
}

/**
 * Component-level boundary for the app shell. Route errors are already handled
 * by TanStack Router (`defaultErrorComponent`); this boundary also protects the
 * rest of the shell (header, auth provider, page content) from a render crash.
 */
export class AppErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: unknown): { error: Error } {
    return { error: error instanceof Error ? error : new Error(FALLBACK_MESSAGE) };
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    // Details stay in the browser console; the UI shows a safe message.
    console.error("[ui] render error:", error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <main className="flex min-h-screen flex-col items-center justify-center gap-3 bg-bg px-6 text-center text-fg">
          <span className="text-danger" aria-hidden="true">
            <TriangleAlert className="size-10" strokeWidth={2} />
          </span>
          <h1 className="text-lg font-bold">เกิดข้อผิดพลาดในการแสดงหน้านี้</h1>
          <p className="max-w-md text-sm leading-relaxed text-muted">{FALLBACK_MESSAGE}</p>
          <div className="mt-2 flex flex-wrap justify-center gap-2">
            <button
              type="button"
              onClick={() => {
                this.setState({ error: null });
                if (typeof window !== "undefined") window.location.reload();
              }}
              className="h-11 rounded-xl bg-accent px-4 text-sm font-semibold text-on-accent"
            >
              ลองใหม่อีกครั้ง
            </button>
            <a
              href="/"
              className="inline-flex h-11 items-center rounded-xl border border-line px-4 text-sm"
            >
              กลับหน้าแรก
            </a>
          </div>
        </main>
      );
    }
    return this.props.children;
  }
}
