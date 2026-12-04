import type { Prisma } from "@prisma/client";
import { prisma } from "@/core/db/prisma";
import {
  registerPacksAgendaHookProvider,
  registerPacksBillingHookProvider,
  type PackAgendaBadge,
  type PackCoverageInfo,
  type PacksAgendaHookProvider,
  type PacksBillingHookProvider,
} from "@/core/modules/contracts";
import {
  consumePackSessionInTx,
  redeemGiftCardInTx,
  reverseGiftCardRedemptionsForSaleInTx,
  reversePackSessionConsumptionInTx,
} from "@/modules/packs/service";

const packsBillingProvider: PacksBillingHookProvider = {
  async getActivePackCoverageForAppointmentItems(
    tenantId: string,
    appointmentItemIds: readonly string[],
    tx?: Prisma.TransactionClient
  ): Promise<Map<string, PackCoverageInfo>> {
    const db = tx ?? prisma;
    const rows = await db.packSessionConsumption.findMany({
      where: {
        tenantId,
        appointmentItemId: { in: [...appointmentItemIds] },
        reversedAt: null,
      },
      include: {
        clientPack: {
          select: { id: true, name: true, totalSessions: true },
        },
      },
    });

    const map = new Map<string, PackCoverageInfo>();
    for (const r of rows) {
      if (!r.appointmentItemId) continue;
      map.set(r.appointmentItemId, {
        consumptionId: r.id,
        clientPackId: r.clientPack.id,
        packName: r.clientPack.name,
        sessionNumber: r.sessionNumber,
        totalSessions: r.clientPack.totalSessions,
        allocatedValueCents: r.allocatedValueCents,
      });
    }
    return map;
  },

  async consumePackForAppointmentItemInTx(params, tx) {
    const { consumption, pack } = await consumePackSessionInTx(
      {
        tenantId: params.tenantId,
        clientPackId: params.clientPackId,
        appointmentItemId: params.appointmentItemId,
        performedByProfessionalId: params.performedByProfessionalId ?? null,
        actorUserId: params.actorUserId,
        consumedAt: params.now,
        expectedClientId: params.clientId,
        expectedServiceId: params.serviceId,
      },
      tx
    );

    return {
      consumptionId: consumption.id,
      clientPackId: pack.id,
      packName: pack.name,
      sessionNumber: consumption.sessionNumber,
      totalSessions: pack.totalSessions,
      allocatedValueCents: consumption.allocatedValueCents,
    };
  },

  async redeemGiftCardInTx(params, tx) {
    return redeemGiftCardInTx(params, tx);
  },

  async reverseGiftCardRedemptionsForSaleInTx(params, tx) {
    await reverseGiftCardRedemptionsForSaleInTx(params, tx);
  },

  async syncPackPaidCentsForSaleInTx(params, tx) {
    const packs = await tx.clientPack.findMany({
      where: { tenantId: params.tenantId, saleId: params.saleId },
      select: { id: true, paidCents: true, agreedTotalCents: true },
    });
    for (const p of packs) {
      const nextPaid = params.isVoided
        ? 0n
        : p.paidCents + params.deltaAppliedCents < 0n
          ? 0n
          : p.paidCents + params.deltaAppliedCents > p.agreedTotalCents
            ? p.agreedTotalCents
            : p.paidCents + params.deltaAppliedCents;
      await tx.clientPack.update({
        where: { id: p.id },
        data: { paidCents: nextPaid },
      });
    }
  },
};

const packsAgendaProvider: PacksAgendaHookProvider = {
  async getPackBadgesByAppointmentItemIds(
    tenantId: string,
    appointmentItemIds: readonly string[]
  ): Promise<Map<string, PackAgendaBadge>> {
    const rows = await prisma.packSessionConsumption.findMany({
      where: {
        tenantId,
        appointmentItemId: { in: [...appointmentItemIds] },
        reversedAt: null,
      },
      include: {
        clientPack: {
          select: { id: true, totalSessions: true },
        },
      },
    });

    const map = new Map<string, PackAgendaBadge>();
    for (const r of rows) {
      if (!r.appointmentItemId) continue;
      map.set(r.appointmentItemId, {
        consumptionId: r.id,
        clientPackId: r.clientPack.id,
        sessionNumber: r.sessionNumber,
        totalSessions: r.clientPack.totalSessions,
        label: `Pack · Sesión ${r.sessionNumber} de ${r.clientPack.totalSessions}`,
      });
    }
    return map;
  },

  async reversePackConsumptionsOnCancelInTimeInTx(params, tx) {
    const active = await tx.packSessionConsumption.findMany({
      where: {
        tenantId: params.tenantId,
        appointmentItemId: { in: [...params.appointmentItemIds] },
        reversedAt: null,
      },
      select: { id: true },
    });

    for (const c of active) {
      await reversePackSessionConsumptionInTx(
        {
          tenantId: params.tenantId,
          consumptionId: c.id,
          actorUserId: params.actorUserId,
          reason: `Reversión automática por cancelación en tiempo: ${params.reason}`,
        },
        tx
      );
    }
  },
};

let registered = false;

export function ensurePacksProvidersRegistered(): void {
  if (!registered) {
    registerPacksBillingHookProvider(packsBillingProvider);
    registerPacksAgendaHookProvider(packsAgendaProvider);
    registered = true;
  }
}
