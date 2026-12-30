import type { ShareOriginValues } from "../../../../utils/shareOrigin.util";
import {
  getMissingOriginFields,
  cleanShareOriginValues,
} from "../../../../utils/shareOrigin.util";
import type { ShareOriginData } from "../../../../types/share.type";

/** Estado do formulário de origem (strings para os inputs). */
export type ShareOriginFormValues = ShareOriginValues;

export function emptyOriginFormValues(): ShareOriginFormValues {
  return {
    sourceServerName: "",
    sourceServerAddress: "",
    sourceServerSerialNumber: "",
    sourceServerVersion: "",
    cameraId: "",
    cameraName: "",
    cameraLocation: "",
    cameraChannel: "",
    recorderType: "",
    recorderManufacturer: "",
    recorderModel: "",
    recorderVersion: "",
    recorderSerialNumber: "",
    recorderAddress: "",
    recorderChannel: "",
    extractionOperatorName: "",
    extractionAt: "",
    extractionTool: "",
  };
}

/** Hidrata o formulário a partir dos dados persistidos do share. */
export function originFormValuesFromShare(
  share: ShareOriginData | null | undefined,
): ShareOriginFormValues {
  const values = emptyOriginFormValues();
  if (!share) return values;
  for (const key of Object.keys(values) as Array<keyof ShareOriginFormValues>) {
    const raw = (share as Record<string, unknown>)[key];
    if (raw == null) continue;
    if (key === "extractionAt") {
      // Input datetime-local usa hora LOCAL (America/Sao_Paulo na operação);
      // convertemos o ISO persistido para "YYYY-MM-DDTHH:mm".
      const date = new Date(String(raw));
      if (!isNaN(date.getTime())) {
        const pad = (n: number) => String(n).padStart(2, "0");
        values.extractionAt = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
      }
      continue;
    }
    values[key] = String(raw);
  }
  return values;
}

/** Converte o formulário no payload limpo para a API (vazios = ausentes). */
export function originPayloadFromForm(
  values: ShareOriginFormValues,
): ShareOriginData {
  const payloadValues: ShareOriginValues = { ...values };
  const localExtractionAt = values.extractionAt as string | null | undefined;
  if (localExtractionAt && String(localExtractionAt).length === 16) {
    // "YYYY-MM-DDTHH:mm" (local) -> ISO UTC para o backend.
    payloadValues.extractionAt = new Date(String(localExtractionAt)).toISOString();
  }
  return cleanShareOriginValues(payloadValues) as ShareOriginData;
}

/**
 * Valida a matriz §6.2 no cliente e devolve erros por campo
 * (chave i18n `upload.modal.accordion.origin.error.required`).
 */
export function validateOriginForm(
  values: ShareOriginFormValues,
  t: (key: string) => string,
): Partial<Record<string, string>> {
  const missing = getMissingOriginFields(values);
  const errors: Partial<Record<string, string>> = {};
  for (const field of missing) {
    errors[field] = t("upload.modal.accordion.origin.error.required");
  }
  return errors;
}
