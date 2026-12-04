"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import type { Role } from "@prisma/client";
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  ArrowLeft,
  Camera,
  CheckCircle2,
  ClipboardList,
  Columns2,
  ExternalLink,
  FileCheck2,
  FileSignature,
  FileWarning,
  History,
  MessageCircle,
  ShieldAlert,
  Sparkles,
  Tablet,
  Upload,
} from "lucide-react";
import {
  archiveSessionPhotoAction,
  archiveSessionRecordAction,
  confirmHealthReviewAction,
  createClientConsentAction,
  createConsentRequestAction,
  createSessionRecordAction,
  getPreviousSessionAction,
  revokeClientConsentAction,
  saveClinicalProfileAction,
  updateClinicalPolicyAction,
  uploadSessionPhotoAction,
} from "@/app/t/[slug]/clients/[clientId]/clinical/actions";
import {
  CONSENT_CATEGORIES,
  CRITICAL_CLINICAL_FLAGS,
  FITZPATRICK_TYPES,
  MACHINE_PARAM_PRESETS,
  SKIN_TYPES,
} from "@/modules/clinical-records/constants";
import type {
  getClientClinicalDossier,
  getLastSessionRecordForService,
} from "@/modules/clinical-records/service";
import { formatDateTimeInTenantTz } from "@/shared/lib/date";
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
import { Switch } from "@/shared/ui/switch";

type DossierData = Awaited<ReturnType<typeof getClientClinicalDossier>>;
type PreviousSession = Awaited<ReturnType<typeof getLastSessionRecordForService>>;

type ClinicalTab = "profile" | "sessions" | "photos" | "consents";

const PHOTO_KIND_LABELS = {
  BEFORE: "Antes",
  AFTER: "Después",
  PROGRESS: "Evolución",
} as const;

