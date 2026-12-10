import { Button, Center, Group } from "@mantine/core";
import React, { useRef } from "react";
import { FormattedMessage } from "react-intl";
import useTranslate from "../../hooks/useTranslate.hook";
import { FileUpload } from "../../types/File.type";
import { byteToHumanSizeString } from "../../utils/fileSize.util";
import toast from "../../utils/toast.util";
import { uuid } from "../../utils/uuid.util";
import { isFileSystemAccessSupported, listDirectoryFiles, pickDirectory } from "../../utils/fileSystem.util";

const Dropzone = ({
  title,
  isUploading,
  maxShareSize,
  currentFilesSize = 0,
  onFilesChanged,
}: {
  title?: string;
  isUploading: boolean;
  maxShareSize: number;
  currentFilesSize?: number;
  onFilesChanged: (files: FileUpload[]) => void;
}) => {
  const t = useTranslate();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  const toFileUploads = (filesArray: File[], useRelativePath = false): FileUpload[] =>
    filesArray.map((newFile) => ({
      id: uuid(),
      name: useRelativePath ? (newFile.webkitRelativePath || newFile.name) : newFile.name,
      size: newFile.size.toString(),
      description: undefined,
      shareId: "",
      createdAt: new Date(),
      mimeType: newFile.type || false,
      uploadingProgress: 0,
      file: newFile,
    }));

  const emitFiles = (files: FileUpload[]) => {
    const fileSizeSum = files.reduce((n, { size }) => n + Number(size), 0);
    if (fileSizeSum + currentFilesSize > maxShareSize) {
      toast.error(
        t("upload.dropzone.notify.file-too-big", {
          maxSize: byteToHumanSizeString(maxShareSize),
        }),
      );
      return;
    }
    onFilesChanged(files);
  };

  const handleFileSelect = (event: React.ChangeEvent<HTMLInputElement>) => {
    const filesList = event.target.files;
    if (!filesList) return;
    emitFiles(toFileUploads(Array.from(filesList), false));
    event.target.value = "";
  };

  const handleFolderSelect = (event: React.ChangeEvent<HTMLInputElement>) => {
    const filesList = event.target.files;
    if (!filesList) return;
    emitFiles(toFileUploads(Array.from(filesList), true));
    event.target.value = "";
  };

  const handlePickDirectory = async () => {
    const dirHandle = await pickDirectory();
    if (!dirHandle) return;

    const entries = await listDirectoryFiles(dirHandle);
    const files: FileUpload[] = entries.map(({ file, relativePath }) => ({
      id: uuid(),
      name: relativePath,
      size: file.size.toString(),
      description: undefined,
      shareId: "",
      createdAt: new Date(),
      mimeType: file.type || false,
      uploadingProgress: 0,
      file,
      dirHandle,
      relativeDirPath: relativePath.split("/").slice(0, -1).join("/"),
    }));

    emitFiles(files);
  };

  const handleFolderClick = () => {
    if (isFileSystemAccessSupported()) {
      void handlePickDirectory();
    } else {
      folderInputRef.current?.click();
    }
  };

  return (
    <div style={{ position: "relative", marginBottom: 30 }}>
      <input
        type="file"
        ref={fileInputRef}
        style={{ display: "none" }}
        multiple
        onChange={handleFileSelect}
      />
      <input
        type="file"
        ref={folderInputRef}
        style={{ display: "none" }}
        {...({
          webkitdirectory: "",
          directory: "",
        } as React.InputHTMLAttributes<HTMLInputElement>)}
        multiple
        onChange={handleFolderSelect}
      />
      <Center>
        <Group gap="sm">
          <Button
            variant="filled"
            size="lg"
            radius="xl"
            disabled={isUploading}
            onClick={() => fileInputRef.current?.click()}
            leftSection={<img src="/img/images/subir.png" alt="" width={22} height={22} />}
          >
            {currentFilesSize > 0 ? (
              <FormattedMessage id="upload.button.folder.append" />
            ) : (
              "Carregar Videos"
            )}
          </Button>
          <Button
            variant="light"
            size="lg"
            radius="xl"
            disabled={isUploading}
            onClick={handleFolderClick}
          >
            <FormattedMessage id="upload.button.selectFolder" />
          </Button>
        </Group>
      </Center>
    </div>
  );
};
export default Dropzone;
