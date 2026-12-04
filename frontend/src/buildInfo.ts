export interface FrontendBuildInfo {
  version: string;
  gitCommit: string;
  buildTime: string;
  deploymentMode: string;
}

function valueOrFallback(value: string | undefined, fallback: string): string {
  return value?.trim() || fallback;
}

export const frontendBuildInfo: FrontendBuildInfo = {
  version: valueOrFallback(import.meta.env.VITE_APP_VERSION, import.meta.env.DEV ? "development" : "unknown"),
  gitCommit: valueOrFallback(import.meta.env.VITE_GIT_COMMIT, "unknown"),
  buildTime: valueOrFallback(import.meta.env.VITE_BUILD_TIME, "unknown"),
  deploymentMode: valueOrFallback(import.meta.env.VITE_DEPLOYMENT_MODE, import.meta.env.DEV ? "development" : "production"),
};
