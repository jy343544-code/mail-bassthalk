import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { Users, UserCheck, UserRoundX, PhoneCall, CalendarClock, GraduationCap, HeartHandshake, TrendingUp, RefreshCw, Activity } from "lucide-react";
import { getStudentFollowupStats } from "@/lib/call-followup.functions";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/_authenticated/stats")({
  head: () => ({ meta: [{ title: "أداء متابعة الطلاب" }] }),
  component: Stats,
});

function StatCard({ icon: Icon, label, value, hint }: {
  icon: typeof Users; label: string; value: number; hint: string;
}) {
  return <div className="rounded-2xl border bg-card p-4 shadow-sm">
    <div className="flex items-center justify-between gap-3"><span className="text-sm text-muted-foreground">{label}</span><span className="grid size-10 place-items-center rounded-xl bg-primary/10 text-primary"><Icon className="size-5" /></span></div>
    <p className="mt-3 text-3xl font-extrabold tabular-nums">{value.toLocaleString("ar-EG")}</p>
    <p className="mt-1 text-xs text-muted-foreground">{hint}</p>
  </div>;
}

function Stats() {
  const q = useQuery({ queryKey: ["student-followup-stats"], queryFn: () => getStudentFollowupStats(), refetchInterval: 30000 });
  if (q.isLoading) return <div className="flex min-h-64 items-center justify-center text-sm text-muted-foreground">جاري تحميل أداء المتابعة...</div>;
  if (q.error || !q.data) return <div className="p-6 text-center">
    <Activity className="mx-auto mb-3 size-9 text-destructive" />
    <p className="text-sm text-destructive">{(q.error as Error)?.message || "تعذر تحميل الإحصائيات"}</p>
    <Button variant="outline" size="sm" className="mt-3 gap-2" onClick={() => q.refetch()}><RefreshCw className="size-4" /> إعادة المحاولة</Button>
  </div>;
  const s = q.data;
  const max = Math.max(1, ...s.days.map((d: any) => d.count));
  return <div dir="rtl" className="mx-auto max-w-7xl space-y-6 p-3 md:p-6">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h1 className="text-2xl font-bold">أداء متابعة الطلاب</h1><p className="mt-1 text-sm text-muted-foreground">مؤشرات الفريق ومحاولات التواصل والاشتراكات.</p></div>
      <Button variant="outline" size="sm" className="gap-2" disabled={q.isFetching} onClick={() => q.refetch()}><RefreshCw className={`size-4 ${q.isFetching ? "animate-spin" : ""}`} /> تحديث البيانات</Button>
    </div>
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <StatCard icon={Users} label="إجمالي الطلاب" value={s.total} hint="كل سجلات الطلاب المتاحة" />
      <StatCard icon={UserCheck} label="أرقام مسندة" value={s.assigned} hint="تم توزيعها على موظفين" />
      <StatCard icon={UserRoundX} label="أرقام غير مسندة" value={s.unassigned} hint="جاهزة للتوزيع" />
      <StatCard icon={PhoneCall} label="مكالمات اليوم" value={s.callsToday} hint={`${s.contacted} طالب تم التواصل معه إجمالًا`} />
      <StatCard icon={GraduationCap} label="تم الاشتراك" value={s.enrolled} hint={`معدل التحويل ${s.conversionRate}% من الطلاب المتواصل معهم`} />
      <StatCard icon={HeartHandshake} label="مهتمون" value={s.interested} hint="آخر حالة متابعة للطالب" />
      <StatCard icon={CalendarClock} label="مواعيد متابعة مستحقة" value={s.dueFollowups} hint="موعدها اليوم أو سابقًا" />
      <StatCard icon={TrendingUp} label="لم يرد" value={s.notAnswered} hint="آخر نتيجة مسجلة" />
    </div>
    <section className="rounded-2xl border bg-card p-4 shadow-sm md:p-6">
      <div className="mb-5 flex items-center justify-between gap-3"><div><h2 className="font-bold">نشاط التواصل خلال 14 يومًا</h2><p className="mt-1 text-xs text-muted-foreground">عدد محاولات المتابعة المسجلة يوميًا</p></div><span className="text-xs text-muted-foreground">آخر أسبوعين</span></div>
      <div className="flex h-52 items-end gap-1.5 sm:gap-3">
        {s.days.map((d: any) => <div key={d.day} className="group flex min-w-0 flex-1 flex-col items-center justify-end gap-2" title={`${d.day}: ${d.count}`}>
          <span className="text-[10px] font-semibold text-muted-foreground">{d.count || ""}</span>
          <div className="w-full max-w-10 rounded-t-lg bg-primary transition-all group-hover:opacity-75" style={{ height: `${Math.max(3, (d.count / max) * 155)}px` }} />
          <span className="text-[10px] text-muted-foreground">{Number(d.day.slice(8))}</span>
        </div>)}
      </div>
    </section>
    <section className="overflow-hidden rounded-2xl border bg-card shadow-sm">
      <div className="border-b p-4"><h2 className="font-bold">أداء الموظفين</h2><p className="mt-1 text-xs text-muted-foreground">الأرقام المسندة، الطلاب الذين تم التواصل معهم، المكالمات اليوم والاشتراكات.</p></div>
      {s.byEmployee.length === 0 ? <p className="p-8 text-center text-sm text-muted-foreground">لا توجد بيانات أداء حتى الآن.</p> : <div className="overflow-x-auto">
        <table className="w-full min-w-[650px] text-sm">
          <thead><tr className="border-b text-right text-muted-foreground"><th className="p-3">الموظف</th><th className="p-3">الأرقام المسندة</th><th className="p-3">تم التواصل</th><th className="p-3">مكالمات اليوم</th><th className="p-3">إجمالي المحاولات</th><th className="p-3">الاشتراكات</th></tr></thead>
          <tbody>{s.byEmployee.map((employee: any) => <tr key={employee.id} className="border-b last:border-0"><td className="p-3 font-semibold">{employee.name}</td><td className="p-3 tabular-nums">{employee.assigned}</td><td className="p-3 tabular-nums">{employee.contacted}</td><td className="p-3 tabular-nums">{employee.callsToday}</td><td className="p-3 tabular-nums">{employee.totalCalls}</td><td className="p-3 font-bold text-primary tabular-nums">{employee.enrolled}</td></tr>)}</tbody>
        </table>
      </div>}
    </section>
    <p className="text-center text-xs text-muted-foreground">يتم تحديث الإحصائيات تلقائيًا كل 30 ثانية، ويعرض كل حساب البيانات المسموح له بالوصول إليها.</p>
  </div>;
}
