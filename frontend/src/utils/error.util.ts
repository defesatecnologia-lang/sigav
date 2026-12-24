import { AxiosError, AxiosResponse } from "axios";

export interface ApiErrorResponse {
  message?: string | string[];
  error?: string;
  field?: string;
  [key: string]: unknown;
}

export type AxiosErrorWithResponse<T = ApiErrorResponse> = AxiosError<T> & {
  response?: AxiosResponse<T>;
};

/**
 * Extrai uma mensagem legível de respostas de erro da API.
 *
 * O filtro de validação do Nest pode devolver `message` como array de objetos
 * (`{ property, constraints }`) e, em produção, `error` como objeto com o
 * corpo completo do BadRequestException. Nunca devemos transformar esse
 * objeto em texto cru na tela — o fallback é `undefined` para que o chamador
 * exiba uma mensagem genérica traduzida.
 */
function extractMessage(value: unknown, depth = 0): string | undefined {
  if (value == null || depth > 3) return undefined;

  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }

  if (Array.isArray(value)) {
    const parts = value
      .map((item) => extractMessage(item, depth + 1))
      .filter((part): part is string => !!part);
    return parts.length > 0 ? parts.join("\n") : undefined;
  }

  if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    for (const key of ["message", "error"]) {
      const found = extractMessage(obj[key], depth + 1);
      if (found) return found;
    }
    // `constraints` é um mapa de regra → mensagem (ex.: { isEmail: "..." }).
    if (obj.constraints != null && typeof obj.constraints === "object") {
      return extractMessage(Object.values(obj.constraints), depth + 1);
    }
  }

  return undefined;
}

/**
 * Localiza o campo responsável pelo erro (duplicate email/username ou erro de
 * validação com `property`) para exibição inline no formulário.
 */
function extractField(value: unknown, depth = 0): string | undefined {
  if (value == null || depth > 3) return undefined;

  if (Array.isArray(value)) {
    for (const item of value) {
      const found = extractField(item, depth + 1);
      if (found) return found;
    }
    return undefined;
  }

  if (typeof value === "object") {
    const obj = value as Record<string, unknown>;
    if (typeof obj.property === "string" && obj.property.trim()) {
      return obj.property.trim();
    }
    if (typeof obj.field === "string" && obj.field.trim()) {
      return obj.field.trim();
    }
    for (const key of ["message", "error"]) {
      const found = extractField(obj[key], depth + 1);
      if (found) return found;
    }
  }

  return undefined;
}

export function getApiErrorMessage(
  error: AxiosErrorWithResponse | Error | unknown,
): string | undefined {
  const axiosError = error as AxiosErrorWithResponse;
  const data = axiosError.response?.data as ApiErrorResponse | undefined;

  const fromResponse =
    extractMessage(data?.message) ?? extractMessage(data?.error);
  if (fromResponse) return fromResponse;

  if (
    error instanceof Error &&
    typeof error.message === "string" &&
    error.message.trim().length > 0
  ) {
    return error.message;
  }

  return undefined;
}

export function getApiErrorField(
  error: AxiosErrorWithResponse | unknown,
): string | undefined {
  const axiosError = error as AxiosErrorWithResponse;
  const data = axiosError.response?.data as ApiErrorResponse | undefined;

  if (typeof data?.field === "string" && data.field.trim()) {
    return data.field.trim();
  }
  return extractField(data?.message) ?? extractField(data?.error);
}
