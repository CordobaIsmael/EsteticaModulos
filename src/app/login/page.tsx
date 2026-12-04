import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { getCurrentSession } from "@/core/auth/session";
import { resolvePostLoginRedirect } from "@/core/tenant/context";
import { LoginForm } from "@/app/login/login-form";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/shared/ui/card";

export const metadata: Metadata = {
  title: "Iniciar sesión",
};

export default async function LoginPage() {
  const session = await getCurrentSession();
  if (session) {
    redirect(await resolvePostLoginRedirect(session.user));
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-md space-y-6">
        <div className="flex flex-col items-center text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm">
            <span className="text-lg font-semibold tracking-tight">EM</span>
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">
            EsteticaModulos
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Acceso a tu centro de estética o panel de administración.
          </p>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Ingresá con tu cuenta</CardTitle>
            <CardDescription>
              Tu sesión es segura y te redirige automáticamente a tu estética.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <LoginForm />
          </CardContent>
        </Card>

        <div className="flex items-center justify-center gap-2 text-xs text-muted-foreground">
          <ShieldCheck className="h-3.5 w-3.5 text-primary" />
          <span>Entorno multi-tenant aislado · Fase 0</span>
        </div>
      </div>
    </main>
  );
}
