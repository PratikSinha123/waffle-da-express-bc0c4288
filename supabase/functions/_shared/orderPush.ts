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

function buildFcmMessage(target: { token: string }, payload: OrderPushPayload) {
  const title = payload.title || "🧇 NEW ORDER RECEIVED!";
  const body = payload.body || "Open the staff dashboard to view this order.";
  return {
    message: {
      ...target,
      notification: { title, body },
      data: {
        title,
        body,
        order_id: payload.orderId,
        orderId: payload.orderId,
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
          visibility: "PRIVATE",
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

  let query = client.from("staff_push_devices").select("token");
  if (payload.fcmToken) query = query.eq("token", payload.fcmToken);
  const { data, error } = await query;
  if (error) throw new Error("Cannot load staff devices");
  const targets = (data ?? []).map(({ token }) => ({ token: String(token) }));
  if (!targets.length) return { configured: true, sent: 0, failed: 0 };

  const accessToken = await getFirebaseAccessToken(sa);
  const fcmUrl = `https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`;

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
    console.error("FCM v1 send failed:", res.status);
    if (errText.includes("UNREGISTERED")) {
      invalidTokens.push(target.token);
    }
  }));

  if (invalidTokens.length > 0) {
    await client.from("staff_push_devices").delete().in("token", invalidTokens);
  }

  return { configured: true, sent, failed };
}
