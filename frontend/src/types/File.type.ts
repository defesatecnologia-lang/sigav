import { FileSystemDirectoryHandle } from "../utils/fileSystem.util";

export type FileRecord = {
  id: string;
  name: string;
  size: string | bigint;
  description?: string | null;
  shareId?: string;
  createdAt?: Date | string;
  mimeType?: string | false;
  /** Hash SHA-256 declarado na origem (certificado v1.1 §5.2), por arquivo. */
  sourceSha256?: string | null;
};

export type FileMetaData = {
  id: string;
  name: string;
  size: string;
  description?: string;
  createdAt?: Date | string;
  shareId?: string;
  mimeType?: string | false;
};

export type FileUpload = FileRecord & {
  uploadingProgress: number;
  description?: string;
  /** Hash SHA-256 declarado na origem deste arquivo (opcional, §5.2) */
  sourceSha256?: string;
  /** Original DOM File/Blob for chunked upload */
  file?: globalThis.File;
  /** Pasta de origem do arquivo (File System Access API), quando disponível */
  dirHandle?: FileSystemDirectoryHandle;
  /** Caminho relativo do arquivo dentro da pasta de origem */
  relativeDirPath?: string;
};

export type FileUploadResponse = { id: string; name: string; description?: string };

export type FileListItem = FileUpload | (FileRecord & { deleted?: boolean }) | (FileMetaData & { deleted?: boolean });
