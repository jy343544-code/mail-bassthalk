-- Break the teams/team_members RLS cycle safely.
create or replace function public.is_team_member(_team_id uuid, _user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select _user_id = (select auth.uid())
    and exists (
      select 1 from public.team_members tm
      where tm.team_id = _team_id and tm.user_id = _user_id
    );
$function$;

revoke all on function public.is_team_member(uuid, uuid) from public, anon;
grant execute on function public.is_team_member(uuid, uuid) to authenticated;

drop policy if exists "teams visible to their members and supervisors" on public.teams;
create policy "teams visible to their members and supervisors"
on public.teams for select to authenticated
using (
  public.has_role((select auth.uid()), 'supervisor')
  or leader_id = (select auth.uid())
  or public.is_team_member(id, (select auth.uid()))
);
