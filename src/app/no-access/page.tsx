import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { LogOut, ShieldAlert } from "lucide-react";
import { logoutAction } from "@/app/actions/auth";
import { getCurrentSession } from "@/core/auth/session";
import { Button } from "@/shared/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/shared/ui/card";

export const metadata: Metadata = {
  title: "Sin acceso asignado",
};

export default async function NoAccessPage() {
  const session = await getCurrentSession();
  if (!session) {
    redirect("/login");
  }

  return (
    <main className="flex min-h-screen items-center justify-center px-4 py-10">
      <Card className="w-full max-w-md">
        <CardHeader>
          <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-lg bg-amber-50 text-amber-800">
            <ShieldAlert className="h-5 w-5" />
          </div>
          <CardTitle>No tenés estéticas activas asignadas</CardTitle>
          <CardDescription>
            Tu cuenta ({session.user.email}) está autenticada, pero actualmente
            no tiene ninguna membresía activa en un centro de estética.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">
            Pedile al administrador o dueño de tu estética que active tu acceso.
          </p>
          <form action={logoutAction}>
            <Button type="submit" variant="outline" className="w-full">
              <LogOut className="h-4 w-4" />
              Cerrar sesión
            </Button>
          </form>
        </CardContent>
      </Card>
    </main>
  );
}
