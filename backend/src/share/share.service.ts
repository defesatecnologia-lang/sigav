import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from "@nestjs/common";
import { RequestContextLogger } from "../common/request-context/request-context";
import {
  Prisma,
  Share,
  User,
  ShareSecurity,
} from "../../prisma/generated/prisma/client";
import argon from "argon2";
import * as crypto from "crypto";
import dayjs from "dayjs";
import { I18nService } from "nestjs-i18n";
import { AuditEvent, AuditService } from "../audit/audit.service";
import { ConfigService } from "../config/config.service";
import { DownloadLogService } from "../download-log/download-log.service";
import { EmailService } from "../email/email.service";
import { FileService } from "../file/file.service";
import { PrismaService } from "../prisma/prisma.service";
import { ARGON2_OPTIONS } from "../constants";
import * as os from "os";
import mime from "mime-types";
import { CreateShareDTO } from "./dto/createShare.dto";
import { ShareSecurityDTO } from "./dto/shareSecurity.dto";
import { UpdateShareDTO } from "./dto/updateShare.dto";
import { ShareMapper } from "./share.mapper";
import { ShareArchiveService } from "./share-archive.service";
import { FileStorageService } from "./file-storage.service";
import { ShareValidationService } from "./domain/share-validation.service";
import { ShareTokenService } from "./domain/share-token.service";
import { MetricsService } from "../metrics/metrics.service";
import {
  CertificateService,
  CertificateFileInfo,
  CertificateShareInfo,
  CertificateSystemInfo,
  DEFAULT_ORGANIZATION,
  DEFAULT_ORGANIZATION_EMAIL,
} from "../certificate/certificate.service";
import {
  CERTIFICATE_PAYLOAD_VERSION,
  CERTIFICATE_VERSION,
  CertificateSigningService,
} from "../certificate/certificate-signing.service";
import {
  CustodyEventType,
  EvidenceCustodyService,
} from "../certificate/evidence-custody.service";
import {
  getShareOriginMissingFields,
  hasOriginKeys,
  normalizeShareOriginData,
  shareOriginSnapshot,
  SHARE_ORIGIN_FIELDS,
  type ShareOriginData,
} from "./domain/share-origin.validation";

@Injectable()
export class ShareService {
  private readonly logger = new RequestContextLogger(ShareService.name);

  constructor(
    private prisma: PrismaService,
    private fileService: FileService,
    private emailService: EmailService,
    private downloadLogService: DownloadLogService,
    private readonly i18n: I18nService,
    private shareMapper: ShareMapper,
    private archiveService: ShareArchiveService,
    private storageService: FileStorageService,
    private validationService: ShareValidationService,
    private tokenService: ShareTokenService,
    private config: ConfigService,
    private certificateService: CertificateService,
    private custodyService: EvidenceCustodyService,
    private signingService: CertificateSigningService,
    @Optional() private metrics?: MetricsService,
    @Optional() private readonly auditService?: AuditService,
  ) {}

  /** Matriz de obrigatoriedade da origem (§6.2): lança com os campos faltando. */
  private assertValidOrigin(data: ShareOriginData): void {
    const missing = getShareOriginMissingFields(data);
    if (missing.length > 0) {
      throw new BadRequestException(
        `${this.i18n.t("share.originIncomplete")}: ${missing.join(", ")}`,
      );
    }
  }

  private originFromShare(share: Share): ShareOriginData {
    const origin: Record<string, unknown> = {};
    for (const field of SHARE_ORIGIN_FIELDS) {
      origin[field] = (share as unknown as Record<string, unknown>)[field] ?? null;
    }
    return origin as ShareOriginData;
  }

