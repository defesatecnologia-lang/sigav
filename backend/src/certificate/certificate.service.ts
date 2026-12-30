import { Inject, Injectable, Logger, Optional } from "@nestjs/common";
import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";
import { execFile } from "child_process";
import { promisify } from "util";
import PDFDocument from "pdfkit";
import QRCode from "qrcode";
import dayjs from "dayjs";
import mime from "mime-types";
import type { PluginFunc } from "dayjs";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";
import "dayjs/locale/pt-br";
import { ConfigService } from "../config/config.service";
import { IUploadRepository } from "../storage/upload-repository.interface";
import { CERTIFICATE_ASSETS_DIRECTORY } from "../constants";
import { PrismaService } from "../prisma/prisma.service";
import type { ShareOriginData } from "../share/domain/share-origin.validation";

dayjs.extend(utc as PluginFunc);
dayjs.extend(timezone as PluginFunc);

// Os certificados exibem horário de Brasília (UTC-3) independentemente do
// fuso do servidor (ex.: o container roda em UTC).
const BRASILIA_TIMEZONE = "America/Sao_Paulo";

export const DEFAULT_ORGANIZATION = "Secretaria de Defesa Social";
export const DEFAULT_ORGANIZATION_EMAIL = "defesa.social@londrina.pr.gov.br";

export interface CertificateFileInfo {
  fileName: string;
  sizeBytes: number | bigint;
  mimeType: string;
  extension: string;
  description?: string | null;
}

export interface CertificateShareInfo {
  id: string;
  createdAt: Date;
  ownerName?: string;
  ownerEmail?: string;
}

export interface CertificateSystemInfo {
  platform: string;
  serverName: string;
}

export interface CertificateEmbedResult {
  originalHash: string;
  finalHash?: string;
  finalSize?: number;
}

export interface CertificateEmbedOptions {
  precomputedOriginalHash?: string;
  certificateId?: string;
  sourceSha256?: string | null;
  hashComparisonStatus?: string | null;
}

export interface TechnicalMetadataResult {
  status: "OK" | "NAO_APLICAVEL" | "FALHA";
  metadata: Record<string, unknown>;
}

export interface CertificateCustodySummary {
  eventType: string;
  occurredAt: Date;
  actorName?: string | null;
}

export interface CertificateGenerateOptions {
  organization?: string;
  organizationEmail?: string;
  origin?: ShareOriginData;
  sourceSha256?: string | null;
  receivedSha256?: string;
  finalSha256?: string | null;
  hashComparisonStatus?: string | null;
  hashVerifiedAt?: Date | null;
  technicalMetadata?: Record<string, unknown> | null;
  technicalMetadataStatus?: string | null;
  custodyEvents?: CertificateCustodySummary[];
  certificate?: {
    id: string;
    issuedAt: Date;
    signature: string;
    validationUrl: string;
  };
}

const FONT = "Helvetica";
const FONT_BOLD = "Helvetica-Bold";

const execFileAsync = promisify(execFile);

const VIDEO_EXTENSIONS = new Set([
  ".mp4",
  ".mov",
  ".m4v",
  ".mkv",
  ".webm",
  ".avi",
  ".flv",
  ".wmv",
  ".mpg",
  ".mpeg",
]);

const AUDIO_EXTENSIONS = new Set([
  ".mp3",
  ".wav",
  ".flac",
  ".ogg",
  ".aac",
  ".wma",
  ".m4a",
  ".opus",
]);

const CUSTODY_LABELS: Record<string, string> = {
  EXTRACAO: "EXTRAÇÃO",
  LACRE: "LACRE",
  TRANSFERENCIA: "TRANSFERÊNCIA",
  UPLOAD: "UPLOAD",
  CERTIFICADO_GERADO: "CERTIFICADO GERADO",
  CERTIFICADO_VALIDADO: "CERTIFICADO VALIDADO",
  CERTIFICADO_REVOGADO: "CERTIFICADO REVOGADO",
};

function custodyLabel(eventType: string): string {
  return CUSTODY_LABELS[eventType] ?? eventType.replaceAll("_", " ");
}

function formatBrasilia(date: Date): string {
  return dayjs(date)
    .tz(BRASILIA_TIMEZONE)
    .locale("pt-br")
    .format("DD [de] MMMM [de] YYYY, HH:mm:ss");
}

function parseFrameRate(rate: unknown): number | null {
  if (typeof rate !== "string") return null;
  const [num, den] = rate.split("/").map(Number);
  if (!num || !den) return null;
  return Math.round((num / den) * 1000) / 1000;
}

@Injectable()
export class CertificateService {
  private readonly logger = new Logger(CertificateService.name);

  constructor(
    @Inject(IUploadRepository)
    private readonly repository: IUploadRepository,
    private readonly prisma: PrismaService,
    @Optional() private readonly config?: ConfigService,
  ) {}

