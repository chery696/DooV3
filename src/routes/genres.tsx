import { createFileRoute, Link } from "@tanstack/react-router";
import { getGenres } from "@/chemstream/api";
import { SeoSiteHeader } from "@/components/seo/SeoSite";
import { absoluteUrl } from "@/lib/seo/config";
import { breadcrumbJsonLd } from "@/lib/seo/jsonld";
import { buildPageMeta, composeTitle } from "@/lib/seo/meta";
import { getSeoCatalogFn } from "@/lib/seo/seo-fns";

export const Route = createFileRoute("/genres")({
  loader: async () => {
    const [genres, seo] = await Promise.all([getGenres(), getSeoCatalogFn()]);
    return { genres, config: seo.config, categories: seo.categories };
  },
  head: ({ loaderData }) => {
    if (!loaderData) return { meta: [] };
    const { config } = loaderData;
    const canonical = absoluteUrl(config.siteUrl, "/genres");
    return buildPageMeta(
      {
        title: composeTitle("หมวดหมู่หนังและซีรีส์ทั้งหมด", config.siteName),
        description: `เลือกดูหนังและซีรีส์ตามหมวดหมู่ ทั้งแอคชั่น ดราม่า โรแมนติก สยองขวัญ และอีกมาก ที่ ${config.siteName} พากย์ไทย/ซับไทย HD`,
        canonical,
        image: config.defaultOgImage,
        imageWidth: 1200,
        imageHeight: 630,
        type: "website",
        siteName: config.siteName,
        gscToken: config.gscToken,
        jsonLd: [
          breadcrumbJsonLd([
            { name: "หน้าแรก", url: `${config.siteUrl}/` },
            { name: "หมวดหมู่", url: canonical },
          ]),
        ],
      },
      { defaultOgImage: config.defaultOgImage },
    );
  },
  component: GenresPage,
});

function GenresPage() {
  const { genres, config, categories } = Route.useLoaderData();
  return (
    <div className="min-h-dvh bg-bg text-fg">
      <SeoSiteHeader
        siteName={config.siteName}
        categories={categories.map((c) => ({ name: c.name, slug: c.slug }))}
      />
      <main className="mx-auto flex max-w-5xl flex-col gap-5 px-4 py-6">
        <nav aria-label="breadcrumb" className="text-sm text-muted">
          <Link to="/" className="hover:text-gold">
            หน้าแรก
          </Link>
          <span className="px-2">›</span>
          <span className="text-fg">หมวดหมู่</span>
        </nav>
        <h1 className="text-2xl font-extrabold leading-tight sm:text-3xl">หมวดหมู่หนังและซีรีส์ทั้งหมด</h1>
        <p className="text-sm text-muted">
          เลือกหมวดที่สนใจเพื่อดูรายการเรื่องทั้งหมดในหมวดนั้น พร้อมเรื่องย่อและเสียงพากย์/ซับไทย
        </p>
        {genres.length === 0 ? (
          <p className="rounded-2xl border border-border bg-panel p-6 text-sm text-muted">ยังไม่มีหมวดหมู่ที่เปิดแสดง</p>
        ) : (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {genres.map((genre) => (
              <li key={genre.id}>
                <Link
                  to="/genre/$slug"
                  params={{ slug: genre.slug }}
                  className="flex h-full flex-col justify-between gap-1 rounded-2xl border border-border bg-panel p-4 transition hover:border-gold"
                >
                  <span className="font-semibold">{genre.name}</span>
                  <span className="text-xs text-muted">{genre.count} เรื่อง</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </main>
    </div>
  );
}
