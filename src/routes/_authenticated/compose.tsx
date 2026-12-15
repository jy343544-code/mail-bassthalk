import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Send, Users, Search, MessageSquare } from "lucide-react";
import { sendMessage } from "@/lib/mail.functions";
import { fetchPeople } from "@/lib/queries";
import { roleLabel } from "@/lib/identity";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";

export const Route = createFileRoute("/_authenticated/compose")({
  head: () => ({ meta: [{ title: "رسالة جديدة | Luxury Routes" }] }),
  component: Compose,
});

function Compose() {
  const { me } = Route.useRouteContext();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const people = useQuery({ queryKey: ["people"], queryFn: fetchPeople });
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [to, setTo] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);

  const others = useMemo(() => (people.data ?? []).filter((p) => p.id !== me.id), [people.data, me.id]);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? others.filter((p) => p.full_name.toLowerCase().includes(q) || p.username.toLowerCase().includes(q)) : others;
  }, [others, search]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!to.length) return toast.error("اختر مستلمًا واحدًا على الأقل");
    if (!subject.trim()) return toast.error("اكتب عنوان الرسالة");
    setBusy(true);
    try {
      const result = await sendMessage({ data: { subject: subject.trim(), body, recipientIds: to } });
      toast.success("تم إرسال الرسالة");
      await qc.invalidateQueries({ queryKey: ["messages"] });
      navigate({ to: "/inbox/$id", params: { id: result.id }, search: { f: "sent" } });
    } catch (error) {
      toast.error((error as Error).message || "تعذر إرسال الرسالة");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="h-full overflow-y-auto p-3 md:p-6">
      <form onSubmit={submit} className="mx-auto max-w-4xl space-y-5 rounded-2xl border bg-card p-4 shadow-sm md:p-7">
        <div className="flex items-center gap-3 border-b pb-5">
          <div className="grid size-12 place-items-center rounded-xl bg-primary/10 text-primary"><MessageSquare className="size-6" /></div>
          <div><h1 className="text-xl font-bold md:text-2xl">رسالة جديدة</h1><p className="text-xs text-muted-foreground">أرسل بريدًا داخليًا إلى زملائك في Luxury Routes</p></div>
        </div>
        <section className="space-y-3">
          <Label className="flex items-center gap-2"><Users className="size-4 text-primary" /> المستلمون ({to.length})</Label>
          <div className="rounded-xl border p-3">
            <div className="relative"><Search className="absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" /><Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="ابحث عن موظف..." className="pr-9" /></div>
            <div className="mt-3 grid max-h-64 gap-2 overflow-y-auto sm:grid-cols-2">
              {people.isLoading && <p className="col-span-full p-4 text-center text-sm text-muted-foreground">جاري تحميل الموظفين...</p>}
              {people.isError && <div className="col-span-full p-4 text-center text-sm text-destructive">تعذر تحميل قائمة الموظفين. <button type="button" className="underline" onClick={() => people.refetch()}>إعادة المحاولة</button></div>}
              {filtered.map((person) => <label key={person.id} className="flex cursor-pointer items-center gap-3 rounded-xl border p-3 hover:bg-muted/50">
                <Checkbox checked={to.includes(person.id)} onCheckedChange={(checked) => setTo((old) => checked ? [...new Set([...old, person.id])] : old.filter((id) => id !== person.id))} />
                <span className="grid size-9 place-items-center rounded-full bg-muted font-bold">{person.full_name.trim()[0] ?? "؟"}</span>
                <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{person.full_name}</span><span className="text-xs text-muted-foreground">{person.role ? roleLabel[person.role] : "موظف"}</span></span>
              </label>)}
              {!people.isLoading && !people.isError && filtered.length === 0 && <p className="col-span-full p-4 text-center text-sm text-muted-foreground">لا توجد نتائج.</p>}
            </div>
          </div>
        </section>
        <section className="space-y-2"><Label>عنوان الرسالة</Label><Input value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={200} placeholder="اكتب عنوانًا واضحًا..." required /></section>
        <section className="space-y-2"><Label>محتوى الرسالة</Label><Textarea value={body} onChange={(e) => setBody(e.target.value)} rows={10} maxLength={12000} placeholder="اكتب رسالتك هنا..." className="leading-8" /><p className="text-left text-xs text-muted-foreground">{body.length}/12000</p></section>
        <div className="flex flex-col-reverse gap-3 border-t pt-5 sm:flex-row sm:items-center sm:justify-between"><p className="text-xs text-muted-foreground">ستُرسل الرسالة إلى {to.length} مستلم.</p><Button type="submit" disabled={busy || people.isLoading || people.isError} className="gap-2 sm:min-w-40"><Send className="size-4" />{busy ? "جاري الإرسال..." : "إرسال الرسالة"}</Button></div>
      </form>
    </div>
  );
}
