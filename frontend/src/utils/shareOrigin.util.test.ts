import { describe, expect, it } from "vitest";
import {
  cleanShareOriginValues,
  getMissingOriginFields,
} from "./shareOrigin.util";

describe("getMissingOriginFields (§6.2)", () => {
  it("sem origem é válido", () => {
    expect(getMissingOriginFields({})).toEqual([]);
    expect(getMissingOriginFields({ cameraName: "  " })).toEqual([]);
  });

  it("qualquer campo exige sourceServerName", () => {
    expect(getMissingOriginFields({ cameraName: "CAM 01" })).toEqual([
      "sourceServerName",
    ]);
  });

  it("DVR exige número de série E versão", () => {
    const base = {
      sourceServerName: "SISema-01",
      cameraName: "CAM 03",
      cameraLocation: "Pátio",
      recorderType: "DVR",
      recorderAddress: "10.0.0.9",
      extractionOperatorName: "Op",
      extractionAt: "2026-01-01T10:00",
    };
    expect(
      getMissingOriginFields({ ...base, recorderSerialNumber: "SN-1" }),
    ).toEqual(["recorderVersion"]);
    expect(
      getMissingOriginFields({ ...base, recorderVersion: "v2" }),
    ).toEqual(["recorderSerialNumber"]);
    expect(
      getMissingOriginFields({
        ...base,
        recorderSerialNumber: "SN-1",
        recorderVersion: "v2",
      }),
    ).toEqual([]);
  });

  it("CAMERA ignora recorder* mesmo preenchidos", () => {
    const values = {
      sourceServerName: "SISema-01",
      cameraName: "CAM 01",
      cameraLocation: "Hall",
      recorderType: "CAMERA",
      recorderSerialNumber: "IGNORAR",
      extractionOperatorName: "Op",
      extractionAt: "2026-01-01T10:00",
    };
    expect(getMissingOriginFields(values)).toEqual([]);
    expect(cleanShareOriginValues(values).recorderSerialNumber).toBeUndefined();
  });
});
