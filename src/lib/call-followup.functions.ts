import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

type Ctx = { supabase: any; userId: string };
async function hasRole(ctx: Ctx, role: "supervisor" | "manager") {
  const { data } = await ctx.supabase.rpc("has_role", { _user_id: ctx.userId, _role: role });
  return data === true;
}
async function requireStaff(ctx: Ctx) {
  if (!(await hasRole(ctx, "supervisor")) && !(await hasRole(ctx, "manager"))) {
    throw new Error("إدارة حالات الاتصال متاحة للمدير والسوبر فايزر فقط");
  }
}
async function visibleMessage(ctx: Ctx, id: string) {
  const { data, error } = await ctx.supabase.from("messages")
    .select("id, subject, file_path, file_name, created_at")
    .eq("id", id).maybeSingle();
  if (error || !data) throw new Error("الشيت غير متاح لحسابك");
  if (!data.file_path) throw new Error("الرسالة لا تحتوي على ملف Excel أو CSV");
  return data;
}

export const getCallFollowupWorkspace = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const ctx = context as Ctx;
    const db: any = ctx.supabase;
    const [messages, statuses, profile] = await Promise.all([
      ctx.supabase.from("messages").select("id, subject, file_name, created_at, file_path")
        .not("file_path", "is", null).order("created_at", { ascending: false }).limit(100),
      db.from("call_followup_statuses").select("id, label, is_active, sort_order")
        .order("sort_order"),
      db.from("profiles").select("full_name").eq("id", ctx.userId).maybeSingle(),
    ]);
    if (messages.error) throw new Error(messages.error.message);
    if (statuses.error) throw new Error(statuses.error.message);
    const isStaff = await hasRole(ctx, "supervisor") || await hasRole(ctx, "manager");
    const allowedIds = new Set((messages.data ?? []).map((m: any) => m.id));
    const messageIds = [...allowedIds];
    const contacts: any[] = [];
    for (let offset = 0; offset < messageIds.length; offset += 500) {
      const batchIds = messageIds.slice(offset, offset + 500);
      for (let page = 0; ; page++) {
        const { data: batch, error: contactError } = await db.from("call_followup_contacts")
          .select("id, message_id, source_sheet, source_row, phone_index, full_name, phone")
          .in("message_id", batchIds).order("source_row", { ascending: true }).order("phone_index", { ascending: true })
          .range(page * 1000, page * 1000 + 999);
        if (contactError) throw new Error(contactError.message);
        contacts.push(...(batch ?? []));
        if (!batch || batch.length < 1000) break;
      }
    }
    const contactById = new Map(contacts.map((c: any) => [c.id, c]));
    const logs: any[] = [];
    for (let offset = 0; offset < contacts.length; offset += 500) {
      const contactIds = contacts.slice(offset, offset + 500).map((c: any) => c.id);
      if (!contactIds.length) continue;
      for (let page = 0; ; page++) {
        const { data: batch, error: logError } = await db.from("call_followup_logs")
          .select("id, contact_id, status_id, employee_id, note, created_at")
          .in("contact_id", contactIds).order("created_at", { ascending: false })
          .range(page * 1000, page * 1000 + 999);
        if (logError) throw new Error(logError.message);
        logs.push(...(batch ?? []));
        if (!batch || batch.length < 1000) break;
      }
    }
    logs.sort((a: any, b: any) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
    const visibleLogs = (logs ?? []).filter((l: any) => {
      const c = contactById.get(l.contact_id) as any;
      return c && (isStaff || l.employee_id === ctx.userId);
    });
    const employeeIds = [...new Set(visibleLogs.map((l: any) => l.employee_id))];
    const { data: profiles } = employeeIds.length
      ? await db.from("profiles").select("id, full_name").in("id", employeeIds)
      : { data: [] };
    const names = new Map((profiles ?? []).map((p: any) => [p.id, p.full_name]));
    const statusById = new Map((statuses.data ?? []).map((s: any) => [s.id, s.label]));
    return {
      messages: (messages.data ?? []).map((m: any) => ({ id: m.id, subject: m.subject, fileName: m.file_name, createdAt: m.created_at })),
      statuses: (statuses.data ?? []).filter((status: any) => status.is_active),
      isStaff,
      profileName: profile.data?.full_name ?? "",
      contacts: contacts ?? [],
      logs: visibleLogs.map((l: any) => ({
        ...l,
        employeeName: names.get(l.employee_id) ?? "موظف",
        statusLabel: statusById.get(l.status_id) ?? "حالة غير نشطة",
        contact: contactById.get(l.contact_id) ?? null,
      })),
    };
  });

