import { createClient } from "jsr:@supabase/supabase-js@2";

// Anropas från godkänn-sidan i appen (#/approve/<token>). Token i mejlet är hemlig.
// Deploy med verify_jwt = false (länken öppnas utan inloggning).
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "content-type, authorization, apikey, x-client-info" };
const json = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  try {
    const { t, action } = await req.json();
    if (typeof t !== "string" || t.length < 32) return json({ error: "Ogiltig länk" }, 400);
    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: a } = await sb.from("approvals").select("user_id,email,status").eq("token", t).maybeSingle();
    if (!a) return json({ error: "Länken är ogiltig" }, 404);
    if (action === "approve" && a.status === "pending") {
      await sb.from("approvals").update({ status: "approved", approved_at: new Date().toISOString() }).eq("user_id", a.user_id);
      return json({ email: a.email, status: "approved" });
    }
    return json({ email: a.email, status: a.status });
  } catch (e) {
    console.error(String(e));
    return json({ error: "Något gick fel" }, 500);
  }
});
