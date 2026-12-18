import { useState, type ReactNode } from "react";
import type { CategorySummary, SeoTitle, SeoEpisode } from "@/lib/seo/model";
import { categoryPath, episodePath, isSeriesKind, latestEpisodePath, titlePath } from "@/lib/seo/paths";

const POSTER_W = 300;
const POSTER_H = 450;

export function SeoSiteHeader({
  categories,
}: {
  siteName?: string;
  categories?: { name: string; slug: string }[];
}) {
  return (
    <header className="border-b border-line bg-bg/95">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3">
        <a href="/" className="text-lg font-extrabold tracking-tight">
          <span className="text-accent-2">Chem</span>
          <span className="text-gold">Stream+</span>
        </a>
        <nav aria-label="หมวดหมู่" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
          <a href="/" className="hover:text-fg">หน้าแรก</a>
          {categories?.slice(0, 8).map((cat) => (
            <a key={cat.slug} href={categoryPath(cat.name)} className="hover:text-fg">
              {cat.name}
            </a>
          ))}
        </nav>
        <form action="/search" method="get" className="ml-auto flex items-center gap-1.5" role="search">
          <label htmlFor="seo-search" className="sr-only">ค้นหาหนังและซีรีส์</label>
          <input
            id="seo-search"
            name="q"
            type="search"
            placeholder="ค้นหาหนัง ซีรีส์…"
            className="h-10 w-40 rounded-xl border border-line bg-panel px-3 text-sm text-fg sm:w-52"
          />
          <button type="submit" className="h-10 rounded-xl bg-accent px-3 text-sm font-semibold text-on-accent">
            ค้นหา
          </button>
        </form>
      </div>
    </header>
  );
}

export function ShareButtons({ url, title }: { url: string; title: string }) {
  const [copied, setCopied] = useState(false);
  const encodedUrl = encodeURIComponent(url);
  const encodedTitle = encodeURIComponent(title);
  const links = [
    { label: "LINE", href: `https://social-plugins.line.me/lineit/share?url=${encodedUrl}` },
    { label: "Facebook", href: `https://www.facebook.com/sharer/sharer.php?u=${encodedUrl}` },
    { label: "X", href: `https://twitter.com/intent/tweet?url=${encodedUrl}&text=${encodedTitle}` },
    { label: "Telegram", href: `https://t.me/share/url?url=${encodedUrl}&text=${encodedTitle}` },
  ];
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt("คัดลอกลิงก์นี้", url);
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-2" aria-label="แชร์เรื่องนี้">
      <span className="text-xs font-semibold text-muted">แชร์:</span>
      {links.map((item) => (
        <a
          key={item.label}
          href={item.href}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex h-9 items-center rounded-lg border border-line bg-panel-2 px-3 text-xs font-semibold text-fg hover:border-accent"
        >
          {item.label}
        </a>
      ))}
      <button
        type="button"
        onClick={copy}
        className="inline-flex h-9 items-center rounded-lg border border-accent px-3 text-xs font-semibold text-accent-2"
      >
        {copied ? "คัดลอกแล้ว" : "คัดลอกลิงก์"}
      </button>
    </div>
  );
}

export function SeoBreadcrumb({ items }: { items: { name: string; href: string }[] }) {
  return (
    <nav aria-label="เส้นทางนำทาง" className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
      {items.map((item, i) => (
        <span key={`${item.href}-${i}`} className="inline-flex items-center gap-1.5">
          {i > 0 ? <span aria-hidden="true">›</span> : null}
          {i === items.length - 1 ? (
            <span aria-current="page" className="text-fg">{item.name}</span>
          ) : (
            <a href={item.href} className="hover:text-accent-2">{item.name}</a>
          )}
        </span>
      ))}
    </nav>
  );
}

