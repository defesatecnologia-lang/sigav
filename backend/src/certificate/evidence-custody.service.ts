import { Injectable, Logger } from "@nestjs/common";
import { createHash } from "crypto";
import { Prisma } from "../../prisma/generated/prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { stableStringify } from "./canonical-json";

/**
 * Cadeia de custódia da evidência (v1.1, §5.3): eventos append-only por
 * arquivo, encadeados por SHA-256 com `sequence` determinística (atribuída
 * dentro da transação que lê o predecessor). Não existem endpoints/métodos
 * de edição ou exclusão — a garantia é da camada de serviço.
 *
 * Valores de eventType (vocabulário do plano, ASCII): EXTRACAO (extração
 * declarada), LACRE, TRANSFERENCIA, UPLOAD, CERTIFICADO_GERADO,
 * CERTIFICADO_VALIDADO (só validação autenticada interna),
 * CERTIFICADO_REVOGADO (só administrador). A consulta pública via QR NÃO
 * gera evento.
 */
export const CustodyEventType = {
  EXTRACTION: "EXTRACAO",
  SEALING: "LACRE",
  TRANSFER: "TRANSFERENCIA",
  UPLOAD: "UPLOAD",
  CERTIFICATE_ISSUED: "CERTIFICADO_GERADO",
  CERTIFICATE_VALIDATED: "CERTIFICADO_VALIDADO",
  CERTIFICATE_REVOKED: "CERTIFICADO_REVOGADO",
} as const;

export type CustodyEventTypeValue =
  (typeof CustodyEventType)[keyof typeof CustodyEventType];

export interface AppendCustodyEventInput {
  fileId: string;
  shareId: string;
  eventType: CustodyEventTypeValue | string;
  actorId?: string | null;
  actorName?: string | null;
  occurredAt: Date;
  description?: string | null;
  sourceSnapshot?: Record<string, unknown> | null;
  fileSha256?: string | null;
  metadata?: Record<string, unknown> | null;
}

const GENESIS_HASH = "0".repeat(64);

@Injectable()
export class EvidenceCustodyService {
  private readonly logger = new Logger(EvidenceCustodyService.name);

  constructor(private readonly prisma: PrismaService) {}

  private canonicalFor(event: {
    fileId: string;
    shareId: string;
    sequence: number;
    eventType: string;
    actorId: string | null;
    actorName: string | null;
    occurredAt: Date;
    createdAt: Date;
    description: string | null;
    sourceSnapshot: string | null;
    fileSha256: string | null;
    previousEventHash: string;
    metadata: string | null;
  }): string {
    return stableStringify({
      fileId: event.fileId,
      shareId: event.shareId,
      sequence: event.sequence,
      eventType: event.eventType,
      actorId: event.actorId,
      actorName: event.actorName,
      occurredAt: event.occurredAt.toISOString(),
      createdAt: event.createdAt.toISOString(),
      description: event.description,
      sourceSnapshot: event.sourceSnapshot,
      fileSha256: event.fileSha256,
      previousEventHash: event.previousEventHash,
      metadata: event.metadata,
    });
  }

  private computeEventHash(previousHash: string, canonical: string): string {
    return createHash("sha256").update(previousHash + canonical).digest("hex");
  }

  /**
   * Acrescenta um evento ao fim da cadeia do arquivo. Em corrida
   * (UNIQUE fileId+sequence), relê o predecessor e tenta de novo.
   */
  async append(input: AppendCustodyEventInput) {
    const sourceSnapshot = input.sourceSnapshot
      ? stableStringify(input.sourceSnapshot)
      : null;
    const metadata = input.metadata ? stableStringify(input.metadata) : null;

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await this.prisma.$transaction(async (tx) => {
          const last = await tx.evidenceCustodyEvent.findFirst({
            where: { fileId: input.fileId },
            orderBy: { sequence: "desc" },
            select: { sequence: true, eventHash: true },
          });
          const sequence = (last?.sequence ?? 0) + 1;
          const previousEventHash = last?.eventHash ?? GENESIS_HASH;
          const createdAt = new Date();
          const canonical = this.canonicalFor({
            fileId: input.fileId,
            shareId: input.shareId,
            sequence,
            eventType: input.eventType,
            actorId: input.actorId ?? null,
            actorName: input.actorName ?? null,
            occurredAt: input.occurredAt,
            createdAt,
            description: input.description ?? null,
            sourceSnapshot,
            fileSha256: input.fileSha256 ?? null,
            previousEventHash,
            metadata,
          });
          const eventHash = this.computeEventHash(previousEventHash, canonical);
          return tx.evidenceCustodyEvent.create({
            data: {
              fileId: input.fileId,
              shareId: input.shareId,
              sequence,
              eventType: input.eventType,
              actorId: input.actorId ?? null,
              actorName: input.actorName ?? null,
              occurredAt: input.occurredAt,
              createdAt,
              description: input.description ?? null,
              sourceSnapshot,
              fileSha256: input.fileSha256 ?? null,
              previousEventHash,
              eventHash,
              metadata,
            },
          });
        });
      } catch (err: unknown) {
        const conflict =
          err instanceof Prisma.PrismaClientKnownRequestError &&
          err.code === "P2002";
        if (!conflict || attempt === 2) throw err;
        this.logger.warn(
          `Corrida de sequence na custódia do arquivo ${input.fileId}; nova tentativa`,
        );
      }
    }
    throw new Error("Não foi possível acrescentar evento de custódia");
  }

  async listForFile(fileId: string) {
    return this.prisma.evidenceCustodyEvent.findMany({
      where: { fileId },
      orderBy: { sequence: "asc" },
    });
  }

  /** Recomputa a cadeia inteira do arquivo (integridade interna/testes). */
  async verifyChain(fileId: string): Promise<boolean> {
    const events = await this.listForFile(fileId);
    let previous = GENESIS_HASH;
    for (const event of events) {
      if (event.previousEventHash !== previous) return false;
      const canonical = this.canonicalFor({
        fileId: event.fileId,
        shareId: event.shareId,
        sequence: event.sequence,
        eventType: event.eventType,
        actorId: event.actorId,
        actorName: event.actorName,
        occurredAt: event.occurredAt,
        createdAt: event.createdAt,
        description: event.description,
        sourceSnapshot: event.sourceSnapshot,
        fileSha256: event.fileSha256,
        previousEventHash: event.previousEventHash ?? GENESIS_HASH,
        metadata: event.metadata,
      });
      if (this.computeEventHash(previous, canonical) !== event.eventHash) {
        return false;
      }
      previous = event.eventHash ?? previous;
    }
    return true;
  }
}
