import { sendOrderPushNotifications } from "../_shared/orderPush.ts";
import { isAuthorizedStaffOrWorker } from "../_shared/staffAuth.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

interface OrderNotificationPayload {
  fcm_token?: string;
  order_id: string;
  customer_name?: string;
  phone?: string;
  order_type?: string;
  total?: number;
  items_count?: number;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405, headers: corsHeaders });
  }
  if (!await isAuthorizedStaffOrWorker(req)) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json", ...corsHeaders },
    });
  }

  try {
    const payload: OrderNotificationPayload = await req.json();
    if (!payload.order_id) {
      return new Response(
        JSON.stringify({ error: "Missing required field: order_id" }),
        { status: 400, headers: { "Content-Type": "application/json", ...corsHeaders } },
      );
    }

    const test = payload.order_id === "DEVICE_TEST";
    if (test) {
      if (!payload.fcm_token?.trim()) return new Response("Missing device", { status: 400 });
      await new Promise((resolve) => setTimeout(resolve, 12000));
    }
    const result = await sendOrderPushNotifications({
      orderId: payload.order_id,
      title: test ? "Waffle Da notification test" : undefined,
      body: test ? "Firebase delivered this test. No order was placed." : undefined,
      customerName: payload.customer_name || "Customer",
      phone: payload.phone || "",
      orderType: payload.order_type || "Order",
      total: Number(payload.total ?? 0),
      itemsCount: Number(payload.items_count ?? 1),
      fcmToken: payload.fcm_token,
    });

    return new Response(JSON.stringify({ success: result.sent > 0, ...result, order_id: payload.order_id }), {
      status: 200,
      headers: { "Content-Type": "application/json", ...corsHeaders },
    });
  } catch (error) {
    console.error("Error sending notification:", error);
    return new Response(
      JSON.stringify({ error: "Failed to send notification" }),
      { status: 500, headers: { "Content-Type": "application/json", ...corsHeaders } },
    );
  }
});
