import { describe, expect, it, vi } from "vitest";
import { handleFilesRequest, type FileRecord, type FileRegistry, type FilesDeps } from "./files.js";
import { createWorker } from "./index.js";
import { StorageError, type DownloadResult, type StorageProvider, type StorageSnapshot, type StoredFile, type UploadInput } from "./storage/index.js";
import type { CoreApiEnv } from "./version.js";

const TOKEN = "admin-token-for-tests";
const NOW = new Date("2026-12-02T09:00:00.000Z");

const env: CoreApiEnv = {
  KINOVA_ADMIN_TOKEN: TOKEN,
  SERVICE_VERSION: "0.1.0",
  KINOVA_ENVIRONMENT: "test",
};

const auth = { authorization: `Bearer ${TOKEN}` };

class MemoryRegistry implements FileRegistry {
  readonly records = new Map<string, FileRecord>();

  async insert(record: FileRecord): Promise<void> {
    this.records.set(record.id, { ...record });
  }

  async list(limit: number): Promise<FileRecord[]> {
    return [...this.records.values()]
      .filter((record) => record.deletedAt === null)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
      .slice(0, limit);
  }

  async get(id: string): Promise<FileRecord | null> {
    return this.records.get(id) ?? null;
  }

  async markDeleted(id: string, deletedAt: string): Promise<void> {
    const record = this.records.get(id);
    if (record) this.records.set(id, { ...record, deletedAt });
  }
}

class FakeStorage implements StorageProvider {
  readonly id = "googleDrive" as const;
  readonly ensureFolder = vi.fn<() => Promise<string>>(async () => "folder-1");
  readonly snapshot = vi.fn<() => Promise<StorageSnapshot>>(async () => ({
    account: { email: "kinova@example.com", displayName: "Kinova" },
    quota: { limitBytes: 1000, usageBytes: 900 },
    folderId: "folder-1",
  }));
  readonly upload = vi.fn<(input: UploadInput) => Promise<StoredFile>>(async (input) => ({
    id: "drive-file-1",
    name: input.name,
    mimeType: input.mimeType,
    sizeBytes: input.sizeBytes,
  }));
  readonly download = vi.fn<() => Promise<DownloadResult>>(async () => ({
    body: new Response("file-bytes").body as ReadableStream<Uint8Array>,
    sizeBytes: 10,
  }));
  readonly delete = vi.fn<(fileId: string) => Promise<void>>(async () => undefined);
}

function fakeStorage(): FakeStorage {
  return new FakeStorage();
}

function depsFor(storage: StorageProvider | null, registry: FileRegistry | null): FilesDeps {
  return {
    storageFactory: () => storage,
    registryFactory: () => registry,
    now: () => NOW,
  };
}

function request(path: string, init: RequestInit = {}): Request {
  return new Request(`https://core-api.test${path}`, init);
}

function seed(registry: MemoryRegistry, overrides: Partial<FileRecord> = {}): FileRecord {
  const record: FileRecord = {
    id: "file-1",
    driveFileId: "drive-1",
    name: "photo.jpg",
    mimeType: "image/jpeg",
    sizeBytes: 10,
    kind: "image",
    createdAt: "2026-12-02T08:00:00.000Z",
    deletedAt: null,
    ...overrides,
  };
  registry.records.set(record.id, record);
  return record;
}

async function expectError(response: Response, status: number, code: string): Promise<void> {
  expect(response.status).toBe(status);
  const body = (await response.json()) as { error?: string };
  expect(body.error).toBe(code);
}

