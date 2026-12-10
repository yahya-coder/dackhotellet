import { createClient } from "jsr:@supabase/supabase-js@2";

// Mejlar den som godkänner konton när någon skapat ett konto.
// Anropas av databas-triggern on_new_user (verify_jwt = false). Tar bara emot ett user_id och
// skickar bara för konton som fortfarande väntar och inte redan aviserats – kan alltså inte missbrukas för spam.
//
// Secrets (Edge Functions → Secrets):
//   BREVO_API_KEY  – skickar från SENDER_EMAIL (måste vara verifierad avsändare i Brevo)
//   eller RESEND_API_KEY – skickar från onboarding@resend.dev (bara till Resend-kontots egen adress)
//   SENDER_EMAIL   – valfri, standard yahyaalzard1@hotmail.com
//   OWNER_EMAIL    – valfri, standard yahya.alzard@hotmail.com
//   APP_URL        – valfri, standard https://yahya-coder.github.io/dackhotellet/
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

Deno.serve(async (req) => {
  try {
    const { user_id } = await req.json();
    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: a } = await sb.from("approvals").select("*").eq("user_id", user_id).eq("status", "pending").is("notified_at", null).maybeSingle();
    if (!a) return new Response("ok");

    const to = Deno.env.get("OWNER_EMAIL") || "yahya.alzard@hotmail.com";
    const from = Deno.env.get("SENDER_EMAIL") || "yahyaalzard1@hotmail.com";
    const app = (Deno.env.get("APP_URL") || "https://yahya-coder.github.io/dackhotellet/").replace(/\/?$/, "/");
    const link = `${app}#/approve/${a.token}`;
    const subject = `Nytt konto väntar på godkännande: ${a.email}`;
    const html = `<p>Någon har skapat ett konto i Däckhotellet:</p><p><b>${esc(a.email)}</b></p>` +
      `<p><a href="${link}">Öppna och godkänn</a></p>` +
      `<p>Känner du inte igen kontot behöver du inte göra något. Det kan inte använda appen utan ditt godkännande.</p>`;

    const brevo = Deno.env.get("BREVO_API_KEY"), resend = Deno.env.get("RESEND_API_KEY");
    let r: Response;
    if (brevo) {
      r = await fetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: { "api-key": brevo, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ sender: { name: "Däckhotellet", email: from }, to: [{ email: to }], subject, htmlContent: html }),
      });
    } else if (resend) {
      r = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${resend}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from: "Däckhotellet <onboarding@resend.dev>", reply_to: from, to: [to], subject, html }),
      });
    } else {
      console.error("notify-signup: ingen BREVO_API_KEY eller RESEND_API_KEY");
      return new Response("missing secrets", { status: 500 });
    }
    if (!r.ok) { console.error("mejl misslyckades", r.status, await r.text()); return new Response("send failed", { status: 502 }); }
    await sb.from("approvals").update({ notified_at: new Date().toISOString() }).eq("user_id", user_id);
    return new Response("sent");
  } catch (e) {
    console.error(String(e));
    return new Response("error", { status: 500 });
  }
});
