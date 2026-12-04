"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Cpu,
  DoorOpen,
  FileHeart,
  Link2,
  Play,
} from "lucide-react";
import { updateMyCabinItemStatusAction } from "@/app/t/[slug]/mi-agenda/actions";
import type { CabinTurnItemDTO } from "@/modules/agenda/service";
import { addDaysToDateKey, formatDateKeyShortLabel } from "@/shared/lib/date";
import { cn } from "@/shared/lib/utils";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Card, CardContent } from "@/shared/ui/card";
import { Input } from "@/shared/ui/input";

export function CabinAgendaView({
  tenantSlug,
  dateKey,
  professionalName,
  items,
  hasClinicalRecords,
}: {
  tenantSlug: string;
  dateKey: string;
  professionalName: string | null;
  items: CabinTurnItemDTO[];
  hasClinicalRecords: boolean;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<{
    type: "ok" | "error";
    text: string;
  } | null>(null);

  function goToDate(nextDate: string) {
    router.push(`/t/${tenantSlug}/mi-agenda?date=${nextDate}`);
  }

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div>
        <p className="text-xs font-medium uppercase tracking-wider text-primary">
          Vista Cabina
        </p>
        <h1 className="mt-0.5 text-2xl font-semibold tracking-tight text-foreground">
          Mis turnos · {formatDateKeyShortLabel(dateKey)}
        </h1>
        {professionalName ? (
          <p className="text-sm text-muted-foreground">
            Profesional: <strong className="text-foreground">{professionalName}</strong>
          </p>
        ) : (
          <p className="text-sm text-amber-800">
            Tu usuario todavía no está vinculado a un perfil de profesional en el catálogo.
          </p>
        )}
      </div>

      <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-2.5">
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="h-9 w-9"
          onClick={() => goToDate(addDaysToDateKey(dateKey, -1))}
        >
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <Input
          type="date"
          value={dateKey}
          onChange={(e) => {
            if (e.target.value) goToDate(e.target.value);
          }}
          className="h-9 w-40 text-xs"
        />
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="h-9 w-9"
          onClick={() => goToDate(addDaysToDateKey(dateKey, 1))}
        >
          <ChevronRight className="h-4 w-4" />
        </Button>
      </div>

      {feedback ? (
        <div
          role={feedback.type === "error" ? "alert" : "status"}
          className={cn(
            "flex items-center gap-2 rounded-lg border px-3.5 py-2.5 text-sm",
            feedback.type === "error"
              ? "border-red-200 bg-red-50 text-red-800"
              : "border-emerald-200 bg-emerald-50 text-emerald-900"
          )}
        >
          {feedback.type === "error" ? (
            <AlertCircle className="h-4 w-4 shrink-0" />
          ) : (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      ) : null}

      {items.length === 0 ? (
        <Card>
          <CardContent className="p-8 text-center text-sm text-muted-foreground">
            No tenés turnos asignados para esta fecha.
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {items.map((item) => (
            <Card key={item.id}>
              <CardContent className="space-y-3 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-1.5 font-mono text-xs font-semibold text-primary">
                      <Clock className="h-3.5 w-3.5" />
                      <span>
                        {item.startLabel} – {item.endLabel}
                      </span>
                    </div>
                    <h2 className="mt-1 text-base font-semibold text-foreground">
                      {item.client.fullName}
                    </h2>
                    <p className="text-sm font-medium text-foreground/90">
                      {item.serviceName}
                    </p>
                  </div>

                  <Badge
                    variant={
                      item.itemStatus === "COMPLETED"
                        ? "secondary"
                        : item.itemStatus === "IN_PROGRESS"
                          ? "default"
                          : "accent"
                    }
                  >
                    {item.itemStatus === "COMPLETED"
                      ? "Finalizado"
                      : item.itemStatus === "IN_PROGRESS"
                        ? "En cabina"
                        : "Pendiente"}
                  </Badge>
                </div>

                {item.totalItemsInVisit > 1 ? (
                  <div className="inline-flex items-center gap-1 rounded bg-accent px-2 py-0.5 text-xs font-medium text-accent-foreground">
                    <Link2 className="h-3 w-3" />
                    Bloque {item.sortOrder + 1}/{item.totalItemsInVisit} · Combo
                    con {item.otherServiceNames.join(", ")}
                  </div>
                ) : null}

                {item.packBadgeLabel ? (
                  <div>
                    <Badge variant="secondary" className="text-[11px]">
                      {item.packBadgeLabel}
                    </Badge>
                  </div>
                ) : null}

                {item.client.clinicalAlerts.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {item.client.clinicalAlerts.map((alert) => (
                      <Badge
                        key={alert.code}
                        variant={
                          alert.severity === "critical"
                            ? "destructive"
                            : "warning"
                        }
                      >
                        {alert.label}
                      </Badge>
                    ))}
                  </div>
                ) : null}

                <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                  {item.roomName ? (
                    <span className="inline-flex items-center gap-1">
                      <DoorOpen className="h-3.5 w-3.5" />
                      {item.roomName}
                    </span>
                  ) : null}
                  {item.equipmentNames.length > 0 ? (
                    <span className="inline-flex items-center gap-1">
                      <Cpu className="h-3.5 w-3.5" />
                      {item.equipmentNames.join(", ")}
                    </span>
                  ) : null}
                </div>

                {item.notes ? (
                  <p className="rounded-md bg-secondary/60 px-3 py-2 text-xs text-muted-foreground">
                    {item.notes}
                  </p>
                ) : null}

                <div className="flex flex-wrap gap-2 border-t border-border/70 pt-3">
                  {hasClinicalRecords ? (
                    <Button asChild variant="outline" size="sm">
                      <Link
                        href={`/t/${tenantSlug}/clients/${item.client.id}/clinical?appointmentItemId=${item.id}&serviceId=${item.serviceId}`}
                      >
                        <FileHeart className="h-4 w-4 text-primary" />
                        Ficha clínica
                      </Link>
                    </Button>
                  ) : null}

                  {item.itemStatus === "PENDING" ? (
                    <Button
                      type="button"
                      className="flex-1"
                      disabled={isPending}
                      onClick={() => {
                        startTransition(async () => {
                          const res = await updateMyCabinItemStatusAction(
                            tenantSlug,
                            item.id,
                            "IN_PROGRESS"
                          );
                          setFeedback(
                            res.ok
                              ? {
                                  type: "ok",
                                  text: res.message ?? "En cabina.",
                                }
                              : { type: "error", text: res.error ?? "Error." }
                          );
                        });
                      }}
                    >
                      <Play className="h-4 w-4" />
                      Iniciar en cabina
                    </Button>
                  ) : null}

                  {item.itemStatus === "IN_PROGRESS" ? (
                    <Button
                      type="button"
                      className="flex-1"
                      disabled={isPending}
                      onClick={() => {
                        startTransition(async () => {
                          const res = await updateMyCabinItemStatusAction(
                            tenantSlug,
                            item.id,
                            "COMPLETED"
                          );
                          setFeedback(
                            res.ok
                              ? {
                                  type: "ok",
                                  text: res.message ?? "Finalizado.",
                                }
                              : { type: "error", text: res.error ?? "Error." }
                          );
                        });
                      }}
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      Finalizar sesión
                    </Button>
                  ) : null}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