  async create(share: CreateShareDTO, user?: User) {
    this.assertValidOrigin(share);
    if (share.size) {
      await this.storageService.ensureSpaceAvailable(share.size);
    }

    if (
      !(await this.validationService.validateShareIdAvailable(share.id))
        .isAvailable
    )
      throw new BadRequestException(this.i18n.t("share.idInUse"));

    if (!share.security || Object.keys(share.security).length == 0)
      share = { ...share, security: undefined as unknown as ShareSecurityDTO };

    let generatedPassword: string | undefined;

    if (share.security?.password) {
      share.security.password = await argon.hash(
        share.security.password,
        ARGON2_OPTIONS,
      );
    } else if (
      this.config.getBoolean("share.autoGeneratePassword") &&
      !share.security?.password
    ) {
      const length = this.config.getNumber("share.generatedPasswordLength");
      generatedPassword = this.generateRandomPassword(length);
      share.security = {
        ...share.security,
        password: await argon.hash(generatedPassword, ARGON2_OPTIONS),
      } as ShareSecurityDTO;
    }

    const expirationDate = this.validationService.parseExpiration(
      share.expiration,
    );
    this.validationService.validateExpiration(expirationDate, user?.isAdmin);

    this.storageService.createShareDirectory(share.id);

    const {
      size: _size,
      security: _security,
      recipients: _recipients,
      expiration: _expiration,
      ...shareData
    } = share;

    const shareTuple = await this.prisma.share.create({
      data: {
        ...shareData,
        ...normalizeShareOriginData(share),
        expiration: expirationDate,
        creator: { connect: user ? { id: user.id } : undefined },
        security: share.security
          ? {
              create: {
                password: share.security.password,
                maxViews: share.security.maxViews,
                maxDownloads: share.security.maxDownloads,
              },
            }
          : undefined,
        recipients: {
          create: share.recipients
            ? [...new Set(share.recipients)].map((email) => ({ email }))
            : [],
        },
        storageProvider: "LOCAL",
      },
      include: { files: true, recipients: true, creator: true, security: true },
    });

    this.metrics?.incSharesCreated();

    void this.auditService?.record(AuditEvent.SHARE_CREATED, {
      userId: user?.id ?? null,
      resource: shareTuple.id,
      result: "success",
    });

    return { ...shareTuple, generatedPassword };
  }

  async complete(id: string) {
    const share = await this.prisma.share.findUnique({
      where: { id },
      include: {
        files: true,
        recipients: true,
        creator: true,
        security: true,
      },
    });

    if (await this.isShareCompleted(id))
      throw new BadRequestException(this.i18n.t("share.alreadyCompleted"));

    if (!share) throw new NotFoundException(this.i18n.t("share.notFound"));

    if (share.files.length == 0)
      throw new BadRequestException(
        this.i18n.t("share.completionRequiresFile"),
      );

    // Defesa em profundidade (§6.2): a matriz vale na criação/edição e é
    // reconferida sobre os dados persistidos antes de concluir.
    this.assertValidOrigin(this.originFromShare(share));

    // Gera os certificados (PDF com hash SHA-256) e assina os vídeos antes do
    // zip, para que o archive.zip já contenha os artefatos gerados. Falhas
    // são logadas e não bloqueiam a conclusão.
    try {
      await this.generateCertificates(id);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(
        `Falha ao gerar certificado do share ${id}: ${message}`,
      );
    }

    // BUG-FIX: recarrega a lista de arquivos após generateCertificates. A
    // contagem anterior (share.files) refletia o share antes da geração de
    // certificados/assinatura — para um share com um único vídeo não eram
    // gerados o zip nem o isZipReady, quebrando o "baixar tudo".
    const filesAfterCert = await this.prisma.file.count({
      where: { shareId: id },
    });
    if (filesAfterCert > 1)
      this.archiveService
        .createZip(id)
        .then(() =>
          this.prisma.share.update({
            where: { id },
            data: { isZipReady: true },
          }),
        )
        .catch((err: unknown) => {
          const message = err instanceof Error ? err.message : String(err);
          this.logger.error(
            `Falha ao gerar certificados/zip do share ${id}: ${message}`,
            err instanceof Error ? err.stack : undefined,
          );
          return this.prisma.share.update({
            where: { id },
            data: { isZipReady: false },
          });
        });

    const emailResults = await Promise.allSettled(
      share.recipients.map((recipient) =>
        this.emailService.sendMailToShareRecipients(
          recipient.email,
          recipient.id,
          share.id,
          share.creator ?? undefined,
          share.description ?? undefined,
          share.expiration ?? undefined,
        ),
      ),
    );

    for (const result of emailResults) {
      if (result.status === "rejected") {
        this.logger.error(
          `Failed to send completion email for share ${share.id}: ${
            result.reason instanceof Error
              ? result.reason.message
              : String(result.reason)
          }`,
          result.reason instanceof Error ? result.reason.stack : undefined,
        );
      }
    }

    const updatedShare = await this.prisma.share.update({
      where: { id },
      data: { uploadLocked: true },
      include: { security: true, files: true, creator: true },
    });

    return {
      ...updatedShare,
      hasPassword: !!updatedShare.security?.password,
      maxViews: updatedShare.security?.maxViews,
      maxDownloads: updatedShare.security?.maxDownloads,
    };
  }

