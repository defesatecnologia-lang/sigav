import { IsString, Length } from "class-validator";

export class RevokeCertificateDTO {
  @IsString()
  @Length(3, 500)
  reason!: string;
}
