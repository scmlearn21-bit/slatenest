-- Slatenest: boards in the cloud + sharing
-- Run this ONCE in Supabase → SQL Editor → New query → paste → Run.
-- Safe to run again (it skips what already exists).

create table if not exists public.slatenest_boards (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null default 'Untitled board',
  data jsonb not null default '{}'::jsonb,           -- settings + everything drawn on the board
  link_access text not null default 'private'
    check (link_access in ('private', 'view', 'edit')), -- who can open the share link
  updated_at timestamptz not null default now()
);

create index if not exists slatenest_boards_owner_idx on public.slatenest_boards (owner);

-- Row Level Security: you can only see and change your own boards directly
alter table public.slatenest_boards enable row level security;

drop policy if exists "slatenest owners" on public.slatenest_boards;
create policy "slatenest owners" on public.slatenest_boards
  for all to authenticated
  using (owner = (select auth.uid()))
  with check (owner = (select auth.uid()));

-- Friends open a shared board by its link (they need to know the board's id,
-- and the owner must have turned link sharing on). Nobody can list other people's boards.
create or replace function public.slatenest_get_board (p_id uuid)
returns setof public.slatenest_boards
language sql
security definer
set search_path = public
stable
as $$
  select *
  from public.slatenest_boards
  where id = p_id
    and auth.uid() is not null
    and (owner = auth.uid() or link_access in ('view', 'edit'));
$$;

-- Friends with "can edit" links save their changes through this
create or replace function public.slatenest_save_shared (p_id uuid, p_data jsonb)
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
  t timestamptz;
begin
  update public.slatenest_boards
     set data = p_data, updated_at = now()
   where id = p_id
     and auth.uid() is not null
     and (owner = auth.uid() or link_access = 'edit')
  returning updated_at into t;
  if t is null then
    raise exception 'not allowed';
  end if;
  return t;
end;
$$;

revoke all on function public.slatenest_get_board (uuid) from public, anon;
grant execute on function public.slatenest_get_board (uuid) to authenticated;
revoke all on function public.slatenest_save_shared (uuid, jsonb) from public, anon;
grant execute on function public.slatenest_save_shared (uuid, jsonb) to authenticated;

-- Imported worksheets (PDF pages / images) for synced + shared boards.
-- File names are random, so only people who have the board can find them.
insert into storage.buckets (id, name, public)
values ('slatenest-assets', 'slatenest-assets', true)
on conflict (id) do nothing;

drop policy if exists "slatenest assets upload" on storage.objects;
create policy "slatenest assets upload" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'slatenest-assets' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "slatenest assets update" on storage.objects;
create policy "slatenest assets update" on storage.objects
  for update to authenticated
  using (bucket_id = 'slatenest-assets' and (storage.foldername(name))[1] = auth.uid()::text);
