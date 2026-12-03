import { createContext, useContext } from "react";
import type { RuntimeConfig } from "../lib/runtime-config";
import type {
  AppState,
  EncryptionMode,
  FileStatus,
  Invite,
  InviteMode,
  MemberStatus,
  SettingItem,
} from "./types";

export type ToastTone = "success" | "error" | "warning" | "info";

export interface Toast {
  id: string;
  tone: ToastTone;
  title: string;
  description?: string;
}

export type DataStatus =
  | "booting"
  | "loading"
  | "ready"
  | "degraded"
  | "unauthenticated"
  | "config-error"
  | "error";

export type ActionFailure = { ok: false; code: string; message: string };
export type ActionResult = { ok: true } | ActionFailure;

export type CreateInviteResult = ActionResult & { invite?: Invite };

export interface StoreActions {
  setMemberStatus: (id: string, status: MemberStatus) => Promise<ActionResult>;
  revokeDevice: (id: string, reason: string) => Promise<ActionResult>;
  createInvite: (input: {
    mode: InviteMode;
    maxUses: number;
    expiresInHours: number;
  }) => Promise<CreateInviteResult>;
  cancelInvite: (id: string) => Promise<ActionResult>;
  setEncryptionMode: (mode: EncryptionMode, note: string) => Promise<ActionResult>;
  setDefaultProvider: (id: string) => Promise<ActionResult>;
  testProvider: (id: string) => Promise<ActionResult>;
  connectProvider: (id: string) => Promise<ActionResult>;
  disconnectProvider: (id: string) => Promise<ActionResult>;
  updateFile: (
    id: string,
    patch: { status?: FileStatus; providerId?: string },
  ) => Promise<ActionResult>;
  deleteFile: (id: string) => Promise<ActionResult>;
  cleanupOrphans: (ids: string[]) => Promise<ActionResult>;
  updateSetting: (id: string, value: SettingItem["value"]) => Promise<ActionResult>;
  saveSettings: (updates: Record<string, SettingItem["value"]>) => Promise<ActionResult>;
  runBackup: (scope?: string[]) => Promise<ActionResult>;
  verifyBackup: (id: string) => Promise<ActionResult>;
  deleteBackup: (id: string) => Promise<ActionResult>;
  recordRestore: (id: string, reason: string) => Promise<ActionResult>;
  recordAdminAccess: (conversationId: string, reason: string) => Promise<ActionResult>;
  revokeSession: (id: string) => Promise<ActionResult>;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
  pushToast: (toast: Omit<Toast, "id">) => void;
  dismissToast: (id: string) => void;
}

export interface StoreValue extends StoreActions {
  state: AppState;
  toasts: Toast[];
  status: DataStatus;
  mode: "mock" | "real";
  config: RuntimeConfig | null;
  sectionErrors: Record<string, string>;
  lastLoadedAt: string | null;
  identity: { name: string; email: string; role: string; memberId: string } | null;
}

export const StoreContext = createContext<StoreValue | null>(null);

export function useStore(): StoreValue {
  const value = useContext(StoreContext);
  if (!value) throw new Error("useStore must be used inside a Kinova store provider.");
  return value;
}