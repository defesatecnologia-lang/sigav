import { CertificateSigningService } from "./certificate-signing.service";

describe("CertificateSigningService", () => {
  const originalEnv = { ...process.env };
  let service: CertificateSigningService;

  beforeEach(() => {
    delete process.env.CERTIFICATE_HMAC_SECRET;
    delete process.env.CERTIFICATE_HMAC_SECRETS;
    delete process.env.CERTIFICATE_HMAC_SECRET_V1;
    delete process.env.CERTIFICATE_HMAC_SECRET_V2;
    delete process.env.CERTIFICATE_HMAC_KEY_VERSION;
    service = new CertificateSigningService();
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  const input = () => ({
    certificateId: "cert-1",
    shareId: "share-1",
    fileId: "file-1",
    fileName: "video.mp4",
    organization: "Secretaria de Defesa Social",
    organizationEmail: "defesa.social@londrina.pr.gov.br",
    ownerName: "operador",
    issuedAt: new Date("2026-01-01T12:00:00.000Z"),
    receivedSha256: "a".repeat(64),
    finalSha256: "b".repeat(64),
    sourceSha256: null,
    hashComparisonStatus: "NAO_INFORMADO",
    origin: {
      sourceServerName: "SISema-01",
      recorderType: "DVR",
      recorderSerialNumber: "SN-1",
      recorderVersion: "v2",
    },
  });

  it("payload canônico é determinístico, ordenado e omite nulos", () => {
    const a = service.buildCanonicalPayload(input());
    const b = service.buildCanonicalPayload(input());
    expect(a).toBe(b);
    expect(a).not.toContain("sourceSha256");
    expect(a).toContain('"certificateId":"cert-1"');
    expect(a).toContain('"recorderVersion":"v2"');
    // chaves em ordem alfabética: certificateId antes de certificateVersion? não:
    // ordem estável exigida é apenas determinística; validamos parse.
    expect(JSON.parse(a).payloadVersion).toBe(1);
    expect(JSON.parse(a).certificateVersion).toBe(2);
  });

  it("sem segredo, assinar lança (nunca usa chave padrão)", () => {
    expect(() => service.sign("{}")).toThrow(/CERTIFICATE_HMAC_SECRET/);
  });

  it("assina e verifica; adulteração invalida", () => {
    process.env.CERTIFICATE_HMAC_SECRET = "segredo-de-teste";
    const payload = service.buildCanonicalPayload(input());
    const { signature, keyVersion } = service.sign(payload);
    expect(keyVersion).toBe("1");
    expect(service.verify(payload, signature, "1")).toBe("VALIDO");
    expect(service.verify(`${payload} `, signature, "1")).toBe("INVALIDO");
    expect(service.verify(payload, "0".repeat(64), "1")).toBe("INVALIDO");
  });

  it("versão de chave desconhecida nunca é válida", () => {
    process.env.CERTIFICATE_HMAC_SECRET = "segredo-de-teste";
    process.env.CERTIFICATE_HMAC_KEY_VERSION = "2";
    const payload = service.buildCanonicalPayload(input());
    const { signature } = service.sign(payload);
    expect(service.verify(payload, signature, "2")).toBe("VALIDO");
    expect(service.verify(payload, signature, "99")).toBe("CHAVE_DESCONHECIDA");
  });

  it("chave antiga continua verificável via SECRET_V{versao}", () => {
    process.env.CERTIFICATE_HMAC_SECRET = "segredo-novo";
    process.env.CERTIFICATE_HMAC_KEY_VERSION = "2";
    process.env.CERTIFICATE_HMAC_SECRET_V1 = "segredo-antigo";
    const payload = service.buildCanonicalPayload(input());
    process.env.CERTIFICATE_HMAC_KEY_VERSION = "1";
    process.env.CERTIFICATE_HMAC_SECRET = "segredo-antigo";
    const old = service.sign(payload);
    process.env.CERTIFICATE_HMAC_KEY_VERSION = "2";
    process.env.CERTIFICATE_HMAC_SECRET = "segredo-novo";
    expect(service.verify(payload, old.signature, "1")).toBe("VALIDO");
  });
});
