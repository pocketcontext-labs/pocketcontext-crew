import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CrewWorkspace from "./CrewWorkspace";
import { attachmentsApi } from "./attachmentsApi";
import { crewApi, type Row } from "./crewApi";
import { getLanguage, resetLanguageForTests, useLanguage } from "./i18n";
import { resetReferencesForTests } from "./references";
import { resetReaderSettingsForTests } from "./sessionGuide";
import { resetTrail } from "./trail";
import { phoneQuery } from "./usePhone";

// Agent names are the owner's content: "Bauen" and "Lernen" must stay as
// they are in every language.
const bot: Row = {
  id: "agent0000000001",
  revision: 1,
  name: "Bauen",
  instructions: "",
};
const other: Row = {
  id: "agent0000000002",
  revision: 1,
  name: "Lernen",
  instructions: "",
};
const coder: Row = {
  id: "agent0000000003",
  revision: 1,
  name: "Implement",
  instructions: "",
};
let fixtures: Record<string, Row[]>;
let phone = true;
// Like App: the whole tree re-renders when the language changes.
function Root() {
  useLanguage();
  return <CrewWorkspace />;
}

beforeEach(() => {
  phone = true;
  resetLanguageForTests("en");
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: phone && query === phoneQuery,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  history.replaceState(null, "", "/#/settings");
  fixtures = {
    agents: [bot, other, coder],
    buckets: [],
    tasks: [],
    reviews: [],
    notes: [],
    events: [],
    settings: [
      {
        id: "settings0000001",
        revision: 1,
        language: "",
      },
    ],
  };
  vi.spyOn(crewApi, "serverVersion").mockResolvedValue({
    version: "0.50.0",
    commit: "0123456789abcdef0123",
  });
  vi.spyOn(crewApi, "connection").mockResolvedValue({
    kind: "mcp",
    url: "https://crew.example/mcp",
  });
  vi.spyOn(crewApi, "connectedApps").mockResolvedValue([]);
  vi.spyOn(crewApi, "read").mockImplementation(async (c, f = {}) =>
    f.archived ? [] : fixtures[c] || [],
  );
  vi.spyOn(crewApi, "write").mockImplementation(async (_action, data) => ({
    ...fixtures.settings[0],
    ...(data as Row),
    revision: 2,
  }));
  vi.spyOn(attachmentsApi, "cardThumbnails").mockResolvedValue({});
  vi.spyOn(crewApi, "references").mockResolvedValue([]);
});
afterEach(async () => {
  cleanup();
  await new Promise((resolve) => setTimeout(resolve, 20));
  history.replaceState(null, "", "/");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  resetReaderSettingsForTests();
  resetReferencesForTests();
  resetTrail();
  resetLanguageForTests("en");
});

const tabs = () =>
  within(
    screen.getByRole("navigation", {
      name: /Workspace|Arbeitsbereich|Spazio di lavoro/,
    }),
  );
const settingsWrites = () =>
  vi
    .mocked(crewApi.write)
    .mock.calls.filter(([action]) => action === "settings.update");

it("saves the instance line and loads its color in a fresh reader", async () => {
  const record = fixtures.settings[0];
  vi.mocked(crewApi.write).mockImplementation(async (_action, patch) =>
    Object.assign(record, patch, { revision: record.revision + 1 }),
  );
  const first = render(<Root />);
  const toggle = await screen.findByRole("switch", { name: "Show instance line" });
  await waitFor(() => expect(toggle).toBeEnabled());
  fireEvent.click(toggle);
  await waitFor(() => expect(first.container.querySelector(".crew-instance-line")).toBeInTheDocument());
  fireEvent.change(screen.getByLabelText("Line color"), { target: { value: "#2255aa" } });
  await waitFor(() => expect(record.instance_line_color).toBe("#2255aa"));
  first.unmount();

  resetReaderSettingsForTests();
  phone = false;
  const second = render(<Root />);
  await waitFor(() => {
    expect(second.container.querySelector(".crew-instance-line")).toBeInTheDocument();
    expect(document.documentElement.style.getPropertyValue("--crew-instance-line-color")).toBe("#2255aa");
  });
  fireEvent.click(screen.getByRole("switch", { name: "Show instance line" }));
  await waitFor(() => expect(second.container.querySelector(".crew-instance-line")).toBeNull());
  expect(screen.getByLabelText("Line color")).toHaveValue("#2255aa");
});

