# git-branches

VS Code extension that adds a «Ветки» (Branches) section to the built-in Source Control container.

## Commands

- `npm run check-types` — TypeScript typecheck.
- `npm test` — unit + integration tests on temporary Git repositories.
- `npm run build` — bundle `src/extension.ts` to `dist/extension.js`.
- `npm run vsix` — package `git-branches-0.1.0.vsix`.
- `code --install-extension git-branches-0.1.0.vsix --force` — local install.

## Architecture

- `src/git/runner.ts` — `execFile` wrapper, no shell, no argument interpolation.
- `src/git/parse.ts` — pure parsers (for-each-ref, upstream track, name-status -z).
- `src/git/refs.ts` — repository model (HEAD, local/remote branches, tags).
- `src/git/commands.ts` — Git operations.
- `src/branches/*` — tree provider, native TreeItems, command handlers.
- `src/compare/provider.ts` — `git-branches:` content provider and diff picker.

## Gotchas

- The view must be contributed under `"views": { "scm": [...] }`. Using `workbench.view.scm` or `workbench.scm` makes VS Code move the view into Explorer.
- Keep the UI native: `TreeItem`, `ThemeIcon`, theme colors. No webview, no custom rendering.
- User-facing strings are Russian; identifiers and code comments are English.
- When changing behavior, update `README.md` (it is the product spec) and `CHANGELOG.md`.
