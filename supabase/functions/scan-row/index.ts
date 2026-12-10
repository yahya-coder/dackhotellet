// Supabase Edge Function: läser regnummer + lappfärg från bildrutor ur en video av en lagerrad.
// Bildrutorna är i ordning längs raden. Svar: { items: [{ reg, color, confidence, note }] } i den ordning däcken står.
// Secrets: supabase secrets set AI_GATEWAY_API_KEY=...
import { createClient } from "jsr:@supabase/supabase-js@2";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    // Bara inloggade, godkända medlemmar i en verkstad får använda AI:n (skyddar mot missbruk/kostnad)
    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
    const { data: member } = await sb.from("shop_members").select("user_id").limit(1).maybeSingle();
    if (!member) return new Response(JSON.stringify({ error: "forbidden" }), { status: 403, headers: { ...cors, "Content-Type": "application/json" } });
    const { frames, palette } = await req.json();
    if (!Array.isArray(frames) || !frames.length || frames.length > 12 || !frames.every((f) => typeof f === "string" && f.startsWith("data:image/") && f.length < 1_500_000)) throw new Error("bad frames");
    const colors: string[] = Array.isArray(palette) ? palette.map(String).slice(0, 12) : [];

    const res = await fetch("https://ai-gateway.vercel.sh/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${Deno.env.get("AI_GATEWAY_API_KEY")}` },
      body: JSON.stringify({
        model: "google/gemini-2.5-flash",
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content:
              `Bilderna är bildrutor i tidsordning från en video som går längs en hylla med däckset. Varje däckset har en lapp med ett svenskt registreringsnummer och lappen har en färg som visar vilken säsong den sattes dit. ` +
              `Lista varje UNIKT däckset i den ordning de står längs raden (samma set som syns i flera bildrutor räknas en gång). ` +
              (colors.length ? `Färgen ska vara exakt ett av: ${colors.join(", ")}. ` : `Sätt color till "". `) +
              `Svara ENDAST med JSON: {"items":[{"reg":"ABC123","color":"Grön","confidence":0.0-1.0,"note":""}]}. ` +
              `reg i versaler utan mellanslag. Är regnumret eller färgen oläslig eller du gissar: sätt reg eller color till "" och confidence under 0.5 och skriv varför i note. Hitta aldrig på.`,
          },
          { role: "user", content: [{ type: "text", text: "Vilka däckset syns, i ordning längs raden?" }, ...frames.map((f: string) => ({ type: "image_url", image_url: { url: f } }))] },
        ],
      }),
    });
    if (!res.ok) { console.error("gateway", res.status); throw new Error("gateway"); }
    const json = await res.json();
    const parsed = JSON.parse(json.choices[0].message.content);
    const items = (parsed.items ?? []).map((i: Record<string, unknown>) => ({
      reg: String(i.reg ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 7),
      color: colors.find((c) => c.toLowerCase() === String(i.color ?? "").toLowerCase()) ?? "",
      confidence: Math.max(0, Math.min(1, Number(i.confidence) || 0)),
      note: String(i.note ?? "").slice(0, 120),
    }));
    return new Response(JSON.stringify({ items }), { headers: { ...cors, "Content-Type": "application/json" } });
  } catch (e) {
    console.error(String(e));
    return new Response(JSON.stringify({ error: "Kunde inte läsa bilderna" }), { status: 500, headers: { ...cors, "Content-Type": "application/json" } });
  }
});
