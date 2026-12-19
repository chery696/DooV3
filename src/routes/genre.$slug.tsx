import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { SeoCatalogPage } from "@/components/seo/SeoSite";
import { getGenrePage, getGenres } from "@/chemstream/api";
import { genrePageCopy, genrePath } from "@/lib/genres/genre-core";
import { absoluteUrl } from "@/lib/seo/config";
import { breadcrumbJsonLd, collectionPageJsonLd } from "@/lib/seo/jsonld";
import { buildPageMeta, composeTitle } from "@/lib/seo/meta";
import { getSeoCatalogFn } from "@/lib/seo/seo-fns";

function parsePage(raw: unknown): number {
  const value = Number(raw);
  return Number.isInteger(value) && value > 0 ? value : 1;
}

export const Route = createFileRoute("/genre/$slug")({
  validateSearch: (search: Record<string, unknown>): { page?: number } => {
    const page = parsePage(search.page);
    return page > 1 ? { page } : {};
  },
  loaderDeps: ({ search }) => ({ page: search.page }),
  loader: async ({ params, deps }) => {
    const [payload, seo, genres] = await Promise.all([
      getGenrePage({ data: { slug: params.slug, page: deps.page } }),
      getSeoCatalogFn(),
      getGenres(),
    ]);
    if (!payload) throw notFound();
    const canonical =
      absoluteUrl(seo.config.siteUrl, genrePath(payload.genre.slug)) +
      (payload.page > 1 ? `?page=${payload.page}` : "");
    return { payload, config: seo.config, categories: seo.categories, genres, canonical };
  },
  head: ({ loaderData }) => {
    if (!loaderData) return { meta: [] };
    const { payload, config, canonical } = loaderData;
    const copy = genrePageCopy(payload.genre, config.siteName, payload.total);
    const names = payload.titles.slice(0, 3).map((t) => `${t.title} (${t.year})`).join(", ");
    const first = payload.titles[0];
    return buildPageMeta(
      {
        title: composeTitle(copy.title, config.siteName),
        description: `${copy.description}${names ? ` เช่น ${names}` : ""}`,
        canonical,
        image: first ? absoluteUrl(config.siteUrl, first.ogImage || first.poster) : config.defaultOgImage,
        imageWidth: 1200,
        imageHeight: 630,
        type: "website",
        siteName: config.siteName,
        preloadImage: absoluteUrl(config.siteUrl, first?.poster || "/og.jpg"),
        gscToken: config.gscToken,
        extraRobots: "max-image-preview:large",
        jsonLd: [
          breadcrumbJsonLd([
            { name: "หน้าแรก", url: `${config.siteUrl}/` },
            { name: payload.genre.name, url: absoluteUrl(config.siteUrl, genrePath(payload.genre.slug)) },
          ]),
          collectionPageJsonLd({
            siteUrl: config.siteUrl,
            name: copy.title,
            description: copy.description,
            url: canonical,
            titles: payload.titles,
          }),
        ],
      },
      { defaultOgImage: config.defaultOgImage },
    );
  },
  headers: ({ loaderData }) =>
    loaderData
      ? {
          "Cache-Control": "public, max-age=600, stale-while-revalidate=1200",
          ETag: `W/"genre-${loaderData.payload.genre.id}-${loaderData.payload.page}-${loaderData.payload.titles.length}"`,
        }
      : undefined,
  component: GenrePage,
});

function GenrePage() {
  const { payload, config, categories, genres } = Route.useLoaderData();
  const { genre, titles, page, pages, total } = payload;
  const copy = genrePageCopy(genre, config.siteName, total);
  const base = genrePath(genre.slug);

  return (
    <SeoCatalogPage
      siteName={config.siteName}
      categories={categories}
      heading={copy.title}
      intro={
        <p>
          รวม{genre.name}ทั้งหมด {total} เรื่อง ที่ {config.siteName} ดูออนไลน์ชัดเจน พร้อมเรื่องย่อ ปีที่ฉาย
          และเสียงพากย์/ซับไทย เลือกเรื่องที่ต้องการเพื่อดูรายละเอียดและแชร์ได้ทันที
        </p>
      }
      titles={titles}
      breadcrumb={[
        { name: "หน้าแรก", href: "/" },
        { name: "หมวดหมู่", href: "/genres" },
        { name: genre.name, href: base },
      ]}
      pagination={
        pages > 1 ? (
          <nav className="flex flex-wrap items-center justify-center gap-2" aria-label="แบ่งหน้า">
            {page > 1 ? (
              <Link
                to="/genre/$slug"
                params={{ slug: genre.slug }}
                search={{ page: page - 1 }}
                className="rounded-xl border border-border px-3 py-2 text-sm hover:border-gold"
                rel="prev"
              >
                ‹ ก่อนหน้า
              </Link>
            ) : null}
            <span className="text-sm text-muted">
              หน้า {page} / {pages}
            </span>
            {page < pages ? (
              <Link
                to="/genre/$slug"
                params={{ slug: genre.slug }}
                search={{ page: page + 1 }}
                className="rounded-xl border border-border px-3 py-2 text-sm hover:border-gold"
                rel="next"
              >
                ถัดไป ›
              </Link>
            ) : null}
          </nav>
        ) : null
      }
      relatedLinks={[
        ...genres
          .filter((row) => Number(row.id) !== Number(genre.id))
          .map((row) => ({ name: `${row.name} (${row.count})`, href: genrePath(row.slug) })),
        ...titles.slice(0, 4).map((t) => ({
          name: `เรื่องนี้: ${t.title}`,
          href: t.kind === "ซีรี่ย์" ? `/series/${encodeURIComponent(t.slug)}` : `/movie/${encodeURIComponent(t.slug)}`,
        })),
      ]}
    />
  );
}
