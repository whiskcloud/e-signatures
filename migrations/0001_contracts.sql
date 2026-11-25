-- Contracts are Markdown agreements made from templates. Each signer opens their own link, fills
-- in their fields and taps to sign. Every change is an event in a hash-chained trail.

-- Installs from before contracts (PDF documents with placed fields) keep their old tables under
-- a legacy_ name; nothing is deleted. A new install skips this.
do $$
declare
  t text;
  r record;
begin
  if to_regclass('public.documents') is null then
    return;
  end if;
  foreach t in array array['settings', 'documents', 'recipients', 'fields', 'events', 'emails'] loop
    for r in select indexrelid::regclass::text as name from pg_index where indrelid = format('public.%I', t)::regclass loop
      execute format('alter index %I rename to %I', r.name, 'legacy_' || r.name);
    end loop;
    for r in
      select s.relname from pg_class s
      join pg_depend d on d.objid = s.oid and d.deptype = 'a'
      join pg_class tb on tb.oid = d.refobjid
      where s.relkind = 'S' and tb.relname = t and tb.relnamespace = 'public'::regnamespace
    loop
      execute format('alter sequence %I rename to %I', r.relname, 'legacy_' || r.relname);
    end loop;
    execute format('alter table %I rename to %I', t, 'legacy_' || t);
  end loop;
end $$;

create table if not exists settings (
  id int primary key default 1 check (id = 1),
  business_name text not null default 'Sign',
  accent text not null default '#e85d2a',
  reply_to text not null default '',
  expiry_days int not null default 30,
  reminder_days int not null default 3,
  time_zone text not null default 'America/New_York',
  webhook_url text not null default '',
  -- secret signs the signing links; webhook_secret signs webhook bodies. migrate.ts fills both.
  secret text not null default '',
  webhook_secret text not null default '',
  seeded boolean not null default false,
  updated_at timestamptz not null default now()
);
insert into settings (id) values (1) on conflict do nothing;

create table if not exists templates (
  id text primary key,
  title text not null,
  markdown text not null,
  created_by text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists contracts (
  id text primary key,
  template_id text references templates (id) on delete set null,
  title text not null,
  -- The agreement as sent: the template with its placeholders filled in. It never changes after
  -- sending; content_sha256 is its hash, recorded in the trail and on the certificate.
  markdown text not null,
  content_sha256 text not null,
  placeholders jsonb not null default '{}',
  field_defaults jsonb not null default '{}',
  status text not null default 'draft' check (status in ('draft', 'sent', 'signed', 'withdrawn', 'expired')),
  in_order boolean not null default false,
  test boolean not null default false,
  source text not null default 'dashboard' check (source in ('dashboard', 'api')),
  metadata text not null default '',
  message text not null default '',
  request_subject text not null default '',
  webhook_url text not null default '',
  owner_id text not null,
  owner_name text not null default '',
  owner_email text not null default '',
  signed_key text,
  signed_sha256 text,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  signed_at timestamptz,
  expires_at timestamptz,
  closed_reason text not null default ''
);
create index if not exists contracts_status on contracts (status, created_at desc);
create index if not exists contracts_signed_sha on contracts (signed_sha256);

create table if not exists signers (
  id bigserial primary key,
  contract_id text not null references contracts (id) on delete cascade,
  position int not null,
  name text not null,
  email text not null default '',
  company_name text not null default '',
  send_email boolean not null default true,
  redirect_url text not null default '',
  status text not null default 'waiting' check (status in ('waiting', 'sent', 'viewed', 'signed', 'declined')),
  field_values jsonb not null default '{}',
  signature text not null default '',
  signature_kind text not null default '' check (signature_kind in ('', 'drawn', 'typed')),
  sent_at timestamptz,
  viewed_at timestamptz,
  signed_at timestamptz,
  reminded_at timestamptz,
  decline_reason text not null default '',
  ip text not null default '',
  user_agent text not null default '',
  unique (contract_id, position)
);

create table if not exists events (
  id bigserial primary key,
  contract_id text not null references contracts (id) on delete cascade,
  at timestamptz not null default now(),
  action text not null,
  actor text not null,
  ip text not null default '',
  user_agent text not null default '',
  detail text not null default '',
  prev_hash text not null,
  hash text not null
);
create index if not exists events_contract on events (contract_id, id);

create table if not exists emails (
  id bigserial primary key,
  contract_id text references contracts (id) on delete cascade,
  kind text not null,
  to_email text not null,
  subject text not null,
  html text not null,
  text text not null,
  status text not null default 'pending' check (status in ('pending', 'sent', 'failed', 'demo')),
  error text not null default '',
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index if not exists emails_contract on emails (contract_id, id desc);

-- Only a hash of each API key is kept; the key itself is shown once.
create table if not exists api_keys (
  id serial primary key,
  label text not null,
  prefix text not null,
  hash text not null unique,
  created_by text not null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);

create table if not exists deliveries (
  id bigserial primary key,
  contract_id text references contracts (id) on delete cascade,
  url text not null,
  event text not null,
  payload jsonb not null,
  status text not null default 'pending' check (status in ('pending', 'delivered', 'failed', 'demo')),
  attempts int not null default 0,
  last_status int,
  last_error text not null default '',
  created_at timestamptz not null default now(),
  delivered_at timestamptz
);
create index if not exists deliveries_recent on deliveries (id desc);
