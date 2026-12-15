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
4. **Bind a Dedicated Relay Tab (keeps your personal Gemini chats untouched):**
   - In the extension popup, click **Open / Bind Relay Tab** to open a dedicated `https://gemini.google.com/app` tab (or open a dedicated Gemini chat and click **Bind Current Tab**).
   - The extension **never** injects into unbound personal Gemini tabs.
   - Choose **Reuse bound Relay chat (default)** or **New chat per job (inside bound tab)**.
   - Click **Test Relay Tab** and **Test Scrape Last Reply** to confirm composer detection and clean Markdown extraction.
   - MarginMD's Agent Picker and Settings will immediately show **`PC Relay: Online`**.

---

## Troubleshooting
- **Status stays `Offline`:** Confirm Realtime is enabled on `public.bridge_jobs` in Supabase (`Database → Replication`) and that the Pairing Token matches MarginMD exactly (no leading/trailing spaces).
- **`No dedicated Relay tab is bound/open`:** Click **Open / Bind Relay Tab** in the extension popup to open/re-open your dedicated Relay tab.
- **`Composer not found` or `Timed out`:** Open **Advanced: Timeout, Model Labels & CSS Selectors** in the popup to raise timeout (default `120s`, up to `300s`) or adjust selectors if Google updates Gemini's DOM, then click **Test Scrape Last Reply**.
- **Model switch didn't change model:** Update the `Fast` / `Thinking` / `Pro` text labels in **Advanced** to match the exact strings shown in Gemini's model picker menu, or use **`Tab Default`** in MarginMD.
