-- Privacy-first additions: a separate security log (no personal data, no
-- tokens) and a short retention window for it.
create table if not exists security_logs (
  id bigserial primary key,
  kind text not null,
  actor_id text not null default '',
  detail text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists security_logs_created_idx on security_logs (id desc);
create index if not exists security_logs_kind_idx on security_logs (kind, created_at desc);

-- Retention defaults, editable in site_settings by the owner (days).
insert into site_settings (key, value) values
  ('retention_notices_days', '180'),
  ('retention_security_days', '30'),
  ('retention_audit_days', '365')
on conflict (key) do nothing;
