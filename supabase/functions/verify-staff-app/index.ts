import { createClient } from "npm:@supabase/supabase-js@2.98.0";
import { verifyChain } from "./attestation.ts";

Deno.serve(async (request) => {
  const deny = () => Response.json({ verified: false }, { status: 403 });
  if (request.method !== "POST") return deny();
  let stage = "authentication";
  try {
    const token = request.headers.get("authorization")?.match(/^Bearer (\S+)$/i)
      ?.[1];
    if (!token) return deny();
    const client = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
    const { data, error } = await client.auth.getUser(token);
    if (error || !data.user) return deny();
    const sid = JSON.parse(
      atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")),
    ).session_id;
    if (!sid) return deny();
    const raw = await request.text();
    if (raw.length > 100000) return deny();
    const { challenge, certificates } = JSON.parse(raw);
    if (typeof challenge !== "string" || challenge.length !== 36) return deny();
    const pending = () => client.from("staff_app_sessions");
    const match = { session_id: sid, staff_id: data.user.id, challenge };
    const cutoff = () => new Date(Date.now() - 120000).toISOString();
    const row = await pending().select("session_id").match(match).is(
      "verified_at",
      null,
    ).gt("issued_at", cutoff()).maybeSingle();
    if (!row.data) return deny();
    stage = "android-attestation";
    await verifyChain(certificates, challenge);
    stage = "session-verification";
    const saved = await pending().update({
      verified_at: new Date().toISOString(),
    }).match(match)
      .is("verified_at", null).gt("issued_at", cutoff()).select("session_id")
      .maybeSingle();
    if (!saved.data) return deny();
    return Response.json({ verified: true });
  } catch (error) {
    console.error("staff_app_verification_denied", {
      stage,
      reason: error instanceof Error ? error.message : "unknown-error",
    });
    return deny();
  }
});
