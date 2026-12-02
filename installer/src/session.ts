import { randomBytes } from "node:crypto";

export interface SetupSession {
  id: string;
  csrf: string;
  createdAt: number;
  token?: string;
}

const MAX_SESSION_AGE_MS = 2 * 60 * 60 * 1000;

export class SessionStore {
  readonly #sessions = new Map<string, SetupSession>();

  create(now = Date.now()): SetupSession {
    this.prune(now);
    const session: SetupSession = {
      id: randomBytes(24).toString("base64url"),
      csrf: randomBytes(24).toString("base64url"),
      createdAt: now,
    };
    this.#sessions.set(session.id, session);
    return session;
  }

  get(id: string | undefined): SetupSession | undefined {
    if (!id) return undefined;
    return this.#sessions.get(id);
  }

  prune(now = Date.now(), maxAgeMs = MAX_SESSION_AGE_MS): void {
    for (const [id, session] of this.#sessions) {
      if (now - session.createdAt > maxAgeMs) this.#sessions.delete(id);
    }
  }
}
