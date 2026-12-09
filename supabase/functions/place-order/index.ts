import { createClient } from "npm:@supabase/supabase-js@2.98.0";
import { z } from "npm:zod@3.25.76";
import { addOns20, addOns30, defaultMenuItems } from "../_shared/menuData.ts";
import type { MenuItem } from "../_shared/menuData.ts";
import { sendOrderPushNotifications } from "../_shared/orderPush.ts";
import { sendQueuedWhatsAppAlerts } from "../_shared/orderWhatsApp.ts";

const headers = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
  "Cache-Control": "no-store",
};

const Item = z.object({
  menuItemId: z.string().min(1).max(120),
  quantity: z.number().int().min(1).max(99),
  size: z.enum(["regular", "large"]),
  addOnIds: z.array(z.string().max(48)).max(12),
  stall: z.boolean(),
});
const Checkout = z.object({
  token: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i),
  customerName: z.string().trim().min(1).max(150),
  phone: z.string().trim().max(35).regex(/^\+?[0-9 ()-]+$/)
    .refine((phone) => /^\d{7,15}$/.test(phone.replace(/\D/g, ""))),
  address: z.string().trim().max(600),
  notes: z.string().trim().max(1000),
  orderType: z.enum(["Delivery", "Pickup", "Dine-in"]),
  expectedTotal: z.number().finite().nonnegative(),
  items: z.array(Item).min(1).max(60),
}).refine((order) => order.orderType !== "Delivery" || order.address.length > 0);

type StallItem = { id: string; stallPrice?: number; stallPrice2?: number };

const addOns = new Map([...addOns20, ...addOns30].map((item) => [item.id, item]));
const addOnCategories = new Set(["Waffles", "Waffle Cakes", "Sweet Dish"]);

function toPaise(amount: number) {
  const paise = Math.round(amount * 100);
  if (!Number.isSafeInteger(paise) || paise < 0 || Math.abs(paise - amount * 100) > 0.001) {
    throw new Error("Invalid price");
  }
  return paise;
}

function stallIsOpen(settings: Map<string, string>) {
  const start = Date.parse(`${settings.get("stall_start_date")}T${settings.get("stall_start_time") || "00:00"}:00+05:30`);
  const end = Date.parse(`${settings.get("stall_end_date")}T${settings.get("stall_end_time") || "23:59"}:59+05:30`);
  return Date.now() >= start && Date.now() <= end;
}

function priceItem(
  line: z.infer<typeof Item>,
  menuItem: MenuItem | undefined,
  stallItem: StallItem | undefined,
) {
  if (!menuItem || menuItem.available === false || (line.stall && !stallItem)) {
    throw new Error("Unavailable item");
  }

  const primaryPrice = stallItem?.stallPrice || menuItem.price;
  const secondaryPrice = stallItem?.stallPrice2 || menuItem.price2;
  const selectedPrice = line.size === "large" ? secondaryPrice : primaryPrice;
  if (selectedPrice === undefined) throw new Error("Unavailable size");

  const selectedAddOns = [...new Set(line.addOnIds)].map((id) => {
    const addOn = addOns.get(id);
    if (!addOn || !addOnCategories.has(menuItem.category)) throw new Error("Unavailable add-on");
    return addOn;
  });
  const unitPaise = toPaise(selectedPrice) + selectedAddOns.reduce((total, addOn) => total + toPaise(addOn.price), 0);

  return {
    item: {
      id: crypto.randomUUID(),
      menuItem,
      quantity: line.quantity,
      selectedPrice,
      selectedPriceLabel: line.size === "large" ? menuItem.priceLabel2 : menuItem.priceLabel,
      selectedAddOns,
      isStallItem: line.stall,
    },
    subtotalPaise: unitPaise * line.quantity,
  };
}

