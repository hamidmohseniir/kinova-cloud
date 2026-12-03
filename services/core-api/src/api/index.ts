import { recordApiError } from "./audit.js";
import { corsHeaders, preflight, toErrorResponse, ApiError } from "./http.js";
import { Router, type RouteContext } from "./router.js";
import type { CoreApiEnv } from "../version.js";
import { logRequest } from "../logging.js";

import * as setup from "./routes/setup.js";
import * as auth from "./routes/auth.js";
import * as members from "./routes/members.js";
import * as invitations from "./routes/invitations.js";
import * as devices from "./routes/devices.js";
import * as adminKeys from "./routes/admin-keys.js";
import * as conversations from "./routes/conversations.js";
import * as storage from "./storage-providers.js";
import * as attachments from "./routes/attachments.js";
import * as settings from "./routes/settings.js";
import * as backups from "./routes/backups.js";
import * as monitoring from "./routes/monitoring.js";
import * as audit from "./routes/audit.js";

export const API_PREFIX = "/api/v1";

export function buildRouter(): Router {
  const router = new Router();

  router.add("GET", "/setup/status", setup.setupStatus);
  router.add("GET", "/setup/public-config", setup.publicConfig);
  router.add("POST", "/setup/bootstrap", setup.setupBootstrap);

  router.add("POST", "/auth/login", auth.login);
  router.add("POST", "/auth/refresh", auth.refresh);
  router.add("POST", "/auth/logout", auth.logout);
  router.add("POST", "/auth/logout-all", auth.logoutAll);
  router.add("GET", "/auth/me", auth.me);
  router.add("GET", "/auth/sessions", auth.listSessions);
  router.add("DELETE", "/auth/sessions/:id", auth.revokeSession);
  router.add("GET", "/auth/login-history", auth.loginHistory);
  router.add("POST", "/auth/reauth", auth.reauth);

  router.add("GET", "/members", members.listMembers);
  router.add("POST", "/members", members.createMember);
  router.add("GET", "/members/:id", members.getMember);
  router.add("PATCH", "/members/:id", members.updateMember);
  router.add("GET", "/members/:id/devices", devices.listMemberDevices);

  router.add("GET", "/invitations", invitations.listInvitations);
  router.add("POST", "/invitations", invitations.createInvitation);
  router.add("GET", "/invitations/validate/:token", invitations.validateInvitation);
  router.add("POST", "/invitations/redeem/:token", invitations.redeemInvitation);
  router.add("POST", "/invitations/:id/revoke", invitations.revokeInvitation);

  router.add("GET", "/devices", devices.listDevices);
  router.add("POST", "/devices/register", devices.registerDevice);
  router.add("GET", "/devices/:id", devices.getDevice);
  router.add("POST", "/devices/:id/revoke", devices.revokeDevice);

  router.add("GET", "/admin/me", adminKeys.getAdminProfile);
  router.add("GET", "/admin/keys", adminKeys.listAdminKeys);
  router.add("GET", "/admin/keys/public", adminKeys.listPublicAdminKeys);
  router.add("POST", "/admin/keys", adminKeys.registerAdminKey);
  router.add("POST", "/admin/keys/:id/retire", adminKeys.retireAdminKey);
  router.add("GET", "/admin/keys/:id/recovery", adminKeys.listKeyRecovery);
  router.add("POST", "/admin/keys/:id/recovery", adminKeys.recordKeyRecovery);

  router.add("GET", "/conversations", conversations.listConversations);
  router.add("POST", "/conversations", conversations.createConversation);
  router.add("GET", "/conversations/:id", conversations.getConversation);
  router.add("PATCH", "/conversations/:id", conversations.updateConversation);
  router.add("POST", "/conversations/:id/members", conversations.addMembers);
  router.add("DELETE", "/conversations/:id/members/:memberId", conversations.removeMember);
  router.add("GET", "/conversations/:id/messages", conversations.listMessages);
  router.add("GET", "/conversations/:id/keys", conversations.conversationRecipientKeys);
  router.add("POST", "/conversations/:id/messages", conversations.sendMessage);
  router.add("GET", "/conversations/:id/search", conversations.searchMessages);
  router.add("POST", "/conversations/:id/admin-access", conversations.adminAccess);
  router.add("POST", "/messages/:id/receipts", conversations.addReceipt);

  router.add("GET", "/storage/overview", storage.storageOverview);
  router.add("GET", "/storage/providers", storage.listProviders);
  router.add("POST", "/storage/providers/:id/test", storage.testProvider);
  router.add("POST", "/storage/providers/:id/connect", storage.connectProvider);
  router.add("POST", "/storage/providers/:id/disconnect", storage.disconnectProvider);
  router.add("POST", "/storage/providers/:id/default", storage.setDefaultProvider);

  router.add("POST", "/attachments/upload-authorize", attachments.authorizeUpload);
  router.add("GET", "/attachments/orphans", attachments.listOrphans);
  router.add("POST", "/attachments/cleanup", attachments.cleanupOrphans);
  router.add("GET", "/attachments", attachments.listAttachments);
  router.add("GET", "/attachments/:id", attachments.getAttachment);
  router.add("GET", "/attachments/:id/content", attachments.downloadAttachment);
  router.add("POST", "/attachments/:id/content", attachments.uploadContent);
  router.add("POST", "/attachments/:id/keys", attachments.submitAttachmentKeys);
  router.add("POST", "/attachments/:id/attach", attachments.attachToMessage);
  router.add("POST", "/attachments/:id/archive", attachments.archiveAttachment);
  router.add("POST", "/attachments/:id/restore", attachments.restoreAttachment);
  router.add("POST", "/attachments/:id/migrate", attachments.migrateAttachment);
  router.add("POST", "/attachments/:id/admin-access", attachments.adminAccessAttachment);
  router.add("DELETE", "/attachments/:id", attachments.deleteAttachment);

  router.add("GET", "/settings", settings.listSettings);
  router.add("PATCH", "/settings", settings.updateSettingsBulk);
  router.add("POST", "/settings/encryption-mode", settings.changeEncryptionMode);
  router.add("PATCH", "/settings/:key", settings.updateSetting);
  router.add("GET", "/settings/:key/history", settings.settingHistory);

  router.add("GET", "/backups", backups.listBackups);
  router.add("POST", "/backups/run", backups.runBackup);
  router.add("GET", "/backups/policy", backups.getBackupPolicy);
  router.add("PUT", "/backups/policy", backups.updateBackupPolicy);
  router.add("GET", "/backups/:id", backups.getBackup);
  router.add("POST", "/backups/:id/verify", backups.verifyBackup);
  router.add("POST", "/backups/:id/restore", backups.restoreBackup);
  router.add("POST", "/backups/:id/restore/preview", backups.previewRestore);
  router.add("DELETE", "/backups/:id", backups.deleteBackup);

  router.add("GET", "/monitoring/summary", monitoring.monitoringSummary);
  router.add("GET", "/monitoring/alerts", monitoring.monitoringAlerts);
  router.add("GET", "/monitoring/events", monitoring.listSystemEvents);
  router.add("GET", "/monitoring/errors", monitoring.listApiErrors);
  router.add("GET", "/monitoring/access-logs", monitoring.listAdminAccessLogs);

  router.add("GET", "/audit", audit.listAudit);
  router.add("GET", "/audit/verify", audit.verifyAuditChain);
  router.add("GET", "/audit/export", audit.exportAuditCsv);
  router.add("GET", "/audit/:id", audit.getAudit);

  return router;
}

