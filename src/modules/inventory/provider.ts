import {
  registerInventoryAgendaHookProvider,
  registerInventoryBillingHookProvider,
  type InventoryAgendaHookProvider,
  type InventoryBillingHookProvider,
} from "@/core/modules/contracts";
import {
  consumeUnitItemsForCompletedAppointmentItemInTx,
  deductResaleItemsForSaleInTx,
  restoreResaleItemsForVoidedSaleInTx,
} from "@/modules/inventory/service";

const inventoryBillingHookProvider: InventoryBillingHookProvider = {
  async deductResaleItemsForSaleInTx(params, tx) {
    await deductResaleItemsForSaleInTx(params, tx);
  },
  async restoreResaleItemsForVoidedSaleInTx(params, tx) {
    await restoreResaleItemsForVoidedSaleInTx(params, tx);
  },
};

const inventoryAgendaHookProvider: InventoryAgendaHookProvider = {
  async consumeUnitItemsForCompletedAppointmentItemInTx(params, tx) {
    await consumeUnitItemsForCompletedAppointmentItemInTx(params, tx);
  },
};

let registered = false;

export function ensureInventoryProvidersRegistered(): void {
  if (!registered) {
    registerInventoryBillingHookProvider(inventoryBillingHookProvider);
    registerInventoryAgendaHookProvider(inventoryAgendaHookProvider);
    registered = true;
  }
}
