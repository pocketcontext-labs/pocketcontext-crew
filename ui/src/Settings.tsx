import WorkspaceCopies from "./WorkspaceCopies";
import CustomDomainSettings from "./CustomDomainSettings";
import FileSettings, { fileSettingsId } from "./FileSettings";
import MCPRedirectExceptions from "./MCPRedirectExceptions";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  LogOut,
  Moon,
  Sun,
} from "lucide-react";
import { languages, t, useLanguage, setLanguage, type Language } from "./i18n";
import { localIdentity, pb } from "./api";
import {
  crewApi,
  type ConnectionState,
  type Row,
  type ServerVersion,
} from "./crewApi";
import { saveSettings, showAllHelp, useReaderSettings } from "./sessionGuide";
import { useColorScheme } from "./theme";
import {
  Button,
  SegmentedControl,
  SegmentedControlItem,
  Switch,
} from "./components/ui/primitives";
import "./settings.css";

export type { ServerVersion } from "./crewApi";

type Picker = { kind: "language" };

export default function Settings({
  tasks = [],
  notes = [],
  connection,
  focusFiles = false,
  onFilesFocused,
  serverVersion,
  onSignOut,
}: {
  agents?: Row[];
  tasks?: Row[];
  notes?: Row[];
  connection?: ConnectionState;
  focusFiles?: boolean;
  onFilesFocused?: () => void;
  serverVersion: ServerVersion | null | undefined;
  onSignOut: () => void;
}) {
  const language = useLanguage();
  const [scheme, setScheme] = useColorScheme();
  const prefs = useReaderSettings();
  const [picker, setPicker] = useState<Picker | null>(null);
  const [error, setError] = useState("");
  const [savingLine, setSavingLine] = useState(false);
  const lineColorInput = useRef<HTMLInputElement>(null);
  const [toastCount, setToastCount] = useState(0);
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupMessage, setBackupMessage] = useState("");

  const save = (patch: Parameters<typeof saveSettings>[0]) => {
    setError("");
    return saveSettings(patch).catch(() =>
      setError(
        t("Couldn't save the setting. Check your connection and try again."),
      ),
    );
  };
  const saveLine = async (
    patch: { instance_line_visible: boolean } | { instance_line_color: string },
  ) => {
    setSavingLine(true);
    await save(patch);
    setSavingLine(false);
  };

  useEffect(() => {
    const input = lineColorInput.current;
    if (!input) return;
    const commit = () => {
      const color = input.value;
      input.value = prefs.instanceLineColor;
      void saveLine({ instance_line_color: color });
    };
    input.value = prefs.instanceLineColor;
    input.addEventListener("change", commit);
    return () => input.removeEventListener("change", commit);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picker, prefs.instanceLineColor]);

  const chooseLanguage = (lang: Language) => {
    setLanguage(lang);
    void save({ language: lang });
  };

  useEffect(() => {
    if (!focusFiles) return;
    const target = document.getElementById(fileSettingsId);
    if (!target) return;
    const reduce =
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    target.scrollIntoView?.({
      behavior: reduce ? "auto" : "smooth",
      block: "start",
    });
    target.focus({ preventScroll: true });
    onFilesFocused?.();
  }, [focusFiles, onFilesFocused]);

  const status = error ? (
    <p
      className="text-sm rounded-lg px-3 py-2 bg-[var(--pc-danger-soft)] text-[var(--pc-danger)]"
      role="alert"
    >
      {error}
    </p>
  ) : null;

  if (picker) {
    const back = () => setPicker(null);
    return (
      <PickerPage title={t("Language")} onBack={back}>
        <Choices
          label={t("Language")}
          options={languages.map((l) => ({
            value: l.code,
            label: <span lang={l.code}>{l.name}</span>,
          }))}
          current={language}
          onChoose={(value) => chooseLanguage(value as Language)}
        />
        {status}
      </PickerPage>
    );
  }

  const record = pb.authStore.record;
  const email = String(record?.email ?? "");
  const user =
    String(record?.name ?? "").trim() ||
    (email && email !== localIdentity
      ? email
      : t("The owner on this computer"));
  const languageName =
    languages.find((l) => l.code === language)?.name ?? "English";

  return (
    <div className="crew-settings space-y-5">
      {status}

      {/* Language */}
      <section className="pc-card overflow-hidden">
        <ul
          className="divide-y divide-[var(--pc-border)] m-0 p-0 list-none"
          aria-label={t("Language")}
        >
          <li>
            <SettingsRow
              label={t("Language")}
              value={<span lang={language}>{languageName}</span>}
              onClick={() => setPicker({ kind: "language" })}
            />
          </li>
        </ul>
      </section>

      {/* Appearance */}
      <section
        className="pc-card p-5 sm:p-6 space-y-4"
        aria-labelledby="crew-settings-appearance"
      >
        <div>
          <h2 id="crew-settings-appearance" className="text-base font-semibold m-0">
            {t("Appearance")}
          </h2>
          <p className="text-xs text-[var(--pc-text-muted)] mt-0.5 mb-0">
            {t("Applies to all devices on this instance.")}
          </p>
        </div>

        <div className="divide-y divide-[var(--pc-border)] border-t border-[var(--pc-border)]">
          <div className="py-3 flex items-center justify-between gap-4">
            <span className="text-sm font-medium">Theme</span>
            <SegmentedControl
              value={scheme}
              onValueChange={(v) => {
                if (v === "light" || v === "dark") setScheme(v);
              }}
              className="pc-seg"
            >
              <SegmentedControlItem value="light" className="pc-seg-item">
                <Sun size={13} />
                Light
              </SegmentedControlItem>
              <SegmentedControlItem value="dark" className="pc-seg-item">
                <Moon size={13} />
                Dark
              </SegmentedControlItem>
            </SegmentedControl>
          </div>

          <div className="py-3 flex items-center justify-between gap-4">
            <span className="text-sm font-medium">{t("Show instance line")}</span>
            <Switch
              checked={prefs.instanceLineVisible}
              disabled={savingLine || !prefs.loaded}
              aria-label={t("Show instance line")}
              onCheckedChange={(checked) =>
                void saveLine({ instance_line_visible: checked })
              }
            />
          </div>

          <label className="py-3 flex items-center justify-between gap-4 cursor-pointer">
            <span className="text-sm font-medium">{t("Line color")}</span>
            <input
              type="color"
              ref={lineColorInput}
              disabled={savingLine || !prefs.loaded}
              defaultValue={prefs.instanceLineColor}
              className="w-9 h-7 rounded-md border border-[var(--pc-border-strong)] bg-transparent cursor-pointer"
            />
          </label>
        </div>
      </section>

      {/* Help */}
      <section
        className="pc-card p-5 sm:p-6 flex items-center justify-between gap-3 flex-wrap"
        aria-labelledby="crew-settings-help"
      >
        <div>
          <h2 id="crew-settings-help" className="text-base font-semibold m-0">
            {t("Help")}
          </h2>
          <p className="text-xs text-[var(--pc-text-muted)] mt-0.5 mb-0">
            Reset dismissed hints and onboarding guides.
          </p>
        </div>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => {
            setError("");
            showAllHelp().then(
              () => setToastCount((n) => n + 1),
              () =>
                setError(
                  t(
                    "Couldn't save the setting. Check your connection and try again.",
                  ),
                ),
            );
          }}
        >
          {t("Show all help again")}
        </Button>
      </section>

      {/* Custom domain & Workspace copies (Drop hosted) */}
      {serverVersion?.workspaceCopies && <CustomDomainSettings />}
      {serverVersion?.workspaceCopies && <WorkspaceCopies />}

      {/* Files & Storage */}
      <div className="pc-card p-5 sm:p-6">
        <FileSettings tasks={tasks} notes={notes} />
      </div>

      {/* Native desktop OAuth clients */}
      {connection?.kind === "mcp" && <MCPRedirectExceptions />}

      {/* Portable backup */}
      <section
        className="pc-card p-5 sm:p-6 space-y-3"
        aria-labelledby="crew-settings-backup"
      >
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div>
            <h2 id="crew-settings-backup" className="text-base font-semibold m-0">
              {t("Backup")}
            </h2>
            <p className="text-xs text-[var(--pc-text-muted)] mt-0.5 mb-0">
              Export a portable ZIP archive of your database and attachments.
            </p>
          </div>
          <Button
            variant="secondary"
            size="sm"
            disabled={backupBusy}
            onClick={() => {
              setError("");
              setBackupMessage("");
              setBackupBusy(true);
              crewApi
                .downloadPortableBackup()
                .then((name) => {
                  setBackupMessage(t("Downloaded {name}", { name }));
                })
                .catch((err) => {
                  setError(
                    err instanceof Error && err.message
                      ? err.message
                      : t("Could not download backup."),
                  );
                })
                .finally(() => setBackupBusy(false));
            }}
          >
            <Download size={14} />
            {backupBusy
              ? t("Preparing backup…")
              : t("Download portable backup (.zip)")}
          </Button>
        </div>
        {backupMessage && (
          <p role="status" className="text-xs text-[var(--pc-accent)] m-0">
            {backupMessage}
          </p>
        )}
      </section>

      {/* Account */}
      <section
        className="pc-card p-5 sm:p-6 flex items-center justify-between gap-3 flex-wrap"
        aria-labelledby="crew-settings-account"
      >
        <div>
          <h2 id="crew-settings-account" className="text-base font-semibold m-0">
            {t("Account")}
          </h2>
          <p className="text-xs text-[var(--pc-text-muted)] mt-0.5 mb-0">
            {user}
          </p>
        </div>
        <Button variant="secondary" size="sm" onClick={onSignOut}>
          <LogOut size={14} />
          {t("Sign out")}
        </Button>
      </section>

      {/* About */}
      <section
        className="pc-card p-5 sm:p-6 space-y-2"
        aria-labelledby="crew-settings-about"
      >
        <h2 id="crew-settings-about" className="text-base font-semibold m-0">
          {t("About")}
        </h2>
        <div className="divide-y divide-[var(--pc-border)] text-sm">
          <div className="py-2 flex items-center justify-between gap-4">
            <span className="text-[var(--pc-text-muted)]">{t("Server")}</span>
            <span className="font-mono text-xs">
              {serverVersion === undefined
                ? t("Checking…")
                : serverVersion === null
                  ? t("Unavailable")
                  : serverVersion.version}
            </span>
          </div>
          {serverVersion?.commit && (
            <div className="py-2 flex items-center justify-between gap-4">
              <span className="text-[var(--pc-text-muted)]">{t("Build")}</span>
              <span className="font-mono text-xs" title={serverVersion.commit}>
                {serverVersion.commit.slice(0, 12)}
              </span>
            </div>
          )}
        </div>
      </section>

      {toastCount > 0 && (
        <SettingsToast key={toastCount} dismiss={() => setToastCount(0)}>
          {t("All help will show again")}
        </SettingsToast>
      )}
    </div>
  );
}