export const apiRouter = buildRouter();

function withCors(response: Response, cors: Record<string, string>): Response {
  if (Object.keys(cors).length === 0) return response;
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(cors)) headers.set(key, value);
  return new Response(response.body, { status: response.status, headers });
}

export type ApiHandler = (
  request: Request,
  env: CoreApiEnv,
  now: () => Date,
) => Promise<Response | null>;

export function createApiHandler(router: Router = apiRouter): ApiHandler {
  return async (request, env, now) => {
    const url = new URL(request.url);
    if (url.pathname !== API_PREFIX && !url.pathname.startsWith(`${API_PREFIX}/`)) {
      return null;
    }
    const options = preflight(request, env);
    if (options) {
      logRequest(request.method, url.pathname, options.status);
      return options;
    }
    const cors = corsHeaders(request, env);
    const relative = url.pathname.slice(API_PREFIX.length) || "/";
    try {
      const match = router.match(request.method, relative);
      if (!match) {
        throw new ApiError(404, "not_found", "No API endpoint matches this path.");
      }
      if ("allow" in match) {
        const response = toErrorResponse(
          new ApiError(405, "method_not_allowed", `Allowed methods: ${match.allow.join(", ")}.`),
        );
        response.headers.set("allow", match.allow.join(", "));
        const withHeaders = withCors(response, cors);
        logRequest(request.method, url.pathname, 405);
        return withHeaders;
      }
      const context: RouteContext = {
        request,
        env,
        url,
        params: match.params,
        now,
      };
      const response = await match.handler(context);
      logRequest(request.method, url.pathname, response.status);
      return withCors(response, cors);
    } catch (error) {
      const apiError =
        error instanceof ApiError
          ? error
          : new ApiError(500, "internal_error", "Unexpected server error.");
      if (env.KINOVA_DB && apiError.status >= 400 && apiError.status !== 401) {
        await recordApiError(
          env.KINOVA_DB,
          {
            method: request.method,
            path: url.pathname,
            status: apiError.status,
            code: apiError.code,
            detail: apiError.code === "internal_error" ? undefined : apiError.message,
          },
          now,
        );
      }
      logRequest(request.method, url.pathname, apiError.status);
      return withCors(toErrorResponse(apiError), cors);
    }
  };
}

export const handleApiRequest = createApiHandler();
