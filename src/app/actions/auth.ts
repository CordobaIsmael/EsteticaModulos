"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { recordAuditLog } from "@/core/audit/service";
import { verifyPassword } from "@/core/auth/password";
import {
  createSession,
  getCurrentSession,
  revokeCurrentSession,
  setSessionCookie,
} from "@/core/auth/session";
import { prisma } from "@/core/db/prisma";
import { resolvePostLoginRedirect } from "@/core/tenant/context";

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email("Ingresá un email válido."),
  password: z.string().min(1, "Ingresá tu contraseña."),
});

export interface LoginFormState {
  error?: string;
}

export async function loginAction(
  _prevState: LoginFormState,
  formData: FormData
): Promise<LoginFormState> {
  const parsed = loginSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });

  if (!parsed.success) {
    return {
      error: parsed.error.issues[0]?.message ?? "Datos de acceso inválidos.",
    };
  }

  const { email, password } = parsed.data;

  const user = await prisma.user.findUnique({
    where: { email },
    select: {
      id: true,
      email: true,
      name: true,
      passwordHash: true,
      isSuperAdmin: true,
      isActive: true,
    },
  });

  if (!user || !user.isActive) {
    return { error: "Email o contraseña incorrectos." };
  }

  const valid = await verifyPassword(password, user.passwordHash);
  if (!valid) {
    return { error: "Email o contraseña incorrectos." };
  }

  const session = await createSession(user.id);
  await setSessionCookie(session.rawToken, session.expiresAt);

  await recordAuditLog({
    userId: user.id,
    action: "USER_LOGIN",
    entity: "Session",
    entityId: session.sessionId,
    metadata: { email: user.email },
  });

  const destination = await resolvePostLoginRedirect({
    id: user.id,
    email: user.email,
    name: user.name,
    isSuperAdmin: user.isSuperAdmin,
    isActive: user.isActive,
  });

  redirect(destination);
}

export async function logoutAction(): Promise<void> {
  const session = await getCurrentSession();
  if (session) {
    await recordAuditLog({
      userId: session.user.id,
      action: "USER_LOGOUT",
      entity: "Session",
      entityId: session.sessionId,
    });
  }

  await revokeCurrentSession();
  redirect("/login");
}
