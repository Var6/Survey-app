import { ObjectId } from "mongodb";
import { monthlyReportsCol, usersCol, type UserDoc } from "@/lib/models";
import { buildMonthlyFilter } from "@/lib/monthly/query";
import { loadMonthlyReportForUser } from "@/lib/monthly/load";
import { isMonthKey, monthLabel } from "@/lib/monthly/month";
import MonthlyReportPrint from "@/components/MonthlyReportPrint";
import PrintButton from "@/components/PrintButton";
import { Empty } from "@/components/ui";

/**
 * Hard-copy view: every monthly report matching the current filter, one per
 * page, ready for "Save as PDF" or a printer. Uses the same filter as the
 * on-screen list and the Excel export, so all three agree.
 */
export default async function MonthlyPrintPage({
  user,
  params,
  backHref,
}: {
  user: UserDoc;
  params: Record<string, string | string[] | undefined>;
  backHref: string;
}) {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (typeof v === "string" && v) sp.set(k, v);
  }

  const col = await monthlyReportsCol();

  // A single report is printed on its own with ?id=<report>. It is checked
  // against who may READ that report, not against the list filter — otherwise
  // a Programme Manager printing a Community Mobiliser's report (which the
  // "my reports" filter hides) got a blank page.
  const one = sp.get("id");
  let docs;
  let filter: Record<string, unknown> = {};
  if (one) {
    const loaded = await loadMonthlyReportForUser(one, user);
    docs = loaded ? [loaded.doc] : [];
  } else {
    filter = buildMonthlyFilter(user, sp);
    docs = await col.find(filter).sort({ monthStart: -1, reportId: 1 }).limit(200).toArray();
  }

  const ids = [...new Set(docs.map((d) => String(d.programmeManagerId)))];
  const users = await usersCol();
  const uDocs = ids.length
    ? await users.find({ _id: { $in: ids.map((i) => new ObjectId(i)) } }).toArray()
    : [];
  const nameById = new Map(uDocs.map((u) => [String(u._id), u.name]));

  // The header says exactly which set was printed — the same filters as the
  // screen it came from — so the PDF can be checked against the list.
  let filterLabel = "";
  if (!one) {
    const parts: string[] = [];
    const role = sp.get("authorRole");
    if (role === "cm") parts.push("Community Mobiliser reports");
    else if (role === "mis") parts.push("MIS reports");
    else if (role === "programme_manager") parts.push("Programme Manager reports");
    // Name the CM only when the filter really applied (it is ignored on lists
    // already pinned to the viewer).
    const cm = sp.get("cm");
    if (cm && String(filter.programmeManagerId) === cm) {
      const cmDoc = await users.findOne({ _id: filter.programmeManagerId as ObjectId }, { projection: { name: 1 } });
      parts.push(cmDoc?.name ?? "One CM");
    }
    const month = sp.get("month");
    const from = sp.get("from");
    const to = sp.get("to");
    if (isMonthKey(month)) parts.push(monthLabel(month));
    else if (isMonthKey(from) || isMonthKey(to)) {
      parts.push(`${isMonthKey(from) ? monthLabel(from) : "…"} – ${isMonthKey(to) ? monthLabel(to) : "…"}`);
    } else parts.push("all months");
    const status = sp.get("status");
    parts.push(
      status === "filed"
        ? "all filed"
        : status && ["draft", "submitted", "approved", "returned"].includes(status)
        ? status
        : "all statuses"
    );
    if (sp.get("late") === "1") parts.push("late only");
    filterLabel = parts.join(" · ");
  }

  return (
    <div>
      <div className="mb-4 flex items-center justify-between gap-3 print:hidden">
        <div>
          <h1 className="text-lg font-bold text-zinc-900 dark:text-zinc-50">
            Monthly reports — print / PDF
          </h1>
          <p className="text-sm text-zinc-500">
            {docs.length} report{docs.length === 1 ? "" : "s"}
            {filterLabel ? ` (${filterLabel})` : ""} · one per page
            {docs.length === 200 ? " · showing the first 200 — narrow the filter to print the rest" : ""}
          </p>
          <a href={backHref} className="text-sm text-teal-600 hover:underline dark:text-teal-400">
            ← Back to reports
          </a>
        </div>
        <PrintButton />
      </div>

      {filterLabel && docs.length > 0 && (
        <p className="mb-2 hidden text-xs text-zinc-600 print:block">
          Monthly reports · {filterLabel} · {docs.length} report{docs.length === 1 ? "" : "s"} · printed{" "}
          {new Date().toISOString().slice(0, 10)}
        </p>
      )}

      {docs.length === 0 ? (
        <div className="print:hidden">
          <Empty>No monthly reports match this filter yet.</Empty>
        </div>
      ) : (
        docs.map((doc, i) => (
          <div
            key={String(doc._id)}
            className={i < docs.length - 1 ? "print:break-after-page" : ""}
          >
            <div className="mb-6 rounded-xl border border-zinc-200 print:mb-0 print:rounded-none print:border-0 dark:border-zinc-800">
              <MonthlyReportPrint
                report={doc}
                authorName={nameById.get(String(doc.programmeManagerId))}
              />
            </div>
          </div>
        ))
      )}
    </div>
  );
}
