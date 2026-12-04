import { AlertCircle, CheckCircle2, Clock, ShieldCheck } from "lucide-react";
import { ConsentSigningForm } from "@/app/consent/[token]/consent-signing-form";
import { getPublicConsentRequestByToken } from "@/modules/clinical-records/consents-digital";
import { Card, CardContent } from "@/shared/ui/card";

export const dynamic = "force-dynamic";

export default async function PublicConsentPage(props: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await props.params;
  const view = await getPublicConsentRequestByToken(token);

  if (view.state !== "READY") {
    const config = {
      COMPLETED: {
        icon: CheckCircle2,
        color: "text-emerald-600",
        title: "Este consentimiento ya fue firmado",
        description:
          "El enlace era de un solo uso y ya se registró correctamente. Si necesitás una copia o un nuevo formulario, consultá en recepción.",
      },
      EXPIRED: {
        icon: Clock,
        color: "text-amber-600",
        title: "Este enlace ha vencido",
        description:
          "Por seguridad, los enlaces de consentimiento tienen una vigencia limitada. Pedí a la estética que te envíe uno nuevo.",
      },
      REVOKED: {
        icon: AlertCircle,
        color: "text-destructive",
        title: "Enlace revocado",
        description:
          "Este enlace fue anulado por la estética y ya no puede utilizarse.",
      },
      INVALID: {
        icon: AlertCircle,
        color: "text-destructive",
        title: "Enlace no válido",
        description:
          "No pudimos verificar este enlace de consentimiento. Revisá que lo hayas abierto completo o solicitá uno nuevo.",
      },
    }[view.state];

    const Icon = config.icon;

    return (
      <main className="mx-auto flex min-h-screen max-w-lg items-center justify-center p-4">
        <Card className="w-full">
          <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
            <Icon className={`h-11 w-11 ${config.color}`} />
            <h1 className="text-lg font-semibold text-foreground">
              {config.title}
            </h1>
            <p className="text-sm text-muted-foreground">
              {config.description}
            </p>
          </CardContent>
        </Card>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-muted/30 px-4 py-6 sm:py-10">
      <div className="mx-auto max-w-2xl space-y-5">
        <header className="rounded-xl border bg-background p-5 shadow-xs">
          <div className="flex items-center gap-2 text-xs font-medium text-primary">
            <ShieldCheck className="h-4 w-4" />
            <span>Consentimiento Informado Digital · Enlace seguro de un solo uso</span>
          </div>
          <h1 className="mt-1.5 text-xl font-bold tracking-tight text-foreground">
            {view.tenantName}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Completá los 3 pasos desde tu celular o tablet. Tus respuestas son
            confidenciales y quedarán protegidas en tu ficha clínica.
          </p>
        </header>

        <ConsentSigningForm
          token={token}
          tenantName={view.tenantName}
          clientFirstName={view.clientFirstName}
          templateTitle={view.templateTitle}
          treatmentCategory={view.treatmentCategory}
          templateVersion={view.templateVersion}
          bodyText={view.bodyText}
        />
      </div>
    </main>
  );
}