function normalizeDigits(value: string) {
  return value
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)));
}

const PHONE_HEADER = /(phone|mobile|telephone|tel|whatsapp|wa|موبايل|محمول|تليفون|هاتف|رقم\s*(الهاتف|الموبايل|المحمول|التليفون|الواتساب))/i;
const NAME_HEADER = /(full.?name|customer.?name|student.?name|client.?name|name|الاسم|اسم\s*(العميل|الطالب|الموظف|الشخص))/i;
const GOVERNORATE_HEADER = /(governorate|province|city|region|محافظة|المحافظة|المدينة)/i;
const GRADE_HEADER = /(grade|class|level|school.?year|الصف|السنة الدراسية|المرحلة)/i;
const SOURCE_HEADER = /(source|referral|origin|مصدر|المصدر)/i;

function extractPhoneNumbers(value: unknown, allowGeneric = false): string[] {
  const text = normalizeDigits(String(value ?? ""));
  const found = new Set<string>();
  // Egyptian mobile numbers are extracted independently, even if several occur in one cell.
  const egyptian = /(?:\+?20|0020)?[\s().-]*0?1[\s().-]*[0125](?:[\s().-]*\d){8}/g;
  for (const match of text.matchAll(egyptian)) {
    let digits = match[0].replace(/\D/g, "");
    if (digits.startsWith("0020")) digits = digits.slice(2);
    else if (digits.startsWith("20") && digits.length === 12) digits = "0" + digits.slice(2);
    if (digits.length === 10 && digits.startsWith("1")) digits = "0" + digits;
    if (/^01[0125]\d{8}$/.test(digits)) found.add(digits);
  }
  if (allowGeneric) {
    // Generic landline/international numbers are accepted only in a column explicitly labelled as phone.
    const chunks = text.split(/[;,،\n\r|/]+/);
    for (const chunk of chunks) {
      const candidates = chunk.match(/(?:\+|00)?\d[\d\s().-]{5,20}\d/g) ?? [];
      for (const candidate of candidates) {
        let digits = candidate.replace(/\D/g, "");
        if (digits.startsWith("00")) digits = digits.slice(2);
        if (digits.length >= 7 && digits.length <= 15 && !found.has(digits)) found.add(digits);
      }
    }
  }
  return [...found];
}

function detectHeaderRow(rows: unknown[][]): number {
  let bestIndex = 0;
  let bestScore = 0;
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const cells = (rows[i] ?? []).slice(0, 80).map((v) => normalizeDigits(String(v ?? "")).trim());
    const phoneCount = cells.filter((v) => PHONE_HEADER.test(v)).length;
    const nameCount = cells.filter((v) => NAME_HEADER.test(v)).length;
    const score = phoneCount * 3 + nameCount * 2;
    if (score > bestScore) {
      bestScore = score;
      bestIndex = i;
    }
  }
  return bestIndex;
}

function detectNameColumn(headers: unknown[]): number {
  return headers.findIndex((value) => NAME_HEADER.test(normalizeDigits(String(value ?? "")).trim()));
}

function detectPhoneColumns(headers: unknown[]): number[] {
  return headers.map((value, index) => PHONE_HEADER.test(normalizeDigits(String(value ?? "")).trim()) ? index : -1).filter((index) => index >= 0);
}

function detectColumn(headers: unknown[], pattern: RegExp): number {
  return headers.findIndex((value) => pattern.test(normalizeDigits(String(value ?? "")).trim()));
}

