import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import {
  Bot,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FileText,
  Folder,
  Home,
  Kanban,
  Menu,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Share2,
  SlidersHorizontal,
  X,
} from "lucide-react";
import Brand from "./Brand";
import { HelpModeContext } from "./Help";
import { guideHash, helpContent, textFor, type HelpTopic } from "./helpContent";
import { viewHashes, type View } from "./itemLink";
import { t, tc } from "./i18n";
import HideHelp, { helpIds, useHelpShown } from "./HideHelp";
import { Button } from "./components/ui/primitives";
import "./chrome.css";
import "./home.css";

export const icons = {
  home: <Home size={16} />,
  tasks: <Kanban size={16} />,
  notes: <FileText size={16} />,
  approvals: <CheckCircle2 size={16} />,
  more: <MoreHorizontal size={16} />,
  bucket: <Folder size={16} />,
  agent: <Bot size={16} />,
  shared: <Share2 size={16} />,
  close: <X size={16} />,
  filter: <SlidersHorizontal size={16} />,
  plus: <Plus size={16} />,
  refresh: <RefreshCw size={16} />,
  chevronLeft: <ChevronLeft size={16} />,
  chevronRight: <ChevronRight size={16} />,
};

export function Sheet({
  title,
  onClose,
  className = "",
  children,
}: {
  title: string;
  onClose: () => void;
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const pressedBackdrop = useRef(false);
  useLayoutEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.showModal?.();
    ref.current?.focus({ preventScroll: true });
    return () => previous?.focus?.({ preventScroll: true });
  }, []);
  const outside = (e: MouseEvent<HTMLDialogElement>) => {
    if (e.target !== ref.current) return false;
    const box = ref.current.getBoundingClientRect();
    return (
      e.clientX < box.left ||
      e.clientX > box.right ||
      e.clientY < box.top ||
      e.clientY > box.bottom
    );
  };
  return (
    <dialog
      ref={ref}
      open={
        typeof HTMLDialogElement.prototype.showModal !== "function"
          ? true
          : undefined
      }
      className={`crew-sheet ${className}`.trim()}
      tabIndex={-1}
      aria-label={title}
      onMouseDown={(e) => {
        pressedBackdrop.current = outside(e);
      }}
      onClick={(e) => {
        if (pressedBackdrop.current && outside(e)) onClose();
        pressedBackdrop.current = false;
      }}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        onClose();
      }}
    >
      <span className="crew-sheet-grip" aria-hidden="true" />
      <header className="crew-sheet-head">
        <h2>{title}</h2>
        <Button variant="primary" size="sm" onClick={onClose}>
          {tc("sheet", "Done")}
        </Button>
      </header>
      <div className="crew-sheet-body">{children}</div>
    </dialog>
  );
}

export type PageAction = {
  label: string;
  onClick: (anchor?: HTMLElement) => void;
  disabled?: boolean;
  menu?: { open: boolean };
};

export type MenuItem = {
  label: string;
  icon?: ReactNode;
  disabled?: boolean;
  onSelect: () => void;
};

