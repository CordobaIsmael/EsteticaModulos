"use client";

import { useState, useTransition } from "react";
import type { ModuleKey } from "@prisma/client";
import { AlertCircle, CheckCircle2, Lock } from "lucide-react";
import { toggleTenantModuleAction } from "@/app/admin/actions";
import type { ModuleDefinition } from "@/core/modules/registry";
import { Badge } from "@/shared/ui/badge";
import { ModuleIcon } from "@/shared/ui/module-icon";
import { Switch } from "@/shared/ui/switch";

interface ModuleToggleItem extends ModuleDefinition {
  enabled: boolean;
  missingDependencies: ModuleKey[];
  activeDependents: ModuleKey[];
}

export function ModuleToggleList({
  tenantId,
  tenantSlug,
  items,
}: {
  tenantId: string;
  tenantSlug: string;
  items: ModuleToggleItem[];
}) {
  const [isPending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<{
    type: "error" | "success";
    text: string;
  } | null>(null);

  function handleToggle(moduleKey: ModuleKey, nextEnabled: boolean) {
    setFeedback(null);
    startTransition(async () => {
      const result = await toggleTenantModuleAction({
        tenantId,
        tenantSlug,
        moduleKey,
        enabled: nextEnabled,
      });

      if (!result.ok) {
        setFeedback({
          type: "error",
          text: result.error ?? "No se pudo actualizar el módulo.",
        });
      } else if (result.message) {
        setFeedback({ type: "success", text: result.message });
      }
    });
  }

  return (
    <div className="space-y-4">
      {feedback ? (
        <div
          role={feedback.type === "error" ? "alert" : "status"}
          className={
            feedback.type === "error"
              ? "flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800"
              : "flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-900"
          }
        >
          {feedback.type === "error" ? (
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          ) : (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      ) : null}

      <div className="grid gap-3 md:grid-cols-2">
        {items.map((item) => {
          const blockedOnEnable =
            !item.enabled && item.missingDependencies.length > 0;
          const blockedOnDisable =
            item.enabled && item.activeDependents.length > 0;

          return (
            <div
              key={item.key}
              className="flex flex-col justify-between gap-3 rounded-xl border border-border bg-card p-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-foreground">
                    <ModuleIcon name={item.icon} className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-semibold text-foreground">
                        {item.name}
                      </span>
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {item.key}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                      {item.description}
                    </p>
                  </div>
                </div>

                <Switch
                  id={`module-switch-${item.key}`}
                  aria-label={`Alternar módulo ${item.name}`}
                  checked={item.enabled}
                  disabled={isPending}
                  onCheckedChange={(checked) => handleToggle(item.key, checked)}
                />
              </div>

              <div className="flex flex-wrap items-center gap-1.5 border-t border-border/70 pt-2.5 text-xs">
                {item.dependencies.length > 0 ? (
                  <>
                    <span className="text-muted-foreground">Requiere:</span>
                    {item.dependencies.map((dep) => (
                      <Badge
                        key={dep}
                        variant={
                          item.missingDependencies.includes(dep)
                            ? "warning"
                            : "secondary"
                        }
                        className="font-mono text-[10px]"
                      >
                        {dep}
                      </Badge>
                    ))}
                  </>
                ) : (
                  <span className="text-muted-foreground">
                    Módulo base (sin dependencias)
                  </span>
                )}

                {blockedOnEnable ? (
                  <span className="ml-auto inline-flex items-center gap-1 text-[11px] text-amber-800">
                    <Lock className="h-3 w-3" />
                    Faltan dependencias
                  </span>
                ) : null}

                {blockedOnDisable ? (
                  <span className="ml-auto inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                    <Lock className="h-3 w-3" />
                    Usado por: {item.activeDependents.join(", ")}
                  </span>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