export const getCallFollowupSheetPreview = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ messageId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const ctx = context as Ctx;
    const msg = await visibleMessage(ctx, data.messageId);
    const db: any = ctx.supabase
    const { data: blob, error } = await db.storage.from("sheets").download(msg.file_path);
    if (error || !blob) throw new Error("تعذر قراءة ملف الشيت");
    const XLSX = await import("xlsx");
    const wb = XLSX.read(new Uint8Array(await blob.arrayBuffer()), { type: "array", cellDates: false });
    const sheets = wb.SheetNames.map((name) => {
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[name]!, { header: 1, defval: "", raw: false }) as unknown[][];
      const headerRow = detectHeaderRow(rows);
      const headers = (rows[headerRow] ?? []).slice(0, 80).map((v) => String(v ?? ""));
      const phoneColumns = detectPhoneColumns(headers);
      const nameColumn = detectNameColumn(headers);
      const sample: Array<{ fullName: string; phone: string; row: number }> = [];
      let estimatedPhones = 0;
      for (let rowIndex = headerRow + 1; rowIndex < rows.length && rowIndex <= headerRow + 10000; rowIndex++) {
        const row = rows[rowIndex] ?? [];
        const numbers = row.flatMap((value, index) => extractPhoneNumbers(value, phoneColumns.includes(index)));
        const unique = [...new Set(numbers)];
        estimatedPhones += unique.length;
        let fullName = nameColumn >= 0 ? String(row[nameColumn] ?? "").trim() : "";
        if (!fullName) {
          const candidate = row.find((value) => {
            const text = String(value ?? "").trim();
            return text.length >= 2 && text.length <= 120 && /[\\p{L}]/u.test(text) && !extractPhoneNumbers(text, true).length;
          });
          fullName = candidate === undefined ? "" : String(candidate).trim();
        }
        for (const phone of unique) {
          if (sample.length < 12) sample.push({ fullName, phone, row: rowIndex + 1 });
        }
      }
      return {
        name, headers, headerRow, nameColumn, phoneColumns, sample,
        totalRows: Math.max(0, Math.min(rows.length - headerRow - 1, 10000)),
        estimatedPhones,
      };
    });
    if (!sheets.length) throw new Error("ملف الشيت فارغ");
    return {
      message: { id: msg.id, subject: msg.subject },
      headers: sheets[0]!.headers,
      sample: sheets.flatMap((sheet) => sheet.sample).slice(0, 20),
      totalRows: sheets.reduce((sum, sheet) => sum + sheet.totalRows, 0),
      sheets,
      estimatedPhones: sheets.reduce((sum, sheet) => sum + sheet.estimatedPhones, 0),
    };
  });

export const syncCallFollowupContacts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({
    messageId: z.string().uuid(),
    phoneColumn: z.number().int().min(-1).max(79).default(-1),
    nameColumn: z.number().int().min(-2).max(79).default(-1),
  }).parse(d))
  .handler(async ({ data, context }) => {
    const ctx = context as Ctx;
    const msg = await visibleMessage(ctx, data.messageId);
    const db: any = ctx.supabase;
    const { data: blob, error } = await db.storage.from("sheets").download(msg.file_path);
    if (error || !blob) throw new Error("تعذر قراءة ملف الشيت");
    const XLSX = await import("xlsx");
    const wb = XLSX.read(new Uint8Array(await blob.arrayBuffer()), { type: "array", cellDates: false });
    const records: Array<Record<string, unknown>> = [];
    let scannedRows = 0;
    const perSheet: Array<{ sheet: string; rows: number; phones: number }> = [];
    for (const sheetName of wb.SheetNames) {
      const sheet = wb.Sheets[sheetName];
      if (!sheet) continue;
      const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "", raw: false }) as unknown[][];
      const headerRow = detectHeaderRow(rows);
      const headers = rows[headerRow] ?? [];
      const detectedNameColumn = detectNameColumn(headers);
      const detectedPhoneColumns = detectPhoneColumns(headers);
      const governorateColumn = detectColumn(headers, GOVERNORATE_HEADER);
      const gradeColumn = detectColumn(headers, GRADE_HEADER);
      const sourceColumn = detectColumn(headers, SOURCE_HEADER);
      let sheetPhones = 0;
      for (let rowIndex = headerRow + 1; rowIndex < rows.length && rowIndex <= headerRow + 10000; rowIndex++) {
        const row = rows[rowIndex] ?? [];
        scannedRows++;
        // Always scan every cell for Egyptian mobiles; known phone columns also accept landlines/international numbers.
        const candidateColumns = row.map((_, index) => index);
        const selectedColumns = data.phoneColumn >= 0 ? [data.phoneColumn] : [];
        const explicitColumns = new Set([...detectedPhoneColumns, ...selectedColumns]);
        const nameColumn = data.nameColumn === -2 ? -1 : data.nameColumn >= 0 ? data.nameColumn : detectedNameColumn;
        let name = nameColumn >= 0 ? String(row[nameColumn] ?? "").trim() : "";
        if (!name) {
          const nameCandidate = row.find((value, index) => {
            if (extractPhoneNumbers(value, true).length) return false;
            const text = String(value ?? "").trim();
            return text.length >= 2 && text.length <= 120 && /[\p{L}]/u.test(text) && !/^\d+$/u.test(text);
          });
          if (nameCandidate !== undefined) name = String(nameCandidate).trim();
        }
        const seen = new Set<string>();
        let phoneIndex = 0;
        for (const column of candidateColumns) {
          const explicitPhoneColumn = explicitColumns.has(column);
          for (const phone of extractPhoneNumbers(row[column], explicitPhoneColumn)) {
            if (seen.has(phone)) continue;
            seen.add(phone);
            phoneIndex++;
            records.push({
              message_id: data.messageId,
              source_sheet: sheetName.slice(0, 120),
              source_row: rowIndex + 1,
              phone_index: phoneIndex,
              full_name: name.slice(0, 180),
              phone,
              governorate: governorateColumn >= 0 ? String(row[governorateColumn] ?? "").trim().slice(0, 100) : "",
              grade: gradeColumn >= 0 ? String(row[gradeColumn] ?? "").trim().slice(0, 80) : "",
              source: sourceColumn >= 0 ? String(row[sourceColumn] ?? "").trim().slice(0, 120) : sheetName.slice(0, 120),
            });
            sheetPhones++;
          }
        }
      }
      perSheet.push({ sheet: sheetName, rows: Math.max(0, Math.min(rows.length - headerRow - 1, 10000)), phones: sheetPhones });
    }
    if (!records.length) throw new Error("لم يتم العثور على أرقام هاتف محمول مصرية. تأكد من وجود أرقام تبدأ بـ 01 أو حدد أعمدة الهاتف.");
    const chunkSize = 500;
    for (let i = 0; i < records.length; i += chunkSize) {
      const { error: upsertError } = await db.from("call_followup_contacts")
        .upsert(records.slice(i, i + chunkSize), { onConflict: "message_id,source_sheet,source_row,phone_index" });
      if (upsertError) throw new Error(upsertError.message);
    }
    return {
      count: records.length,
      rowsScanned: scannedRows,
      sheetsScanned: wb.SheetNames.length,
      uniquePhones: new Set(records.map((record) => record.phone)).size,
      perSheet,
    };
  });

