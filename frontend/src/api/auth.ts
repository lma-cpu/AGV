import { apiReq } from "./request";

export interface AuthStatus {
  required: boolean;
  user: string | null;
}

export interface AuthSession {
  token: string;
  user: string;
  role: string;
}

export function getAuthStatus(): Promise<AuthStatus> {
  return apiReq<AuthStatus>("/api/auth/status");
}

export function login(username: string, password: string): Promise<AuthSession> {
  return apiReq<AuthSession>("/api/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
}

export function getMe(): Promise<{ user: string; role: string }> {
  return apiReq<{ user: string; role: string }>("/api/auth/me");
}

export function logout(): Promise<{ status: string }> {
  return apiReq<{ status: string }>("/api/auth/logout", { method: "POST" });
}
