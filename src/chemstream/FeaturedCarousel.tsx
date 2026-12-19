import { useCallback, useEffect, useRef, useState } from "react";
import { clsx } from "clsx";
import { ChevronLeft, ChevronRight, Play } from "lucide-react";
import type { FeaturedCard } from "@/lib/featured/featured-core";

function VipBadge({ vip }: { vip: boolean }) {
  return vip ? (
    <span className="rounded-md bg-gold px-2 py-0.5 text-xs font-extrabold text-on-gold">VIP</span>
  ) : (
    <span className="rounded-md bg-ok px-2 py-0.5 text-xs font-extrabold text-on-gold">ฟรี</span>
  );
}

/**
 * Home-page featured carousel.
 *
 * One card per view with the next card peeking in, so the swipe affordance is
 * visible on touch. Scrolling is native CSS scroll-snap (no animation loop, no
 * autoplay), which keeps momentum scrolling and the main thread untouched.
 */
export function FeaturedCarousel({ items }: { items: FeaturedCard[] }) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [active, setActive] = useState(0);

  const scrollToIndex = useCallback((index: number) => {
    const track = trackRef.current;
    if (!track) return;
    const card = track.children.item(index) as HTMLElement | null;
    if (!card) return;
    track.scrollTo({ left: card.offsetLeft - track.offsetLeft, behavior: "smooth" });
  }, []);

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    const onScroll = () => {
      const cards = Array.from(track.children) as HTMLElement[];
      const middle = track.scrollLeft + track.clientWidth / 2;
      let best = 0;
      let bestDistance = Number.POSITIVE_INFINITY;
      cards.forEach((card, index) => {
        const center = card.offsetLeft - track.offsetLeft + card.offsetWidth / 2;
        const distance = Math.abs(center - middle);
        if (distance < bestDistance) {
          bestDistance = distance;
          best = index;
        }
      });
      setActive(best);
    };
    track.addEventListener("scroll", onScroll, { passive: true });
    return () => track.removeEventListener("scroll", onScroll);
  }, [items.length]);

  if (items.length === 0) return null;

  const go = (direction: -1 | 1) => {
    const next = Math.min(Math.max(active + direction, 0), items.length - 1);
    scrollToIndex(next);
    setActive(next);
  };

  return (
    <section aria-roledescription="carousel" aria-label="หนังแนะนำ" className="flex w-full min-w-0 flex-col gap-2">
      <div className="relative min-w-0">
        <div
          ref={trackRef}
          className="flex w-full min-w-0 snap-x snap-mandatory gap-3 overflow-x-auto scroll-smooth pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {items.map((item, index) => (
            <a
              key={`${item.titleId}-${index}`}
              href={item.href}
              className="group w-[94%] shrink-0 snap-start overflow-hidden rounded-2xl border border-line bg-panel transition-colors hover:border-accent/60 sm:w-[88%]"
              aria-label={`ดู ${item.title}`}
            >
              <div className="grid grid-cols-[7rem_1fr] md:grid-cols-[13rem_1fr]">
                <div className="aspect-[2/3] w-full overflow-hidden bg-panel-2 md:aspect-auto md:h-full md:min-h-[19rem]">
                  {item.poster ? (
                    <img
                      src={item.poster}
                      alt=""
                      width={400}
                      height={600}
                      loading={index === 0 ? "eager" : "lazy"}
                      fetchPriority={index === 0 ? "high" : "auto"}
                      decoding="async"
                      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                    />
                  ) : (
                    <div className="flex h-full min-h-[19rem] items-center justify-center text-sm text-muted">
                      ยังไม่มีภาพปก
                    </div>
                  )}
                </div>
                <div className="flex min-w-0 flex-col justify-center gap-2 p-3 md:gap-3 md:p-7">
                  <div className="flex flex-wrap gap-2">
                    <VipBadge vip={item.vip} />
                    {item.audio.map((audio) => (
                      <span key={audio} className="rounded-full border border-line px-2.5 py-1 text-xs text-muted">
                        {audio}
                      </span>
                    ))}
                    {item.customTitle ? (
                      <span className="rounded-full border border-accent/50 px-2.5 py-1 text-xs text-accent-2">แนะนำพิเศษ</span>
                    ) : null}
                  </div>
                  <h2 className="line-clamp-2 text-lg font-extrabold leading-tight md:text-4xl">{item.title}</h2>
                  <p className="line-clamp-3 max-w-xl text-xs leading-relaxed text-muted md:text-sm">
                    {item.year} · {item.score.toFixed(1)}
                    {item.description ? ` · ${item.description}` : ""}
                  </p>
                  <div>
                    <span className="inline-flex h-10 items-center gap-2 rounded-xl bg-accent px-3 font-semibold text-on-accent md:h-11 md:px-5">
                      <Play className="size-4 fill-current" /> เล่นตอนที่ 1
                    </span>
                  </div>
                </div>
              </div>
            </a>
          ))}
        </div>

        {items.length > 1 ? (
          <>
            <button
              type="button"
              aria-label="เรื่องก่อนหน้า"
              onClick={() => go(-1)}
              disabled={active === 0}
              className="absolute left-2 top-1/2 hidden size-10 -translate-y-1/2 items-center justify-center rounded-full border border-line bg-bg/80 text-fg backdrop-blur transition-opacity disabled:opacity-0 md:flex"
            >
              <ChevronLeft className="size-5" />
            </button>
            <button
              type="button"
              aria-label="เรื่องถัดไป"
              onClick={() => go(1)}
              disabled={active === items.length - 1}
              className="absolute right-2 top-1/2 hidden size-10 -translate-y-1/2 items-center justify-center rounded-full border border-line bg-bg/80 text-fg backdrop-blur transition-opacity disabled:opacity-0 md:flex"
            >
              <ChevronRight className="size-5" />
            </button>
          </>
        ) : null}
      </div>

      {items.length > 1 ? (
        <div className="flex items-center justify-center gap-1.5" role="tablist" aria-label="เลือกเรื่องแนะนำ">
          {items.map((item, index) => (
            <button
              key={`dot-${item.titleId}-${index}`}
              type="button"
              role="tab"
              aria-selected={index === active}
              aria-label={`ไปที่ ${item.title}`}
              onClick={() => {
                scrollToIndex(index);
                setActive(index);
              }}
              className={clsx(
                "h-2 rounded-full transition-all",
                index === active ? "w-6 bg-accent" : "w-2 bg-line hover:bg-muted",
              )}
            />
          ))}
        </div>
      ) : null}
    </section>
  );
}
