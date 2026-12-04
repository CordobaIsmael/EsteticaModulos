import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import { AppError } from "@/core/errors";
import { submitPublicConsentSignature } from "@/modules/clinical-records/consents-digital";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await context.params;
    const body = await req.json();

    const forwarded = req.headers.get("x-forwarded-for");
    const signerIp =
      forwarded?.split(",")[0]?.trim() ||
      req.headers.get("x-real-ip") ||
      null;
    const signerUserAgent = req.headers.get("user-agent") || null;

    const result = await submitPublicConsentSignature({
      rawToken: token,
      input: body,
      signerIp,
      signerUserAgent,
    });

    return NextResponse.json({ ok: true, data: result }, { status: 201 });
  } catch (err) {
    if (err instanceof ZodError) {
      return NextResponse.json(
        {
          ok: false,
          error: err.issues[0]?.message ?? "Revisá los campos completados.",
        },
        { status: 400 }
      );
    }
    if (err instanceof AppError) {
      return NextResponse.json(
        { ok: false, error: err.message, code: err.code },
        { status: err.statusCode }
      );
    }
    return NextResponse.json(
      { ok: false, error: "No se pudo registrar la firma digital." },
      { status: 500 }
    );
  }
}