export function PosterCard({ title, eager = false }: { title: SeoTitle; eager?: boolean }) {
  const href = titlePath(title.kind, title.slug);
  const img = title.poster || "/og.jpg";
  return (
    <a
      href={href}
      className="group flex flex-col overflow-hidden rounded-2xl border border-line bg-panel transition hover:border-accent"
    >
      <img
        src={img}
        alt={`โปสเตอร์ ${title.title} (${title.year})`}
        width={POSTER_W}
        height={POSTER_H}
        loading={eager ? "eager" : "lazy"}
        decoding="async"
        className="aspect-[2/3] w-full object-cover"
      />
      <span className="flex flex-col gap-1 p-3">
        <span className="line-clamp-2 text-sm font-bold text-fg group-hover:text-accent-2">{title.title}</span>
        <span className="text-xs text-muted">
          {title.year} · {title.genre} · {title.cat}
        </span>
      </span>
    </a>
  );
}

export function SeoCardGrid({ titles, eagerFirst = false }: { titles: SeoTitle[]; eagerFirst?: boolean }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
      {titles.map((t, i) => (
        <PosterCard key={t.id} title={t} eager={eagerFirst && i === 0} />
      ))}
    </div>
  );
}

export function SeoPagination({
  page,
  totalPages,
  baseHref,
}: {
  page: number;
  totalPages: number;
  baseHref: (n: number) => string;
}) {
  if (totalPages <= 1) return null;
  const prev = page > 1 ? (page === 2 ? baseHref(1) : baseHref(page - 1)) : null;
  const next = page < totalPages ? baseHref(page + 1) : null;
  const pages = Array.from({ length: totalPages }, (_, i) => i + 1).filter(
    (n) => n === 1 || n === totalPages || Math.abs(n - page) <= 2,
  );
  return (
    <nav aria-label="แบ่งหน้า" className="flex flex-wrap items-center justify-center gap-2 pt-2">
      {prev ? <a href={prev} rel="prev" className="rounded-lg border border-line px-3 py-2 text-sm">← ก่อนหน้า</a> : null}
      {pages.map((n, i) => (
        <span key={n} className="inline-flex items-center gap-2">
          {i > 0 && n - pages[i - 1] > 1 ? <span className="text-muted">…</span> : null}
          {n === page ? (
            <span aria-current="page" className="rounded-lg bg-accent px-3 py-2 text-sm font-semibold text-on-accent">{n}</span>
          ) : (
            <a href={baseHref(n)} className="rounded-lg border border-line px-3 py-2 text-sm hover:border-accent">{n}</a>
          )}
        </span>
      ))}
      {next ? <a href={next} rel="next" className="rounded-lg border border-line px-3 py-2 text-sm">ถัดไป →</a> : null}
    </nav>
  );
}

export function SeoCatalogGrid({
  heading,
  intro,
  titles,
  pagination,
}: {
  heading: string;
  intro: ReactNode;
  titles: SeoTitle[];
  pagination?: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-extrabold leading-tight sm:text-3xl">{heading}</h1>
        <div className="text-sm leading-relaxed text-muted">{intro}</div>
      </div>
      {titles.length ? (
        <SeoCardGrid titles={titles} eagerFirst />
      ) : (
        <div className="rounded-2xl border border-dashed border-line p-8 text-center text-sm text-muted">
          ไม่พบเรื่องที่ตรงกัน ลองค้นหาชื่ออื่น หรือเลือกดูตามหมวดหมู่
        </div>
      )}
      {pagination}
    </section>
  );
}

