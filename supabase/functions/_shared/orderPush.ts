import { createClient } from "npm:@supabase/supabase-js@2.98.0";

export type OrderPushPayload = {
  orderId: string;
  customerName: string;
  phone: string;
  orderType: string;
  total: number;
  itemsCount: number;
  itemsSummary?: string;
  title?: string;
  body?: string;
  fcmToken?: string;
};

type ServiceAccount = {
  project_id: string;
  client_email: string;
  private_key: string;
};

function base64UrlEncode(data: Uint8Array | string): string {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function pemToDer(pem: string): ArrayBuffer {
  const cleaned = pem
    .replace(/\\n/g, "\n")
    .replace("-----BEGIN PRIVATE KEY-----", "")
    .replace("-----END PRIVATE KEY-----", "")
    .replace(/\s+/g, "");
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

async function getFirebaseAccessToken(sa: ServiceAccount): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claimSet = base64UrlEncode(JSON.stringify({
    iss: sa.client_email,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  }));

  const unsignedJwt = `${header}.${claimSet}`;
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToDer(sa.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    new TextEncoder().encode(unsignedJwt),
  );
  const assertion = `${unsignedJwt}.${base64UrlEncode(new Uint8Array(signature))}`;

  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    signal: AbortSignal.timeout(8_000),
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  const tokenJson = await tokenRes.json();
  if (!tokenRes.ok || !tokenJson.access_token) {
    throw new Error(`Google OAuth token exchange failed: ${tokenRes.status}`);
  }
  return tokenJson.access_token as string;
}

function buildFcmMessage(target: { token: string } | { topic: string }, payload: OrderPushPayload) {
  const title = payload.title || "🧇 NEW ORDER RECEIVED!";
  const body = payload.body ||
    `Order #${payload.orderId} • ${payload.customerName} (${payload.phone}) • ₹${payload.total} • ${payload.orderType}`;

  return {
    message: {
      ...target,
      notification: { title, body },
      data: {
        title,
        body,
        order_id: payload.orderId,
        orderId: payload.orderId,
        customer_name: payload.customerName,
        phone: payload.phone,
        order_type: payload.orderType,
        total: String(payload.total),
        items_count: String(payload.itemsCount),
        items_summary: payload.itemsSummary || "",
        click_action: "FLUTTER_NOTIFICATION_CLICK",
        timestamp: new Date().toISOString(),
      },
      android: {
        priority: "HIGH",
        ttl: "3600s",
        direct_boot_ok: true,
        notification: {
          channel_id: "waffle_loud_order_alarm_v4",
          sound: "order_chime",
          default_sound: false,
          notification_priority: "PRIORITY_MAX",
          visibility: "PUBLIC",
          ticker: "🧇 NEW ORDER!",
          click_action: "FLUTTER_NOTIFICATION_CLICK",
          tag: payload.orderId,
          color: "#f59e0b",
        },
      },
      apns: {
        headers: {
          "apns-priority": "10",
          "apns-push-type": "alert",
        },
        payload: {
          aps: {
            alert: { title, body },
            badge: 1,
            sound: { critical: 1, name: "order_chime.wav", volume: 1.0 },
            category: "ORDER_ALERT",
            "mutable-content": 1,
            "interruption-level": "critical",
            "thread-id": "orders",
          },
        },
      },
    },
  };
}

export async function sendOrderPushNotifications(payload: OrderPushPayload) {
  const rawAccount = Deno.env.get("FIREBASE_SERVICE_ACCOUNT");
  if (!rawAccount || rawAccount.trim() === "{}") {
    return { configured: false, sent: 0, failed: 0 };
  }

  const sa = JSON.parse(rawAccount) as ServiceAccount;
  if (!sa.project_id || !sa.client_email || !sa.private_key) {
    return { configured: false, sent: 0, failed: 0 };
  }

  const client = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const tokens = new Set<string>();
  if (payload.fcmToken?.trim()) {
    tokens.add(payload.fcmToken.trim());
  } else {
    const [{ data: subRows }, { data: settingRow }] = await Promise.all([
      client.from("push_subscriptions").select("endpoint, p256dh"),
      client.from("settings").select("value").eq("key", "admin_fcm_token").maybeSingle(),
    ]);

    for (const row of subRows ?? []) {
      const endpoint = String(row.endpoint ?? "");
      if (endpoint.startsWith("fcm:")) {
        tokens.add(endpoint.slice(4));
      } else if (row.p256dh === "fcm_token" || row.p256dh === "fcm") {
        tokens.add(endpoint);
      }
    }
    if (settingRow?.value) {
      tokens.add(String(settingRow.value).trim());
    }
  }

  const accessToken = await getFirebaseAccessToken(sa);
  const fcmUrl = `https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`;
  const targets: Array<{ token: string } | { topic: string }> = tokens.size > 0
    ? [...tokens].filter(Boolean).map((token) => ({ token }))
    : [{ topic: "admin_orders" }];

  let sent = 0;
  let failed = 0;
  const invalidTokens: string[] = [];

  await Promise.all(targets.map(async (target) => {
    const res = await fetch(fcmUrl, {
      method: "POST",
      signal: AbortSignal.timeout(8_000),
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(buildFcmMessage(target, payload)),
    });
    if (res.ok) {
      await res.body?.cancel();
      sent++;
      return;
    }
    const errText = await res.text().catch(() => "");
    failed++;
    console.error("FCM v1 send failed:", res.status, errText);
    if ("token" in target && (res.status === 404 || errText.includes("UNREGISTERED"))) {
      invalidTokens.push(target.token);
    }
  }));

  if (invalidTokens.length > 0) {
    const endpointsToRemove = invalidTokens.flatMap((t) => [t, `fcm:${t}`]);
    await client.from("push_subscriptions").delete().in("endpoint", endpointsToRemove);
  }

  return { configured: true, sent, failed };
}
