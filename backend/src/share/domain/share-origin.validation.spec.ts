import {
  getShareOriginMissingFields,
  normalizeRecorderType,
  normalizeShareOriginData,
} from "./share-origin.validation";

describe("share-origin.validation (§6.2)", () => {
  it("sem origem é válido", () => {
    expect(getShareOriginMissingFields({})).toEqual([]);
    expect(getShareOriginMissingFields({ cameraName: "" })).toEqual([]);
  });

  it("qualquer campo exige sourceServerName", () => {
    expect(getShareOriginMissingFields({ cameraName: "CAM 01" })).toEqual([
      "sourceServerName",
    ]);
  });

  it("DVR completo exige serial E versão (e demais da matriz)", () => {
    const base = {
      sourceServerName: "SISema-01",
      cameraName: "CAM 03",
      cameraLocation: "Pátio",
      recorderType: "DVR",
      recorderAddress: "10.0.0.9",
      extractionOperatorName: "Op",
      extractionAt: "2026-01-01T10:00:00.000Z",
    };
    expect(
      getShareOriginMissingFields({ ...base, recorderSerialNumber: "SN-1" }),
    ).toEqual(["recorderVersion"]);
    expect(
      getShareOriginMissingFields({ ...base, recorderVersion: "v2.1" }),
    ).toEqual(["recorderSerialNumber"]);
    expect(
      getShareOriginMissingFields({
        ...base,
        recorderSerialNumber: "SN-1",
        recorderVersion: "v2.1",
      }),
    ).toEqual([]);
  });

  it("CAMERA exige só câmera/extração e ignora recorder*", () => {
    const data = {
      sourceServerName: "SISema-01",
      cameraName: "CAM 01",
      cameraLocation: "Hall",
      recorderType: "CAMERA",
      recorderSerialNumber: "IGNORAR",
      recorderVersion: "IGNORAR",
      extractionOperatorName: "Op",
      extractionAt: "2026-01-01T10:00:00.000Z",
    };
    expect(getShareOriginMissingFields(data)).toEqual([]);
    const normalized = normalizeShareOriginData(data);
    expect(normalized.recorderSerialNumber).toBeNull();
    expect(normalized.recorderVersion).toBeNull();
  });

  it("recorderType informado exige operador e data da extração", () => {
    expect(
      getShareOriginMissingFields({
        sourceServerName: "S",
        cameraName: "C",
        cameraLocation: "L",
        recorderType: "CAMERA",
      }),
    ).toEqual(expect.arrayContaining(["extractionOperatorName", "extractionAt"]));
  });

  it("tipo inválido é sinalizado em recorderType", () => {
    expect(
      getShareOriginMissingFields({ recorderType: "WEBCAM", sourceServerName: "S" }),
    ).toEqual(["recorderType"]);
  });

  it("normaliza CÂMERA acentuado/minúsculo", () => {
    expect(normalizeRecorderType("CÂMERA")).toBe("CAMERA");
    expect(normalizeRecorderType(" câmera ")).toBe("CAMERA");
    expect(normalizeRecorderType("dvr")).toBe("DVR");
  });

  it("data de extração inválida conta como faltando", () => {
    expect(
      getShareOriginMissingFields({
        sourceServerName: "S",
        cameraName: "C",
        cameraLocation: "L",
        recorderType: "CAMERA",
        extractionOperatorName: "Op",
        extractionAt: "não-é-data",
      }),
    ).toContain("extractionAt");
  });
});
