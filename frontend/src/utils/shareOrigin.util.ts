/**
 * Matriz de obrigatoriedade da origem da evidência (certificado v1.1 §6.2) —
 * espelho no cliente da validação do backend
 * (`share-origin.validation.ts`). Retorna os NOMES dos campos faltando;
 * os componentes traduzem para mensagens por campo.
 */

export type ShareOriginValues = {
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
};

export const SHARE_ORIGIN_FRONTEND_FIELDS = [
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

export type ShareOriginFieldName =
  (typeof SHARE_ORIGIN_FRONTEND_FIELDS)[number];

const present = (value: unknown): boolean =>
  value != null && String(value).trim() !== "";

export function normalizeRecorderTypeFrontend(
  value: string | null | undefined,
): string {
  if (!value) return "";
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .trim()
    .toUpperCase();
}

/** Campos de origem efetivamente preenchidos (strings vazias não contam). */
export function hasAnyOriginField(values: ShareOriginValues): boolean {
  return SHARE_ORIGIN_FRONTEND_FIELDS.some((field) =>
    present(values[field]),
  );
}

/**
 * Campos obrigatórios faltando, conforme a matriz:
 * - qualquer campo preenchido -> sourceServerName
 * - DRV/DVR/NVR -> recorderSerialNumber, recorderVersion, recorderAddress,
 *   cameraName, cameraLocation
 * - CAMERA -> cameraName, cameraLocation
 * - qualquer recorderType -> extractionOperatorName, extractionAt
 */
export function getMissingOriginFields(
  values: ShareOriginValues,
): ShareOriginFieldName[] {
  const missing: ShareOriginFieldName[] = [];
  const requireField = (field: ShareOriginFieldName) => {
    if (!present(values[field]) && !missing.includes(field)) {
      missing.push(field);
    }
  };

  const recorderType = normalizeRecorderTypeFrontend(values.recorderType);
  const isRecorder = ["DRV", "DVR", "NVR"].includes(recorderType);
  const isCamera = recorderType === "CAMERA";

  // recorder* de CAMERA é ignorado (backend também descarta) — não conta
  // como "origem iniciada" para exigir sourceServerName.
  const effective: ShareOriginValues = isCamera
    ? {
        ...values,
        recorderManufacturer: null,
        recorderModel: null,
        recorderVersion: null,
        recorderSerialNumber: null,
        recorderAddress: null,
        recorderChannel: null,
      }
    : values;

  if (hasAnyOriginField(effective)) requireField("sourceServerName");

  if (isRecorder) {
    requireField("recorderSerialNumber");
    requireField("recorderVersion");
    requireField("recorderAddress");
    requireField("cameraName");
    requireField("cameraLocation");
  } else if (isCamera) {
    requireField("cameraName");
    requireField("cameraLocation");
  }

  if (isRecorder || isCamera) {
    requireField("extractionOperatorName");
    requireField("extractionAt");
  }

  return missing;
}

/** Payload limpo: só campos preenchidos, recorderType canônico. */
export function cleanShareOriginValues(
  values: ShareOriginValues,
): Partial<Record<ShareOriginFieldName, string>> {
  const out: Partial<Record<ShareOriginFieldName, string>> = {};
  for (const field of SHARE_ORIGIN_FRONTEND_FIELDS) {
    const value = values[field];
    if (present(value)) {
      out[field] =
        field === "recorderType"
          ? normalizeRecorderTypeFrontend(String(value))
          : String(value);
    }
  }
  if (out.recorderType === "CAMERA") {
    delete out.recorderManufacturer;
    delete out.recorderModel;
    delete out.recorderVersion;
    delete out.recorderSerialNumber;
    delete out.recorderAddress;
    delete out.recorderChannel;
  }
  return out;
}

export const SHA256_HEX_REGEX = /^[a-fA-F0-9]{64}$/;