  private institution(): { organization: string; organizationEmail: string } {
    let organization = DEFAULT_ORGANIZATION;
    let organizationEmail = DEFAULT_ORGANIZATION_EMAIL;
    try {
      const fromConfig = this.config?.getString("certificate.organization");
      if (fromConfig?.trim()) organization = fromConfig.trim();
    } catch {
      // Config ainda não semeada (banco legado): usa os padrões v1.1.
    }
    try {
      const fromConfig = this.config?.getString(
        "certificate.organizationEmail",
      );
      if (fromConfig?.trim()) organizationEmail = fromConfig.trim();
    } catch {
      // idem
    }
    return { organization, organizationEmail };
  }

  /**
   * Gera o hash SHA-256 de um arquivo no diretório do share.
   */
  async sha256OfShareFile(shareId: string, fileId: string): Promise<string> {
    return this.sha256OfRelativePath(`${shareId}/${fileId}`);
  }

  private async sha256OfRelativePath(relativePath: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const hash = crypto.createHash("sha256");
      const stream = this.repository.createReadStream(relativePath);
      stream.on("error", reject);
      stream.on("data", (chunk) => hash.update(chunk));
      stream.on("end", () => resolve(hash.digest("hex")));
    });
  }

  /**
   * Metadados técnicos (§4.4): FFprobe sobre o arquivo COMO RECEBIDO (antes
   * do embed). Nunca lança: falha vira status FALHA e não-AV vira
   * NAO_APLICAVEL (o certificado nunca afirma metadados inexistentes).
   */
  async collectTechnicalMetadata(
    shareId: string,
    fileId: string,
    fileName: string,
  ): Promise<TechnicalMetadataResult> {
    const ext = path.extname(fileName).toLowerCase();
    const mimeType =
      mime.contentType(fileName.split(".").pop() ?? "") ||
      "application/octet-stream";
    const isAv =
      VIDEO_EXTENSIONS.has(ext) ||
      AUDIO_EXTENSIONS.has(ext) ||
      mimeType.startsWith("video/") ||
      mimeType.startsWith("audio/");

    if (!isAv) {
      return {
        status: "NAO_APLICAVEL",
        metadata: { extension: ext.replace(/^\./, ""), mimeType },
      };
    }

    try {
      const srcPath = this.repository.resolveAbsoluteFile(
        `${shareId}/${fileId}`,
      );
      const { stdout } = await execFileAsync(
        "ffprobe",
        [
          "-v",
          "error",
          "-show_streams",
          "-show_format",
          "-of",
          "json",
          srcPath,
        ],
        { timeout: 60_000, maxBuffer: 4 * 1024 * 1024 },
      );
      const parsed = JSON.parse(stdout) as {
        streams?: Array<Record<string, unknown>>;
        format?: Record<string, unknown>;
      };
      const streams = parsed.streams ?? [];
      const video = streams.find((s) => s.codec_type === "video");
      const audio = streams.find((s) => s.codec_type === "audio");
      const format = parsed.format ?? {};
      const tags = (format.tags ?? {}) as Record<string, unknown>;

      const metadata: Record<string, unknown> = {
        format: (format.format_name as string) ?? null,
        durationSeconds:
          format.duration != null ? Number(format.duration) : null,
        sizeBytes: format.size != null ? Number(format.size) : null,
        bitRate: format.bit_rate != null ? Number(format.bit_rate) : null,
        creationTime: (tags.creation_time as string) ?? null,
        mimeType,
      };
      if (video) {
        metadata.video = {
          codec: video.codec_name ?? null,
          width: video.width ?? null,
          height: video.height ?? null,
          fps: parseFrameRate(video.avg_frame_rate ?? video.r_frame_rate),
        };
      }
      if (audio) {
        metadata.audio = { codec: audio.codec_name ?? null };
      }
      // Remove nulos para o JSON persistido/impresso ficar enxuto.
      for (const key of Object.keys(metadata)) {
        if (metadata[key] == null) delete metadata[key];
      }
      return { status: "OK", metadata };
    } catch (err: unknown) {
      this.logger.warn(
        `FFprobe falhou para ${shareId}/${fileId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return {
        status: "FALHA",
        metadata: {
          extension: ext.replace(/^\./, ""),
          mimeType,
          error:
            err instanceof Error
              ? err.message.slice(0, 200)
              : String(err).slice(0, 200),
        },
      };
    }
  }

  /**
   * Embutir os metadados de certificação no próprio vídeo (in place): o
   * arquivo original é substituído pela versão com metadados, mantendo o mesmo
   * File record e o mesmo nome. O hash original (pré-embutido) e o hash final
   * (compartilhado) são retornados para constarem no certificado PDF.
   * O comentário embutido NÃO contém e-mail pessoal do responsável (§8).
   * Para arquivos que não são vídeo, não faz nada (retorna undefined).
   */
  async embedCertificateInVideo(
    shareId: string,
    fileId: string,
    fileName: string,
    share: CertificateShareInfo,
    options: CertificateEmbedOptions = {},
  ): Promise<CertificateEmbedResult | undefined> {
    const originalHash =
      options.precomputedOriginalHash ??
      (await this.sha256OfShareFile(shareId, fileId));
    const ext = path.extname(fileName).toLowerCase();

    if (!VIDEO_EXTENSIONS.has(ext)) {
      this.logger.warn(
        `extensão "${ext}" do arquivo ${fileId} não suporta assinatura de vídeo; pulando`,
      );
      return undefined;
    }

    const verificationCode =
      options.certificateId ??
      (() => {
        const derived = crypto
          .createHash("sha256")
          .update(`${share.id}:${fileId}`)
          .digest("hex")
          .slice(0, 36);
        return `${derived.slice(0, 8)}-${derived.slice(8, 12)}-${derived.slice(12, 16)}-${derived.slice(16, 20)}-${derived.slice(20, 32)}`;
      })();

    const commentParts = [
      "Certificado de autenticidade",
      `Código: ${verificationCode}`,
      `Hash SHA-256 (original): ${originalHash}`,
      ...(options.sourceSha256
        ? [`Hash SHA-256 (declarado na origem): ${options.sourceSha256}`]
        : []),
      `Share: ${share.id}`,
      `Proprietário: ${share.ownerName ?? "—"}`,
    ];
    const comment = commentParts.join(" | ");

    const srcRelPath = `${shareId}/${fileId}`;
    const outRelPath = `${shareId}/${fileId}.signed-tmp${ext}`;
    // SEC-PATH: resolução via repository para passar pelo containment check.
    const srcPath = this.repository.resolveAbsoluteFile(srcRelPath);
    const outPath = this.repository.resolveAbsoluteFile(outRelPath);

    const baseArgs = [
      "-y",
      "-i",
      srcPath,
      "-metadata",
      `title=${fileName} (certificado)`,
      "-metadata",
      `comment=${comment}`,
      "-c",
      "copy",
    ];

    try {
      await execFileAsync("ffmpeg", [...baseArgs, outPath], {
        timeout: 120_000,
      });
      this.logger.log(
        `Vídeo ${shareId}/${fileId} com metadados embutidos (${outRelPath})`,
      );
    } catch (metaErr) {
      this.logger.error(
        `ffmpeg falhou ao embutir metadados no vídeo ${shareId}/${fileId}: ${
          metaErr instanceof Error ? metaErr.message : String(metaErr)
        }`,
      );
      await this.repository.unlinkIfExists(outRelPath);
      return undefined;
    }

    const stats = await this.repository.statFile(outRelPath);
    const finalHash = await this.sha256OfRelativePath(outRelPath);

    // Substitui o arquivo original pela versão com metadados (mesmo File record).
    await this.repository.moveFile(outRelPath, srcRelPath);

    await this.prisma.file.update({
      where: { id: fileId },
      data: { size: stats.size, sha256: originalHash },
    });

    this.logger.log(
      `Vídeo ${shareId}/${fileId} certificado com metadados embutidos (${srcRelPath})`,
    );
    return { originalHash, finalHash, finalSize: stats.size };
  }

  private roundRect(
    doc: PDFKit.PDFDocument,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number,
  ) {
    doc
      .moveTo(x + r, y)
      .lineTo(x + w - r, y)
      .quadraticCurveTo(x + w, y, x + w, y + r)
      .lineTo(x + w, y + h - r)
      .quadraticCurveTo(x + w, y + h, x + w - r, y + h)
      .lineTo(x + r, y + h)
      .quadraticCurveTo(x, y + h, x, y + h - r)
      .lineTo(x, y + r)
      .quadraticCurveTo(x, y, x + r, y)
      .fill();
  }

  /**
   * Gera o certificado em PDF (layout v1.1, §8) replicando o modelo visual
   * existente. Salva em {shareId}/{fileId}.certificado.pdf dentro do
   * diretório do share. Retorna o caminho relativo e o hash recebido.
   * Seções de origem/dispositivo são omitidas quando não informadas.
   * O certificado é sempre de página única (como no modelo anterior): as
   * linhas são medidas antes da renderização e a densidade é reduzida até
   * caber em uma página A4, com as chaves de hash do modelo anterior
   * ("Hash SHA-256:" e "Hash final (pós-metadados):").
   */
  async generateCertificate(
    shareId: string,
    fileId: string,
    file: CertificateFileInfo,
    share: CertificateShareInfo,
    system: CertificateSystemInfo,
    hashes?: { originalHash?: string; finalHash?: string },
    finalSizeBytes?: number | bigint,
    options: CertificateGenerateOptions = {},
  ): Promise<{ relativePath: string; hash: string }> {
    const institutional = this.institution();
    const organization =
      options.organization?.trim() || institutional.organization;
    const organizationEmail =
      options.organizationEmail?.trim() || institutional.organizationEmail;

    const receivedHash =
      options.receivedSha256 ??
      hashes?.originalHash ??
      (await this.sha256OfShareFile(shareId, fileId));
    const finalHash =
      options.finalSha256 ??
      (hashes?.finalHash && hashes.finalHash !== receivedHash
        ? hashes.finalHash
        : undefined);
    const hashComparisonStatus =
      options.hashComparisonStatus ??
      (options.sourceSha256
        ? options.sourceSha256.toLowerCase() === receivedHash.toLowerCase()
          ? "CONFIRMADO"
          : "DIVERGENTE"
        : "NAO_INFORMADO");

    const relativePath = `${shareId}/${fileId}.certificado.pdf`;
    this.repository.createShareDirectory(shareId);

    const now = new Date();
    const nowLabel = formatBrasilia(now);
    const shareCreated = formatBrasilia(share.createdAt);
    const issuedAt = options.certificate?.issuedAt ?? now;
    const issuedLabel = formatBrasilia(issuedAt);

    const stream = this.repository.createWriteStream(relativePath);
    const doc = new PDFDocument({
      size: "A4",
      layout: "portrait",
      margin: 50,
      info: {
        Title: `Certificado de Autenticidade - ${file.fileName}`,
        Author: organization,
        Subject: "Certificado de arquivo enviado",
      },
    });
    doc.pipe(stream);

    const pageWidth = doc.page.width;
    const pageHeight = doc.page.height;
    const margin = 50;
    const contentWidth = pageWidth - margin * 2;

    const drawFooter = () => {
      doc.fillColor("#999999").fontSize(8).font(FONT);
      doc.text(
        `Certificado gerado em ${nowLabel} — horário de Brasília - Brasil`,
        margin,
        pageHeight - margin - 12,
        { align: "center", width: contentWidth, lineBreak: false },
      );
    };

    // Página ÚNICA (como no modelo anterior): nenhum addPage/pageBreak é
    // emitido — o conteúdo é compactado (fontes/espaçamentos e campos
    // fundidos em uma linha) para caber em uma página A4, inclusive com a
    // origem completa. NÃO registrar handler de pageAdded aqui: o rodapé
    // desenhado pelo handler movia doc.y para o fim da página e cada linha
    // seguinte quebrava para uma página nova (certificado com dezenas de
    // páginas, com a verificação órfã no fim).
    doc.rect(0, 0, pageWidth, pageHeight).fill("#F5FBF9");
    doc.rect(0, 0, pageWidth, 18).fill("#2E8B8B");

    const centerText = (
      text: string,
      optionsAt: {
        fontSize?: number;
        color?: string;
        bold?: boolean;
        y?: number;
      } = {},
    ) => {
      const { fontSize = 10, color = "#333333", bold = false } = optionsAt;
      const y = optionsAt.y ?? doc.y;
      doc
        .font(bold ? FONT_BOLD : FONT)
        .fillColor(color)
        .fontSize(fontSize)
        .text(text, margin, y, {
          align: "center",
          width: contentWidth,
          lineBreak: true,
        });
      doc.y =
        y +
        doc.heightOfString(text, {
          width: contentWidth,
          lineBreak: true,
        }) +
        2;
    };

    // Cabeçalho padrão: logo + texto (organização da config) + brasão da
    // Guarda Municipal de Londrina, com o nome centralizado na linha abaixo.
    const logoPath = path.join(CERTIFICATE_ASSETS_DIRECTORY, "logo_pml_fb.png");
    const brasaoPath = path.join(
      CERTIFICATE_ASSETS_DIRECTORY,
      "Brasao_GML.png",
    );

    const brasaoH = 36;
    const brasaoW = (brasaoH * 820) / 963; // 820x963
    const headerGap = 16;
    const headerText = organization.toUpperCase();
    let headerTextSize = 22;
    doc.font(FONT_BOLD).fontSize(headerTextSize);
    // A organização precisa caber na linha mantendo o tamanho da fonte
    // (§2.1); se uma edição administrativa a alongar, reduz só o necessário.
    while (
      headerTextSize > 10 &&
      doc.widthOfString(headerText) >
        contentWidth - 100 - brasaoW - headerGap * 2
    ) {
      headerTextSize -= 1;
      doc.fontSize(headerTextSize);
    }
    const headerTextW = doc.widthOfString(headerText);
    const logoW = Math.max(
      40,
      Math.min(100, contentWidth - headerTextW - headerGap * 2 - brasaoW),
    );
    const logoH = (logoW * 51) / 160; // 160x51
    const headerTotalW = logoW + headerGap + headerTextW + headerGap + brasaoW;
    const headerX = margin + (contentWidth - headerTotalW) / 2;
    const headerY = 26;

    if (fs.existsSync(logoPath)) {
      doc.image(logoPath, headerX, headerY + (brasaoH - logoH) / 2, {
        width: logoW,
        height: logoH,
      });
    } else {
      this.logger.warn(`logo do cabeçalho não encontrado: ${logoPath}`);
    }
    doc
      .font(FONT_BOLD)
      .fillColor("#333333")
      .fontSize(headerTextSize)
      .text(
        headerText,
        headerX + logoW + headerGap,
        headerY + (brasaoH - headerTextSize * 1.2) / 2,
        { width: headerTextW, align: "center", lineBreak: false },
      );
    if (fs.existsSync(brasaoPath)) {
      doc.image(
        brasaoPath,
        headerX + logoW + headerGap + headerTextW + headerGap,
        headerY,
        { width: brasaoW, height: brasaoH },
      );
    } else {
      this.logger.warn(`brasão do cabeçalho não encontrado: ${brasaoPath}`);
    }

    doc.y = headerY + brasaoH + 6;
    centerText("Guarda Municipal de Londrina", {
      fontSize: 12,
      color: "#2E8B8B",
      bold: true,
    });
    doc.y += 2;
    centerText("Certificado de Autenticidade", { fontSize: 20, bold: true });
    centerText(
      `Arquivo gerado em ${nowLabel} · Horário oficial de Brasília (UTC−3)`,
      { fontSize: 9, color: "#555555" },
    );

    // Nome do documento em destaque.
    let bannerFont = 14;
    doc.font(FONT_BOLD).fontSize(bannerFont);
    while (
      bannerFont > 8 &&
      doc.widthOfString(file.fileName) > contentWidth - 16
    ) {
      bannerFont -= 1;
      doc.fontSize(bannerFont);
    }
    const bannerY = doc.y;
    this.roundRect(doc, 60, bannerY, pageWidth - 120, 30, 8);
    doc.fillColor("#2E8B8B").font(FONT_BOLD).fontSize(bannerFont);
    doc.text(file.fileName, margin, bannerY + 8, {
      align: "center",
      width: contentWidth,
      lineBreak: false,
    });
    doc.y = bannerY + 33;

    const verificationCode =
      options.certificate?.id ??
      (() => {
        const derived = crypto
          .createHash("sha256")
          .update(`${share.id}:${fileId}`)
          .digest("hex")
          .slice(0, 36);
        return `${derived.slice(0, 8)}-${derived.slice(8, 12)}-${derived.slice(12, 16)}-${derived.slice(16, 20)}-${derived.slice(20, 32)}`;
      })();
    centerText(`Código para verificação: ${verificationCode}`, {
      fontSize: 9.5,
    });
    doc.y += 2;

    const labelX = 60;
    const valueX = 222;
    const valueW = pageWidth - valueX - margin;
    // As seções abaixo apenas COLETAM as linhas (drawKv/section não desenham
    // ainda): a altura total é medida antes de desenhar e a densidade
    // (fontes/espaçamentos) é reduzida até caber na página única — inclusive
    // com descrição/custódia longas, sem emitir quebra de página.
    type CertRow =
      | { kind: "section"; title: string }
      | {
          kind: "kv";
          label: string;
          value: string;
          opts: { fontSize?: number; highlight?: boolean };
        };
    const certRows: CertRow[] = [];
    const drawKv = (
      label: string,
      value: string,
      opts: { fontSize?: number; highlight?: boolean } = {},
    ) => {
      certRows.push({ kind: "kv", label, value, opts });
    };
    const section = (title: string) => {
      certRows.push({ kind: "section", title });
    };

    // 1. Identificação institucional
    section("1. Identificação institucional");
    drawKv("Organização:", organization);
    drawKv("E-mail institucional:", organizationEmail, { fontSize: 8.5 });

    // 2. Identificação do compartilhamento (+ Servidor SIGAV rotulado)
    section("2. Identificação do compartilhamento");
    drawKv("Documento ID:", share.id);
    drawKv("Arquivo ID:", fileId);
    drawKv("Responsável:", share.ownerName ?? "—");
    drawKv("Criado em:", shareCreated);
    drawKv(
      "Servidor SIGAV (geração):",
      `${system.serverName} · ${system.platform}`,
    );

    // 3. Identificação do arquivo (+ dados técnicos). O nome já está na
    // faixa de destaque acima — não repetir aqui.
    section("3. Identificação do arquivo");
    drawKv(
      "Extensão/MIME:",
      `${file.extension || "—"} · ${file.mimeType || "—"}`,
    );
    drawKv("Tamanho:", `${file.sizeBytes.toString()} bytes`);
    if (
      finalSizeBytes &&
      finalSizeBytes.toString() !== file.sizeBytes.toString()
    ) {
      drawKv("Tamanho final:", `${finalSizeBytes.toString()} bytes`);
    }
    if (file.description) drawKv("Descrição:", file.description);

    const tech = options.technicalMetadata ?? {};
    const videoMeta = tech.video as
      | { codec?: string; width?: number; height?: number; fps?: number }
      | undefined;
    const audioMeta = tech.audio as { codec?: string } | undefined;
    // Dados técnicos fundidos em duas linhas (codec/resolução/fps e
    // áudio/formato/duração/criação) para caber na página única.
    if (options.technicalMetadataStatus === "OK") {
      const videoParts: string[] = [];
      if (videoMeta?.codec) videoParts.push(String(videoMeta.codec));
      if (videoMeta?.width && videoMeta?.height)
        videoParts.push(`${videoMeta.width}×${videoMeta.height}`);
      if (videoMeta?.fps) videoParts.push(`${String(videoMeta.fps)} fps`);
      if (videoParts.length > 0) drawKv("Vídeo:", videoParts.join(" · "));

      const restParts: string[] = [];
      if (audioMeta?.codec) restParts.push(`áudio ${String(audioMeta.codec)}`);
      if (typeof tech.durationSeconds === "number")
        restParts.push(`duração ${Math.round(tech.durationSeconds)} s`);
      if (tech.format) restParts.push(String(tech.format));
      if (tech.creationTime) {
        const created = new Date(String(tech.creationTime));
        restParts.push(
          isNaN(created.getTime())
            ? String(tech.creationTime)
            : formatBrasilia(created),
        );
      }
      if (restParts.length > 0)
        drawKv("Áudio/duração/formato:", restParts.join(" · "));
    }

    const origin = options.origin ?? {};
    const hasServerOrCamera = Boolean(
      origin.sourceServerName ||
      origin.sourceServerAddress ||
      origin.sourceServerSerialNumber ||
      origin.sourceServerVersion ||
      origin.cameraId ||
      origin.cameraName ||
      origin.cameraLocation ||
      origin.cameraChannel,
    );

    // 4. Identificação Origem — campos correlatos fundidos
    // em uma linha cada (a página única não comporta uma linha por campo).
    if (hasServerOrCamera) {
      section("4. Identificação Origem");
      const serverParts = [origin.sourceServerName, origin.sourceServerAddress]
        .filter(Boolean)
        .map(String);
      if (serverParts.length > 0)
        drawKv("Servidor das Câmeras:", serverParts.join(" · "));
      const serverMetaParts = [
        origin.sourceServerSerialNumber &&
          `série ${String(origin.sourceServerSerialNumber)}`,
        origin.sourceServerVersion && String(origin.sourceServerVersion),
      ].filter(Boolean) as string[];
      if (serverMetaParts.length > 0)
        drawKv("Série/versão (servidor):", serverMetaParts.join(" · "));
      const cameraParts = [
        origin.cameraName && String(origin.cameraName),
        origin.cameraId && `ID ${String(origin.cameraId)}`,
        origin.cameraChannel && `canal ${String(origin.cameraChannel)}`,
      ].filter(Boolean) as string[];
      if (cameraParts.length > 0) drawKv("Câmera:", cameraParts.join(" · "));
      if (origin.cameraLocation)
        drawKv("Localização da câmera:", String(origin.cameraLocation));
    }

    // 5. Dispositivo de gravação
    if (origin.recorderType) {
      section("5. Dispositivo de gravação");
      const recorderParts = [
        String(origin.recorderType),
        origin.recorderType !== "CAMERA" && origin.recorderManufacturer
          ? String(origin.recorderManufacturer)
          : null,
        origin.recorderType !== "CAMERA" && origin.recorderModel
          ? String(origin.recorderModel)
          : null,
      ].filter(Boolean) as string[];
      drawKv("Dispositivo:", recorderParts.join(" · "));
      if (origin.recorderType !== "CAMERA") {
        const recorderMetaParts = [
          origin.recorderSerialNumber &&
            `série ${String(origin.recorderSerialNumber)}`,
          origin.recorderVersion && String(origin.recorderVersion),
        ].filter(Boolean) as string[];
        if (recorderMetaParts.length > 0)
          drawKv("Série/versão:", recorderMetaParts.join(" · "));
        const recorderAddressParts = [
          origin.recorderAddress && String(origin.recorderAddress),
          origin.recorderChannel && `canal ${String(origin.recorderChannel)}`,
        ].filter(Boolean) as string[];
        if (recorderAddressParts.length > 0)
          drawKv("Endereço/canal:", recorderAddressParts.join(" · "));
      }
    }

    // 6. Dados da extração
    const hasExtraction = Boolean(
      origin.extractionOperatorName ||
      origin.extractionAt ||
      origin.extractionTool,
    );
    if (hasExtraction) {
      section("6. Dados da extração");
      if (origin.extractionOperatorName)
        drawKv("Operador da extração:", String(origin.extractionOperatorName));
      const extractionParts: string[] = [];
      if (origin.extractionAt) {
        const at = new Date(origin.extractionAt as string);
        extractionParts.push(
          isNaN(at.getTime())
            ? String(origin.extractionAt)
            : formatBrasilia(at),
        );
      }
      if (origin.extractionTool)
        extractionParts.push(String(origin.extractionTool));
      if (extractionParts.length > 0)
        drawKv("Data/Ferramenta:", extractionParts.join(" · "));
    }

    // 7. Integridade e custódia. As chaves de hash são as do modelo
    // anterior: "Hash SHA-256:" (original, como recebido) e "Hash final
    // (pós-metadados):" (a do arquivo entregue). O hash declarado na
    // origem é um terceiro valor, só exibido quando informado.
    section("7. Integridade e custódia");
    if (options.sourceSha256)
      drawKv("Hash SHA-256 (origem):", options.sourceSha256, { fontSize: 8 });
    drawKv("Hash SHA-256:", receivedHash, { fontSize: 8 });
    if (finalHash)
      drawKv("Hash final (pós-metadados):", finalHash, { fontSize: 8 });
    // A comparação declarado × recebido só existe quando o operador
    // informou o hash da origem. Sem ele, "NÃO INFORMADO" confundia: o
    // rastreio é feito pelo hash recebido embutido no vídeo (comment) e
    // pela conferência do arquivo baixado com o hash final acima.
    if (options.sourceSha256) {
      const comparisonLabel =
        hashComparisonStatus === "DIVERGENTE" ? "DIVERGENTE" : "CONFIRMADO";
      drawKv(
        "Comparação de hashes:",
        options.hashVerifiedAt
          ? `${comparisonLabel} (declarado × recebido, ${formatBrasilia(options.hashVerifiedAt)})`
          : `${comparisonLabel} (declarado × recebido)`,
        { highlight: hashComparisonStatus === "DIVERGENTE" },
      );
    } else if (finalHash) {
      drawKv(
        "Rastreio no vídeo:",
        "Hash SHA-256 recebido embutido nos metadados (comment) do vídeo",
        { fontSize: 8.5 },
      );
    }

    if (options.custodyEvents && options.custodyEvents.length > 0) {
      const custodyText = options.custodyEvents
        .map(
          (event) =>
            `${formatBrasilia(event.occurredAt)} — ${custodyLabel(event.eventType)}${
              event.actorName ? ` (${event.actorName})` : ""
            }`,
        )
        .join("; ");
      drawKv("Custódia:", custodyText, { fontSize: 8.5 });
    }

    // 8. Autenticidade
    section("8. Autenticidade");
    if (options.certificate) {
      drawKv(
        "Certificado (ID/emissão):",
        `${options.certificate.id} · ${issuedLabel}`,
        { fontSize: 8 },
      );
      drawKv("Assinatura HMAC:", options.certificate.signature, {
        fontSize: 8,
      });
    } else {
      drawKv("Código para verificação:", verificationCode);
      drawKv("Data de emissão:", issuedLabel);
    }

    // --- Medição e renderização das linhas coletadas (página única) ---
    const finalHashKey = finalHash
      ? "Hash final (pós-metadados)"
      : "Hash SHA-256";
    const hashInstructions = [
      "Para conferir a integridade do arquivo baixado, recalcule o SHA-256 dele",
      "(`sha256sum <arquivo>`, `shasum -a 256 <arquivo>` ou `Get-FileHash <arquivo>`)",
      `e compare o resultado com o “${finalHashKey}” da seção 7 e com a validação`,
      "on-line do QR Code.",
      ...(options.sourceSha256
        ? [
            "O hash declarado na origem é conferido apenas por meio da validação",
            "on-line, pois o embed de metadados altera os bytes do vídeo entregue.",
          ]
        : finalHash
          ? [
              "O Hash SHA-256 recebido fica embutido nos metadados (comment) do",
              "vídeo para rastreio até a origem no SIGAV.",
            ]
          : []),
    ].join(" ");
    const qrSize = 54;
    const instructionsX = labelX + qrSize + 14;
    const instructionsW = pageWidth - instructionsX - margin;
    doc.font(FONT).fontSize(8.5);
    const instructionsH = doc.heightOfString(hashInstructions, {
      width: instructionsW,
    });
    const qrBlockH =
      6 +
      15 +
      Math.max(qrSize, instructionsH) +
      4 +
      (options.certificate?.validationUrl ? 12 : 0);
    const availableH = pageHeight - margin - 22 - qrBlockH - doc.y;

    const tiers = [
      { labelFont: 9, valueCap: 8.5, rowGap: 1.4, sectionGap: 4 },
      { labelFont: 9, valueCap: 8, rowGap: 0.9, sectionGap: 2.5 },
      { labelFont: 8.5, valueCap: 7.5, rowGap: 0.5, sectionGap: 1.5 },
      { labelFont: 8, valueCap: 7, rowGap: 0.2, sectionGap: 1 },
    ];
    const measureRows = (tier: (typeof tiers)[number]): number => {
      let total = 0;
      for (const row of certRows) {
        if (row.kind === "section") {
          doc.font(FONT_BOLD).fontSize(11);
          total += tier.sectionGap + doc.heightOfString(row.title) + 2;
        } else {
          doc.font(FONT_BOLD).fontSize(tier.labelFont);
          const labelH = doc.heightOfString(row.label, {
            width: valueX - labelX - 6,
          });
          doc
            .font(FONT)
            .fontSize(Math.min(row.opts.fontSize ?? 8.5, tier.valueCap));
          const valueH = doc.heightOfString(row.value, { width: valueW });
          total += Math.max(labelH, valueH) + tier.rowGap;
        }
      }
      return total;
    };
    const tier =
      tiers.find((candidate) => measureRows(candidate) <= availableH) ??
      tiers[tiers.length - 1];
    // Último recurso (textos muito longos): encurta só valores longos de
    // texto livre — nunca hashes/IDs (≤64 caracteres) — até caber.
    for (
      let attempt = 0;
      attempt < 8 && measureRows(tier) > availableH;
      attempt++
    ) {
      let longest: Extract<CertRow, { kind: "kv" }> | undefined;
      for (const row of certRows) {
        if (
          row.kind === "kv" &&
          row.value.length > 80 &&
          (!longest || row.value.length > longest.value.length)
        ) {
          longest = row;
        }
      }
      if (!longest) break;
      longest.value =
        longest.value
          .slice(0, Math.floor(longest.value.length * 0.75))
          .trimEnd() + "…";
    }

    for (const row of certRows) {
      if (row.kind === "section") {
        doc.y += tier.sectionGap;
        const titleY = doc.y;
        doc
          .fillColor("#2E8B8B")
          .font(FONT_BOLD)
          .fontSize(11)
          .text(row.title, 60, titleY, { lineBreak: false });
        const titleW = doc.widthOfString(row.title);
        doc
          .rect(
            60 + titleW + 10,
            titleY + 8,
            pageWidth - 60 - (60 + titleW + 10) - 5,
            1.5,
          )
          .fillColor("#CCCCCC")
          .fill();
        doc.y = titleY + doc.heightOfString(row.title) + 2;
      } else {
        const fontSize = Math.min(row.opts.fontSize ?? 8.5, tier.valueCap);
        const y0 = doc.y;
        doc.font(FONT_BOLD).fontSize(tier.labelFont);
        const labelH = doc.heightOfString(row.label, {
          width: valueX - labelX - 6,
        });
        doc.font(FONT).fontSize(fontSize);
        const valueH = doc.heightOfString(row.value, { width: valueW });
        const rowH = Math.max(labelH, valueH);
        if (row.opts.highlight) {
          doc
            .rect(labelX - 4, y0 - 2, pageWidth - 120 + 8, rowH + 7)
            .fill("#FDECEC");
        }
        doc
          .fillColor("#2E8B8B")
          .font(FONT_BOLD)
          .fontSize(tier.labelFont)
          .text(row.label, labelX, y0, { width: valueX - labelX - 6 });
        doc
          .fillColor(row.opts.highlight ? "#B00020" : "#333333")
          .font(row.opts.highlight ? FONT_BOLD : FONT)
          .fontSize(fontSize)
          .text(row.value, valueX, y0, { width: valueW, lineBreak: true });
        doc.y = y0 + rowH + tier.rowGap;
      }
    }

    const qrData =
      options.certificate?.validationUrl ??
      `SHA-256: ${finalHash ?? receivedHash}`;
    const qrBuffer = await QRCode.toBuffer(qrData, {
      width: 200,
      margin: 2,
      color: { dark: "#000000", light: "#FFFFFF" },
    });

    // QR Code e verificação do hash lado a lado, na mesma (única) página:
    // as instruções usam as chaves antigas do modelo anterior.
    doc.y += 6;
    const blockY = doc.y;
    doc
      .fillColor("#2E8B8B")
      .font(FONT_BOLD)
      .fontSize(10)
      .text("Verificação do hash pelo destinatário", labelX, blockY, {
        lineBreak: false,
      });
    doc.image(qrBuffer, labelX, blockY + 15, {
      width: qrSize,
      height: qrSize,
    });
    doc
      .fillColor("#333333")
      .font(FONT)
      .fontSize(8.5)
      .text(hashInstructions, instructionsX, blockY + 15, {
        width: instructionsW,
        align: "justify",
      });
    doc.y = blockY + 15 + Math.max(qrSize, instructionsH) + 4;
    if (options.certificate?.validationUrl) {
      centerText(`Validação: ${options.certificate.validationUrl}`, {
        fontSize: 7.5,
        color: "#555555",
      });
    }

    drawFooter();
    doc.end();

    await new Promise<void>((resolve, reject) => {
      stream.on("finish", resolve);
      stream.on("error", reject);
    });

    // Registrar certificado como File no banco para aparecer na UI
    const stats = await this.repository.statFile(relativePath);
    await this.prisma.file.create({
      data: {
        name: `${file.fileName}.certificado.pdf`,
        size: stats.size,
        description: `Certificado SHA-256 de ${file.fileName}`,
        share: { connect: { id: shareId } },
      },
    });

    // AUD-ENRICH: persiste o hash recebido no File original para reutilização
    // nos download logs sem recálculo (para não-vídeos, calculado aqui).
    await this.prisma.file
      .update({
        where: { id: fileId },
        data: { sha256: receivedHash },
      })
      .catch(() => undefined);

    this.logger.log(
      `Certificado gerado para share ${shareId} arquivo ${fileId} (hash ${receivedHash.slice(0, 12)}…)`,
    );
    return { relativePath, hash: receivedHash };
  }
}