  async revertComplete(id: string) {
    return this.prisma.share.update({
      where: { id },
      data: { uploadLocked: false, isZipReady: false },
    });
  }

  /**
   * Gera certificados PDF (v1.1) para todos os arquivos do share.
   * Chamado no complete(); falhas por arquivo são logadas/auditadas e NÃO
   * bloqueiam a conclusão (§2.1). Ordem por arquivo (§3): FFprobe e hash
   * recebido sobre o arquivo como recebido -> comparação com o declarado ->
   * custódia (extração declarada/upload) -> embed -> hash final -> HMAC ->
   * PDF -> CertificateRecord -> evento CERTIFICADO_GERADO.
   */
  private async generateCertificates(shareId: string): Promise<void> {
    const share = await this.prisma.share.findUnique({
      where: { id: shareId },
      include: { files: true, creator: true },
    });

    if (!share || share.files.length === 0) return;

    const shareInfo: CertificateShareInfo = {
      id: share.id,
      createdAt: share.createdAt,
      ownerName: share.creator?.username ?? undefined,
      // Sem e-mail pessoal no certificado/embed (§8): contato é o institucional.
      ownerEmail: undefined,
    };

    const systemInfo = this.getSystemInfo();
    const origin = this.originFromShare(share);
    const originSnapshot = shareOriginSnapshot(origin);
    const creatorId = share.creatorId ?? null;
    const creatorName = share.creator?.username ?? null;

    let organization = DEFAULT_ORGANIZATION;
    let organizationEmail = DEFAULT_ORGANIZATION_EMAIL;
    try {
      const configuredOrg = this.config.getString("certificate.organization");
      if (configuredOrg?.trim()) organization = configuredOrg.trim();
    } catch {
      // Config ainda não semeada: padrões v1.1.
    }
    try {
      const configuredEmail = this.config.getString("certificate.organizationEmail");
      if (configuredEmail?.trim()) organizationEmail = configuredEmail.trim();
    } catch {
      // idem
    }
    let appUrl = "";
    try {
      appUrl = (this.config.getString("general.appUrl") ?? "").replace(/\/+$/, "");
    } catch {
      // general.appUrl ausente: validação segue sem URL absoluta (QR relativo).
    }

    for (const file of share.files) {
      // Skip artefatos já gerados (certificados PDF e vídeos assinados)
      if (
        file.name.endsWith(".certificado.pdf") ||
        file.name.includes(".assinado.")
      ) {
        continue;
      }

      try {
        const fileRecord = file as unknown as {
          sourceSha256?: string | null;
          createdAt?: Date;
        };
        const certificateId = crypto.randomUUID();

        // 1) Coleta pré-embed: hash recebido + FFprobe (§4.4/§5.2).
        const receivedHash = await this.certificateService.sha256OfShareFile(
          share.id,
          file.id,
        );
        const sourceSha256 = fileRecord.sourceSha256
          ? fileRecord.sourceSha256.toLowerCase()
          : null;
        const hashComparisonStatus = !sourceSha256
          ? "NAO_INFORMADO"
          : sourceSha256 === receivedHash.toLowerCase()
            ? "CONFIRMADO"
            : "DIVERGENTE";
        const hashVerifiedAt = new Date();
        const technical = await this.certificateService.collectTechnicalMetadata(
          share.id,
          file.id,
          file.name,
        );

        // 2) Embed no vídeo (só vídeo) com o código do novo certificado.
        const embedResult =
          await this.certificateService.embedCertificateInVideo(
            share.id,
            file.id,
            file.name,
            shareInfo,
            {
              precomputedOriginalHash: receivedHash,
              certificateId,
              sourceSha256,
              hashComparisonStatus,
            },
          );
        const finalHash = embedResult?.finalHash ?? null;

        // 3) Persiste integridade/metadados do arquivo (§5.2).
        await this.prisma.file
          .update({
            where: { id: file.id },
            data: {
              sha256: receivedHash,
              finalSha256: finalHash,
              hashComparisonStatus,
              hashVerifiedAt,
              technicalMetadata: JSON.stringify(technical.metadata),
              technicalMetadataStatus: technical.status,
              ...(embedResult ? { size: embedResult.finalSize } : {}),
            },
          })
          .catch((err: unknown) => {
            this.logger.warn(
              `Falha ao persistir integridade do arquivo ${file.id}: ${
                err instanceof Error ? err.message : String(err)
              }`,
            );
          });

        // 4) Custódia: extração declarada (se houver) + upload (§5.3).
        const extractionAt = origin.extractionAt
          ? origin.extractionAt instanceof Date
            ? origin.extractionAt
            : new Date(origin.extractionAt)
          : null;
        if (extractionAt && !isNaN(extractionAt.getTime())) {
          await this.custodyService.append({
            fileId: file.id,
            shareId: share.id,
            eventType: CustodyEventType.EXTRACTION,
            actorId: null,
            actorName: (origin.extractionOperatorName as string) ?? null,
            occurredAt: extractionAt,
            fileSha256: receivedHash,
            sourceSnapshot: originSnapshot,
            metadata: {
              declared: true,
              extractionTool: origin.extractionTool ?? null,
              hashComparisonStatus,
            },
          });
        }
        await this.custodyService.append({
          fileId: file.id,
          shareId: share.id,
          eventType: CustodyEventType.UPLOAD,
          actorId: creatorId,
          actorName: creatorName,
          occurredAt: fileRecord.createdAt ?? new Date(),
          fileSha256: receivedHash,
          sourceSnapshot: originSnapshot,
          metadata: { hashComparisonStatus, sourceSha256Present: !!sourceSha256 },
        });

        if (hashComparisonStatus === "DIVERGENTE") {
          // §2.1: divergência nunca é ignorada — destacada no certificado,
          // na custódia (acima) e na auditoria; não bloqueia o share.
          this.logger.warn(
            `Divergência de hash no arquivo ${file.id} do share ${share.id} (declarado != recebido)`,
          );
          void this.auditService?.record(AuditEvent.HASH_DIVERGENCE_DETECTED, {
            userId: creatorId ?? undefined,
            resource: file.id,
            result: "warning",
            metadata: { shareId: share.id, hashComparisonStatus },
          });
        }

        const custodySoFar = await this.custodyService.listForFile(file.id);

        // 5) Assinatura HMAC sobre o payload canônico (§9). Sem segredo,
        // a emissão deste arquivo falha e é auditada (§2.1).
        const issuedAt = new Date();
        const certFile: CertificateFileInfo = {
          fileName: file.name,
          sizeBytes: file.size,
          mimeType:
            mime.contentType(file.name.split(".").pop() ?? "") ||
            "application/octet-stream",
          extension: file.name.split(".").pop() ?? "",
          description: file.description ?? null,
        };
        const canonicalPayload = this.signingService.buildCanonicalPayload({
          certificateId,
          shareId: share.id,
          fileId: file.id,
          fileName: file.name,
          organization,
          organizationEmail,
          ownerName: creatorName,
          issuedAt,
          receivedSha256: receivedHash,
          finalSha256: finalHash,
          sourceSha256,
          hashComparisonStatus,
          origin,
          technicalMetadata: technical.metadata,
          technicalMetadataStatus: technical.status,
        });
        const { signature, keyVersion } =
          this.signingService.sign(canonicalPayload);
        const validationUrl = appUrl
          ? `${appUrl}/validar-certificado/${certificateId}`
          : `/validar-certificado/${certificateId}`;

        // 6) PDF (conteúdo) — o registro só é persistido após o PDF existir.
        await this.certificateService.generateCertificate(
          share.id,
          file.id,
          certFile,
          shareInfo,
          systemInfo,
          {
            originalHash: receivedHash,
            finalHash: embedResult?.finalHash,
          },
          embedResult?.finalSize,
          {
            organization,
            organizationEmail,
            origin,
            sourceSha256,
            receivedSha256: receivedHash,
            finalSha256: finalHash,
            hashComparisonStatus,
            hashVerifiedAt,
            technicalMetadata: technical.metadata,
            technicalMetadataStatus: technical.status,
            custodyEvents: custodySoFar.map((event) => ({
              eventType: event.eventType,
              occurredAt: event.occurredAt,
              actorName: event.actorName,
            })),
            certificate: {
              id: certificateId,
              issuedAt,
              signature,
              validationUrl,
            },
          },
        );

        // 7) Registro assinado + evento de custódia da emissão (§5.4).
        await this.prisma.certificateRecord.create({
          data: {
            id: certificateId,
            fileId: file.id,
            shareId: share.id,
            certificateVersion: CERTIFICATE_VERSION,
            payloadVersion: CERTIFICATE_PAYLOAD_VERSION,
            signedPayload: canonicalPayload,
            signatureHmac: signature,
            keyVersion,
            issuedAt,
          },
        });
        await this.custodyService.append({
          fileId: file.id,
          shareId: share.id,
          eventType: CustodyEventType.CERTIFICATE_ISSUED,
          actorId: creatorId,
          actorName: creatorName,
          occurredAt: issuedAt,
          fileSha256: receivedHash,
          metadata: { certificateId, hashComparisonStatus },
        });
        void this.auditService?.record(AuditEvent.CERTIFICATE_ISSUED, {
          userId: creatorId ?? undefined,
          resource: certificateId,
          result: "success",
          metadata: { shareId: share.id, fileId: file.id, hashComparisonStatus },
        });
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        this.logger.error(
          `Falha ao gerar certificado do arquivo ${file.id} do share ${shareId}: ${message}`,
          err instanceof Error ? err.stack : undefined,
        );
        void this.auditService?.record(
          AuditEvent.CERTIFICATE_GENERATION_FAILED,
          {
            userId: creatorId ?? undefined,
            resource: file.id,
            result: "failure",
            metadata: { shareId, error: message },
          },
        );
      }
    }
  }

