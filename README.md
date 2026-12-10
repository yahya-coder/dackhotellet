# Däckhotellet

Statisk webbapp (vanilla JS) + Supabase. Utan inställningar körs den i lokalt demoläge.

## Kom igång
1. Skapa ett Supabase-projekt (EU-region) och kör i SQL Editor:
   - `supabase/schema.sql` – tabeller, RLS per verkstad, roller, privat bucket `tire-photos`
   - `supabase/security.sql` – godkännande av nya konton och skärpta rättigheter (byt e-post och projekt-URL i filen)
2. **Authentication → Providers → Email:** stäng av *Confirm email*.
   **Authentication → Passwords:** slå på *Leaked password protection*, minst 10 tecken.
   **Providers → Google** (valfritt): aktivera och lägg appens URL under *URL Configuration*.
3. Edge Functions:
   ```
   supabase functions deploy scan-row                      # AI-avläsning av videoskanning
   supabase functions deploy notify-signup --no-verify-jwt # mejl när nytt konto skapas
   supabase functions deploy approve-user --no-verify-jwt  # godkänn-länken i mejlet
   supabase secrets set AI_GATEWAY_API_KEY=...             # Vercel AI Gateway
   supabase secrets set BREVO_API_KEY=...                  # eller RESEND_API_KEY=...
   ```
   Valfria secrets: `SENDER_EMAIL` (avsändare, verifierad i Brevo), `OWNER_EMAIL` (mottagare), `APP_URL`.
4. Fyll i `SUPABASE_URL` och `SUPABASE_ANON_KEY` i `config.js` (den publika nyckeln, aldrig service role).
5. Servera mappen över HTTPS (kameran kräver det på mobil), t.ex. GitHub Pages, eller lokalt `python3 -m http.server`.

## Säkerhet
- Nya konton är spärrade tills administratören godkänt dem (mejl med länk, eller *Team → Väntar på godkännande*).
  Bara konton i tabellen `platform_admins` kan godkänna.
- Data isoleras per verkstad med RLS. Roller: ägare, admin, personal. Bara admin/ägare får radera, mappa lager, starta säsong och återställa backup.
- Ej inloggade har inga rättigheter på några tabeller. AI-funktionen kräver medlemskap i en verkstad.
- Inga hemliga nycklar finns i koden. Hemligheter ligger bara som Supabase-secrets.
- Vid utloggning rensas sparad data från enheten.

## Anteckningar
- Säsong föreslås automatiskt: mars–september → vinterdäck (inlämnas för förvaring), oktober–februari → sommardäck.
- Backup-JSON innehåller däckset, historik, rader och inställningar. Återställning ersätter all befintlig data.

## Publicera på GitHub Pages
1. Repository → *Settings → Pages* → *Deploy from a branch* → `main` / `/ (root)`.
2. Adressen blir `https://<användarnamn>.github.io/<repo>/`.
3. Supabase → *Authentication → URL Configuration*: lägg till adressen under *Site URL* och *Redirect URLs*.
