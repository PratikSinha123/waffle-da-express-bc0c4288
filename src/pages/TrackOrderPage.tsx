import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, Clock3, Loader2, PackageCheck, Search, Truck } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";

type TrackedOrder = {
  orderId: string;
  status: string;
  orderType: string;
  createdAt: string;
  estimatedMinutes: number;
};

const steps = ["Order Received", "Preparing", "Out for Delivery", "Delivered"];

const TrackOrderPage = () => {
  const { toast } = useToast();
  const [token, setToken] = useState("");
  const [orderId, setOrderId] = useState("");
  const [phone, setPhone] = useState("");
  const [order, setOrder] = useState<TrackedOrder | null>(null);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);

  useEffect(() => {
    const readToken = () => {
      const value = new URLSearchParams(window.location.hash.slice(1)).get("token") ?? "";
      setToken(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value) ? value : "");
    };
    readToken();
    window.addEventListener("hashchange", readToken);
    return () => window.removeEventListener("hashchange", readToken);
  }, []);

  const loadOrder = useCallback(async (quiet = false) => {
    if (!token && (!orderId.trim() || !phone.trim())) return;
    if (!quiet) setLoading(true);
    try {
      const { data, error } = await supabase.rpc("track_order_details", {
        private_token: token || null,
        order_reference: token ? null : orderId.trim(),
        customer_phone: token ? null : phone.trim(),
      });
      if (error) throw error;
      setOrder((data as TrackedOrder | null) ?? null);
      setSearched(true);
    } catch {
      if (!quiet) {
        toast({ title: "Tracking is temporarily unavailable", description: "Please try again in a moment.", variant: "destructive" });
        setOrder(null);
      }
    }
    if (!quiet) setLoading(false);
  }, [token, orderId, phone, toast]);

  useEffect(() => {
    setOrder(null);
    setSearched(false);
    if (!token) return;
    void loadOrder();
  }, [token, loadOrder]);

  useEffect(() => {
    if (!order || order.status === "Delivered" || order.status === "Order closed" || order.status === "Can't be Delivered") return;
    const timer = window.setInterval(() => void loadOrder(true), 15000);
    return () => window.clearInterval(timer);
  }, [order?.status, loadOrder]);

  const eta = useMemo(() => {
    if (!order) return null;
    const deadline = new Date(new Date(order.createdAt).getTime() + order.estimatedMinutes * 60000);
    const minutesLeft = Math.max(0, Math.ceil((deadline.getTime() - Date.now()) / 60000));
    return { deadline, minutesLeft };
  }, [order]);

  const activeStep = steps.indexOf(order?.status ?? "");
  const isTerminal = order?.status === "Delivered" || order?.status === "Order closed" || order?.status === "Can't be Delivered";

  return (
    <main className="min-h-screen bg-pattern-dots px-4 py-10">
      <section className="mx-auto max-w-xl space-y-6">
        <header className="text-center">
          <PackageCheck className="mx-auto mb-3 h-10 w-10 text-primary" />
          <h1 className="text-3xl font-bold text-foreground" style={{ fontFamily: "'Playfair Display', serif" }}>Track your order</h1>
          <p className="mt-2 text-muted-foreground">See your order progress and estimated ready or delivery time.</p>
        </header>

        {!token && (
          <form className="waffle-card-elevated space-y-4" onSubmit={(event) => { event.preventDefault(); setSearched(false); void loadOrder(); }}>
            <p className="text-sm text-muted-foreground">Enter the order ID from your confirmation and the phone number used at checkout.</p>
            <label className="block text-sm font-medium">Order ID<input value={orderId} onChange={(e) => setOrderId(e.target.value)} required className="mt-1 w-full rounded-xl border border-border bg-background px-4 py-3" placeholder="e.g. WD-12345" /></label>
            <label className="block text-sm font-medium">Phone number<input type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} required className="mt-1 w-full rounded-xl border border-border bg-background px-4 py-3" placeholder="Phone used for the order" /></label>
            <button disabled={loading} className="flex w-full items-center justify-center gap-2 rounded-xl waffle-gradient-warm py-3 font-semibold text-primary-foreground disabled:opacity-60">
              {loading ? <Loader2 className="h-5 w-5 animate-spin" /> : <Search className="h-5 w-5" />} Track order
            </button>
          </form>
        )}

        {searched && !order && <div className="waffle-card-elevated text-center text-muted-foreground">We couldn’t find an order matching those details. Check the order ID and phone number and try again.</div>}

        {order && eta && (
          <article className="waffle-card-elevated space-y-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div><p className="text-sm text-muted-foreground">Order ID</p><h2 className="text-xl font-bold text-foreground">{order.orderId}</h2><p className="mt-1 text-sm text-muted-foreground">{order.orderType}</p></div>
              <span className="rounded-full bg-primary/10 px-3 py-1.5 text-sm font-semibold text-primary">{order.status}</span>
            </div>

            {!isTerminal && <div className="rounded-xl bg-secondary/60 p-4 text-center">
              <Clock3 className="mx-auto mb-2 h-6 w-6 text-primary" />
              <p className="text-lg font-bold text-foreground">{eta.minutesLeft > 0 ? `About ${eta.minutesLeft} min remaining` : "It should be ready soon"}</p>
              <p className="mt-1 text-sm text-muted-foreground">Estimated by {eta.deadline.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}. Timing may vary.</p>
            </div>}

            {order.status === "Can't be Delivered" || order.status === "Order closed" ? <p className="rounded-xl bg-destructive/10 p-4 text-center text-sm text-destructive">This order is closed. Please contact the shop for help.</p> : (
              <ol className="space-y-4" aria-label="Order progress">
                {steps.map((step, index) => {
                  const done = activeStep >= index;
                  const icon = index === 2 ? <Truck className="h-4 w-4" /> : <Check className="h-4 w-4" />;
                  return <li key={step} className={`flex items-center gap-3 ${done ? "text-primary" : "text-muted-foreground"}`}><span className={`grid h-8 w-8 place-items-center rounded-full ${done ? "bg-primary text-primary-foreground" : "bg-muted"}`}>{icon}</span><span className="font-medium">{step}</span></li>;
                })}
              </ol>
            )}
            <p className="border-t border-border pt-4 text-xs text-muted-foreground">Tracking updates automatically while this page is open. For an order delay, please call the shop.</p>
          </article>
        )}
      </section>
    </main>
  );
};

export default TrackOrderPage;
