import { createClient } from "npm:@supabase/supabase-js@2.98.0";

type Alert = { order_id: string; order_type: string; total: number; attempts: number };

type OrderItem = {
  quantity?: number;
  selectedPrice?: number;
  selectedPriceLabel?: string;
  selectedAddOns?: Array<{ name?: string; price?: number }>;
  menuItem?: { name?: string; price?: number };
  name?: string;
  price?: number;
};

type OrderDetails = {
  id: string;
  customer_name: string;
  phone: string;
  address: string;
  notes: string;
  order_type: string;
  items: OrderItem[];
  subtotal: number;
  delivery_fee: number;
  total: number;
};

function formatOrderItems(items: OrderItem[] | undefined): string {
  if (!Array.isArray(items) || items.length === 0) return "• See Waffle Da Admin for items";
  return items
    .map((item) => {
      const qty = Number(item.quantity ?? 1);
      const baseName = item.menuItem?.name || item.name || "Item";
      const size = item.selectedPriceLabel ? ` (${item.selectedPriceLabel})` : "";
      const addOnNames = Array.isArray(item.selectedAddOns) && item.selectedAddOns.length > 0
        ? ` + ${item.selectedAddOns.map((a) => a.name).filter(Boolean).join(", ")}`
        : "";
      const unitPrice = Number(item.selectedPrice ?? item.menuItem?.price ?? item.price ?? 0) +
        (Array.isArray(item.selectedAddOns)
          ? item.selectedAddOns.reduce((sum, a) => sum + Number(a.price ?? 0), 0)
          : 0);
      return `• ${qty}x ${baseName}${size}${addOnNames} — ₹${Math.round(unitPrice * qty)}`;
    })
    .join("\n");
}

function buildWhatsAppMessage(alert: Alert, order?: OrderDetails): string {
  if (!order) {
    return `🧇 *New ${alert.order_type} Order - Waffle Da*\n📋 *Order:* ${alert.order_id}\n💰 *Total:* ₹${alert.total}`;
  }

  const lines = [
    "🧇 *New Order - Waffle Da!*",
    "",
    `📋 *Order ID:* ${order.id}`,
    `👤 *Customer:* ${order.customer_name}`,
    `📞 *Phone:* ${order.phone}`,
    `🛒 *Type:* ${order.order_type}`,
  ];

  if (order.order_type === "Delivery" && order.address) {
    lines.push(`📍 *Address:* ${order.address}`);
  }
  if (order.notes) {
    lines.push(`📝 *Notes:* ${order.notes}`);
  }

  lines.push("", "*Items:*", formatOrderItems(order.items), "", `💰 *Total: ₹${order.total}*`);
  return lines.join("\n");
}

async function sendViaMetaCloud(message: string) {
  const accessToken = Deno.env.get("WHATSAPP_CLOUD_ACCESS_TOKEN");
  const phoneNumberId = Deno.env.get("WHATSAPP_PHONE_NUMBER_ID");
  const recipientPhone = Deno.env.get("WHATSAPP_ADMIN_PHONE");
  if (!accessToken || !phoneNumberId || !recipientPhone) return false;

  const response = await fetch(`https://graph.facebook.com/v21.0/${phoneNumberId}/messages`, {
    method: "POST",
    signal: AbortSignal.timeout(8_000),
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      messaging_product: "whatsapp",
      to: recipientPhone.replace(/\D/g, ""),
      type: "text",
      text: { body: message },
    }),
  });
  await response.body?.cancel();
  if (!response.ok) throw new Error(`WhatsApp Cloud API status ${response.status}`);
  return true;
}

async function sendViaWebhook(webhook: URL, alert: Alert, order: OrderDetails | undefined, message: string) {
  const request: RequestInit = { signal: AbortSignal.timeout(8_000), redirect: "error" };
  const url = new URL(webhook);
  if (url.hostname === "api.callmebot.com") {
    url.searchParams.set("text", message);
  } else {
    const token = Deno.env.get("ORDER_WHATSAPP_WEBHOOK_BEARER_TOKEN");
    request.method = "POST";
    request.headers = {
      "Content-Type": "application/json",
      "Idempotency-Key": alert.order_id,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };
    request.body = JSON.stringify({
      message,
      orderId: alert.order_id,
      customerName: order?.customer_name ?? "",
      customerPhone: order?.phone ?? "",
      orderType: alert.order_type,
      address: order?.address ?? "",
      notes: order?.notes ?? "",
      items: order?.items ?? [],
      total: alert.total,
    });
  }
  const response = await fetch(url, request);
  await response.body?.cancel();
  if (!response.ok) throw new Error(`WhatsApp provider status ${response.status}`);
}

export async function sendQueuedWhatsAppAlerts(orderId?: string) {
  const hasCloudConfig = Boolean(
    Deno.env.get("WHATSAPP_CLOUD_ACCESS_TOKEN") &&
      Deno.env.get("WHATSAPP_PHONE_NUMBER_ID") &&
      Deno.env.get("WHATSAPP_ADMIN_PHONE"),
  );
  const webhookSetting = Deno.env.get("ORDER_WHATSAPP_WEBHOOK_URL");
  if (!hasCloudConfig && !webhookSetting) return { configured: false, sent: 0 };

  let webhook: URL | null = null;
  if (webhookSetting) {
    webhook = new URL(webhookSetting);
    if (webhook.protocol !== "https:") throw new Error("The WhatsApp webhook must use HTTPS");
  }

  const client = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await client.rpc("claim_order_whatsapp_alerts", {
    wanted_order_id: orderId ?? null,
  });
  if (error) throw new Error("Could not claim WhatsApp alerts");

  const alerts = (data as Alert[]) ?? [];
  if (alerts.length === 0) return { configured: true, sent: 0 };

  const orderIds = alerts.map((a) => a.order_id);
  const { data: orderRows } = await client
    .from("orders")
    .select("id, customer_name, phone, address, notes, order_type, items, subtotal, delivery_fee, total")
    .in("id", orderIds);
  const ordersById = new Map<string, OrderDetails>(
    ((orderRows as OrderDetails[]) ?? []).map((row) => [row.id, row]),
  );

  let sent = 0;
  await Promise.all(alerts.map(async (alert) => {
    const order = ordersById.get(alert.order_id);
    const message = buildWhatsAppMessage(alert, order);

    try {
      const deliveredCloud = hasCloudConfig ? await sendViaMetaCloud(message) : false;
      if (!deliveredCloud && webhook) {
        await sendViaWebhook(webhook, alert, order, message);
      }
    } catch {
      console.error("WhatsApp order alert delivery failed; retry scheduled.", alert.order_id);
      return;
    }

    const { error: updateError } = await client.from("order_whatsapp_alerts")
      .update({ sent_at: new Date().toISOString() })
      .eq("order_id", alert.order_id)
      .eq("attempts", alert.attempts);
    if (updateError) throw new Error("Could not mark the WhatsApp alert sent");
    sent++;
  }));
  return { configured: true, sent };
}
