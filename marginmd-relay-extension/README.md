# MarginMD PC Gemini Web Relay Extension (Chrome / Edge MV3)

This unpacked Manifest V3 extension pairs an active `https://gemini.google.com` tab on your PC with **MarginMD** on your iPad or desktop via Supabase Realtime.

## Features
- **Relay status** uses Supabase Realtime Presence and a heartbeat row in `bridge_jobs`. The app checks the extension version before queuing an image search.
- **CSP-safe background execution:** Maintains WebSocket & Supabase REST connections inside the extension service worker (outside `gemini.google.com`'s page CSP).
- **Dedicated Relay Tab + 3 Partition Modes:** Never injects into unbound personal Gemini tabs. Choose **Temporary Chat** (default — zero sidebar clutter & lowest context overhead), **Dedicated Gemini Notebook** (auto-rotates every `N` jobs inside your chosen Notebook URL), or **Bound Chat with Auto-Rotate** (rotates every `N` jobs). If the bound Relay tab was closed, the extension automatically re-opens a dedicated Relay tab.
- **Native Model & Thinking Controls + Structured Diagnostics:** Set default Model (`Tab Default`, `Auto`, `Hydrogen`, `Neon`, `Carbon`) and Thinking Level (`Tab Default`, `Low`, `Medium`, `High`) in the popup, with **Allow MarginMD app to override** (ON by default). Verifies active model/thinking pills after menu selection (with 1 automatic retry), leaves Gemini Web's thinking menu untouched when `Auto` is selected, and writes `actual_model`, `actual_thinking`, `error_code` (`MODEL_UNAVAILABLE` | `RATE_LIMIT` | `TIMEOUT` | `DOM_SWITCH_FAILED`), and `error_detail` back to `bridge_jobs`.
- **High-Fidelity Markdown, Math & Inline Image Capture:** Runs a DOM-to-Markdown serializer directly on the new Gemini response (zero clipboard hijacking), preserving headings, bold/italic/strikethrough, nested lists, GFM tables, blockquotes, fenced code blocks (including `mermaid`), hyperlinks, and KaTeX/MathJax/Gemini raw TeX math (`$...$` / `$$...$$`). The relay walks the assistant response, including open shadow roots and accessible frames, for images, diagrams and canvases. It embeds compressed images (up to 1400 px on the longest edge) or keeps the HTTPS source when capture fails.
- **Sessions** default to reusing a verified conversation for up to ten sends. In MarginMD's PC Relay settings, select **Fresh chat per turn** for stateless requests. **Clean-Slate Handoff** excludes the superseded answer and any later turns. **Upgrade in Place** revisits the latest answer only if the saved conversation still matches the tab.
- **Protocol compatibility** uses the existing optional `routing_mode` text column for a versioned JSON request. The extension replaces this with a small receipt containing `routingMode`, `sessionAction` and `sessionReason` on success. Legacy string routes still use the original partition rules. No additional SQL migration is needed. Chrome session storage holds tab and turn identifiers.
- **Future-proof Selector Overrides:** Edit timeout, CSS selectors, model labels, and thinking labels directly in the extension popup's **Advanced** drawer without modifying code.

---

## Google Image Search in 1.4.2

Reload the unpacked extension, accept the `www.google.com` site permission, and refresh the Gemini relay tab. In **Settings → Google Image Search**, choose the provider, fallback behavior and result count. The PC provider opens Google Images in an inactive tab, reads result metadata, and closes the tab. A Google consent or verification screen can prevent extraction. Image searches leave the saved Gemini session intact.

For Serper, set `SERPER_API_KEY` in the Vercel server environment and redeploy. The status check reads the proxy configuration without spending a search credit. Serper requests at most 10 results per search to keep each request at one credit. PC Relay supports 10, 16, 24 or 36 results.

Choose **PC Relay** or **Serper** in the search toolbar to switch for this dialog only. Each provider keeps its own recent results on the device. **Refresh** runs a new search with the active provider and updates the matching grid, including a pinned copy. Manual searches and refreshes skip automatic fallback. **Pin grid** and **+ Link** sync URL metadata with the thread. **Save copy** requires Cloud Sync sign-in and writes a WebP to the existing public `relay-images` bucket. Anyone with a copy URL can view that image.

Choose the default search and viewer layouts independently in **Settings → Google Image Search**. **Float** opens a movable window over the reader. Drag its title to move it and its lower-right corner to resize it. The layout defaults sync with your preferences. Window positions stay on this device. In the viewer, pinch or scroll to zoom, drag to pan and double-tap to reset.

## Access rules (1.5.0)

The extension is not signed in, so it sends the raw pairing token in an `x-relay-token` header with every Supabase request. The database hashes it and allows access only to jobs and images of the account that registered that token. The app registers the token when it is opened signed in, and before each job; each account has one active token. Versions before 1.5.0 stop working once `20261224_relay_access_lockdown.sql` has run.

## Finished, still working, or failed (1.6.0)

`completion.js` decides this from the page about three times a second. There is no fixed answer time:

- **Finished:** Gemini's button row (redo, copy, rating) is under the answer, its Stop button is gone and the picture has loaded.
- **Still working:** a Stop button, spinner, status line or picture placeholder is visible. The relay keeps waiting, up to 10 minutes in total or 6 minutes without any change on the page.
- **Failed:** Gemini shows an error (`GEMINI_ERROR`), or stops or stays silent without an answer (`NO_RESPONSE`). The app sends the question once more, then uses the fallback chain.

The timeout in the popup is only how long Gemini may show no sign of working. Picture requests get at least 4 minutes.

Gemini wraps cited sentences in `<span class="citation-12">`. `isSourceChip` in `content.js` keeps those sentences and drops only the source buttons.

Gemini shows a diagram it wrote as Mermaid or SVG in a card whose code often cannot be read from the page. `pageSource.js` (1.6.4) runs inside the page and supplies the answer's original text, from the data the page received or from the Copy button (the PC's clipboard is not changed). `readDiagramCards` takes the code from there, and `fillFromSource` puts back anything else the page did not show: code, tables or lines. If a card still has no code, the answer names the card and its buttons.

