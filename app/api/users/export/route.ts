import { handleError, requireRoles } from "@/lib/api";
import { projectsCol, usersCol, type Role } from "@/lib/models";
import { settlementLabels } from "@/lib/settlements";
import { exportFormat, fileDate, istStamp, tableResponse, yesNo } from "@/lib/export-table";

export const runtime = "nodejs";

const ROLE_LABEL: Record<string, string> = {
  director: "Director",
  programme_manager: "Programme Manager",
  mis: "Supervisor / MIS",
  accountant: "Accountant",
  cm: "Community Mobiliser",
};
const ROLES = Object.keys(ROLE_LABEL) as Role[];

/**
 * Excel (default) or CSV of the user list (Director and MIS — the two roles
 * with a Users screen), honouring the screen's role filter (?role=).
 * Only the listed fields are read from the database: the password hash and
 * anything else in the user document never reach this handler.
 */
export async function GET(req: Request) {
  try {
    await requireRoles("director", "mis");
    const p = new URL(req.url).searchParams;
    const role = p.get("role");
    const filter = role && ROLES.includes(role as Role) ? { role: role as Role } : {};

    const docs = await (await usersCol())
      .find(filter, {
        projection: { _id: 0, name: 1, email: 1, role: 1, phone: 1, mobiliserCode: 1, projectId: 1, communities: 1, active: 1, createdAt: 1, updatedAt: 1 },
      })
      .sort({ createdAt: -1 })
      .toArray();
    const projects = await (await projectsCol()).find({}, { projection: { name: 1 } }).toArray();
    const projectName = new Map(projects.map((x) => [String(x._id), x.name]));
    const labels = await settlementLabels();

    const head = ["Name", "Email (login)", "Role", "Phone", "Mobiliser code", "Project", "Communities", "Active", "Created on", "Last updated"];
    const rows = docs.map((u) => [
      u.name, u.email, ROLE_LABEL[u.role] ?? u.role, u.phone || "", u.mobiliserCode || "",
      u.projectId ? projectName.get(String(u.projectId)) || "" : "",
      (u.communities ?? []).map((c) => labels[c] || c).join(", "),
      yesNo(u.active), istStamp(u.createdAt), istStamp(u.updatedAt),
    ]);

    return tableResponse({
      head,
      rows,
      widths: [24, 30, 20, 14, 10, 24, 40, 8, 17, 17],
      sheetName: "Users",
      filename: `users${role && ROLES.includes(role as Role) ? `-${role}` : ""}-${fileDate()}`,
      format: exportFormat(p),
    });
  } catch (e) {
    return handleError(e);
  }
}
