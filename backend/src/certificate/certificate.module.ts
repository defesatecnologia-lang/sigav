import { Module } from "@nestjs/common";
import { StorageModule } from "../storage/storage.module";
import { CertificateService } from "./certificate.service";
import { CertificateSigningService } from "./certificate-signing.service";
import { CertificateValidationService } from "./certificate-validation.service";
import { CertificateValidationController } from "./certificate-validation.controller";
import { EvidenceCustodyService } from "./evidence-custody.service";

@Module({
  imports: [StorageModule],
  controllers: [CertificateValidationController],
  providers: [
    CertificateService,
    CertificateSigningService,
    CertificateValidationService,
    EvidenceCustodyService,
  ],
  exports: [
    CertificateService,
    CertificateSigningService,
    CertificateValidationService,
    EvidenceCustodyService,
  ],
})
export class CertificateModule {}