describe("worker files API", () => {
  it("ignores paths it does not own", async () => {
    const result = await handleFilesRequest(
      request("/health"),
      env,
      new URL("https://core-api.test/health"),
      depsFor(fakeStorage(), new MemoryRegistry()),
    );
    expect(result).toBeNull();
  });

  it("requires the administrator bearer token", async () => {
    const storage = fakeStorage();
    const registry = new MemoryRegistry();
    const anonymous = await handleFilesRequest(
      request("/files"),
      env,
      new URL("https://core-api.test/files"),
      depsFor(storage, registry),
    );
    await expectError(anonymous as Response, 401, "unauthorized");

    const wrong = await handleFilesRequest(
      request("/files", { headers: { authorization: "Bearer wrong-token" } }),
      env,
      new URL("https://core-api.test/files"),
      depsFor(storage, registry),
    );
    await expectError(wrong as Response, 401, "unauthorized");
    expect(storage.upload).not.toHaveBeenCalled();
  });

  it("reports quota usage and the warning level", async () => {
    const storage = fakeStorage();
    const response = await handleFilesRequest(
      request("/storage/status", { headers: auth }),
      env,
      new URL("https://core-api.test/storage/status"),
      depsFor(storage, new MemoryRegistry()),
    );
    expect(response?.status).toBe(200);
    await expect(response?.json()).resolves.toMatchObject({
      provider: "googleDrive",
      connected: true,
      account: { email: "kinova@example.com" },
      quota: { limitBytes: 1000, usageBytes: 900, remainingBytes: 100, usedPercent: 90 },
      warning: { level: "warning", warnPercent: 85, criticalPercent: 95 },
      folderId: "folder-1",
    });
  });

  it("reports a full Drive as a full warning even when the percentage is low", async () => {
    const storage = fakeStorage();
    storage.snapshot.mockResolvedValueOnce({
      account: {},
      quota: { limitBytes: 2048, usageBytes: 2048 },
      folderId: "folder-1",
    });
    const response = await handleFilesRequest(
      request("/storage/status", { headers: auth }),
      env,
      new URL("https://core-api.test/storage/status"),
      depsFor(storage, new MemoryRegistry()),
    );
    const body = (await response?.json()) as { quota: { remainingBytes: number }; warning: { level: string } };
    expect(body.quota.remainingBytes).toBe(0);
    expect(body.warning.level).toBe("full");
  });

  it("uploads a stream with metadata and records the Drive file id", async () => {
    const storage = fakeStorage();
    const registry = new MemoryRegistry();
    const response = await handleFilesRequest(
      request("/files", {
        method: "POST",
        headers: {
          ...auth,
          "x-kinova-file-name": encodeURIComponent("family photo.jpg"),
          "content-type": "image/jpeg",
          "content-length": "5",
        },
        body: "hello",
      }),
      env,
      new URL("https://core-api.test/files"),
      depsFor(storage, registry),
    );

    expect(response?.status).toBe(201);
    const body = (await response?.json()) as { item: Record<string, unknown> };
    expect(body.item).toMatchObject({
      name: "family photo.jpg",
      mimeType: "image/jpeg",
      sizeBytes: 5,
      kind: "image",
      createdAt: NOW.toISOString(),
    });
    expect(body.item).not.toHaveProperty("driveFileId");
    expect(body.item).not.toHaveProperty("drive_file_id");

    const input = storage.upload.mock.calls[0]?.[0] as UploadInput;
    expect(input.name).toBe("family photo.jpg");
    await expect(new Response(input.content as ReadableStream).text()).resolves.toBe("hello");

    const stored = [...registry.records.values()][0];
    expect(stored?.driveFileId).toBe("drive-file-1");
  });

  it("rejects uploads without a name, without a length, or above the limit", async () => {
    const storage = fakeStorage();
    const registry = new MemoryRegistry();
    const filesDeps = depsFor(storage, registry);
    const url = new URL("https://core-api.test/files");

    const noName = await handleFilesRequest(
      request("/files", {
        method: "POST",
        headers: { ...auth, "content-type": "text/plain", "content-length": "5" },
        body: "hello",
      }),
      env,
      url,
      filesDeps,
    );
    await expectError(noName as Response, 400, "invalid_file_name");

    const noLength = await handleFilesRequest(
      request("/files", {
        method: "POST",
        headers: { ...auth, "x-kinova-file-name": "note.txt", "content-type": "text/plain" },
        body: "hello",
      }),
      env,
      url,
      filesDeps,
    );
    await expectError(noLength as Response, 411, "length_required");

    const tooLarge = await handleFilesRequest(
      request("/files", {
        method: "POST",
        headers: {
          ...auth,
          "x-kinova-file-name": "note.txt",
          "content-type": "text/plain",
          "content-length": "5",
        },
        body: "hello",
      }),
      { ...env, KINOVA_MAX_UPLOAD_BYTES: "4" },
      url,
      filesDeps,
    );
    await expectError(tooLarge as Response, 413, "file_too_large");
    expect(storage.upload).not.toHaveBeenCalled();
  });

  it("maps a full Drive to an insufficient-storage response", async () => {
    const storage = fakeStorage();
    storage.upload.mockRejectedValueOnce(
      new StorageError("quota-exceeded", "Google Drive storage is full or the quota is exhausted."),
    );
    const response = await handleFilesRequest(
      request("/files", {
        method: "POST",
        headers: {
          ...auth,
          "x-kinova-file-name": "video.mp4",
          "content-type": "video/mp4",
          "content-length": "5",
        },
        body: "hello",
      }),
      env,
      new URL("https://core-api.test/files"),
      depsFor(storage, new MemoryRegistry()),
    );
    await expectError(response as Response, 507, "quota-exceeded");
  });

  it("lists only live files, newest first", async () => {
    const registry = new MemoryRegistry();
    seed(registry, { id: "old", createdAt: "2026-12-01T00:00:00.000Z" });
    seed(registry, { id: "new", createdAt: "2026-12-02T00:00:00.000Z" });
    seed(registry, {
      id: "removed",
      createdAt: "2026-12-03T00:00:00.000Z",
      deletedAt: "2026-12-03T01:00:00.000Z",
    });

    const response = await handleFilesRequest(
      request("/files?limit=1", { headers: auth }),
      env,
      new URL("https://core-api.test/files?limit=1"),
      depsFor(fakeStorage(), registry),
    );
    const body = (await response?.json()) as { items: Array<{ id: string }> };
    expect(body.items.map((item) => item.id)).toEqual(["new"]);
  });

  it("downloads through the authenticated endpoint with private caching", async () => {
    const storage = fakeStorage();
    const registry = new MemoryRegistry();
    seed(registry);

    const response = await handleFilesRequest(
      request("/files/file-1", { headers: auth }),
      env,
      new URL("https://core-api.test/files/file-1"),
      depsFor(storage, registry),
    );

    expect(response?.status).toBe(200);
    expect(response?.headers.get("content-type")).toBe("image/jpeg");
    expect(response?.headers.get("cache-control")).toBe("private, no-store");
    expect(response?.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response?.headers.get("content-disposition")).toContain("attachment;");
    expect(response?.headers.get("content-disposition")).toContain(
      "filename*=UTF-8''photo.jpg",
    );
    expect(storage.download).toHaveBeenCalledWith("drive-1");
    await expect(new Response(response?.body).text()).resolves.toBe("file-bytes");
  });

  it("maps rate limits with retry-after on download", async () => {
    const storage = fakeStorage();
    storage.download.mockRejectedValueOnce(
      new StorageError("rate-limited", "Google Drive is rate limiting requests.", {
        retryAfterSeconds: 30,
      }),
    );
    const registry = new MemoryRegistry();
    seed(registry);
    const response = await handleFilesRequest(
      request("/files/file-1", { headers: auth }),
      env,
      new URL("https://core-api.test/files/file-1"),
      depsFor(storage, registry),
    );
    expect(response?.status).toBe(429);
    expect(response?.headers.get("retry-after")).toBe("30");
  });

  it("deletes the Drive file and hides the record afterwards", async () => {
    const storage = fakeStorage();
    const registry = new MemoryRegistry();
    seed(registry);

    const removed = await handleFilesRequest(
      request("/files/file-1", { method: "DELETE", headers: auth }),
      env,
      new URL("https://core-api.test/files/file-1"),
      depsFor(storage, registry),
    );
    expect(removed?.status).toBe(204);
    expect(storage.delete).toHaveBeenCalledWith("drive-1");
    expect(registry.records.get("file-1")?.deletedAt).toBe(NOW.toISOString());

    const again = await handleFilesRequest(
      request("/files/file-1", { headers: auth }),
      env,
      new URL("https://core-api.test/files/file-1"),
      depsFor(storage, registry),
    );
    await expectError(again as Response, 404, "not_found");
  });

  it("reports a missing file as not-found", async () => {
    const response = await handleFilesRequest(
      request("/files/unknown", { headers: auth }),
      env,
      new URL("https://core-api.test/files/unknown"),
      depsFor(fakeStorage(), new MemoryRegistry()),
    );
    await expectError(response as Response, 404, "not_found");
  });

  it("routes file requests through the worker and keeps other endpoints intact", async () => {
    const worker = createWorker({
      files: depsFor(fakeStorage(), new MemoryRegistry()),
      now: () => NOW,
    });
    const filesResponse = await worker.fetch(
      request("/storage/status", { headers: auth }),
      env,
    );
    expect(filesResponse.status).toBe(200);

    const health = await worker.fetch(request("/health"), env);
    expect(health.status).toBe(200);

    const unauthorized = await worker.fetch(request("/files"), env);
    expect(unauthorized.status).toBe(401);
  });
});
