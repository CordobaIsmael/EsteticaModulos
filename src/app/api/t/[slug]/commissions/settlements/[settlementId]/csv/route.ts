import { NextResponse } from "next/server";
import { AppError } from "@/core/errors";
import { requireModule } from "@/core/modules/guards";
import { requireTenantAccess } from "@/core/tenant/context";
import { buildSettlementCsv } from "@/modules/commissions/service";

export async function GET(
  _request: Request,
  context: { params: Promise<{ slug: string; settlementId: string }> }
) {
  try {
    const { slug, settlementId } = await context.params;
    const access = await requireTenantAccess(slug, { roles: ["OWNER"] });
    await requireModule(access.tenant.id, "COMMISSIONS");

    const { filename, csv } = await buildSettlementCsv({
      tenantId: access.tenant.id,
      settlementId,
      timezone: access.tenant.timezone,
      currency: access.tenant.currency,
      actorRole: access.role,
    });

    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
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
      { error: "No se pudo exportar la liquidación.", code: "INTERNAL_ERROR" },
      { status: 500 }
    );
  }
}
