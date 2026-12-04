export interface CriticalFlagDefinition {
  key:
    | "pregnancyOrLactation"
    | "knownAllergies"
    | "riskMedication"
    | "criticalMedicalHistory"
    | "activeSkinConditions"
    | "recentProceduresOrSun";
  detailKey:
    | "pregnancyOrLactationDetail"
    | "knownAllergiesDetail"
    | "riskMedicationDetail"
    | "criticalMedicalHistoryDetail"
    | "activeSkinConditionsDetail"
    | "recentProceduresOrSunDetail";
  shortLabel: string;
  label: string;
  hint: string;
}

export const CRITICAL_CLINICAL_FLAGS: readonly CriticalFlagDefinition[] = [
  {
    key: "pregnancyOrLactation",
    detailKey: "pregnancyOrLactationDetail",
    shortLabel: "Embarazo/Lactancia",
    label: "Embarazo o lactancia",
    hint: "Indicar trimestre de embarazo o etapa de lactancia.",
  },
  {
    key: "knownAllergies",
    detailKey: "knownAllergiesDetail",
    shortLabel: "Alergias",
    label: "Alergias conocidas",
    hint: "Látex, lidocaína, ácidos, níquel, cosméticos o principios activos.",
  },
  {
    key: "riskMedication",
    detailKey: "riskMedicationDetail",
    shortLabel: "Medicación de riesgo",
    label: "Medicación fotosensible o de riesgo",
    hint: "Isotretinoína/Roacután últimos 6 meses, anticoagulantes, corticoides, antibióticos.",
  },
  {
    key: "criticalMedicalHistory",
    detailKey: "criticalMedicalHistoryDetail",
    shortLabel: "Antecedentes críticos",
    label: "Implantes, dispositivos o antecedentes críticos",
    hint: "Marcapasos, placas metálicas, DIU de cobre, epilepsia, HTA no controlada, oncológicos.",
  },
  {
    key: "activeSkinConditions",
    detailKey: "activeSkinConditionsDetail",
    shortLabel: "Afecciones activas",
    label: "Afecciones activas o alteraciones de cicatrización",
    hint: "Herpes activo, rosácea/dermatitis en brote, heridas abiertas, diabetes descompensada, queloides.",
  },
  {
    key: "recentProceduresOrSun",
    detailKey: "recentProceduresOrSunDetail",
    shortLabel: "Procedimientos / Sol",
    label: "Procedimientos estéticos o exposición solar reciente",
    hint: "Botox/hialurónico <15 días, peeling fuerte, sol intenso o cama solar.",
  },
] as const;

export const SKIN_TYPES = [
  { value: "NORMAL", label: "Normal" },
  { value: "SECA", label: "Seca" },
  { value: "MIXTA", label: "Mixta" },
  { value: "GRASA", label: "Grasa" },
  { value: "SENSIBLE", label: "Sensible" },
] as const;

export const FITZPATRICK_TYPES = ["I", "II", "III", "IV", "V", "VI"] as const;

export const CONSENT_CATEGORIES = [
  { value: "GENERAL", label: "General / Ficha de Salud" },
  { value: "DEPILACION_LASER", label: "Depilación Láser" },
  { value: "APARATOLOGIA", label: "Aparatología" },
  { value: "PEELING_ACIDOS", label: "Peeling y Ácidos" },
  { value: "PESTANAS_CEJAS", label: "Pestañas y Cejas" },
] as const;

export const MACHINE_PARAM_PRESETS = [
  {
    id: "LASER",
    label: "Láser Depilación",
    defaults: {
      equipmentName: "Láser Soprano",
      zone: "",
      fluency: "",
      frequency: "",
      notes: "",
    },
  },
  {
    id: "RADIOFRECUENCIA",
    label: "Radiofrecuencia",
    defaults: {
      equipmentName: "Radiofrecuencia",
      zone: "",
      temperature: "",
      head: "",
      notes: "",
    },
  },
  {
    id: "DERMAPEN",
    label: "Dermapen",
    defaults: {
      equipmentName: "Dermapen",
      zone: "",
      depthMm: "",
      head: "12 agujas",
      notes: "",
    },
  },
  {
    id: "CUSTOM",
    label: "Personalizado / Manual",
    defaults: {
      equipmentName: "",
      zone: "",
      notes: "",
    },
  },
] as const;
