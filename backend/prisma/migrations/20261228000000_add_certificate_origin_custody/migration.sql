-- Certificado de autenticidade v1.1 (§4/§5): origem da evidência por share,
-- integridade/metadados por arquivo, cadeia de custódia e registro assinado.
-- Tudo aditivo e anulável: shares/arquivos antigos continuam válidos e os
-- certificados já emitidos são preservados.

-- AlterTable (Share: origem da evidência)
ALTER TABLE "Share" ADD COLUMN "sourceServerName" TEXT;
ALTER TABLE "Share" ADD COLUMN "sourceServerAddress" TEXT;
ALTER TABLE "Share" ADD COLUMN "sourceServerSerialNumber" TEXT;
ALTER TABLE "Share" ADD COLUMN "sourceServerVersion" TEXT;
ALTER TABLE "Share" ADD COLUMN "cameraId" TEXT;
ALTER TABLE "Share" ADD COLUMN "cameraName" TEXT;
ALTER TABLE "Share" ADD COLUMN "cameraLocation" TEXT;
ALTER TABLE "Share" ADD COLUMN "cameraChannel" TEXT;
ALTER TABLE "Share" ADD COLUMN "recorderType" TEXT;
ALTER TABLE "Share" ADD COLUMN "recorderManufacturer" TEXT;
ALTER TABLE "Share" ADD COLUMN "recorderModel" TEXT;
ALTER TABLE "Share" ADD COLUMN "recorderVersion" TEXT;
ALTER TABLE "Share" ADD COLUMN "recorderSerialNumber" TEXT;
ALTER TABLE "Share" ADD COLUMN "recorderAddress" TEXT;
ALTER TABLE "Share" ADD COLUMN "recorderChannel" TEXT;
ALTER TABLE "Share" ADD COLUMN "extractionOperatorName" TEXT;
ALTER TABLE "Share" ADD COLUMN "extractionAt" DATETIME;
ALTER TABLE "Share" ADD COLUMN "extractionTool" TEXT;

-- AlterTable (File: três hashes, comparação e metadados técnicos)
ALTER TABLE "File" ADD COLUMN "sourceSha256" TEXT;
ALTER TABLE "File" ADD COLUMN "finalSha256" TEXT;
ALTER TABLE "File" ADD COLUMN "hashComparisonStatus" TEXT;
ALTER TABLE "File" ADD COLUMN "hashVerifiedAt" DATETIME;
ALTER TABLE "File" ADD COLUMN "technicalMetadata" TEXT;
ALTER TABLE "File" ADD COLUMN "technicalMetadataStatus" TEXT;

-- CreateTable EvidenceCustodyEvent
CREATE TABLE "EvidenceCustodyEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "fileId" TEXT NOT NULL,
    "shareId" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "eventType" TEXT NOT NULL,
    "actorId" TEXT,
    "actorName" TEXT,
    "occurredAt" DATETIME NOT NULL,
    "description" TEXT,
    "sourceSnapshot" TEXT,
    "fileSha256" TEXT,
    "previousEventHash" TEXT,
    "eventHash" TEXT,
    "metadata" TEXT,
    CONSTRAINT "EvidenceCustodyEvent_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "File" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "EvidenceCustodyEvent_shareId_fkey" FOREIGN KEY ("shareId") REFERENCES "Share" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "EvidenceCustodyEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "EvidenceCustodyEvent_fileId_sequence_key" ON "EvidenceCustodyEvent"("fileId", "sequence");
CREATE INDEX "EvidenceCustodyEvent_fileId_idx" ON "EvidenceCustodyEvent"("fileId");
CREATE INDEX "EvidenceCustodyEvent_shareId_idx" ON "EvidenceCustodyEvent"("shareId");
CREATE INDEX "EvidenceCustodyEvent_eventType_idx" ON "EvidenceCustodyEvent"("eventType");

-- CreateTable CertificateRecord
CREATE TABLE "CertificateRecord" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "fileId" TEXT NOT NULL,
    "shareId" TEXT NOT NULL,
    "certificateVersion" INTEGER NOT NULL DEFAULT 2,
    "payloadVersion" INTEGER NOT NULL DEFAULT 1,
    "signedPayload" TEXT NOT NULL,
    "signatureHmac" TEXT NOT NULL,
    "keyVersion" TEXT NOT NULL DEFAULT '1',
    "issuedAt" DATETIME NOT NULL,
    "revokedAt" DATETIME,
    "revokedById" TEXT,
    "revocationReason" TEXT,
    CONSTRAINT "CertificateRecord_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "File" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "CertificateRecord_shareId_fkey" FOREIGN KEY ("shareId") REFERENCES "Share" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "CertificateRecord_revokedById_fkey" FOREIGN KEY ("revokedById") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "CertificateRecord_fileId_key" ON "CertificateRecord"("fileId");
CREATE INDEX "CertificateRecord_shareId_idx" ON "CertificateRecord"("shareId");
CREATE INDEX "CertificateRecord_issuedAt_idx" ON "CertificateRecord"("issuedAt");