export const saveCallFollowupLog = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({
    contactId: z.string().uuid(),
    statusId: z.string().uuid(),
    note: z.string().trim().min(1, "اكتب تعليقًا قبل حفظ نتيجة المكالمة").max(2000),
    nextFollowupAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  }).parse(d))
  .handler(async ({ data, context }) => {
    const ctx = context as Ctx;
    const { error } = await ctx.supabase.rpc("save_call_followup_log", {
      p_contact_id: data.contactId,
      p_status_id: data.statusId,
      p_note: data.note.trim(),
      p_next_followup_at: data.nextFollowupAt ?? null,
    });
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const saveCallFollowupStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ id: z.string().uuid().optional(), label: z.string().trim().min(2).max(40), sortOrder: z.number().int().min(0).max(999).default(0) }).parse(d))
  .handler(async ({ data, context }) => {
    const ctx = context as Ctx;
    await requireStaff(ctx);
    const db: any = ctx.supabase;
    const result = data.id
      ? await db.from("call_followup_statuses").update({ label: data.label, sort_order: data.sortOrder }).eq("id", data.id)
      : await db.from("call_followup_statuses").insert({ label: data.label, sort_order: data.sortOrder });
    if (result.error) throw new Error(result.error.message);
    return { ok: true };
  });

export const deactivateCallFollowupStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    await requireStaff(context as Ctx);
    const db: any = (context as Ctx).supabase;
    const { error } = await db.from("call_followup_statuses").update({ is_active: false }).eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });



async function requireSupervisor(ctx: Ctx) {
  if (!(await hasRole(ctx, "supervisor"))) {
    throw new Error("إدارة الفرق متاحة لمدير النظام فقط");
  }
}

export const getTeamManagement = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const ctx = context as Ctx;
    await requireSupervisor(ctx);
    const db: any = ctx.supabase;
    const [teamsResult, membersResult, profilesResult] = await Promise.all([
      db.from("teams").select("id, name, leader_id, created_at").order("name"),
      db.from("team_members").select("team_id, user_id, created_at").order("created_at"),
      db.from("profiles").select("id, full_name, username"),
    ]);
    if (teamsResult.error) throw new Error(teamsResult.error.message);
    if (membersResult.error) throw new Error(membersResult.error.message);
    if (profilesResult.error) throw new Error(profilesResult.error.message);
    const profiles = new Map((profilesResult.data ?? []).map((p: any) => [p.id, p]));
    return (teamsResult.data ?? []).map((team: any) => ({
      ...team,
      leaderName: profiles.get(team.leader_id)?.full_name ?? "قائد فريق",
      members: (membersResult.data ?? [])
        .filter((m: any) => m.team_id === team.id)
        .map((m: any) => ({
          userId: m.user_id,
          fullName: profiles.get(m.user_id)?.full_name ?? "موظف",
          username: profiles.get(m.user_id)?.username ?? "",
        })),
    }));
  });

