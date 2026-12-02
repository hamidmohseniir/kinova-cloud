export type StorageProviderId = "googleDrive" | "r2";

export interface StorageAccount {
  email?: string;
  displayName?: string;
}

export interface StorageQuota {
  limitBytes: number | null;
  usageBytes: number;
  usageInDriveBytes?: number;
  usageInTrashBytes?: number;
}

export interface StorageSnapshot {
  account: StorageAccount;
  quota: StorageQuota;
  folderId: string;
}

export interface StoredFile {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  createdAt?: string;
}

export type UploadContent = Uint8Array | ReadableStream<Uint8Array>;

export interface UploadInput {
  name: string;
  mimeType: string;
  sizeBytes: number;
  content: UploadContent;
}

export interface DownloadResult {
  body: ReadableStream<Uint8Array>;
  sizeBytes?: number;
}

export interface StorageProvider {
  readonly id: StorageProviderId;
  ensureFolder(): Promise<string>;
  snapshot(): Promise<StorageSnapshot>;
  upload(input: UploadInput): Promise<StoredFile>;
  download(fileId: string): Promise<DownloadResult>;
  delete(fileId: string): Promise<void>;
}
