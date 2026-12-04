/**
 * Contrato desacoplado de mensajería WhatsApp.
 * En Fase 1A utiliza ManualWhatsAppLinkProvider (1-clic wa.me); en fases futuras
 * podrá conmutarse a WhatsApp Cloud API sin modificar la lógica de Agenda.
 */

export interface WhatsAppReminderVariables {
  clienta: string;
  fecha: string;
  hora: string;
  servicios: string;
  sena: string;
  politica: string;
}

export interface WhatsAppDispatchInput {
  phone: string;
  template: string;
  variables: WhatsAppReminderVariables;
  defaultCountryCode?: string;
}

export interface WhatsAppDispatchResult {
  channel: "manual_link";
  normalizedPhone: string;
  message: string;
  url: string;
}

export interface WhatsAppMessageInput {
  phone: string;
  message: string;
  defaultCountryCode?: string;
}

export interface WhatsAppProvider {
  buildReminder(input: WhatsAppDispatchInput): WhatsAppDispatchResult;
  buildMessage(input: WhatsAppMessageInput): WhatsAppDispatchResult;
}

/**
 * Normaliza un número de teléfono a formato numérico E.164 básico para wa.me.
 * Reglas prácticas para Argentina (por defecto código país 549 para móviles locales):
 * - Elimina espacios, guiones, paréntesis y prefijo "+".
 * - Si empieza con "00", lo quita.
 * - Si empieza con "0" local (ej. 011 15 4444-5555), limpia el 0/15 y antepone 549.
 * - Si tiene 10 dígitos locales (ej. 1144445555), antepone 549.
 */
export function normalizePhoneForWhatsApp(
  rawPhone: string,
  defaultCountryCode = "549"
): string {
  let digits = rawPhone.replace(/[^\d]/g, "");
  if (!digits) {
    throw new Error("El número de teléfono de la clienta está vacío o es inválido.");
  }

  if (digits.startsWith("00")) {
    digits = digits.slice(2);
  }

  // Número local argentino empezando con 0 (ej. 011..., 0351...)
  if (digits.startsWith("0")) {
    digits = digits.slice(1);
    if (digits.length === 12 && digits.slice(2, 4) === "15") {
      digits = digits.slice(0, 2) + digits.slice(4);
    }
    return `${defaultCountryCode}${digits}`;
  }

  // 10 dígitos sin código de país (ej. 1155551234)
  if (digits.length === 10) {
    return `${defaultCountryCode}${digits}`;
  }

  // Ya incluye código internacional (ej. 54911..., 5411..., 598..., etc.)
  return digits;
}

export function renderWhatsAppTemplate(
  template: string,
  variables: WhatsAppReminderVariables
): string {
  return template
    .replace(/\{\{\s*clienta\s*\}\}/gi, variables.clienta)
    .replace(/\{\{\s*fecha\s*\}\}/gi, variables.fecha)
    .replace(/\{\{\s*hora\s*\}\}/gi, variables.hora)
    .replace(/\{\{\s*servicios\s*\}\}/gi, variables.servicios)
    .replace(/\{\{\s*sena\s*\}\}/gi, variables.sena)
    .replace(/\{\{\s*politica\s*\}\}/gi, variables.politica)
    .replace(/\s{2,}/g, " ")
    .trim();
}

export class ManualWhatsAppLinkProvider implements WhatsAppProvider {
  buildReminder(input: WhatsAppDispatchInput): WhatsAppDispatchResult {
    const message = renderWhatsAppTemplate(input.template, input.variables);
    return this.buildMessage({
      phone: input.phone,
      message,
      defaultCountryCode: input.defaultCountryCode,
    });
  }

  buildMessage(input: WhatsAppMessageInput): WhatsAppDispatchResult {
    const normalizedPhone = normalizePhoneForWhatsApp(
      input.phone,
      input.defaultCountryCode ?? "549"
    );
    const trimmed = input.message.trim();
    const url = `https://wa.me/${normalizedPhone}?text=${encodeURIComponent(trimmed)}`;

    return {
      channel: "manual_link",
      normalizedPhone,
      message: trimmed,
      url,
    };
  }
}

let cachedProvider: WhatsAppProvider | null = null;

export function getWhatsAppProvider(): WhatsAppProvider {
  if (!cachedProvider) {
    cachedProvider = new ManualWhatsAppLinkProvider();
  }
  return cachedProvider;
}
