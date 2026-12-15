# MarginMD PC Gemini Web Relay Extension (Chrome / Edge MV3)

This unpacked Manifest V3 extension pairs an active `https://gemini.google.com` tab on your PC with **MarginMD** on your iPad or desktop via Supabase Realtime.

## Features
- **Zero DB heartbeat overhead:** Publishes `Online / Busy / Offline` status via Supabase Realtime Presence (`marginmd-relay-presence:<tokenHash>`).
- **CSP-safe background execution:** Maintains WebSocket & Supabase REST connections inside the extension service worker (outside `gemini.google.com`'s page CSP).
- **Tab Default + Optional Model Switching:** Defaults to whichever model is currently selected in your Gemini tab (`Tab Default`), with optional remote switching (`Fast`, `Thinking`, `Pro`) and graceful fallback if Google updates menu labels.
- **Clean Markdown Extraction:** Preserves headings, lists, bold/italic, fenced code blocks, and Markdown tables, and reports the actual resolved model label back to MarginMD.
- **Future-proof Selector Overrides:** Edit CSS selectors and model label names directly in the extension popup's **Advanced** drawer without modifying code.

---

## Setup (3 Minutes)

1. **Apply the Supabase SQL migration:**
   Run `supabase/migrations/20261215_marginmd_upgrade.sql` in your Supabase SQL Editor so the `bridge_jobs` table and Realtime publication exist.
2. **Load unpacked in Chrome or Edge:**
   - Open `chrome://extensions` (or `edge://extensions`).
   - Enable **Developer mode** (top right).
   - Click **Load unpacked** and select this `marginmd-relay-extension/` folder.
3. **Configure Pairing:**
   - In **MarginMD → Settings → PC Remote Relay**, toggle **PC Remote Relay** ON and copy your **Pairing Token** (generate one if empty).
   - Open the **MarginMD Relay** extension popup on your PC.
   - Enter your **Supabase Project URL** (`https://<ref>.supabase.co`), **Supabase Anon Key**, and the exact **Pairing Token**.
   - Toggle **Active Listening** ON and click **Save & Connect**.
4. **Keep Gemini Web open:**
   - Open [https://gemini.google.com](https://gemini.google.com) in a tab on your PC and sign in.
   - Click **Test Gemini Tab** in the extension popup to verify the composer and active model label are detected.
   - MarginMD's Agent Picker and Settings will immediately show **`PC Relay: Online`**.

---

## Troubleshooting
- **Status stays `Offline`:** Confirm Realtime is enabled on `public.bridge_jobs` in Supabase (`Database → Replication`) and that the Pairing Token matches MarginMD exactly (no leading/trailing spaces).
- **`Composer not found` or `Timed out`:** Open **Advanced: Model Labels & CSS Selectors** in the popup to adjust selectors if Google updates Gemini's DOM, or refresh your `gemini.google.com` tab.
- **Model switch didn't change model:** Update the `Fast` / `Thinking` / `Pro` text labels in **Advanced** to match the exact strings shown in Gemini's model picker menu, or use **`Tab Default`** in MarginMD.
