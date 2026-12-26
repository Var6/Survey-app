import { redirect } from "next/navigation";

/** The mobiliser's dashboard lives on Home now (one place only); old links land there. */
export default function CmDashboardPage() {
  redirect("/cm");
}
