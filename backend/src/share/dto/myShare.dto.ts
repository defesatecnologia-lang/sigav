import { Expose, plainToClass, Type } from "class-transformer";
import { ShareDTO, FileDTO } from "@/shared/dto";
import { OmitType } from "@nestjs/swagger";
import { MyShareSecurityDTO } from "./myShareSecurity.dto";

export class MyShareDTO extends OmitType(ShareDTO, [
  "files",
  "from",
  "fromList",
] as const) {
  @Expose()
  views!: number;

  @Expose()
  downloads!: number;

  @Expose()
  createdAt!: Date;

  @Expose()
  recipients!: string[];

  @Expose()
  @Type(() => OmitType(FileDTO, ["shareId", "from"] as const))
  files!: Omit<FileDTO, "shareId" | "from">[];

  @Expose()
  security?: MyShareSecurityDTO;

  @Expose()
  uploadLocked!: boolean;

  // Origem da evidência (v1.1): somente o DTO do dono expõe estes campos —
  // o ShareDTO público (link compartilhado) não os declara.
  @Expose() sourceServerName?: string | null;
  @Expose() sourceServerAddress?: string | null;
  @Expose() sourceServerSerialNumber?: string | null;
  @Expose() sourceServerVersion?: string | null;
  @Expose() cameraId?: string | null;
  @Expose() cameraName?: string | null;
  @Expose() cameraLocation?: string | null;
  @Expose() cameraChannel?: string | null;
  @Expose() recorderType?: string | null;
  @Expose() recorderManufacturer?: string | null;
  @Expose() recorderModel?: string | null;
  @Expose() recorderVersion?: string | null;
  @Expose() recorderSerialNumber?: string | null;
  @Expose() recorderAddress?: string | null;
  @Expose() recorderChannel?: string | null;
  @Expose() extractionOperatorName?: string | null;
  @Expose() extractionAt?: Date | null;
  @Expose() extractionTool?: string | null;

  from(partial: Partial<MyShareDTO>) {
    return plainToClass(MyShareDTO, partial, { excludeExtraneousValues: true });
  }

  fromList(partial: Partial<MyShareDTO>[]) {
    return partial.map((part) =>
      plainToClass(MyShareDTO, part, { excludeExtraneousValues: true }),
    );
  }
}