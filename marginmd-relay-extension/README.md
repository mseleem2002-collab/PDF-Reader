# MarginMD PC Gemini Web Relay Extension (Chrome / Edge MV3)

This unpacked Manifest V3 extension pairs an active `https://gemini.google.com` tab on your PC with **MarginMD** on your iPad or desktop via Supabase Realtime.

## Features
- **Zero DB heartbeat overhead:** Publishes `Online / Busy / Offline` status via Supabase Realtime Presence (`marginmd-relay-presence:<tokenHash>`).
- **CSP-safe background execution:** Maintains WebSocket & Supabase REST connections inside the extension service worker (outside `gemini.google.com`'s page CSP).
- **Dedicated Relay Tab + 3 Partition Modes:** Never injects into unbound personal Gemini tabs. Choose **Temporary Chat per job** (default — zero sidebar clutter & lowest context overhead), **Dedicated Gemini Notebook** (auto-rotates every `N` jobs inside your chosen Notebook URL), or **Bound Chat with Auto-Rotate** (rotates every `N` jobs). If the bound Relay tab was closed, the extension automatically re-opens a dedicated Relay tab.
- **Model & Thinking Controls + App Override:** Set default Model (`Tab Default`, `Gemini Auto`, `Hydrogen`, `Neon`, `Carbon`, `Fast`, `Thinking`, `Pro`) and Thinking Level (`Low`, `Medium`, `High`, `xHigh`) in the popup, with an **Allow MarginMD app to override** toggle (ON by default) so MarginMD's Smart Auto Router or chat-bar pickers can drive each job dynamically.
- **Clean Markdown Extraction:** Snapshots existing responses before submission, detects completion via layered signals (non-empty text, streaming/stop button cleared + action buttons, and 3s text-stability fallback), preserves headings, lists, bold/italic, fenced code blocks, and tables, and reports both `resolved_model` and `resolved_thinking` back to MarginMD.
- **Future-proof Selector Overrides:** Edit timeout, CSS selectors, model labels, and thinking labels directly in the extension popup's **Advanced** drawer without modifying code.

---

## Setup (3 Minutes)

1. **Apply the Supabase SQL migrations:**
   Run `supabase/migrations/20261215_marginmd_upgrade.sql` (and `supabase/migrations/20261215_bridge_jobs_thinking_routing.sql` if upgrading an existing `bridge_jobs` table) in your Supabase SQL Editor so the `bridge_jobs` table, thinking/routing columns, and Realtime publication exist.
2. **Load unpacked in Chrome or Edge:**
   - Open `chrome://extensions` (or `edge://extensions`).
   - Enable **Developer mode** (top right).
   - Click **Load unpacked** and select this `marginmd-relay-extension/` folder.
3. **Configure Pairing:**
   - In **MarginMD → Settings → PC Remote Relay**, toggle **PC Remote Relay** ON and copy your **Pairing Token** (generate one if empty).
   - Open the **MarginMD Relay** extension popup on your PC.
   - Enter your **Supabase Project URL** (`https://<ref>.supabase.co`), **Supabase Anon Key**, and the exact **Pairing Token**.
   - Toggle **Active Listening** ON and click **Save & Connect**.
4. **Bind a Dedicated Relay Tab & Pick Partition Mode:**
   - Click **Open / Bind Relay Tab** to open a dedicated `https://gemini.google.com/app` tab (or open a dedicated Gemini chat/Notebook and click **Bind Current Tab**).
   - The extension **never** injects into unbound personal Gemini tabs.
   - Select your preferred **Chat Partition Mode**:
     - **Temporary Chat per job (Default):** Fresh temporary chat per request (no sidebar clutter).
     - **Dedicated Gemini Notebook:** Paste your Gemini Notebook base URL (e.g. a `MarginMD Relay` notebook) and set rotation interval `N` (default `5`).
     - **Bound Chat with Auto-Rotate:** Reuse the bound chat up to `N` jobs (default `10`), then rotate cleanly.
   - Optionally choose default **Model**, **Thinking Level**, and **Allow MarginMD app to override** (keep ON to use MarginMD's Smart Auto Router and chat-bar pickers).
   - Click **Test Relay Tab** and **Test Scrape Last Reply** to confirm composer detection and clean Markdown extraction.
   - MarginMD's Agent Picker and Settings will immediately show **`PC Relay: Online`**.

---

## Troubleshooting
- **Status stays `Offline`:** Confirm Realtime is enabled on `public.bridge_jobs` in Supabase (`Database → Replication`) and that the Pairing Token matches MarginMD exactly (no leading/trailing spaces).
- **`Composer not found` or `Timed out`:** Open **Advanced: Timeout, Model/Thinking Labels & CSS Selectors** in the popup to raise timeout (default `120s`, up to `300s`) or adjust selectors if Google updates Gemini's DOM, then click **Test Scrape Last Reply**.
- **Model or Thinking switch didn't apply:** Update the Model / Thinking text labels in **Advanced** to match the exact strings shown in Gemini's UI, or select **`Tab Default`**.