  private getSystemInfo(): CertificateSystemInfo {
    return {
      platform: `${os.platform()} ${os.release()}`,
      serverName: os.hostname(),
    };
  }

  async getShares(page: number, perPage: number) {
    const [shares, total] = await Promise.all([
      this.prisma.share.findMany({
        orderBy: { expiration: "desc" },
        include: {
          files: true,
          creator: true,
          security: true,
          recipients: true,
        },
        skip: (page - 1) * perPage,
        take: perPage,
      }),
      this.prisma.share.count(),
    ]);

    return {
      items: shares.map((share) => this.shareMapper.transformShare(share)),
      total,
      page,
      perPage,
    };
  }

  async getSharesByUser(userId: string, page: number, perPage: number) {
    const where = {
      creator: { id: userId },
      OR: [
        { expiration: { gt: new Date() } },
        { expiration: { equals: null } },
      ],
    };

    const [shares, total] = await Promise.all([
      this.prisma.share.findMany({
        where,
        orderBy: { expiration: "desc" },
        include: {
          recipients: true,
          files: true,
          security: true,
          creator: true,
        },
        skip: (page - 1) * perPage,
        take: perPage,
      }),
      this.prisma.share.count({ where }),
    ]);

    return {
      items: shares.map((share) => this.shareMapper.transformShare(share)),
      total,
      page,
      perPage,
    };
  }

