import { useEffect, useState } from "react";
import { crewApi, type Row } from "./crewApi";
import { isLanguage, setLanguage, type Language } from "./i18n";

/** Home's per-browser hides before 0.37.0, and the help id each became. */
export const legacyHelpKeys: Record<string, string> = {
  "pocketcontext.crew.how_it_works_hidden": "home.guide_row",
  "pocketcontext.crew.get_started_hidden": "home.get_started",
};

export type ReaderSettings = {
  loaded: boolean;
  instanceLineVisible: boolean;
  instanceLineColor: string;
  language: Language | "";
  /** Help ids hidden with "Don't show this again". */
  hiddenHelp: string[];
};

const initial: ReaderSettings = {
  loaded: false,
  instanceLineVisible: false,
  instanceLineColor: "#d49927",
  language: "",
  hiddenHelp: [],
};

let state: ReaderSettings = initial;
let settings: Row | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

function publish(next: ReaderSettings) {
  state = next;
  for (const listener of [...listeners]) listener();
}

const fromRow = (row: Row | null): ReaderSettings => ({
  loaded: true,
  instanceLineVisible: row?.instance_line_visible === true,
  instanceLineColor: String(row?.instance_line_color || initial.instanceLineColor),
  language: isLanguage(row?.language) ? row.language : "",
  hiddenHelp: parseHiddenHelp(row?.hidden_help),
});

const helpId = /^[a-z0-9_.-]{1,64}$/;
function parseHiddenHelp(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((x): x is string => typeof x === "string" && helpId.test(x));
}

function legacyHelp() {
  const ids: string[] = [];
  try {
    for (const [key, id] of Object.entries(legacyHelpKeys))
      if (localStorage.getItem(key) === "1") ids.push(id);
  } catch {
    /* Optional storage. */
  }
  return ids;
}

function forgetLegacyHelp() {
  try {
    for (const key of Object.keys(legacyHelpKeys)) localStorage.removeItem(key);
  } catch {
    /* Optional storage. */
  }
}

async function load() {
  const [row] = await crewApi.read("settings");
  settings = row ?? null;
  const next = fromRow(settings);
  const carried = row
    ? legacyHelp().filter((id) => !next.hiddenHelp.includes(id))
    : [];
  publish({ ...next, hiddenHelp: [...next.hiddenHelp, ...carried] });
  if (next.language) setLanguage(next.language);
  if (carried.length)
    await saveSettings({ hidden_help: state.hiddenHelp }).then(
      forgetLegacyHelp,
      () => undefined,
    );
  else if (row) forgetLegacyHelp();
}

/** Reads the settings once per page; a failure is retried on the next use. */
export function loadReaderSettings() {
  if (!loading)
    loading = load().catch(() => {
      loading = null;
      publish({ ...state, loaded: false });
    });
  return loading;
}

type Patch = {
  instance_line_visible?: boolean;
  instance_line_color?: string;
  language?: Language | "";
  hidden_help?: string[];
};

/**
 * Saves preferences: the page follows at once, then the revision-checked
 * write; a conflict rereads once and tries again.
 */
export async function saveSettings(patch: Patch) {
  publish({
    ...state,
    loaded: true,
    ...("language" in patch ? { language: patch.language ?? "" } : {}),
    ...("hidden_help" in patch ? { hiddenHelp: patch.hidden_help ?? [] } : {}),
  });
  const write = async () => {
    if (!settings) {
      const [row] = await crewApi.read("settings");
      settings = row ?? null;
    }
    if (!settings) return;
    settings = await crewApi.write("settings.update", patch, settings);
    if ("instance_line_visible" in patch || "instance_line_color" in patch) {
      const { instanceLineVisible, instanceLineColor } = fromRow(settings);
      publish({ ...state, instanceLineVisible, instanceLineColor });
    }
  };
  try {
    await write();
  } catch (e) {
    if ((e as { status?: number })?.status !== 409) throw e;
    settings = null;
    await write();
  }
}

/** The shared preferences; re-renders the caller when they change. */
export function useReaderSettings(): ReaderSettings {
  const [, render] = useState(0);
  useEffect(() => {
    const listener = () => render((n) => n + 1);
    listeners.add(listener);
    void loadReaderSettings();
    return () => {
      listeners.delete(listener);
    };
  }, []);
  return state;
}

/** Whether a help id is hidden. */
export function isHelpHidden(prefs: ReaderSettings, id: string) {
  return prefs.hiddenHelp.includes(id);
}

/** Hides or shows one help; the page follows at once. */
export function setHelpHidden(id: string, hidden: boolean) {
  const rest = state.hiddenHelp.filter((x) => x !== id);
  return saveSettings({ hidden_help: hidden ? [...rest, id] : rest });
}

/** Settings' Show all help again: clears every dismissed help. */
export async function showAllHelp() {
  forgetLegacyHelp();
  await saveSettings({ hidden_help: [] });
}

/** Tests start from clean preferences. */
export function resetSessionGuideForTests() {
  state = initial;
  settings = null;
  loading = null;
}
export const resetReaderSettingsForTests = resetSessionGuideForTests;
