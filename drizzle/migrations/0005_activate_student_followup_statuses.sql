-- Ensure the student outcomes used by the follow-up workspace are active.
insert into public.call_followup_statuses (label, sort_order, is_active)
values
  ('تم الاشتراك', 1, true),
  ('مهتم', 2, true),
  ('تم الرد', 3, true),
  ('لم يرد', 4, true),
  ('إعادة التواصل', 5, true),
  ('غير مهتم', 6, true),
  ('رقم غير صحيح', 7, true)
on conflict (label) do update
set sort_order = excluded.sort_order,
    is_active = true;
