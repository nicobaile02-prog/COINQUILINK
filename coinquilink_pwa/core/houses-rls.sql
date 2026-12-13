-- ATTENZIONE: chiunque abbia la chiave pubblica potrà leggere e modificare tutti i Cerchi.
alter table public.houses enable row level security;
grant select, insert, update on public.houses to anon;

drop policy if exists cql_houses_select on public.houses;
create policy cql_houses_select on public.houses for select to anon using (true);
drop policy if exists cql_houses_insert on public.houses;
create policy cql_houses_insert on public.houses for insert to anon with check (true);
drop policy if exists cql_houses_update on public.houses;
create policy cql_houses_update on public.houses for update to anon using (true) with check (true);

do $$ begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'houses') then
    alter publication supabase_realtime add table public.houses;
  end if;
end $$;
