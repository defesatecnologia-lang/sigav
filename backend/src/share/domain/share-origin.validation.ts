/**
 * Origem da evidência (certificado v1.1, §4.3/§6.2) — regras puras e
 * compartilhadas entre create/update/complete. Sem I/O para testabilidade.
 */

export const RECORDER_TYPES = ["DRV", "DVR", "NVR", "CAMERA"] as const;
export type RecorderType = (typeof RECORDER_TYPES)[number];

export const SHARE_ORIGIN_FIELDS = [
  "sourceServerName",
  "sourceServerAddress",
  "sourceServerSerialNumber",
  "sourceServerVersion",
  "cameraId",
  "cameraName",
  "cameraLocation",
  "cameraChannel",
  "recorderType",
  "recorderManufacturer",
  "recorderModel",
  "recorderVersion",
  "recorderSerialNumber",
  "recorderAddress",
  "recorderChannel",
  "extractionOperatorName",
  "extractionAt",
  "extractionTool",
] as const;

export type ShareOriginField = (typeof SHARE_ORIGIN_FIELDS)[number];

export interface ShareOriginData {
  sourceServerName?: string | null;
  sourceServerAddress?: string | null;
  sourceServerSerialNumber?: string | null;
  sourceServerVersion?: string | null;
  cameraId?: string | null;
  cameraName?: string | null;
  cameraLocation?: string | null;
  cameraChannel?: string | null;
  recorderType?: string | null;
  recorderManufacturer?: string | null;
  recorderModel?: string | null;
  recorderVersion?: string | null;
  recorderSerialNumber?: string | null;
  recorderAddress?: string | null;
  recorderChannel?: string | null;
  extractionOperatorName?: string | null;
  extractionAt?: string | Date | null;
  extractionTool?: string | null;
}

/** "CÂMERA"/"camera" -> "CAMERA"; demais tipos em caixa alta. */
export function normalizeRecorderType(
  value: string | null | undefined,
): string | null {
  if (value == null) return null;
  const normalized = value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .trim()
    .toUpperCase();
  return normalized === "" ? null : normalized;
}

function cleanString(value: string | null | undefined): string | null {
  if (value == null) return null;
  const trimmed = String(value).trim();
  return trimmed === "" ? null : trimmed;
}

function cleanDate(
  value: string | Date | null | undefined,
): Date | null {
  if (value == null || value === "") return null;
  const date = value instanceof Date ? value : new Date(value);
  return isNaN(date.getTime()) ? null : date;
}

/** Origem normalizada pronta para o Prisma (só extractionAt é Date). */
export type NormalizedShareOriginData = {
  [K in ShareOriginField]: K extends "extractionAt" ? Date | null : string | null;
};

/**
 * Normaliza um payload de origem: trim, vazios -> null, recorderType
 * canônico e, para tipo CAMERA, os campos recorder* são ignorados (§6.2).
 * recorderChannel só se aplica a DRV/DVR/NVR.
 */
export function normalizeShareOriginData(
  data: ShareOriginData,
): NormalizedShareOriginData {
  const out = {} as NormalizedShareOriginData;
  const mutable = out as unknown as Record<
    ShareOriginField,
    string | Date | null
  >;
  for (const field of SHARE_ORIGIN_FIELDS) {
    mutable[field] =
      field === "extractionAt"
        ? cleanDate(data[field] as string | Date | null | undefined)
        : cleanString(data[field] as string | null | undefined);
  }
  out.recorderType = normalizeRecorderType(
    data.recorderType as string | null | undefined,
  );
  if (out.recorderType === "CAMERA") {
    out.recorderManufacturer = null;
    out.recorderModel = null;
    out.recorderVersion = null;
    out.recorderSerialNumber = null;
    out.recorderAddress = null;
    out.recorderChannel = null;
  } else if (out.recorderType !== "DRV" && out.recorderType !== "DVR" && out.recorderType !== "NVR") {
    // Tipo ausente/inválido: recorderChannel não se aplica.
    out.recorderChannel = null;
  }
  return out;
}

export function hasAnyOriginData(
  normalized: NormalizedShareOriginData,
): boolean {
  return SHARE_ORIGIN_FIELDS.some((field) => normalized[field] != null);
}

/**
 * Matriz obrigatória do §6.2. Retorna a lista de campos faltando/inválidos
 * (vazia = válido):
 * - qualquer campo de origem preenchido -> sourceServerName
 * - recorderType DRV/DVR/NVR -> recorderSerialNumber, recorderVersion,
 *   recorderAddress, cameraName, cameraLocation
 * - recorderType CAMERA -> cameraName, cameraLocation
 * - recorderType informado (qualquer) -> extractionOperatorName, extractionAt
 * - recorderType fora do conjunto aceito -> recorderType (inválido)
 */
export function getShareOriginMissingFields(
  data: ShareOriginData,
): ShareOriginField[] {
  const n = normalizeShareOriginData(data);
  const missing: ShareOriginField[] = [];
  const require = (field: ShareOriginField) => {
    if (n[field] == null && !missing.includes(field)) missing.push(field);
  };

  if (n.recorderType != null && !(RECORDER_TYPES as readonly string[]).includes(n.recorderType)) {
    return ["recorderType"];
  }

  if (hasAnyOriginData(n)) require("sourceServerName");

  if (n.recorderType === "DRV" || n.recorderType === "DVR" || n.recorderType === "NVR") {
    require("recorderSerialNumber");
    require("recorderVersion");
    require("recorderAddress");
    require("cameraName");
    require("cameraLocation");
  } else if (n.recorderType === "CAMERA") {
    require("cameraName");
    require("cameraLocation");
  }

  if (n.recorderType != null) {
    require("extractionOperatorName");
    require("extractionAt");
  }

  // extractionAt inválido (string não parseável) conta como faltando.
  if (
    data.extractionAt != null &&
    data.extractionAt !== "" &&
    n.extractionAt == null &&
    !missing.includes("extractionAt")
  ) {
    missing.push("extractionAt");
  }

  return missing;
}

/** Snapshot JSON-serializável dos dados de origem (custódia/assinatura). */
export function shareOriginSnapshot(
  data: ShareOriginData,
): Record<string, string | null> {
  const n = normalizeShareOriginData(data);
  const snapshot: Record<string, string | null> = {};
  for (const field of SHARE_ORIGIN_FIELDS) {
    const value = n[field];
    snapshot[field] =
      value instanceof Date
        ? value.toISOString()
        : (value as unknown as string | null);
  }
  return snapshot;
}

/** Verdadeiro se algum campo de origem foi enviado (nem que seja p/ limpar). */
export function hasOriginKeys(body: Record<string, unknown>): boolean {
  return SHARE_ORIGIN_FIELDS.some((field) => body[field] !== undefined);
}
