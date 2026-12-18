-- SEO: episode slugs + optional fields for social cards and alternate titles.
-- titles.slug (UNIQUE) already exists since 0002; this migration completes the
-- slug system for episodes and makes every statement safe to re-run.

alter table episodes add column if not exists slug text not null default '';

-- Backfill stable episode slugs (ep-1, ep-2, ...) for existing rows.
update episodes set slug = 'ep-' || no where slug = '' or slug is null;

-- Slug must be unique inside a title and never empty.
create unique index if not exists episodes_title_slug_uidx
  on episodes (title_id, slug)
  where slug <> '';

-- Optional original/English title for schema.org alternateName (blank = omit).
alter table titles add column if not exists original_title text not null default '';

-- Optional 1200x630 social image path/URL. When blank, SEO uses OG_DEFAULT_IMAGE.
alter table titles add column if not exists og_image text not null default '';

-- Fast public catalog reads for sitemap / RSS / detail pages.
create index if not exists titles_public_updated_idx
  on titles (status, updated_at desc, id desc);
