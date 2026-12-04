/**
 * Interfaz enchufable de pasarela de pagos (ej. Mercado Pago Checkout Pro / Links / Webhooks).
 * En Fase 1C provee un stub manual documentado sin acoplamiento a credenciales externas,
 * listo para enchufar cobro automático de señas en fases futuras.
 */

export interface CreateDepositPaymentLinkInput {
  tenantId: string;
  appointmentId: string;
  title: string;
  amountCents: bigint;
  currency: string;
  payerEmail?: string | null;
  expiresAt?: Date | null;
}

export interface DepositPaymentLinkResult {
  provider: string;
  externalReference: string;
  paymentUrl: string | null;
  manualInstructions: string;
}

export interface ParsedGatewayWebhook {
  provider: string;
  externalReference: string;
  status: "APPROVED" | "PENDING" | "REJECTED" | "REFUNDED";
  paidAmountCents: bigint;
  rawEventId: string;
}

export interface PaymentGatewayProvider {
  readonly name: string;
  createDepositPaymentLink(
    input: CreateDepositPaymentLinkInput
  ): Promise<DepositPaymentLinkResult>;
  parseWebhook(
    headers: Record<string, string | undefined>,
    rawBody: string
  ): Promise<ParsedGatewayWebhook>;
}

export class ManualPaymentGatewayStub implements PaymentGatewayProvider {
  public readonly name = "manual_stub";

  async createDepositPaymentLink(
    input: CreateDepositPaymentLinkInput
  ): Promise<DepositPaymentLinkResult> {
    return {
      provider: this.name,
      externalReference: `manual:${input.tenantId}:${input.appointmentId}`,
      paymentUrl: null,
      manualInstructions:
        "Cobro manual habilitado (transferencia, QR o efectivo en recepción). Enchufá MercadoPagoGatewayProvider en una fase futura para links automáticos.",
    };
  }

  async parseWebhook(): Promise<ParsedGatewayWebhook> {
    throw new Error(
      "ManualPaymentGatewayStub no procesa webhooks automáticos. Configurá un proveedor real (ej. Mercado Pago)."
    );
  }
}

let cachedGateway: PaymentGatewayProvider | null = null;

export function getPaymentGatewayProvider(): PaymentGatewayProvider {
  if (!cachedGateway) {
    cachedGateway = new ManualPaymentGatewayStub();
  }
  return cachedGateway;
}
