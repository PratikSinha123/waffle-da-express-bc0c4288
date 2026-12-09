import React, { createContext, useContext, useState, useEffect } from "react";
import { CartItem } from "./CartContext";
import { supabase } from "@/integrations/supabase/client";

export type OrderStatus = "Order Received" | "Preparing" | "Out for Delivery" | "Delivered" | "Can't be Delivered";
export type OrderType = "Delivery" | "Pickup" | "Dine-in";

export interface Order {
  id: string;
  items: CartItem[];
  customerName: string;
  phone: string;
  address: string;
  notes: string;
  paymentMethod: "Cashfree" | "Cash On Delivery";
  orderType: OrderType;
  status: OrderStatus;
  subtotal: number;
  deliveryFee: number;
  total: number;
  createdAt: string;
  seen?: boolean;
  deliveredAt?: string | null;
}

export interface Offer {
  id: string;
  title: string;
  description: string;
  discountPercent?: number;
  discountFlat?: number;
  code: string;
  isActive: boolean;
  validUntil: string;
}

interface OrderContextType {
  orders: Order[];
  updateOrderStatus: (id: string, status: OrderStatus) => void;
  deleteOrder: (id: string) => void;
  unseenCount: number;
  markAllSeen: () => void;
  offers: Offer[];
  addOffer: (offer: Omit<Offer, "id">) => void;
  updateOffer: (id: string, updates: Partial<Offer>) => void;
  deleteOffer: (id: string) => void;
  loading: boolean;
}

const OrderContext = createContext<OrderContextType | undefined>(undefined);

// Helper: DB row → Order
const rowToOrder = (row: any): Order => ({
  id: row.id,
  items: row.items || [],
  customerName: row.customer_name,
  phone: row.phone,
  address: row.address || "",
  notes: row.notes || "",
  paymentMethod: row.payment_method,
  orderType: row.order_type,
  status: row.status,
  subtotal: Number(row.subtotal),
  deliveryFee: Number(row.delivery_fee),
  total: Number(row.total),
  createdAt: row.created_at,
  seen: row.seen ?? false,
  deliveredAt: row.delivered_at ?? null,
});

// Helper: DB row → Offer
const rowToOffer = (row: any): Offer => ({
  id: row.id,
  title: row.title,
  description: row.description || "",
  discountPercent: row.discount_percent ? Number(row.discount_percent) : undefined,
  discountFlat: row.discount_flat ? Number(row.discount_flat) : undefined,
  code: row.code,
  isActive: row.is_active,
  validUntil: row.valid_until || "",
});

