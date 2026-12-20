import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  renderHook,
  screen,
  fireEvent,
  waitFor,
  within,
  act,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import type { AxiosAdapter, InternalAxiosRequestConfig } from "axios";
import { portalApiClient } from "@/lib/api";
import { AuthContext } from "@/auth/useAuth";
import { ThemeProvider } from "@/context/ThemeContext";
import { LanguageProvider } from "@/context/LanguageContext";
import { Toaster } from "@/components/ui/toaster";
import { RoleProtectedRoute } from "@/components/auth/RoleProtectedRoute";
import { ROLES } from "@/auth/roles";
import App from "@/App";
import Billing from "@/pages/Billing";
import LLMInstructions from "@/pages/LLMInstructions";
import SettingsPage from "@/pages/SettingsPage";
import Unauthorized from "@/pages/Unauthorized";
import { useSSOApi } from "@/lib/ssoApi";

/**
 * The user portal: routing and layout, the billing page (plan, cancel, payment
 * method, invoices), personal instructions (create, edit, toggle, delete), the
 * settings page and the role guard. portalApiClient is real; only its transport
 * is replaced.
 */

type Reply = { status?: number; data?: unknown };
let sent: InternalAxiosRequestConfig[];
let answer: (c: InternalAxiosRequestConfig) => Reply;
const original = portalApiClient.defaults.adapter;
const adapter: AxiosAdapter = async (config) => {
  sent.push(config);
  const { status = 200, data = {} } = answer(config);
  const res = { data, status, statusText: "", headers: {}, config };
  if (status >= 400)
    throw Object.assign(new Error(`HTTP ${status}`), { response: res, config });
  return res;
};

const SUB = {
  id: "s1",
  plan: "Pro",
  status: "active",
  price: "$29.00",
  started_at: "2026-01-01",
  ended_at: null,
};
const INVOICES = [
  {
    id: "i1",
    date: "2026-02-01",
    description: "Pro Feb",
    amount: "$29",
    status: "paid",
  },
  {
    id: "i2",
    date: "2026-03-01",
    description: "Pro Mar",
    amount: "$29",
    status: "pending",
  },
  {
    id: "i3",
    date: "2026-04-01",
    description: "Pro Apr",
    amount: "$29",
    status: "failed",
  },
];
const CARD = {
  id: "p1",
  brand: "Visa",
  last4: "4242",
  expiry: "12/30",
  is_default: true,
};
const INST = (id: string, over: object = {}) => ({
  id,
  title: `Rule ${id}`,
  content: `Do ${id}`,
  priority: 1,
  is_active: true,
  created_at: "2026-01-01",
  updated_at: "2026-01-02",
  ...over,
});

const billing = (over: Partial<Record<string, Reply>> = {}) => {
  answer = (c) => {
    const key = `${c.method} ${c.url}`;
    if (over[key]) return over[key]!;
    if (c.url === "/v1/portal/billings/subscription")
      return { data: { current: c.method === "put" ? null : SUB } };
    if (c.url === "/v1/portal/billings/invoices")
      return { data: { invoices: INVOICES } };
    if (c.url === "/v1/portal/payments")
      return c.method === "put"
        ? { data: { ...CARD, ...JSON.parse(c.data) } }
        : { data: { payment_methods: [{ ...CARD, is_default: false }, CARD] } };
    return {};
  };
};

const user = {
  sub: "u",
  email: "ann@x.test",
  name: "Ann",
  roles: [ROLES.ORG_ADMIN],
};
function wrap(ui: React.ReactNode, path = "/", who: object = user) {
  return render(
    <AuthContext.Provider value={{ user: who, logoutUser: vi.fn() } as never}>
      <ThemeProvider>
        <LanguageProvider>
          <MemoryRouter initialEntries={[path]}>
            {ui}
            <Toaster />
          </MemoryRouter>
        </LanguageProvider>
      </ThemeProvider>
    </AuthContext.Provider>,
  );
}