export function PopoverMenu({
  label,
  anchor,
  items,
  onClose,
}: {
  label: string;
  anchor: HTMLElement;
  items: MenuItem[];
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [place, setPlace] = useState<{ top: number; right: number } | null>(
    null,
  );
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (dialog && typeof dialog.showModal === "function" && !dialog.open)
      dialog.showModal();
    const box = anchor.getBoundingClientRect();
    const height = dialog?.offsetHeight ?? 0;
    const width = dialog?.offsetWidth ?? 0;
    const below = box.bottom + 6;
    const top =
      below + height > window.innerHeight - 8 && box.top - 6 - height >= 8
        ? box.top - 6 - height
        : below;
    setPlace({
      top: Math.max(8, top),
      right: Math.max(
        12,
        Math.min(window.innerWidth - box.right, window.innerWidth - width - 12),
      ),
    });
    dialog
      ?.querySelector<HTMLButtonElement>("button:not(:disabled)")
      ?.focus({ preventScroll: true });
    return () => {
      if (dialog?.open && typeof dialog.close === "function") dialog.close();
      anchor.focus?.({ preventScroll: true });
    };
  }, [anchor]);
  return (
    <dialog
      ref={ref}
      className="crew-popover-menu"
      aria-label={label}
      open={
        typeof HTMLDialogElement.prototype.showModal !== "function"
          ? true
          : undefined
      }
      style={
        place
          ? { top: place.top, right: place.right }
          : { visibility: "hidden" }
      }
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
      onKeyDown={(e) => {
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
        e.preventDefault();
        const buttons = Array.from(
          ref.current?.querySelectorAll<HTMLButtonElement>(
            "button:not(:disabled)",
          ) ?? [],
        );
        const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const next =
          e.key === "ArrowDown"
            ? (at + 1) % buttons.length
            : (at - 1 + buttons.length) % buttons.length;
        buttons[next]?.focus();
      }}
    >
      <ul role="presentation">
        {items.map((item) => (
          <li key={item.label} role="presentation">
            <button
              type="button"
              disabled={item.disabled}
              onClick={() => {
                onClose();
                item.onSelect();
              }}
            >
              {item.icon && (
                <span className="crew-popover-icon" aria-hidden="true">
                  {item.icon}
                </span>
              )}
              {item.label}
            </button>
          </li>
        ))}
      </ul>
    </dialog>
  );
}

export function MobileTopBar({
  title,
  view,
  search,
  filter,
  add,
  addSlot,
  description,
  help,
  actions = [],
  refresh,
  onOpenDrawer,
}: {
  title: string;
  view: View;
  search: ReactNode;
  filter?: { label: string; count: number; open: boolean; onOpen: () => void };
  add?: PageAction;
  addSlot?: ReactNode;
  description: string;
  help?: HelpTopic;
  actions?: PageAction[];
  refresh: { busy: boolean; disabled: boolean; run: () => void };
  onOpenDrawer?: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <header className="crew-mtopbar sticky top-0 z-30 flex items-center justify-between gap-2 px-3 py-2.5 border-b border-[var(--pc-border)] bg-[var(--pc-surface)]">
      <div className="flex items-center gap-2 min-w-0">
        {onOpenDrawer ? (
          <Button
            variant="ghost"
            size="icon"
            aria-label="Open menu"
            onClick={onOpenDrawer}
          >
            <Menu size={18} />
          </Button>
        ) : (
          <a
            href={viewHashes.home}
            aria-label={t("Crew, go to Home")}
            className="shrink-0"
          >
            <Brand compact />
          </a>
        )}
        <h1 className="text-base font-semibold tracking-tight truncate m-0">
          {title}
        </h1>
      </div>

      <div className="flex items-center gap-1 shrink-0">
        {addSlot}
        {add && (
          <Button
            variant="primary"
            size="icon"
            aria-label={add.label}
            title={add.label}
            disabled={add.disabled}
            aria-haspopup={add.menu ? "dialog" : undefined}
            aria-expanded={add.menu ? add.menu.open : undefined}
            onClick={(e) => add.onClick(e.currentTarget)}
          >
            <Plus size={16} />
          </Button>
        )}
        {search}
        {filter && (
          <button
            type="button"
            className={`relative pc-btn pc-btn--icon ${
              filter.count ? "pc-btn--primary" : "pc-btn--ghost"
            }`}
            aria-label={
              filter.count
                ? t("{label}, {count} on", {
                    label: filter.label,
                    count: filter.count,
                  })
                : filter.label
            }
            title={filter.label}
            aria-haspopup="dialog"
            aria-expanded={filter.open}
            onClick={filter.onOpen}
          >
            <SlidersHorizontal size={16} />
            {filter.count > 0 && (
              <b
                aria-hidden="true"
                className="absolute -top-1 -right-1 min-w-[16px] h-[16px] px-1 rounded-full bg-[var(--pc-accent)] text-[var(--pc-accent-text)] text-[10px] font-bold grid place-items-center"
              >
                {filter.count}
              </b>
            )}
          </button>
        )}
        <Button
          variant="ghost"
          size="icon"
          aria-label={t("Page options")}
          title={t("Page options")}
          aria-haspopup="dialog"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen(true)}
        >
          <MoreHorizontal size={16} />
        </Button>
      </div>

      {menuOpen && (
        <PageMenu
          title={title}
          view={view}
          description={description}
          help={help}
          actions={actions}
          refresh={refresh}
          close={() => setMenuOpen(false)}
        />
      )}
    </header>
  );
}