Google serves two versions of the page (1.6.5). The older one uses `<model-response>` and sends answers through `StreamGenerate`. The newer one uses `[data-test-id="model-response"]` with `data-turn-status`, `data-testid` names, a Lexical question box (change its text only through paste or `insertText` events) and sends answers through `/graphql/`. Keep both working.

Before reading an answer, `extractFinalTurn` opens folded sections (`openFolded`), reads every tab (`readTabs`), opens Canvas documents (`readCanvases`) and looks into embedded pages (`readFrames`, through `chrome.scripting`, for `*.usercontent.goog`). Films and recordings become links or a line that says where to play them. `chrome.tabs.captureVisibleTab` needs access to every website, which the extension does not ask for, so nothing may depend on screenshots.

Since 1.7.1 a drawing must begin with a proper `<svg …>` tag (`isDrawing`). Gemini's preview frame also holds program code that builds one, and that came along as a second figure.

## Working while the tab is hidden (1.7.0)

Chrome draws nothing in a tab nobody sees and slows its timers to one a second, later one a minute. Gemini's page then stands still until the tab is opened, pictures most of all. While a job runs, `keepTabAwake` in `background.js` sends a beat 25 times a second. `beat.js` passes it on, and `awake.js` does what a frame would: it runs waiting frames and timers, tells observers what is on the screen and ends animations. The page is also told that it is visible.

- Only the relay tab gets beats. Other Gemini tabs load the files, but nothing in them changes.
- Chrome loads one file only once per page, even for two worlds. That is why `beat.js` is separate and the background worker adds `awake.js` beside `content.js`.
- If an answer stands still for 25 seconds, `showTabBriefly` shows the tab for a moment and goes back. It does nothing in a minimized window, or in the focused one if the PC was used in the last minute (`chrome.idle`). The popup's job list then says "tab shown 1x".
- The switch is **Keep Gemini working in the background** in the popup, on by default.
- To test, use a tab that is really hidden. Playwright keeps every page awake, so control Chrome through its debugging port without `Emulation.setFocusEmulationEnabled`.

