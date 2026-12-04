import { NextResponse } from "next/server";
import { AppError } from "@/core/errors";
import { LocalStorageProvider } from "@/core/storage/local-provider";
import { inferAllowedMimeFromKey } from "@/core/storage/validation";
import { requireTenantAccess } from "@/core/tenant/context";

/**
 * Lectura privada de comprobantes y archivos del tenant mediante URL firmada temporal.
 * Reglas de seguridad:
 * - Solo OWNER / RECEPTIONIST (y SUPER_ADMIN en Modo Soporte). PROFESSIONAL recibe 403.
 * - Valida que la clave comience estrictamente con `tenants/<tenantId>/`.
 * - Valida firma HMAC y expiración.
 * - Aplica allowlist de MIME y header `X-Content-Type-Options: nosniff`.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> }
) {
  try {
    const { slug } = await context.params;
    const access = await requireTenantAccess(slug, {
      roles: ["OWNER", "RECEPTIONIST"],
    });

    const { searchParams } = new URL(request.url);
    const key = searchParams.get("key") ?? "";
    const exp = Number(searchParams.get("exp") ?? "0");
    const sig = searchParams.get("sig") ?? "";

    const expectedPrefix = `tenants/${access.tenant.id}/`;
    if (!key.startsWith(expectedPrefix)) {
      return NextResponse.json(
        { error: "Acceso denegado a recurso de otro tenant.", code: "FORBIDDEN" },
        { status: 403 }
      );
    }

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