export function ClinicalDossierWorkspace({
  tenantSlug,
  timezone,
  role,
  todayDateKey,
  dossier,
  initialAppointmentItemId,
  initialServiceId,
  initialPreviousSession,
}: {
  tenantSlug: string;
  timezone: string;
  role: Role;
  todayDateKey: string;
  dossier: DossierData;
  initialAppointmentItemId?: string | null;
  initialServiceId?: string | null;
  initialPreviousSession?: PreviousSession;
}) {
  const [activeTab, setActiveTab] = useState<ClinicalTab>(
    initialAppointmentItemId ? "sessions" : "profile"
  );
  const [isPending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<{
    type: "ok" | "error";
    text: string;
  } | null>(null);

  // Profile form state
  const [skinType, setSkinType] = useState(dossier.profile.skinType ?? "");
  const [fitzpatrickType, setFitzpatrickType] = useState(
    dossier.profile.fitzpatrickType ?? ""
  );
  const [generalNotes, setGeneralNotes] = useState(
    dossier.profile.generalNotes ?? ""
  );
  const [flagsState, setFlagsState] = useState<
    Record<string, { enabled: boolean; detail: string }>
  >(() => {
    const init: Record<string, { enabled: boolean; detail: string }> = {};
    for (const flag of CRITICAL_CLINICAL_FLAGS) {
      init[flag.key] = {
        enabled: dossier.profile[flag.key],
        detail: dossier.profile[flag.detailKey] ?? "",
      };
    }
    return init;
  });

  // Clinical Policy (OWNER/RECEPTIONIST)
  const [healthReviewMaxMonths, setHealthReviewMaxMonths] = useState(
    dossier.policy.healthReviewMaxMonths
  );
  const [defaultConsentValidityMonths, setDefaultConsentValidityMonths] =
    useState(dossier.policy.defaultConsentValidityMonths);

  // Session Record form state
  const [sessionServiceId, setSessionServiceId] = useState(
    initialServiceId ?? dossier.services[0]?.id ?? ""
  );
  const [sessionProfId, setSessionProfId] = useState(
    dossier.professionals[0]?.id ?? ""
  );
  const [productsUsed, setProductsUsed] = useState("");
  const [evolutionNotes, setEvolutionNotes] = useState("");
  const [machinePreset, setMachinePreset] = useState("CUSTOM");
  const [machineParams, setMachineParams] = useState<Record<string, string>>({
    equipmentName: "",
    zone: "",
    notes: "",
  });
  const [previousSession, setPreviousSession] = useState<PreviousSession>(
    initialPreviousSession ?? null
  );

  // Photo comparator state
  const [compareLeftId, setCompareLeftId] = useState<string>(
    dossier.photos.find((p) => p.kind === "BEFORE")?.id ??
      dossier.photos[0]?.id ??
      ""
  );
  const [compareRightId, setCompareRightId] = useState<string>(
    dossier.photos.find((p) => p.kind === "AFTER")?.id ??
      dossier.photos[1]?.id ??
      dossier.photos[0]?.id ??
      ""
  );
  const [useCameraCapture, setUseCameraCapture] = useState(true);
  const [selectedConsentTemplateId, setSelectedConsentTemplateId] = useState(
    dossier.consentTemplates[0]?.id ?? ""
  );
  const [generatedConsentLink, setGeneratedConsentLink] = useState<{
    publicPath: string;
    fullUrl: string;
    whatsappUrl: string | null;
    templateTitle: string;
  } | null>(null);

  const isOwner = role === "OWNER";
  const backHref =
    role === "PROFESSIONAL"
      ? `/t/${tenantSlug}/mi-agenda`
      : `/t/${tenantSlug}/clients`;

  function notify(res: { ok: boolean; message?: string; error?: string }) {
    setFeedback(
      res.ok
        ? { type: "ok", text: res.message ?? "Guardado." }
        : { type: "error", text: res.error ?? "Error en la operación." }
    );
  }

  function handleSelectServiceForSession(nextServiceId: string) {
    setSessionServiceId(nextServiceId);
    if (!nextServiceId) {
      setPreviousSession(null);
      return;
    }
    startTransition(async () => {
      const res = await getPreviousSessionAction(
        tenantSlug,
        dossier.client.id,
        nextServiceId
      );
      if (res.ok) {
        setPreviousSession(res.data ?? null);
      }
    });
  }

  function applyPreset(presetId: string) {
    setMachinePreset(presetId);
    const found = MACHINE_PARAM_PRESETS.find((p) => p.id === presetId);
    if (found) {
      setMachineParams({ ...found.defaults });
    }
  }

  const leftPhoto = dossier.photos.find((p) => p.id === compareLeftId) ?? null;
  const rightPhoto =
    dossier.photos.find((p) => p.id === compareRightId) ?? null;

  const tabs: Array<{
    key: ClinicalTab;
    label: string;
    count?: number;
    icon: React.ReactNode;
  }> = [
    {
      key: "profile",
      label: "Alertas y Salud",
      count: dossier.activeCriticalFlags.length,
      icon: <ShieldAlert className="h-4 w-4" />,
    },
    {
      key: "sessions",
      label: "Evoluciones",
      count: dossier.sessions.length,
      icon: <ClipboardList className="h-4 w-4" />,
    },
    {
      key: "photos",
      label: "Fotos Antes / Después",
      count: dossier.photos.length,
      icon: <Camera className="h-4 w-4" />,
    },
    {
      key: "consents",
      label: "Consentimientos",
      count: dossier.consents.length,
      icon: <FileCheck2 className="h-4 w-4" />,
    },
  ];

  return (
    <div className="space-y-5">
      {/* Top nav + Client heading */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Button asChild variant="ghost" size="sm" className="-ml-2.5">
            <Link href={backHref}>
              <ArrowLeft className="h-4 w-4" />
              {role === "PROFESSIONAL"
                ? "Volver a Mi Agenda"
                : "Volver a Clientes"}
            </Link>
          </Button>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-foreground">
            Ficha Clínica · {dossier.client.fullName}
          </h1>
          <p className="text-xs text-muted-foreground">
            {dossier.client.birthDate
              ? `Nacimiento: ${dossier.client.birthDate}`
              : "Sin fecha de nacimiento"}
            {"phone" in dossier.client && dossier.client.phone
              ? ` · Tel: ${dossier.client.phone}`
              : " · Contacto protegido (modo cabina)"}
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {dossier.profile.skinType ? (
            <Badge variant="secondary">Biotipo: {dossier.profile.skinType}</Badge>
          ) : null}
          {dossier.profile.fitzpatrickType ? (
            <Badge variant="outline">
              Fitzpatrick {dossier.profile.fitzpatrickType}
            </Badge>
          ) : null}
        </div>
      </div>

      {/* CABECERA FIJA DE SEGURIDAD */}
      <div className="sticky top-14 z-20 space-y-2.5 lg:top-2">
        {/* 1. Banner Rojo: 6 Banderas Críticas */}
        {dossier.activeCriticalFlags.length > 0 ? (
          <div
            role="alert"
            data-testid="clinical-red-banner"
            className="rounded-xl border-2 border-red-400 bg-red-50 p-4 text-red-950 shadow-sm"
          >
            <div className="flex items-start gap-2.5">
              <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-red-700" />
              <div className="space-y-1.5">
                <p className="text-sm font-bold text-red-900">
                  ALERTAS CLÍNICAS CRÍTICAS ({dossier.activeCriticalFlags.length})
                </p>
                <ul className="space-y-1 text-xs sm:text-sm">
                  {dossier.activeCriticalFlags.map((flag) => (
                    <li key={flag.key}>
                      <strong>{flag.label}:</strong> {flag.detail}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        ) : null}

        {/* 2. Banner Amarillo: Revalidación de salud vencida */}
        {dossier.needsHealthReview ? (
          <div
            role="status"
            data-testid="clinical-review-banner"
            className="flex flex-col justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-amber-950 shadow-xs sm:flex-row sm:items-center"
          >
            <div className="flex items-start gap-2.5 text-xs sm:text-sm">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <div>
                <p className="font-semibold">
                  Ficha de salud sin revalidar (política:{" "}
                  {dossier.policy.healthReviewMaxMonths} meses)
                </p>
                <p className="text-xs text-amber-900/80">
                  {dossier.profile.lastHealthReviewAtIso
                    ? `Última revisión: ${formatDateTimeInTenantTz(dossier.profile.lastHealthReviewAtIso, timezone)}`
                    : "Nunca confirmada todavía."}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                disabled={isPending}
                onClick={() => {
                  startTransition(async () => {
                    const res = await confirmHealthReviewAction(
                      tenantSlug,
                      dossier.client.id
                    );
                    notify(res);
                  });
                }}
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                Confirmar sin cambios hoy
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setActiveTab("profile")}
              >
                Editar alertas
              </Button>
            </div>
          </div>
        ) : null}

        {/* 3. Banner Consentimiento faltante / vencido */}
        {!dossier.hasActiveConsent ? (
          <div
            role="status"
            data-testid="clinical-consent-banner"
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-orange-200 bg-orange-50/90 px-4 py-2.5 text-xs text-orange-950"
          >
            <div className="flex items-center gap-2">
              <FileWarning className="h-4 w-4 shrink-0 text-orange-700" />
              <span>
                <strong>Sin consentimiento informado vigente.</strong> Si el
                tratamiento lo requiere, subí la foto/PDF firmado antes de
                comenzar.
              </span>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setActiveTab("consents")}
            >
              Cargar consentimiento
            </Button>
          </div>
        ) : null}
      </div>

      {/* Feedback */}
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

      {/* 4 Tabs */}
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
            {tab.count !== undefined ? (
              <span className="rounded-full bg-black/15 px-1.5 py-0.5 text-[11px]">
                {tab.count}
              </span>
            ) : null}
          </button>
        ))}
      </div>

      {/* TAB 1: ALERTAS Y FICHA DE SALUD */}
      {activeTab === "profile" ? (
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Alertas Críticas y Ficha Estética</CardTitle>
              <CardDescription>
                Al activar cualquiera de las 6 banderas críticas debés cargar un
                detalle breve. Guardar confirma automáticamente la revisión de
                salud de hoy.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label>Biotipo cutáneo</Label>
                  <select
                    value={skinType}
                    onChange={(e) => setSkinType(e.target.value)}
                    className="h-10 w-full rounded-md border border-input bg-card px-3 text-sm"
                  >
                    <option value="">Sin especificar</option>
                    {SKIN_TYPES.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label>Fototipo Fitzpatrick</Label>
                  <select
                    value={fitzpatrickType}
                    onChange={(e) => setFitzpatrickType(e.target.value)}
                    className="h-10 w-full rounded-md border border-input bg-card px-3 text-sm"
                  >
                    <option value="">Sin especificar</option>
                    {FITZPATRICK_TYPES.map((ft) => (
                      <option key={ft} value={ft}>
                        Tipo {ft}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-red-800">
                  Las 6 banderas críticas de seguridad
                </p>
                {CRITICAL_CLINICAL_FLAGS.map((flag) => {
                  const st = flagsState[flag.key] ?? {
                    enabled: false,
                    detail: "",
                  };
                  return (
                    <div
                      key={flag.key}
                      className={cn(
                        "rounded-xl border p-3.5 transition-colors",
                        st.enabled
                          ? "border-red-300 bg-red-50/50"
                          : "border-border bg-background"
                      )}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p className="text-sm font-semibold text-foreground">
                            {flag.label}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {flag.hint}
                          </p>
                        </div>
                        <Switch
                          checked={st.enabled}
                          onCheckedChange={(checked) =>
                            setFlagsState((prev) => ({
                              ...prev,
                              [flag.key]: {
                                enabled: checked,
                                detail: prev[flag.key]?.detail ?? "",
                              },
                            }))
                          }
                        />
                      </div>

                      {st.enabled ? (
                        <div className="mt-2.5">
                          <Input
                            value={st.detail}
                            onChange={(e) =>
                              setFlagsState((prev) => ({
                                ...prev,
                                [flag.key]: {
                                  enabled: true,
                                  detail: e.target.value,
                                },
                              }))
                            }
                            placeholder={`Detalle obligatorio para ${flag.shortLabel}...`}
                            className="border-red-300 bg-white text-sm"
                          />
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>

              <div className="space-y-1">
                <Label>Notas clínicas generales</Label>
                <textarea
                  rows={3}
                  value={generalNotes}
                  onChange={(e) => setGeneralNotes(e.target.value)}
                  placeholder="Antecedentes estéticos, rutina domiciliaria, preferencias de sensibilidad..."
                  className="w-full rounded-md border border-input bg-card px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
                <p className="text-xs text-muted-foreground">
                  {dossier.profile.lastHealthReviewAtIso
                    ? `Última confirmación: ${formatDateTimeInTenantTz(dossier.profile.lastHealthReviewAtIso, timezone)}${dossier.profile.lastHealthReviewByName ? ` por ${dossier.profile.lastHealthReviewByName}` : ""}`
                    : "Aún sin confirmación de ficha de salud."}
                </p>
                <Button
                  type="button"
                  disabled={isPending}
                  onClick={() => {
                    const payload: Record<string, unknown> = {
                      skinType: skinType || null,
                      fitzpatrickType: fitzpatrickType || null,
                      generalNotes: generalNotes || null,
                    };
                    for (const flag of CRITICAL_CLINICAL_FLAGS) {
                      const st = flagsState[flag.key];
                      payload[flag.key] = Boolean(st?.enabled);
                      payload[flag.detailKey] = st?.enabled
                        ? st.detail
                        : null;
                    }
                    startTransition(async () => {
                      const res = await saveClinicalProfileAction(
                        tenantSlug,
                        dossier.client.id,
                        payload
                      );
                      notify(res);
                    });
                  }}
                >
                  Guardar ficha y confirmar hoy
                </Button>
              </div>
            </CardContent>
          </Card>

          {role !== "PROFESSIONAL" ? (
            <Card>
              <CardHeader>
                <CardTitle className="text-sm">
                  Política clínica de la estética
                </CardTitle>
                <CardDescription>
                  Define cada cuántos meses se solicita revalidar la ficha de
                  salud y la vigencia sugerida de consentimientos.
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-wrap items-end gap-3">
                <div className="space-y-1">
                  <Label className="text-xs">Revalidar ficha cada (meses)</Label>
                  <Input
                    type="number"
                    min={1}
                    max={36}
                    value={healthReviewMaxMonths}
                    onChange={(e) =>
                      setHealthReviewMaxMonths(Number(e.target.value))
                    }
                    className="h-9 w-28"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">
                    Vigencia consentimiento (meses)
                  </Label>
                  <Input
                    type="number"
                    min={1}
                    max={60}
                    value={defaultConsentValidityMonths}
                    onChange={(e) =>
                      setDefaultConsentValidityMonths(Number(e.target.value))
                    }
                    className="h-9 w-28"
                  />
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isPending}
                  onClick={() => {
                    startTransition(async () => {
                      const res = await updateClinicalPolicyAction(
                        tenantSlug,
                        dossier.client.id,
                        {
                          healthReviewMaxMonths,
                          defaultConsentValidityMonths,
                        }
                      );
                      notify(res);
                    });
                  }}
                >
                  Guardar política
                </Button>
              </CardContent>
            </Card>
          ) : null}
        </div>
      ) : null}

      {/* TAB 2: EVOLUCIONES POR SESIÓN */}
      {activeTab === "sessions" ? (
        <div className="grid gap-6 lg:grid-cols-5">
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>Registrar evolución de sesión</CardTitle>
              <CardDescription>
                Guardá productos aplicados, parámetros de aparatología y
                respuesta de la piel.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3.5">
              {/* Ayuda de cabina: Sesión anterior del mismo servicio */}
              {previousSession ? (
                <div className="rounded-lg border border-primary/25 bg-accent/50 p-3 text-xs space-y-1">
                  <p className="flex items-center gap-1.5 font-semibold text-accent-foreground">
                    <History className="h-3.5 w-3.5" />
                    Sesión anterior ({previousSession.serviceName}) ·{" "}
                    {formatDateTimeInTenantTz(
                      previousSession.performedAtIso,
                      timezone
                    )}
                  </p>
                  {previousSession.productsUsed ? (
                    <p>
                      <strong>Productos:</strong> {previousSession.productsUsed}
                    </p>
                  ) : null}
                  {previousSession.machineParams ? (
                    <p className="font-mono text-[11px]">
                      <strong>Parámetros:</strong>{" "}
                      {Object.entries(previousSession.machineParams)
                        .filter(([, v]) => String(v).trim() !== "")
                        .map(([k, v]) => `${k}: ${String(v)}`)
                        .join(" · ")}
                    </p>
                  ) : null}
                  {previousSession.evolutionNotes ? (
                    <p className="text-muted-foreground">
                      {previousSession.evolutionNotes}
                    </p>
                  ) : null}
                </div>
              ) : null}

              <div className="space-y-1">
                <Label>Servicio realizado</Label>
                <select
                  value={sessionServiceId}
                  onChange={(e) =>
                    handleSelectServiceForSession(e.target.value)
                  }
                  className="h-10 w-full rounded-md border border-input bg-card px-3 text-sm"
                >
                  <option value="">General / Sin servicio específico</option>
                  {dossier.services.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>

              {role !== "PROFESSIONAL" ? (
                <div className="space-y-1">
                  <Label>Profesional</Label>
                  <select
                    value={sessionProfId}
                    onChange={(e) => setSessionProfId(e.target.value)}
                    className="h-10 w-full rounded-md border border-input bg-card px-3 text-sm"
                  >
                    <option value="">Sin especificar</option>
                    {dossier.professionals.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}

              <div className="space-y-1.5 border-t border-border pt-3">
                <Label className="flex items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5 text-primary" />
                  Preset de aparatología
                </Label>
                <div className="flex flex-wrap gap-1.5">
                  {MACHINE_PARAM_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => applyPreset(preset.id)}
                      className={cn(
                        "cursor-pointer rounded-md border px-2.5 py-1 text-xs",
                        machinePreset === preset.id
                          ? "border-primary bg-accent font-medium text-accent-foreground"
                          : "border-border bg-background text-muted-foreground"
                      )}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-2 pt-1">
                  {Object.entries(machineParams).map(([key, val]) => (
                    <div key={key} className="space-y-0.5">
                      <Label className="font-mono text-[11px] text-muted-foreground">
                        {key}
                      </Label>
                      <Input
                        value={val}
                        onChange={(e) =>
                          setMachineParams((prev) => ({
                            ...prev,
                            [key]: e.target.value,
                          }))
                        }
                        className="h-8 text-xs"
                      />
                    </div>
                  ))}
                </div>
              </div>

              <div className="space-y-1">
                <Label>Productos / activos aplicados</Label>
                <Input
                  value={productsUsed}
                  onChange={(e) => setProductsUsed(e.target.value)}
                  placeholder="Ej. Gel conductor neutro, ácido hialurónico, FPS 50"
                />
              </div>

              <div className="space-y-1">
                <Label>Evolución y respuesta de la piel</Label>
                <textarea
                  rows={3}
                  value={evolutionNotes}
                  onChange={(e) => setEvolutionNotes(e.target.value)}
                  placeholder="Tolerancia, eritema leve esperado, indicaciones domiciliarias..."
                  className="w-full rounded-md border border-input bg-card px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>

              <Button
                type="button"
                className="w-full"
                disabled={isPending}
                onClick={() => {
                  const cleanedParams: Record<string, string> = {};
                  for (const [k, v] of Object.entries(machineParams)) {
                    if (v.trim() !== "") cleanedParams[k] = v.trim();
                  }
                  startTransition(async () => {
                    const res = await createSessionRecordAction(tenantSlug, {
                      clientId: dossier.client.id,
                      appointmentItemId: initialAppointmentItemId ?? null,
                      serviceId: sessionServiceId || null,
                      professionalId:
                        role === "PROFESSIONAL" ? null : sessionProfId || null,
                      productsUsed: productsUsed || null,
                      machineParams:
                        Object.keys(cleanedParams).length > 0
                          ? cleanedParams
                          : null,
                      evolutionNotes: evolutionNotes || null,
                    });
                    notify(res);
                    if (res.ok) {
                      setProductsUsed("");
                      setEvolutionNotes("");
                    }
                  });
                }}
              >
                Guardar evolución
              </Button>
            </CardContent>
          </Card>

          <div className="space-y-3 lg:col-span-3">
            {dossier.sessions.length === 0 ? (
              <Card>
                <CardContent className="p-8 text-center text-sm text-muted-foreground">
                  Todavía no hay evoluciones registradas para esta clienta.
                </CardContent>
              </Card>
            ) : (
              dossier.sessions.map((s) => (
                <Card key={s.id}>
                  <CardContent className="space-y-2 p-4 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-semibold text-primary">
                          {formatDateTimeInTenantTz(s.performedAtIso, timezone)}
                        </span>
                        {s.serviceName ? (
                          <Badge variant="accent">{s.serviceName}</Badge>
                        ) : null}
                        {s.professionalName ? (
                          <span className="text-muted-foreground">
                            · {s.professionalName}
                          </span>
                        ) : null}
                      </div>

                      {isOwner ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={isPending}
                          onClick={() => {
                            const reason = window.prompt(
                              "Motivo de archivado (queda en AuditLog):"
                            );
                            if (!reason) return;
                            startTransition(async () => {
                              const res = await archiveSessionRecordAction(
                                tenantSlug,
                                dossier.client.id,
                                s.id,
                                reason
                              );
                              notify(res);
                            });
                          }}
                        >
                          <Archive className="h-3.5 w-3.5" />
                          Archivar
                        </Button>
                      ) : null}
                    </div>

                    {s.productsUsed ? (
                      <p>
                        <strong>Productos:</strong> {s.productsUsed}
                      </p>
                    ) : null}

                    {s.machineParams &&
                    Object.keys(s.machineParams).length > 0 ? (
                      <div className="flex flex-wrap gap-1.5 rounded-md bg-secondary/60 p-2 font-mono text-[11px]">
                        {Object.entries(s.machineParams).map(([k, v]) => (
                          <span key={k}>
                            <strong>{k}:</strong> {String(v)}
                          </span>
                        ))}
                      </div>
                    ) : null}

                    {s.evolutionNotes ? (
                      <p className="text-sm leading-relaxed text-foreground">
                        {s.evolutionNotes}
                      </p>
                    ) : null}
                  </CardContent>
                </Card>
              ))
            )}
          </div>
        </div>
      ) : null}

      {/* TAB 3: FOTOS ANTES / DESPUÉS */}
      {activeTab === "photos" ? (
        <div className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-5">
            <Card className="lg:col-span-2">
              <CardHeader>
                <CardTitle>Subir foto clínica privada</CardTitle>
                <CardDescription>
                  Almacenamiento privado con URLs firmadas temporales (JPG, PNG,
                  WEBP · máx. 8 MB).
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form
                  action={(fd) => {
                    startTransition(async () => {
                      const res = await uploadSessionPhotoAction(
                        tenantSlug,
                        fd
                      );
                      notify(res);
                    });
                  }}
                  className="space-y-3"
                >
                  <input
                    type="hidden"
                    name="clientId"
                    value={dossier.client.id}
                  />

                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label>Tipo</Label>
                      <select
                        name="kind"
                        defaultValue="BEFORE"
                        className="h-10 w-full rounded-md border border-input bg-card px-3 text-sm"
                      >
                        <option value="BEFORE">Antes</option>
                        <option value="AFTER">Después</option>
                        <option value="PROGRESS">Evolución</option>
                      </select>
                    </div>
                    <div className="space-y-1">
                      <Label>Zona</Label>
                      <Input
                        name="zone"
                        placeholder="Ej. Rostro frente"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <Label>Descripción breve (opcional)</Label>
                    <Input
                      name="caption"
                      placeholder="Ej. Sesión 1 — luz natural"
                    />
                  </div>

                  <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                    <input
                      type="checkbox"
                      checked={useCameraCapture}
                      onChange={(e) => setUseCameraCapture(e.target.checked)}
                      className="accent-primary"
                    />
                    <span>
                      Usar cámara directa en celular/tablet (sin guardar en
                      galería personal)
                    </span>
                  </label>

                  <div className="space-y-1">
                    <Label htmlFor="clinical-photo-input">Archivo / Cámara</Label>
                    <Input
                      id="clinical-photo-input"
                      name="photoFile"
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      capture={useCameraCapture ? "environment" : undefined}
                      required
                    />
                  </div>

                  <Button type="submit" className="w-full" disabled={isPending}>
                    <Upload className="h-4 w-4" />
                    Subir foto privada
                  </Button>
                </form>
              </CardContent>
            </Card>

            {/* Comparador Antes vs Después */}
            <Card className="lg:col-span-3">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Columns2 className="h-4 w-4 text-primary" />
                  Comparador Antes vs. Después
                </CardTitle>
                <CardDescription>
                  Seleccioná 2 fotos para comparar la evolución lado a lado.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {dossier.photos.length < 2 ? (
                  <p className="py-6 text-center text-sm text-muted-foreground">
                    Subí al menos 2 fotos para habilitar la comparación lado a
                    lado.
                  </p>
                ) : (
                  <>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <select
                        value={compareLeftId}
                        onChange={(e) => setCompareLeftId(e.target.value)}
                        className="h-9 rounded-md border border-input bg-card px-2.5 text-xs"
                      >
                        {dossier.photos.map((p) => (
                          <option key={p.id} value={p.id}>
                            [{PHOTO_KIND_LABELS[p.kind]}]{" "}
                            {p.zone ?? "Sin zona"} ·{" "}
                            {formatDateTimeInTenantTz(p.takenAtIso, timezone)}
                          </option>
                        ))}
                      </select>
                      <select
                        value={compareRightId}
                        onChange={(e) => setCompareRightId(e.target.value)}
                        className="h-9 rounded-md border border-input bg-card px-2.5 text-xs"
                      >
                        {dossier.photos.map((p) => (
                          <option key={p.id} value={p.id}>
                            [{PHOTO_KIND_LABELS[p.kind]}]{" "}
                            {p.zone ?? "Sin zona"} ·{" "}
                            {formatDateTimeInTenantTz(p.takenAtIso, timezone)}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      {[leftPhoto, rightPhoto].map((photo, idx) =>
                        photo ? (
                          <div
                            key={`${photo.id}-${idx}`}
                            className="overflow-hidden rounded-xl border border-border bg-background"
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={photo.signedUrl}
                              alt={photo.caption ?? photo.zone ?? "Foto clínica"}
                              className="h-64 w-full object-cover"
                            />
                            <div className="p-2.5 text-xs">
                              <div className="flex items-center justify-between">
                                <Badge variant="accent">
                                  {PHOTO_KIND_LABELS[photo.kind]}
                                </Badge>
                                <span className="font-mono text-[11px] text-muted-foreground">
                                  {formatDateTimeInTenantTz(
                                    photo.takenAtIso,
                                    timezone
                                  )}
                                </span>
                              </div>
                              {photo.zone || photo.caption ? (
                                <p className="mt-1 text-muted-foreground">
                                  {[photo.zone, photo.caption]
                                    .filter(Boolean)
                                    .join(" · ")}
                                </p>
                              ) : null}
                            </div>
                          </div>
                        ) : null
                      )}
                    </div>
                  </>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Galería */}
          {dossier.photos.length > 0 ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {dossier.photos.map((photo) => (
                <Card key={photo.id} className="overflow-hidden">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={photo.signedUrl}
                    alt={photo.caption ?? photo.zone ?? "Foto clínica"}
                    className="h-48 w-full object-cover"
                  />
                  <CardContent className="space-y-2 p-3.5 text-xs">
                    <div className="flex items-center justify-between">
                      <Badge variant="secondary">
                        {PHOTO_KIND_LABELS[photo.kind]}
                      </Badge>
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {formatDateTimeInTenantTz(photo.takenAtIso, timezone)}
                      </span>
                    </div>
                    <p className="font-medium text-foreground">
                      {photo.zone ?? "Sin zona"}
                    </p>
                    {photo.caption ? (
                      <p className="text-muted-foreground">{photo.caption}</p>
                    ) : null}
                    <div className="flex items-center justify-between pt-1">
                      <a
                        href={photo.signedUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                      >
                        <ExternalLink className="h-3 w-3" />
                        Abrir
                      </a>
                      {isOwner ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            const reason = window.prompt(
                              "Motivo de archivado de foto:"
                            );
                            if (!reason) return;
                            startTransition(async () => {
                              const res = await archiveSessionPhotoAction(
                                tenantSlug,
                                dossier.client.id,
                                photo.id,
                                reason
                              );
                              notify(res);
                            });
                          }}
                        >
                          <Archive className="h-3.5 w-3.5" />
                        </Button>
                      ) : null}
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* TAB 4: CONSENTIMIENTOS INFORMADOS */}
      {activeTab === "consents" ? (
        <div className="grid gap-6 lg:grid-cols-5">
          <div className="space-y-4 lg:col-span-2">
            {/* Etapa 2: Consentimiento Digital (WhatsApp / Tablet) */}
            <Card className="border-primary/35">
              <CardHeader>
                <div className="flex items-center gap-2">
                  <FileSignature className="h-4 w-4 text-primary" />
                  <CardTitle className="text-base">
                    Consentimiento Digital (Etapa 2)
                  </CardTitle>
                </div>
                <CardDescription>
                  Generá un enlace único para enviar por WhatsApp o abrir en la
                  tablet de recepción (actualiza alertas y guarda firma táctil).
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {dossier.consentTemplates.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    Todavía no hay plantillas activas. El rol OWNER puede
                    crearlas en <strong>Historia Clínica</strong>.
                  </p>
                ) : (
                  <>
                    <div className="space-y-1">
                      <Label>Plantilla de consentimiento</Label>
                      <select
                        value={selectedConsentTemplateId}
                        onChange={(e) =>
                          setSelectedConsentTemplateId(e.target.value)
                        }
                        className="h-10 w-full rounded-md border border-input bg-card px-3 text-sm"
                      >
                        {dossier.consentTemplates.map((tpl) => (
                          <option key={tpl.id} value={tpl.id}>
                            {tpl.title} ({tpl.treatmentCategory} · v
                            {tpl.version})
                          </option>
                        ))}
                      </select>
                    </div>

                    <Button
                      type="button"
                      className="w-full"
                      disabled={isPending || !selectedConsentTemplateId}
                      onClick={() => {
                        startTransition(async () => {
                          const res = await createConsentRequestAction(
                            tenantSlug,
                            {
                              clientId: dossier.client.id,
                              consentTemplateId: selectedConsentTemplateId,
                            }
                          );
                          notify(res);
                          if (res.ok && res.data) {
                            setGeneratedConsentLink({
                              publicPath: res.data.publicPath,
                              fullUrl: res.data.fullUrl,
                              whatsappUrl: res.data.whatsappUrl,
                              templateTitle: res.data.templateTitle,
                            });
                          }
                        });
                      }}
                    >
                      <FileSignature className="mr-1.5 h-4 w-4" />
                      Generar link único de firma
                    </Button>

                    {generatedConsentLink ? (
                      <div className="space-y-2 rounded-lg border border-emerald-300 bg-emerald-50/50 p-3 text-xs">
                        <p className="font-semibold text-emerald-950">
                          Enlace listo · {generatedConsentLink.templateTitle}
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {generatedConsentLink.whatsappUrl ? (
                            <Button
                              asChild
                              size="sm"
                              variant="outline"
                              className="text-emerald-700"
                            >
                              <a
                                href={generatedConsentLink.whatsappUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                <MessageCircle className="mr-1.5 h-3.5 w-3.5" />
                                Enviar link por WhatsApp
                              </a>
                            </Button>
                          ) : null}
                          <Button asChild size="sm" variant="default">
                            <a
                              href={generatedConsentLink.publicPath}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              <Tablet className="mr-1.5 h-3.5 w-3.5" />
                              Abrir ahora en tablet
                            </a>
                          </Button>
                        </div>
                      </div>
                    ) : null}
                  </>
                )}
              </CardContent>
            </Card>

            {/* Etapa 1: Papel / PDF escaneado */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base">
                  Cargar consentimiento en papel (Etapa 1)
                </CardTitle>
                <CardDescription>
                  Foto o PDF escaneado. Vigencia sugerida:{" "}
                  {dossier.policy.defaultConsentValidityMonths} meses.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form
                  action={(fd) => {
                    startTransition(async () => {
                      const res = await createClientConsentAction(
                        tenantSlug,
                        fd
                      );
                      notify(res);
                    });
                  }}
                  className="space-y-3"
                >
                  <input
                    type="hidden"
                    name="clientId"
                    value={dossier.client.id}
                  />

                  <div className="space-y-1">
                    <Label>Categoría de tratamiento</Label>
                    <select
                      name="treatmentCategory"
                      defaultValue="GENERAL"
                      className="h-10 w-full rounded-md border border-input bg-card px-3 text-sm"
                    >
                      {CONSENT_CATEGORIES.map((cat) => (
                        <option key={cat.value} value={cat.value}>
                          {cat.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <Label>Título</Label>
                    <Input
                      name="title"
                      placeholder="Ej. Consentimiento Depilación Láser"
                      required
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <Label>Fecha de firma</Label>
                      <Input
                        name="signedAt"
                        type="date"
                        defaultValue={todayDateKey}
                        required
                      />
                    </div>
                    <div className="space-y-1">
                      <Label>Vence (opcional)</Label>
                      <Input name="expiresAt" type="date" />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <Label>Archivo escaneado (JPG/PNG/WEBP/PDF)</Label>
                    <Input
                      name="consentFile"
                      type="file"
                      accept="image/jpeg,image/png,image/webp,application/pdf"
                    />
                  </div>

                  <div className="space-y-1">
                    <Label>Notas</Label>
                    <Input
                      name="notes"
                      placeholder="Observaciones adicionales..."
                    />
                  </div>

                  <Button
                    type="submit"
                    variant="outline"
                    className="w-full"
                    disabled={isPending}
                  >
                    <FileCheck2 className="h-4 w-4" />
                    Guardar escaneo en papel
                  </Button>
                </form>
              </CardContent>
            </Card>
          </div>

          <div className="space-y-3 lg:col-span-3">
            {dossier.consents.length === 0 ? (
              <Card>
                <CardContent className="p-8 text-center text-sm text-muted-foreground">
                  No hay consentimientos registrados para esta clienta.
                </CardContent>
              </Card>
            ) : (
              dossier.consents.map((consent) => (
                <Card key={consent.id}>
                  <CardContent className="space-y-3 p-4 text-xs">
                    <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-foreground">
                            {consent.title}
                          </span>
                          <Badge
                            variant={
                              consent.status === "ACTIVE"
                                ? "accent"
                                : consent.status === "EXPIRED"
                                  ? "warning"
                                  : "destructive"
                            }
                          >
                            {consent.status === "ACTIVE"
                              ? "Vigente"
                              : consent.status === "EXPIRED"
                                ? "Vencido"
                                : "Revocado"}
                          </Badge>
                          <Badge
                            variant="outline"
                            className="font-mono text-[10px]"
                          >
                            {consent.treatmentCategory}
                          </Badge>
                          {consent.source === "DIGITAL_SIGNATURE" ? (
                            <Badge variant="secondary" className="text-[10px]">
                              Firma digital
                              {consent.templateVersion
                                ? ` · v${consent.templateVersion}`
                                : ""}
                            </Badge>
                          ) : null}
                        </div>
                        <p className="font-mono text-[11px] text-muted-foreground">
                          Firmado: {consent.signedDateKey}
                          {consent.expiresDateKey
                            ? ` · Vence: ${consent.expiresDateKey}`
                            : " · Sin vencimiento"}
                        </p>
                        {consent.signerFullName ? (
                          <p className="text-muted-foreground">
                            Firmante:{" "}
                            <strong className="text-foreground">
                              {consent.signerFullName}
                            </strong>
                            {consent.signerDocumentId
                              ? ` · DNI: ${consent.signerDocumentId}`
                              : ""}
                            {consent.signerIp ? ` · IP: ${consent.signerIp}` : ""}
                          </p>
                        ) : null}
                        {consent.contentSha256 ? (
                          <p className="font-mono text-[10px] text-muted-foreground">
                            SHA-256: {consent.contentSha256}
                          </p>
                        ) : null}
                        {consent.notes ? (
                          <p className="text-muted-foreground">
                            {consent.notes}
                          </p>
                        ) : null}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {consent.signedUrl ? (
                          <Button asChild size="sm" variant="outline">
                            <a
                              href={consent.signedUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                              Ver adjunto
                            </a>
                          </Button>
                        ) : null}
                        {isOwner && consent.status !== "REVOKED" ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="destructive"
                            disabled={isPending}
                            onClick={() => {
                              const reason = window.prompt(
                                "Motivo de revocación (queda en AuditLog):"
                              );
                              if (!reason) return;
                              startTransition(async () => {
                                const res = await revokeClientConsentAction(
                                  tenantSlug,
                                  dossier.client.id,
                                  consent.id,
                                  reason
                                );
                                notify(res);
                              });
                            }}
                          >
                            Revocar
                          </Button>
                        ) : null}
                      </div>
                    </div>

                    {consent.source === "DIGITAL_SIGNATURE" ? (
                      <div className="space-y-2 border-t border-border/60 pt-3">
                        {consent.signatureSignedUrl ? (
                          <div className="space-y-1">
                            <p className="text-[11px] font-medium text-muted-foreground">
                              Firma táctil privada (URL firmada):
                            </p>
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={consent.signatureSignedUrl}
                              alt={`Firma digital de ${consent.signerFullName ?? dossier.client.fullName}`}
                              className="h-24 rounded-md border bg-white p-1.5 object-contain"
                            />
                          </div>
                        ) : null}
                        {consent.signedTextSnapshot ? (
                          <details className="rounded-md border bg-muted/30 p-2.5">
                            <summary className="cursor-pointer font-medium text-foreground">
                              Ver texto legal firmado congelado (snapshot
                              inmutable)
                            </summary>
                            <p className="mt-2 whitespace-pre-wrap text-[11px] leading-relaxed text-muted-foreground">
                              {consent.signedTextSnapshot}
                            </p>
                          </details>
                        ) : null}
                      </div>
                    ) : null}
                  </CardContent>
                </Card>
              ))
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
