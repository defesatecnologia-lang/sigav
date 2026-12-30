import { Stack, Text, TextInput } from "@mantine/core";
import { FormattedMessage } from "react-intl";
import useTranslate from "../../../../hooks/useTranslate.hook";
import { FileUpload } from "../../../../types/File.type";
import { getNormalizedFileName } from "../../../../utils/file.util";
import { SHA256_HEX_REGEX } from "../../../../utils/shareOrigin.util";

/**
 * Hash SHA-256 declarado na origem, POR ARQUIVO (certificado v1.1 §5.2) —
 * não fica no acordeão de origem porque varia por arquivo.
 */
const FileSourceHashFields = ({
  files,
  sourceSha256s,
  onSourceSha256Change,
}: {
  files: FileUpload[];
  sourceSha256s: Record<number, string>;
  onSourceSha256Change: (index: number, value: string) => void;
}) => {
  const t = useTranslate();

  if (files.length === 0) {
    return null;
  }

  return (
    <Stack align="stretch" gap="xs">
      <Text size="sm" style={{ fontWeight: 600 }}>
        <FormattedMessage id="upload.modal.accordion.file-hashes.title" />
      </Text>
      <Text size="xs" c="dimmed">
        <FormattedMessage id="upload.modal.accordion.file-hashes.hint" />
      </Text>
      {files.map((file, index) => (
        <Stack align="stretch" gap="xs" key={index}>
          <Text size="sm" style={{ fontWeight: 600 }} truncate>
            {getNormalizedFileName(file)}
          </Text>
          <TextInput
            variant="filled"
            placeholder={t("upload.modal.accordion.file-hashes.placeholder")}
            value={sourceSha256s[index] || ""}
            error={
              sourceSha256s[index] && !SHA256_HEX_REGEX.test(sourceSha256s[index])
                ? t("upload.modal.accordion.file-hashes.error.invalid")
                : undefined
            }
            onChange={(event) => {
              onSourceSha256Change(index, event.currentTarget.value.trim());
            }}
          />
        </Stack>
      ))}
    </Stack>
  );
};

export default FileSourceHashFields;
