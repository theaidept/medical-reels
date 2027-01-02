create table if not exists users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  password_hash text not null,
  dictionary text[] not null default '{}',
  created_at timestamptz not null default now()
);
create table if not exists sessions (
  token_hash text primary key,
  user_id uuid not null references users on delete cascade,
  expires_at timestamptz not null
);
create table if not exists projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users on delete cascade,
  title text not null,
  status text not null default 'preparing' check (status in ('preparing','ready','failed')),
  language text not null default 'en',
  upload_key text not null,
  master_key text, preview_key text, thumb_key text,
  width int, height int, duration double precision, has_audio boolean,
  words jsonb, -- transcript, made once per video
  failure text,
  created_at timestamptz not null default now()
);
create index if not exists projects_user on projects (user_id, created_at desc);
create table if not exists edits (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects on delete cascade,
  request_id uuid not null unique, -- a repeated click can never charge twice
  template_id text not null,
  credits int not null,
  status text not null default 'processing' check (status in ('processing','ready','failed')),
  settings jsonb,
  version int not null default 1,
  failure text,
  export_status text not null default 'none' check (export_status in ('none','queued','rendering','ready','failed')),
  export_version int, export_key text, export_progress real not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists edits_project on edits (project_id, created_at desc);
-- The balance is always the sum of this table. Rows are never changed or deleted.
create table if not exists credit_entries (
  id bigint generated always as identity primary key,
  user_id uuid not null references users on delete cascade,
  amount int not null,
  reason text not null check (reason in ('trial','purchase','edit','refund','test')),
  reference text not null, -- edit id or payment id
  created_at timestamptz not null default now(),
  unique (reason, reference)
);
create index if not exists credit_entries_user on credit_entries (user_id, id desc);
create table if not exists share_links (
  edit_id uuid primary key references edits on delete cascade,
  token text not null unique,
  enabled boolean not null default true,
  allow_download boolean not null default false
);
create table if not exists jobs (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('prepare','edit','export')),
  target uuid not null,
  status text not null default 'queued' check (status in ('queued','running','done','failed')),
  attempts int not null default 0,
  run_after timestamptz not null default now(),
  locked_until timestamptz,
  error text
);
create index if not exists jobs_open on jobs (run_after) where status in ('queued','running');

-- Phase 2: the full editor
alter table projects add column if not exists clean_key text;
alter table users add column if not exists brand jsonb not null default '{}';
create table if not exists assets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users on delete cascade,
  name text not null,
  status text not null default 'preparing' check (status in ('preparing','ready','failed')),
  failure text,
  kind text check (kind in ('image','video','audio')),
  master_key text, preview_key text, thumb_key text,
  duration double precision,
  created_at timestamptz not null default now()
);
create index if not exists assets_user on assets (user_id, created_at desc);
create table if not exists edit_versions (
  edit_id uuid not null references edits on delete cascade,
  version int not null,
  settings jsonb not null,
  created_at timestamptz not null default now(),
  primary key (edit_id, version)
);
insert into edit_versions (edit_id, version, settings) select id, version, settings from edits where settings is not null on conflict do nothing;
alter table users add column if not exists presets jsonb not null default '[]'; -- saved caption styles
alter table jobs drop constraint if exists jobs_kind_check;
alter table jobs add constraint jobs_kind_check check (kind in ('prepare','edit','export','asset'));

-- Phase 3: teams. A team shares videos, files and styles. Credits are never shared.
create table if not exists teams (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  presets jsonb not null default '[]',
  invite_hash text unique,
  invite_until timestamptz,
  created_at timestamptz not null default now()
);
create table if not exists team_members (
  team_id uuid not null references teams on delete cascade,
  user_id uuid not null references users on delete cascade,
  role text not null check (role in ('owner','member')),
  joined_at timestamptz not null default now(),
  primary key (team_id, user_id)
);
create index if not exists team_members_user on team_members (user_id);
create unique index if not exists team_one_owner on team_members (team_id) where role = 'owner';
create table if not exists asset_teams (
  asset_id uuid not null references assets on delete cascade,
  team_id uuid not null references teams on delete cascade,
  primary key (asset_id, team_id)
);
alter table projects add column if not exists team_id uuid references teams;
create index if not exists projects_team on projects (team_id) where team_id is not null;
-- Who started the edit: they pay for it, and they get any refund.
do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = current_schema() and table_name = 'edits' and column_name = 'user_id') then
    alter table edits add column user_id uuid references users on delete set null;
    update edits e set user_id = p.user_id from projects p where p.id = e.project_id;
  end if;
end $$;

-- Behind Base44: it signs people in, so a customer is known by their Base44 user id and has no password here.
alter table users add column if not exists external_id text unique;
alter table users alter column password_hash drop not null;
alter table users drop constraint if exists users_email_key;
create unique index if not exists users_own_email on users (email) where external_id is null;
create table if not exists closed_customers (
  id_hash text primary key, -- a fingerprint of the Base44 user id, and nothing else
  closed_at timestamptz not null default now()
);
-- Messages waiting to be sent to Base44. Saved together with the change they describe.
create table if not exists app_events (
  id uuid primary key default gen_random_uuid(),
  type text not null check (type in ('reel.ready','reel.failed')),
  edit_id uuid not null references edits on delete cascade,
  user_id uuid not null references users on delete cascade,
  tries int not null default 0,
  run_after timestamptz not null default now(),
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  unique (edit_id, type)
);
create index if not exists app_events_waiting on app_events (run_after) where sent_at is null;
