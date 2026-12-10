# Däckhotellet

Statisk webbapp (vanilla JS) + Supabase. Utan inställningar körs den i lokalt demoläge.

## Kom igång
1. Skapa ett Supabase-projekt och kör `supabase/schema.sql` i SQL Editor (tabeller, RLS, privat bucket `tire-photos`).
2. **Authentication → Providers → Email:** stäng av *Confirm email* (inloggning direkt efter registrering).
   **Providers → Google:** aktivera med dina Google OAuth-uppgifter. Lägg appens URL under *URL Configuration*.
3. Edge function för AI-avläsning (Gemini Flash via Vercel AI Gateway):
   ```
   supabase secrets set AI_GATEWAY_API_KEY=...
   supabase functions deploy scan-row   # videoskanning av rader
   ```
4. Fyll i `SUPABASE_URL` och `SUPABASE_ANON_KEY` i `config.js`.
5. Servera mappen över HTTPS (kameran kräver det på mobil), t.ex. Vercel/Netlify, eller lokalt `python3 -m http.server`.

## Anteckningar
- Data isoleras per inloggad användare (RLS: `user_id = auth.uid()`). Vill ni dela lager mellan flera anställda: använd ett gemensamt konto eller ändra policyerna till en `shop_id`.
- Säsong föreslås automatiskt: mars–september → vinterdäck (inlämnas för förvaring), oktober–februari → sommardäck.
- Backup-JSON innehåller däckset, historik och foton (base64). Återställning ersätter all befintlig data.

## Publicera på GitHub Pages
1. Skapa ett repository på github.com (t.ex. `dackhotellet`) och ladda upp filerna i den här mappen (eller `git push`).
2. Repository → *Settings → Pages* → *Deploy from a branch* → `main` / `/ (root)`.
3. Adressen blir `https://<användarnamn>.github.io/<repo>/`.
4. Supabase → *Authentication → URL Configuration*: lägg till adressen under *Site URL* och *Redirect URLs* (krävs för Google-inloggning).
