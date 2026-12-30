import User from "./user.type";
import { FileRecord } from "./File.type";

/** Origem da evidência (certificado v1.1 §4.3) — manual, por compartilhamento. */
export type ShareOriginData = {
  sourceServerName?: string | null;
  sourceServerAddress?: string | null;
  sourceServerSerialNumber?: string | null;
  sourceServerVersion?: string | null;
  cameraId?: string | null;
  cameraName?: string | null;
  cameraLocation?: string | null;
  cameraChannel?: string | null;
  recorderType?: string | null;
  recorderManufacturer?: string | null;
  recorderModel?: string | null;
  recorderVersion?: string | null;
  recorderSerialNumber?: string | null;
  recorderAddress?: string | null;
  recorderChannel?: string | null;
  extractionOperatorName?: string | null;
  extractionAt?: string | null;
  extractionTool?: string | null;
};

export type Share = {
  id: string;
  name?: string;
  files: FileRecord[];
  creator?: User;
  description?: string;
  expiration: Date;
  size: number;
  hasPassword: boolean;
};

export type CompletedShare = Share & {
  maxViews?: number;
  maxDownloads?: number;
};

export type CreateShare = ShareOriginData & {
  id: string;
  name?: string;
  description?: string;
  recipients: string[];
  expiration: string;
  security: ShareSecurity;
  size?: number;
};

export type UpdateShare = ShareOriginData & {
  name?: string | null;
  description?: string | null;
  expiration?: string;
  security?: {
    password?: string;
    removePassword?: boolean;
    maxViews?: number | null;
    maxDownloads?: number | null;
  };
};

export type ShareMetaData = {
  id: string;
  isZipReady: boolean;
};

export type MyShare = Omit<Share, "hasPassword"> &
  ShareOriginData & {
    views: number;
    downloads?: number;
    createdAt: Date;
    uploadLocked?: boolean;
    security?: MyShareSecurity;
  };

export type ShareSecurity = {
  maxViews?: number;
  maxDownloads?: number;
  password?: string;
};

export type MyShareSecurity = {
  passwordProtected: boolean;
  maxViews?: number;
  maxDownloads?: number;
};
