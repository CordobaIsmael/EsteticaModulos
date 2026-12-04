"use client";

import { useState, useTransition } from "react";
import {
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  Cpu,
  DoorOpen,
  Plus,
  Sparkles,
  Trash2,
  Users,
} from "lucide-react";
import {
  addEquipmentOverrideAction,
  addProfessionalOverrideAction,
  deleteEquipmentOverrideAction,
  deleteProfessionalOverrideAction,
  saveEquipmentAction,
  saveProfessionalAction,
  saveProfessionalSchedulesAction,
  saveRoomAction,
  saveServiceAction,
} from "@/app/t/[slug]/catalog/actions";
import type { getCatalogOverview } from "@/modules/catalog/service";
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

const DAY_LABELS = [
  "Domingo",
  "Lunes",
  "Martes",
  "Miércoles",
  "Jueves",
  "Viernes",
  "Sábado",
];

type TabKey = "services" | "professionals" | "rooms" | "equipments";

export function CatalogWorkspace({
  tenantSlug,
  currency,
  data,
}: {
  tenantSlug: string;
  currency: string;
  data: CatalogData;
}) {
  const [activeTab, setActiveTab] = useState<TabKey>("services");
  const [isPending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<{
    type: "ok" | "error";
    text: string;
  } | null>(null);

  // Service form state
  const [svcId, setSvcId] = useState<string | undefined>(undefined);
  const [svcName, setSvcName] = useState("");
  const [svcCategory, setSvcCategory] = useState("Facial");
  const [svcDuration, setSvcDuration] = useState(50);
  const [svcBuffer, setSvcBuffer] = useState(10);
  const [svcPriceMajor, setSvcPriceMajor] = useState("35000");
  const [svcDepositType, setSvcDepositType] = useState<
    "NONE" | "FIXED" | "PERCENTAGE"
  >("PERCENTAGE");
  const [svcDepositFixed, setSvcDepositFixed] = useState("");
  const [svcDepositPercent, setSvcDepositPercent] = useState("30");
  const [svcReturnDays, setSvcReturnDays] = useState("30");
  const [svcRequiresConsent, setSvcRequiresConsent] = useState(false);
  const [svcProfs, setSvcProfs] = useState<string[]>([]);
  const [svcRooms, setSvcRooms] = useState<string[]>([]);
  const [svcEquips, setSvcEquips] = useState<string[]>([]);

  // Professional form state
  const [profName, setProfName] = useState("");
  const [profPhone, setProfPhone] = useState("");
  const [profColor, setProfColor] = useState("#1F5F5B");
  const [profType, setProfType] = useState<"STAFF" | "EXTERNAL">("STAFF");
  const [profUserId, setProfUserId] = useState("");

  // Professional schedule / override selection
  const [selectedProfId, setSelectedProfId] = useState<string>(
    data.professionals[0]?.id ?? ""
  );
  const [schedDay, setSchedDay] = useState(1);
  const [schedStart, setSchedStart] = useState("09:00");
  const [schedEnd, setSchedEnd] = useState("18:00");
  const [ovDate, setOvDate] = useState("");
  const [ovAvailable, setOvAvailable] = useState(true);
  const [ovStart, setOvStart] = useState("09:00");
  const [ovEnd, setOvEnd] = useState("18:00");
  const [ovReason, setOvReason] = useState("");

  // Room form state
  const [roomName, setRoomName] = useState("");
  const [roomCategory, setRoomCategory] = useState("FACIAL_CORPORAL");

  // Equipment form state
  const [equipName, setEquipName] = useState("");
  const [equipType, setEquipType] = useState<"OWNED" | "RENTED_EVENT">("OWNED");
  const [selectedEquipId, setSelectedEquipId] = useState<string>(
    data.equipments[0]?.id ?? ""
  );
  const [eqOvDate, setEqOvDate] = useState("");
  const [eqOvAvailable, setEqOvAvailable] = useState(true);
  const [eqOvStart, setEqOvStart] = useState("09:00");
  const [eqOvEnd, setEqOvEnd] = useState("19:00");
  const [eqOvReason, setEqOvReason] = useState("");

  function notify(res: { ok: boolean; message?: string; error?: string }) {
    if (res.ok) {
      setFeedback({ type: "ok", text: res.message ?? "Guardado." });
    } else {
      setFeedback({ type: "error", text: res.error ?? "Error al guardar." });
    }
  }

  function toggleInList(
    id: string,
    current: string[],
    setter: (next: string[]) => void
  ) {
    setter(
      current.includes(id)
        ? current.filter((x) => x !== id)
        : [...current, id]
    );
  }

  function loadServiceForEdit(svc: CatalogData["services"][number]) {
    setSvcId(svc.id);
    setSvcName(svc.name);
    setSvcCategory(svc.category);
    setSvcDuration(svc.durationMin);
    setSvcBuffer(svc.bufferAfterMin);
    setSvcPriceMajor((svc.priceCents / 100).toFixed(2));
    setSvcDepositType(svc.depositType);
    setSvcDepositFixed(
      svc.depositFixedCents !== null
        ? (svc.depositFixedCents / 100).toFixed(2)
        : ""
    );
    setSvcDepositPercent(
      svc.depositPercent !== null ? String(svc.depositPercent) : ""
    );
    setSvcReturnDays(
      svc.recommendedReturnDays !== null
        ? String(svc.recommendedReturnDays)
        : ""
    );
    setSvcRequiresConsent(svc.requiresConsent);
    setSvcProfs(svc.professionalIds);
    setSvcRooms(svc.roomIds);
    setSvcEquips(svc.equipmentIds);
  }

  function resetServiceForm() {
    setSvcId(undefined);
    setSvcName("");
    setSvcCategory("Facial");
    setSvcDuration(50);
    setSvcBuffer(10);
    setSvcPriceMajor("35000");
    setSvcDepositType("PERCENTAGE");
    setSvcDepositFixed("");
    setSvcDepositPercent("30");
    setSvcReturnDays("30");
    setSvcRequiresConsent(false);
    setSvcProfs([]);
    setSvcRooms([]);
    setSvcEquips([]);
  }

  const selectedProf = data.professionals.find((p) => p.id === selectedProfId);
  const selectedEquip = data.equipments.find((e) => e.id === selectedEquipId);

  const tabs: Array<{ key: TabKey; label: string; count: number; icon: React.ReactNode }> = [
    {
      key: "services",
      label: "Servicios",
      count: data.services.length,
      icon: <Sparkles className="h-4 w-4" />,
    },
    {
      key: "professionals",
      label: "Profesionales",
      count: data.professionals.length,
      icon: <Users className="h-4 w-4" />,
    },
    {
      key: "rooms",
      label: "Cabinas",
      count: data.rooms.length,
      icon: <DoorOpen className="h-4 w-4" />,
    },
    {
      key: "equipments",
      label: "Equipos",
      count: data.equipments.length,
      icon: <Cpu className="h-4 w-4" />,
    },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">
          Catálogo y Recursos
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Configurá tratamientos, señas sugeridas, profesionales, horarios/jornadas,
          cabinas y aparatología.
        </p>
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

      <div className="flex flex-wrap gap-2 border-b border-border pb-3">
        {tabs.map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => {
              setActiveTab(tab.key);
              setFeedback(null);
            }}
            className={cn(
              "inline-flex cursor-pointer items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors",
              activeTab === tab.key
                ? "bg-primary text-primary-foreground"
                : "bg-card text-muted-foreground hover:bg-secondary hover:text-foreground"
            )}
          >
            {tab.icon}
            <span>{tab.label}</span>
            <span className="rounded-full bg-black/10 px-1.5 py-0.5 text-[11px]">
              {tab.count}
            </span>
          </button>
        ))}
      </div>

      {/* TAB 1: SERVICES */}
      {activeTab === "services" ? (
        <div className="grid gap-6 lg:grid-cols-5">
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>
                {svcId ? "Editar servicio" : "Nuevo servicio"}
              </CardTitle>
              <CardDescription>
                Precios en {currency}, buffer de limpieza y compatibilidad de recursos.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3.5">
              <div className="space-y-1">
                <Label htmlFor="svc-name">Nombre</Label>
                <Input
                  id="svc-name"
                  value={svcName}
                  onChange={(e) => setSvcName(e.target.value)}
                  placeholder="Limpieza facial profunda"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label htmlFor="svc-cat">Categoría</Label>
                  <Input
                    id="svc-cat"
                    value={svcCategory}
                    onChange={(e) => setSvcCategory(e.target.value)}
                    placeholder="Facial"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="svc-price">Precio ({currency})</Label>
                  <Input
                    id="svc-price"
                    value={svcPriceMajor}
                    onChange={(e) => setSvcPriceMajor(e.target.value)}
                    placeholder="35000"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div className="space-y-1">
                  <Label htmlFor="svc-dur">Duración (min)</Label>
                  <Input
                    id="svc-dur"
                    type="number"
                    min={5}
                    value={svcDuration}
                    onChange={(e) => setSvcDuration(Number(e.target.value))}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="svc-buf">Buffer (min)</Label>
                  <Input
                    id="svc-buf"
                    type="number"
                    min={0}
                    value={svcBuffer}
                    onChange={(e) => setSvcBuffer(Number(e.target.value))}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="svc-ret">Retorno (días)</Label>
                  <Input
                    id="svc-ret"
                    type="number"
                    min={1}
                    value={svcReturnDays}
                    onChange={(e) => setSvcReturnDays(e.target.value)}
                    placeholder="30"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label htmlFor="svc-dep-type">Tipo de seña</Label>
                  <select
                    id="svc-dep-type"
                    value={svcDepositType}
                    onChange={(e) =>
                      setSvcDepositType(
                        e.target.value as "NONE" | "FIXED" | "PERCENTAGE"
                      )
                    }
                    className="h-10 w-full rounded-md border border-input bg-card px-3 text-sm"
                  >
                    <option value="NONE">Sin seña</option>
                    <option value="FIXED">Monto fijo</option>
                    <option value="PERCENTAGE">Porcentaje (%)</option>
                  </select>
                </div>

                {svcDepositType === "FIXED" ? (
                  <div className="space-y-1">
                    <Label htmlFor="svc-dep-fixed">Seña ({currency})</Label>
                    <Input
                      id="svc-dep-fixed"
                      value={svcDepositFixed}
                      onChange={(e) => setSvcDepositFixed(e.target.value)}
                      placeholder="10000"
                    />
                  </div>
                ) : svcDepositType === "PERCENTAGE" ? (
                  <div className="space-y-1">
                    <Label htmlFor="svc-dep-pct">Seña (%)</Label>
                    <Input
                      id="svc-dep-pct"
                      type="number"
                      min={1}
                      max={100}
                      value={svcDepositPercent}
                      onChange={(e) => setSvcDepositPercent(e.target.value)}
                    />
                  </div>
                ) : null}
              </div>

              <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground">
                <input
                  type="checkbox"
                  checked={svcRequiresConsent}
                  onChange={(e) => setSvcRequiresConsent(e.target.checked)}
                  className="accent-primary"
                />
                <span>Requiere consentimiento informado</span>
              </label>

              <div className="space-y-1.5 border-t border-border pt-3">
                <p className="text-xs font-semibold text-muted-foreground">
                  Profesionales habilitadas
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {data.professionals.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => toggleInList(p.id, svcProfs, setSvcProfs)}
                      className={cn(
                        "cursor-pointer rounded-md border px-2.5 py-1 text-xs transition-colors",
                        svcProfs.includes(p.id)
                          ? "border-primary bg-accent text-accent-foreground font-medium"
                          : "border-border bg-background text-muted-foreground"
                      )}
                    >
                      {p.name}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-muted-foreground">
                  Cabinas compatibles (vacío = cualquiera)
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {data.rooms.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => toggleInList(r.id, svcRooms, setSvcRooms)}
                      className={cn(
                        "cursor-pointer rounded-md border px-2.5 py-1 text-xs transition-colors",
                        svcRooms.includes(r.id)
                          ? "border-primary bg-accent text-accent-foreground font-medium"
                          : "border-border bg-background text-muted-foreground"
                      )}
                    >
                      {r.name}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-muted-foreground">
                  Equipos requeridos
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {data.equipments.map((eq) => (
                    <button
                      key={eq.id}
                      type="button"
                      onClick={() =>
                        toggleInList(eq.id, svcEquips, setSvcEquips)
                      }
                      className={cn(
                        "cursor-pointer rounded-md border px-2.5 py-1 text-xs transition-colors",
                        svcEquips.includes(eq.id)
                          ? "border-primary bg-accent text-accent-foreground font-medium"
                          : "border-border bg-background text-muted-foreground"
                      )}
                    >
                      {eq.name}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex gap-2 pt-2">
                <Button
                  type="button"
                  disabled={isPending}
                  className="flex-1"
                  onClick={() => {
                    startTransition(async () => {
                      const res = await saveServiceAction(tenantSlug, {
                        id: svcId,
                        name: svcName,
                        category: svcCategory,
                        durationMin: svcDuration,
                        bufferAfterMin: svcBuffer,
                        priceMajor: svcPriceMajor,
                        depositType: svcDepositType,
                        depositFixedMajor: svcDepositFixed,
                        depositPercent: svcDepositPercent
                          ? Number(svcDepositPercent)
                          : null,
                        recommendedReturnDays: svcReturnDays
                          ? Number(svcReturnDays)
                          : null,
                        requiresConsent: svcRequiresConsent,
                        isActive: true,
                        professionalIds: svcProfs,
                        roomIds: svcRooms,
                        equipmentIds: svcEquips,
                      });
                      notify(res);
                      if (res.ok) resetServiceForm();
                    });
                  }}
                >
                  <Plus className="h-4 w-4" />
                  {svcId ? "Guardar cambios" : "Crear servicio"}
                </Button>
                {svcId ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={resetServiceForm}
                  >
                    Cancelar
                  </Button>
                ) : null}
              </div>
            </CardContent>
          </Card>

          <div className="space-y-3 lg:col-span-3">
            {data.services.map((svc) => (
              <Card key={svc.id}>
                <CardContent className="flex flex-col justify-between gap-3 p-4 sm:flex-row sm:items-center">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-foreground">
                        {svc.name}
                      </span>
                      <Badge variant="secondary">{svc.category}</Badge>
                      {svc.requiresConsent ? (
                        <Badge variant="warning">Consentimiento</Badge>
                      ) : null}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {svc.durationMin} min
                      {svc.bufferAfterMin > 0
                        ? ` + ${svc.bufferAfterMin} min buffer`
                        : ""}{" "}
                      · Precio:{" "}
                      <strong className="text-foreground">
                        {formatCents(svc.priceCents, currency)}
                      </strong>{" "}
                      · Seña sugerida:{" "}
                      <strong className="text-foreground">
                        {svc.suggestedDepositCents > 0
                          ? formatCents(svc.suggestedDepositCents, currency)
                          : "Sin seña"}
                      </strong>
                    </p>
                    <div className="flex flex-wrap gap-1 pt-1 text-[11px] text-muted-foreground">
                      <span>
                        Prof.: {svc.professionalIds.length || "Todas"}
                      </span>
                      <span>·</span>
                      <span>
                        Cabinas: {svc.roomIds.length || "Cualquiera"}
                      </span>
                      <span>·</span>
                      <span>Equipos: {svc.equipmentIds.length}</span>
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => loadServiceForEdit(svc)}
                  >
                    Editar
                  </Button>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      ) : null}

      {/* TAB 2: PROFESSIONALS */}
      {activeTab === "professionals" ? (
        <div className="grid gap-6 lg:grid-cols-5">
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>Nueva profesional</CardTitle>
              <CardDescription>
                Staff fija (con horario semanal) o Externa (solo jornadas por fecha).
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="space-y-1">
                <Label htmlFor="prof-name">Nombre</Label>
                <Input
                  id="prof-name"
                  value={profName}
                  onChange={(e) => setProfName(e.target.value)}
                  placeholder="Ej. Dra. Camila"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label htmlFor="prof-type">Tipo</Label>
                  <select
                    id="prof-type"
                    value={profType}
                    onChange={(e) =>
                      setProfType(e.target.value as "STAFF" | "EXTERNAL")
                    }
                    className="h-10 w-full rounded-md border border-input bg-card px-3 text-sm"
                  >
                    <option value="STAFF">STAFF (planta)</option>
                    <option value="EXTERNAL">EXTERNAL (jornadas)</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="prof-color">Color agenda</Label>
                  <Input
                    id="prof-color"
                    type="color"
                    value={profColor}
                    onChange={(e) => setProfColor(e.target.value)}
                    className="h-10 p-1"
                  />
                </div>
              </div>
              <div className="space-y-1">
                <Label htmlFor="prof-phone">Teléfono (opcional)</Label>
                <Input
                  id="prof-phone"
                  value={profPhone}
                  onChange={(e) => setProfPhone(e.target.value)}
                  placeholder="+54 9 11..."
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="prof-user">
                  Vincular a usuario con login (opcional)
                </Label>
                <select
                  id="prof-user"
                  value={profUserId}
                  onChange={(e) => setProfUserId(e.target.value)}
                  className="h-10 w-full rounded-md border border-input bg-card px-3 text-sm"
                >
                  <option value="">Sin login (ej. externa)</option>
                  {data.members.map((m) => (
                    <option key={m.userId} value={m.userId}>
                      {m.name} ({m.role})
                    </option>
                  ))}
                </select>
              </div>
              <Button
                type="button"
                disabled={isPending}
                className="w-full"
                onClick={() => {
                  startTransition(async () => {
                    const res = await saveProfessionalAction(tenantSlug, {
                      name: profName,
                      phone: profPhone || null,
                      colorHex: profColor,
                      type: profType,
                      userId: profUserId || null,
                      isActive: true,
                    });
                    notify(res);
                    if (res.ok) {
                      setProfName("");
                      setProfPhone("");
                      setProfUserId("");
                    }
                  });
                }}
              >
                <Plus className="h-4 w-4" />
                Agregar profesional
              </Button>
            </CardContent>
          </Card>

          <div className="space-y-4 lg:col-span-3">
            <div className="flex flex-wrap gap-2">
              {data.professionals.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setSelectedProfId(p.id)}
                  className={cn(
                    "inline-flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-sm transition-colors",
                    selectedProfId === p.id
                      ? "border-primary bg-accent font-medium text-accent-foreground"
                      : "border-border bg-card text-foreground"
                  )}
                >
                  <span
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: p.colorHex }}
                  />
                  <span>{p.name}</span>
                  <Badge variant="outline" className="text-[10px]">
                    {p.type}
                  </Badge>
                </button>
              ))}
            </div>

            {selectedProf ? (
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <CalendarClock className="h-4 w-4 text-primary" />
                    Disponibilidad de {selectedProf.name}
                  </CardTitle>
                  <CardDescription>
                    {selectedProf.type === "EXTERNAL"
                      ? "Profesional externa: habilitada únicamente en fechas de jornada (overrides positivos)."
                      : "Profesional staff: usa franjas semanales (soporta mañana y tarde) + excepciones por fecha."}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-5">
                  <div className="space-y-2">
                    <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      Horario semanal habitual
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {selectedProf.schedules.length === 0 ? (
                        <span className="text-xs text-muted-foreground">
                          Sin franjas semanales cargadas.
                        </span>
                      ) : (
                        selectedProf.schedules.map((s) => (
                          <Badge
                            key={s.id}
                            variant="secondary"
                            className="gap-1.5 py-1 font-mono text-xs"
                          >
                            {DAY_LABELS[s.dayOfWeek]} {s.startTime}–{s.endTime}
                            <button
                              type="button"
                              aria-label="Quitar franja"
                              className="cursor-pointer text-muted-foreground hover:text-destructive"
                              onClick={() => {
                                startTransition(async () => {
                                  const remaining = selectedProf.schedules
                                    .filter((x) => x.id !== s.id)
                                    .map((x) => ({
                                      dayOfWeek: x.dayOfWeek,
                                      startTime: x.startTime,
                                      endTime: x.endTime,
                                    }));
                                  const res =
                                    await saveProfessionalSchedulesAction(
                                      tenantSlug,
                                      {
                                        professionalId: selectedProf.id,
                                        slots: remaining,
                                      }
                                    );
                                  notify(res);
                                });
                              }}
                            >
                              ×
                            </button>
                          </Badge>
                        ))
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-2 pt-2 sm:grid-cols-4">
                      <select
                        value={schedDay}
                        onChange={(e) => setSchedDay(Number(e.target.value))}
                        className="h-9 rounded-md border border-input bg-card px-2 text-xs"
                      >
                        {DAY_LABELS.map((label, idx) => (
                          <option key={label} value={idx}>
                            {label}
                          </option>
                        ))}
                      </select>
                      <Input
                        type="time"
                        value={schedStart}
                        onChange={(e) => setSchedStart(e.target.value)}
                        className="h-9 text-xs"
                      />
                      <Input
                        type="time"
                        value={schedEnd}
                        onChange={(e) => setSchedEnd(e.target.value)}
                        className="h-9 text-xs"
                      />
                      <Button
                        type="button"
                        size="sm"
                        disabled={isPending}
                        onClick={() => {
                          startTransition(async () => {
                            const nextSlots = [
                              ...selectedProf.schedules.map((s) => ({
                                dayOfWeek: s.dayOfWeek,
                                startTime: s.startTime,
                                endTime: s.endTime,
                              })),
                              {
                                dayOfWeek: schedDay,
                                startTime: schedStart,
                                endTime: schedEnd,
                              },
                            ];
                            const res = await saveProfessionalSchedulesAction(
                              tenantSlug,
                              {
                                professionalId: selectedProf.id,
                                slots: nextSlots,
                              }
                            );
                            notify(res);
                          });
                        }}
                      >
                        + Franja
                      </Button>
                    </div>
                  </div>

                  <div className="space-y-2 border-t border-border pt-4">
                    <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      Jornadas puntuales y bloqueos por fecha
                    </p>
                    <div className="space-y-1.5">
                      {selectedProf.dateOverrides.map((ov) => (
                        <div
                          key={ov.id}
                          className="flex items-center justify-between rounded-md border border-border bg-background px-3 py-1.5 text-xs"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono font-medium">
                              {ov.date}
                            </span>
                            <Badge
                              variant={ov.isAvailable ? "accent" : "destructive"}
                            >
                              {ov.isAvailable ? "Jornada habilitada" : "Bloqueo"}
                            </Badge>
                            <span>
                              {ov.startTime && ov.endTime
                                ? `${ov.startTime}–${ov.endTime}`
                                : "Todo el día"}
                            </span>
                            {ov.reason ? (
                              <span className="text-muted-foreground">
                                · {ov.reason}
                              </span>
                            ) : null}
                          </div>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              startTransition(async () => {
                                const res =
                                  await deleteProfessionalOverrideAction(
                                    tenantSlug,
                                    ov.id
                                  );
                                notify(res);
                              });
                            }}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      ))}
                    </div>

                    <div className="grid grid-cols-2 gap-2 pt-2 sm:grid-cols-5">
                      <Input
                        type="date"
                        value={ovDate}
                        onChange={(e) => setOvDate(e.target.value)}
                        className="h-9 text-xs"
                      />
                      <select
                        value={ovAvailable ? "true" : "false"}
                        onChange={(e) =>
                          setOvAvailable(e.target.value === "true")
                        }
                        className="h-9 rounded-md border border-input bg-card px-2 text-xs"
                      >
                        <option value="true">Habilitar jornada</option>
                        <option value="false">Bloquear</option>
                      </select>
                      <Input
                        type="time"
                        value={ovStart}
                        onChange={(e) => setOvStart(e.target.value)}
                        className="h-9 text-xs"
                      />
                      <Input
                        type="time"
                        value={ovEnd}
                        onChange={(e) => setOvEnd(e.target.value)}
                        className="h-9 text-xs"
                      />
                      <Button
                        type="button"
                        size="sm"
                        disabled={isPending || !ovDate}
                        onClick={() => {
                          startTransition(async () => {
                            const res = await addProfessionalOverrideAction(
                              tenantSlug,
                              {
                                professionalId: selectedProf.id,
                                date: ovDate,
                                isAvailable: ovAvailable,
                                startTime: ovStart || null,
                                endTime: ovEnd || null,
                                reason: ovReason || null,
                              }
                            );
                            notify(res);
                            if (res.ok) {
                              setOvReason("");
                            }
                          });
                        }}
                      >
                        Agregar
                      </Button>
                    </div>
                    <Input
                      value={ovReason}
                      onChange={(e) => setOvReason(e.target.value)}
                      placeholder="Motivo opcional (ej. Jornada Láser / Licencia)"
                      className="h-9 text-xs"
                    />
                  </div>
                </CardContent>
              </Card>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* TAB 3: ROOMS */}
      {activeTab === "rooms" ? (
        <div className="grid gap-6 lg:grid-cols-5">
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>Nueva cabina / box</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="space-y-1">
                <Label htmlFor="room-name">Nombre</Label>
                <Input
                  id="room-name"
                  value={roomName}
                  onChange={(e) => setRoomName(e.target.value)}
                  placeholder="Cabina 4 (Corporal)"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="room-cat">Categoría</Label>
                <Input
                  id="room-cat"
                  value={roomCategory}
                  onChange={(e) => setRoomCategory(e.target.value)}
                  placeholder="FACIAL_CORPORAL"
                />
              </div>
              <Button
                type="button"
                className="w-full"
                disabled={isPending}
                onClick={() => {
                  startTransition(async () => {
                    const res = await saveRoomAction(tenantSlug, {
                      name: roomName,
                      category: roomCategory,
                      isActive: true,
                    });
                    notify(res);
                    if (res.ok) setRoomName("");
                  });
                }}
              >
                <Plus className="h-4 w-4" />
                Agregar cabina
              </Button>
            </CardContent>
          </Card>

          <div className="grid gap-3 sm:grid-cols-2 lg:col-span-3">
            {data.rooms.map((room) => (
              <Card key={room.id}>
                <CardContent className="flex items-center justify-between p-4">
                  <div>
                    <p className="font-semibold text-foreground">{room.name}</p>
                    <p className="font-mono text-xs text-muted-foreground">
                      {room.category}
                    </p>
                  </div>
                  <Badge variant={room.isActive ? "accent" : "destructive"}>
                    {room.isActive ? "Activa" : "Inactiva"}
                  </Badge>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      ) : null}

      {/* TAB 4: EQUIPMENTS */}
      {activeTab === "equipments" ? (
        <div className="grid gap-6 lg:grid-cols-5">
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>Nuevo equipo / aparatología</CardTitle>
              <CardDescription>
                Propio (disponible siempre salvo mantenimiento) o Alquilado (solo
                en fechas de jornada).
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="space-y-1">
                <Label htmlFor="eq-name">Nombre</Label>
                <Input
                  id="eq-name"
                  value={equipName}
                  onChange={(e) => setEquipName(e.target.value)}
                  placeholder="Ej. Cryolipólisis"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="eq-type">Propiedad</Label>
                <select
                  id="eq-type"
                  value={equipType}
                  onChange={(e) =>
                    setEquipType(e.target.value as "OWNED" | "RENTED_EVENT")
                  }
                  className="h-10 w-full rounded-md border border-input bg-card px-3 text-sm"
                >
                  <option value="OWNED">OWNED (Propio)</option>
                  <option value="RENTED_EVENT">
                    RENTED_EVENT (Alquilado por jornada)
                  </option>
                </select>
              </div>
              <Button
                type="button"
                className="w-full"
                disabled={isPending}
                onClick={() => {
                  startTransition(async () => {
                    const res = await saveEquipmentAction(tenantSlug, {
                      name: equipName,
                      ownershipType: equipType,
                      isActive: true,
                    });
                    notify(res);
                    if (res.ok) setEquipName("");
                  });
                }}
              >
                <Plus className="h-4 w-4" />
                Agregar equipo
              </Button>
            </CardContent>
          </Card>

          <div className="space-y-4 lg:col-span-3">
            <div className="flex flex-wrap gap-2">
              {data.equipments.map((eq) => (
                <button
                  key={eq.id}
                  type="button"
                  onClick={() => setSelectedEquipId(eq.id)}
                  className={cn(
                    "inline-flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-sm",
                    selectedEquipId === eq.id
                      ? "border-primary bg-accent font-medium text-accent-foreground"
                      : "border-border bg-card text-foreground"
                  )}
                >
                  <span>{eq.name}</span>
                  <Badge
                    variant={
                      eq.ownershipType === "OWNED" ? "secondary" : "warning"
                    }
                    className="text-[10px]"
                  >
                    {eq.ownershipType === "OWNED" ? "Propio" : "Alquilado"}
                  </Badge>
                </button>
              ))}
            </div>

            {selectedEquip ? (
              <Card>
                <CardHeader>
                  <CardTitle>Jornadas / mantenimiento: {selectedEquip.name}</CardTitle>
                  <CardDescription>
                    {selectedEquip.ownershipType === "RENTED_EVENT"
                      ? "Solo disponible en fechas habilitadas."
                      : "Disponible siempre salvo bloqueos de mantenimiento."}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  {selectedEquip.dateOverrides.map((ov) => (
                    <div
                      key={ov.id}
                      className="flex items-center justify-between rounded-md border border-border bg-background px-3 py-1.5 text-xs"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-medium">{ov.date}</span>
                        <Badge
                          variant={ov.isAvailable ? "accent" : "destructive"}
                        >
                          {ov.isAvailable ? "Jornada activa" : "Mantenimiento"}
                        </Badge>
                        <span>
                          {ov.startTime && ov.endTime
                            ? `${ov.startTime}–${ov.endTime}`
                            : "Todo el día"}
                        </span>
                        {ov.reason ? (
                          <span className="text-muted-foreground">
                            · {ov.reason}
                          </span>
                        ) : null}
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          startTransition(async () => {
                            const res = await deleteEquipmentOverrideAction(
                              tenantSlug,
                              ov.id
                            );
                            notify(res);
                          });
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  ))}

                  <div className="grid grid-cols-2 gap-2 pt-2 sm:grid-cols-5">
                    <Input
                      type="date"
                      value={eqOvDate}
                      onChange={(e) => setEqOvDate(e.target.value)}
                      className="h-9 text-xs"
                    />
                    <select
                      value={eqOvAvailable ? "true" : "false"}
                      onChange={(e) =>
                        setEqOvAvailable(e.target.value === "true")
                      }
                      className="h-9 rounded-md border border-input bg-card px-2 text-xs"
                    >
                      <option value="true">Habilitar jornada</option>
                      <option value="false">Mantenimiento</option>
                    </select>
                    <Input
                      type="time"
                      value={eqOvStart}
                      onChange={(e) => setEqOvStart(e.target.value)}
                      className="h-9 text-xs"
                    />
                    <Input
                      type="time"
                      value={eqOvEnd}
                      onChange={(e) => setEqOvEnd(e.target.value)}
                      className="h-9 text-xs"
                    />
                    <Button
                      type="button"
                      size="sm"
                      disabled={isPending || !eqOvDate}
                      onClick={() => {
                        startTransition(async () => {
                          const res = await addEquipmentOverrideAction(
                            tenantSlug,
                            {
                              equipmentId: selectedEquip.id,
                              date: eqOvDate,
                              isAvailable: eqOvAvailable,
                              startTime: eqOvStart || null,
                              endTime: eqOvEnd || null,
                              reason: eqOvReason || null,
                            }
                          );
                          notify(res);
                          if (res.ok) setEqOvReason("");
                        });
                      }}
                    >
                      Agregar
                    </Button>
                  </div>
                  <Input
                    value={eqOvReason}
                    onChange={(e) => setEqOvReason(e.target.value)}
                    placeholder="Motivo (ej. Alquiler Láser Soprano)"
                    className="h-9 text-xs"
                  />
                </CardContent>
              </Card>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
