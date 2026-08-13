import { useAuth } from "../stores/useAuth";

export async function apiReq<T>(url: string, init?: RequestInit): Promise<T> {
  const token = useAuth.getState().token;
  const headers = new Headers(init?.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const resp = await fetch(url, { ...init, headers });
  if (resp.status === 401) {
    useAuth.getState().logout();
    throw new Error("Unauthorized — please sign in again");
  }
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || (data as { error?: string }).error) {
    throw new Error((data as { error?: string }).error ?? `Request failed: ${resp.status}`);
  }
  return data as T;
}
