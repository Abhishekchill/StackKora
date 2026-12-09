-- The first schema. Holds GitHub ids, PR numbers, statuses and reasons. No titles, descriptions, branch
-- names, file names or source code, and no author login (an id is enough). Never edit this file once it
-- has been applied anywhere: add 0002_... instead.

create table installations (
  id bigint primary key,
  account_id bigint not null,
  account_login text not null,
  account_type text not null check (account_type in ('User', 'Organization')),
  suspended_at timestamptz,
  created_at timestamptz not null default now()
);

create table repositories (
  id bigint primary key,
  installation_id bigint not null references installations (id) on delete cascade,
  full_name text not null,
  default_branch text not null,
  mode text not null default 'observe' check (mode in ('observe', 'enforce')),
  contract_version text,
  contract_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index repositories_installation_id on repositories (installation_id);

create table pull_requests (
  repository_id bigint not null references repositories (id) on delete cascade,
  number integer not null check (number > 0),
  author_id bigint not null,
  head_sha text not null check (head_sha ~ '^[0-9a-f]{40,64}$'),
  status text not null check (status in ('not-evaluated', 'exempt', 'needs-work', 'maintainer-review', 'approve-ci', 'checking', 'eligible')),
  queue_state text not null default 'none' check (queue_state in ('none', 'waiting', 'ready')),
  queue_position integer check (queue_position > 0),
  first_passed_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (repository_id, number)
);

-- Every decision ever made. Append-only: it is the audit log.
create table evaluations (
  id bigint generated always as identity primary key,
  repository_id bigint not null,
  pr_number integer not null,
  head_sha text not null,
  status text not null check (status in ('not-evaluated', 'exempt', 'needs-work', 'maintainer-review', 'approve-ci', 'checking', 'eligible')),
  reasons jsonb not null default '[]' check (jsonb_typeof(reasons) = 'array'),
  contract_version text,
  engine_version text not null,
  created_at timestamptz not null default now(),
  foreign key (repository_id, pr_number) references pull_requests (repository_id, number) on delete cascade
);
create index evaluations_pr on evaluations (repository_id, pr_number, created_at);
create index evaluations_created_at on evaluations (created_at);

-- No update, ever. A delete (and so a cascade from an uninstall) only inside a transaction that has run
-- set_config('stackkora.purge', 'on', true): the retention job (90 days) and the uninstall job do that.
create function evaluations_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'evaluations is append-only: a row cannot be changed';
  end if;
  if coalesce(current_setting('stackkora.purge', true), '') <> 'on' then
    raise exception 'evaluations rows are removed only by the retention or uninstall job';
  end if;
  if tg_level = 'ROW' then
    return old;
  end if;
  return null;
end
$$;
create trigger evaluations_no_change before update or delete on evaluations
  for each row execute function evaluations_guard();
create trigger evaluations_no_truncate before truncate on evaluations
  for each statement execute function evaluations_guard();

-- Delivery ids, to ignore a delivery GitHub sends twice. Deleted after 30 days.
create table webhook_deliveries (
  delivery_id text primary key,
  event text not null,
  received_at timestamptz not null default now()
);
create index webhook_deliveries_received_at on webhook_deliveries (received_at);
