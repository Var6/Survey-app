import { redirect, notFound } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { PageTitle } from "@/components/ui";
import SurveyForm from "@/components/SurveyForm";
import { projectsCol } from "@/lib/models";
import { settlementOptions } from "@/lib/settlements";
import { loadEditableSurvey, loadResumableSurvey } from "@/lib/surveys";

export const metadata = { title: "New survey · Programme Manager" };

async function getProjects() {
  try {
    const projects = await projectsCol();
    const list = await projects.find({}).sort({ createdAt: -1 }).toArray();
    return list.map((p) => ({ id: String(p._id), name: p.name }));
  } catch {
    return [];
  }
}

export default async function PmNewSurveyPage({
  searchParams,
}: {
  searchParams: Promise<{ resume?: string; edit?: string }>;
}) {
  const user = await currentUser();
  if (!user) redirect("/login");

  // ?resume=<id> finishes an incomplete survey; ?edit=<id> also opens a
  // completed one for correction (MIS, Programme Manager and Director).
  const { resume: resumeId, edit: editId } = await searchParams;
  const resume = editId
    ? await loadEditableSurvey(editId, user)
    : resumeId
      ? await loadResumableSurvey(resumeId, user)
      : null;
  if (editId && !resume) notFound();
  const editing = resume?.mode === "edit";

  const projects = await getProjects();
  const options = await settlementOptions();

  return (
    <div>
      <PageTitle
        title={
          editing
            ? `Edit survey · ${resume.householdId}`
            : resume
              ? "Resume survey"
              : "New survey"
        }
        subtitle={
          editing
            ? "Correct the answers on a completed survey"
            : resume
              ? `Continue filling ${resume.householdId}`
              : "Record a household baseline survey"
        }
        back={
          editing
            ? { href: `/pm/surveys/${resume.surveyId}`, label: "Survey" }
            : { href: "/pm/surveys" }
        }
      />
      <SurveyForm
        role="director"
        settlementOptions={options}
        projects={projects}
        homePath="/pm/surveys"
        resume={resume ?? undefined}
      />
    </div>
  );
}
