import type { GithubSyncResponse, SystemCapabilities, SystemInfo, SystemRestartResponse } from "../types";
import { apiUrl, request } from "./client";

export async function restartServices(): Promise<SystemRestartResponse> {
  return request<SystemRestartResponse>("/api/system/restart", {
    method: "POST",
    body: JSON.stringify({ confirm: "RESTART" }),
  });
}

export async function syncCodeToGithub(): Promise<GithubSyncResponse> {
  return request<GithubSyncResponse>("/api/system/github-sync", {
    method: "POST",
    body: JSON.stringify({}),
  });
}

export async function releaseCodeToGithub(version: string, confirm: string): Promise<GithubSyncResponse> {
  return request<GithubSyncResponse>("/api/system/github-release", {
    method: "POST",
    body: JSON.stringify({ version, confirm }),
  });
}

export async function checkBackendHealth(): Promise<boolean> {
  try {
    const response = await fetch(apiUrl("/health"), { cache: "no-store" });
    return response.ok;
  } catch {
    return false;
  }
}

export async function fetchSystemInfo(): Promise<SystemInfo> {
  return request<SystemInfo>(`/api/system/info?request_time=${Date.now()}`);
}

export async function fetchSystemCapabilities(): Promise<SystemCapabilities> {
  return request<SystemCapabilities>(`/api/system/capabilities?request_time=${Date.now()}`);
}