  async get(id: string) {
    const share = await this.prisma.share.findUnique({
      where: { id },
      include: {
        files: { orderBy: { name: "asc" } },
        creator: true,
        security: true,
      },
    });

    if (share?.removedReason)
      throw new NotFoundException(share.removedReason, "share_removed");

    if (!share)
      throw new NotFoundException(this.i18n.t("share.notFound"));

    return this.shareMapper.transformShare(share);
  }

  async getMetaData(id: string) {
    const share = await this.prisma.share.findUnique({ where: { id } });

    if (!share || !share.uploadLocked)
      throw new NotFoundException(this.i18n.t("share.notFound"));

    return share;
  }

  async remove(
    shareId: string,
    isDeleterAdmin = false,
    actor?: {
      userId?: string;
      username?: string;
      ip: string;
      userAgent?: string | null;
      authMethod?: string | null;
      referer?: string | null;
    },
  ) {
    const share = await this.prisma.share.findUnique({
      where: { id: shareId },
      select: {
        id: true,
        creatorId: true,
        name: true,
        creator: { select: { username: true } },
        files: { select: { id: true, name: true, size: true } },
      },
    });

    if (!share) throw new NotFoundException(this.i18n.t("share.notFound"));

    this.validationService.validateCreatorAccess(
      share,
      isDeleterAdmin,
      "delete",
    );

    if (actor) {
      for (const file of share.files ?? []) {
        void this.downloadLogService.record({
          shareId,
          fileId: file.id,
          fileName: file.name,
          fileSize: file.size.toString(),
          shareName: share.name ?? null,
          creatorUsername: share.creator?.username ?? null,
          authMethod: actor.authMethod ?? null,
          referer: actor.referer ?? null,
          userId: actor.userId,
          username: actor.username,
          ip: actor.ip,
          userAgent: actor.userAgent ?? null,
          success: true,
          event: "delete",
        });
      }
    }

    await this.fileService.deleteAllFiles(shareId);
    await this.prisma.share.delete({ where: { id: shareId } });

    void this.auditService?.record(AuditEvent.SHARE_REVOKED, {
      userId: share.creatorId ?? undefined,
      resource: shareId,
      result: "success",
      metadata: { action: "deleted" },
    });
  }