function SettingsToast({
  children,
  dismiss,
}: {
  children: ReactNode;
  dismiss: () => void;
}) {
  const latest = useRef(dismiss);
  latest.current = dismiss;
  useEffect(() => {
    const timer = setTimeout(() => latest.current(), 4000);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div className="crew-toast crew-settings-toast" role="status">
      <p>{children}</p>
    </div>
  );
}

function SettingsRow({
  label,
  value,
  onClick,
}: {
  label: string;
  value: ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-haspopup="true"
      onClick={onClick}
      className="crew-settings-row w-full flex items-center justify-between gap-3 px-5 sm:px-6 py-3.5 text-left text-sm bg-transparent border-0 cursor-pointer hover:bg-[var(--pc-surface-subtle)]/60 transition-colors"
    >
      <span className="font-medium text-[var(--pc-text)]">{label}</span>
      <span className="inline-flex items-center gap-1.5 text-[var(--pc-text-muted)]">
        <span>{value}</span>
        <ChevronRight size={15} />
      </span>
    </button>
  );
}

function PickerPage({
  title,
  onBack,
  children,
}: {
  title: string;
  onBack: () => void;
  children: ReactNode;
}) {
  return (
    <div className="space-y-4">
      <header className="flex items-center gap-2">
        <Button
          variant="ghost"
          size="icon"
          aria-label={t("Back to Settings")}
          title={t("Back to Settings")}
          onClick={onBack}
        >
          <ChevronLeft size={16} />
        </Button>
        <h2 className="text-lg font-semibold tracking-tight m-0">{title}</h2>
      </header>
      {children}
    </div>
  );
}

function Choices({
  label,
  options,
  current,
  onChoose,
}: {
  label: string;
  options: { value: string; label: ReactNode }[];
  current: string;
  onChoose: (value: string) => void;
}) {
  return (
    <ul
      className="pc-card divide-y divide-[var(--pc-border)] m-0 p-0 list-none overflow-hidden"
      role="radiogroup"
      aria-label={label}
    >
      {options.map((option) => (
        <li key={option.value} role="presentation">
          <button
            type="button"
            role="radio"
            aria-checked={option.value === current}
            onClick={() => onChoose(option.value)}
            className="crew-settings-row w-full flex items-center justify-between gap-3 px-5 sm:px-6 py-3.5 text-left text-sm bg-transparent border-0 cursor-pointer hover:bg-[var(--pc-surface-subtle)]/60 transition-colors"
          >
            <span
              className={
                option.value === current
                  ? "font-semibold text-[var(--pc-accent)]"
                  : "font-medium text-[var(--pc-text)]"
              }
            >
              {option.label}
            </span>
            {option.value === current && (
              <Check size={16} className="text-[var(--pc-accent)] shrink-0" />
            )}
          </button>
        </li>
      ))}
    </ul>
  );
}
