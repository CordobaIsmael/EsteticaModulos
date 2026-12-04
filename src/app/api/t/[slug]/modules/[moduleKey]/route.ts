import type { ModuleKey } from "@prisma/client";
import { NextResponse } from "next/server";
import { AppError } from "@/core/errors";
import { requireModule } from "@/core/modules/guards";
import { MODULE_KEYS } from "@/core/modules/registry";
import { requireTenantAccess } from "@/core/tenant/context";

/**
 * Endpoint de verificación de guardas para Route Handlers:
 * demuestra el patrón obligatorio requireTenantAccess(slug) + requireModule(tenantId, moduleKey).
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ slug: string; moduleKey: string }> }
) {
  try {
    const { slug, moduleKey: rawKey } = await context.params;
    const normalizedKey = rawKey.toUpperCase();

    if (!(MODULE_KEYS as readonly string[]).includes(normalizedKey)) {
      return NextResponse.json(
        { error: `Módulo desconocido: ${rawKey}`, code: "UNKNOWN_MODULE" },
        { status: 404 }
      );
    }

    const moduleKey = normalizedKey as ModuleKey;
    const access = await requireTenantAccess(slug);
    await requireModule(access.tenant.id, moduleKey);

    return NextResponse.json({
      ok: true,
      tenantId: access.tenant.id,
      tenantSlug: access.tenant.slug,
      moduleKey,
      role: access.role,
      isSupportMode: access.isSupportMode,
    });
  } catch (error) {
    if (error instanceof AppError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.statusCode }
      );
    }

    return NextResponse.json(
      { error: "Error interno del servidor.", code: "INTERNAL_ERROR" },
      { status: 500 }
    );
  }
}
