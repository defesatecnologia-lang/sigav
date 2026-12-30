import { Transform } from "class-transformer";
import {
  IsDateString,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
} from "class-validator";
import {
  normalizeRecorderType,
  RECORDER_TYPES,
} from "../domain/share-origin.validation";

/**
 * Campos de origem da evidência (certificado v1.1, §4.3), compartilhados
 * entre criação e edição. Todos opcionais no DTO: a matriz de
 * obrigatoriedade condicional (§6.2) é validada no serviço via
 * `getShareOriginMissingFields` sobre os dados mesclados.
 */
export abstract class ShareOriginDTO {
  @IsOptional()
  @IsString()
  @MaxLength(255)
  sourceServerName?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(512)
  sourceServerAddress?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  sourceServerSerialNumber?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  sourceServerVersion?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  cameraId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  cameraName?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  cameraLocation?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  cameraChannel?: string | null;

  @IsOptional()
  @Transform(({ value }) =>
    typeof value === "string" ? normalizeRecorderType(value) : value,
  )
  @IsIn(RECORDER_TYPES)
  recorderType?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  recorderManufacturer?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  recorderModel?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  recorderVersion?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  recorderSerialNumber?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(512)
  recorderAddress?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  recorderChannel?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  extractionOperatorName?: string | null;

  @IsOptional()
  @IsDateString()
  extractionAt?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  extractionTool?: string | null;
}
