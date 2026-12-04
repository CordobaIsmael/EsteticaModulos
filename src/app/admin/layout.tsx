import Link from "next/link";
import { redirect } from "next/navigation";
import { Building2, LogOut, Shield } from "lucide-react";
import { logoutAction } from "@/app/actions/auth";
import { requireSuperAdmin } from "@/core/auth/guards";
import { ForbiddenError, UnauthorizedError } from "@/core/errors";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  let user;
  try {
    user = await requireSuperAdmin();
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      redirect("/login");
    }
    if (error instanceof ForbiddenError) {
      redirect("/select-tenant");
    }
    throw error;
  }

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-30 border-b border-border bg-card/95 backdrop-blur-xs">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <Link href="/admin" className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                <Shield className="h-4 w-4" />
              </div>
              <div className="leading-tight">
                <span className="block text-sm font-semibold text-foreground">
                  EsteticaModulos
                </span>
                <span className="block text-xs text-muted-foreground">
                  Consola Super Admin
                </span>
              </div>
            </Link>
            <Badge variant="accent" className="hidden sm:inline-flex">
              SUPER_ADMIN
            </Badge>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            <Button asChild variant="ghost" size="sm">
              <Link href="/select-tenant">
                <Building2 className="h-4 w-4" />
                <span className="hidden sm:inline">Mis estéticas</span>
              </Link>
            </Button>
            <span className="hidden text-xs text-muted-foreground md:inline">
              {user.email}
            </span>
            <form action={logoutAction}>
              <Button type="submit" variant="outline" size="sm">
                <LogOut className="h-4 w-4" />
                <span className="hidden sm:inline">Salir</span>
              </Button>
            </form>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
        {children}
      </main>
    </div>
  );
}
