import { CertificateValidationService } from "./certificate-validation.service";

function makeService(record: Record<string, unknown> | null) {
  const prisma = {
    certificateRecord: {
      findUnique: jest.fn(async () => record),
      update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({
        ...(record as object),
        ...data,
      })),
    },
    file: {
      findUnique: jest.fn(async () => ({ sha256: "recebido" })),
    },
  };
  const signing = {
    verify: jest.fn(() => "VALIDO" as const),
  };
  const custody = { append: jest.fn(async () => ({})) };
  const audit = { record: jest.fn(async () => undefined) };
  const service = new CertificateValidationService(
    prisma as never,
    signing as never,
    custody as never,
    audit as never,
  );
  return { service, prisma, signing, custody, audit };
}

const baseRecord = () => ({
  id: "cert-1",
  fileId: "file-1",
  shareId: "share-1",
  signedPayload: "{}",
  signatureHmac: "sig",
  keyVersion: "1",
  certificateVersion: 2,
  payloadVersion: 1,
  issuedAt: new Date("2026-01-01T12:00:00.000Z"),
  revokedAt: null,
  revokedById: null,
  revocationReason: null,
  file: {
    id: "file-1",
    name: "video-secreto.mp4",
    sha256: "recebido",
    finalSha256: "final",
    sourceSha256: "declarado",
    hashComparisonStatus: "CONFIRMADO",
    hashVerifiedAt: new Date("2026-01-01T12:01:00.000Z"),
  },
});

describe("CertificateValidationService (§9)", () => {
  it("consulta pública retorna SOMENTE a lista branca", async () => {
    const { service } = makeService(baseRecord());
    const result = await service.validatePublic("cert-1");
    expect(result).toEqual({
      found: true,
      certificateId: "cert-1",
      status: "VALIDO",
      signatureStatus: "VALIDO",
      issuedAt: "2026-01-01T12:00:00.000Z",
      certificateVersion: 2,
      hashComparisonStatus: "CONFIRMADO",
      registeredSha256: "final",
      revokedAt: null,
    });
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain("video-secreto");
    expect(serialized).not.toContain("declarado");
    expect(serialized).not.toContain("SISema");
    expect(serialized).not.toContain("@");
  });

  it("não encontrado retorna NAO_ENCONTRADO sem lançar e sem gerar custódia", async () => {
    const { service, custody } = makeService(null);
    const result = await service.validatePublic("inexistente");
    expect(result.found).toBe(false);
    expect(result.status).toBe("NAO_ENCONTRADO");
    expect(custody.append).not.toHaveBeenCalled();
  });

  it("revogado aparece como REVOGADO (sem motivo na consulta pública)", async () => {
    const record = {
      ...baseRecord(),
      revokedAt: new Date("2026-02-01T00:00:00.000Z"),
      revocationReason: "motivo sensível interno",
    };
    const { service } = makeService(record);
    const result = await service.validatePublic("cert-1");
    expect(result.status).toBe("REVOGADO");
    expect(JSON.stringify(result)).not.toContain("motivo sensível");
  });

  it("validação interna registra CERTIFICADO_VALIDADO", async () => {
    const { service, custody } = makeService(baseRecord());
    const result = await service.validateInternal("cert-1", {
      id: "u1",
      username: "operador",
    });
    expect(result.fileName).toBe("video-secreto.mp4");
    expect(custody.append).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "CERTIFICADO_VALIDADO",
        actorId: "u1",
      }),
    );
  });

  it("revogação exige registro existente e grava evento/auditoria", async () => {
    const { service, custody, audit, prisma } = makeService(baseRecord());
    await service.revoke("cert-1", { id: "a1", username: "admin" }, "Documento falso");
    expect(prisma.certificateRecord.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          revokedById: "a1",
          revocationReason: "Documento falso",
        }),
      }),
    );
    expect(custody.append).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "CERTIFICADO_REVOGADO" }),
    );
    expect(audit.record).toHaveBeenCalled();
  });
});
