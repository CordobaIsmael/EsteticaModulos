"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { Role } from "@prisma/client";
import {
  AlertCircle,
  Cake,
  CheckCircle2,
  Clock,
  MessageCircle,
  Repeat,
  Settings,
  UserX,
} from "lucide-react";
import {
  logRetentionWhatsAppAction,
  updateRetentionPolicyAction,
} from "@/app/t/[slug]/retention/actions";
import type { getRetentionWorkspaceData } from "@/modules/retention/service";
import { formatDateTimeInTenantTz } from "@/shared/lib/date";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/shared/ui/card";
import { Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";

type RetentionData = Awaited<ReturnType<typeof getRetentionWorkspaceData>>;
type RetentionTab = "inactive" | "touchups" | "birthdays" | "settings";

export function RetentionWorkspace(props: {
  tenantSlug: string;
  timezone: string;
  actorRole: Role;
  activeMinDays: number;
  data: RetentionData;
}) {
  const { tenantSlug, timezone, actorRole, activeMinDays, data } = props;
  const isOwner = actorRole === "OWNER";
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [tab, setTab] = useState<RetentionTab>("inactive");
  const [feedback, setFeedback] = useState<{
    type: "ok" | "error";
    text: string;
  } | null>(null);

  // Policy form state (OWNER)
  const [inactiveWarningDays, setInactiveWarningDays] = useState(
    String(data.policy.inactiveWarningDays)
  );
  const [inactiveCriticalDays, setInactiveCriticalDays] = useState(
    String(data.policy.inactiveCriticalDays)
  );
  const [touchupLeadDays, setTouchupLeadDays] = useState(
    String(data.policy.touchupLeadDays)
  );
  const [birthdayLookaheadDays, setBirthdayLookaheadDays] = useState(
    String(data.policy.birthdayLookaheadDays)
  );
  const [tplInactive, setTplInactive] = useState(
    data.policy.whatsappInactiveTemplate
  );
  const [tplTouchup, setTplTouchup] = useState(
    data.policy.whatsappTouchupTemplate
  );
  const [tplBirthday, setTplBirthday] = useState(
    data.policy.whatsappBirthdayTemplate
  );

  function handleSendWhatsApp(payload: {
    clientId: string;
    campaignType: "INACTIVE" | "TOUCHUP" | "BIRTHDAY";
    serviceId?: string | null;
    daysSince?: number;
    recommendedReturnDays?: number;
    lastServiceName?: string | null;
  }) {
    startTransition(async () => {
      const res = await logRetentionWhatsAppAction(tenantSlug, payload);
      if (!res.ok) {
        setFeedback({ type: "error", text: res.error });
        return;
      }
      setFeedback({
        type: "ok",
        text: res.message ?? "Enlace de WhatsApp generado.",
      });
      window.open(res.data.url, "_blank", "noopener,noreferrer");
      router.refresh();
    });
  }

  function handleSavePolicy(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      const res = await updateRetentionPolicyAction(tenantSlug, {
        inactiveWarningDays: Number(inactiveWarningDays),
        inactiveCriticalDays: Number(inactiveCriticalDays),
        touchupLeadDays: Number(touchupLeadDays),
        birthdayLookaheadDays: Number(birthdayLookaheadDays),
        whatsappInactiveTemplate: tplInactive,
        whatsappTouchupTemplate: tplTouchup,
        whatsappBirthdayTemplate: tplBirthday,
      });
      setFeedback(
        res.ok
          ? { type: "ok", text: res.message ?? "Guardado." }
          : { type: "error", text: res.error }
      );
      if (res.ok) router.refresh();
    });
  }

  function renderRecentBadge(daysSince: number | null, recently: boolean) {
    if (daysSince === null) return null;
    return (
      <Badge
        variant={recently ? "warning" : "outline"}
        className="text-[10px]"
      >
        {daysSince === 0
          ? "Contactada hoy"
          : `Contactada hace ${daysSince} día(s)`}
      </Badge>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">
          Retención y Seguimiento
        </h1>
        <p className="text-sm text-muted-foreground">
          Radares inteligentes anti-papelón (excluyen clientas con turno futuro)
          con mensajes editables y WhatsApp 1-clic auditado.
        </p>
      </div>

      {/* KPIs */}
      <div className="grid gap-3 sm:grid-cols-3">
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">
              Inactivas ({activeMinDays}+ días sin turno futuro)
            </p>
            <p className="mt-1 text-2xl font-bold text-foreground">
              {data.inactive.length}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">
              Retoques / Mantenimientos sugeridos
            </p>
            <p className="mt-1 text-2xl font-bold text-foreground">
              {data.touchups.length}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">
              Cumpleaños próximos ({data.policy.birthdayLookaheadDays} días)
            </p>
            <p className="mt-1 text-2xl font-bold text-primary">
              {data.birthdays.length}
            </p>
          </CardContent>
        </Card>
      </div>

      {feedback ? (
        <div
          className={
            feedback.type === "ok"
              ? "flex items-center gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-900"
              : "flex items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-2.5 text-sm text-destructive"
          }
        >
          {feedback.type === "ok" ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      ) : null}

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b pb-2">
        <Button
          size="sm"
          variant={tab === "inactive" ? "default" : "ghost"}
          onClick={() => setTab("inactive")}
        >
          <UserX className="mr-1.5 h-4 w-4" />
          Inactivas ({data.inactive.length})
        </Button>
        <Button
          size="sm"
          variant={tab === "touchups" ? "default" : "ghost"}
          onClick={() => setTab("touchups")}
        >
          <Repeat className="mr-1.5 h-4 w-4" />
          Retoques / Mantenimientos ({data.touchups.length})
        </Button>
        <Button
          size="sm"
          variant={tab === "birthdays" ? "default" : "ghost"}
          onClick={() => setTab("birthdays")}
        >
          <Cake className="mr-1.5 h-4 w-4" />
          Cumpleaños ({data.birthdays.length})
        </Button>
        {isOwner ? (
          <Button
            size="sm"
            variant={tab === "settings" ? "default" : "ghost"}
            onClick={() => setTab("settings")}
          >
            <Settings className="mr-1.5 h-4 w-4" />
            Plantillas y Reglas
          </Button>
        ) : null}
      </div>

      {/* TAB 1: INACTIVAS */}
      {tab === "inactive" ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-muted-foreground">
              Umbral mínimo sin venir:
            </span>
            {[30, 45, 60, 90].map((d) => (
              <Button
                key={d}
                size="sm"
                variant={activeMinDays === d ? "secondary" : "outline"}
                onClick={() =>
                  router.push(`/t/${tenantSlug}/retention?days=${d}`)
                }
              >
                {d}+ días
              </Button>
            ))}
          </div>

          {data.inactive.length === 0 ? (
            <Card>
              <CardContent className="py-10 text-center text-sm text-muted-foreground">
                No hay clientas inactivas para este umbral (sin turno futuro
                agendado).
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-2.5">
              {data.inactive.map((row) => (
                <Card key={row.clientId}>
                  <CardContent className="flex flex-col justify-between gap-3 p-4 sm:flex-row sm:items-center">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-foreground">
                          {row.clientName}
                        </span>
                        <Badge
                          variant={
                            row.severity === "CRITICAL"
                              ? "destructive"
                              : "warning"
                          }
                        >
                          Hace {row.daysSinceLastVisit} días
                        </Badge>
                        {renderRecentBadge(
                          row.daysSinceLastContact,
                          row.contactedRecently
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        Último servicio:{" "}
                        <strong className="text-foreground">
                          {row.lastServiceName}
                        </strong>{" "}
                        ({row.lastVisitDateKey}) · Tel: {row.phone}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      className="text-emerald-700"
                      disabled={isPending}
                      onClick={() =>
                        handleSendWhatsApp({
                          clientId: row.clientId,
                          campaignType: "INACTIVE",
                          daysSince: row.daysSinceLastVisit,
                          lastServiceName: row.lastServiceName,
                        })
                      }
                    >
                      <MessageCircle className="mr-1.5 h-4 w-4" />
                      Enviar por WhatsApp
                    </Button>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </div>
      ) : null}

      {/* TAB 2: RETOQUES / MANTENIMIENTOS */}
      {tab === "touchups" ? (
        <div className="space-y-2.5">
          {data.touchups.length === 0 ? (
            <Card>
              <CardContent className="py-10 text-center text-sm text-muted-foreground">
                No hay retoques ni mantenimientos pendientes en este momento.
              </CardContent>
            </Card>
          ) : (
            data.touchups.map((row) => (
              <Card key={`${row.clientId}-${row.serviceId}`}>
                <CardContent className="flex flex-col justify-between gap-3 p-4 sm:flex-row sm:items-center">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-foreground">
                        {row.clientName}
                      </span>
                      <Badge variant="outline">{row.serviceName}</Badge>
                      {row.status === "OVERDUE" ? (
                        <Badge variant="destructive">
                          Atrasado {row.daysOverdue} día(s)
                        </Badge>
                      ) : (
                        <Badge variant="warning">
                          Toca en {row.daysUntilRecommended} día(s)
                        </Badge>
                      )}
                      {renderRecentBadge(
                        row.daysSinceLastContact,
                        row.contactedRecently
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Última sesión: {row.lastSessionDateKey} (hace{" "}
                      {row.daysSinceSession} días · recomendado cada{" "}
                      {row.recommendedReturnDays} días) · Tel: {row.phone}
                    </p>
                  </div>

                  <Button
                    size="sm"
                    variant="outline"
                    className="text-emerald-700"
                    disabled={isPending}
                    onClick={() =>
                      handleSendWhatsApp({
                        clientId: row.clientId,
                        campaignType: "TOUCHUP",
                        serviceId: row.serviceId,
                        daysSince: row.daysSinceSession,
                        recommendedReturnDays: row.recommendedReturnDays,
                        lastServiceName: row.serviceName,
                      })
                    }
                  >
                    <MessageCircle className="mr-1.5 h-4 w-4" />
                    Enviar por WhatsApp
                  </Button>
                </CardContent>
              </Card>
            ))
          )}
        </div>
      ) : null}

      {/* TAB 3: CUMPLEAÑOS */}
      {tab === "birthdays" ? (
        <div className="space-y-2.5">
          {data.birthdays.length === 0 ? (
            <Card>
              <CardContent className="py-10 text-center text-sm text-muted-foreground">
                No hay cumpleaños en los próximos{" "}
                {data.policy.birthdayLookaheadDays} días.
              </CardContent>
            </Card>
          ) : (
            data.birthdays.map((row) => (
              <Card
                key={row.clientId}
                className={row.isToday ? "border-primary/60 bg-primary/5" : ""}
              >
                <CardContent className="flex flex-col justify-between gap-3 p-4 sm:flex-row sm:items-center">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-foreground">
                        {row.clientName}
                      </span>
                      {row.isToday ? (
                        <Badge variant="default">🎉 ¡CUMPLE HOY!</Badge>
                      ) : (
                        <Badge variant="secondary">
                          En {row.daysUntil} día(s) · {row.upcomingDateKey}
                        </Badge>
                      )}
                      {renderRecentBadge(
                        row.daysSinceLastContact,
                        row.contactedRecently
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Cumple {row.turningAge} años · Tel: {row.phone}
                    </p>
                  </div>

                  <Button
                    size="sm"
                    variant={row.isToday ? "default" : "outline"}
                    className={row.isToday ? "" : "text-emerald-700"}
                    disabled={isPending}
                    onClick={() =>
                      handleSendWhatsApp({
                        clientId: row.clientId,
                        campaignType: "BIRTHDAY",
                      })
                    }
                  >
                    <MessageCircle className="mr-1.5 h-4 w-4" />
                    Saludar por WhatsApp
                  </Button>
                </CardContent>
              </Card>
            ))
          )}
        </div>
      ) : null}

      {/* TAB 4: PLANTILLAS Y REGLAS (SOLO OWNER) */}
      {tab === "settings" && isOwner ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Plantillas de WhatsApp y Reglas de Retención (solo OWNER)
            </CardTitle>
            <CardDescription>
              Placeholders disponibles: <code>{"{{clienta}}"}</code>,{" "}
              <code>{"{{estetica}}"}</code>, <code>{"{{dias_sin_venir}}"}</code>,{" "}
              <code>{"{{ultimo_servicio}}"}</code>, <code>{"{{servicio}}"}</code>,{" "}
              <code>{"{{dias_desde_sesion}}"}</code>,{" "}
              <code>{"{{dias_recomendados}}"}</code>.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSavePolicy} className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="space-y-1">
                  <Label>Alerta inactividad (días)</Label>
                  <Input
                    type="number"
                    min={7}
                    value={inactiveWarningDays}
                    onChange={(e) => setInactiveWarningDays(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label>Inactividad crítica (días)</Label>
                  <Input
                    type="number"
                    min={14}
                    value={inactiveCriticalDays}
                    onChange={(e) => setInactiveCriticalDays(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label>Anticipación retoque (días)</Label>
                  <Input
                    type="number"
                    min={0}
                    value={touchupLeadDays}
                    onChange={(e) => setTouchupLeadDays(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label>Ventana cumpleaños (días)</Label>
                  <Input
                    type="number"
                    min={1}
                    max={31}
                    value={birthdayLookaheadDays}
                    onChange={(e) => setBirthdayLookaheadDays(e.target.value)}
                  />
                </div>
              </div>

              <div className="space-y-1">
                <Label>Plantilla Inactivas</Label>
                <textarea
                  rows={3}
                  value={tplInactive}
                  onChange={(e) => setTplInactive(e.target.value)}
                  className="w-full rounded-md border border-input bg-card px-3 py-2 text-sm"
                />
              </div>

              <div className="space-y-1">
                <Label>Plantilla Retoques / Mantenimientos</Label>
                <textarea
                  rows={3}
                  value={tplTouchup}
                  onChange={(e) => setTplTouchup(e.target.value)}
                  className="w-full rounded-md border border-input bg-card px-3 py-2 text-sm"
                />
              </div>

              <div className="space-y-1">
                <Label>Plantilla Cumpleaños</Label>
                <textarea
                  rows={3}
                  value={tplBirthday}
                  onChange={(e) => setTplBirthday(e.target.value)}
                  className="w-full rounded-md border border-input bg-card px-3 py-2 text-sm"
                />
              </div>

              <Button type="submit" disabled={isPending}>
                Guardar reglas y plantillas
              </Button>
            </form>
          </CardContent>
        </Card>
      ) : null}

      {/* Historial reciente de contactos */}
      {data.recentLogs.length > 0 ? (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-1.5 text-sm">
              <Clock className="h-4 w-4 text-primary" />
              Últimos contactos registrados (anti-spam)
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-1.5 text-xs">
            {data.recentLogs.slice(0, 10).map((log) => (
              <div
                key={log.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded border px-3 py-1.5"
              >
                <div>
                  <span className="font-semibold">{log.clientName}</span>{" "}
                  <Badge variant="outline" className="text-[10px]">
                    {log.campaignType}
                  </Badge>
                  {log.serviceName ? (
                    <span className="ml-1.5 text-muted-foreground">
                      · {log.serviceName}
                    </span>
                  ) : null}
                </div>
                <span className="text-muted-foreground">
                  {formatDateTimeInTenantTz(log.contactedAtIso, timezone)} · por{" "}
                  {log.contactedByName}
                </span>
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
