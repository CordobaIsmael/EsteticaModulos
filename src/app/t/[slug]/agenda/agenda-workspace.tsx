"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { Role } from "@prisma/client";
import {
  AlertCircle,
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  FileHeart,
  FileSignature,
  Link2,
  MessageCircle,
  Plus,
  Receipt,
  Settings,
  ShieldCheck,
  Tablet,
  Trash2,
  Users,
  X,
} from "lucide-react";
import {
  cancelAppointmentAction,
  confirmDepositAction,
  convertDepositToCreditAction,
  createAppointmentAction,
  createWaitlistEntryAction,
  markArrivedAction,
  markNoShowAction,
  rescheduleAppointmentAction,
  sendWhatsAppReminderAction,
  updateAgendaPolicyAction,
  updateWaitlistStatusAction,
} from "@/app/t/[slug]/agenda/actions";
import { createConsentRequestAction } from "@/app/t/[slug]/clients/[clientId]/clinical/actions";
import type {
  ReceptionAppointmentDTO,
  ReceptionAppointmentItemDTO,
  WaitlistMatchDTO,
} from "@/modules/agenda/service";
import type { getCatalogOverview } from "@/modules/catalog/service";
import type { ClientDirectoryItem } from "@/modules/clients/service";
import {
  addDaysToDateKey,
  formatDateKeyShortLabel,
  hhmmToMinutes,
  minutesToHhmm,
} from "@/shared/lib/date";
import { formatCents } from "@/shared/lib/money";
import { cn } from "@/shared/lib/utils";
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

type CatalogData = Awaited<ReturnType<typeof getCatalogOverview>>;

type AgendaResourceView = "professional" | "room" | "equipment";
type AgendaRangeView = "day" | "week";
type AgendaSectionTab = "calendar" | "waitlist" | "policy";

interface WaitlistRow {
  id: string;
  clientId: string;
  clientName: string;
  clientPhone: string;
  serviceId: string;
  serviceName: string;
  preferredProfessionalId: string | null;
  preferredProfessionalName: string | null;
  preferredDateFrom: string;
  preferredDateTo: string;
  preferredTimeSlot: "ANY" | "MORNING" | "AFTERNOON" | "EVENING";
  status: "WAITING" | "NOTIFIED" | "BOOKED" | "EXPIRED";
  notes: string | null;
}

interface AgendaPolicyDTO {
  depositHoldHours: number;
  cancelWindowHours: number;
  maxReschedulesWithDeposit: number;
  rescheduleValidityDays: number;
  hideClientContactForProfessionals: boolean;
  whatsappReminderTemplate: string;
}

interface DraftBlock {
  serviceId: string;
  professionalId: string;
  roomId: string;
  startTime: string;
}

const STATUS_BADGES: Record<
  string,
  { label: string; variant: "default" | "secondary" | "accent" | "outline" | "warning" | "destructive" }
> = {
  PENDING_DEPOSIT: { label: "Seña pendiente", variant: "warning" },
  CONFIRMED: { label: "Confirmado", variant: "accent" },
  ARRIVED: { label: "Llegó", variant: "default" },
  IN_PROGRESS: { label: "En cabina", variant: "default" },
  COMPLETED: { label: "Finalizado", variant: "secondary" },
  CANCELLED_IN_TIME: { label: "Cancelado (en plazo)", variant: "outline" },
  CANCELLED_LATE: { label: "Cancelado tardío", variant: "destructive" },
  NO_SHOW: { label: "No-Show", variant: "destructive" },
};

const DEPOSIT_LABELS: Record<string, string> = {
  NOT_REQUIRED: "Sin seña",
  PENDING: "Seña pendiente",
  PAID: "Señado",
  APPLIED: "Aplicada",
  TRANSFERRED: "Seña transferida",
  FORFEITED: "Seña perdida",
  CONVERTED_TO_CREDIT: "Saldo a favor",
};

