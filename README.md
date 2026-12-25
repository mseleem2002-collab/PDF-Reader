# MarginMD

A PDF reader for studying medical textbooks on an iPad with the Apple Pencil, and on a PC. Highlight a passage and an AI
chat opens beside it, tied to that place. You can also draw, write notes and use whiteboards.

React 19, Vite, TypeScript, Tailwind 4, PDF.js and Supabase.

```
npm install
npm run dev      # the app on this computer
npm run build    # checks the types and builds
npm run lint
```

- `CLAUDE.md`: how the project is built, its rules and its plans
- `marginmd-relay-extension/README.md`: the Chrome extension for the PC relay
- `supabase/migrations/`: SQL to run by hand in Supabase, in the order of the dates

Never commit book text, PDFs or keys: this repository is public.
