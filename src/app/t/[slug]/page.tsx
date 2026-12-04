import { redirect } from "next/navigation";
import { requireTenantAccess } from "@/core/tenant/context";

export default async function TenantIndexPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const access = await requireTenantAccess(slug);
  if (access.role === "PROFESSIONAL") {
    redirect(`/t/${slug}/mi-agenda`);
  }
  redirect(`/t/${slug}/dashboard`);
}
