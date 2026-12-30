import { Button, Center, Tooltip } from "@mantine/core";
import React, { useEffect, useId, useRef, useState } from "react";
import { FormattedMessage } from "react-intl";
import { TbFolderOpen } from "react-icons/tb";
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
  const fileInputId = useId();
  const folderInputId = useId();

  // Começa false (SSR/primeira pintura): o botão de pasta rende como
  // <label> nativo e abre o seletor mesmo sem JS. Após montar, se o
  // navegador suportar a File System API, ele vira o botão que chama
  // showDirectoryPicker (preserva dirHandle/caminhos relativos).
  const [fsSupported, setFsSupported] = useState(false);
  useEffect(() => {
    setFsSupported(isFileSystemAccessSupported());
  }, []);

  // Oculto mas não display:none: alguns navegadores recusam abrir o
  // seletor via click() programático em input com display:none.
  const visuallyHidden: React.CSSProperties = {
    position: "absolute",
    width: 1,
    height: 1,
    opacity: 0,
    overflow: "hidden",
    clipPath: "inset(50%)",
    whiteSpace: "nowrap",
    border: 0,
    padding: 0,
    margin: -1,
  };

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

  // O clique do mouse abre o seletor pela ativação nativa do <label>
  // (htmlFor), sem depender de JS/hidratação — em abas com JS morto
  // (cache antigo após redeploy) o relay botão→input.click() não abria
  // nada. Este handler só cobre o teclado (Enter/espaço no label).
  const handleFileKeyDown = (event: React.KeyboardEvent) => {
    if (isUploading) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      fileInputRef.current?.click();
    }
  };

  const handleFolderClick = () => {
    if (isFileSystemAccessSupported()) {
      void handlePickDirectory();
    } else {
      folderInputRef.current?.click();
    }
  };

  // Teclado no label de pasta (fallback sem File System API), igual ao
  // de arquivo: Enter/espaço repassa o clique ao input.
  const handleFolderKeyDown = (event: React.KeyboardEvent) => {
    if (isUploading) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      folderInputRef.current?.click();
    }
  };

  return (
    <div style={{ position: "relative", marginBottom: 30 }}>
      <input
        type="file"
        id={fileInputId}
        ref={fileInputRef}
        style={visuallyHidden}
        tabIndex={-1}
        aria-hidden="true"
        multiple
        onChange={handleFileSelect}
      />
      <input
        type="file"
        id={folderInputId}
        ref={folderInputRef}
        style={visuallyHidden}
        tabIndex={-1}
        aria-hidden="true"
        {...({
          webkitdirectory: "",
          directory: "",
        } as React.InputHTMLAttributes<HTMLInputElement>)}
        multiple
        onChange={handleFolderSelect}
      />
      <Center>
        {/* Botão dividido em duas metades iguais (cores distintas): um
            <input type="file"> não mistura arquivo(s) e pasta (com
            webkitdirectory o seletor vira só de pastas; sem ele, só de
            arquivos). Metade esquerda = arquivos avulsos; metade direita
            = pasta inteira (vídeos/fotos dentro dela). O tooltip mostra
            a ação ao passar o mouse; o texto da metade já a nomeia. */}
        <Button.Group style={{ width: "100%", maxWidth: 640 }}>
          <Tooltip label={t("upload.button.selectFile")} position="bottom" withArrow>
            <Button
              component="label"
              htmlFor={fileInputId}
              role="button"
              tabIndex={isUploading ? -1 : 0}
              variant="filled"
              color="blue"
              size="lg"
              radius="xl"
              disabled={isUploading}
              style={{
                flex: 1,
                whiteSpace: "normal",
                textAlign: "center",
                cursor: isUploading ? "not-allowed" : "pointer",
              }}
              onClick={(event) => {
                // Durante o upload, impede o label de repassar o clique
                // ao input (a aparência de desabilitado não basta).
                if (isUploading) event.preventDefault();
              }}
              onKeyDown={handleFileKeyDown}
              leftSection={<img src="/img/images/subir.png" alt="" width={22} height={22} />}
            >
              {currentFilesSize > 0 ? (
                <FormattedMessage id="upload.button.folder.append" />
              ) : (
                t("upload.button.selectFile")
              )}
            </Button>
          </Tooltip>
          <Tooltip label={t("upload.button.selectFolder")} position="bottom" withArrow>
            {fsSupported ? (
              <Button
                variant="filled"
                color="teal"
                size="lg"
                radius="xl"
                disabled={isUploading}
                style={{ flex: 1, whiteSpace: "normal", textAlign: "center" }}
                onClick={handleFolderClick}
                leftSection={<TbFolderOpen size={20} />}
              >
                {t("upload.button.selectFolder")}
              </Button>
            ) : (
              <Button
                component="label"
                htmlFor={folderInputId}
                role="button"
                tabIndex={isUploading ? -1 : 0}
                variant="filled"
                color="teal"
                size="lg"
                radius="xl"
                disabled={isUploading}
                style={{
                  flex: 1,
                  whiteSpace: "normal",
                  textAlign: "center",
                  cursor: isUploading ? "not-allowed" : "pointer",
                }}
                onClick={(event) => {
                  if (isUploading) event.preventDefault();
                }}
                onKeyDown={handleFolderKeyDown}
                leftSection={<TbFolderOpen size={20} />}
              >
                {t("upload.button.selectFolder")}
              </Button>
            )}
          </Tooltip>
        </Button.Group>
      </Center>
    </div>
  );
};
export default Dropzone;
