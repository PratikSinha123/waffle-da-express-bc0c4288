import React, { useState } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { useAuth } from "@/context/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { LogIn } from "lucide-react";

const Login: React.FC = () => {
  const [mobile, setMobile] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const { login } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();

  const requestedPath = location.state?.from?.pathname;
  const from = typeof requestedPath === "string" && requestedPath.startsWith("/admin/")
    ? requestedPath
    : "/admin/orders";

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await login(mobile.trim(), password);
      navigate(from, { replace: true });
    } catch (error) {
      toast({ title: error instanceof Error ? error.message : "Sign-in failed", variant: "destructive" });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-background px-4">
      <div className="waffle-card max-w-sm w-full p-8 space-y-6">
        <div className="text-center">
          <h1 className="text-3xl font-bold italic font-serif mb-2">Waffle Da</h1>
          <p className="text-muted-foreground">Admin Control Panel</p>
        </div>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <label htmlFor="staff-mobile" className="text-sm font-medium text-muted-foreground ml-1">Staff mobile number</label>
            <input id="staff-mobile" type="tel" autoComplete="username" required
              value={mobile} onChange={(e) => setMobile(e.target.value)}
              className="w-full px-4 py-3 rounded-xl bg-background border border-border" />
          </div>
          <div className="space-y-2">
            <label htmlFor="staff-password" className="text-sm font-medium text-muted-foreground ml-1">Password</label>
            <input
              id="staff-password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full px-4 py-3 rounded-xl bg-background border border-border text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30"
            />
          </div>
          <button type="submit" disabled={submitting} className="w-full py-3 rounded-xl waffle-gradient text-primary-foreground font-bold shadow-lg shadow-primary/20 disabled:opacity-60">
            <LogIn className="w-4 h-4 inline mr-2" /> {submitting ? "Signing in…" : "Sign in"}
          </button>
        </form>
      </div>
    </div>
  );
};

export default Login;
