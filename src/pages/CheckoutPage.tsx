import { useRef, useState } from "react";
import { useCart } from "@/context/CartContext";
import type { OrderType } from "@/context/OrderContext";
import { supabase } from "@/integrations/supabase/client";
import { useNavigate } from "react-router-dom";
import { useToast } from "@/hooks/use-toast";
import { Truck, Store, UtensilsCrossed, Loader2, Banknote, MapPin } from "lucide-react";
import ShopClosedBanner from "@/components/ShopClosedBanner";
import { useShopStatus } from "@/context/ShopStatusContext";

const orderTypeOptions: { type: OrderType; icon: typeof Truck; label: string; desc: string }[] = [
  { type: "Delivery", icon: Truck, label: "Delivery", desc: "Delivered to your doorstep" },
  { type: "Pickup", icon: Store, label: "Pickup", desc: "Pick up from our store" },
  { type: "Dine-in", icon: UtensilsCrossed, label: "Dine-in", desc: "Eat at our restaurant" },
];

const CheckoutPage = () => {
  const { items, subtotal, deliveryFee, total, clearCart, orderType, setOrderType, hasStallItems } = useCart();
  const navigate = useNavigate();
  const { toast } = useToast();

  const [form, setForm] = useState({ name: "", phone: "", address: "", notes: "" });
  const [isProcessing, setIsProcessing] = useState(false);
  const [findingLocation, setFindingLocation] = useState(false);
  const [locationAccuracy, setLocationAccuracy] = useState<number | null>(null);
  const orderRequest = useRef<{ contents: string; token: string } | null>(null);
  const requestInFlight = useRef(false);
  const needsAddress = orderType === "Delivery";

  const { isShopOpen: shopOpen } = useShopStatus();

  const useCurrentLocation = () => {
    if (!navigator.geolocation) {
      toast({ title: "Location is not available", description: "Your browser does not support location access.", variant: "destructive" });
      return;
    }
    setFindingLocation(true);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        const pin = `Map pin: https://maps.google.com/?q=${coords.latitude.toFixed(6)},${coords.longitude.toFixed(6)}`;
        setForm((current) => ({ ...current, address: current.address.trim() ? `${current.address.trim()}\n${pin}` : pin }));
        setLocationAccuracy(Math.round(coords.accuracy));
        setFindingLocation(false);
        toast({ title: "Location added", description: "Please add your building, floor, or nearby landmark." });
      },
      (error) => {
        setFindingLocation(false);
        const description = error.code === error.PERMISSION_DENIED
          ? "Allow location access in your browser settings, then try again."
          : error.code === error.TIMEOUT
            ? "Finding your location timed out. Please try again or enter your address."
            : "We couldn’t find your location. Please enter your address manually.";
        toast({ title: "Could not get your location", description, variant: "destructive" });
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 },
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (requestInFlight.current) return;
    if (!shopOpen) { toast({ title: "We're closed right now", description: "We're not accepting orders right now.", variant: "destructive" }); return; }
    if (!form.name.trim() || !form.phone.trim()) { toast({ title: "Please fill name and phone number", variant: "destructive" }); return; }
    if (needsAddress && !form.address.trim()) { toast({ title: "Please fill delivery address", variant: "destructive" }); return; }
    if (items.length === 0) { toast({ title: "Your cart is empty", variant: "destructive" }); return; }

    requestInFlight.current = true;
    setIsProcessing(true);

    try {
      const body = {
        items: items.map((item) => ({
          menuItemId: item.menuItem.id,
          quantity: item.quantity,
          size: item.selectedPrice === item.menuItem.price ? "regular" : "large",
          addOnIds: item.selectedAddOns.map((addOn) => addOn.id),
          stall: item.isStallItem === true,
        })),
        customerName: form.name.trim(),
        phone: form.phone.trim(),
        address: needsAddress ? form.address.trim() : "",
        notes: form.notes.trim(),
        orderType,
        expectedTotal: total,
      };
      const contents = JSON.stringify(body);
      if (orderRequest.current?.contents !== contents) {
        orderRequest.current = { contents, token: crypto.randomUUID() };
      }
      const { token } = orderRequest.current;
      const { data, error } = await supabase.functions.invoke<{ orderId: string }>("place-order", {
        body: { ...body, token },
      });
      if (error || !data?.orderId) {
        const details = error?.context instanceof Response
          ? await error.context.json().catch(() => null)
          : null;
        throw new Error(details?.message || "Could not confirm your order. Please try again.");
      }

      clearCart();
      toast({ title: "Order placed", description: `Your order ID is ${data.orderId}` });
      navigate(`/track-order#token=${token}`);
    } catch (err) {
      toast({ title: "Order could not be confirmed", description: err instanceof Error ? err.message : undefined, variant: "destructive" });
    } finally {
      requestInFlight.current = false;
      setIsProcessing(false);
    }
  };

  return (
    <div className="min-h-screen bg-pattern-dots">
      <div className="max-w-2xl mx-auto px-4 py-6">
        <div className="page-header">
          <h1 className="text-3xl font-bold text-foreground" style={{ fontFamily: "'Playfair Display', serif" }}>
            <span className="text-gradient italic">Checkout</span>
          </h1>
          <p className="text-muted-foreground mt-1">Almost there! Complete your order</p>
        </div>

        <ShopClosedBanner />

        <form onSubmit={handleSubmit} className="space-y-6">
          {/* Order Type */}
          <div className="waffle-card-elevated space-y-4">
            <h2 className="font-semibold text-foreground text-lg">Order Type</h2>
            <div className="grid grid-cols-3 gap-3">
              {(hasStallItems ? orderTypeOptions.filter(o => o.type === "Pickup") : orderTypeOptions).map((opt) => (
                <button key={opt.type} type="button" onClick={() => setOrderType(opt.type)}
                  className={`flex flex-col items-center p-4 rounded-xl border-2 transition-all ${
                    orderType === opt.type ? "border-primary bg-primary/10" : "border-border hover:border-primary/30"
                  }`}>
                  <opt.icon className={`w-6 h-6 mb-2 ${orderType === opt.type ? "text-primary" : "text-muted-foreground"}`} />
                  <span className={`text-sm font-semibold ${orderType === opt.type ? "text-primary" : "text-foreground"}`}>{opt.label}</span>
                  <span className="text-xs text-muted-foreground text-center mt-1">{opt.desc}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Customer Details */}
          <div className="waffle-card-elevated space-y-4">
            <h2 className="font-semibold text-foreground text-lg">{orderType === "Delivery" ? "Delivery Details" : "Your Details"}</h2>
            <div>
              <label className="block text-sm font-medium text-foreground mb-1">Name *</label>
              <input type="text" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required
                className="w-full px-4 py-3 rounded-xl bg-background border border-border text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30 transition-shadow" placeholder="Your full name" />
            </div>
            <div>
              <label className="block text-sm font-medium text-foreground mb-1">Phone Number *</label>
              <input type="tel" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} required
                className="w-full px-4 py-3 rounded-xl bg-background border border-border text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30 transition-shadow" placeholder="Your phone number" />
            </div>
            {needsAddress && (
              <div>
                <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor="delivery-address" className="block text-sm font-medium text-foreground">Delivery Address *</label>
                  <button type="button" onClick={useCurrentLocation} disabled={findingLocation}
                    className="inline-flex items-center gap-2 rounded-lg border border-primary/30 px-3 py-2 text-sm font-medium text-primary hover:bg-primary/5 disabled:opacity-60">
                    {findingLocation ? <Loader2 className="h-4 w-4 animate-spin" /> : <MapPin className="h-4 w-4" />}
                    {findingLocation ? "Finding location…" : "Use current location"}
                  </button>
                </div>
                <textarea id="delivery-address" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} rows={3} required
                  className="w-full px-4 py-3 rounded-xl bg-background border border-border text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30 resize-none transition-shadow" placeholder="Full delivery address" />
                <p className="mt-1 text-xs text-muted-foreground">{locationAccuracy !== null ? `Location pin added (about ${locationAccuracy} m accuracy). ` : "Location is used only after you tap the button. "}Add your building, floor, or a nearby landmark. The shop receives the pin with your order.</p>
              </div>
            )}
            <div>
              <label className="block text-sm font-medium text-foreground mb-1">Order Notes</label>
              <textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} rows={2}
                className="w-full px-4 py-3 rounded-xl bg-background border border-border text-foreground focus:outline-none focus:ring-2 focus:ring-primary/30 resize-none transition-shadow" placeholder="Any special instructions..." />
            </div>
          </div>

          {/* Payment */}
          <div className="waffle-card-elevated space-y-4">
            <h2 className="font-semibold text-foreground text-lg">Payment Method</h2>
            <div className="flex items-center gap-3 p-4 rounded-xl border-2 border-primary bg-primary/10">
              <Banknote className="w-6 h-6 text-primary" />
              <div>
                <p className="font-semibold text-primary text-sm">Cash On Delivery / Pay at Store</p>
                <p className="text-xs text-muted-foreground mt-0.5">Pay with Cash or UPI directly upon receiving your order.</p>
              </div>
            </div>
          </div>

          {/* Summary */}
          <div className="waffle-card-elevated space-y-3">
            <h2 className="font-semibold text-foreground text-lg">Order Summary</h2>
            <div className="flex justify-between text-sm text-muted-foreground"><span>Order Type</span><span className="font-medium text-foreground">{orderType}</span></div>
            <div className="flex justify-between text-muted-foreground"><span>Subtotal ({items.length} items)</span><span>₹{subtotal}</span></div>
            <div className="flex justify-between text-muted-foreground">
              <span>Delivery Fee</span>
              {orderType === "Delivery" ? <span>₹{deliveryFee}</span> : <span className="text-green-600 font-medium">FREE</span>}
            </div>
            <div className="section-divider" />
            <div className="flex justify-between text-lg font-bold text-foreground pt-1"><span>Total</span><span>₹{total}</span></div>
          </div>

          <button type="submit" disabled={isProcessing || !shopOpen}
            className="w-full py-4 rounded-2xl waffle-gradient-warm text-primary-foreground font-semibold text-lg hover:opacity-95 transition-all disabled:opacity-60 flex items-center justify-center gap-2 glow-accent hover:scale-[1.01]">
            {!shopOpen ? "🕐 Shop is Closed" : isProcessing ? (<><Loader2 className="w-5 h-5 animate-spin" />Processing...</>) : "Place Order"}
          </button>
        </form>
      </div>
    </div>
  );
};

export default CheckoutPage;
