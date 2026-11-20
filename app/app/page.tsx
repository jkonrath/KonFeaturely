import { redirect } from "next/navigation";
import { listMemberships } from "@/auth/accounts";
import { requireUser } from "@/auth/session";

export const dynamic = "force-dynamic";

// /app opens the first organization the person belongs to.
export default async function DashboardHome() {
  const user = await requireUser("/app");
  const memberships = await listMemberships(user.id);
  if (!memberships.length) redirect("/welcome");
  redirect(`/app/${memberships[0].organization.id}`);
}
