export const SERVICE_NAME = "kinova-core-api";
export const API_VERSION = 1;
export const UPDATE_CONTRACT_VERSION = 1;

export interface CoreApiEnv {
  KINOVA_DB?: D1Database;
  KINOVA_MEDIA?: R2Bucket;
  SERVICE_VERSION?: string;
  GIT_SHA?: string;
  GIT_REF?: string;
  KINOVA_ENVIRONMENT?: string;
  KINOVA_ADMIN_TOKEN?: string;
  KINOVA_MAX_UPLOAD_BYTES?: string;
  KINOVA_QUOTA_WARN_PERCENT?: string;
  KINOVA_QUOTA_CRITICAL_PERCENT?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GOOGLE_REFRESH_TOKEN?: string;
  GOOGLE_REDIRECT_URI?: string;
  GOOGLE_DRIVE_FOLDER?: string;
}

export interface BuildInfo {
  version: string;
  sha: string;
  ref: string;
  environment: string;
}

export function resolveBuild(env: CoreApiEnv): BuildInfo {
  return {
    version: env.SERVICE_VERSION ?? "0.1.0",
    sha: env.GIT_SHA ?? "unknown",
    ref: env.GIT_REF ?? "unknown",
    environment: env.KINOVA_ENVIRONMENT ?? "unknown",
  };
}
