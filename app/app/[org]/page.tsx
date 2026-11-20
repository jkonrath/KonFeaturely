import { redirect } from "next/navigation";
import { getOrThrow } from "@/dashboard/api";
import { requireMember } from "@/dashboard/context";
import type { List, Project } from "@/dashboard/types";

// An organization opens on its oldest project's flags, or the projects page if it has none.
export default async function OrganizationHome({ params }: { params: Promise<{ org: string }> }) {
  const { org } = await params;
  const m = await requireMember(org);
  const projects = await getOrThrow<List<Project>>(m.auth, "/v1/projects?limit=100");
  const first = projects.data.at(-1);
  redirect(first ? `/app/${org}/projects/${first.key}/flags` : `/app/${org}/projects`);
}
