import React, { createContext, useContext, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

interface AuthContextType {
  isLoggedIn: boolean;
  loading: boolean;
  login: (identifier: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [userId, setUserId] = useState<string | null | undefined>(undefined);
  const [verifiedStaffId, setVerifiedStaffId] = useState<string | null>(null);
  const [checkedUserId, setCheckedUserId] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setUserId(session?.user.id ?? null);
    });
    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!userId) {
      setCheckedUserId(userId);
      setVerifiedStaffId(null);
      return;
    }

    let active = true;
    void (async () => {
      let isStaff = false;
      try {
        const { data } = await supabase.rpc("is_order_staff");
        isStaff = data === true;
      } finally {
        if (active) {
          setVerifiedStaffId(isStaff ? userId : null);
          setCheckedUserId(userId);
        }
      }
    })().catch(() => {});
    return () => { active = false; };
  }, [userId]);

  const login = async (identifier: string, password: string) => {
    const digits = identifier.replace(/[ ()-]/g, "");
    if (!/^([+]91|91)?[6-9]\d{9}$/.test(digits)) throw new Error("Enter a valid Indian mobile number.");
    // The alias identifies a login only. Staff authorization always uses the authenticated user ID.
    const input = new TextEncoder().encode("waffleda:staff:+91" + digits.slice(-10));
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", input));
    const email = Array.from(digest.slice(0, 16), byte => byte.toString(16).padStart(2, "0")).join("") + "@staff.invalid";
    const { data: auth, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error || !auth.user) throw new Error("Could not sign in. Check your staff login and password.");

    const { data, error: staffError } = await supabase.rpc("is_order_staff");
    if (staffError || data !== true) {
      await supabase.auth.signOut({ scope: "local" });
      throw new Error("This account cannot access Waffle Da staff orders.");
    }
    setUserId(auth.user.id);
    setVerifiedStaffId(auth.user.id);
    setCheckedUserId(auth.user.id);
  };

  const logout = async () => {
    setVerifiedStaffId(null);
    await supabase.auth.signOut({ scope: "local" });
  };

  const isLoggedIn = Boolean(userId && userId === verifiedStaffId);
  const loading = userId === undefined || userId !== checkedUserId;
  return (
    <AuthContext.Provider value={{ isLoggedIn, loading, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
};