function PageMenu({
  title,
  view,
  description,
  help,
  actions,
  refresh,
  close,
}: {
  title: string;
  view: View;
  description: string;
  help?: HelpTopic;
  actions: PageAction[];
  refresh: { busy: boolean; disabled: boolean; run: () => void };
  close: () => void;
}) {
  const mode = useContext(HelpModeContext);
  const entry = help ? helpContent[help] : null;
  const id = helpIds.page(view);
  const shown = useHelpShown(id);
  const [asked, setAsked] = useState(false);
  const about = useRef<HTMLElement>(null);
  const open = shown || asked;
  useEffect(() => {
    if (asked) about.current?.scrollIntoView?.({ block: "nearest" });
  }, [asked]);
  return (
    <Sheet title={title} className="crew-page-menu" onClose={close}>
      <div className="grid gap-2">
        {actions.map((action) => (
          <Button
            key={action.label}
            variant="secondary"
            className="w-full justify-start"
            disabled={action.disabled}
            onClick={() => {
              close();
              action.onClick();
            }}
          >
            {action.label}
          </Button>
        ))}
        <Button
          variant="secondary"
          className="w-full justify-start"
          aria-expanded={open}
          onClick={() => {
            if (!open) return setAsked(true);
            close();
            location.hash = help ? guideHash(help) : viewHashes.guide;
          }}
        >
          {t("How it works")}
        </Button>
        <Button
          variant="secondary"
          className={`w-full justify-start ${refresh.busy ? "is-refreshing" : ""}`}
          disabled={refresh.disabled}
          aria-busy={refresh.busy || undefined}
          onClick={() => {
            close();
            refresh.run();
          }}
        >
          <span className="crew-refresh-icon inline-flex">
            <RefreshCw size={15} />
          </span>
          {t("Refresh")}
        </Button>
      </div>
      {open && (
        <section
          ref={about}
          className="pc-card p-4 bg-[var(--pc-surface-subtle)]/60 space-y-2.5 text-xs text-[var(--pc-text-muted)]"
          aria-label={t("About this page")}
        >
          <p className="text-sm font-medium text-[var(--pc-text)] m-0 leading-snug">
            {description}
          </p>
          {entry && (
            <div className="space-y-1.5 leading-relaxed">
              <p className="m-0">{textFor(entry.what, mode)}</p>
              <p className="m-0">{textFor(entry.action, mode)}</p>
              <a
                href={guideHash(help!)}
                onClick={close}
                className="inline-block pt-0.5 text-[var(--pc-accent)] font-medium hover:underline"
              >
                {t("Learn more in the Guide")}
              </a>
            </div>
          )}
          <div className="pt-2.5 border-t border-[var(--pc-border)]">
            <HideHelp id={id} />
          </div>
        </section>
      )}
    </Sheet>
  );
}

