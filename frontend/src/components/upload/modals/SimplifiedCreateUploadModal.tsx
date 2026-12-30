import {
  Accordion,
  Alert,
  Button,
  Group,
  Stack,
  Textarea,
  TextInput,
} from "@mantine/core";
import { useForm } from "@mantine/form";
import { useModals } from "@mantine/modals";
import { useState } from "react";
import { TbAlertCircle } from "react-icons/tb";
import { FormattedMessage } from "react-intl";
import * as yup from "yup";
import useTranslate from "../../../hooks/useTranslate.hook";
import { FileUpload } from "../../../types/File.type";
import { CreateShare } from "../../../types/share.type";
import { showBlockingErrorModal } from "../../core/showBlockingErrorModal";
import toast from "../../../utils/toast.util";
import { generateAvailableLink } from "../../../utils/shareId.util";
import { Timespan } from "../../../types/timespan.type";
import FileDescriptionFields from "./sections/FileDescriptionFields";
import FileSourceHashFields from "./sections/FileSourceHashFields";
import ShareOriginFields from "./sections/ShareOriginFields";
import {
  emptyOriginFormValues,
  originPayloadFromForm,
  validateOriginForm,
  type ShareOriginFormValues,
} from "./sections/shareOriginForm";
import { SHA256_HEX_REGEX } from "../../../utils/shareOrigin.util";

const SimplifiedCreateUploadModal = ({
  uploadCallback,
  files,
  options,
  onCancel,
}: {
  files: FileUpload[];
  uploadCallback: (createShare: CreateShare, files: FileUpload[]) => void;
  onCancel?: () => void;
  options: {
    isUserSignedIn: boolean;
    enableEmailRecepients: boolean;
    maxExpiration: Timespan;
    shareIdLength: number;
  };
}) => {
  const modals = useModals();
  const t = useTranslate();

  const [showNotSignedInAlert, setShowNotSignedInAlert] = useState(true);

  const validationSchema = yup.object().shape({
    name: yup
      .string()
      .transform((value) => value || undefined)
      .min(3, t("common.error.too-short", { length: 3 }))
      .max(30, t("common.error.too-long", { length: 30 })),
  });

  const [fileDescriptions, setFileDescriptions] = useState<Record<number, string>>({});
  const [sourceSha256s, setSourceSha256s] = useState<Record<number, string>>({});
  const [originValues, setOriginValues] = useState<ShareOriginFormValues>(
    emptyOriginFormValues(),
  );
  const [originErrors, setOriginErrors] = useState<Partial<Record<string, string>>>({});
  const [originTouched, setOriginTouched] = useState(false);

  const setOriginField = (field: string, value: string | null) => {
    setOriginValues((prev) => ({ ...prev, [field]: value ?? "" }));
    if (originTouched) {
      setOriginErrors(
        validateOriginForm(
          { ...originValues, [field]: value ?? "" },
          (key) => t(key),
        ),
      );
    }
  };

  const form = useForm({
    initialValues: {
      name: undefined,
      description: undefined,
    },
    validate: (values) => {
      try {
        validationSchema.validateSync(values, { abortEarly: false });
        return {};
      } catch (err: any) {
        const errors: Record<string, string> = {};
        err.inner?.forEach((e: any) => {
          if (e.path) errors[e.path] = e.message;
        });
        return errors;
      }
    },
  });

  const onSubmit = form.onSubmit(async (values) => {
    let link: string | undefined;
    try {
      link = await generateAvailableLink(options.shareIdLength);
    } catch (e: any) {
      const errorCode = e?.response?.data?.error;
      if (errorCode === "idInUse") {
        // should not normally happen — recursive generation would have tried another id
        toast.error(t("upload.modal.link.error.taken"));
        return;
      }
      showBlockingErrorModal(modals, {
        title: t("common.error"),
        description: t("common.error.unknown"),
        actions: [
          {
            label: t("common.button.retry"),
            color: "blue",
            variant: "filled",
            onClick: () => generateAvailableLink(options.shareIdLength),
          },
        ],
      });
      return;
    }

    if (!link) {
      return;
    }

    // Matriz §6.2 validada no cliente (backend reconfirma).
    const originValidation = validateOriginForm(originValues, (key) => t(key));
    setOriginTouched(true);
    setOriginErrors(originValidation);
    if (Object.keys(originValidation).length > 0) return;

    const hasInvalidHash = Object.values(sourceSha256s).some(
      (value) => value !== "" && !SHA256_HEX_REGEX.test(value),
    );
    if (hasInvalidHash) return;

    uploadCallback(
      {
        id: link,
        name: values.name,
        expiration: "never",
        recipients: [],
        description: values.description,
        security: {
          password: undefined,
          maxViews: undefined,
        },
        ...originPayloadFromForm(originValues),
      },
      files.map((file, index) => ({
        ...file,
        description: fileDescriptions[index] || undefined,
        sourceSha256: sourceSha256s[index] || undefined,
      })),
    );
  });

  return (
    <Stack>
      {showNotSignedInAlert && !options.isUserSignedIn && (
        <Alert
          withCloseButton
          onClose={() => setShowNotSignedInAlert(false)}
          icon={<TbAlertCircle size={16} />}
          title={t("upload.modal.not-signed-in")}
          color="yellow"
        >
          <FormattedMessage id="upload.modal.not-signed-in-description" />
        </Alert>
      )}
      <form onSubmit={onSubmit}>
        <Stack align="stretch">
          <Stack align="stretch">
            <TextInput
              variant="filled"
              placeholder={t(
                "upload.modal.accordion.name-and-description.name.placeholder",
              )}
              {...form.getInputProps("name")}
            />
            <Textarea
              variant="filled"
              placeholder={t(
                "upload.modal.accordion.name-and-description.description.placeholder",
              )}
              {...form.getInputProps("description")}
            />
          </Stack>
          {files.length > 0 && (
            <FileDescriptionFields
              files={files}
              fileDescriptions={fileDescriptions}
              onFileDescriptionChange={(index, value) => {
                setFileDescriptions((prev) => ({
                  ...prev,
                  [index]: value,
                }));
              }}
            />
          )}
          <Accordion multiple defaultValue={["origin"]}>
            <Accordion.Item value="origin" style={{ borderBottom: "none" }}>
              <Accordion.Control>
                <FormattedMessage id="upload.modal.accordion.origin.title" />
              </Accordion.Control>
              <Accordion.Panel>
                <ShareOriginFields
                  values={originValues}
                  onChange={setOriginField}
                  errors={originErrors}
                />
              </Accordion.Panel>
            </Accordion.Item>
            {files.length > 0 && (
              <Accordion.Item value="file-hashes" style={{ borderBottom: "none" }}>
                <Accordion.Control>
                  <FormattedMessage id="upload.modal.accordion.file-hashes.title" />
                </Accordion.Control>
                <Accordion.Panel>
                  <FileSourceHashFields
                    files={files}
                    sourceSha256s={sourceSha256s}
                    onSourceSha256Change={(index, value) => {
                      setSourceSha256s((prev) => ({
                        ...prev,
                        [index]: value,
                      }));
                    }}
                  />
                </Accordion.Panel>
              </Accordion.Item>
            )}
          </Accordion>
          <Group justify="flex-end">
            <Button
              type="button"
              variant="default"
              onClick={onCancel ?? (() => modals.closeAll())}
            >
              <FormattedMessage id="common.button.cancel" />
            </Button>
            <Button type="submit" data-autofocus>
              <FormattedMessage id="common.button.share" />
            </Button>
          </Group>
        </Stack>
      </form>
    </Stack>
  );
};

export default SimplifiedCreateUploadModal;