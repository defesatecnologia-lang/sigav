import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
} from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { User } from "../../prisma/generated/prisma/client";
import { GetUser } from "../auth/decorator/getUser.decorator";
import {
  AdminOnly,
  Authenticated,
  Public,
} from "../auth/decorator/guards.decorator";
import { CertificateValidationService } from "./certificate-validation.service";
import { RevokeCertificateDTO } from "./dto/revokeCertificate.dto";

/**
 * Endpoints de validação do certificado (§9), separados dos de
 * compartilhamento: consulta pública sem autenticação (rate limited),
 * validação interna autenticada e revogação por administrador.
 * Rotas sob o prefixo global /api (ex.: GET /api/validar-certificado/:id);
 * a página pública /validar-certificado/:id do frontend consome a rota
 * pública e é o destino do QR Code.
 */
@Controller()
@Throttle({ default: { limit: 60, ttl: 60_000 } })
export class CertificateValidationController {
  constructor(
    private readonly validation: CertificateValidationService,
  ) {}

  @Get("validar-certificado/:certificateId")
  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  async validatePublic(@Param("certificateId") certificateId: string) {
    return this.validation.validatePublic(certificateId);
  }

  @Get("certificates/:certificateId/validate")
  @Authenticated()
  async validateInternal(
    @Param("certificateId") certificateId: string,
    @GetUser() user: User,
  ) {
    return this.validation.validateInternal(certificateId, {
      id: user.id,
      username: user.username,
    });
  }

  @Patch("certificates/:certificateId/revoke")
  @AdminOnly()
  async revoke(
    @Param("certificateId") certificateId: string,
    @Body() body: RevokeCertificateDTO,
    @GetUser() user: User,
  ) {
    return this.validation.revoke(
      certificateId,
      { id: user.id, username: user.username },
      body.reason,
    );
  }
}
