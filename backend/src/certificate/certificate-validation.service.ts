import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { AuditEvent, AuditService } from "../audit/audit.service";
import { PrismaService } from "../prisma/prisma.service";
import {
  CertificateSigningService,
  type SignatureVerificationStatus,
} from "./certificate-signing.service";
import {
  CustodyEventType,
  EvidenceCustodyService,
} from "./evidence-custody.service";

/** Situação pública derivada (lista branca do §9 — nada além disto sai). */
export type PublicCertificateStatus =
  | "VALIDO"
  | "REVOGADO"
  | "ASSINATURA_INVALIDA"
  | "NAO_VERIFICAVEL"
  | "NAO_ENCONTRADO";

const SIGNATURE_STATUS_LABEL: Record<
  SignatureVerificationStatus,
  string
> = {
  VALIDO: "VALIDO",
  INVALIDO: "INVALIDO",
  CHAVE_DESCONHECIDA: "CHAVE_DESCONHECIDA",
};

/**
 * Validação do certificado (§6.3/§9), separada do compartilhamento:
 * - consulta pública (QR, sem autenticação): SOMENTE a lista branca —
 *   sem nome de arquivo, responsável, Servidor das Câmeras/IP/serial/
 *   câmera, e-mail pessoal ou motivo de revogação; NÃO gera evento.
 * - validação autenticada interna: registra CERTIFICADO_VALIDADO.
 * - revogação: somente administrador, com motivo; gera
 *   CERTIFICADO_REVOGADO e espelho no AuditLog.
 */
@Injectable()
export class CertificateValidationService {
  private readonly logger = new Logger(CertificateValidationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly signing: CertificateSigningService,
    private readonly custody: EvidenceCustodyService,
    private readonly audit: AuditService,
  ) {}

  private baseStatus(
    record: {
      signedPayload: string;
      signatureHmac: string;
      keyVersion: string;
      revokedAt: Date | null;
    },
    signatureStatus: SignatureVerificationStatus,
  ): PublicCertificateStatus {
    if (record.revokedAt) return "REVOGADO";
    if (signatureStatus === "VALIDO") return "VALIDO";
    if (signatureStatus === "CHAVE_DESCONHECIDA") return "NAO_VERIFICAVEL";
    return "ASSINATURA_INVALIDA";
  }

  private verifyRecord(record: {
    signedPayload: string;
    signatureHmac: string;
    keyVersion: string;
  }): SignatureVerificationStatus {
    return this.signing.verify(
      record.signedPayload,
      record.signatureHmac,
      record.keyVersion,
    );
  }

  /** Consulta pública — lista branca estrita (§9). Nunca lança por ausência. */
  async validatePublic(certificateId: string) {
    const record = await this.prisma.certificateRecord.findUnique({
      where: { id: certificateId },
      include: {
        file: {
          select: {
            sha256: true,
            finalSha256: true,
            hashComparisonStatus: true,
          },
        },
      },
    });

    if (!record) {
      return {
        found: false,
        certificateId,
        status: "NAO_ENCONTRADO" as PublicCertificateStatus,
        signatureStatus: "INVALIDO",
        issuedAt: null,
        certificateVersion: null,
        hashComparisonStatus: null,
        registeredSha256: null,
        revokedAt: null,
      };
    }

    const signatureStatus = this.verifyRecord(record);
    return {
      found: true,
      certificateId: record.id,
      status: this.baseStatus(record, signatureStatus),
      signatureStatus: SIGNATURE_STATUS_LABEL[signatureStatus],
      issuedAt: record.issuedAt.toISOString(),
      certificateVersion: record.certificateVersion,
      hashComparisonStatus: record.file.hashComparisonStatus ?? "NAO_INFORMADO",
      registeredSha256: record.file.finalSha256 ?? record.file.sha256 ?? null,
      revokedAt: record.revokedAt ? record.revokedAt.toISOString() : null,
    };
  }

  /** Validação interna autenticada: registra evento de custódia (§5.3). */
  async validateInternal(
    certificateId: string,
    actor: { id: string; username: string },
  ) {
    const record = await this.prisma.certificateRecord.findUnique({
      where: { id: certificateId },
      include: {
        file: {
          select: {
            id: true,
            name: true,
            sha256: true,
            finalSha256: true,
            sourceSha256: true,
            hashComparisonStatus: true,
            hashVerifiedAt: true,
          },
        },
      },
    });
    if (!record) throw new NotFoundException("Certificado não encontrado");

    const signatureStatus = this.verifyRecord(record);
    const publicShape = await this.validatePublic(certificateId);

    await this.custody.append({
      fileId: record.fileId,
      shareId: record.shareId,
      eventType: CustodyEventType.CERTIFICATE_VALIDATED,
      actorId: actor.id,
      actorName: actor.username,
      occurredAt: new Date(),
      fileSha256: record.file.sha256,
      metadata: { certificateId, signatureStatus },
    });
    void this.audit.record(AuditEvent.CERTIFICATE_VALIDATED, {
      userId: actor.id,
      resource: certificateId,
      result: "success",
      metadata: { signatureStatus },
    });

    return {
      ...publicShape,
      fileId: record.fileId,
      fileName: record.file.name,
      shareId: record.shareId,
      receivedSha256: record.file.sha256 ?? null,
      finalSha256: record.file.finalSha256 ?? null,
      sourceSha256: record.file.sourceSha256 ?? null,
      hashVerifiedAt: record.file.hashVerifiedAt
        ? record.file.hashVerifiedAt.toISOString()
        : null,
      keyVersion: record.keyVersion,
      payloadVersion: record.payloadVersion,
    };
  }

  /** Revogação por administrador (§9): motivo obrigatório, evento + auditoria. */
  async revoke(
    certificateId: string,
    actor: { id: string; username: string },
    reason: string,
  ) {
    const record = await this.prisma.certificateRecord.findUnique({
      where: { id: certificateId },
    });
    if (!record) throw new NotFoundException("Certificado não encontrado");
    if (record.revokedAt)
      throw new BadRequestException("Certificado já revogado");

    const updated = await this.prisma.certificateRecord.update({
      where: { id: certificateId },
      data: {
        revokedAt: new Date(),
        revokedById: actor.id,
        revocationReason: reason,
      },
    });

    const file = await this.prisma.file.findUnique({
      where: { id: record.fileId },
      select: { sha256: true },
    });
    await this.custody.append({
      fileId: record.fileId,
      shareId: record.shareId,
      eventType: CustodyEventType.CERTIFICATE_REVOKED,
      actorId: actor.id,
      actorName: actor.username,
      occurredAt: updated.revokedAt ?? new Date(),
      fileSha256: file?.sha256 ?? null,
      metadata: { certificateId, reason },
    });
    void this.audit.record(AuditEvent.CERTIFICATE_REVOKED, {
      userId: actor.id,
      resource: certificateId,
      result: "success",
      metadata: { reason },
    });
    this.logger.warn(
      `Certificado ${certificateId} revogado por ${actor.username}`,
    );
    return this.validatePublic(certificateId);
  }
}
