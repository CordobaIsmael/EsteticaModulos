import { NextResponse } from "next/server";
import { AppError } from "@/core/errors";
import { LocalStorageProvider } from "@/core/storage/local-provider";
import { inferAllowedMimeFromKey } from "@/core/storage/validation";
import { requireTenantAccess } from "@/core/tenant/context";
import { assertCanAccessSignedStorageKey } from "@/modules/clinical-records/access";

/**
 * Lectura privada de archivos del tenant mediante URL firmada temporal.
 * Reglas de seguridad:
 * - `tenants/<tenantId>/deposits/...`: solo OWNER / RECEPTIONIST / SUPER_ADMIN (PROFESSIONAL => 403).
 * - `tenants/<tenantId>/clinical/<clientId>/...`: OWNER / RECEPTIONIST / SUPER_ADMIN, y PROFESSIONAL
 *   únicamente si tiene turnos asignados con esa clienta (`assertCanAccessClientClinical`).
 * - Valida firma HMAC + expiración + allowlist MIME + header `X-Content-Type-Options: nosniff`.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const access = await requireTenantAccess(slug);

    const { searchParams } = new URL(request.url);
    const key = searchParams.get("key") ?? "";
    const exp = Number(searchParams.get("exp") ?? "0");
    const sig = searchParams.get("sig") ?? "";

    await assertCanAccessSignedStorageKey({
      auth: {
        userId: access.user.id,
        role: access.role,
        isSuperAdmin: access.user.isSuperAdmin,
      },
      tenantId: access.tenant.id,
      key,
    });

    const provider = new LocalStorageProvider();
    if (!provider.verifySignedParams(key, exp, sig)) {
      return NextResponse.json(
        { error: "Enlace firmado inválido o vencido.", code: "INVALID_SIGNATURE" },
        { status: 403 }
      );
    }

    const mimeType = inferAllowedMimeFromKey(key);
    if (!mimeType) {
      return NextResponse.json(
        { error: "Tipo de archivo no permitido.", code: "INVALID_FILE_TYPE" },
        { status: 400 }
      );
    }

    const buffer = await provider.read(key);
    const body = new Uint8Array(buffer);

    return new NextResponse(body, {
      status: 200,
      headers: {
        "Content-Type": mimeType,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
        "Content-Disposition": "inline",
      },
    });
  } catch (error) {
    if (error instanceof AppError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.statusCode }
      );
    }
    return NextResponse.json(
      { error: "Archivo no disponible.", code: "NOT_FOUND" },
      { status: 404 }
    );
  }
}
