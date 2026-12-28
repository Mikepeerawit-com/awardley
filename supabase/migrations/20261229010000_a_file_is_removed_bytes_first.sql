-- A file leaves its Tender only once its bytes are gone.
--
-- The row is marked, the object is removed, and the row goes last: whichever step fails, the
-- file is still listed and *Remove* can be pressed again. An object on a Tender cannot be
-- removed until its row is marked. No existing row changes.

-- Gives up on a lock rather than queue for it, as 20261229000000 does.
select set_config('before_files.lock_timeout', current_setting('lock_timeout'), false);
set lock_timeout = '3s';

alter table public.tender_files
  add column being_removed boolean not null default false;

comment on column public.tender_files.being_removed is
  'Somebody who may remove this file has asked to. It is what lets the object go while the row still names it.';

-- The one column anybody signed in may change, by the same people who may delete the row.
grant update (being_removed) on table public.tender_files to authenticated;

create policy uploader_or_owner_marks on public.tender_files
  for update to authenticated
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
  )
  with check (org_id = public.current_org_id());

create policy files_marked_may_go on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'files'
    and (storage.foldername(name))[1] = public.current_org_id()::text
    and exists (
      select 1 from public.tender_files f
      where f.storage_path = objects.name
        and f.being_removed
        and (
          f.uploaded_by_user_id = auth.uid()
          or exists (
            select 1 from public.tenders t
            where t.id = f.tender_id
              and t.org_id = f.org_id
              and t.owner_user_id = auth.uid()
          )
        )
    )
  );

-- Bytes on no Tender are nobody's to read but whoever sent them, who needs to between the
-- upload and the row. `restrictive`, so it narrows the read policy beside it, and every
-- other bucket passes straight through.
create policy files_unlisted_are_the_uploaders on storage.objects
  as restrictive
  for select to authenticated
  using (
    bucket_id is distinct from 'files'
    or owner_id = auth.uid()::text
    or exists (select 1 from public.tender_files f where f.storage_path = objects.name)
  );

select set_config('lock_timeout', current_setting('before_files.lock_timeout'), false);
-- The saved value is emptied, so nothing of it stays on a connection that is used again.
select set_config('before_files.lock_timeout', '', false);