beforeEach(() => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
  sent = [];
  answer = () => ({ data: { instructions: [] } });
  portalApiClient.defaults.adapter = adapter;
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  portalApiClient.defaults.adapter = original;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("App", () => {
  it("signs in with the stub and lands on the instructions page", async () => {
    vi.stubEnv("VITE_IDENTITY_PROVIDER", "stub");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    window.history.pushState({}, "", "/");
    render(<App />);
    expect(
      await screen.findByRole("heading", { name: /My Instructions/ }),
    ).toBeInTheDocument();
    expect(window.location.pathname).toBe("/instructions");
    // The stub user has no billing role: no Billing link.
    expect(screen.queryByRole("link", { name: /Billing/ })).toBeNull();
    fireEvent.click(screen.getByRole("link", { name: /Settings/ }));
    expect(
      await screen.findByRole("heading", { name: /Settings/ }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Logout/ }));
    vi.unstubAllGlobals();
  });
});

describe("RoleProtectedRoute and Unauthorized", () => {
  const guarded = (who: object) =>
    wrap(
      <Routes>
        <Route
          path="/billing"
          element={
            <RoleProtectedRoute allowedRoles={[ROLES.BOUC_FINANCE]}>
              <p>billing</p>
            </RoleProtectedRoute>
          }
        />
        <Route path="/unauthorized" element={<Unauthorized />} />
        <Route path="/instructions" element={<p>instructions</p>} />
      </Routes>,
      "/billing",
      who,
    );

  it("lets a user with an allowed role through", () => {
    guarded({ roles: [ROLES.BOUC_FINANCE] });
    expect(screen.getByText("billing")).toBeInTheDocument();
  });

  it("sends anyone else to the 403 page, which links back", () => {
    guarded({ roles: [] });
    expect(screen.getByText("403")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Return/ }));
    expect(screen.getByText("instructions")).toBeInTheDocument();
  });
});

