import { describe, expect, it } from "vitest";
import { StorageError } from "./errors.js";
import { GoogleDriveStorage, type GoogleDriveStorageOptions } from "./google-drive.js";

interface GoogleCall {
  url: string;
  method: string;
  headers: Headers;
  body: BodyInit | null | undefined;
}

class MockGoogle {
  readonly calls: GoogleCall[] = [];
  readonly #handlers: Array<{
    method: string;
    pattern: RegExp;
    handle: (call: GoogleCall) => Response | Promise<Response>;
  }> = [];

  on(
    method: string,
    pattern: RegExp,
    handle: (call: GoogleCall) => Response | Promise<Response>,
  ): this {
    this.#handlers.push({ method, pattern, handle });
    return this;
  }

  readonly fetch = async (input: string, init?: RequestInit): Promise<Response> => {
    const call: GoogleCall = {
      url: input,
      method: init?.method ?? "GET",
      headers: new Headers(init?.headers),
      body: init?.body as BodyInit | null | undefined,
    };
    this.calls.push(call);
    for (const handler of this.#handlers) {
      if (handler.method !== call.method) continue;
      if (!handler.pattern.test(input)) continue;
      return handler.handle(call);
    }
    throw new Error(`Unexpected Google request: ${call.method} ${input}`);
  };

  callsMatching(method: string, pattern: RegExp): GoogleCall[] {
    return this.calls.filter((call) => call.method === method && pattern.test(call.url));
  }
}

const oauth = {
  clientId: "client-id.apps.googleusercontent.com",
  clientSecret: "client-secret-value",
  redirectUri: "http://127.0.0.1:4399/api/storage/google/callback",
};

function json(body: unknown, headers?: Record<string, string>): Response;
function json(status: number, body: unknown, headers?: Record<string, string>): Response;
function json(
  first: unknown,
  second?: unknown,
  third?: Record<string, string>,
): Response {
  const status = typeof first === "number" ? first : 200;
  const body = typeof first === "number" ? second : first;
  const headers = typeof first === "number" ? third : (second as Record<string, string> | undefined);
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function drive(mock: MockGoogle, overrides: Partial<GoogleDriveStorageOptions> = {}): GoogleDriveStorage {
  return new GoogleDriveStorage({
    oauth,
    refreshToken: "refresh-token-value",
    accessToken: "access-token",
    accessTokenExpiresInSeconds: 3600,
    fetchImpl: mock.fetch,
    ...overrides,
  });
}

function existingFolder(mock: MockGoogle): MockGoogle {
  return mock.on("GET", /\/drive\/v3\/files\?q=/, () => json({ files: [{ id: "folder-1" }] }));
}

async function expectStorageError(promise: Promise<unknown>): Promise<StorageError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(StorageError);
    return error as StorageError;
  }
  throw new Error("Expected the call to fail.");
}

