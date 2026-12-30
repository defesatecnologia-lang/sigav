import { Injectable, Logger } from "@nestjs/common";
import * as crypto from "crypto";
import {
  shareOriginSnapshot,
  type ShareOriginData,
} from "../share/domain/share-origin.validation";
import { stableStringify } from "./canonical-json";

/**
 * Assinatura HMAC-SHA256 do certificado (v1.1, §9) — separado do serviço de
 * conteúdo/PDF (§6.3): este serviço nunca vê o PDF nem a chave alheia.
 *
 * O payload assinado é uma serialização canônica do CONTEÚDO (não dos bytes
 * do PDF): mudança de layout não invalida; mudança de conteúdo, sim. A
 * string canônica é persistida em CertificateRecord.signedPayload e a
 * verificação recalcula o HMAC sobre ela.
 *
 * Segredos (fora do banco e dos arquivos versionados):
 * - CERTIFICATE_HMAC_SECRET — chave da versão atual
 * - CERTIFICATE_HMAC_KEY_VERSION — versão atual (padrão "1")
 * - CERTIFICATE_HMAC_SECRET_V{versao} — chaves de versões antigas ainda
 *   verificáveis, ou JSON em CERTIFICATE_HMAC_SECRETS {"1":"...","2":"..."}
 * Sem segredo para a versão de assinatura, a emissão FALHA (§2.1) — jamais
 * emitir com chave padrão. Versão de chave desconhecida na verificação
 * retorna erro de estado (CHAVE_DESCONHECIDA), nunca "válido".
 */
export const CERTIFICATE_VERSION = 2;
export const CERTIFICATE_PAYLOAD_VERSION = 1;

export type SignatureVerificationStatus =
  | "VALIDO"
  | "INVALIDO"
  | "CHAVE_DESCONHECIDA";

export interface CertificatePayloadInput {
  certificateId: string;
  shareId: string;
  fileId: string;
  fileName: string;
  organization: string;
  organizationEmail: string;
  ownerName?: string | null;
  issuedAt: Date;
  /** SHA-256 recebido pelo SIGAV (pré-embed). */
  receivedSha256: string;
  finalSha256?: string | null;
  sourceSha256?: string | null;
  hashComparisonStatus?: string | null;
  origin: ShareOriginData;
  technicalMetadata?: Record<string, unknown> | null;
  technicalMetadataStatus?: string | null;
}

@Injectable()
export class CertificateSigningService {
  private readonly logger = new Logger(CertificateSigningService.name);

  currentKeyVersion(): string {
    return process.env.CERTIFICATE_HMAC_KEY_VERSION?.trim() || "1";
  }

  private secretForVersion(version: string): string | null {
    const mapRaw = process.env.CERTIFICATE_HMAC_SECRETS?.trim();
    if (mapRaw) {
      try {
        const parsed = JSON.parse(mapRaw) as Record<string, unknown>;
        const fromMap = parsed[version];
        if (typeof fromMap === "string" && fromMap !== "") return fromMap;
      } catch {
        this.logger.warn("CERTIFICATE_HMAC_SECRETS não é JSON válido; ignorado");
      }
    }
    const versioned = process.env[`CERTIFICATE_HMAC_SECRET_V${version}`]?.trim();
    if (versioned) return versioned;
    if (version === this.currentKeyVersion()) {
      const current = process.env.CERTIFICATE_HMAC_SECRET?.trim();
      if (current) return current;
    }
    return null;
  }

  /** Serialização canônica (payloadVersion 1) do conteúdo assinado. */
  buildCanonicalPayload(input: CertificatePayloadInput): string {
    const payload: Record<string, unknown> = {
      certificateId: input.certificateId,
      certificateVersion: CERTIFICATE_VERSION,
      payloadVersion: CERTIFICATE_PAYLOAD_VERSION,
      shareId: input.shareId,
      fileId: input.fileId,
      fileName: input.fileName,
      organization: input.organization,
      organizationEmail: input.organizationEmail,
      issuedAt: input.issuedAt.toISOString(),
      receivedSha256: input.receivedSha256,
      // Campos nulos/vazios são omitidos pela serialização canônica.
      ...shareOriginSnapshot(input.origin),
    };
    if (input.ownerName) payload.ownerName = input.ownerName;
    if (input.finalSha256) payload.finalSha256 = input.finalSha256;
    if (input.sourceSha256) payload.sourceSha256 = input.sourceSha256;
    if (input.hashComparisonStatus)
      payload.hashComparisonStatus = input.hashComparisonStatus;
    if (input.technicalMetadataStatus)
      payload.technicalMetadataStatus = input.technicalMetadataStatus;
    if (input.technicalMetadata && Object.keys(input.technicalMetadata).length > 0)
      payload.technicalMetadata = input.technicalMetadata;
    return stableStringify(payload);
  }

  /** Assina o payload canônico com a chave atual. Lança se não houver segredo. */
  sign(canonicalPayload: string): { signature: string; keyVersion: string } {
    const keyVersion = this.currentKeyVersion();
    const secret = this.secretForVersion(keyVersion);
    if (!secret) {
      throw new Error(
        "CERTIFICATE_HMAC_SECRET ausente: certificado não pode ser emitido sem chave HMAC",
      );
    }
    const signature = crypto
      .createHmac("sha256", secret)
      .update(canonicalPayload, "utf8")
      .digest("hex");
    return { signature, keyVersion };
  }

  /** Verifica assinatura; chave desconhecida nunca é tratada como válida. */
  verify(
    canonicalPayload: string,
    signature: string,
    keyVersion: string,
  ): SignatureVerificationStatus {
    const secret = this.secretForVersion(keyVersion);
    if (!secret) return "CHAVE_DESCONHECIDA";
    const expected = crypto
      .createHmac("sha256", secret)
      .update(canonicalPayload, "utf8")
      .digest("hex");
    const a = Buffer.from(expected, "utf8");
    const b = Buffer.from(signature ?? "", "utf8");
    if (a.length !== b.length) return "INVALIDO";
    return crypto.timingSafeEqual(a, b) ? "VALIDO" : "INVALIDO";
  }
}
