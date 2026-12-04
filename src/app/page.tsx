import { redirect } from "next/navigation";
import { getCurrentSession } from "@/core/auth/session";
import { resolvePostLoginRedirect } from "@/core/tenant/context";

export default async function HomePage() {
  const session = await getCurrentSession();

  if (!session) {
    redirect("/login");
  }

  const destination = await resolvePostLoginRedirect(session.user);
  redirect(destination);
}