export function AgendaWorkspace({
  tenantSlug,
  currency,
  role,
  dateKey,
  weekDates,
  range,
  resourceView,
  appointments,
  catalog,
  clients,
  waitlist,
  hasClinicalRecords,
  hasBilling,
  consentTemplates = [],
  policy,
}: {
  tenantSlug: string;
  currency: string;
  role: Role;
  dateKey: string;
  weekDates: string[];
  range: AgendaRangeView;
  resourceView: AgendaResourceView;
  appointments: ReceptionAppointmentDTO[];
  catalog: CatalogData;
  clients: ClientDirectoryItem[];
  waitlist: WaitlistRow[];
  hasClinicalRecords: boolean;
  hasBilling: boolean;
  consentTemplates?: Array<{
    id: string;
    title: string;
    treatmentCategory: string;
  }>;
  policy: AgendaPolicyDTO;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [sectionTab, setSectionTab] = useState<AgendaSectionTab>("calendar");
  const [feedback, setFeedback] = useState<{
    type: "ok" | "error";
    text: string;
  } | null>(null);
  const [waitlistAlertMatches, setWaitlistAlertMatches] = useState<
    WaitlistMatchDTO[]
  >([]);
  const [detailConsentTemplateId, setDetailConsentTemplateId] = useState(
    consentTemplates[0]?.id ?? ""
  );
  const [detailConsentLink, setDetailConsentLink] = useState<{
    publicPath: string;
    whatsappUrl: string | null;
    templateTitle: string;
  } | null>(null);

  // New Visit Modal state
  const [showNewModal, setShowNewModal] = useState(false);
  const [newClientId, setNewClientId] = useState(clients[0]?.id ?? "");
  const [newDateKey, setNewDateKey] = useState(dateKey);
  const [newDepositOverride, setNewDepositOverride] = useState("");
  const [newNotes, setNewNotes] = useState("");
  const [draftBlocks, setDraftBlocks] = useState<DraftBlock[]>(() => {
    const firstSvc = catalog.services[0];
    return [
      {
        serviceId: firstSvc?.id ?? "",
        professionalId:
          firstSvc?.professionalIds[0] ?? catalog.professionals[0]?.id ?? "",
        roomId: firstSvc?.roomIds[0] ?? catalog.rooms[0]?.id ?? "",
        startTime: "10:00",
      },
    ];
  });

  // Detail Modal state
  const [selectedApptId, setSelectedApptId] = useState<string | null>(null);
  const selectedAppt =
    appointments.find((a) => a.id === selectedApptId) ?? null;

  const [rescheduleMode, setRescheduleMode] = useState(false);
  const [reschedDate, setReschedDate] = useState(dateKey);
  const [reschedBlocks, setReschedBlocks] = useState<DraftBlock[]>([]);
  const [creditReason, setCreditReason] = useState("");

  // Waitlist form state
  const [wlClientId, setWlClientId] = useState(clients[0]?.id ?? "");
  const [wlServiceId, setWlServiceId] = useState(catalog.services[0]?.id ?? "");
  const [wlProfId, setWlProfId] = useState("");
  const [wlFrom, setWlFrom] = useState(dateKey);
  const [wlTo, setWlTo] = useState(addDaysToDateKey(dateKey, 7));
  const [wlSlot, setWlSlot] = useState<
    "ANY" | "MORNING" | "AFTERNOON" | "EVENING"
  >("ANY");
  const [wlNotes, setWlNotes] = useState("");

  // Policy form state
  const [polHold, setPolHold] = useState(policy.depositHoldHours);
  const [polCancel, setPolCancel] = useState(policy.cancelWindowHours);
  const [polMaxResched, setPolMaxResched] = useState(
    policy.maxReschedulesWithDeposit
  );
  const [polValidDays, setPolValidDays] = useState(
    policy.rescheduleValidityDays
  );
  const [polHideContact, setPolHideContact] = useState(
    policy.hideClientContactForProfessionals
  );
  const [polTemplate, setPolTemplate] = useState(
    policy.whatsappReminderTemplate
  );

  function navigateAgenda(next: {
    date?: string;
    range?: AgendaRangeView;
    view?: AgendaResourceView;
  }) {
    const q = new URLSearchParams({
      date: next.date ?? dateKey,
      range: next.range ?? range,
      view: next.view ?? resourceView,
    });
    router.push(`/t/${tenantSlug}/agenda?${q.toString()}`);
  }

  function addChainedBlock() {
    const last = draftBlocks[draftBlocks.length - 1];
    const lastSvc = catalog.services.find((s) => s.id === last?.serviceId);
    let nextStart = "11:00";
    if (last && lastSvc) {
      try {
        nextStart = minutesToHhmm(
          hhmmToMinutes(last.startTime) + lastSvc.durationMin
        );
      } catch {
        nextStart = "11:00";
      }
    }
    const nextSvc =
      catalog.services.find((s) => s.id !== last?.serviceId) ??
      catalog.services[0];
    setDraftBlocks([
      ...draftBlocks,
      {
        serviceId: nextSvc?.id ?? "",
        professionalId:
          nextSvc?.professionalIds[0] ?? catalog.professionals[0]?.id ?? "",
        roomId: nextSvc?.roomIds[0] ?? catalog.rooms[0]?.id ?? "",
        startTime: nextStart,
      },
    ]);
  }

  function updateDraftBlock(index: number, patch: Partial<DraftBlock>) {
    setDraftBlocks((prev) =>
      prev.map((block, idx) => {
        if (idx !== index) return block;
        const next = { ...block, ...patch };
        if (patch.serviceId) {
          const svc = catalog.services.find((s) => s.id === patch.serviceId);
          if (svc) {
            if (
              svc.professionalIds.length > 0 &&
              !svc.professionalIds.includes(next.professionalId)
            ) {
              next.professionalId = svc.professionalIds[0] ?? "";
            }
            if (
              svc.roomIds.length > 0 &&
              !svc.roomIds.includes(next.roomId)
            ) {
              next.roomId = svc.roomIds[0] ?? "";
            }
          }
        }
        return next;
      })
    );
  }

  const suggestedDepositTotal = draftBlocks.reduce((acc, block) => {
    const svc = catalog.services.find((s) => s.id === block.serviceId);
    return acc + (svc?.suggestedDepositCents ?? 0);
  }, 0);

  // Flatten items for resource grid
  const flatItems: Array<{
    appt: ReceptionAppointmentDTO;
    item: ReceptionAppointmentItemDTO;
  }> = appointments.flatMap((appt) =>
    appt.items.map((item) => ({ appt, item }))
  );

  // Build resource columns
  const columns =
    resourceView === "professional"
      ? catalog.professionals
          .filter((p) => p.isActive)
          .map((p) => ({
            id: p.id,
            title: p.name,
            subtitle: p.type === "EXTERNAL" ? "Externa (Jornadas)" : "Staff",
            color: p.colorHex,
            matches: (item: ReceptionAppointmentItemDTO) =>
              item.professionalId === p.id,
          }))
      : resourceView === "room"
        ? catalog.rooms
            .filter((r) => r.isActive)
            .map((r) => ({
              id: r.id,
              title: r.name,
              subtitle: r.category,
              color: "#1F5F5B",
              matches: (item: ReceptionAppointmentItemDTO) =>
                item.roomId === r.id,
            }))
        : catalog.equipments
            .filter((e) => e.isActive)
            .map((e) => ({
              id: e.id,
              title: e.name,
              subtitle:
                e.ownershipType === "RENTED_EVENT" ? "Alquilado" : "Propio",
              color: "#6B7280",
              matches: (item: ReceptionAppointmentItemDTO) =>
                item.equipmentIds.includes(e.id),
            }));

  function openDetail(appt: ReceptionAppointmentDTO) {
    setSelectedApptId(appt.id);
    setRescheduleMode(false);
    setReschedDate(appt.dateKey);
    setReschedBlocks(
      appt.items.map((it) => ({
        serviceId: it.serviceId,
        professionalId: it.professionalId,
        roomId: it.roomId ?? "",
        startTime: it.startLabel,
      }))
    );
    setCreditReason("");
  }

  function handleWhatsApp(apptId: string) {
    startTransition(async () => {
      const res = await sendWhatsAppReminderAction(tenantSlug, apptId);
      if (res.ok && res.data) {
        setFeedback({ type: "ok", text: res.message ?? "Recordatorio listo." });
        window.open(res.data.url, "_blank", "noopener,noreferrer");
      } else {
        setFeedback({
          type: "error",
          text: res.error ?? "No se pudo generar el recordatorio.",
        });
      }
    });
  }

  const waitingCount = waitlist.filter((w) => w.status === "WAITING").length;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">
            Agenda Multi-Recurso
          </h1>
          <p className="text-sm text-muted-foreground">
            Visitas encadenadas por profesional, cabina y aparatología.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            onClick={() => {
              setNewDateKey(dateKey);
              setFeedback(null);
              setShowNewModal(true);
            }}
          >
            <Plus className="h-4 w-4" />
            Nueva visita
          </Button>
        </div>
      </div>

      {/* Section tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setSectionTab("calendar")}
            className={cn(
              "inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium",
              sectionTab === "calendar"
                ? "bg-primary text-primary-foreground"
                : "bg-card text-muted-foreground hover:bg-secondary"
            )}
          >
            <Calendar className="h-4 w-4" />
            Grilla
          </button>
          <button
            type="button"
            onClick={() => setSectionTab("waitlist")}
            className={cn(
              "inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium",
              sectionTab === "waitlist"
                ? "bg-primary text-primary-foreground"
                : "bg-card text-muted-foreground hover:bg-secondary"
            )}
          >
            <Users className="h-4 w-4" />
            Lista de espera
            {waitingCount > 0 ? (
              <span className="rounded-full bg-black/15 px-1.5 py-0.5 text-[11px]">
                {waitingCount}
              </span>
            ) : null}
          </button>
          <button
            type="button"
            onClick={() => setSectionTab("policy")}
            className={cn(
              "inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium",
              sectionTab === "policy"
                ? "bg-primary text-primary-foreground"
                : "bg-card text-muted-foreground hover:bg-secondary"
            )}
          >
            <Settings className="h-4 w-4" />
            Políticas
          </button>
        </div>

        {sectionTab === "calendar" ? (
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-border bg-card p-0.5 text-xs">
              {(
                [
                  ["professional", "Profesional"],
                  ["room", "Cabina"],
                  ["equipment", "Equipo"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => navigateAgenda({ view: key })}
                  className={cn(
                    "cursor-pointer rounded-md px-2.5 py-1 font-medium transition-colors",
                    resourceView === key
                      ? "bg-accent text-accent-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="inline-flex rounded-lg border border-border bg-card p-0.5 text-xs">
              <button
                type="button"
                onClick={() => navigateAgenda({ range: "day" })}
                className={cn(
                  "cursor-pointer rounded-md px-2.5 py-1 font-medium",
                  range === "day"
                    ? "bg-accent text-accent-foreground"
                    : "text-muted-foreground"
                )}
              >
                Día
              </button>
              <button
                type="button"
                onClick={() => navigateAgenda({ range: "week" })}
                className={cn(
                  "cursor-pointer rounded-md px-2.5 py-1 font-medium",
                  range === "week"
                    ? "bg-accent text-accent-foreground"
                    : "text-muted-foreground"
                )}
              >
                Semana
              </button>
            </div>
          </div>
        ) : null}
      </div>

      {/* Feedback & Waitlist Match Alert */}
      {feedback ? (
        <div
          role={feedback.type === "error" ? "alert" : "status"}
          className={cn(
            "flex items-center justify-between gap-2 rounded-lg border px-3.5 py-2.5 text-sm",
            feedback.type === "error"
              ? "border-red-200 bg-red-50 text-red-800"
              : "border-emerald-200 bg-emerald-50 text-emerald-900"
          )}
        >
          <div className="flex items-center gap-2">
            {feedback.type === "error" ? (
              <AlertCircle className="h-4 w-4 shrink-0" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="cursor-pointer opacity-70 hover:opacity-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : null}

      {waitlistAlertMatches.length > 0 ? (
        <Card className="border-amber-300 bg-amber-50/70">
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <CardTitle className="flex items-center gap-2 text-sm text-amber-950">
                <AlertTriangle className="h-4 w-4 text-amber-700" />
                Hueco liberado: {waitlistAlertMatches.length} clienta(s) en
                lista de espera coinciden
              </CardTitle>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setWaitlistAlertMatches([])}
              >
                Ocultar
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-1.5 text-xs text-amber-950">
            {waitlistAlertMatches.map((m) => (
              <div
                key={m.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-200 bg-white/80 px-3 py-2"
              >
                <span>
                  <strong>{m.clientName}</strong> ({m.clientPhone}) —{" "}
                  {m.serviceName} ({m.preferredDateFrom} a {m.preferredDateTo})
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setSectionTab("waitlist");
                  }}
                >
                  Ver en lista de espera
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}

      {/* SECTION 1: CALENDAR GRID */}
      {sectionTab === "calendar" ? (
        <div className="space-y-4">
          {/* Date navigator */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3">
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="h-8 w-8"
                onClick={() =>
                  navigateAgenda({
                    date: addDaysToDateKey(dateKey, range === "week" ? -7 : -1),
                  })
                }
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <Input
                type="date"
                value={dateKey}
                onChange={(e) => {
                  if (e.target.value) navigateAgenda({ date: e.target.value });
                }}
                className="h-8 w-40 text-xs"
              />
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="h-8 w-8"
                onClick={() =>
                  navigateAgenda({
                    date: addDaysToDateKey(dateKey, range === "week" ? 7 : 1),
                  })
                }
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>

            <div className="text-xs font-medium text-muted-foreground">
              {range === "day"
                ? `Vista diaria · ${formatDateKeyShortLabel(dateKey)}`
                : `Semana · ${formatDateKeyShortLabel(weekDates[0]!)} a ${formatDateKeyShortLabel(weekDates[6]!)}`}
              {" · "}
              {appointments.length} visita(s)
            </div>
          </div>

          {/* Columns Grid */}
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {columns.map((col) => {
              const colItems = flatItems
                .filter(({ item }) => col.matches(item))
                .sort((a, b) => a.item.startAtIso.localeCompare(b.item.startAtIso));

              return (
                <Card key={col.id} className="flex flex-col">
                  <CardHeader className="border-b border-border/70 pb-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className="h-3 w-3 rounded-full"
                          style={{ backgroundColor: col.color }}
                        />
                        <CardTitle className="text-sm">{col.title}</CardTitle>
                      </div>
                      <Badge variant="outline" className="text-[10px]">
                        {col.subtitle}
                      </Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="flex-1 space-y-2.5 pt-3">
                    {colItems.length === 0 ? (
                      <p className="py-6 text-center text-xs text-muted-foreground">
                        Sin bloques asignados en este período.
                      </p>
                    ) : (
                      colItems.map(({ appt, item }) => {
                        const statusInfo = STATUS_BADGES[appt.status] ?? {
                          label: appt.status,
                          variant: "outline" as const,
                        };
                        const isCancelled =
                          appt.status === "CANCELLED_IN_TIME" ||
                          appt.status === "CANCELLED_LATE" ||
                          appt.status === "NO_SHOW";

                        return (
                          <div
                            key={item.id}
                            className={cn(
                              "rounded-lg border p-3 text-xs transition-colors",
                              isCancelled
                                ? "border-border/60 bg-muted/40 opacity-70"
                                : appt.isDepositExpired
                                  ? "border-amber-400 bg-amber-50/50"
                                  : "border-border bg-background hover:border-primary/40"
                            )}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => openDetail(appt)}
                                className="cursor-pointer text-left"
                              >
                                <div className="flex items-center gap-1.5 font-mono text-[11px] font-semibold text-primary">
                                  <Clock className="h-3 w-3" />
                                  {range === "week" ? (
                                    <span>
                                      {formatDateKeyShortLabel(item.dateKey)} ·{" "}
                                    </span>
                                  ) : null}
                                  <span>
                                    {item.startLabel}–{item.endLabel}
                                  </span>
                                </div>
                                <p className="mt-1 text-sm font-semibold text-foreground">
                                  {appt.client.fullName}
                                </p>
                                <p className="font-medium text-foreground/90">
                                  {item.serviceName}
                                </p>
                              </button>

                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7 shrink-0 text-emerald-700 hover:bg-emerald-50"
                                title="Recordar por WhatsApp"
                                disabled={isPending}
                                onClick={() => handleWhatsApp(appt.id)}
                              >
                                <MessageCircle className="h-4 w-4" />
                              </Button>
                            </div>

                            {/* Chained visit badge */}
                            {item.totalItemsInVisit > 1 ? (
                              <div className="mt-1.5 inline-flex items-center gap-1 rounded bg-accent px-1.5 py-0.5 text-[11px] font-medium text-accent-foreground">
                                <Link2 className="h-3 w-3" />
                                {item.sortOrder + 1}/{item.totalItemsInVisit} ·
                                Combo con {item.otherServiceNames.join(", ")}
                              </div>
                            ) : null}

                            {item.packBadge ? (
                              <div className="mt-1.5">
                                <Badge
                                  variant="secondary"
                                  className="text-[10px]"
                                >
                                  {item.packBadge.label}
                                </Badge>
                              </div>
                            ) : null}

                            {/* Clinical alerts hook (Phase 1B ready) */}
                            {appt.client.clinicalAlerts.length > 0 ? (
                              <div className="mt-1.5 flex flex-wrap gap-1">
                                {appt.client.clinicalAlerts.map((alert) => (
                                  <Badge
                                    key={alert.code}
                                    variant={
                                      alert.severity === "critical"
                                        ? "destructive"
                                        : "warning"
                                    }
                                    className="text-[10px]"
                                  >
                                    {alert.label}
                                  </Badge>
                                ))}
                              </div>
                            ) : null}

                            <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                              <span>{item.professionalName}</span>
                              {item.roomName ? (
                                <span>· {item.roomName}</span>
                              ) : null}
                              {item.equipmentNames.length > 0 ? (
                                <span>
                                  · {item.equipmentNames.join(", ")}
                                </span>
                              ) : null}
                            </div>

                            <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5 border-t border-border/60 pt-2">
                              <div className="flex flex-wrap items-center gap-1">
                                <Badge
                                  variant={statusInfo.variant}
                                  className="text-[10px]"
                                >
                                  {statusInfo.label}
                                </Badge>
                                {appt.isDepositExpired ? (
                                  <Badge
                                    variant="destructive"
                                    className="text-[10px]"
                                  >
                                    Seña vencida
                                  </Badge>
                                ) : appt.depositStatus !== "NOT_REQUIRED" ? (
                                  <Badge
                                    variant="outline"
                                    className="text-[10px]"
                                  >
                                    {DEPOSIT_LABELS[appt.depositStatus] ??
                                      appt.depositStatus}
                                  </Badge>
                                ) : null}
                              </div>

                              <div className="flex items-center gap-2">
                                {hasBilling && !isCancelled ? (
                                  <Link
                                    href={`/t/${tenantSlug}/billing?appointmentId=${appt.id}`}
                                    className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 hover:underline"
                                    title="Cobrar visita en caja"
                                  >
                                    <Receipt className="h-3 w-3" />
                                    Cobrar
                                  </Link>
                                ) : null}
                                <button
                                  type="button"
                                  onClick={() => openDetail(appt)}
                                  className="cursor-pointer text-[11px] font-medium text-primary hover:underline"
                                >
                                  Gestionar
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* SECTION 2: WAITLIST */}
      {sectionTab === "waitlist" ? (
        <div className="grid gap-6 lg:grid-cols-5">
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>Agregar a lista de espera</CardTitle>
              <CardDescription>
                Cuando se cancele un turno compatible, te avisaremos automáticamente.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="space-y-1">
                <Label>Clienta</Label>
                <select
                  value={wlClientId}
                  onChange={(e) => setWlClientId(e.target.value)}
                  className="h-10 w-full rounded-md border border-input bg-card px-3 text-sm"
                >
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.fullName} ({c.phone})
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label>Servicio</Label>
                <select
                  value={wlServiceId}
                  onChange={(e) => setWlServiceId(e.target.value)}
                  className="h-10 w-full rounded-md border border-input bg-card px-3 text-sm"
                >
                  {catalog.services.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label>Profesional preferida (opcional)</Label>
                <select
                  value={wlProfId}
                  onChange={(e) => setWlProfId(e.target.value)}
                  className="h-10 w-full rounded-md border border-input bg-card px-3 text-sm"
                >
                  <option value="">Cualquiera</option>
                  {catalog.professionals.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label>Desde</Label>
                  <Input
                    type="date"
                    value={wlFrom}
                    onChange={(e) => setWlFrom(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label>Hasta</Label>
                  <Input
                    type="date"
                    value={wlTo}
                    onChange={(e) => setWlTo(e.target.value)}
                  />
                </div>
              </div>
              <div className="space-y-1">
                <Label>Franja horaria</Label>
                <select
                  value={wlSlot}
                  onChange={(e) =>
                    setWlSlot(
                      e.target.value as
                        | "ANY"
                        | "MORNING"
                        | "AFTERNOON"
                        | "EVENING"
                    )
                  }
                  className="h-10 w-full rounded-md border border-input bg-card px-3 text-sm"
                >
                  <option value="ANY">Cualquier horario</option>
                  <option value="MORNING">Mañana (antes 13h)</option>
                  <option value="AFTERNOON">Tarde (13h a 18h)</option>
                  <option value="EVENING">Tarde/Noche (desde 18h)</option>
                </select>
              </div>
              <Input
                value={wlNotes}
                onChange={(e) => setWlNotes(e.target.value)}
                placeholder="Notas opcionales..."
              />
              <Button
                type="button"
                className="w-full"
                disabled={isPending}
                onClick={() => {
                  startTransition(async () => {
                    const res = await createWaitlistEntryAction(tenantSlug, {
                      clientId: wlClientId,
                      serviceId: wlServiceId,
                      preferredProfessionalId: wlProfId || null,
                      preferredDateFrom: wlFrom,
                      preferredDateTo: wlTo,
                      preferredTimeSlot: wlSlot,
                      notes: wlNotes || null,
                    });
                    setFeedback(
                      res.ok
                        ? { type: "ok", text: res.message ?? "Agregada." }
                        : { type: "error", text: res.error ?? "Error." }
                    );
                    if (res.ok) setWlNotes("");
                  });
                }}
              >
                <Plus className="h-4 w-4" />
                Agregar a lista de espera
              </Button>
            </CardContent>
          </Card>

          <div className="space-y-3 lg:col-span-3">
            {waitlist.length === 0 ? (
              <Card>
                <CardContent className="p-6 text-center text-sm text-muted-foreground">
                  No hay clientas en lista de espera.
                </CardContent>
              </Card>
            ) : (
              waitlist.map((entry) => (
                <Card key={entry.id}>
                  <CardContent className="flex flex-col justify-between gap-3 p-4 sm:flex-row sm:items-center">
                    <div className="space-y-1 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-foreground">
                          {entry.clientName}
                        </span>
                        <Badge
                          variant={
                            entry.status === "WAITING"
                              ? "warning"
                              : entry.status === "BOOKED"
                                ? "accent"
                                : "secondary"
                          }
                        >
                          {entry.status}
                        </Badge>
                      </div>
                      <p className="text-muted-foreground">
                        {entry.serviceName}
                        {entry.preferredProfessionalName
                          ? ` · con ${entry.preferredProfessionalName}`
                          : ""}
                      </p>
                      <p className="font-mono text-[11px] text-muted-foreground">
                        {entry.preferredDateFrom} → {entry.preferredDateTo} ·{" "}
                        {entry.preferredTimeSlot} · {entry.clientPhone}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {entry.status === "WAITING" ? (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={isPending}
                            onClick={() => {
                              startTransition(async () => {
                                await updateWaitlistStatusAction(
                                  tenantSlug,
                                  entry.id,
                                  "NOTIFIED"
                                );
                              });
                            }}
                          >
                            Avisada
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            disabled={isPending}
                            onClick={() => {
                              startTransition(async () => {
                                await updateWaitlistStatusAction(
                                  tenantSlug,
                                  entry.id,
                                  "BOOKED"
                                );
                              });
                            }}
                          >
                            Agendada
                          </Button>
                        </>
                      ) : null}
                    </div>
                  </CardContent>
                </Card>
              ))
            )}
          </div>
        </div>
      ) : null}

      {/* SECTION 3: POLICY */}
      {sectionTab === "policy" ? (
        <Card className="max-w-2xl">
          <CardHeader>
            <CardTitle>Políticas de Agenda y Anti-Fuga</CardTitle>
            <CardDescription>
              Reglas de señas, ventana de cancelación, reprogramaciones y
              privacidad de contactos en cabina.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1">
                <Label>Plazo para seña (horas)</Label>
                <Input
                  type="number"
                  min={1}
                  value={polHold}
                  onChange={(e) => setPolHold(Number(e.target.value))}
                />
              </div>
              <div className="space-y-1">
                <Label>Ventana cancelación sin pérdida (horas)</Label>
                <Input
                  type="number"
                  min={0}
                  value={polCancel}
                  onChange={(e) => setPolCancel(Number(e.target.value))}
                />
              </div>
              <div className="space-y-1">
                <Label>Máx. reprogramaciones conservando seña</Label>
                <Input
                  type="number"
                  min={0}
                  value={polMaxResched}
                  onChange={(e) => setPolMaxResched(Number(e.target.value))}
                />
              </div>
              <div className="space-y-1">
                <Label>Vigencia de seña (días)</Label>
                <Input
                  type="number"
                  min={1}
                  value={polValidDays}
                  onChange={(e) => setPolValidDays(Number(e.target.value))}
                />
              </div>
            </div>

            <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-border bg-background p-3 text-sm">
              <input
                type="checkbox"
                checked={polHideContact}
                onChange={(e) => setPolHideContact(e.target.checked)}
                className="accent-primary"
              />
              <span>
                <strong>Ocultar teléfono y email de clientas a profesionales</strong>{" "}
                (protección anti-fuga en vista de cabina)
              </span>
            </label>

            <div className="space-y-1">
              <Label>Plantilla de recordatorio WhatsApp</Label>
              <textarea
                rows={4}
                value={polTemplate}
                onChange={(e) => setPolTemplate(e.target.value)}
                className="w-full rounded-md border border-input bg-card px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
              <p className="font-mono text-[11px] text-muted-foreground">
                Placeholders: {"{{clienta}} {{fecha}} {{hora}} {{servicios}} {{sena}} {{politica}}"}
              </p>
            </div>

            <Button
              type="button"
              disabled={isPending}
              onClick={() => {
                startTransition(async () => {
                  const res = await updateAgendaPolicyAction(tenantSlug, {
                    depositHoldHours: polHold,
                    cancelWindowHours: polCancel,
                    maxReschedulesWithDeposit: polMaxResched,
                    rescheduleValidityDays: polValidDays,
                    hideClientContactForProfessionals: polHideContact,
                    whatsappReminderTemplate: polTemplate,
                  });
                  setFeedback(
                    res.ok
                      ? { type: "ok", text: res.message ?? "Guardado." }
                      : { type: "error", text: res.error ?? "Error." }
                  );
                });
              }}
            >
              Guardar políticas
            </Button>
          </CardContent>
        </Card>
      ) : null}

      {/* MODAL: NEW CHAINED VISIT */}
      {showNewModal ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4">
          <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-border bg-card p-5 shadow-2xl sm:p-6">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 className="text-lg font-semibold text-foreground">
                  Nueva visita (1 o más servicios encadenados)
                </h2>
                <p className="text-xs text-muted-foreground">
                  Valida profesional, cabina y aparatología en transacción atómica.
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => setShowNewModal(false)}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>

            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label>Clienta</Label>
                  <select
                    value={newClientId}
                    onChange={(e) => setNewClientId(e.target.value)}
                    className="h-10 w-full rounded-md border border-input bg-card px-3 text-sm"
                  >
                    {clients.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.fullName} ({c.phone})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label>Fecha de la visita</Label>
                  <Input
                    type="date"
                    value={newDateKey}
                    onChange={(e) => setNewDateKey(e.target.value)}
                  />
                </div>
              </div>

              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Bloques / servicios de la visita ({draftBlocks.length})
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={addChainedBlock}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Encadenar otro servicio
                  </Button>
                </div>

                {draftBlocks.map((block, index) => {
                  const svc = catalog.services.find(
                    (s) => s.id === block.serviceId
                  );
                  const compatibleProfs =
                    svc && svc.professionalIds.length > 0
                      ? catalog.professionals.filter((p) =>
                          svc.professionalIds.includes(p.id)
                        )
                      : catalog.professionals;
                  const compatibleRooms =
                    svc && svc.roomIds.length > 0
                      ? catalog.rooms.filter((r) => svc.roomIds.includes(r.id))
                      : catalog.rooms;

                  return (
                    <div
                      key={index}
                      className="space-y-2.5 rounded-lg border border-border bg-background p-3.5"
                    >
                      <div className="flex items-center justify-between">
                        <Badge variant="accent">Bloque #{index + 1}</Badge>
                        {draftBlocks.length > 1 ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() =>
                              setDraftBlocks(
                                draftBlocks.filter((_, i) => i !== index)
                              )
                            }
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        ) : null}
                      </div>

                      <div className="grid gap-2.5 sm:grid-cols-2">
                        <div className="space-y-1">
                          <Label className="text-xs">Servicio</Label>
                          <select
                            value={block.serviceId}
                            onChange={(e) =>
                              updateDraftBlock(index, {
                                serviceId: e.target.value,
                              })
                            }
                            className="h-9 w-full rounded-md border border-input bg-card px-2.5 text-xs"
                          >
                            {catalog.services.map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.name} ({s.durationMin}m ·{" "}
                                {formatCents(s.priceCents, currency)})
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="space-y-1">
                          <Label className="text-xs">Hora inicio</Label>
                          <Input
                            type="time"
                            value={block.startTime}
                            onChange={(e) =>
                              updateDraftBlock(index, {
                                startTime: e.target.value,
                              })
                            }
                            className="h-9 text-xs"
                          />
                        </div>

                        <div className="space-y-1">
                          <Label className="text-xs">Profesional</Label>
                          <select
                            value={block.professionalId}
                            onChange={(e) =>
                              updateDraftBlock(index, {
                                professionalId: e.target.value,
                              })
                            }
                            className="h-9 w-full rounded-md border border-input bg-card px-2.5 text-xs"
                          >
                            {compatibleProfs.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name} ({p.type})
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="space-y-1">
                          <Label className="text-xs">Cabina / Box</Label>
                          <select
                            value={block.roomId}
                            onChange={(e) =>
                              updateDraftBlock(index, {
                                roomId: e.target.value,
                              })
                            }
                            className="h-9 w-full rounded-md border border-input bg-card px-2.5 text-xs"
                          >
                            {svc && svc.roomIds.length === 0 ? (
                              <option value="">Sin cabina específica</option>
                            ) : null}
                            {compatibleRooms.map((r) => (
                              <option key={r.id} value={r.id}>
                                {r.name}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      {svc && svc.equipmentIds.length > 0 ? (
                        <p className="text-[11px] text-muted-foreground">
                          Equipos requeridos automáticamente:{" "}
                          <strong className="text-foreground">
                            {svc.equipmentIds
                              .map(
                                (id) =>
                                  catalog.equipments.find((e) => e.id === id)
                                    ?.name ?? id
                              )
                              .join(", ")}
                          </strong>
                        </p>
                      ) : null}
                    </div>
                  );
                })}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label>
                    Seña esperada ({currency}) — sugerida:{" "}
                    {formatCents(suggestedDepositTotal, currency)}
                  </Label>
                  <Input
                    value={newDepositOverride}
                    onChange={(e) => setNewDepositOverride(e.target.value)}
                    placeholder="Dejar vacío para usar sugerida"
                  />
                </div>
                <div className="space-y-1">
                  <Label>Notas</Label>
                  <Input
                    value={newNotes}
                    onChange={(e) => setNewNotes(e.target.value)}
                    placeholder="Observaciones para recepción/cabina"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 border-t border-border pt-4">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setShowNewModal(false)}
                >
                  Cancelar
                </Button>
                <Button
                  type="button"
                  disabled={isPending}
                  onClick={() => {
                    startTransition(async () => {
                      const res = await createAppointmentAction(tenantSlug, {
                        clientId: newClientId,
                        dateKey: newDateKey,
                        expectedDepositMajor: newDepositOverride,
                        notes: newNotes || null,
                        items: draftBlocks.map((b) => ({
                          serviceId: b.serviceId,
                          professionalId: b.professionalId,
                          roomId: b.roomId || null,
                          startTime: b.startTime,
                        })),
                      });
                      if (res.ok) {
                        setShowNewModal(false);
                        setNewNotes("");
                        setNewDepositOverride("");
                        setFeedback({
                          type: "ok",
                          text: res.message ?? "Visita agendada.",
                        });
                      } else {
                        setFeedback({
                          type: "error",
                          text: res.error ?? "No se pudo agendar.",
                        });
                      }
                    });
                  }}
                >
                  Confirmar visita
                </Button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* MODAL: VISIT DETAIL & ACTIONS */}
      {selectedAppt ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4">
          <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-border bg-card p-5 shadow-2xl sm:p-6">
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-lg font-semibold text-foreground">
                    {selectedAppt.client.fullName}
                  </h2>
                  <Badge
                    variant={
                      STATUS_BADGES[selectedAppt.status]?.variant ?? "outline"
                    }
                  >
                    {STATUS_BADGES[selectedAppt.status]?.label ??
                      selectedAppt.status}
                  </Badge>
                  {selectedAppt.isDepositExpired ? (
                    <Badge variant="destructive">Seña vencida</Badge>
                  ) : null}
                </div>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {selectedAppt.dateKey} · {selectedAppt.startLabel}–
                  {selectedAppt.endLabel} · Tel: {selectedAppt.client.phone}
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => {
                  setSelectedApptId(null);
                  setDetailConsentLink(null);
                }}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>

            <div className="space-y-4">
              {/* Blocks */}
              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Servicios de la visita ({selectedAppt.items.length})
                </p>
                {selectedAppt.items.map((it) => (
                  <div
                    key={it.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background px-3 py-2 text-xs"
                  >
                    <div>
                      <span className="font-mono font-semibold text-primary">
                        {it.startLabel}–{it.endLabel}
                      </span>{" "}
                      <strong className="text-foreground">
                        {it.serviceName}
                      </strong>
                      <span className="text-muted-foreground">
                        {" "}
                        · {it.professionalName}
                        {it.roomName ? ` · ${it.roomName}` : ""}
                        {it.equipmentNames.length > 0
                          ? ` · ${it.equipmentNames.join(", ")}`
                          : ""}
                      </span>
                      {it.packBadge ? (
                        <Badge variant="secondary" className="ml-2 text-[10px]">
                          {it.packBadge.label}
                        </Badge>
                      ) : null}
                    </div>
                    <Badge variant="outline">{it.itemStatus}</Badge>
                  </div>
                ))}
              </div>

              {/* Consentimiento Digital rápido desde Agenda */}
              {hasClinicalRecords && consentTemplates.length > 0 ? (
                <div className="space-y-2 rounded-lg border border-primary/25 bg-primary/5 p-3 text-xs">
                  <div className="flex items-center gap-1.5 font-semibold text-foreground">
                    <FileSignature className="h-3.5 w-3.5 text-primary" />
                    Consentimiento Informado Digital (WhatsApp / Tablet)
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <select
                      value={detailConsentTemplateId}
                      onChange={(e) =>
                        setDetailConsentTemplateId(e.target.value)
                      }
                      className="h-8 min-w-[200px] flex-1 rounded-md border border-input bg-background px-2 text-xs"
                    >
                      {consentTemplates.map((tpl) => (
                        <option key={tpl.id} value={tpl.id}>
                          {tpl.title} ({tpl.treatmentCategory})
                        </option>
                      ))}
                    </select>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={isPending || !detailConsentTemplateId}
                      onClick={() => {
                        startTransition(async () => {
                          const res = await createConsentRequestAction(
                            tenantSlug,
                            {
                              clientId: selectedAppt.client.id,
                              consentTemplateId: detailConsentTemplateId,
                              appointmentId: selectedAppt.id,
                            }
                          );
                          if (res.ok && res.data) {
                            setDetailConsentLink({
                              publicPath: res.data.publicPath,
                              whatsappUrl: res.data.whatsappUrl,
                              templateTitle: res.data.templateTitle,
                            });
                            setFeedback({
                              type: "ok",
                              text: res.message ?? "Link generado.",
                            });
                          } else {
                            setFeedback({
                              type: "error",
                              text: res.error ?? "No se pudo generar el link.",
                            });
                          }
                        });
                      }}
                    >
                      Generar link único
                    </Button>
                  </div>
                  {detailConsentLink ? (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {detailConsentLink.whatsappUrl ? (
                        <Button
                          asChild
                          size="sm"
                          variant="outline"
                          className="h-7 text-emerald-700"
                        >
                          <a
                            href={detailConsentLink.whatsappUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            <MessageCircle className="mr-1 h-3.5 w-3.5" />
                            Enviar link por WhatsApp
                          </a>
                        </Button>
                      ) : null}
                      <Button asChild size="sm" className="h-7">
                        <a
                          href={detailConsentLink.publicPath}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          <Tablet className="mr-1 h-3.5 w-3.5" />
                          Firmar en tablet
                        </a>
                      </Button>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {/* Deposit summary & confirmation */}
              <div className="rounded-lg border border-border bg-background p-3.5 text-xs space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    Seña esperada:{" "}
                    <strong>
                      {formatCents(selectedAppt.expectedDepositCents, currency)}
                    </strong>{" "}
                    · Pagada:{" "}
                    <strong>
                      {formatCents(selectedAppt.paidDepositCents, currency)}
                    </strong>
                  </span>
                  <Badge variant="secondary">
                    {DEPOSIT_LABELS[selectedAppt.depositStatus] ??
                      selectedAppt.depositStatus}
                  </Badge>
                </div>

                {selectedAppt.depositProofUrl ? (
                  <a
                    href={selectedAppt.depositProofUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Ver comprobante adjunto (URL firmada temporal)
                  </a>
                ) : null}

                {selectedAppt.depositStatus === "PENDING" ? (
                  <form
                    action={(fd) => {
                      startTransition(async () => {
                        const res = await confirmDepositAction(tenantSlug, fd);
                        setFeedback(
                          res.ok
                            ? {
                                type: "ok",
                                text: res.message ?? "Seña confirmada.",
                              }
                            : { type: "error", text: res.error ?? "Error." }
                        );
                      });
                    }}
                    className="space-y-2 border-t border-border pt-2.5"
                  >
                    <input
                      type="hidden"
                      name="appointmentId"
                      value={selectedAppt.id}
                    />
                    <p className="font-semibold text-foreground">
                      Registrar pago de seña
                    </p>
                    <div className="grid gap-2 sm:grid-cols-3">
                      <Input
                        name="paidDepositMajor"
                        defaultValue={(
                          selectedAppt.expectedDepositCents / 100
                        ).toFixed(2)}
                        placeholder="Monto"
                        required
                        className="h-8 text-xs"
                      />
                      <select
                        name="paymentMethod"
                        defaultValue="TRANSFER"
                        className="h-8 rounded-md border border-input bg-card px-2 text-xs"
                      >
                        <option value="TRANSFER">Transferencia</option>
                        <option value="MERCADO_PAGO_QR">Mercado Pago QR</option>
                        <option value="CASH">Efectivo</option>
                        <option value="DEBIT">Débito</option>
                        <option value="CREDIT">Crédito</option>
                      </select>
                      <Input
                        name="reference"
                        placeholder="N.º op / alias"
                        className="h-8 text-xs"
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <input
                        type="file"
                        name="proofFile"
                        accept="image/jpeg,image/png,image/webp,application/pdf"
                        className="text-[11px] text-muted-foreground"
                      />
                      <Button type="submit" size="sm" disabled={isPending}>
                        Confirmar seña
                      </Button>
                    </div>
                  </form>
                ) : null}
              </div>

              {/* Quick reception actions */}
              <div className="flex flex-wrap gap-2">
                {hasBilling &&
                selectedAppt.status !== "CANCELLED_IN_TIME" &&
                selectedAppt.status !== "CANCELLED_LATE" &&
                selectedAppt.status !== "NO_SHOW" ? (
                  <Button asChild size="sm">
                    <Link
                      href={`/t/${tenantSlug}/billing?appointmentId=${selectedAppt.id}`}
                    >
                      <Receipt className="h-3.5 w-3.5" />
                      Cobrar visita
                    </Link>
                  </Button>
                ) : null}
                {hasClinicalRecords ? (
                  <Button asChild size="sm" variant="secondary">
                    <Link
                      href={`/t/${tenantSlug}/clients/${selectedAppt.client.id}/clinical`}
                    >
                      <FileHeart className="h-3.5 w-3.5 text-primary" />
                      Ficha clínica
                    </Link>
                  </Button>
                ) : null}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isPending}
                  onClick={() => handleWhatsApp(selectedAppt.id)}
                >
                  <MessageCircle className="h-3.5 w-3.5" />
                  WhatsApp
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={isPending}
                  onClick={() => {
                    startTransition(async () => {
                      const res = await markArrivedAction(
                        tenantSlug,
                        selectedAppt.id
                      );
                      setFeedback(
                        res.ok
                          ? { type: "ok", text: res.message ?? "Llegó." }
                          : { type: "error", text: res.error ?? "Error." }
                      );
                    });
                  }}
                >
                  Marcar Llegó
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setRescheduleMode(!rescheduleMode)}
                >
                  Reprogramar
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isPending}
                  onClick={() => {
                    startTransition(async () => {
                      const res = await cancelAppointmentAction(
                        tenantSlug,
                        selectedAppt.id
                      );
                      if (res.ok) {
                        setWaitlistAlertMatches(res.data?.waitlistMatches ?? []);
                        setSelectedApptId(null);
                        setFeedback({
                          type: "ok",
                          text: res.message ?? "Cancelada.",
                        });
                      } else {
                        setFeedback({
                          type: "error",
                          text: res.error ?? "Error.",
                        });
                      }
                    });
                  }}
                >
                  Cancelar visita
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  disabled={isPending}
                  onClick={() => {
                    startTransition(async () => {
                      const res = await markNoShowAction(
                        tenantSlug,
                        selectedAppt.id
                      );
                      if (res.ok) {
                        setWaitlistAlertMatches(res.data?.waitlistMatches ?? []);
                        setSelectedApptId(null);
                        setFeedback({
                          type: "ok",
                          text: res.message ?? "No-Show registrado.",
                        });
                      } else {
                        setFeedback({
                          type: "error",
                          text: res.error ?? "Error.",
                        });
                      }
                    });
                  }}
                >
                  No-Show
                </Button>
              </div>

              {/* Reschedule panel */}
              {rescheduleMode ? (
                <div className="space-y-3 rounded-lg border border-border bg-background p-3.5">
                  <p className="text-xs font-semibold text-foreground">
                    Reprogramar visita completa (reprogramaciones usadas:{" "}
                    {selectedAppt.rescheduleCount})
                  </p>
                  <Input
                    type="date"
                    value={reschedDate}
                    onChange={(e) => setReschedDate(e.target.value)}
                    className="h-9 w-48 text-xs"
                  />
                  {reschedBlocks.map((b, idx) => (
                    <div
                      key={idx}
                      className="grid gap-2 sm:grid-cols-3"
                    >
                      <Input
                        type="time"
                        value={b.startTime}
                        onChange={(e) =>
                          setReschedBlocks((prev) =>
                            prev.map((x, i) =>
                              i === idx ? { ...x, startTime: e.target.value } : x
                            )
                          )
                        }
                        className="h-8 text-xs"
                      />
                      <select
                        value={b.professionalId}
                        onChange={(e) =>
                          setReschedBlocks((prev) =>
                            prev.map((x, i) =>
                              i === idx
                                ? { ...x, professionalId: e.target.value }
                                : x
                            )
                          )
                        }
                        className="h-8 rounded-md border border-input bg-card px-2 text-xs"
                      >
                        {catalog.professionals.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                      <select
                        value={b.roomId}
                        onChange={(e) =>
                          setReschedBlocks((prev) =>
                            prev.map((x, i) =>
                              i === idx ? { ...x, roomId: e.target.value } : x
                            )
                          )
                        }
                        className="h-8 rounded-md border border-input bg-card px-2 text-xs"
                      >
                        <option value="">Sin cabina</option>
                        {catalog.rooms.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                  <Button
                    type="button"
                    size="sm"
                    disabled={isPending}
                    onClick={() => {
                      startTransition(async () => {
                        const res = await rescheduleAppointmentAction(
                          tenantSlug,
                          {
                            appointmentId: selectedAppt.id,
                            dateKey: reschedDate,
                            items: reschedBlocks.map((b) => ({
                              serviceId: b.serviceId,
                              professionalId: b.professionalId,
                              roomId: b.roomId || null,
                              startTime: b.startTime,
                            })),
                          }
                        );
                        if (res.ok) {
                          setRescheduleMode(false);
                          setSelectedApptId(null);
                          setFeedback({
                            type: "ok",
                            text: res.message ?? "Reprogramada.",
                          });
                        } else {
                          setFeedback({
                            type: "error",
                            text: res.error ?? "No se pudo reprogramar.",
                          });
                        }
                      });
                    }}
                  >
                    Guardar nueva fecha/horario
                  </Button>
                </div>
              ) : null}

              {/* OWNER-only exception: convert deposit to credit */}
              {role === "OWNER" &&
              selectedAppt.paidDepositCents > 0 &&
              selectedAppt.depositStatus !== "CONVERTED_TO_CREDIT" ? (
                <div className="space-y-2 rounded-lg border border-primary/25 bg-accent/40 p-3.5 text-xs">
                  <p className="flex items-center gap-1.5 font-semibold text-accent-foreground">
                    <ShieldCheck className="h-4 w-4" />
                    Excepción de Dueño: pasar seña a saldo a favor
                  </p>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <Input
                      value={creditReason}
                      onChange={(e) => setCreditReason(e.target.value)}
                      placeholder="Motivo obligatorio (queda en AuditLog)..."
                      className="h-8 flex-1 text-xs"
                    />
                    <Button
                      type="button"
                      size="sm"
                      disabled={isPending || creditReason.trim().length < 3}
                      onClick={() => {
                        startTransition(async () => {
                          const res = await convertDepositToCreditAction(
                            tenantSlug,
                            selectedAppt.id,
                            creditReason
                          );
                          setFeedback(
                            res.ok
                              ? {
                                  type: "ok",
                                  text: res.message ?? "Convertida.",
                                }
                              : { type: "error", text: res.error ?? "Error." }
                          );
                          if (res.ok) setCreditReason("");
                        });
                      }}
                    >
                      Pasar a saldo a favor
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
