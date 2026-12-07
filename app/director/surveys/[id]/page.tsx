import Link from "next/link";
import { redirect, notFound } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { PageTitle, btnGhost } from "@/components/ui";
import SurveyDetailView from "@/components/SurveyDetailView";
import PrintButton from "@/components/PrintButton";
import DeleteSurveyButton from "@/components/DeleteSurveyButton";
import ChangeCommunityButton from "@/components/ChangeCommunityButton";
import { loadSurveyDetail } from "@/lib/surveys";

export const metadata = { title: "Survey detail · Director" };

export default async function DirectorSurveyDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await currentUser();
  if (!user) redirect("/login");

  const { id } = await params;
  const survey = await loadSurveyDetail(id, user);
  if (!survey) notFound();

  return (
    <div>
      <div className="print:hidden">
        <PageTitle
          title={survey.householdId}
          subtitle="Survey detail"
          back={{ href: "/director/surveys", label: "Surveys" }}
          action={
            <div className="flex items-center gap-2">
              <Link
                href={`/director/surveys/new?${survey.status === "complete" ? "edit" : "resume"}=${survey.id}`}
                className={btnGhost}
              >
                {survey.status === "complete" ? "Edit" : "Resume"}
              </Link>
              <ChangeCommunityButton
                surveyId={survey.id}
                householdId={survey.householdId}
                settlementCode={survey.settlementCode}
              />
              <DeleteSurveyButton
                surveyId={survey.id}
                householdId={survey.householdId}
                headName={typeof survey.data.head_name === "string" ? survey.data.head_name : null}
                frappeId={survey.sync.frappeId ?? null}
                listHref="/director/surveys"
              />
              <PrintButton />
            </div>
          }
        />
      </div>
      <SurveyDetailView survey={survey} />
    </div>
  );
}