Deno.serve(async (request) => {
  const respond = (body: Record<string, unknown>, status = 200) => Response.json(body, { status, headers });
  if (request.method === "OPTIONS") return new Response(null, { headers });
  if (request.method !== "POST") return respond({ message: "Use POST to submit an order." }, 405);

  try {
    const content = await request.text();
    if (content.length > 32_768) return respond({ message: "The order is too large." }, 413);
    const order = Checkout.safeParse(JSON.parse(content || "null"));
    if (!order.success) return respond({ message: "Check your name, phone number, delivery address, and items." }, 400);
    const input = order.data;

    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const notify = (id: string, pushPayload?: Parameters<typeof sendOrderPushNotifications>[0]) => {
      const tasks: Promise<unknown>[] = [
        sendQueuedWhatsAppAlerts(id).catch(() => console.error("Order alert remains queued.")),
      ];
      if (pushPayload) {
        tasks.push(
          sendOrderPushNotifications(pushPayload).catch(() => console.error("Order push notification failed.")),
        );
      }
      const delivery = Promise.allSettled(tasks);
      const runtime = (globalThis as typeof globalThis & { EdgeRuntime?: { waitUntil(task: Promise<unknown>): void } }).EdgeRuntime;
      if (runtime) runtime.waitUntil(delivery);
      return respond({ orderId: id });
    };
    const [activeOrder, archivedOrder] = await Promise.all([
      supabase.from("orders").select("id").eq("tracking_token", input.token).maybeSingle(),
      supabase.from("deleted_orders").select("id").eq("tracking_token", input.token).maybeSingle(),
    ]);
    if (activeOrder.error || archivedOrder.error) throw new Error("Could not check earlier submission");
    const savedId = activeOrder.data?.id ?? archivedOrder.data?.id;
    if (savedId) return notify(savedId);

    const [menuResult, settingsResult] = await Promise.all([
      supabase.from("menu_items").select("*"),
      supabase.from("settings").select("key,value").in("key", [
        "shop_open", "shop_status", "delivery_fee", "stall_items_config",
        "stall_start_date", "stall_start_time", "stall_end_date", "stall_end_time",
      ]),
    ]);
    if (menuResult.error || settingsResult.error) throw new Error("Could not load store catalog");

    const settings = new Map<string, string>(settingsResult.data.map(({ key, value }) => [key, value]));
    if (settings.get("shop_open") !== "true" || settings.get("shop_status") === "closed") {
      return respond({ message: "The shop is closed for online orders." }, 409);
    }

    const hasStallItems = input.items.some((item) => item.stall);
    if (hasStallItems && (input.orderType !== "Pickup" || !stallIsOpen(settings))) {
      return respond({ message: "Pop-up stall items are available for pickup during stall hours." }, 409);
    }

    const catalog: MenuItem[] = menuResult.data.length > 0 ? menuResult.data.map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description,
      price: Number(row.price),
      price2: row.price2 == null ? undefined : Number(row.price2),
      priceLabel: row.price_label ?? undefined,
      priceLabel2: row.price_label2 ?? undefined,
      category: row.category,
      isVeg: row.is_veg,
      available: row.available,
    })) : defaultMenuItems;
    const itemsById = new Map(catalog.map((item) => [item.id, item]));
    const stallItems: StallItem[] = hasStallItems ? JSON.parse(settings.get("stall_items_config") || "[]") : [];
    const stallItemsById = new Map(stallItems.map((item) => [item.id, item]));
    let pricedItems: ReturnType<typeof priceItem>[];
    try {
      pricedItems = input.items.map((item) => priceItem(item, itemsById.get(item.menuItemId),
        item.stall ? stallItemsById.get(item.menuItemId) : undefined));
    } catch {
      return respond({ message: "A selected menu item or add-on is unavailable. Check your cart." }, 409);
    }
    const subtotalPaise = pricedItems.reduce((total, item) => total + item.subtotalPaise, 0);
    const deliveryPaise = input.orderType === "Delivery" ? toPaise(Number(settings.get("delivery_fee") ?? 40)) : 0;
    const totalPaise = subtotalPaise + deliveryPaise;
    if (Math.round(input.expectedTotal * 100) !== totalPaise) {
      return respond({ message: "The price changed. Refresh the menu and review your cart before ordering." }, 409);
    }

    const { data: id, error } = await supabase.rpc("save_customer_order", {
      order_data: {
        id: `WD-${crypto.randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase()}`,
        tracking_token: input.token,
        items: pricedItems.map(({ item }) => item),
        customer_name: input.customerName,
        phone: input.phone,
        address: input.orderType === "Delivery" ? input.address : "",
        notes: input.notes,
        order_type: input.orderType,
        subtotal: subtotalPaise / 100,
        delivery_fee: deliveryPaise / 100,
        total: totalPaise / 100,
      },
    });
    if (error || typeof id !== "string") throw new Error("Could not save order");
    const itemsSummary = pricedItems
      .map(({ item }) => `${item.quantity}x ${item.menuItem.name}`)
      .join(", ");
    return notify(id, {
      orderId: id,
      customerName: input.customerName,
      phone: input.phone,
      orderType: input.orderType,
      total: totalPaise / 100,
      itemsCount: pricedItems.reduce((sum, { item }) => sum + item.quantity, 0),
      itemsSummary,
    });
  } catch (error) {
    if (error instanceof SyntaxError) return respond({ message: "The order could not be read." }, 400);
    console.error("Order checkout failed.");
    return respond({ message: "Could not confirm your order. Please try again." }, 500);
  }
});
