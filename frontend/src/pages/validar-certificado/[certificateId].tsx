import {
  Badge,
  Box,
  Card,
  Container,
  Group,
  Loader,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { useRouter } from "next/router";
import { useEffect, useState } from "react";
import Meta from "../../components/Meta";
import useTranslate from "../../hooks/useTranslate.hook";
import { TbCertificate, TbCircleCheck, TbCircleX } from "react-icons/tb";

type PublicValidation = {
  found: boolean;
  certificateId: string;
  status:
    | "VALIDO"
    | "REVOGADO"
    | "ASSINATURA_INVALIDA"
    | "NAO_VERIFICAVEL"
    | "NAO_ENCONTRADO";
  signatureStatus: string;
  issuedAt: string | null;
  certificateVersion: number | null;
  hashComparisonStatus: string | null;
  registeredSha256: string | null;
  revokedAt: string | null;
};

const statusColors: Record<PublicValidation["status"], string> = {
  VALIDO: "green",
  REVOGADO: "red",
  ASSINATURA_INVALIDA: "red",
  NAO_VERIFICAVEL: "orange",
  NAO_ENCONTRADO: "gray",
};

const hashCommand = "shasum -a 256 <arquivo>";

/**
 * Consulta pública de autenticidade (certificado v1.1 §9): página sem
 * autenticação, destino do QR Code do PDF. Mostra SOMENTE a lista branca
 * devolvida pela API — sem nome de arquivo, responsável ou dados da origem.
 */
const ValidateCertificatePage = () => {
  const router = useRouter();
  const t = useTranslate();
  const certificateId = router.query.certificateId as string | undefined;
  const [result, setResult] = useState<PublicValidation | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!certificateId) return;
    let cancelled = false;
    setError(null);
    setResult(null);
    fetch(`/api/validar-certificado/${encodeURIComponent(certificateId)}`)
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return (await response.json()) as PublicValidation;
      })
      .then((data) => {
        if (!cancelled) setResult(data);
      })
      .catch(() => {
        if (!cancelled) setError(t("validate-certificate.error"));
      });
    return () => {
      cancelled = true;
    };
  }, [certificateId, t]);

  return (
    <>
      <Meta title={t("validate-certificate.title")} />
      <Container size="sm" py="xl">
        <Stack gap="lg">
          <Group gap="sm">
            <TbCertificate size={32} />
            <Title order={1}>{t("validate-certificate.title")}</Title>
          </Group>

          {!certificateId && (
            <Text c="dimmed">{t("validate-certificate.error")}</Text>
          )}

          {certificateId && !result && !error && (
            <Group justify="center" py="xl">
              <Loader />
            </Group>
          )}

          {error && (
            <Card withBorder>
              <Group gap="sm">
                <TbCircleX color="red" />
                <Text>{error}</Text>
              </Group>
            </Card>
          )}

          {result && !result.found && (
            <Card withBorder>
              <Group gap="sm">
                <TbCircleX color="gray" />
                <Text>{t("validate-certificate.not-found")}</Text>
              </Group>
            </Card>
          )}

          {result?.found && (
            <Card withBorder>
              <Stack gap="md">
                <Group justify="space-between">
                  <Text fw={700}>{t("validate-certificate.certificate")}</Text>
                  <Badge color={statusColors[result.status]} size="lg">
                    {t(`validate-certificate.status.${result.status}`)}
                  </Badge>
                </Group>
                <Group gap="xs">
                  <Text size="sm" c="dimmed">
                    {t("validate-certificate.id")}
                  </Text>
                  <Text size="sm" style={{ fontFamily: "monospace" }}>
                    {result.certificateId}
                  </Text>
                </Group>
                {result.issuedAt && (
                  <Group gap="xs">
                    <Text size="sm" c="dimmed">
                      {t("validate-certificate.issued-at")}
                    </Text>
                    <Text size="sm">
                      {new Date(result.issuedAt).toLocaleString("pt-BR")}
                    </Text>
                  </Group>
                )}
                <Group gap="xs">
                  <Text size="sm" c="dimmed">
                    {t("validate-certificate.signature")}
                  </Text>
                  <Text size="sm">{result.signatureStatus}</Text>
                </Group>
                <Group gap="xs">
                  <Text size="sm" c="dimmed">
                    {t("validate-certificate.integrity")}
                  </Text>
                  <Text size="sm">
                    {result.hashComparisonStatus
                      ? t(
                          `validate-certificate.hash.${result.hashComparisonStatus}`,
                        )
                      : "—"}
                  </Text>
                </Group>
                {result.registeredSha256 && (
                  <Box
                    p="xs"
                    style={{
                      borderRadius: 8,
                      background: "rgba(0,0,0,0.04)",
                      fontFamily: "monospace",
                      fontSize: 12,
                      wordBreak: "break-all",
                    }}
                  >
                    {result.registeredSha256}
                  </Box>
                )}
                {result.revokedAt && (
                  <Text size="sm" c="red">
                    {t("validate-certificate.revoked-at")}{" "}
                    {new Date(result.revokedAt).toLocaleString("pt-BR")}
                  </Text>
                )}
                <Group gap="xs" align="flex-start">
                  <TbCircleCheck style={{ marginTop: 3 }} />
                  <Text size="sm" c="dimmed">
                    {t("validate-certificate.footer.how-to")}{" "}
                    <Text span style={{ fontFamily: "monospace" }} inherit>
                      {hashCommand}
                    </Text>
                  </Text>
                </Group>
              </Stack>
            </Card>
          )}
        </Stack>
      </Container>
    </>
  );
};

export default ValidateCertificatePage;