describe("Settings", () => {
  it("is reachable from the mobile navigation drawer", async () => {
    history.replaceState(null, "", "/#/tasks");
    render(<Root />);
    await screen.findByRole("navigation", { name: "Workspace" });
    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    const settingsLinks = screen.getAllByRole("link", { name: "Settings" });
    const settingsLink = settingsLinks[settingsLinks.length - 1];
    fireEvent.click(settingsLink);
    history.replaceState(null, "", "/#/settings");
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    await screen.findByRole("region", { name: "Account" });
    expect(screen.getAllByRole("link", { name: "Settings" })[0]).toHaveAttribute(
      "aria-current",
      "page",
    );
    // Not in the page ⋯ menu.
    fireEvent.click(screen.getByRole("button", { name: "Page options" }));
    expect(
      within(screen.getByRole("dialog", { name: "Settings" })).queryByRole(
        "button",
        { name: "Settings" },
      ),
    ).toBeNull();
  });

  it("shows Account with Sign out and About with the server version, not a footer", async () => {
    render(<Root />);
    const account = within(
      await screen.findByRole("region", { name: "Account" }),
    );
    expect(account.getByRole("button", { name: "Sign out" })).toBeTruthy();
    const about = within(screen.getByRole("region", { name: "About" }));
    await waitFor(() => expect(about.getByText("0.50.0")).toBeTruthy());
    expect(about.getByText("0123456789ab")).toHaveAttribute(
      "title",
      "0123456789abcdef0123",
    );
    expect(
      screen.queryByRole("contentinfo", { name: "Running server" }),
    ).toBeNull();
  });

  it("shows all help again from Help: clears every hide and confirms", async () => {
    fixtures.settings[0].hidden_help = ["page.home", "home.guide_row"];
    render(<Root />);
    const help = within(await screen.findByRole("region", { name: "Help" }));
    // An old per-browser hide left behind is cleared too.
    localStorage.setItem("pocketcontext.crew.get_started_hidden", "1");
    const row = help.getByRole("button", { name: "Show all help again" });
    fireEvent.click(row);
    await waitFor(() =>
      expect(settingsWrites().at(-1)?.[1]).toEqual({
        hidden_help: [],
      }),
    );
    expect((await screen.findByRole("status")).textContent).toBe(
      "All help will show again",
    );
    expect(localStorage.getItem("pocketcontext.crew.get_started_hidden")).toBeNull();
    localStorage.clear();
  });

  it("switches the language without a reload and saves it", async () => {
    render(<Root />);
    await screen.findByRole("region", { name: "Account" });
    fireEvent.click(screen.getByRole("button", { name: /^Language/ }));
    const list = within(screen.getByRole("radiogroup", { name: "Language" }));
    expect(list.getAllByRole("radio").map((r) => r.textContent)).toEqual([
      "English",
      "Deutsch",
      "Italiano",
    ]);
    expect(list.getByRole("radio", { name: "English" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    fireEvent.click(list.getByRole("radio", { name: "Deutsch" }));
    await waitFor(() => expect(document.documentElement.lang).toBe("de"));
    expect(getLanguage()).toBe("de");
    expect(tabs().getByText("Aufgaben")).toBeTruthy();
    expect(tabs().getByText("Freigaben")).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Deutsch" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await waitFor(() =>
      expect(settingsWrites().at(-1)?.[1]).toEqual({ language: "de" }),
    );
    fireEvent.click(screen.getByRole("radio", { name: "Italiano" }));
    await waitFor(() => expect(document.documentElement.lang).toBe("it"));
    expect(tabs().getByText("Attività")).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Torna alle impostazioni" }),
    );
    expect(screen.getByRole("button", { name: /^Lingua/ })).toHaveTextContent(
      "Italiano",
    );
  });

  it("applies the server's language on load", async () => {
    fixtures.settings = [{ ...fixtures.settings[0], language: "it" }];
    render(<Root />);
    await waitFor(() => expect(document.documentElement.lang).toBe("it"));
    expect(
      await screen.findByRole("button", { name: /^Lingua/ }),
    ).toBeTruthy();
  });

  it("is in the desktop sidebar beside Connect and Guide", async () => {
    phone = false;
    history.replaceState(null, "", "/#/tasks");
    render(<Root />);
    const link = await screen.findByRole("link", { name: "Settings" });
    expect(link.closest(".crew-sidebar-bottom")).toBeTruthy();
    expect(link).toHaveAttribute("href", "#/settings");
  });
});

describe("Home agent rows", () => {
  const agentsRegion = async () =>
    within(await screen.findByRole("region", { name: "Agents" }));
  beforeEach(() => {
    history.replaceState(null, "", "/#/");
  });

  it("opens the agent on a tap and keeps ⋯ for the menu", async () => {
    render(<Root />);
    const agents = await agentsRegion();
    fireEvent.click(agents.getByRole("button", { name: /^Bauen/ }));
    await waitFor(() => expect(location.hash).toBe(`#/agents/${bot.id}`));
  });

  it("shows Auto badge only for webhook-active agents and keeps agent menu simple", async () => {
    fixtures.agents = [
      { ...bot, webhook_active: true },
      other,
      coder,
    ];
    render(<Root />);
    const agents = await agentsRegion();
    expect(agents.getByRole("button", { name: /^Bauen/ })).toHaveTextContent("Auto");
    expect(agents.getByRole("button", { name: /^Lernen/ })).not.toHaveTextContent("Auto");
    fireEvent.click(agents.getByRole("button", { name: "More for Implement" }));
    const menu = within(screen.getByRole("dialog", { name: "Implement" }));
    expect(menu.getAllByRole("button").map((b) => b.textContent)).toEqual([
      "Open agent",
      "Show tasks",
    ]);
  });
});
