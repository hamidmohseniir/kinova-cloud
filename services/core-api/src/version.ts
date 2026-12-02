export const SERVICE_NAME = "kinova-core-api";
export const API_VERSION = 1;
export const UPDATE_CONTRACT_VERSION = 1;

export interface CoreApiEnv {
  KINOVA_DB?: D1Database;
  SERVICE_VERSION?: string;
  GIT_SHA?: string;
  GIT_REF?: string;
  KINOVA_ENVIRONMENT?: string;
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