/** Crawlable discovery block shown below the app on the home page. */
export function SeoDiscoveryBlock({
  titles,
  categories,
  page,
  totalPages,
  newest,
  popular,
}: {
  titles: SeoTitle[];
  categories: CategorySummary[];
  page: number;
  totalPages: number;
  newest: SeoTitle[];
  popular: SeoTitle[];
}) {
  return (
    <section className="mx-auto max-w-7xl px-4 pb-28 pt-6 sm:px-6" aria-labelledby="seo-explore-heading">
      <div className="rounded-3xl border border-line bg-panel p-5 sm:p-7">
        <h2 id="seo-explore-heading" className="text-xl font-extrabold text-fg">
          ดูหนัง ซีรีส์ พากย์ไทย/ซับไทย ครบทุกหมวด
        </h2>
        <p className="mt-2 max-w-3xl text-sm leading-relaxed text-muted">
          เลือกดูหนังและซีรีส์จากคลังของเรา ทั้งหนังไทย ซีรีส์เกาหลี ซีรีส์จีน ซีรีย์ฝรั่ง และการ์ตูน
          พร้อมเรื่องย่อ ปีที่ฉาย หมวดหมู่ และเสียงพากย์/ซับไทยในทุกหน้าเรื่อง
        </p>

        {categories.length ? (
          <nav aria-label="หมวดหมู่ทั้งหมด" className="mt-4 flex flex-wrap gap-2">
            {categories.map((cat) => (
              <a
                key={cat.slug}
                href={categoryPath(cat.name)}
                className="rounded-full border border-line px-3 py-1.5 text-xs text-muted hover:border-accent hover:text-fg"
              >
                {cat.name} ({cat.count})
              </a>
            ))}
          </nav>
        ) : null}

        <div className="mt-6 grid gap-6 md:grid-cols-2">
          <div>
            <h3 className="mb-3 text-base font-bold text-fg">หนังและซีรีส์มาใหม่</h3>
            <ul className="space-y-2 text-sm">
              {newest.map((t) => (
                <li key={t.id}>
                  <a href={titlePath(t.kind, t.slug)} className="text-accent-2 hover:underline">
                    {t.title} ({t.year})
                  </a>
                  <span className="text-muted"> · {t.kind} · {t.genre}</span>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="mb-3 text-base font-bold text-fg">ยอดนิยม</h3>
            <ul className="space-y-2 text-sm">
              {popular.map((t) => (
                <li key={t.id}>
                  <a href={titlePath(t.kind, t.slug)} className="text-accent-2 hover:underline">
                    {t.title} ({t.year})
                  </a>
                  <span className="text-muted"> · {t.cat}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div className="mt-6">
          <h3 className="mb-3 text-base font-bold text-fg">รายการทั้งหมด</h3>
          <SeoCardGrid titles={titles} />
          <div className="mt-5">
            <SeoPagination page={page} totalPages={totalPages} baseHref={(n) => (n <= 1 ? "/" : `/page/${n}`)} />
          </div>
        </div>
      </div>
    </section>
  );
}

export function TitleMetaList({ title }: { title: SeoTitle }) {
  return (
    <ul className="flex flex-wrap gap-2 text-xs text-muted">
      <li className="rounded-full border border-line px-2.5 py-1">ปี {title.year}</li>
      <li className="rounded-full border border-line px-2.5 py-1">หมวด {title.cat}</li>
      <li className="rounded-full border border-line px-2.5 py-1">แนว {title.genre}</li>
      <li className="rounded-full border border-line px-2.5 py-1">ภูมิภาค {title.region}</li>
      {title.audio.map((a) => (
        <li key={a} className="rounded-full border border-line px-2.5 py-1">{a}</li>
      ))}
    </ul>
  );
}

function EpisodeNavigation({ title, epNo }: { title: SeoTitle; epNo: number }) {
  const prevEp = epNo > 1 ? episodePath(title.kind, title.slug, epNo - 1) : null;
  const nextData = title.episodes.find((e) => e.no === epNo + 1);
  const nextEp = nextData ? episodePath(title.kind, title.slug, nextData.no) : null;
  if (!prevEp && !nextEp) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {prevEp ? (
        <a href={prevEp} rel="prev" className="rounded-lg border border-line px-3 py-2 text-xs font-semibold hover:border-accent">
          ← ตอนก่อนหน้า
        </a>
      ) : null}
      {nextEp ? (
        <a href={nextEp} rel="next" className="rounded-lg border border-line px-3 py-2 text-xs font-semibold hover:border-accent">
          ตอนถัดไป →
        </a>
      ) : null}
    </div>
  );
}

/** Server-rendered SEO lead rendered above the player on movie/series/episode pages. */
export function SeoTitleIntro({
  title,
  episode,
  canonical,
  related,
  popular,
}: {
  title: SeoTitle;
  episode?: SeoEpisode;
  canonical: string;
  siteName?: string;
  related: SeoTitle[];
  popular: SeoTitle[];
  categories?: CategorySummary[];
}) {
  const series = isSeriesKind(title.kind);
  const epNo = episode?.no ?? 1;
  const heading =
    series && epNo > 1
      ? `${title.title} ตอนที่ ${epNo} พากย์ไทย/ซับไทย ดูออนไลน์ HD`
      : series
        ? `ดูซีรีย์ ${title.title} (${title.year}) พากย์ไทย/ซับไทย ทุกตอน HD`
        : `ดูหนัง ${title.title} (${title.year}) พากย์ไทย/ซับไทย เต็มเรื่อง HD`;
  const synopsis =
    title.synopsis || title.blurb || `${title.kind} ${title.cat} แนว ${title.genre} ปี ${title.year}`;
  const epHref = (no: number) => (no <= 1 ? titlePath(title.kind, title.slug) : episodePath(title.kind, title.slug, no));
  const shareTitle = series && epNo > 1 ? `${title.title} ตอนที่ ${epNo}` : `${title.title} (${title.year})`;

  return (
    <div className="flex flex-col gap-4">
      <SeoBreadcrumb
        items={[
          { name: "หน้าแรก", href: "/" },
          { name: title.cat, href: categoryPath(title.cat) },
          { name: title.title, href: titlePath(title.kind, title.slug) },
          ...(epNo > 1 ? [{ name: `ตอนที่ ${epNo}`, href: episodePath(title.kind, title.slug, epNo) }] : []),
        ]}
      />
      <div className="grid gap-5 rounded-2xl border border-line bg-panel p-4 sm:grid-cols-[11rem_1fr] sm:p-5">
        <img
          src={title.poster || "/og.jpg"}
          alt={`โปสเตอร์ ${title.title}`}
          width={POSTER_W}
          height={POSTER_H}
          loading="eager"
          fetchPriority="high"
          decoding="async"
          className="mx-auto aspect-[2/3] w-full max-w-[176px] rounded-xl object-cover sm:mx-0"
        />
        <div className="flex flex-col gap-3">
          <h1 className="text-xl font-extrabold leading-snug text-fg sm:text-2xl">{heading}</h1>
          {title.originalTitle ? (
            <p className="text-xs text-muted" lang="en">
              {title.originalTitle}
              {title.year ? ` · ${title.year}` : ""}
            </p>
          ) : null}
          <TitleMetaList title={title} />
          <p className="text-sm leading-relaxed text-fg/90">{synopsis}</p>
          {title.blurb && title.synopsis && title.blurb !== title.synopsis ? (
            <p className="text-xs text-muted">{title.blurb}</p>
          ) : null}
          <p className="text-xs text-muted">
            {series ? `${title.episodes.length} ตอน` : "เต็มเรื่อง"} · ดูออนไลน์ HD ชัดเจน
          </p>
          <ShareButtons url={canonical} title={shareTitle} />
        </div>
      </div>

      {series && title.episodes.length > 0 ? (
        <nav aria-label="รายการตอน" className="rounded-2xl border border-line bg-panel p-4">
          <h2 className="mb-2 text-base font-bold text-fg">ทุกตอนของ {title.title}</h2>
          <div className="flex flex-wrap gap-2">
            {title.episodes.map((ep) => (
              <a
                key={ep.no}
                href={epHref(ep.no)}
                aria-current={ep.no === epNo ? "page" : undefined}
                className={
                  ep.no === epNo
                    ? "rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-on-accent"
                    : "rounded-lg border border-line px-3 py-1.5 text-xs text-muted hover:border-accent hover:text-fg"
                }
              >
                ตอนที่ {ep.no}
              </a>
            ))}
          </div>
          <div className="mt-3">
            <EpisodeNavigation title={title} epNo={epNo} />
          </div>
        </nav>
      ) : null}

      {related.length ? (
        <section className="rounded-2xl border border-line bg-panel p-4" aria-labelledby="seo-related-heading">
          <h2 id="seo-related-heading" className="mb-3 text-base font-bold text-fg">เรื่องที่เกี่ยวข้อง</h2>
          <ul className="grid gap-2 sm:grid-cols-2">
            {related.map((r) => (
              <li key={r.id}>
                <a href={titlePath(r.kind, r.slug)} className="text-sm text-accent-2 hover:underline">
                  {r.title} ({r.year})
                </a>
                <span className="text-xs text-muted"> · {r.genre}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="rounded-2xl border border-line bg-panel p-4" aria-labelledby="seo-popular-heading">
        <h2 id="seo-popular-heading" className="mb-3 text-base font-bold text-fg">ยอดนิยมตอนนี้</h2>
        <ul className="grid gap-2 sm:grid-cols-2">
          {popular.map((p) => (
            <li key={p.id}>
              <a href={latestEpisodePath(p)} className="text-sm text-accent-2 hover:underline">
                {p.title} ({p.year})
              </a>
              <span className="text-xs text-muted"> · {p.cat}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

/** Standalone server-rendered catalog page (category, pagination, search results). */
export function SeoCatalogPage({
  siteName,
  categories,
  heading,
  intro,
  titles,
  breadcrumb,
  pagination,
  relatedLinks,
  noindexNote,
  searchQuery,
}: {
  siteName: string;
  categories: CategorySummary[];
  heading: string;
  intro: ReactNode;
  titles: SeoTitle[];
  breadcrumb: { name: string; href: string }[];
  pagination?: ReactNode;
  relatedLinks?: { name: string; href: string }[];
  noindexNote?: string;
  searchQuery?: string;
}) {
  const catLinks = categories.map((c) => ({ name: c.name, slug: c.slug }));
  return (
    <div className="min-h-dvh bg-bg text-fg">
      <SeoSiteHeader siteName={siteName} categories={catLinks} />
      <main className="mx-auto flex max-w-6xl flex-col gap-5 px-4 py-6">
        <SeoBreadcrumb items={breadcrumb} />
        <div className="flex flex-col gap-2">
          <h1 className="text-2xl font-extrabold leading-tight sm:text-3xl">{heading}</h1>
          <div className="text-sm leading-relaxed text-muted">{intro}</div>
          {noindexNote ? <p className="text-xs text-muted">{noindexNote}</p> : null}
        </div>

        {searchQuery !== undefined ? (
          <form action="/search" method="get" role="search" className="flex max-w-xl gap-2">
            <label htmlFor="search-page-q" className="sr-only">ค้นหา</label>
            <input
              id="search-page-q"
              name="q"
              type="search"
              defaultValue={searchQuery}
              className="h-11 flex-1 rounded-xl border border-line bg-panel px-3 text-sm text-fg"
              placeholder="พิมพ์ชื่อหนัง ซีรีส์ หรือแนว"
            />
            <button type="submit" className="h-11 rounded-xl bg-accent px-4 text-sm font-semibold text-on-accent">ค้นหา</button>
          </form>
        ) : null}

        {titles.length ? (
          <SeoCardGrid titles={titles} eagerFirst />
        ) : (
          <div className="rounded-2xl border border-dashed border-line p-8 text-center text-sm text-muted">
            ไม่พบเรื่องที่ตรงกัน ลองค้นหาชื่ออื่น หรือเลือกดูตามหมวดหมู่
          </div>
        )}
        {pagination}

        {relatedLinks?.length ? (
          <nav aria-label="ลิงก์ที่เกี่ยวข้อง" className="rounded-2xl border border-line bg-panel p-4">
            <h2 className="mb-2 text-base font-bold">หมวดหมู่และการค้นพบอื่น ๆ</h2>
            <div className="flex flex-wrap gap-2">
              {relatedLinks.map((link) => (
                <a key={link.href} href={link.href} className="rounded-full border border-line px-3 py-1.5 text-xs text-muted hover:border-accent hover:text-fg">
                  {link.name}
                </a>
              ))}
            </div>
          </nav>
        ) : null}

        <footer className="border-t border-line pt-4 text-xs text-muted">
          <a href="/" className="text-accent-2 hover:underline">← กลับหน้าแรก</a>
          <span> · {siteName} ดูหนัง ซีรีส์ พากย์ไทย/ซับไทย</span>
        </footer>
      </main>
    </div>
  );
}
