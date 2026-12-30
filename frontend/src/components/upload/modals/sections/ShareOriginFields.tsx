import {
  NativeSelect,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import { FormattedMessage } from "react-intl";
import useTranslate from "../../../../hooks/useTranslate.hook";
import {
  getMissingOriginFields,
  normalizeRecorderTypeFrontend,
  type ShareOriginValues,
} from "../../../../utils/shareOrigin.util";

/**
 * Acordeão "Origem da evidência" (certificado v1.1 §7): dados manuais do
 * Servidor das Câmeras (SISema), câmera, dispositivo de gravação e extração.
 * O hash declarado na origem NÃO fica aqui: é por arquivo, no item de upload
 * (sourceSha256). Placeholders indicam onde encontrar cada valor.
 */
const ShareOriginFields = ({
  values,
  onChange,
  errors,
  disabled = false,
}: {
  values: ShareOriginValues;
  onChange: (field: keyof ShareOriginValues, value: string | null) => void;
  errors?: Partial<Record<string, string>>;
  disabled?: boolean;
}) => {
  const t = useTranslate();
  const recorderType = normalizeRecorderTypeFrontend(values.recorderType);
  const isRecorder = ["DRV", "DVR", "NVR"].includes(recorderType);
  const isCamera = recorderType === "CAMERA";
  const hasType = isRecorder || isCamera;

  const err = (field: string) => errors?.[field];

  return (
    <Stack align="stretch" gap="sm">
      <Text size="xs" c="dimmed">
        <FormattedMessage id="upload.modal.accordion.origin.hint" />
      </Text>

      <Text size="sm" fw={600}>
        <FormattedMessage id="upload.modal.accordion.origin.section.server" />
      </Text>
      <TextInput
        variant="filled"
        disabled={disabled}
        label={t("upload.modal.accordion.origin.server-name")}
        placeholder={t("upload.modal.accordion.origin.server-name.placeholder")}
        withAsterisk
        error={err("sourceServerName")}
        value={values.sourceServerName ?? ""}
        onChange={(e) => onChange("sourceServerName", e.currentTarget.value || null)}
      />
      <TextInput
        variant="filled"
        disabled={disabled}
        label={t("upload.modal.accordion.origin.server-address")}
        placeholder={t("upload.modal.accordion.origin.server-address.placeholder")}
        error={err("sourceServerAddress")}
        value={values.sourceServerAddress ?? ""}
        onChange={(e) => onChange("sourceServerAddress", e.currentTarget.value || null)}
      />
      <TextInput
        variant="filled"
        disabled={disabled}
        label={t("upload.modal.accordion.origin.server-serial")}
        placeholder={t("upload.modal.accordion.origin.server-serial.placeholder")}
        error={err("sourceServerSerialNumber")}
        value={values.sourceServerSerialNumber ?? ""}
        onChange={(e) => onChange("sourceServerSerialNumber", e.currentTarget.value || null)}
      />
      <TextInput
        variant="filled"
        disabled={disabled}
        label={t("upload.modal.accordion.origin.server-version")}
        placeholder={t("upload.modal.accordion.origin.server-version.placeholder")}
        error={err("sourceServerVersion")}
        value={values.sourceServerVersion ?? ""}
        onChange={(e) => onChange("sourceServerVersion", e.currentTarget.value || null)}
      />

      <Text size="sm" fw={600} mt="xs">
        <FormattedMessage id="upload.modal.accordion.origin.section.camera" />
      </Text>
      <TextInput
        variant="filled"
        disabled={disabled}
        label={t("upload.modal.accordion.origin.camera-name")}
        placeholder={t("upload.modal.accordion.origin.camera-name.placeholder")}
        withAsterisk={hasType}
        error={err("cameraName")}
        value={values.cameraName ?? ""}
        onChange={(e) => onChange("cameraName", e.currentTarget.value || null)}
      />
      <TextInput
        variant="filled"
        disabled={disabled}
        label={t("upload.modal.accordion.origin.camera-id")}
        placeholder={t("upload.modal.accordion.origin.camera-id.placeholder")}
        error={err("cameraId")}
        value={values.cameraId ?? ""}
        onChange={(e) => onChange("cameraId", e.currentTarget.value || null)}
      />
      <TextInput
        variant="filled"
        disabled={disabled}
        label={t("upload.modal.accordion.origin.camera-location")}
        placeholder={t("upload.modal.accordion.origin.camera-location.placeholder")}
        withAsterisk={hasType}
        error={err("cameraLocation")}
        value={values.cameraLocation ?? ""}
        onChange={(e) => onChange("cameraLocation", e.currentTarget.value || null)}
      />
      <TextInput
        variant="filled"
        disabled={disabled}
        label={t("upload.modal.accordion.origin.camera-channel")}
        placeholder={t("upload.modal.accordion.origin.camera-channel.placeholder")}
        error={err("cameraChannel")}
        value={values.cameraChannel ?? ""}
        onChange={(e) => onChange("cameraChannel", e.currentTarget.value || null)}
      />

      <Text size="sm" fw={600} mt="xs">
        <FormattedMessage id="upload.modal.accordion.origin.section.recorder" />
      </Text>
      <NativeSelect
        variant="filled"
        disabled={disabled}
        label={t("upload.modal.accordion.origin.recorder-type")}
        data={[
          { value: "", label: t("upload.modal.accordion.origin.recorder-type.none") },
          { value: "DRV", label: "DRV" },
          { value: "DVR", label: "DVR" },
          { value: "NVR", label: "NVR" },
          { value: "CAMERA", label: t("upload.modal.accordion.origin.recorder-type.camera") },
        ]}
        value={recorderType}
        error={err("recorderType")}
        onChange={(e) => onChange("recorderType", e.currentTarget.value || null)}
      />
      {isRecorder && (
        <>
          <TextInput
            variant="filled"
            disabled={disabled}
            label={t("upload.modal.accordion.origin.recorder-manufacturer")}
            placeholder={t("upload.modal.accordion.origin.recorder-manufacturer.placeholder")}
            error={err("recorderManufacturer")}
            value={values.recorderManufacturer ?? ""}
            onChange={(e) => onChange("recorderManufacturer", e.currentTarget.value || null)}
          />
          <TextInput
            variant="filled"
            disabled={disabled}
            label={t("upload.modal.accordion.origin.recorder-model")}
            placeholder={t("upload.modal.accordion.origin.recorder-model.placeholder")}
            error={err("recorderModel")}
            value={values.recorderModel ?? ""}
            onChange={(e) => onChange("recorderModel", e.currentTarget.value || null)}
          />
          <TextInput
            variant="filled"
            disabled={disabled}
            label={t("upload.modal.accordion.origin.recorder-version")}
            description={t("upload.modal.accordion.origin.recorder-version.description")}
            placeholder={t("upload.modal.accordion.origin.recorder-version.placeholder")}
            withAsterisk
            error={err("recorderVersion")}
            value={values.recorderVersion ?? ""}
            onChange={(e) => onChange("recorderVersion", e.currentTarget.value || null)}
          />
          <TextInput
            variant="filled"
            disabled={disabled}
            label={t("upload.modal.accordion.origin.recorder-serial")}
            placeholder={t("upload.modal.accordion.origin.recorder-serial.placeholder")}
            withAsterisk
            error={err("recorderSerialNumber")}
            value={values.recorderSerialNumber ?? ""}
            onChange={(e) => onChange("recorderSerialNumber", e.currentTarget.value || null)}
          />
          <TextInput
            variant="filled"
            disabled={disabled}
            label={t("upload.modal.accordion.origin.recorder-address")}
            placeholder={t("upload.modal.accordion.origin.recorder-address.placeholder")}
            withAsterisk
            error={err("recorderAddress")}
            value={values.recorderAddress ?? ""}
            onChange={(e) => onChange("recorderAddress", e.currentTarget.value || null)}
          />
          <TextInput
            variant="filled"
            disabled={disabled}
            label={t("upload.modal.accordion.origin.recorder-channel")}
            placeholder={t("upload.modal.accordion.origin.recorder-channel.placeholder")}
            error={err("recorderChannel")}
            value={values.recorderChannel ?? ""}
            onChange={(e) => onChange("recorderChannel", e.currentTarget.value || null)}
          />
        </>
      )}

      <Text size="sm" fw={600} mt="xs">
        <FormattedMessage id="upload.modal.accordion.origin.section.extraction" />
      </Text>
      <TextInput
        variant="filled"
        disabled={disabled}
        label={t("upload.modal.accordion.origin.extraction-operator")}
        placeholder={t("upload.modal.accordion.origin.extraction-operator.placeholder")}
        withAsterisk={hasType}
        error={err("extractionOperatorName")}
        value={values.extractionOperatorName ?? ""}
        onChange={(e) => onChange("extractionOperatorName", e.currentTarget.value || null)}
      />
      <TextInput
        variant="filled"
        type="datetime-local"
        disabled={disabled}
        label={t("upload.modal.accordion.origin.extraction-at")}
        description={t("upload.modal.accordion.origin.extraction-at.description")}
        placeholder={t("upload.modal.accordion.origin.extraction-at.placeholder")}
        withAsterisk={hasType}
        error={err("extractionAt")}
        value={
          values.extractionAt
            ? String(values.extractionAt).slice(0, 16)
            : ""
        }
        onChange={(e) =>
          onChange("extractionAt", e.currentTarget.value || null)
        }
      />
      <TextInput
        variant="filled"
        disabled={disabled}
        label={t("upload.modal.accordion.origin.extraction-tool")}
        placeholder={t("upload.modal.accordion.origin.extraction-tool.placeholder")}
        error={err("extractionTool")}
        value={values.extractionTool ?? ""}
        onChange={(e) => onChange("extractionTool", e.currentTarget.value || null)}
      />
    </Stack>
  );
};

export default ShareOriginFields;
