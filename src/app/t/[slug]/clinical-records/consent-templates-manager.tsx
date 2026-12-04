"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, CheckCircle2, FileSignature, Plus } from "lucide-react";
import {
  createConsentTemplateAction,
  updateConsentTemplateAction,
} from "@/app/t/[slug]/clients/[clientId]/clinical/actions";
import { CONSENT_CATEGORIES } from "@/modules/clinical-records/constants";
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

export interface ConsentTemplateItem {
  id: string;
  treatmentCategory: string;
  title: string;
  version: number;
  bodyText: string;
  validityMonths: number | null;
  isActive: boolean;
}

export function ConsentTemplatesManager(props: {
  tenantSlug: string;
  templates: ConsentTemplateItem[];
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [treatmentCategory, setTreatmentCategory] = useState("GENERAL");
  const [title, setTitle] = useState("");
  const [bodyText, setBodyText] = useState("");
  const [validityMonths, setValidityMonths] = useState("12");
  const [feedback, setFeedback] = useState<{
    type: "ok" | "error";
    text: string;
  } | null>(null);

  function resetForm() {
    setEditingId(null);
    setTreatmentCategory("GENERAL");
    setTitle("");
    setBodyText("");
    setValidityMonths("12");
  }

  function startEdit(tpl: ConsentTemplateItem) {
    setEditingId(tpl.id);
    setTreatmentCategory(tpl.treatmentCategory);
    setTitle(tpl.title);
    setBodyText(tpl.bodyText);
    setValidityMonths(tpl.validityMonths ? String(tpl.validityMonths) : "");
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      const payload = {
        treatmentCategory,
        title,
        bodyText,
        validityMonths: validityMonths.trim() ? Number(validityMonths) : null,
      };
      const res = editingId
        ? await updateConsentTemplateAction(props.tenantSlug, {
            id: editingId,
            ...payload,
          })
        : await createConsentTemplateAction(props.tenantSlug, payload);

      setFeedback(
        res.ok
          ? { type: "ok", text: res.message ?? "Guardado." }
          : { type: "error", text: res.error ?? "Error al guardar." }
      );
      if (res.ok) {
        resetForm();
        router.refresh();
      }
    });
  }

  function handleToggle(tpl: ConsentTemplateItem) {
    startTransition(async () => {
      const res = await updateConsentTemplateAction(props.tenantSlug, {
        id: tpl.id,
        isActive: !tpl.isActive,
      });
      setFeedback(
        res.ok
          ? { type: "ok", text: res.message ?? "Plantilla actualizada." }
          : { type: "error", text: res.error ?? "Error." }
      );
      if (res.ok) router.refresh();
    });
  }

  return (
    <div className="space-y-4">
      <div>
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <FileSignature className="h-5 w-5 text-primary" />
          Plantillas de Consentimiento Informado Digital (Etapa 2 · solo OWNER)
        </h2>
        <p className="text-sm text-muted-foreground">
          Editá los textos legales que firmarán tus clientas por WhatsApp o
          tablet. Cada edición de texto incrementa automáticamente la versión y
          preserva intactos los snapshots ya firmados.
        </p>
      </div>

      {feedback ? (
        <div
          className={
            feedback.type === "ok"
              ? "flex items-center gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs text-emerald-900"
              : "flex items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
          }
        >
          {feedback.type === "ok" ? (
            <CheckCircle2 className="h-4 w-4" />
          ) : (
            <AlertCircle className="h-4 w-4" />
          )}
          <span>{feedback.text}</span>
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">
              {editingId ? "Editar plantilla" : "Nueva plantilla"}
            </CardTitle>
            <CardDescription>
              Disponible inmediatamente para enviar por WhatsApp o firmar en
              tablet.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label>Categoría</Label>
                  <select
                    value={treatmentCategory}
                    onChange={(e) => setTreatmentCategory(e.target.value)}
                    className="h-9 w-full rounded-md border border-input bg-card px-2.5 text-sm"
                  >
                    {CONSENT_CATEGORIES.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <Label>Vigencia (meses)</Label>
                  <Input
                    type="number"
                    min={1}
                    max={60}
                    placeholder="12"
                    value={validityMonths}
                    onChange={(e) => setValidityMonths(e.target.value)}
                  />
                </div>
              </div>

              <div className="space-y-1">
                <Label>Título *</Label>
                <Input
                  required
                  placeholder="Ej. Consentimiento Depilación Láser"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </div>

              <div className="space-y-1">
                <Label>Texto legal completo *</Label>
                <textarea
                  required
                  rows={6}
                  value={bodyText}
                  onChange={(e) => setBodyText(e.target.value)}
                  placeholder="Declaro haber recibido información clara sobre el tratamiento..."
                  className="w-full rounded-md border border-input bg-card px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>

              <div className="flex gap-2">
                <Button type="submit" className="flex-1" disabled={isPending}>
                  <Plus className="mr-1.5 h-4 w-4" />
                  {editingId ? "Guardar nueva versión" : "Crear plantilla"}
                </Button>
                {editingId ? (
                  <Button type="button" variant="outline" onClick={resetForm}>
                    Cancelar
                  </Button>
                ) : null}
              </div>
            </form>
          </CardContent>
        </Card>

        <div className="space-y-2.5 lg:col-span-3">
          {props.templates.length === 0 ? (
            <Card>
              <CardContent className="p-6 text-center text-sm text-muted-foreground">
                Todavía no creaste plantillas de consentimiento digital.
              </CardContent>
            </Card>
          ) : (
            props.templates.map((tpl) => (
              <Card key={tpl.id}>
                <CardContent className="space-y-2 p-4 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-foreground">
                        {tpl.title}
                      </span>
                      <Badge variant="outline" className="font-mono text-[10px]">
                        {tpl.treatmentCategory} · v{tpl.version}
                      </Badge>
                      <Badge variant={tpl.isActive ? "default" : "secondary"}>
                        {tpl.isActive ? "Activa" : "Inactiva"}
                      </Badge>
                    </div>
                    <div className="flex gap-1.5">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={isPending}
                        onClick={() => startEdit(tpl)}
                      >
                        Editar
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={isPending}
                        onClick={() => handleToggle(tpl)}
                      >
                        {tpl.isActive ? "Desactivar" : "Activar"}
                      </Button>
                    </div>
                  </div>
                  <p className="line-clamp-3 whitespace-pre-wrap text-muted-foreground">
                    {tpl.bodyText}
                  </p>
                </CardContent>
              </Card>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