describe("google drive storage", () => {
  it("creates the dedicated folder once, then uploads bytes into it", async () => {
    const mock = new MockGoogle()
      .on("GET", /\/drive\/v3\/files\?q=/, () => json({ files: [] }))
      .on("POST", /\/drive\/v3\/files\?fields=/, () => json({ id: "folder-new", name: "Kinova" }))
      .on("POST", /upload\/drive\/v3\/files\?uploadType=resumable/, () =>
        new Response(null, { status: 200, headers: { location: "https://upload.example/session-1" } }),
      )
      .on("PUT", /upload\.example\/session-1/, () =>
        json({
          id: "file-1",
          name: "note.txt",
          mimeType: "text/plain",
          size: "5",
          createdTime: "2026-12-02T10:00:00.000Z",
        }),
      );

    const storage = drive(mock);
    const stored = await storage.upload({
      name: "note.txt",
      mimeType: "text/plain",
      sizeBytes: 5,
      content: new TextEncoder().encode("hello"),
    });

    expect(stored).toEqual({
      id: "file-1",
      name: "note.txt",
      mimeType: "text/plain",
      sizeBytes: 5,
      createdAt: "2026-12-02T10:00:00.000Z",
    });

    const folderPosts = mock.callsMatching("POST", /\/drive\/v3\/files\?fields=/);
    expect(folderPosts).toHaveLength(1);
    expect(JSON.parse(String(folderPosts[0]?.body))).toMatchObject({ name: "Kinova" });

    const init = mock.callsMatching("POST", /uploadType=resumable/)[0];
    expect(init?.headers.get("authorization")).toBe("Bearer access-token");
    expect(init?.headers.get("x-upload-content-length")).toBe("5");
    expect(JSON.parse(String(init?.body))).toMatchObject({
      name: "note.txt",
      parents: ["folder-new"],
    });

    const put = mock.callsMatching("PUT", /upload\.example/)[0];
    expect(put?.headers.get("content-range")).toBe("bytes 0-4/5");
    expect(new TextDecoder().decode(put?.body as Uint8Array)).toBe("hello");

    await expect(storage.ensureFolder()).resolves.toBe("folder-new");
    expect(mock.callsMatching("GET", /\/drive\/v3\/files\?q=/)).toHaveLength(1);
  });

  it("maps a full Drive quota to quota-exceeded and cancels the session", async () => {
    const mock = existingFolder(new MockGoogle())
      .on("POST", /uploadType=resumable/, () =>
        new Response(null, { status: 200, headers: { location: "https://upload.example/session-2" } }),
      )
      .on("PUT", /upload\.example\/session-2/, () =>
        json(
          403,
          {
            error: {
              message: "The user's Drive storage quota has been exceeded.",
              errors: [{ reason: "storageQuotaExceeded" }],
            },
          },
          {},
        ),
      )
      .on("DELETE", /upload\.example\/session-2/, () => new Response(null, { status: 204 }));

    const error = await expectStorageError(
      drive(mock).upload({
        name: "large.bin",
        mimeType: "application/octet-stream",
        sizeBytes: 3,
        content: new Uint8Array([1, 2, 3]),
      }),
    );
    expect(error.code).toBe("quota-exceeded");
    expect(mock.callsMatching("DELETE", /upload\.example\/session-2/)).toHaveLength(1);
  });

  it("streams a file in chunks and confirms each range with Google", async () => {
    const chunk = 4 * 1024 * 1024;
    const total = 8 * 1024 * 1024 + 16;
    const mock = existingFolder(new MockGoogle())
      .on("POST", /uploadType=resumable/, () =>
        new Response(null, { status: 200, headers: { location: "https://upload.example/session-3" } }),
      )
      .on("PUT", /upload\.example\/session-3/, (call) => {
        const range = call.headers.get("content-range") ?? "";
        if (range.startsWith("bytes 0-")) {
          return new Response(null, { status: 308, headers: { range: "bytes=0-8388607" } });
        }
        return json({ id: "file-3", name: "video.mp4", mimeType: "video/mp4", size: String(total) });
      });

    let readCount = 0;
    const content = new ReadableStream<Uint8Array>({
      pull(controller) {
        readCount += 1;
        if (readCount <= 2) {
          controller.enqueue(new Uint8Array(chunk));
        } else if (readCount === 3) {
          controller.enqueue(new Uint8Array(16));
        } else {
          controller.close();
        }
      },
    });

    const stored = await drive(mock).upload({
      name: "video.mp4",
      mimeType: "video/mp4",
      sizeBytes: total,
      content,
    });
    expect(stored.id).toBe("file-3");
    expect(stored.sizeBytes).toBe(total);

    const puts = mock.callsMatching("PUT", /upload\.example\/session-3/);
    expect(puts).toHaveLength(2);
    expect(puts[0]?.headers.get("content-range")).toBe(`bytes 0-${chunk * 2 - 1}/${total}`);
    expect(puts[1]?.headers.get("content-range")).toBe(`bytes ${chunk * 2}-${total - 1}/${total}`);
  });

  it("rejects a stream that ends before the declared size", async () => {
    const mock = existingFolder(new MockGoogle())
      .on("POST", /uploadType=resumable/, () =>
        new Response(null, { status: 200, headers: { location: "https://upload.example/session-4" } }),
      )
      .on("PUT", /upload\.example\/session-4/, () =>
        new Response(null, { status: 308, headers: { range: "bytes=0-4" } }),
      )
      .on("DELETE", /upload\.example\/session-4/, () => new Response(null, { status: 204 }));

    const content = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("hello"));
        controller.close();
      },
    });

    const error = await expectStorageError(
      drive(mock).upload({ name: "short.bin", mimeType: "application/octet-stream", sizeBytes: 10, content }),
    );
    expect(error.code).toBe("invalid-request");
    expect(mock.callsMatching("DELETE", /upload\.example\/session-4/)).toHaveLength(1);
  });

  it("downloads a private file through the authenticated endpoint", async () => {
    const mock = new MockGoogle().on("GET", /\/drive\/v3\/files\/file-9\?alt=media/, () =>
      new Response("private-bytes", { status: 200, headers: { "content-length": "13" } }),
    );

    const result = await drive(mock).download("file-9");
    expect(result.sizeBytes).toBe(13);
    await expect(new Response(result.body).text()).resolves.toBe("private-bytes");
    const call = mock.callsMatching("GET", /file-9/)[0];
    expect(call?.headers.get("authorization")).toBe("Bearer access-token");
  });

  it("reports a missing file as not-found", async () => {
    const mock = new MockGoogle().on("GET", /\/drive\/v3\/files\/missing\?alt=media/, () =>
      json(404, { error: { message: "File not found." } }),
    );
    const error = await expectStorageError(drive(mock).download("missing"));
    expect(error.code).toBe("not-found");
  });

  it("treats deleting an already-removed file as success", async () => {
    const mock = new MockGoogle().on("DELETE", /\/drive\/v3\/files\/gone\?/, () =>
      json(404, { error: { message: "File not found." } }),
    );
    await expect(drive(mock).delete("gone")).resolves.toBeUndefined();
  });

  it("maps rate limiting with retry-after seconds", async () => {
    const mock = new MockGoogle().on("GET", /\/drive\/v3\/files\/file-1\?alt=media/, () =>
      json(429, { error: { message: "Rate Limit Exceeded" } }, { "retry-after": "12" }),
    );
    const error = await expectStorageError(drive(mock).download("file-1"));
    expect(error.code).toBe("rate-limited");
    expect(error.retryAfterSeconds).toBe(12);
  });

  it("reports the connected account and the shared quota", async () => {
    const mock = existingFolder(new MockGoogle()).on("GET", /\/drive\/v3\/about\?fields=/, () =>
      json({
        user: { displayName: "Kinova", emailAddress: "kinova@example.com" },
        storageQuota: {
          limit: "16106127360",
          usage: "1024",
          usageInDrive: "512",
          usageInDriveTrash: "128",
        },
      }),
    );

    const snapshot = await drive(mock).snapshot();
    expect(snapshot).toEqual({
      account: { email: "kinova@example.com", displayName: "Kinova" },
      quota: {
        limitBytes: 16106127360,
        usageBytes: 1024,
        usageInDriveBytes: 512,
        usageInTrashBytes: 128,
      },
      folderId: "folder-1",
    });
  });

  it("represents an unlimited quota as null", async () => {
    const mock = existingFolder(new MockGoogle()).on("GET", /\/drive\/v3\/about\?fields=/, () =>
      json({ user: { emailAddress: "work@example.com" }, storageQuota: { usage: "2048" } }),
    );
    const snapshot = await drive(mock).snapshot();
    expect(snapshot.quota.limitBytes).toBeNull();
    expect(snapshot.quota.usageBytes).toBe(2048);
  });

  it("refreshes an expired access token once and retries the request", async () => {
    let aboutCalls = 0;
    const mock = existingFolder(new MockGoogle())
      .on("GET", /\/drive\/v3\/about\?fields=/, () => {
        aboutCalls += 1;
        if (aboutCalls === 1) return json(401, { error: { message: "Invalid Credentials" } });
        return json({ user: { emailAddress: "family@example.com" }, storageQuota: { limit: "100" } });
      })
      .on("POST", /oauth2\.googleapis\.com\/token/, (_call) =>
        json({ access_token: "token-2", expires_in: 3600, token_type: "Bearer" }),
      );

    const snapshot = await drive(mock).snapshot();
    expect(snapshot.account.email).toBe("family@example.com");
    const about = mock.callsMatching("GET", /about/);
    expect(about).toHaveLength(2);
    expect(about[1]?.headers.get("authorization")).toBe("Bearer token-2");
  });
});
