-- A Tender keeps the PDF, Excel and Word files that belong to it.
--
-- The same private road the images take (20260821010000): one private bucket, the Org id as
-- the first part of the path, uploads and reads through signed links. A bucket of its own,
-- because the size and the types differ and a bucket holds one answer to each.
--
-- Everybody in the Org may open a file. Taking one away is narrower: the person who added
-- it, or the Tender's Owner. Both rules are kept here, and the app asks them first.

-- Adding the policies and keys below locks tables that are in use, so it gives up rather than
-- queue behind a long transaction with every write behind it. For this file only, as in
-- 20261226130000. A failure rolls the whole file back.
select set_config('before_files.lock_timeout', current_setting('lock_timeout'), false);
set lock_timeout = '3s';

-- A `files` bucket that is already there is kept only when it is this one. With any other
-- settings the limits below would not be the ones in force, so the file stops instead.
do $$
declare
  -- 20 MB. Kept in step by hand, with the types, with src/lib/files/files.ts.
  largest constant bigint := 20971520;
  types constant text[] := array[
    'application/pdf',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ];
begin
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('files', 'files', false, largest, types)
  on conflict do nothing;

  if not exists (
    select 1 from storage.buckets b
    where b.id = 'files'
      and b.name = 'files'
      and b.public = false
      and b.file_size_limit = largest
      and b.allowed_mime_types @> types
      and b.allowed_mime_types <@ types
  ) then
    raise exception 'A storage bucket called "files" already exists with other settings. Nothing was changed. Look at what it holds before going on.';
  end if;
end
$$;

-- A key that carries the Org can only point at a unique (org_id, id). `tenders` has one since
-- 20261226120000, so this adds its own only where there is none.
do $$
begin
  if not exists (
    select 1
    from pg_constraint c
    where c.conrelid = 'public.tenders'::regclass
      and c.contype in ('u', 'p')
      and (
        select array_agg(a.attname::text order by a.attname::text)
        from pg_attribute a
        where a.attrelid = c.conrelid and a.attnum = any (c.conkey)
      ) = array['id', 'org_id']
  ) then
    alter table public.tenders
      add constraint tenders_org_and_id_for_files_key unique (org_id, id);
  end if;
end
$$;

create table public.tender_files (
  id                  uuid primary key default gen_random_uuid(),
  org_id              uuid not null references public.orgs(id),
  tender_id           uuid not null,
  storage_path        text not null unique,
  file_name           text not null,
  content_type        text not null,
  byte_size           bigint not null,
  uploaded_by_user_id uuid not null references public.users(id),
  uploaded_at         timestamptz not null default now(),

  -- The Tender and the person both belong to the Org the row says it is in.
  constraint tender_files_tender_id_fkey
    foreign key (org_id, tender_id) references public.tenders (org_id, id) on delete cascade,
  constraint tender_files_uploaded_by_membership_fkey
    foreign key (org_id, uploaded_by_user_id) references public.memberships (org_id, user_id),

  -- Only this Tender's own folder, and only a name this app made up.
  constraint tender_files_path_is_its_tenders check (
    storage_path ~ (
      '^' || org_id::text || '/tenders/' || tender_id::text
      || '/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(pdf|xlsx|xls|docx|doc)$'
    )
  ),
  constraint tender_files_name_is_text check (
    char_length(file_name) between 1 and 255 and file_name !~ '[[:cntrl:]]'
  ),
  constraint tender_files_type_is_known check (
    content_type in (
      'application/pdf',
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    )
  ),
  constraint tender_files_size_is_allowed check (byte_size between 1 and 20971520)
);

comment on table public.tender_files is
  'PDF, Excel and Word files on a Tender. Everybody in the Org may open one; the person who added it and the Tender''s Owner may remove it.';
comment on column public.tender_files.file_name is
  'What the person''s file was called. Text to show, and never part of the stored path.';

create index tender_files_by_tender on public.tender_files (org_id, tender_id, uploaded_at);

-- ---------------------------------------------------------------------------------
-- Rows
-- ---------------------------------------------------------------------------------

alter table public.tender_files enable row level security;

create policy org_members_read on public.tender_files
  for select to authenticated
  using (org_id = public.current_org_id());

create policy org_members_add_their_own on public.tender_files
  for insert to authenticated
  with check (org_id = public.current_org_id() and uploaded_by_user_id = auth.uid());

create policy uploader_or_owner_removes on public.tender_files
  for delete to authenticated
  using (
    org_id = public.current_org_id()
    and (
      uploaded_by_user_id = auth.uid()
      or exists (
        select 1 from public.tenders t
        where t.id = tender_files.tender_id
          and t.org_id = tender_files.org_id
          and t.owner_user_id = auth.uid()
      )
    )
  );

-- No update for anybody signed in: a file is added or removed, never edited. And `id` and
-- `uploaded_at` are the database's to say, so neither is in the insert.
revoke all on table public.tender_files from anon, authenticated;
grant select, delete on table public.tender_files to authenticated;
grant insert (
  org_id, tender_id, storage_path, file_name, content_type, byte_size, uploaded_by_user_id
) on table public.tender_files to authenticated;
grant select, insert, update, delete on table public.tender_files to service_role;

-- ---------------------------------------------------------------------------------
-- Objects
-- ---------------------------------------------------------------------------------
--
-- `insert` is what signing an upload checks and `select` what signing a read checks. There
-- is no `update`, so a stored file cannot be written over, and no `insert` at a path a row
-- names, whatever state that row is in. It is asked when an upload link is given, and a
-- link is good for two hours.

create policy files_org_members_read on storage.objects
  for select to authenticated
  using (
    bucket_id = 'files'
    and (storage.foldername(name))[1] = public.current_org_id()::text
  );

create policy files_org_members_add on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'files'
    and (storage.foldername(name))[1] = public.current_org_id()::text
    and not exists (
      select 1 from public.tender_files f where f.storage_path = objects.name
    )
  );

-- An object still listed on its Tender cannot be removed at all: the row goes first, by the
-- rule above, and then its bytes may.
create policy files_uploader_or_owner_removes on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'files'
    and (storage.foldername(name))[1] = public.current_org_id()::text
    and not exists (
      select 1 from public.tender_files f where f.storage_path = objects.name
    )
    and (
      owner_id = auth.uid()::text
      or exists (
        select 1 from public.tenders t
        where t.id::text = (storage.foldername(objects.name))[3]
          and t.org_id = public.current_org_id()
          and t.owner_user_id = auth.uid()
      )
    )
  );

select set_config('lock_timeout', current_setting('before_files.lock_timeout'), false);
-- The saved value is emptied, so nothing of it stays on a connection that is used again.
select set_config('before_files.lock_timeout', '', false);
