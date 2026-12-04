"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Eraser,
  FileSignature,
  ShieldCheck,
} from "lucide-react";
import { CRITICAL_CLINICAL_FLAGS } from "@/modules/clinical-records/constants";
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

interface FlagState {
  pregnancyOrLactation: boolean;
  pregnancyOrLactationDetail: string;
  knownAllergies: boolean;
  knownAllergiesDetail: string;
  riskMedication: boolean;
  riskMedicationDetail: string;
  criticalMedicalHistory: boolean;
  criticalMedicalHistoryDetail: string;
  activeSkinConditions: boolean;
  activeSkinConditionsDetail: string;
  recentProceduresOrSun: boolean;
  recentProceduresOrSunDetail: string;
}

export function ConsentSigningForm(props: {
  token: string;
  tenantName: string;
  clientFirstName: string;
  templateTitle: string;
  treatmentCategory: string;
  templateVersion: number;
  bodyText: string;
}) {
  const [flags, setFlags] = useState<FlagState>({
    pregnancyOrLactation: false,
    pregnancyOrLactationDetail: "",
    knownAllergies: false,
    knownAllergiesDetail: "",
    riskMedication: false,
    riskMedicationDetail: "",
    criticalMedicalHistory: false,
    criticalMedicalHistoryDetail: "",
    activeSkinConditions: false,
    activeSkinConditionsDetail: "",
    recentProceduresOrSun: false,
    recentProceduresOrSunDetail: "",
  });

  const [accepted, setAccepted] = useState(false);
  const [signerFullName, setSignerFullName] = useState("");
  const [signerDocumentId, setSignerDocumentId] = useState("");
  const [hasStroke, setHasStroke] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [completed, setCompleted] = useState<{
    signedAtIso: string;
    contentSha256: string;
  } | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const width = 640;
    const height = 220;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.scale(dpr, dpr);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = "#0f172a";
    ctx.lineWidth = 2.4;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
  }, []);

  function getCanvasCoords(e: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const scaleX = 640 / rect.width;
    const scaleY = 220 / rect.height;
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  }

  function handlePointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    canvas.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    const pt = getCanvasCoords(e);
    lastPointRef.current = pt;
    ctx.beginPath();
    ctx.moveTo(pt.x, pt.y);
    ctx.lineTo(pt.x + 0.1, pt.y + 0.1);
    ctx.stroke();
    setHasStroke(true);
  }

  function handlePointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawingRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx || !lastPointRef.current) return;
    const pt = getCanvasCoords(e);
    ctx.beginPath();
    ctx.moveTo(lastPointRef.current.x, lastPointRef.current.y);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    lastPointRef.current = pt;
  }

  function handlePointerUp(e: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;
    if (canvas && canvas.hasPointerCapture(e.pointerId)) {
      canvas.releasePointerCapture(e.pointerId);
    }
    drawingRef.current = false;
    lastPointRef.current = null;
  }

  function clearSignature() {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.restore();
    setHasStroke(false);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (!accepted) {
      setError("Debés marcar la casilla de aceptación del consentimiento.");
      return;
    }
    if (!hasStroke || !canvasRef.current) {
      setError("Dibujá tu firma dentro del recuadro antes de confirmar.");
      return;
    }
    if (signerFullName.trim().length < 2) {
      setError("Ingresá tu nombre y apellido.");
      return;
    }

    const signatureDataUrl = canvasRef.current.toDataURL("image/png");
    setSubmitting(true);

    try {
      const res = await fetch(`/api/public/consent/${props.token}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...flags,
          accepted: true,
          signerFullName: signerFullName.trim(),
          signerDocumentId: signerDocumentId.trim() || null,
          signatureDataUrl,
        }),
      });

      const payload = (await res.json()) as {
        ok: boolean;
        error?: string;
        data?: { signedAtIso: string; contentSha256: string };
      };

      if (!res.ok || !payload.ok || !payload.data) {
        setError(payload.error ?? "No se pudo registrar tu firma.");
        return;
      }

      setCompleted(payload.data);
    } catch {
      setError("Error de conexión al enviar el consentimiento. Intentá nuevamente.");
    } finally {
      setSubmitting(false);
    }
  }

  if (completed) {
    return (
      <Card className="border-emerald-300 bg-emerald-50/40">
        <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
          <CheckCircle2 className="h-12 w-12 text-emerald-600" />
          <h2 className="text-xl font-semibold text-foreground">
            ¡Consentimiento firmado con éxito!
          </h2>
          <p className="max-w-md text-sm text-muted-foreground">
            Gracias, {props.clientFirstName}. Tu ficha de salud y consentimiento
            informado quedaron registrados de forma segura en{" "}
            <strong className="text-foreground">{props.tenantName}</strong>.
          </p>
          <div className="mt-2 rounded-lg border bg-background px-4 py-2 text-xs text-muted-foreground">
            <p>
              Código de verificación:{" "}
              <span className="font-mono font-medium text-foreground">
                {completed.contentSha256.slice(0, 16)}...
              </span>
            </p>
            <p className="mt-0.5">
              Ya podés cerrar esta ventana o devolver la tablet en recepción.
            </p>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      {/* Paso 1: 6 Alertas Críticas de Salud */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 text-destructive" />
            <CardTitle className="text-base">
              1. Declaración de salud actual
            </CardTitle>
          </div>
          <CardDescription>
            Hola {props.clientFirstName}, confirmá tu estado de salud actual
            antes del tratamiento. Si marcás &ldquo;Sí&rdquo;, escribí un breve
            detalle.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {CRITICAL_CLINICAL_FLAGS.map((flag) => {
            const active = flags[flag.key];
            const detail = flags[flag.detailKey];
            return (
              <div
                key={flag.key}
                className={
                  active
                    ? "rounded-lg border border-destructive/50 bg-destructive/5 p-3"
                    : "rounded-lg border border-border p-3"
                }
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-medium text-foreground">
                      {flag.label}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {flag.hint}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant={!active ? "default" : "outline"}
                      onClick={() =>
                        setFlags((prev) => ({
                          ...prev,
                          [flag.key]: false,
                          [flag.detailKey]: "",
                        }))
                      }
                    >
                      No
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={active ? "destructive" : "outline"}
                      onClick={() =>
                        setFlags((prev) => ({
                          ...prev,
                          [flag.key]: true,
                        }))
                      }
                    >
                      Sí
                    </Button>
                  </div>
                </div>
                {active ? (
                  <div className="mt-2.5">
                    <Input
                      required
                      value={detail}
                      onChange={(e) =>
                        setFlags((prev) => ({
                          ...prev,
                          [flag.detailKey]: e.target.value,
                        }))
                      }
                      placeholder={`Detallá brevemente: ${flag.hint}`}
                    />
                  </div>
                ) : null}
              </div>
            );
          })}
        </CardContent>
      </Card>

      {/* Paso 2: Texto Completo del Consentimiento */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-base">
              2. {props.templateTitle}
            </CardTitle>
            <Badge variant="outline">
              {props.treatmentCategory} · v{props.templateVersion}
            </Badge>
          </div>
          <CardDescription>
            Leé atentamente el texto completo antes de firmar.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="max-h-72 overflow-y-auto rounded-lg border bg-muted/30 p-4 text-sm leading-relaxed whitespace-pre-wrap text-foreground">
            {props.bodyText}
          </div>

          <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-primary/30 bg-primary/5 p-3">
            <input
              type="checkbox"
              checked={accepted}
              onChange={(e) => setAccepted(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-input"
            />
            <span className="text-sm font-medium text-foreground">
              Declaro que la información de salud brindada es veraz y acepto el
              presente consentimiento informado de{" "}
              <strong>{props.tenantName}</strong>.
            </span>
          </label>
        </CardContent>
      </Card>

      {/* Paso 3: Datos de firmante y Pad de Firma Táctil */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <FileSignature className="h-5 w-5 text-primary" />
            <CardTitle className="text-base">
              3. Firma digital táctil
            </CardTitle>
          </div>
          <CardDescription>
            Firmá con el dedo o con el mouse dentro del recuadro blanco.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="signerFullName">Nombre y apellido *</Label>
              <Input
                id="signerFullName"
                required
                placeholder="Ej. Camila Gómez"
                value={signerFullName}
                onChange={(e) => setSignerFullName(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="signerDocumentId">DNI / Documento (opcional)</Label>
              <Input
                id="signerDocumentId"
                placeholder="Ej. 35.123.456"
                value={signerDocumentId}
                onChange={(e) => setSignerDocumentId(e.target.value)}
              />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label>Tu firma *</Label>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={clearSignature}
              >
                <Eraser className="mr-1.5 h-3.5 w-3.5" />
                Borrar firma
              </Button>
            </div>
            <div className="overflow-hidden rounded-lg border-2 border-dashed border-muted-foreground/40 bg-white">
              <canvas
                ref={canvasRef}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                className="h-44 w-full cursor-crosshair touch-none"
              />
            </div>
            <p className="text-xs text-muted-foreground">
              {hasStroke
                ? "Firma capturada correctamente."
                : "Apoyá el dedo o el cursor para firmar."}
            </p>
          </div>

          {error ? (
            <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {error}
            </div>
          ) : null}

          <Button
            type="submit"
            size="lg"
            className="w-full"
            disabled={submitting}
          >
            <ShieldCheck className="mr-2 h-4 w-4" />
            {submitting
              ? "Registrando firma segura..."
              : "Confirmar y firmar consentimiento"}
          </Button>
        </CardContent>
      </Card>
    </form>
  );
}
