import { sendQueuedWhatsAppAlerts } from "../_shared/orderWhatsApp.ts";

Deno.serve(async (request) => {
  const workerToken = Deno.env.get("ORDER_NOTIFICATION_WORKER_TOKEN");
  if (!workerToken || request.headers.get("authorization") !== `Bearer ${workerToken}`) {
    return new Response(null, { status: 401 });
  }
  if (request.method !== "POST") return new Response(null, { status: 405 });

  try {
    return Response.json(await sendQueuedWhatsAppAlerts());
  } catch {
    console.error("Could not process the WhatsApp alert queue.");
    return Response.json({ message: "Could not process the alert queue." }, { status: 500 });
  }
});