const tabs: [View, string, keyof typeof icons][] = [
  ["home", "Home", "home"],
  ["board", "Tasks", "tasks"],
  ["memory", "Notes", "notes"],
  ["reviews", "Approvals", "approvals"],
];
const moreLinks: [View, string][] = [
  ["agents", "Agents"],
  ["connect", "Connect an agent"],
  ["shared", "Shared"],
  ["archive", "Archive"],
  ["settings", "Settings"],
  ["guide", "Guide"],
];

function retapCurrentPage(event: MouseEvent<HTMLAnchorElement>) {
  if (
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.altKey ||
    event.shiftKey
  )
    return;
  event.preventDefault();
  if (window.scrollY <= 0) return;
  window.scrollTo({
    top: 0,
    behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ? "instant"
      : "smooth",
  });
}

export function MobileTabBar({ view, pending }: { view: View; pending: number }) {
  const [moreOpen, setMoreOpen] = useState(false);
  const inMore = moreLinks.some(([key]) => key === view);
  return (
    <nav
      className="fixed bottom-2 left-3 right-3 z-40 grid grid-cols-5 gap-0.5 p-1.5 rounded-2xl border border-[var(--pc-border)] bg-[var(--pc-surface)]/95 backdrop-blur-md shadow-lg"
      aria-label={t("Workspace")}
    >
      {tabs.map(([key, label, icon]) => (
        <a
          key={key}
          href={viewHashes[key]}
          aria-current={view === key ? "page" : undefined}
          onClick={view === key ? retapCurrentPage : undefined}
          aria-label={
            key === "reviews" && pending > 0
              ? t("{label}, {n} pending", { label: t(label), n: pending })
              : undefined
          }
          className={`flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-xl text-[11px] font-medium no-underline transition-colors ${
            view === key
              ? "bg-[var(--pc-accent-soft)] text-[var(--pc-accent)] font-semibold"
              : "text-[var(--pc-text-muted)]"
          }`}
        >
          <span className="relative inline-flex items-center justify-center">
            {icons[icon]}
            {key === "reviews" && pending > 0 && (
              <b
                className="absolute -top-0.5 -right-1 w-2 h-2 rounded-full bg-[var(--pc-accent)]"
                aria-hidden="true"
              />
            )}
          </span>
          <span className="truncate max-w-full">{t(label)}</span>
        </a>
      ))}
      <button
        type="button"
        className={`flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-xl text-[11px] font-medium border-0 bg-transparent cursor-pointer transition-colors ${
          inMore
            ? "bg-[var(--pc-accent-soft)] text-[var(--pc-accent)] font-semibold"
            : "text-[var(--pc-text-muted)]"
        }`}
        aria-haspopup="dialog"
        aria-expanded={moreOpen}
        onClick={() => setMoreOpen(true)}
      >
        <span className="inline-flex items-center justify-center">
          {icons.more}
        </span>
        <span>{t("More")}</span>
      </button>
      {moreOpen && (
        <Sheet
          title={t("More")}
          className="crew-more-sheet"
          onClose={() => setMoreOpen(false)}
        >
          <ul className="space-y-1.5 m-0 p-0 list-none">
            {moreLinks.map(([key, label]) => (
              <li key={key}>
                <a
                  href={viewHashes[key]}
                  aria-current={view === key ? "page" : undefined}
                  onClick={(event) => {
                    if (view === key) retapCurrentPage(event);
                    setMoreOpen(false);
                  }}
                  className={`flex items-center px-3.5 py-3 rounded-xl border text-sm font-medium no-underline transition-colors ${
                    view === key
                      ? "border-[var(--pc-accent)] bg-[var(--pc-accent-soft)] text-[var(--pc-accent)]"
                      : "border-[var(--pc-border)] bg-[var(--pc-surface)] text-[var(--pc-text)]"
                  }`}
                >
                  {t(label)}
                </a>
              </li>
            ))}
          </ul>
          <p className="text-xs text-[var(--pc-text-muted)] m-0">
            {t("One owner. One shared context.")}
          </p>
        </Sheet>
      )}
    </nav>
  );
}
