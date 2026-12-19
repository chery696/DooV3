import { Play } from "lucide-react";
import type { Movie } from "./catalog";

export type ContinueEntry = { movie: Movie; ep: number; percent: number };

/**
 * "Continue watching" shelf.
 *
 * Native horizontal scroll with snap points, so a phone gets momentum scrolling
 * for free and the next card peeks in to advertise that there is more. Cards are
 * real buttons: tapping one resumes the exact episode.
 */
export function ContinueShelf({
  items,
  onOpen,
}: {
  items: ContinueEntry[];
  onOpen: (id: number, ep: number) => void;
}) {
  if (items.length === 0) return null;
  return (
    <section aria-labelledby="continueHeading" className="flex flex-col gap-2">
      <div className="flex items-end justify-between gap-3">
        <h2 id="continueHeading" className="text-lg font-bold">
          ดูต่อจากที่ค้างไว้
        </h2>
        <p className="text-xs text-muted">แตะเพื่อเล่นต่อ</p>
      </div>
      <div className="-mx-1 flex snap-x snap-mandatory gap-3 overflow-x-auto px-1 pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {items.map(({ movie, ep, percent }) => (
          <button
            key={`${movie.id}:${ep}`}
            type="button"
            onClick={() => onOpen(movie.id, ep)}
            className="group w-[46%] shrink-0 snap-start overflow-hidden rounded-xl border border-line bg-panel text-left transition-colors hover:border-accent sm:w-48"
          >
            <span className="relative block aspect-[2/3]">
              <img
                src={movie.poster}
                alt=""
                loading="lazy"
                decoding="async"
                className="h-full w-full object-cover"
              />
              <span className="absolute inset-x-0 bottom-0 h-1.5 bg-bg/70">
                <span
                  className="block h-full bg-accent"
                  style={{ width: `${Math.round(percent * 100)}%` }}
                />
              </span>
              <span className="absolute inset-0 grid place-items-center">
                <span className="grid size-11 place-items-center rounded-full bg-accent/90 text-on-accent opacity-90 transition-opacity group-hover:opacity-100">
                  <Play className="size-5" />
                </span>
              </span>
            </span>
            <span className="block px-2.5 py-2">
              <span className="block truncate text-sm font-semibold">{movie.title}</span>
              <span className="mt-0.5 block text-xs text-muted">
                เล่นต่อตอนที่ {ep} · {Math.round(percent * 100)}%
              </span>
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}