export const OrderProvider: React.FC<{ children: React.ReactNode; staffMode?: boolean }> = ({ children, staffMode = false }) => {
  const [orders, setOrders] = useState<Order[]>([]);
  const [offers, setOffers] = useState<Offer[]>([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    const load = async () => {
      const { data } = await supabase.from("offers").select("*").order("created_at", { ascending: false });
      if (!active) return;
      if (data) setOffers(data.map(rowToOffer));
      if (!staffMode) setLoading(false);
    };
    void load();
    return () => { active = false; };
  }, [staffMode]);

  // Realtime subscription for orders + aggressive polling fallback
  useEffect(() => {
    if (!staffMode) return;

    let isActive = true;
    const POLL_INTERVAL = 1500; // 1.5s for near-instant updates
    let timeoutId: ReturnType<typeof setTimeout>;

    const channel = supabase
      .channel("orders-realtime")
      .on("postgres_changes", { event: "*", schema: "public", table: "orders" }, (payload) => {
        if (payload.eventType === "INSERT") {
          const newOrder = rowToOrder(payload.new);
          setOrders((prev) => {
            if (prev.find((o) => o.id === newOrder.id)) return prev;
            return [newOrder, ...prev];
          });
        } else if (payload.eventType === "UPDATE") {
          const updated = rowToOrder(payload.new);
          setOrders((prev) => prev.map((o) => (o.id === updated.id ? updated : o)));
        } else if (payload.eventType === "DELETE") {
          const deletedId = (payload.old as any).id;
          setOrders((prev) => prev.filter((o) => o.id !== deletedId));
        }
      })
      .subscribe((status, err) => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          console.error('Realtime orders channel error:', status, err);
        }
      });

    // Aggressive polling fallback
    const poll = async () => {
      if (!isActive) return;
      try {
        const { data } = await supabase
          .from("orders")
          .select("*")
          .order("created_at", { ascending: false });
        if (data && isActive) {
          setOrders((prev) => {
            const newOrders = data.map(rowToOrder);
            const prevKey = prev.map(o => o.id + o.status + o.seen).join("|");
            const newKey = newOrders.map(o => o.id + o.status + o.seen).join("|");
            if (prevKey !== newKey) return newOrders;
            return prev;
          });
        }
      } catch (e) {
        console.error("Orders polling error:", e);
      }
      if (isActive) {
        setLoading(false);
        timeoutId = setTimeout(poll, POLL_INTERVAL);
      }
    };

    void poll();

    return () => {
      isActive = false;
      clearTimeout(timeoutId);
      supabase.removeChannel(channel);
    };
  }, [staffMode]);

  // Realtime subscription for offers
  useEffect(() => {
    const channel = supabase
      .channel(staffMode ? "staff-offers-realtime" : "storefront-offers-realtime")
      .on("postgres_changes", { event: "*", schema: "public", table: "offers" }, (payload) => {
        if (payload.eventType === "INSERT") {
          const newOffer = rowToOffer(payload.new);
          setOffers((prev) => {
            if (prev.find((o) => o.id === newOffer.id)) return prev;
            return [newOffer, ...prev];
          });
        } else if (payload.eventType === "UPDATE") {
          const updated = rowToOffer(payload.new);
          setOffers((prev) => prev.map((o) => (o.id === updated.id ? updated : o)));
        } else if (payload.eventType === "DELETE") {
          const deletedId = (payload.old as any).id;
          setOffers((prev) => prev.filter((o) => o.id !== deletedId));
        }
      })
      .subscribe();

    return () => { supabase.removeChannel(channel); };
  }, [staffMode]);

  const updateOrderStatus = (id: string, status: OrderStatus) => {
    const deliveredAt = status === "Delivered" ? new Date().toISOString() : undefined;
    // Optimistic
    setOrders((prev) => prev.map((o) => (o.id === id ? { ...o, status, ...(deliveredAt ? { deliveredAt } : {}) } : o)));
    const updateData: any = { status };
    if (deliveredAt) updateData.delivered_at = deliveredAt;
    supabase.from("orders").update(updateData).eq("id", id).then(({ error }) => {
      if (error) console.error("Failed to update order status:", error);
    });
  };

  const deleteOrder = async (id: string) => {
    const { error } = await supabase.from("orders").delete().eq("id", id);
    if (error) {
      console.error("Failed to archive order:", error.message);
      return;
    }
    setOrders((prev) => prev.filter((order) => order.id !== id));
  };

  const unseenCount = orders.filter((o) => !o.seen).length;

  const markAllSeen = () => {
    setOrders((prev) => prev.map((o) => ({ ...o, seen: true })));
    // Update all unseen orders in DB
    const unseenIds = orders.filter((o) => !o.seen).map((o) => o.id);
    if (unseenIds.length > 0) {
      supabase.from("orders").update({ seen: true } as any).in("id", unseenIds).then(({ error }) => {
        if (error) console.error("Failed to mark orders as seen:", error);
      });
    }
  };

  // Offers
  const addOffer = (offerData: Omit<Offer, "id">) => {
    const id = `offer-${Date.now()}`;
    const newOffer: Offer = { ...offerData, id };
    setOffers((prev) => [newOffer, ...prev]);

    supabase.from("offers").insert({
      id,
      title: offerData.title,
      description: offerData.description,
      discount_percent: offerData.discountPercent ?? null,
      discount_flat: offerData.discountFlat ?? null,
      code: offerData.code,
      is_active: offerData.isActive,
      valid_until: offerData.validUntil,
    } as any).then(({ error }) => {
      if (error) console.error("Failed to insert offer:", error);
    });
  };

  const updateOffer = (id: string, updates: Partial<Offer>) => {
    setOffers((prev) => prev.map((o) => (o.id === id ? { ...o, ...updates } : o)));

    const dbUpdates: any = {};
    if (updates.title !== undefined) dbUpdates.title = updates.title;
    if (updates.description !== undefined) dbUpdates.description = updates.description;
    if (updates.discountPercent !== undefined) dbUpdates.discount_percent = updates.discountPercent;
    if (updates.discountFlat !== undefined) dbUpdates.discount_flat = updates.discountFlat;
    if (updates.code !== undefined) dbUpdates.code = updates.code;
    if (updates.isActive !== undefined) dbUpdates.is_active = updates.isActive;
    if (updates.validUntil !== undefined) dbUpdates.valid_until = updates.validUntil;

    supabase.from("offers").update(dbUpdates).eq("id", id).then(({ error }) => {
      if (error) console.error("Failed to update offer:", error);
    });
  };

  const deleteOffer = (id: string) => {
    setOffers((prev) => prev.filter((o) => o.id !== id));
    supabase.from("offers").delete().eq("id", id).then(({ error }) => {
      if (error) console.error("Failed to delete offer:", error);
    });
  };

  return (
    <OrderContext.Provider value={{ orders, updateOrderStatus, deleteOrder, unseenCount, markAllSeen, offers, addOffer, updateOffer, deleteOffer, loading }}>
      {children}
    </OrderContext.Provider>
  );
};

export const useOrders = () => {
  const context = useContext(OrderContext);
  if (!context) throw new Error("useOrders must be used within OrderProvider");
  return context;
};
