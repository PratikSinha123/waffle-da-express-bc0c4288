import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";

type Lookup = { status: string | null; failed: boolean };

const TrackOrderPage = () => {
  const { hash } = useLocation();
  const token = new URLSearchParams(hash.slice(1)).get("token");
  const validToken = token && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(token) ? token : null;
  const [lookup, setLookup] = useState<Lookup>();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!validToken) return;
    let active = true;
    let timeout: ReturnType<typeof setTimeout>;

    const refresh = async () => {
      try {
        const { data, error } = await supabase.rpc("track_order_status", { private_token: validToken });
        if (active) setLookup({ status: data, failed: Boolean(error) });
      } catch {
        if (active) setLookup({ status: null, failed: true });
      } finally {
        if (active) timeout = setTimeout(refresh, 15_000);
      }
    };

    void refresh();
    return () => {
      active = false;
      clearTimeout(timeout);
    };
  }, [validToken]);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <main className="min-h-screen bg-pattern-dots px-4 py-10">
      <section className="waffle-card mx-auto max-w-lg space-y-5 p-6">
        <h1 className="text-3xl font-bold font-serif">Track your order</h1>
        <p role="status" className="text-lg font-medium">
          {!validToken ? "Open the private link you received at checkout."
            : !lookup ? "Checking your order…"
            : lookup.failed ? "Order status is temporarily unavailable. We’ll try again."
            : lookup.status ?? "No order was found for this link."}
        </p>
        {validToken && lookup?.status && <div className="space-y-3">
          <p className="text-sm text-muted-foreground">Save this private link to check your order again.</p>
          <button type="button" onClick={copyLink} className="inline-flex rounded-xl bg-secondary px-4 py-2">
            {copied ? "Link copied" : "Copy tracking link"}
          </button>
        </div>}
        <Link to="/menu" className="inline-block text-primary underline">Back to menu</Link>
      </section>
    </main>
  );
};

export default TrackOrderPage;
