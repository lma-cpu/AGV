/**
 * Color-scheme switching between the token sets / surface styles defined in
 * index.css. "classic" is the default (no attribute); "deep-harbor" swaps the
 * tokens and "production" swaps the surface treatment via [data-scheme].
 */
export type ColorScheme = "classic" | "deep-harbor" | "dry-dock" | "production" | "logistics" | "macos";

const LS_KEY = "harborflow.scheme";
const ATTR = "data-scheme";
export const SCHEME_EVENT = "harborflow:scheme-change";

const NON_DEFAULT: readonly ColorScheme[] = ["deep-harbor", "dry-dock", "production", "logistics", "macos"];

export const DEFAULT_SCHEME: ColorScheme = "macos";

export function getColorScheme(): ColorScheme {
  const stored = typeof localStorage !== "undefined" ? localStorage.getItem(LS_KEY) : null;
  return NON_DEFAULT.includes(stored as ColorScheme) ? (stored as ColorScheme) : DEFAULT_SCHEME;
}

function applyToDom(scheme: ColorScheme) {
  if (scheme === "classic") document.documentElement.removeAttribute(ATTR);
  else document.documentElement.setAttribute(ATTR, scheme);
}

export function setColorScheme(scheme: ColorScheme) {
  localStorage.setItem(LS_KEY, scheme);
  applyToDom(scheme);
  window.dispatchEvent(new CustomEvent(SCHEME_EVENT, { detail: scheme }));
}

/** Called once at app boot (before first paint of the shell). */
export function initColorScheme() {
  applyToDom(getColorScheme());
  window.addEventListener(SCHEME_EVENT, (e) => applyToDom((e as CustomEvent<ColorScheme>).detail));
}
