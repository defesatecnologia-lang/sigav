import { CertificateService } from "./certificate.service";

describe("CertificateService.collectTechnicalMetadata", () => {
  function makeService() {
    const repository = {
      resolveAbsoluteFile: jest.fn((p: string) => `/tmp/${p}`),
    };
    const prisma = { file: { update: jest.fn(), create: jest.fn() } };
    const service = new CertificateService(
      repository as never,
      prisma as never,
    );
    return { service, repository };
  }

  it("arquivo não-AV é NAO_APLICAVEL sem invocar ffprobe", async () => {
    const { service, repository } = makeService();
    const result = await service.collectTechnicalMetadata(
      "s1",
      "f1",
      "documento.pdf",
    );
    expect(result.status).toBe("NAO_APLICAVEL");
    expect(result.metadata.mimeType).toContain("pdf");
    expect(repository.resolveAbsoluteFile).not.toHaveBeenCalled();
  });

  it("imagem é NAO_APLICAVEL (nunca afirma metadados técnicos)", async () => {
    const { service } = makeService();
    const result = await service.collectTechnicalMetadata(
      "s1",
      "f1",
      "foto.jpg",
    );
    expect(result.status).toBe("NAO_APLICAVEL");
  });

  it("arquivo de vídeo sem ffprobe acessível vira FALHA (nunca lança)", async () => {
    const { service } = makeService();
    const result = await service.collectTechnicalMetadata(
      "s1",
      "f1",
      "video.mp4",
    );
    // Ambiente de CI pode ter ffprobe: arquivo inexistente -> FALHA de qualquer forma.
    expect(result.status).toBe("FALHA");
  });
});