export const createFollowupTeam = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({
    name: z.string().trim().min(2).max(80),
    leaderId: z.string().uuid(),
  }).parse(d))
  .handler(async ({ data, context }) => {
    const ctx = context as Ctx;
    await requireSupervisor(ctx);
    const { data: leader, error: roleError } = await ctx.supabase
      .from("user_roles").select("user_id").eq("user_id", data.leaderId).eq("role", "manager").maybeSingle();
    if (roleError) throw new Error(roleError.message);
    if (!leader) throw new Error("اختر حسابًا بصلاحية قائد فريق");
    const { data: team, error } = await ctx.supabase.from("teams").insert({
      name: data.name,
      leader_id: data.leaderId,
      created_by: ctx.userId,
    }).select("id").single();
    if (error) throw new Error(error.message);
    return { ok: true, teamId: team.id };
  });

export const addFollowupTeamMember = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({
    teamId: z.string().uuid(),
    employeeId: z.string().uuid(),
  }).parse(d))
  .handler(async ({ data, context }) => {
    const ctx = context as Ctx;
    await requireSupervisor(ctx);
    const [team, employee] = await Promise.all([
      ctx.supabase.from("teams").select("id").eq("id", data.teamId).maybeSingle(),
      ctx.supabase.from("user_roles").select("user_id").eq("user_id", data.employeeId).eq("role", "employee").maybeSingle(),
    ]);
    if (team.error) throw new Error(team.error.message);
    if (employee.error) throw new Error(employee.error.message);
    if (!team.data) throw new Error("الفريق غير موجود");
    if (!employee.data) throw new Error("اختر حساب موظف صالحًا");
    const { error } = await ctx.supabase.from("team_members").insert({
      team_id: data.teamId,
      user_id: data.employeeId,
      created_by: ctx.userId,
    });
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const removeFollowupTeamMember = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({
    teamId: z.string().uuid(),
    employeeId: z.string().uuid(),
  }).parse(d))
  .handler(async ({ data, context }) => {
    const ctx = context as Ctx;
    await requireSupervisor(ctx);
    const { error } = await ctx.supabase.from("team_members")
      .delete().eq("team_id", data.teamId).eq("user_id", data.employeeId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });


export const assignCallFollowupContacts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({
    contactIds: z.array(z.string().uuid()).min(1).max(5000),
    employeeIds: z.array(z.string().uuid()).min(1).max(100),
    assignmentType: z.enum(["manual", "automatic", "reassigned"]).default("manual"),
  }).parse(d))
  .handler(async ({ data, context }) => {
    const ctx = context as Ctx;
    await requireStaff(ctx);
    const { data: count, error } = await ctx.supabase.rpc("assign_call_followup_contacts", {
      p_contact_ids: data.contactIds,
      p_employee_ids: data.employeeIds,
      p_assignment_type: data.assignmentType,
    });
    if (error) throw new Error(error.message);
    return { ok: true, count: Number(count ?? 0) };
  });


export const getStudentFollowupStats = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const ctx = context as Ctx;
    const db: any = ctx.supabase;
    const contacts: any[] = [];
    const logs: any[] = [];
    for (let page = 0; ; page++) {
      const { data, error } = await db.from("call_followup_contacts")
        .select("id, assigned_to, created_at, next_followup_at")
        .order("created_at", { ascending: false }).range(page * 1000, page * 1000 + 999);
      if (error) throw new Error(error.message);
      contacts.push(...(data ?? []));
      if (!data || data.length < 1000) break;
    }
    for (let page = 0; ; page++) {
      const { data, error } = await db.from("call_followup_logs")
        .select("id, contact_id, status_id, employee_id, created_at")
        .order("created_at", { ascending: false }).range(page * 1000, page * 1000 + 999);
      if (error) throw new Error(error.message);
      logs.push(...(data ?? []));
      if (!data || data.length < 1000) break;
    }
    const { data: statuses, error: statusError } = await db.from("call_followup_statuses").select("id, label");
    if (statusError) throw new Error(statusError.message);
    const statusNames = new Map((statuses ?? []).map((s: any) => [s.id, s.label]));
    const employeeIds = [...new Set([
      ...contacts.map((c: any) => c.assigned_to).filter(Boolean),
      ...logs.map((l: any) => l.employee_id),
    ])];
    const { data: profiles, error: profilesError } = employeeIds.length
      ? await db.from("profiles").select("id, full_name").in("id", employeeIds)
      : { data: [], error: null };
    if (profilesError) throw new Error(profilesError.message);
    const employeeNames = new Map((profiles ?? []).map((p: any) => [p.id, p.full_name]));
    const cairoDateKey = (date: Date) => new Intl.DateTimeFormat("en-CA", {
      timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit",
    }).format(date);
    const today = cairoDateKey(new Date());
    const latestByContact = new Map<string, any>();
    for (const log of logs) if (!latestByContact.has(log.contact_id)) latestByContact.set(log.contact_id, log);
    const byEmployee = new Map<string, any>();
    const ensureEmployee = (id: string) => {
      if (!byEmployee.has(id)) byEmployee.set(id, {
        id, name: employeeNames.get(id) ?? "موظف", assigned: 0,
        contacted: 0, callsToday: 0, totalCalls: 0, enrolled: 0,
      });
      return byEmployee.get(id);
    };
    for (const contact of contacts) if (contact.assigned_to) ensureEmployee(contact.assigned_to).assigned += 1;
    const contactedByEmployee = new Map<string, Set<string>>();
    const daily = new Map<string, number>();
    for (const log of logs) {
      const employee = ensureEmployee(log.employee_id);
      employee.totalCalls += 1;
      const day = cairoDateKey(new Date(log.created_at));
      daily.set(day, (daily.get(day) ?? 0) + 1);
      if (day === today) employee.callsToday += 1;
      if (!contactedByEmployee.has(log.employee_id)) contactedByEmployee.set(log.employee_id, new Set());
      contactedByEmployee.get(log.employee_id)!.add(log.contact_id);
    }
    for (const [id, ids] of contactedByEmployee) ensureEmployee(id).contacted = ids.size;
    let enrolled = 0, interested = 0, notAnswered = 0;
    for (const log of latestByContact.values()) {
      const label = String(statusNames.get(log.status_id) ?? "");
      if (label.includes("اشتراك")) { enrolled += 1; ensureEmployee(log.employee_id).enrolled += 1; }
      else if (label.includes("مهتم")) interested += 1;
      else if (label.includes("لم يرد") || label.includes("لم يتم الرد")) notAnswered += 1;
    }
    const days = Array.from({ length: 14 }, (_, index) => {
      const day = cairoDateKey(new Date(Date.now() - (13 - index) * 86400000));
      return { day, count: daily.get(day) ?? 0 };
    });
    const assigned = contacts.filter((c: any) => !!c.assigned_to).length;
    const contacted = new Set(logs.map((l: any) => l.contact_id)).size;
    const dueFollowups = contacts.filter((c: any) => c.next_followup_at && c.next_followup_at <= today).length;
    return {
      total: contacts.length, assigned, unassigned: contacts.length - assigned, contacted,
      callsToday: logs.filter((l: any) => cairoDateKey(new Date(l.created_at)) === today).length,
      enrolled, interested, notAnswered, dueFollowups,
      conversionRate: contacted ? Math.round((enrolled / contacted) * 100) : 0,
      days,
      byEmployee: [...byEmployee.values()].sort((a, b) => b.enrolled - a.enrolled || b.callsToday - a.callsToday),
    };
  });


export const updateCallFollowupContact = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({
    contactId: z.string().uuid(),
    fullName: z.string().trim().max(180).default(""),
    phone: z.string().trim().min(7).max(20).regex(/^[+0-9٠-٩۰-۹() .-]+$/),
    governorate: z.string().trim().max(100).default(""),
    grade: z.string().trim().max(80).default(""),
    source: z.string().trim().max(120).default(""),
  }).parse(d))
  .handler(async ({ data, context }) => {
    const ctx = context as Ctx;
    const { data: updated, error } = await ctx.supabase.from("call_followup_contacts")
      .update({
        full_name: data.fullName,
        phone: data.phone,
        governorate: data.governorate,
        grade: data.grade,
        source: data.source,
        updated_at: new Date().toISOString(),
      })
      .eq("id", data.contactId)
      .select("id")
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!updated) throw new Error("لا يمكن تعديل هذا الطالب أو أن السجل لم يعد متاحًا");
    return { ok: true };
  });