describe("Billing", () => {
  it("shows the plan, the default card and the invoices", async () => {
    billing();
    wrap(<Billing />);
    expect(await screen.findByText("Visa •••• 4242")).toBeInTheDocument();
    expect(screen.getByText("Pro")).toBeInTheDocument();
    expect(screen.getByText("Active")).toBeInTheDocument();
    for (const s of ["paid", "pending", "failed"])
      expect(screen.getByText(s)).toBeInTheDocument();
  });

  it("shows the empty states", async () => {
    billing({
      "get /v1/portal/billings/subscription": { data: { current: null } },
      "get /v1/portal/billings/invoices": { data: { invoices: [] } },
      "get /v1/portal/payments": { data: { payment_methods: [] } },
    });
    wrap(<Billing />);
    expect(await screen.findByText("No active subscription.")).toBeVisible();
    expect(screen.getByText("No invoices yet.")).toBeVisible();
    expect(screen.getByText("No payment method on file.")).toBeVisible();
  });

  it("shows a cancelled plan with its end date", async () => {
    billing({
      "get /v1/portal/billings/subscription": {
        data: {
          current: { ...SUB, status: "cancelled", ended_at: "2026-05-01" },
        },
      },
    });
    wrap(<Billing />);
    expect(await screen.findByText("Cancelled")).toBeInTheDocument();
    expect(screen.getByText(/Ended:/)).toBeInTheDocument();
  });

  it("logs a failed load and stops loading", async () => {
    answer = () => ({ status: 500 });
    wrap(<Billing />);
    expect(await screen.findByText("No active subscription.")).toBeVisible();
  });

  it("changes the plan, and reports a failure", async () => {
    billing({
      "put /v1/portal/billings/subscription": {
        data: { current: { ...SUB, plan: "Starter", price: "$9.00" } },
      },
    });
    wrap(<Billing />);
    await screen.findByText("Visa •••• 4242");
    fireEvent.click(screen.getByRole("button", { name: "Change Plan" }));
    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByRole("button", { name: "Current" }),
    ).toBeDisabled();
    fireEvent.click(
      within(dialog).getAllByRole("button", { name: "Select" })[0],
    );
    expect(await screen.findByText("Switched to Starter")).toBeInTheDocument();
    expect(JSON.parse(sent.at(-1)!.data)).toEqual({
      plan: "Starter",
      price: "$9.00",
    });

    billing({ "put /v1/portal/billings/subscription": { status: 500 } });
    fireEvent.click(screen.getByRole("button", { name: "Change Plan" }));
    fireEvent.click(
      within(screen.getByRole("dialog")).getAllByRole("button", {
        name: "Select",
      })[1],
    );
    expect(
      await screen.findByText("Failed to change plan."),
    ).toBeInTheDocument();
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Cancel",
      }),
    );
  });

  it("cancels the subscription, and reports a failure", async () => {
    billing();
    wrap(<Billing />);
    await screen.findByText("Visa •••• 4242");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Cancel subscription" }),
    );
    expect(
      await screen.findByText("Subscription cancelled"),
    ).toBeInTheDocument();
    expect(JSON.parse(sent.at(-1)!.data)).toEqual({ cancel: true });
    expect(screen.getByText("No active subscription.")).toBeVisible();
  });

  it("reports a failed cancellation", async () => {
    billing({ "put /v1/portal/billings/subscription": { status: 500 } });
    wrap(<Billing />);
    await screen.findByText("Visa •••• 4242");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Cancel subscription" }),
    );
    expect(
      await screen.findByText("Failed to cancel subscription."),
    ).toBeInTheDocument();
  });

  it("updates the payment method, validating the form", async () => {
    billing();
    wrap(<Billing />);
    await screen.findByText("Visa •••• 4242");
    fireEvent.click(
      screen.getByRole("button", { name: "Update Payment Method" }),
    );
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByDisplayValue("4242")).toBeInTheDocument();
    fireEvent.change(within(dialog).getByPlaceholderText("Visa"), {
      target: { value: "" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(
      await screen.findByText("All payment fields are required."),
    ).toBeInTheDocument();

    fireEvent.change(within(dialog).getByPlaceholderText("Visa"), {
      target: { value: "Amex" },
    });
    fireEvent.change(within(dialog).getByPlaceholderText("4242"), {
      target: { value: "1111" },
    });
    fireEvent.change(within(dialog).getByPlaceholderText("12/27"), {
      target: { value: "01/31" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Amex •••• 1111")).toBeInTheDocument();
  });

  it("adds a first payment method, and reports a failure", async () => {
    billing({
      "get /v1/portal/payments": { data: { payment_methods: [] } },
      "put /v1/portal/payments": { status: 500 },
    });
    wrap(<Billing />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Add Payment Method" }),
    );
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByPlaceholderText("Visa"), {
      target: { value: "Visa" },
    });
    fireEvent.change(within(dialog).getByPlaceholderText("4242"), {
      target: { value: "4242" },
    });
    fireEvent.change(within(dialog).getByPlaceholderText("12/27"), {
      target: { value: "12/30" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(
      await screen.findByText("Failed to update payment method."),
    ).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
  });
});

describe("LLMInstructions", () => {
  const list = (items: object[]) => {
    answer = (c) => {
      if (c.method === "get") return { data: { instructions: items } };
      if (c.method === "post")
        return { data: INST("new", { title: JSON.parse(c.data).title }) };
      if (c.method === "put")
        return { data: INST("a", { title: JSON.parse(c.data).title }) };
      if (c.method === "patch")
        return { data: INST("a", { is_active: false }) };
      return {};
    };
  };

  it("shows the empty state and creates a first instruction", async () => {
    list([]);
    wrap(<LLMInstructions />);
    fireEvent.click(
      await screen.findByRole("button", { name: /Create First Instruction/ }),
    );
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));
    expect(
      await screen.findByText("Title and content are required."),
    ).toBeInTheDocument();

    fireEvent.change(within(dialog).getByPlaceholderText("Instruction title"), {
      target: { value: "Be brief" },
    });
    fireEvent.change(
      within(dialog).getByPlaceholderText("Write the instruction content..."),
      { target: { value: "Short answers" } },
    );
    fireEvent.change(within(dialog).getByRole("spinbutton"), {
      target: { value: "x" },
    });
    fireEvent.click(within(dialog).getByRole("switch"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));
    expect(await screen.findByText("Be brief")).toBeInTheDocument();
    expect(JSON.parse(sent.at(-1)!.data)).toEqual({
      title: "Be brief",
      content: "Short answers",
      priority: 1,
      is_active: false,
    });
  });

  it("edits, toggles and deletes an instruction", async () => {
    list([INST("a"), INST("b", { is_active: false })]);
    wrap(<LLMInstructions />);
    expect(await screen.findByText("Rule a")).toBeInTheDocument();
    expect(screen.getByText("Inactive")).toBeInTheDocument();

    const card = () =>
      screen.getByText("Rule a").closest(".group") as HTMLElement;
    fireEvent.click(within(card()).getAllByRole("button")[0]); // edit
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByPlaceholderText("Instruction title"), {
      target: { value: "Rule A2" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Update" }));
    expect(await screen.findByText("Rule A2")).toBeInTheDocument();
    expect(sent.at(-1)!.url).toBe("/v1/portal/instructions/a");

    const card2 = () =>
      screen.getByText("Rule A2").closest(".group") as HTMLElement;
    fireEvent.click(within(card2()).getByRole("switch"));
    expect(
      await screen.findByText("Instruction Deactivated"),
    ).toBeInTheDocument();

    fireEvent.click(within(card()).getAllByRole("button").at(-1)!);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.queryByText("Rule a")).toBeNull());
  });

  it("reports failures to save, toggle and delete", async () => {
    list([INST("a")]);
    wrap(<LLMInstructions />);
    await screen.findByText("Rule a");
    answer = () => ({ status: 500 });
    const card = () =>
      screen.getByText("Rule a").closest(".group") as HTMLElement;

    fireEvent.click(within(card()).getByRole("switch"));
    expect(
      await screen.findByText("Failed to toggle instruction."),
    ).toBeInTheDocument();

    fireEvent.click(within(card()).getAllByRole("button").at(-1)!);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(
      await screen.findByText("Failed to delete instruction."),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Add Instruction/ }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByPlaceholderText("Instruction title"), {
      target: { value: "t" },
    });
    fireEvent.change(
      within(dialog).getByPlaceholderText("Write the instruction content..."),
      { target: { value: "c" } },
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));
    expect(
      await screen.findByText("Failed to save instruction."),
    ).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
  });

  it("sends only the fields that changed on update", async () => {
    list([]);
    const { useInstructionsApi } = await import("@/lib/instructionsApi");
    const { result } = renderHook(() => useInstructionsApi());
    await act(async () => {
      await result.current.update("a", {});
      await result.current.update("a", { content: "c", priority: 2 });
    });
    expect(JSON.parse(sent.at(-2)!.data)).toEqual({});
    expect(JSON.parse(sent.at(-1)!.data)).toEqual({
      content: "c",
      priority: 2,
    });
  });
});

describe("SettingsPage", () => {
  it("saves theme and language", () => {
    wrap(<SettingsPage />);
    expect(screen.getByText("ann@x.test")).toBeInTheDocument();
    const [theme, language] = screen.getAllByRole("combobox");
    fireEvent.keyDown(theme, { key: "Enter" });
    fireEvent.click(screen.getByRole("option", { name: "Dark" }));
    fireEvent.keyDown(language, { key: "Enter" });
    fireEvent.click(screen.getByRole("option", { name: "Spanish" }));
    fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));
    expect(localStorage.getItem("theme")).toBe("dark");
    expect(localStorage.getItem("language")).toBe("spanish");
  });

  it("falls back to placeholders without a user", () => {
    wrap(<SettingsPage />, "/", null as unknown as object);
    expect(screen.getAllByText("Admin")).toHaveLength(2);
  });
});

describe("useSSOApi (mock)", () => {
  it("saves a configuration and tests the connection", async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useSSOApi());
    expect(await result.current.getConfig()).toMatchObject({
      status: "not_configured",
    });
    let saved: Awaited<ReturnType<typeof result.current.saveConfig>>;
    await act(async () => {
      saved = await result.current.saveConfig({
        protocol: "saml",
        status: "not_configured",
      });
    });
    expect(saved!.status).toBe("configured");
    expect(result.current.config.protocol).toBe("saml");
    const test = result.current.testConnection();
    await vi.advanceTimersByTimeAsync(1500);
    expect(await test).toEqual({
      success: true,
      message: "Connection successful",
    });
  });
});
