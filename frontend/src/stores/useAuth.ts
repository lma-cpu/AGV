import { create } from "zustand";

const LS_KEY = "harborflow.auth";
const SS_KEY = "harborflow.auth.session";

interface StoredAuth {
  token: string;
  user: string;
  role: string | null;
}

interface AuthState {
  token: string | null;
  user: string | null;
  role: string | null;
  authRequired: boolean | null;
  booting: boolean;
  hydrate: () => void;
  apply: (token: string, user: string, role: string | null, remember: boolean) => void;
  logout: () => void;
  setAuthRequired: (v: boolean) => void;
  setBooting: (v: boolean) => void;
}

function readStored(raw: string | null): StoredAuth | null {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw) as StoredAuth;
    if (typeof data.token === "string" && data.token) return data;
  } catch {
    /* ignore corrupt storage */
  }
  return null;
}

function readToken(): StoredAuth | null {
  return readStored(localStorage.getItem(LS_KEY)) ?? readStored(sessionStorage.getItem(SS_KEY));
}

function writeToken(stored: StoredAuth, remember: boolean): void {
  const payload = JSON.stringify(stored);
  if (remember) {
    localStorage.setItem(LS_KEY, payload);
    sessionStorage.removeItem(SS_KEY);
  } else {
    sessionStorage.setItem(SS_KEY, payload);
    localStorage.removeItem(LS_KEY);
  }
}

export const useAuth = create<AuthState>((set) => ({
  token: null,
  user: null,
  role: null,
  authRequired: null,
  booting: true,

  hydrate: () => {
    const stored = readToken();
    if (stored) set({ token: stored.token, user: stored.user, role: stored.role });
  },

  apply: (token, user, role, remember) => {
    writeToken({ token, user, role }, remember);
    set({ token, user, role });
  },

  logout: () => {
    localStorage.removeItem(LS_KEY);
    sessionStorage.removeItem(SS_KEY);
    set({ token: null, user: null, role: null });
  },

  setAuthRequired: (v) => set({ authRequired: v }),
  setBooting: (v) => set({ booting: v }),
}));