## The answer as Gemini shows it (1.6.3)

The app must show what Gemini shows, no more and no less. `serializeNode` in `content.js` therefore keeps raised and lowered numbers (10⁹, never 109), repeats merged table cells so that values stay under their heading, keeps list numbers, and escapes characters that Markdown would read as formatting. `missingText` then compares the page with the result: anything lost is quoted under the answer as "Relay check". An answer is read again if the page changed during the reading.

To update an installed copy: replace the folder, press the reload arrow on `chrome://extensions`, then refresh the Gemini relay tab.

## Setup (3 Minutes)

1. **Apply the Supabase SQL migrations:**
   Run `supabase/migrations/20261215_marginmd_upgrade.sql`, `supabase/migrations/20261215_bridge_jobs_thinking_routing.sql`, `supabase/migrations/20261216_bridge_jobs_diagnostics_and_images.sql`, `supabase/migrations/20261216_storage_protection_and_versions.sql`, and **last** `supabase/migrations/20261224_relay_access_lockdown.sql` in your Supabase SQL Editor so `bridge_jobs` diagnostic columns, Realtime publication, and the `relay-images` Storage bucket + RLS policies exist. Re-running an earlier file reopens access to people who are not signed in, so always finish with the `20261224` file.
2. **Load unpacked in Chrome or Edge:**
   - Open `chrome://extensions` (or `edge://extensions`).
   - Enable **Developer mode** (top right).
   - Click **Load unpacked** and select this `marginmd-relay-extension/` folder.
3. **Configure Pairing:**
   - Sign in to MarginMD. The relay needs an account.
   - In **MarginMD → Settings → PC Remote Relay**, toggle **PC Remote Relay** ON and copy your **Pairing Token** (generate one if empty).
   - Open the **MarginMD Relay** extension popup on your PC.
   - Enter your **Supabase Project URL** (`https://<ref>.supabase.co`), **Supabase Anon Key**, and the exact **Pairing Token**.
   - Toggle **Active Listening** ON and click **Save & Connect**.
4. **Bind a Dedicated Relay Tab & Pick Partition Mode:**
   - Click **Open / Bind Relay Tab** to open a dedicated `https://gemini.google.com/app` tab (or open a dedicated Gemini chat/Notebook and click **Bind Current Tab**).
   - The extension **never** injects into unbound personal Gemini tabs.
   - Select your preferred **Chat Partition Mode**:
     - **Temporary Chat (default)** opens a temporary chat per new session, or per request for stateless and legacy jobs.
     - **Dedicated Gemini Notebook:** Paste your Gemini Notebook base URL (e.g. a `MarginMD Relay` notebook) and set rotation interval `N` (default `5`).
     - **Bound Chat with Auto-Rotate:** Reuse the bound chat up to `N` jobs (default `10`), then rotate cleanly.
   - Optionally choose default **Model**, **Thinking Level**, and **Allow MarginMD app to override** (keep ON to use MarginMD's Smart Auto Router and chat-bar pickers).
   - Click **Test Relay Tab** and **Test Scrape Last Reply** to confirm composer detection and clean Markdown extraction.
   - MarginMD's Agent Picker and Settings will immediately show **`PC Relay: Online`**.

---

## Troubleshooting
- **Status stays `Offline`:** Confirm Realtime is enabled on `public.bridge_jobs` in Supabase (`Database → Replication`) and that the Pairing Token matches MarginMD exactly (no leading/trailing spaces).
- **`PC did not pick up the job`:** Confirm the extension is 1.5.0 or later and its Pairing Token matches the one in MarginMD Settings.
- **`Composer not found` or `Timed out`:** Open **Advanced: Timeout, Model/Thinking Labels & CSS Selectors** in the popup to raise the no-sign-of-working limit (default `120s`, up to `300s`) or adjust selectors if Google updates Gemini's DOM, then click **Test Scrape Last Reply**.
- **Model or Thinking switch didn't apply:** Update the Model / Thinking text labels in **Advanced** to match the exact strings shown in Gemini's UI, or select **`Tab Default`**.

