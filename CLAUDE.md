# MarginMD

A PDF reader for studying medical textbooks on an iPad (Apple Pencil) and a PC. The reader highlights a passage and gets an AI thread anchored to that spot, with nested side questions, diagrams and image search. One person uses it, to study for MRCP from The Essentials of MRCP.

Stack: React 19, Vite, TypeScript, Tailwind 4, pdf.js, Supabase. Vercel publishes `main` to the live app.

## Commands

```
npm install
npm run dev      # local app; also serves /api and proxies Gemini calls through /gemini-api
npm run build    # type-check and build; must pass before every commit
npm run lint     # oxlint; add no new warnings
node scripts/check-answers.mjs <backup.json> [since]   # measures the answers in a backup
```

There is no automated test suite. Check changes in a real browser, at iPad landscape (1194×834) and at a narrow width.

Env vars: `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (public, built into the app), `SERPER_API_KEY` (Vercel server only).

## Rules

- **The repo is public.** Never commit book text, PDFs, keys or `.env`. `mrcp-lessons.json` holds the full text of two copyrighted books: it is git-ignored and must stay so. Do not paste book passages into code, comments, tests or commit messages.
- **Pushing to `main` publishes the live app.** Work on a branch. The owner's standing instruction (December 2026) is to always push finished work, so once it is built and checked, merge it into `main` without asking again, then tell them what went live. Still ask first if a change could lose data, costs money, or needs SQL run before it works.
- **Check that the live build really ran.** Vercel builds the branch and `main` separately but reports both on the same commit, so "success" may only be the test copy. Once (December 2026) `main` was pushed five seconds after the branch and was never built. List `commits/<sha>/statuses` and look for a build that started after the push to `main`. If there is none, the app is still the old one.
- **Keep the repo public unless the owner decides otherwise.** On Vercel's Hobby plan, a private repo only deploys commits written by the Vercel account's owner, and past commits were written by AI tools.
- **Supabase SQL is run by hand** in the SQL Editor. For a schema change, add a new file to `supabase/migrations/`, make it safe to run twice, enable row level security, and tell the owner to run it. Never edit a migration that has already been run.
- **Never put the Supabase service role key** in the app, the extension or Vercel `VITE_` variables.
- **Do not spend money without being asked.** The PC relay is free. Paid API models run only when the reader has selected one or put it in the fallback chain.
- **Existing threads, highlights and settings must survive** every update, on both devices.

## Where things are

| Path | What it does |
|---|---|
| `src/App.tsx` | Main component: state, sending messages, layout. Very large, so search it instead of reading it whole |
| `src/types.ts` | Shared types, including `PreferencesConfig` |
| `src/lib/settings.ts` | Preference defaults and `mergePreferencesWithDefaults` |
| `src/components/PreferencesHub.tsx` | The Settings screen |
| `src/lib/aiPipeline.ts` | All API model calls, prompts and automatic failover |
| `src/lib/pcRelay.ts`, `src/lib/relaySession.ts` | Sends jobs to the PC relay through the Supabase `bridge_jobs` table |
| `marginmd-relay-extension/` | Chrome extension that runs those jobs in a Gemini tab. See its own README |
| `marginmd-relay-extension/content.js`, `pageSource.js` | Reads Gemini's answer, which must arrive complete and unchanged, with nothing added. Google serves an older and a newer page, so test both layouts. See the extension's README |
| `marginmd-relay-extension/completion.js` | Decides if Gemini has finished, is still working or has failed. The app must not add its own answer time limit on top: `pcRelay.ts` only watches for a silent PC, resends once on a clear failure, and then the fallback chain runs |
| `marginmd-relay-extension/awake.js`, `beat.js` | Keep the hidden Gemini tab working, because Chrome stops drawing and slows timers in it (December 2026). Test with a really hidden tab: Playwright keeps every page awake and hides the fault. See the extension's README |
| `src/components/ThreadImages.tsx`, `ImageWindow.tsx`, `ImageViewer.tsx` | Image search and the picture viewer. Search renders into `#image-search-host` in `App.tsx`, so it takes its own column beside the page and must not cover it unless the reader floats it |
| `src/lib/db.ts` | IndexedDB storage on the device. **Never `put` or read a `pdfs` record just for its page number or name:** the browser then writes or loads the whole book, which broke saving on the owner's nearly full iPad. Those facts are in localStorage (`readFacts`, `writeFacts`). `pageAt` is when the reader last went to another page; only that decides which device's page wins (`last_opened_at` in the cloud). Opening a book must never change it, or the book jumps to the other device's old page. An open book looks for the other device's place when it opens and when the app comes back into view (`fetchPlaceFromCloud` in `App.tsx`): it goes there, or only offers it if the reader has already moved or a chat is open. This device's page is sent only after that look. `lastSpot` is the exact spot on the page, on this device only |
| `src/lib/deviceDb.ts` | Device storage for notes and ink: `withDb` reopens and retries when Safari drops the connection, `change` reports the browser's real error, and `keepUntilSaved` holds refused saves (spare copy in localStorage, sent to the cloud, retried) until the device takes them |
| `src/lib/cloudSync.ts` | Sync between devices through Supabase |
| `src/components/usePageZoom.ts`, `ZoomBar.tsx` | Zooming the page itself. Two fingers only stretch it, then it is drawn sharply once at the end. It ignores the Pencil and the palm, and takes back whatever the first finger had begun. The zoom bar never scrolls away: on narrow screens it floats on the page |
| `src/lib/pageView.ts`, `src/components/usePageTurns.ts` | Page layouts (scroll, one page, two pages, open book), kept per device in localStorage, and turning pages by key, wheel or finger |
| `src/lib/pdf.ts` | Opens books. PDF.js runs in its own worker (`backgroundPdf` switch, with a fallback on the page itself), so reading and searching never freeze the app |
| `src/lib/deviceSwitches.ts`, `src/components/DeviceSwitches.tsx` | On/off switches for extras, kept per device. The owner wants every new extra to have one: add its id, its default and its text, and list it in `PreferencesHub.tsx` |
| `src/lib/fullPanel.ts`, `src/components/FullButton.tsx` | Full screen for whatever stands beside the book: chat, threads, pictures, notes and boards, PassMedicine Compare, search. One panel at a time. Search leaves full screen when a result is opened. Something opened from a full panel fills the screen too and gives it back (`useTakesOverFull`). The covered book keeps its size (`#book-room`), and any jump in `PdfViewer` leaves full screen, so the place is seen. Text in it needs the class `full-fit` to stay narrow enough to read |
| `src/components/useBookSearch.ts`, `UnifiedSearchPanel.tsx`, `src/lib/findAll.ts`, `searchWords.ts`, `pdfSearch.ts` | Search: the book's text, headings, highlights, chats, side chats, notes, whiteboards, pictures and drawings, with filters that also work without words. Anything new the reader can make needs an item in `buildFindItems`. `fold` keeps the length of the text, so places in it stay right. The list and the marks on the page count places alike (`MOST_ON_PAGE`). Words under tape are never shown. "AI answers with pictures" (`shows`) means a picture inside the answer itself (image or SVG), not one the reader added to the chat. "This page" stands beside Filters and keeps its page when the book scrolls. PassMedicine: see "Searching it" under PassMedicine Compare |
| `src/components/OwnWords.tsx` | Words in a chat that no AI wrote and that can be highlighted: notes, the passage at the top of a chat or side chat (`excerptId`), and the reader's questions. A mark there has `replyAnchor.own` (or `isNote`) and no "Ask AI". Any new text in a chat should use it |
| `src/components/PagePin.tsx`, `ArrangeBadgesBanner.tsx` | Badges of notes and page chats on the page. They must never move by accident (the owner asked for this): dragging works only while `arrangeBadges` is on, by holding a badge or from the eye menu. Each keeps its own size in `spot.size` |
| `src/lib/recycleBin.ts`, `binRestore.ts`, `src/components/RecycleBin.tsx` | The recycle bin (Settings, Your data), in its own database `marginmd-bin`, on this device only. `preferences.recycleBinDays` (30; -1 always, 0 never). **Every new way to delete something must call `putInBin` before deleting**, and `restoreItem` must know how to bring it back. An item that is back by Undo or sync leaves the list by itself. Old items go only when the app starts. PDF files are not kept, because they are deleted to free space |
| `src/lib/pageTurns.ts`, `src/components/PageTurnButton.tsx` | Turning pages on their side, per book and per device. Only the look changes: marks keep their places on the printed page, and a turned page is `inert`, so it cannot be marked until it is turned back. Anything that scrolls to a mark must use `turnRect` |
| `src/components/PageOverview.tsx`, `src/lib/thumbnails.ts`, `bookmarks.ts` | All pages as small pictures, contents and bookmarks. Pictures are drawn one at a time and kept as JPEG. Bookmarks are in `preferences.bookmarks` and are merged one by one (`mergeBookmarks`) wherever preferences from elsewhere come in; a removed one stays as a marker |
| `src/lib/ocr.ts`, `ocrImage.ts`, `ocrText.ts` | Reading scanned pages: about 300 dpi, even background, levelled, columns found, one Tesseract worker kept for a range, `cancelOcr` stops at once. Joined words at line ends are found again by `findOcrWord`. "Fix this page with AI" keeps the places Tesseract found. Scans are read by themselves (on by default since December 2026; `autoChosen` marks a reader's own choice), also when the file's hidden text is poor: `looksMisread`, then `isMostlyPicture`. By itself, a new reading only replaces the file's text if `readsBetter` |
| `src/lib/ocrBend.ts` | Flattens photographed pages whose lines curve, before Tesseract. Each word then keeps `flatY`, its height on the flat page: use it to tell lines apart and to order words, and the real `y` to draw. Flat and evenly tilted pages must give null |
| `src/lib/textFixer.ts`, `askOnce.ts`, `src/components/ExcerptFixer.tsx` | "Fix with AI" under a highlight's Excerpt, and for a whole page. An API model that can see gets the picture; the PC relay gets only text. Raw keeps the first words, and changed numbers are pointed out. `askOnce` is any single question outside the chats, PassMedicine Compare included |
| `src/lib/layout.ts`, `src/components/InterfaceEditor.tsx`, `BarZone.tsx`, `useBarPops.ts` | "Arrange the screen": where every button lies, kept for each kind of device in `preferences.interface`. See below |
| `src/lib/links.ts`, `src/components/LinkedThings.tsx`, `LinkPicker.tsx`, `useLinkBook.ts` | Links between chats, single messages, highlights, side chats, notes, pictures and whiteboards. A message is a `thread` or `side` end with `message`, not a kind of its own, because older versions would drop an unknown kind. A link is a `BookNote` with `link`, saved in `book_notes` with `kind` `link` and its own sync cursor, so it needs no SQL and older versions never see it. A link whose other side was deleted is hidden, not removed, so Undo brings it back. A linked note or board is kept even when empty. Large notes in lists go through `LinkName`, so taped words stay hidden |
| `src/components/SideScroll.tsx` | One line that scrolls sideways, fades where there is more, and brings a new item into sight |
| `src/components/PresetIcon.tsx` | One icon for each built-in preset. No two may look alike |
| `src/components/PdfViewer.tsx`, `PdfPage.tsx` | PDF rendering, highlights, Pencil input. Page sizes are guesses until a page is drawn, and Safari has no scroll anchoring, so the viewer itself keeps the place when a page above changes size. **iPadOS gives the app other sizes while it is in the background**, so the zoom changes twice and Safari loses the scroll position (seen in the owner's recording: page 673 became 764 on coming back, and was saved as the reader's page). So the place is held from leaving the app until 2.5 s after coming back (`goalRef` with `stays`), and only a real scroll or a jump changes it. Chrome does not lose the place by itself: to test, fake `visibilitychange`, resize, and set `scrollTop` to a wrong value |
| `src/lib/pdfTextOrganizer.ts`, `src/lib/smallCaps.ts` | Organized text: headings, bullets, tables, line joining. The book stores small-capital headings in a muddled case, so `readSmallCaps` takes the real case from the letter size |
| `src/components/EraseLayer.tsx`, `src/lib/eraseHighlight.ts` | The eraser. It only changes highlights with no chat, no notes and no pictures (`isUnusedHighlight` in `App.tsx`); keep it that way, so a conversation never loses its passage |
| `src/lib/areaOrder.ts` | The words of a highlight with added areas (`extraAreas`), always in the order of the page and never in the order they were marked: `excerptInPageOrder`. Touching areas become one line or paragraph, skipped words on a line become " … ". Words the reader or the AI corrected are kept (`isOwnWording`). `buildCombinedThreadExcerpt` is only the fallback, and shows which old excerpts still need putting right when their chat opens |
| `src/lib/pageChats.ts`, `src/components/PageChatPin.tsx`, `PagePin.tsx` | Page chats: a chat placed anywhere on a page, or about the whole page, without a highlight. It is a normal thread with `spot`, empty `rects` and no `selectedText`, so sync and backup need nothing extra. The AI gets the page's text and the line beside the spot (`pageAroundSpot` in `context.ts`). Use `threadTitle` wherever a thread is named. One in which nothing was asked goes away when it is closed. `PagePin` is the round button that notes and page chats share |
| `src/lib/glyphWidths.ts` | Real letter positions, learnt from the drawn page, so highlight edges sit on the words. Reads a private PDF.js field, so check it after upgrading `pdfjs-dist` |
| `src/lib/bookNotes.ts`, `bookNoteStore.ts`, `noteHtml.ts` | Big notes: shape and merging, saving and sync, and the only HTML a note may hold |
| `src/components/NoteWindow.tsx`, `NoteFormatBar.tsx`, `NotePaper.tsx`, `NotePageLayer.tsx`, `NoteButtons.tsx` | The note window beside the page, its formatting bar, the sheet that can be drawn on, badges on the page, and the placing banner, preview and page/topic button |
| `src/lib/boards.ts`, `src/components/BoardWindow.tsx`, `useBoardView.ts`, `BoardPreview.tsx`, `ThreadBoards.tsx` | Whiteboards: shapes and trimming, the window with its options and zoom map, moving and zooming, previews, and the row in a chat. `noteDock.tsx` is the column that notes and boards share |
| `src/components/ChatPopup.tsx`, `ChatMessageBubble.tsx` | Thread window and Markdown answers |
| `src/components/AnswerFooter.tsx`, `src/lib/answerReport.ts` | The one footer under an answer. See below |
| `src/lib/sameChat.ts` | The main chat and the separate chats in a conversation, and which earlier messages go along with a question. See "New chat" below |
| `api/` | Vercel functions: AI proxy and image search, both for signed-in users only (`api/_auth.ts`) |

**Arranging the screen (built, December 2026).** `barItem` in `App.tsx` draws a button wherever its zone is. To add a button: its id in `BAR_ITEMS`, its place in `standardLayout`, its name in `ITEMS` of `InterfaceEditor.tsx`, and a case in `barItem`. `readLayout` keeps every button in exactly one place, drops unknown ones, and never lets More or Settings disappear. `fitZones` keeps the top bar on one line by sending spare buttons to More. A menu that opens from a bar needs the class `bar-pop`, so `useBarPops` keeps it on the screen, and a name beside an icon needs `bar-label`. Never put a CSS `transform` on a bar: its menus are placed against the window. Floating bars move inside `#bar-room`. `InkToolbar` scrolls the page by its height only when it lies on top.

**Badges and widths.** Badges beside the page have two switches, `showThreadBadges` (chats) and `showSideNoteBadges` (notes), in the eye menu and in Settings. `HalfButton` (in `FullButton.tsx`) gives chat and book the same width once; the edge can still be dragged. The page then fits its half as long as a chat is beside it (`fitsBesideChat`), and the reader's own zoom comes back when the chat closes. Zooming by hand ends that. Without badges beside the page it fills the whole width (`fillsWidth`). While the chat's edge is dragged nothing is laid out: `edgeSlide.ts` slides the chat and stretches the pages as pictures, and both get their real size once, when it is let go. A new size at every move was slow on the iPad and showed an empty black book in Safari, which Chrome does not show.

**Speed (December 2026).** `App.tsx` draws itself again for every page that scrolls by. So:
- Large panels go through `steady` (`src/lib/steady.tsx`), which skips them unless something they show has changed. Do not give them a new object or list on every draw; functions are fine.
- Cards in the threads list are `ThreadCard`, drawn one by one, with the class `list-card`. Messages in a chat get their functions from `messageActions`.
- Never write `body:has(…)`, `main:has(…)` or `#bar-room:has(…)` in `index.css`. Use `useScreenSign` (`src/lib/screenSigns.ts`), which marks `<html>`. Those rules made scrolling with the threads list open thirty times heavier.

**Enter never sends.** In a chat it starts a new line (the owner asked for this). Only the Send button and Ctrl/Cmd+Enter send.

**Keep the screen calm (tidied December 2026).** The owner found it crowded. Only what is used all the time belongs in the top bar or the chat's header; the rest goes in More (the three dots, `.bar-menu`, or `#popup-more-menu` in a chat). Only the tool in use shows its padlock. Above its messages the chat has the title, which is the highlighted words (a tap opens the full excerpt with Add area and AI Context), then the row of buttons with the notes chip, and below that, only when there is something to show, one row in which whiteboards, pictures and links scroll together. The owner asked for that second row, so do not put them beside the buttons again. The All / Chat / Notes tabs appear after a tap on the notes chip. Every on/off control is a checkbox, drawn as a switch by `index.css` inside `.preferences-hub` and `.bar-pop`. The chosen option is teal, never amber. No technical words on the screen (IndexedDB, cached, provider, prune).

**The footer under an answer** (`AnswerFooter.tsx`, December 2026). The owner wanted everything in one place without repeats, so nothing may be added outside it.
- First line: arrows and "2 of 3" when there are several answers, then Mode, model, time. A tap opens the list of answers, and the one on the screen tells how it came about (`answerReport`). "You asked" is what was picked, "Answered by" only what was reported.
- Then Elaborate, Simpler and Brief (`REWORKS`): each sends a new question about the whole answer. The quote is only its first words and ends in "…", which `formatUserTurnForApi` explains to the AI.
- They stay in their buttons (`src/lib/reworks.ts`, switch `tidyReworks`, on by default; the owner asked for this). The question and its answer are ordinary messages with `rework` (`of`, `as`), so the AI, sync and backups get them, but the chat hides them: the button turns green, and the reworked answer takes the place of the first one, in the same bubble. Only the newest of each kind is behind a button. A question without an answer, an older one, or one whose first answer was deleted shows as a normal message, so nothing can get lost. Anything that jumps to a message must go through `revealMessage`. Deleting such an answer takes its hidden question along (`questionOfRework`).
- Their wording was checked against the backup and the real Gemini (December 2026). Elaborate gave a long first sentence and equal bullets and spoke of "the previous answer"; Brief kept 101 of 107 words, because Brief mode allows bullets, so its question now asks for 40 words and no list. Simpler was fine and was left alone.
- Re-run asks the same question again as another version, with any model, thinking, Mode, preset, length, web search, reading range, or as a new chat. "Next stronger model" is the old Upgrade button. Anything new that can change an answer belongs here, in `ManualJumpChoice` and in `AnswerOrigin`.
- Each version has its own `modeId`, `modeName`, `briefMode`, `presets`, `addressedLabel` and `origin`. `materializeMessageActiveVersion` copies them to the message and gives them to older versions first. A failed re-run keeps its choices in `ThreadRequestState.options`, and every retry must use them.

**What made an answer** (December 2026). The owner wants everything that can change an answer in the report under it and in the backup. `AnswerSetup` in `types.ts` holds it, `answerSetup.ts` fills it, `answerReport.ts` shows it: how presets were sent (`presetsAs`), a fingerprint of the Mode's text, topic, pages, earlier messages, own settings, and the app version, whose commit leads back to the exact prompts. **Anything new that can change an answer must be added in all three.** Never book text. A backup also has `answerSettings` (a chosen list, so no keys or pairing code).

**Check-up of the prompts.** After 150 new answers, or 4 weeks with at least 40, the app asks for a backup (`answersToCheck`, switch `checkUp`). When the owner sends one: run `node scripts/check-answers.mjs <backup> <date of the last check>`, read the new answers in full, compare presets sent short and in full separately, and report before changing prompts. The first check was made from the backup of 28 December 2026.

**Keeping a chat together on the PC** (`relaySession.ts`). A new Gemini chat gets a transcript in which the newest messages have most room and long ones keep beginning and end; before, everything after 1,200 characters was lost. The extension only names a changed Mode, so `followUp` carries its text (`isModeChanged`), with a line not to copy the earlier answers. A page on which a new lesson begins keeps the topic of the lesson above for what stands above the heading (`topicAt` in `context.ts`).

**New chat in the question box** (December 2026, reworked the same month because the owner wants no earlier context at all in it). One conversation holds a main chat and separate chats (`src/lib/sameChat.ts`).
- Every message belongs to one chat (`ChatMessage.chat`, or `newChat` on the question that begins one). The switch stays on while the separate chat goes on. Off returns to the main chat, which leaves the separate one out.
- A separate chat gets nothing of the main chat, but it does get the highlight and the page: the owner wants "Include highlight" ticked by default. Unticked is for an unrelated question (`bare`, `BARE_FOCUS`), and the next new chat begins ticked again. A preset always takes the highlight along (`goesBare`).
- `ChatParts` (`SeparateChatBox.tsx`) puts a violet frame round it, with "Continue this chat" and "Bring into main chat" (`carry`, the newest `at` wins between devices). `ChatLine` in `ChatComposer.tsx` always says which chat the next question goes to.
- On the PC, `needsNewSession` opens a new Gemini chat with a transcript whenever the open one lacks what was brought in, or holds what was taken out. The extension needs no change for this.
- A question that quotes or reworks an answer goes to the chat of that answer. Side chats have all of this too.

**Hidden messages** (December 2026). `ChatMessage.fold` folds a message to one line; the newest `at` wins between devices. The AI still gets them. A jump opens a folded message.

**Whose highlight is open** (`OpenHighlight.tsx`, December 2026). The owner asked for a frame in a colour of its own (`--open-highlight`, magenta, which no highlighter may use) and a glow that comes and goes, each with its own switch (`openFrame`, `openGlow`) under Settings, Highlights. One frame goes round lines that follow each other, never one round each, but it follows their exact outline with steps (`outlineOf`): a plain rectangle also took in words after the end of the highlight, which the owner did not want. It lies right against the colour, and the glow never leaves the frame nor covers another highlight (`others`): a soft edge coloured the yellow title bar above, and the owner asked for it to go. Marks in answers, notes and PassMedicine Compare get the same from `index.css`. Only the opacity of small layers may be animated, or the iPad paints the page again all the time. Earlier tries that the owner turned down: a deeper colour, a bar at the edge of the page, and fading the others.

**Showing one kind of highlight** (December 2026). The eye menu has All, AI, Plain and None (`ShownHighlights`, `isShown` in `plainHighlights.ts`). It is not remembered, so a book opens with all. With only Plain shown, the chat that is open still shows its highlight. Anything that makes or looks for a highlight must call `showKindOf`, or it could stay hidden.

**Wide tables in answers** (`ChatTable.tsx`, December 2026). Above a table that is too wide stand Full size, Zoom out and Fit columns, for that table alone. The owner asked for both ways: Zoom out shrinks the whole table evenly (`--zoom`), however small the letters get; Fit columns narrows the columns, then the letters down to 0.68rem, and only then divides long words. The switches `zoomTables` and `fitTables` (both off by default, never both on) do it for all. The words on the buttons come from CSS, because text inside an answer is counted to find highlights again.

**Settings** has four groups: Reading, Chat, AI models, Your data. Use plain words there. Page layout is per device, the rest syncs.

To add a setting: add it to `PreferencesConfig`, its default in `getDefaultPreferences`, its merge in `mergePreferencesWithDefaults`, and its control in `PreferencesHub.tsx`. When you change preferences in code, set `updatedAt: Date.now()`, because the newest copy wins when devices sync.

Models: the chat-bar pick always runs, and Auto thinking never changes the model (only AI Question Triage, off by default, or a preset's own model may). The relay pick `my_tiers` is turned into a real model by `resolveRelayPick` and must never be sent to the PC. The message footer shows only what the provider or the PC reported, never what was asked for. The "New chat" tick in Re-run (`freshStart`) answers a question again as another version, without the earlier messages; on the PC it always opens a new Gemini chat (`fresh_per_turn` for that one job). It must survive every retry of a failed try. Question tiers use the preset IDs listed in `src/lib/smartRouter.ts`, so update them when a preset is renamed.

**What a prompt is about** (`src/lib/promptFocus.ts`, December 2026). Gemini used to explain the page instead of the few words that were highlighted, and Auto pushed the typed question aside. So every prompt, on the PC relay, the API and in side chats, keeps to this order: background first and called background, with the highlight between ⟦ and ⟧ (`markedContext`, never shown on the screen); then the highlight; then the request, which names the highlight again. A typed question comes before any preset, and Auto is never sent along with one (`presetsToApply`). The template is copied to the devices: when the default changes, add the old one beside `EARLIER_WRAPPER_TEMPLATE`. When a preset is chosen, `PRESET_FOCUS` tells the AI to add nothing else, and `modeForMessage` (`src/lib/modes.ts`) marks a Mode's line with "when no preset is active" as not for this message, also in Brief mode: Gemini cannot work that out by itself and added an exam point to nearly every preset.

**The answer in the first line** (`ANSWER_FIRST` in `promptFocus.ts`, December 2026). The owner had to read whole answers to find what they had asked: 48 of 59 were a long first sentence and a row of equal bullets, because the Modes asked for "short bullets with a bold label" whatever the question was. Now every typed question asks for the answer in 30 words, then one form that fits (table, steps, a → chain, sentences), then at most one "Also:" line. **No Mode or preset may ask for bullets in general again.** Exam points are meant to be rare. A Mode says who the answer is for, never how it is laid out.

**Auto is the exception: a whole lesson** (December 2026). The owner wants it comprehensive, with a proper structure and the most important things first: "In short:", then four to seven parts under headings, then "Finer points". It keeps this with Simple presets on too.

**Going back to the prompts before that.** The owner may ask for it. The old texts are in commit `c7cd141`, and `e9c3129` is the only commit that changed them: `promptFocus.ts`, all Modes, and the presets Auto, Why?, Clarify and Memory hook. Put those texts back (all or only some), keep every retired hash, and add the hashes of the texts being replaced, or devices that saved a copy keep the newer wording. The app version under each answer tells which prompts made it, so compare both sets with `check-answers.mjs` first.

**Testing prompts on the real Gemini** (done for all presets, December 2026). gemini.google.com answers signed out in the pre-installed Chromium. Google serves an older page, which could not connect there, or a newer one, which works: use a new browser context until the newer one comes, then load `/app` again for each prompt. Build the prompts from the app's own modules through Vite, with a test PDF of invented text, and read the answer through the "Copy response" button. Send one at a time. Which page comes is chance: when none of 14 new contexts gets the newer one (`[data-lexical-editor]`), wait and try again. Length limits in a preset work well; without them Management ran to 1,300 words.

**Simple presets** (`preferences.simplePresets`, off by default, December 2026). A preset is sent as one short question from `SIMPLE_QUESTIONS`, exactly as if it had been typed (`askPlainly`), so the Mode's exam point applies too. Drawings, Organize text, Test me and presets the reader edited keep their full prompt, and when one of those is chosen as well, all stay separate sections. Anything that needs a preset's text must use `presetInstruction`. Give a new built-in preset a short question as well, unless the app needs its layout. Tested on the real Gemini: short questions gave more natural answers with an exam point, but Management left out monitoring and bone protection, Differentials lost its table and What is this? grew from 50 to over 200 words.

**MRCP (Claude New)** is a trial Mode beside the original MRCP (December 2026), built in so that it reaches both devices. The owner may later want it to replace the original.

Presets live in `src/lib/presets.ts`: prompts, order, groups (the drawer tabs) and which ones appear in the unexpanded bar. Hiding or moving a preset stores a full copy of its text on the reader's devices, so **when you change a built-in prompt, add `hashPrompt` of the old highlight and quote text to `RETIRED_PROMPT_HASHES`**, or those devices keep the old wording. The same goes for built-in Modes and `RETIRED_MODE_HASHES` in `src/lib/modes.ts`. When you add or move a built-in preset, add the old order to `PREVIOUS_ORDERS`. Do not name an exam or national guideline in a preset; Modes do that.

iPhone: `trackVisibleViewport` in `src/lib/device.ts` keeps the chat above the keyboard, and pencil-only locks synced from the iPad are ignored. Inputs need 16px text on phones, or Safari zooms the page.

Safari cannot encode WebP from a canvas (it silently returns PNG), so always check `blob.type` and fall back to JPEG.

Colours come from CSS variables such as `var(--bg-surface)`, so both light and dark mode work. Touch targets should be at least 36px high.

## PassMedicine Compare

While the reader is on a page of The Essentials of MRCP (📘), this shows what PassMedicine (📗) adds to that lesson.

Files: `src/lib/passmed.ts` (logic), `src/components/PassmedCompare.tsx` (panel, setup, import), `supabase/migrations/20261223_passmedicine_compare.sql`.

**Data.** `mrcp-lessons.json` was made once from both books and imported through Settings → PassMedicine Compare. There are 1,568 lessons, stored in private Supabase tables:

- `lessons`: `volume`, `page`, `end_page` (page numbers **printed in the book**, 1 to 1703 across four volumes), `essentials_text`, `passmedicine_text`, `match`, `nearby_passmedicine`
- `lesson_notes`: finished comparisons, so each is made once
- `lesson_cards_done`: ticked cards

**How it works**

1. `preferences.passmed.books[fingerprint]` holds the volume and page offset of each PDF. Volume `0` means a combined or reordered PDF. The reader's real file is one of these, so `readBookPage` reads the printed number on each page and falls back to lesson headings.
2. Lessons covering that printed page are listed. The long text loads only when a lesson is opened.
3. "Make comparison" sends both texts to the selected API model if one is active, otherwise to the PC relay, then saves the note.
4. `findDroppedLines` warns when 📘 lines seem to be missing from the note.
5. "Extras only" filters the saved note with `extrasOnly`. It makes no AI request.
6. Text in the panel can be highlighted and asked about. This makes a normal thread with `lessonAnchor` set and empty `rects`: the mark is found again by its words, and the AI gets the lesson text around it instead of the PDF page. If Regenerate rewords a line, its mark goes but the thread stays in the thread list.

**Searching it** (December 2026; the owner asked for exactly this split). `src/lib/passmedSearch.ts`.

- The main search (`usePassmedExtras.ts`, switch `passmedSearch`) finds only what is **not in the book**: 📗 Extras and ⚠️ lines of finished comparisons, and the "Not in this lesson" cards. A lesson without a comparison gives no Extras, because nothing says what is new in it. These hits have `lesson`, and their `page` is the number printed in the book, so they are a list of their own and page filters are translated by `printedRange`.
- The panel's own search (`PassmedSearch.tsx`, the magnifier) covers **all** of PassMedicine. Its text is several megabytes, so it is fetched only when that search is first used, and kept until the app closes.
- A result opens its lesson through `LessonFind`. `showFound` marks the words with the browser's `CSS.highlights`, which leaves the text alone, because highlights there are found by counting it. Only a result of the main search moves the book (`findPdfPage`).

**Agreed behaviour**

- Everything is behind the Settings switch, off by default. Off means no button, no panel and no requests.
- Labels: 📘📗 = both books, 📘 = Essentials only, `📗 **Extra:**` = PassMedicine only, ⚠️ = a difference in medical meaning. `extrasOnly` depends on these exact labels.
- 📘 keeps its exact order and wording. The books are compared **by meaning**: the same fact in different words is never an Extra.
- No explanations or outside knowledge in the note.
- The panel sits beside the book, or below it when space is tight. It must never cover the page.
- `SAME_TOPIC` lists PassMedicine sections that belong inside a lesson's comparison. The other `nearby_passmedicine` items are separate topics, shown as "Not in this lesson" cards.
- When the comparison prompt changes, raise `NOTE_RULES`, so older notes offer Regenerate.

**Known limits**

- Text inside book figures is missing, and tables are stored as plain text.
- Matching was checked by sample, not lesson by lesson. Lessons marked `check` are less certain.
- The lesson list is not stored on the device, so the feature needs a connection.

**Idea not built yet:** adding the lesson's PassMedicine text to normal highlight threads, so any answer can include 📗 Extras.

## Parked for later

The owner wants these kept in mind but not started (December 2026). Do them only when asked:

- **Zooming on whiteboards is still clunky on the owner's iPad** (December 2026), after the update that only stretches the board during a pinch (`useBoardView.ts`, `liveInk.ts`). The tests in Chrome showed a large gain that the iPad did not, so do not trust them for this: first find out on the iPad when it happens (during the pinch or after lifting, with or without pictures, how full the board is). Not yet tried: showing a picture of the ink during the pinch, and moving the board without a React render for each move.
- **AI enhancement of sketches** (step 6 of the annotations plan). The owner decided it is not worth it for now (December 2026). Nothing was built.
  - The idea: the AI decides by itself whether a sketch is a flowchart or pathway (rebuild as a diagram) or a picture such as anatomy (redraw as an image), with a way to override it. The original always stays beside the AI version, which is marked as AI-made.
  - The PC relay only sends text to Gemini, though it brings pictures back. The extension would first need to attach the sketch. Not tested: whether Gemini accepts and redraws an upload in a Temporary Chat.
  - Diagrams need no image model: a model that can see images lists the boxes and arrows, and the app can draw them as its own editable ink shapes. The free Gemini key may be enough when the PC is off (not tested).
  - Redrawn pictures would go through the relay, within Gemini's daily limit. Image models through the API appeared to be paid only; Google's own pages could not be opened to confirm it. Ask before using a paid one.
- **PassMedicine extras in normal AI chats** (the idea at the end of PassMedicine Compare above).
- **Modes do not sync between devices.** `cloudSync.ts` reads and writes a `study_modes` table that does not exist in the live database, and skips it silently. Only Modes the owner created or edited are affected; the built-in ones are in the app. The fix is a new migration creating the table with owner-only row level security. The owner chose to leave it for now (December 2026), so do it only when asked.

## Annotations plan

One step at a time. The owner tests each on the iPad (A2051, the 2nd generation Pencil, which has pressure) before the next starts. They may publish the app one day, so keep every Pencil model, fingers and the mouse working.

1. **Typed notes: built** (December 2026). `HighlightThread.notes`, `src/lib/notes.ts`, `ThreadNotes.tsx`. Every Note button opens a new note large at once, ready to write (the owner asked for this): from the toolbar as a whole-page note, which "Badge" then places. On a highlight, the note begins in the big store and an effect in `App.tsx` gives the highlight its small copy. Notes are never sent to the AI; "Use in chat" only fills the question box. A highlight with a note counts as used, so the eraser leaves it alone. Notes merge one by one between devices, and deleted ones stay as empty markers.
2. **Drawing on the page**, as its own ink layer, never stored as highlights.
   - 2a and 2b: **built** (December 2026). Pen, marker, whole-stroke eraser, undo, redo, "Draw only" (highlights locked) and "Both", show/hide switches. `src/lib/ink.ts` (strokes and geometry), `inkStore.ts` (saving, undo, sync), `inkTools.ts` (tool choices, kept per device), `InkLayer.tsx`, `InkToolbar.tsx`.
   - Ink is saved one stroke at a time in its own IndexedDB database, `marginmd-ink`, and synced through the `ink_strokes` table (`20261225_ink_strokes.sql`, run by the owner). Without that table, drawing still works on the one device and the toolbar says so. Erased strokes stay as empty markers. Points already include pressure, for the later pens.
   - In "Both", a finger tap or a mouse click opens a highlight. The Pencil always draws, so dotting an i over a highlight never opens a chat.
   - 2c. The owner tests the feel of the Pencil before more is added.
   - 2d. Shape recognition: **built** (December 2026). Keep the pen still at the end of a figure to snap it (one undo gives the drawing back), or use "Make shape" afterwards, which also joins a figure drawn in several strokes. `src/lib/inkShapes.ts`, plain geometry, no AI. Lines, arrows, circles, ovals, triangles, squares, rectangles, diamonds and other four-sided figures. When unsure it changes nothing. A shape is saved as a normal stroke with doubled corner points, so it needs no database change.
   - 2e. Extra tools, explained in plain words because the owner does not know what is available.
     - **Fountain pen: built** (December 2026). Thicker with pressure; from speed when a pen, finger or mouse has no pressure. Saved as `tool: 'pen'` with `nib: 'fountain'`, because a device on an older version drops strokes whose `tool` it does not know. Do the same for new pens.
     - **Lasso: built** (December 2026). Loop or tap to select, then move, resize, recolour, duplicate or delete, one undo each. Works within one page.
     - **Colours: built** (December 2026). Five in the bar, more in a second row, and the device's own picker; mixed colours are kept per device.
     - **Cover tape: built** (December 2026). Hides words until tapped, in every mode. Saved as `tool: 'marker'` with `nib: 'tape'`. `tapeBetween` fits it to the words, so no part of a letter shows. Which strips are lifted is never saved, so a book always opens covered.
     - **Partial eraser: built** (December 2026). "Part" beside "Whole line". `cutLine` splits a stroke into pieces, one undo for the lot. Tape is only removed whole.
     - **Sizes: built** (December 2026). One Size button opens a slider for the pen, marker or eraser. Shapes and text have theirs in the Outline and Text rows. Ranges are in `SIZES`.
     - **Text: built** (December 2026). `InkText.tsx`, `src/lib/inkText.ts`. A text box is `tool: 'pen'` with `nib: 'text'`, its two points being its corners. Any closed shape can hold `text`, which shrinks to fit. Call `layoutText` after changing the words, their size or the frame. The field is typed at 16px and scaled, because Safari zooms the page for smaller ones. Text only comes off whole.
     - **Ready-made shapes: built** (December 2026). `READY_SHAPES` and `readyShape`; "From my drawing" is the old "Make shape".
     - **Moving, resizing, turning: built** (December 2026). `src/lib/inkFrame.ts` does all of it, for one stroke in its own tilted frame or a group in a level one: `frameOf`, `resizeInk`, `rotateInk`, `flipInk`, `reshape`. Eight handles and a rotation handle; a line or arrow has only its two ends. Points of a turned shape are saved already turned, with `angle` beside them, so older versions and the eraser need nothing new. A text box's points stay level.
     - **Word-like formatting: built** (December 2026). `src/lib/inkFormat.ts`, `InkFormat.tsx`. Fill with strength, outline colour, thickness and dashes, text colour, Change shape, layers, flip. Layer order is `createdAt`. A shape must never lose fill, outline and words together, because it could not be found again. A shape with words cannot become a line or bracket.
     - Solid pen and marker lines are drawn as filled outlines (`nibPath`), not with an SVG `stroke`, because Safari leaves half-round holes in thick strokes. Chrome does not, so this cannot be seen in tests here.
     - Speed: the line being drawn is on canvases of its own (`src/lib/liveInk.ts`), never among the saved strokes, or every move of the pen paints all ink again. The small canvas must stay in place between strokes for the same reason. Its curve and thickness must match `nibPath`. Use `savedLook` for saved strokes, which works each out once. A test browser without a graphics chip copies every large canvas in each frame, so hide the PDF's before measuring.
     - New stroke fields must be added to `SYNCED` in `inkStore.ts`, or they do not reach the other device.
     - **Pencil, stamps, straight lines, My pens, moving ink: built** (December 2026), each with a switch. Pencil is `nib: 'pencil'` with grain from `pencilGrain.ts`, and tilt makes it wider. A stamp is a text box. Straight lines is the ruler, in More beside My pens. Cut or copy with the lasso, then Paste and a tap, works between pages, notes and boards (`startPlacing`, `placeInk` in `inkStore.ts`).
     - The bar is full at iPad width, also with something selected (it must stay within 1194px), so put new options in the "More" row.
   - Safari gives web apps pressure, tilt and hover. Squeeze, double tap and barrel roll did not appear to be available in December 2026; check again.
3. **Plain highlights and the Threads switches: built** (December 2026). Highlights with no chat, on the book, AI answers, side answers, the passage at the top of a chat or side chat, the reader's questions, notes and PassMedicine Compare.
   - A plain highlight is a normal `HighlightThread` with `plain: { color }`, so sync, backup and the eraser need nothing extra. **A thread with messages must never be plain**, or its chat could not be opened: both merges in `db.ts` enforce this. "Ask AI" clears `plain`.
   - One inside an answer or note has `replyAnchor`, empty `rects` and its parent's page. It is found again by its words. "Ask AI" there opens a side question; words in the owner's own notes have no "Ask AI". Deleting the chat deletes its marks, unless they have notes.
   - Files: `src/lib/plainHighlights.ts`, `PlainHighlightBar.tsx` (the small bar), `plainHighlightContext.ts`, `HighlightLooks.tsx`.
   - `preferences.highlightLooks` sets each kind to `band` (lower half of the words), `block` or `underline` (below the letters). `preferences.plainColorNames` gives a colour a meaning, and the Highlights tab in Threads filters by colour. A plain one has a margin badge only when it has a note.
   - Plain highlights are drawn over every AI one. On the same words as an AI one, a plain highlight becomes a bold strip at the feet of the letters (`STRIP` in `PdfPage.tsx`). Never put a line through or round the letters: the owner found that ugly. A tap opens the smaller of the two.
   - The AI / Plain switch in the toolbar and the last colour are kept per device. The toolbar must stay on one line from 1194px up, so measure it after adding anything.
   - `ThreadsSidebar.tsx`: This page / Whole book, and All / AI chats / Notes / Highlights.
   - A tap in the sidebar goes to exactly what was tapped: the highlight, the note (alone, in the thread's Notes view) or the message, through `focusMessageRequest`. The Notes tab has one card per note, mostly the note's own words.
   - Side chats (`SideQuestionThread`, opened from words in an answer) are stored apart from `threads`. `bookSideQuestions` in `App.tsx` holds all of them for the open book, refreshed by `subscribeSideQuestions`, so the sidebar and search list them. One whose thread was deleted stays in storage and is not listed.
4. **Bigger notes.** A note opens in a large window beside the page and holds text, image searches and whiteboards, any number of each.
   - 4a. **Built** (December 2026): badges anywhere on the page, notes for a whole page or a topic, the window with formatted text, fuller cards in Threads, search and backup. Settings are in `preferences.notes`, with the size of the badge in `badgeScale`; the part that can be tapped stays 36px.
   - 4b. **Built** (December 2026): pictures inside notes that behave as in Word, and previews of pictures and drawings. `src/lib/noteImages.ts` (the sheet, layout and wrapping), `useNoteSheet.ts` (keeps it laid out while writing), `useNoteImages.ts` (adding and removing), `NotePictures.tsx`, `StillInk.tsx`, `NotePreviews.tsx`, `src/lib/noteLook.ts`.
     - A search is a `search` block, which keeps the links of its results so it opens again for free. Each picture is its own `picture` block with `group` set to that search, so two devices never lose each other's pictures. Unknown kinds are kept as they are.
     - A picture lies anywhere: `at` holds its place and width as parts of the sheet's width, and `sheet` the width the words then keep. Words flow around it through invisible floats before the text field (`setBands`), never through anything inside the text. While writing, a picture follows the paragraph it began beside.
     - Pictures push each other down instead of overlapping (`apart` in `noteImages.ts`), unless `preferences.notes.pictureOverlap` is on. The one whose middle is higher stays.
     - New pictures go beside the line with the cursor, never automatically below a drawing.
     - Pictures without `at` come from the first version, which had rows between several text blocks. `sheetOf` and `placeRows` show them where they were, and the first change saves them in the new form. Keep that code.
     - Drawing on a picture (`preferences.notes.pictureInk`): `inside`, the default, keeps the ink on the picture's own page number below zero (`picturePage`), measured from the picture, so it moves and grows with it, and the note's own lines stop at its edge. `across` draws over the whole note. `adoptInk` gives a picture the ink drawn on it earlier, but never ink it was only moved over.
     - `ImageTools` in `ThreadImages.tsx` is the search and viewer for both threads and notes. A note's own search takes the note's column (`data-owner="note"` in `index.css`).
     - Previews lay the sheet out exactly like the window, so keep `StillSheet` and `NoteWindow` alike. Tape always covers in them, and a card whose note has tape shows the sheet instead of its words. Lists show such a note through `NoteWords`, so covered words are never given away as plain text.
   - Notes sync through the `book_notes` table (`20261226_book_notes.sql`). Without it they stay on the one device and the window says so. A device may only replace the cloud version it has seen (`seq`); otherwise it fetches, merges block by block and tries again.
   - A highlight's note opened large keeps the id of its `ThreadNote`, whose `text` stays a plain copy (`setNoteMirror`). It becomes a big note only when something is changed. If the highlight is deleted, the big note stays as a page note.
   - Tables (**built**, December 2026): `src/lib/noteTable.ts`, under More formatting.
   - Formatting: `NoteFormatBar.tsx`. New formatting must also be allowed in `noteHtml.ts`, or it is lost on saving.
   - Drawing on a note (**built**, December 2026) uses the same bar and `InkLayer`. Its strokes are in `ink_strokes` under `board:<note id>`, page `BOARD_PAGE` (0), or below zero on a picture. The note itself only holds a block of kind `ink`, whose `width` is the sheet's width at the first stroke: the words keep that width and are scaled, so ink stays on them.
   - Any HTML that enters a note must go through `cleanNoteHtml`. Notes are never sent to the AI.
   - Opening a chat below 1600px closes the note, because the chat waits hidden behind it.
5. **Whiteboards: built** (December 2026), inside notes and from a Whiteboard button beside Images in a chat. Pictures on them too.
   - A whiteboard is a `BookNote` with `board` (`BoardInfo`), saved in `book_notes` with `kind` `whiteboard` and its own sync cursor, so an older version of the app never sees it. Its strokes are in `ink_strokes` under `board:<id>`, page 0. No new SQL. `useBookNotes()` leaves boards out; use `useBoards()`.
   - In a note it is a block of kind `board`, placed and moved like a picture. `box` (what was drawn) gives the preview its shape and `typed` holds its typed words for search; `saveBoardLook` keeps both up to date.
   - Changing the shape or adding space (left, right, above, below) only changes `x`, `y`, `w` and `h`, never a stroke. A board can begin below zero, so ink can have negative coordinates: use the edges (`corner` in `InkLayer`, `setBoardEdges`), never 0. `boardSize` keeps every board at least as large as its ink. So nothing is ever cut or stretched.
   - The background buttons (`PaperButtons.tsx`: plain, dots, lines, squares) are on the board itself, beside the zoom, because the owner could not find them in the options. Notes have the same buttons in their bottom bar (`BookNote.paper`, `notePaperStyle`); its lines are as far apart as the lines of `.note-rich`, so change them together.
   - Previews are trimmed to the drawing. The background shows in them only if `preferences.notes.boardPaperInPreview` or the board's own switch says so. New boards start with the background used last, or blank (`preferences.notes.boardPaper`).
   - `BoardInfo.color` is the board's own colour (white or any other). Without it the board follows light and dark mode. `boardLook` says if it is dark, and then ink is shown light, whatever mode the app is in. The colour always shows in previews and is remembered for the next board.
   - `useBoardView` does its own pinch and pan, up to 30 times (`MOST_ZOOM`). Up to 8 times a line keeps its real size on the board; beyond that new lines get finer (`FINE_FROM`), and points are saved in tenths of a unit. It must not move the board while `[data-ink-busy]` is present or a pen is down. `InkLayer` gets `view` and paints only the part near the screen, because Safari struggles with very large SVGs.
   - While two fingers zoom, a board is only stretched (`drawn`, `near` in `useBoardView`) and drawn sharply once at the end. Keep heavy work out of that time.
   - Pictures: **built** (December 2026). `src/lib/boardPictures.ts`, `useBoardPictures.ts`, `BoardPictures.tsx`. They are `picture` and `search` blocks of the board's own note, with `at` in parts of 10,000 ink units (it may be below zero), and lie under the ink. With the pen away: tap, drag, pull a corner. They stay inside the board.
     - Unlike in notes, ink over a picture stays on page 0, so a label line can run from the picture onto the board. A stroke that lies mostly on a picture gets `on` (the picture's id, set in `inkStore.ts` when it is drawn or moved) and then moves, grows and is removed with it. Ink that a picture was only moved over does not get it.
     - Each change to a picture is a step of the ink's own undo (`changeWithInk`), with the ink it takes along.
     - `boardSize`, `reshapeBoard` and `drawnBox` take the boxes of the pictures as well as the strokes. Always pass both, or pictures are cut off.
   - Deleting a note deletes its boards, and Undo brings them back. Deleting a chat keeps its boards, listed under their page. An empty board is removed when it is closed.
   - Threads: a board has its own card (`looseBoards`), except one in a note, which shows on the note's card. The Notes tab filters by pictures or whiteboards.
   - Boards are never sent to the AI. Step 6, now parked, would have changed that.
6. **AI enhancement of sketches: parked** by the owner (December 2026). See "Parked for later".

## Working with the owner

The owner is a doctor, not a programmer. Explain in plain words, keep steps short and numbered, and say exactly what they need to do themselves. Say what you tested and what you could not. They usually test on the iPad and send screenshots.
