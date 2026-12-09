import { createElement } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AuthProvider, useAuth } from "@/context/AuthContext";

const mocks = vi.hoisted(() => ({
  onAuthStateChange: vi.fn(),
  rpc: vi.fn(),
  signInWithPassword: vi.fn(),
  signOut: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      onAuthStateChange: mocks.onAuthStateChange,
      signInWithPassword: mocks.signInWithPassword,
      signOut: mocks.signOut,
    },
    rpc: mocks.rpc,
  },
}));

function useTestAuth(staff: boolean, restoredUser = false) {
  const user = { id: "fixture-user" };
  mocks.rpc.mockResolvedValue({ data: staff, error: null });
  mocks.signInWithPassword.mockResolvedValue({ data: { user }, error: null });
  mocks.signOut.mockResolvedValue({ error: null });
  mocks.onAuthStateChange.mockImplementation((callback) => {
    callback("INITIAL_SESSION", restoredUser ? { user } : null);
    return { data: { subscription: { unsubscribe: vi.fn() } } };
  });
  return renderHook(useAuth, {
    wrapper: ({ children }) => createElement(AuthProvider, { children }),
  });
}

describe("staff authentication", () => {
  it("ignores the old browser session flag", async () => {
    sessionStorage.setItem("waffle_admin_session", "true");
    try {
      const { result } = useTestAuth(false);
      await waitFor(() => expect(result.current.loading).toBe(false));
      expect(result.current.isLoggedIn).toBe(false);
    } finally {
      sessionStorage.removeItem("waffle_admin_session");
    }
  });

  it("denies an ordinary signed-in account", async () => {
    const { result } = useTestAuth(false, true);
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.isLoggedIn).toBe(false);
    await act(async () => {
      await expect(result.current.login("staff@example.test", "fixture-password"))
        .rejects.toThrow("cannot access");
    });
    expect(mocks.signOut).toHaveBeenCalledWith({ scope: "local" });
  });

  it("allows a verified staff account and clears access on sign-out", async () => {
    const { result } = useTestAuth(true, true);
    await waitFor(() => expect(result.current.isLoggedIn).toBe(true));
    await act(() => result.current.logout());
    expect(result.current.isLoggedIn).toBe(false);
  });
});