  async expire(shareId: string) {
    const share = await this.prisma.share.findUnique({
      where: { id: shareId },
    });

    if (!share) throw new NotFoundException(this.i18n.t("share.notFound"));

    this.validationService.validateCreatorAccess(share, false, "expire");

    await this.prisma.share.update({
      where: { id: shareId },
      data: { expiration: dayjs().toDate() },
    });

    void this.auditService?.record(AuditEvent.SHARE_REVOKED, {
      userId: share.creatorId ?? undefined,
      resource: shareId,
      result: "success",
    });
  }

  async update(
    shareId: string,
    body: UpdateShareDTO,
    user?: User,
    share?: Share & { security?: ShareSecurity },
  ) {
    const currentShare =
      share ||
      (await this.prisma.share.findUnique({
        where: { id: shareId },
        include: { security: true },
      }));

    if (!currentShare)
      throw new NotFoundException(this.i18n.t("share.notFound"));

    const isUpdaterAdmin = user?.isAdmin === true;
    this.validationService.validateCreatorAccess(
      currentShare,
      isUpdaterAdmin,
      "update",
    );

    let expirationDate: Date | null | undefined;
    if (body.expiration !== undefined) {
      expirationDate = this.validationService.parseExpiration(body.expiration);
      this.validationService.validateExpiration(expirationDate, isUpdaterAdmin);
    }

    // Origem da evidência (§6.2/§2.1): após a conclusão, qualquer campo de
    // origem presente no corpo é rejeitado no backend (não só na interface).
    // Antes da conclusão, a edição valida a matriz sobre os dados mesclados.
    const bodyHasOrigin = hasOriginKeys(
      body as unknown as Record<string, unknown>,
    );
    if (bodyHasOrigin && currentShare.uploadLocked) {
      throw new BadRequestException(this.i18n.t("share.originLocked"));
    }
    let originUpdate: ReturnType<typeof normalizeShareOriginData> | undefined;
    if (bodyHasOrigin) {
      const merged: ShareOriginData = {
        ...this.originFromShare(currentShare),
      };
      for (const field of SHARE_ORIGIN_FIELDS) {
        const value = (body as unknown as Record<string, unknown>)[field];
        if (value !== undefined)
          (merged as unknown as Record<string, unknown>)[field] = value;
      }
      this.assertValidOrigin(merged);
      originUpdate = normalizeShareOriginData(merged);
    }

    const data: Prisma.ShareUpdateInput = {
      name: body.name !== undefined ? body.name || null : undefined,
      description:
        body.description !== undefined ? body.description || null : undefined,
      expiration: expirationDate,
      ...(originUpdate ?? {}),
    };

    await this.prisma.share.update({ where: { id: shareId }, data });

    if (body.security) {
      await this.updateSecurity(
        shareId,
        body,
        currentShare.security ?? undefined,
      );
    }

    const updatedShare = await this.prisma.share.findUnique({
      where: { id: shareId },
      include: { creator: true, files: true, recipients: true, security: true },
    });

    if (!updatedShare)
      throw new NotFoundException(this.i18n.t("share.notFound"));
    return this.shareMapper.transformShare(updatedShare);
  }

