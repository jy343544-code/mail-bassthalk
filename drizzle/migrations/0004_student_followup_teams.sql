-- Student follow-up: teams, assignments, student metadata and scoped access.
-- Additive migration; existing contacts and call history are preserved.

create table public.teams (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  leader_id uuid not null references auth.users(id) on delete restrict,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  unique (name)
);

create table public.team_members (
  team_id uuid not null references public.teams(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  primary key (team_id, user_id)
);

create unique index if not exists team_members_one_team_per_user_idx
  on public.team_members(user_id);

alter table public.call_followup_contacts
  add column if not exists assigned_to uuid references auth.users(id) on delete set null,
  add column if not exists assigned_team_id uuid references public.teams(id) on delete set null,
  add column if not exists assigned_by uuid references auth.users(id) on delete set null,
  add column if not exists assigned_at timestamptz,
  add column if not exists next_followup_at date,
  add column if not exists governorate text not null default '',
  add column if not exists grade text not null default '',
  add column if not exists source text not null default '',
  add column if not exists updated_at timestamptz not null default now();

create index if not exists call_followup_contacts_assigned_idx
  on public.call_followup_contacts(assigned_to, next_followup_at);
create index if not exists call_followup_contacts_team_idx
  on public.call_followup_contacts(assigned_team_id, assigned_at);

create table public.call_followup_assignments (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid not null references public.call_followup_contacts(id) on delete cascade,
  assigned_to uuid not null references auth.users(id),
  assigned_by uuid not null references auth.users(id),
  team_id uuid references public.teams(id) on delete set null,
  assignment_type text not null check (assignment_type in ('manual', 'automatic', 'reassigned')),
  assigned_at timestamptz not null default now()
);

create index call_followup_assignments_contact_idx
  on public.call_followup_assignments(contact_id, assigned_at desc);
create index call_followup_assignments_employee_idx
  on public.call_followup_assignments(assigned_to, assigned_at desc);

alter table public.teams enable row level security;
alter table public.team_members enable row level security;
alter table public.call_followup_assignments enable row level security;

create policy "teams visible to their members and supervisors"
on public.teams for select to authenticated
using (
  public.has_role((select auth.uid()), 'supervisor')
  or leader_id = (select auth.uid())
  or exists (
    select 1 from public.team_members tm
    where tm.team_id = teams.id and tm.user_id = (select auth.uid())
  )
);

create policy "supervisors manage teams"
on public.teams for all to authenticated
using (public.has_role((select auth.uid()), 'supervisor'))
with check (public.has_role((select auth.uid()), 'supervisor'));

create policy "team membership visible to team members"
on public.team_members for select to authenticated
using (
  user_id = (select auth.uid())
  or public.has_role((select auth.uid()), 'supervisor')
  or exists (
    select 1 from public.teams t
    where t.id = team_members.team_id and t.leader_id = (select auth.uid())
  )
);

create policy "supervisors manage team membership"
on public.team_members for all to authenticated
using (public.has_role((select auth.uid()), 'supervisor'))
with check (public.has_role((select auth.uid()), 'supervisor'));

drop policy if exists "read_visible_call_contacts" on public.call_followup_contacts;
drop policy if exists "insert_visible_call_contacts" on public.call_followup_contacts;
drop policy if exists "update visible call contacts" on public.call_followup_contacts;

create policy "contacts scoped to assigned employee team or supervisor"
on public.call_followup_contacts for select to authenticated
using (
  public.has_role((select auth.uid()), 'supervisor')
  or assigned_to = (select auth.uid())
  or (
    public.has_role((select auth.uid()), 'manager')
    and (
      assigned_team_id is null
      or exists (
        select 1 from public.teams t
        where t.id = call_followup_contacts.assigned_team_id
          and t.leader_id = (select auth.uid())
      )
    )
  )
);

create policy "staff import contacts"
on public.call_followup_contacts for insert to authenticated
with check (
  public.has_role((select auth.uid()), 'supervisor')
  or public.has_role((select auth.uid()), 'manager')
);

create policy "assigned employees and team leaders update contacts"
on public.call_followup_contacts for update to authenticated
using (
  assigned_to = (select auth.uid())
  or public.has_role((select auth.uid()), 'supervisor')
  or (
    public.has_role((select auth.uid()), 'manager')
    and (
      assigned_team_id is null
      or exists (
        select 1 from public.teams t
        where t.id = call_followup_contacts.assigned_team_id
          and t.leader_id = (select auth.uid())
      )
    )
  )
)
with check (
  assigned_to = (select auth.uid())
  or public.has_role((select auth.uid()), 'supervisor')
  or (
    public.has_role((select auth.uid()), 'manager')
    and (
      assigned_team_id is null
      or exists (
        select 1 from public.teams t
        where t.id = call_followup_contacts.assigned_team_id
          and t.leader_id = (select auth.uid())
      )
    )
  )
);

drop policy if exists "read_own_call_logs" on public.call_followup_logs;
drop policy if exists "insert_own_call_logs" on public.call_followup_logs;
drop policy if exists "read own call logs or staff" on public.call_followup_logs;
drop policy if exists "employees create own call logs" on public.call_followup_logs;

create policy "call logs scoped to employee team or supervisor"
on public.call_followup_logs for select to authenticated
using (
  employee_id = (select auth.uid())
  or public.has_role((select auth.uid()), 'supervisor')
  or (
    public.has_role((select auth.uid()), 'manager')
    and exists (
      select 1 from public.call_followup_contacts c
      join public.teams t on t.id = c.assigned_team_id
      where c.id = call_followup_logs.contact_id
        and t.leader_id = (select auth.uid())
    )
  )
);

create policy "employees log calls for assigned students"
on public.call_followup_logs for insert to authenticated
with check (
  employee_id = (select auth.uid())
  and (
    public.has_role((select auth.uid()), 'supervisor')
    or exists (
      select 1 from public.call_followup_contacts c
      where c.id = call_followup_logs.contact_id
        and (
          c.assigned_to = (select auth.uid())
          or (
            public.has_role((select auth.uid()), 'manager')
            and exists (
              select 1 from public.teams t
              where t.id = c.assigned_team_id and t.leader_id = (select auth.uid())
            )
          )
        )
    )
  )
);

create policy "team assignment history visible to team"
on public.call_followup_assignments for select to authenticated
using (
  assigned_to = (select auth.uid())
  or public.has_role((select auth.uid()), 'supervisor')
  or (
    public.has_role((select auth.uid()), 'manager')
    and exists (
      select 1 from public.teams t
      where t.id = call_followup_assignments.team_id
        and t.leader_id = (select auth.uid())
    )
  )
);

create policy "staff create assignment history"
on public.call_followup_assignments for insert to authenticated
with check (
  public.has_role((select auth.uid()), 'supervisor')
  or (
    public.has_role((select auth.uid()), 'manager')
    and exists (
      select 1 from public.teams t
      where t.id = call_followup_assignments.team_id
        and t.leader_id = (select auth.uid())
    )
  )
);

grant select, insert, update, delete on public.teams to authenticated;
grant select, insert, update, delete on public.team_members to authenticated;
grant select, insert on public.call_followup_assignments to authenticated;
grant select, insert, update on public.call_followup_contacts to authenticated;
grant select, insert on public.call_followup_logs to authenticated;

create or replace function public.assign_call_followup_contacts(
  p_contact_ids uuid[],
  p_employee_ids uuid[],
  p_assignment_type text default 'automatic'
)
returns integer
language plpgsql
security invoker
set search_path = public, pg_temp
as $function$
declare
  v_contact_id uuid;
  v_employee_id uuid;
  v_team_id uuid;
  v_ordinal bigint;
  v_assigned integer := 0;
  v_employee_count integer;
begin
  if auth.uid() is null then
    raise exception 'يجب تسجيل الدخول أولاً';
  end if;

  if not (
    public.has_role(auth.uid(), 'supervisor')
    or public.has_role(auth.uid(), 'manager')
  ) then
    raise exception 'ليس لديك صلاحية توزيع الأرقام';
  end if;

  if coalesce(array_length(p_contact_ids, 1), 0) = 0
    or coalesce(array_length(p_employee_ids, 1), 0) = 0 then
    raise exception 'اختر أرقامًا وموظفًا واحدًا على الأقل';
  end if;

  if array_length(p_contact_ids, 1) > 5000
    or array_length(p_employee_ids, 1) > 100 then
    raise exception 'حجم التوزيع أكبر من الحد المسموح';
  end if;

  if p_assignment_type not in ('manual', 'automatic', 'reassigned') then
    raise exception 'نوع التوزيع غير صحيح';
  end if;

  v_employee_count := array_length(p_employee_ids, 1);

  if exists (
    select 1
    from unnest(p_employee_ids) as e(id)
    where not public.has_role(e.id, 'employee')
  ) then
    raise exception 'يمكن توزيع الأرقام على حسابات الموظفين فقط';
  end if;

  if public.has_role(auth.uid(), 'manager')
    and not public.has_role(auth.uid(), 'supervisor')
    and exists (
      select 1
      from unnest(p_employee_ids) as e(id)
      where not exists (
        select 1
        from public.team_members tm
        join public.teams t on t.id = tm.team_id
        where tm.user_id = e.id and t.leader_id = auth.uid()
      )
    ) then
    raise exception 'يمكنك التوزيع على موظفي فريقك فقط';
  end if;

  for v_contact_id, v_ordinal in
    select x.id, x.ordinality
    from unnest(p_contact_ids) with ordinality as x(id, ordinality)
  loop
    v_employee_id := p_employee_ids[((v_ordinal - 1) % v_employee_count) + 1];

    select tm.team_id into v_team_id
    from public.team_members tm
    join public.teams t on t.id = tm.team_id
    where tm.user_id = v_employee_id
      and (
        public.has_role(auth.uid(), 'supervisor')
        or t.leader_id = auth.uid()
      )
    order by tm.created_at asc
    limit 1;

    update public.call_followup_contacts c
    set assigned_to = v_employee_id,
        assigned_team_id = v_team_id,
        assigned_by = auth.uid(),
        assigned_at = now(),
        updated_at = now()
    where c.id = v_contact_id
      and (
        public.has_role(auth.uid(), 'supervisor')
        or (
          public.has_role(auth.uid(), 'manager')
          and (
            c.assigned_team_id is null
            or exists (
              select 1 from public.teams t
              where t.id = c.assigned_team_id and t.leader_id = auth.uid()
            )
          )
        )
      );

    if found then
      insert into public.call_followup_assignments
        (contact_id, assigned_to, assigned_by, team_id, assignment_type)
      values
        (v_contact_id, v_employee_id, auth.uid(), v_team_id, p_assignment_type);
      v_assigned := v_assigned + 1;
    end if;
  end loop;

  return v_assigned;
end;
$function$;

revoke all on function public.assign_call_followup_contacts(uuid[], uuid[], text) from public, anon;
grant execute on function public.assign_call_followup_contacts(uuid[], uuid[], text) to authenticated;

-- Seed a practical set of student follow-up outcomes for a fresh installation.
insert into public.call_followup_statuses (label, sort_order)
values
  ('تم الاشتراك', 1),
  ('مهتم', 2),
  ('تم الرد', 3),
  ('لم يرد', 4),
  ('إعادة التواصل', 5),
  ('غير مهتم', 6),
  ('رقم غير صحيح', 7)
on conflict (label) do nothing;

create or replace function public.save_call_followup_log(
  p_contact_id uuid,
  p_status_id uuid,
  p_note text,
  p_next_followup_at date default null
)
returns uuid
language plpgsql
security invoker
set search_path = public, pg_temp
as $function$
declare
  v_assigned_to uuid;
  v_team_id uuid;
  v_log_id uuid;
begin
  if auth.uid() is null then
    raise exception 'يجب تسجيل الدخول أولاً';
  end if;

  select c.assigned_to, c.assigned_team_id
    into v_assigned_to, v_team_id
  from public.call_followup_contacts c
  where c.id = p_contact_id;

  if not found then
    raise exception 'الطالب غير متاح لحسابك';
  end if;

  if not (
    v_assigned_to = auth.uid()
    or public.has_role(auth.uid(), 'supervisor')
    or (
      public.has_role(auth.uid(), 'manager')
      and exists (
        select 1 from public.teams t
        where t.id = v_team_id and t.leader_id = auth.uid()
      )
    )
  ) then
    raise exception 'ليس لديك صلاحية تسجيل متابعة لهذا الطالب';
  end if;

  if not exists (
    select 1 from public.call_followup_statuses s
    where s.id = p_status_id and s.is_active = true
  ) then
    raise exception 'حالة المتابعة غير متاحة';
  end if;

  insert into public.call_followup_logs
    (contact_id, status_id, employee_id, note)
  values
    (p_contact_id, p_status_id, auth.uid(), coalesce(trim(p_note), ''))
  returning id into v_log_id;

  update public.call_followup_contacts
  set next_followup_at = p_next_followup_at,
      updated_at = now()
  where id = p_contact_id;

  return v_log_id;
end;
$function$;

revoke all on function public.save_call_followup_log(uuid, uuid, text, date) from public, anon;
grant execute on function public.save_call_followup_log(uuid, uuid, text, date) to authenticated;