  private async updateSecurity(
    shareId: string,
    body: UpdateShareDTO,
    currentSecurity?: ShareSecurity,
  ) {
    if (!body.security) return;

    const nextPassword = body.security.removePassword
      ? null
      : body.security.password
        ? await argon.hash(body.security.password, ARGON2_OPTIONS)
        : currentSecurity?.password;
    const nextMaxViews =
      body.security.maxViews !== undefined
        ? body.security.maxViews
        : currentSecurity?.maxViews;
    const nextMaxDownloads =
      body.security.maxDownloads !== undefined
        ? body.security.maxDownloads
        : currentSecurity?.maxDownloads;

    if (
      nextPassword == null &&
      nextMaxViews == null &&
      nextMaxDownloads == null
    ) {
      if (currentSecurity) {
        await this.prisma.shareSecurity.delete({ where: { shareId } });
      }
      return;
    }

    await this.prisma.shareSecurity.upsert({
      where: { shareId },
      create: {
        shareId,
        password: nextPassword,
        maxViews: nextMaxViews,
        maxDownloads: nextMaxDownloads,
      },
      update: {
        password: nextPassword,
        maxViews: nextMaxViews,
        maxDownloads: nextMaxDownloads,
      },
    });

    // SEC-07 §23: troca de senha invalida todos os share tokens emitidos com a
    // senha anterior (revogação em lote; o histórico fica para auditoria).
    if (nextPassword !== currentSecurity?.password) {
      await this.tokenService.revokeAllForShare(shareId);
    }
  }

  async isShareCompleted(id: string) {
    const share = await this.prisma.share.findUnique({ where: { id } });
    return share?.uploadLocked ?? false;
  }

  // SEC-V1/V2: `increaseViewCount` foi removido — a contagem de views é
  // autoridade do StreamViewCounterService (entrega de stream, server-side,
  // uma vez por identidade). POST /view permanece só como log analítico.

  async reloadShareViews(
    share: Share & { security?: { maxViews: number | null } | null },
  ) {
    const fresh = await this.prisma.share.findUnique({
      where: { id: share.id },
      select: { views: true },
    });
    if (fresh) {
      share.views = fresh.views;
    }
  }

  async recordViewExceeded(
    shareId: string,
    ip?: string,
    userAgent?: string | null,
    context?: {
      shareName?: string | null;
      creatorUsername?: string | null;
      authMethod?: string | null;
      referer?: string | null;
    },
  ) {
    void this.downloadLogService.record({
      shareId,
      fileName: shareId,
      shareName: context?.shareName ?? null,
      creatorUsername: context?.creatorUsername ?? null,
      authMethod: context?.authMethod ?? null,
      referer: context?.referer ?? null,
      ip: ip ?? "unknown",
      userAgent: userAgent ?? null,
      success: false,
      reason: "maxViewsExceeded",
      event: "view",
    });
  }

  async getShareToken(
    shareId: string,
    password: string,
    context?: { ip?: string; userAgent?: string | null },
  ) {
    const share = await this.prisma.share.findFirst({
      where: { id: shareId },
      include: { security: true },
    });

    if (!share) throw new NotFoundException(this.i18n.t("share.notFound"));

    if (share.security?.password) {
      if (!password) {
        throw new ForbiddenException({
          message: this.i18n.t("file.passwordProtected"),
          error: "share_password_required",
        });
      }

      const isPasswordValid = await argon.verify(
        share.security.password,
        password,
      );
      if (!isPasswordValid) {
        if (context) {
          void this.downloadLogService.record({
            shareId,
            fileName: share.name ?? shareId,
            ip: context.ip ?? "unknown",
            userAgent: context.userAgent ?? null,
            success: false,
            reason: "wrong password",
            event: "view",
          });
        }
        throw new ForbiddenException({
          message: this.i18n.t("share.wrongPassword"),
          error: "wrong_password",
        });
      }
    }

    if (share.security?.maxViews && share.security.maxViews <= share.views) {
      if (context) {
        void this.downloadLogService.record({
          shareId,
          fileName: share.name ?? shareId,
          ip: context.ip ?? "unknown",
          userAgent: context.userAgent ?? null,
          success: false,
          reason: "maxViewsExceeded",
          event: "view",
        });
      }
      throw new ForbiddenException({
        message: this.i18n.t("share.maxViewsExceeded"),
        error: "share_max_views_exceeded",
      });
    }

    const token = await this.tokenService.generateShareToken(
      { id: share.id, expiration: share.expiration },
      context,
    );
    return token;
  }

  async verifyShareToken(
    share: Share & { security?: ShareSecurity },
    token: string,
  ) {
    return this.tokenService.verifyShareToken(share, token);
  }

  async isShareIdAvailable(id: string) {
    return this.validationService.validateShareIdAvailable(id);
  }

  private generateRandomPassword(length: number): string {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
    // randomInt é uniforme (rejection sampling interno) — sem o viés de
    // módulo de bytes % len apontado pelo CodeQL (issue #41).
    return Array.from(
      { length },
      () => chars[crypto.randomInt(0, chars.length)],
    ).join("");
  }
}
