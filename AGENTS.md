# TabStack: instructions for AI coding agents

TabStack is an Edge (Manifest V3) extension: a side pane with notes and tasks for every tab and tab group, synced two-way with Todoist. Plain JavaScript ES modules, no build step and no runtime dependencies. User-facing behavior and the Todoist mapping are in [README.md](README.md); read it before changing sync or naming.

## Layout

- `manifest.json`: name and description come from `_locales` (`__MSG_extName__`). Bump `version` for every store submission.
- `src/background.js`: service worker. Binds live tabs and groups to records, applies edits from the pane (`ops`), and schedules sync (`syncOne`, `syncAll`).
- `src/sidepanel/`: the pane (`Pane` class, Settings, dialogs). It talks to the service worker only through `chrome.runtime.sendMessage({type, ...})`, handled by `ops` in `background.js`.
- `src/lib/sync.js`: the two-way merge of one record with Todoist. It has no browser dependencies, so `test/sync.test.js` runs it in Node against an in-memory fake Todoist.
- `src/lib/markdown.js`: bold and italic in notes and task titles (CommonMark emphasis, one line at a time) and what Ctrl+B and Ctrl+I change. No browser dependencies either; `test/markdown.test.js` runs it in Node.
- `src/lib/todoist.js`: Todoist API v1 client. `src/lib/auth.js`: sign-in through dynamic client registration and PKCE.
- `src/lib/store.js`: records in `chrome.storage.local` (`rec:<key>`); tab and group bindings (`g:<id>`, `t:<id>`) in `chrome.storage.session`.
- `src/lib/i18n.js`, `src/lib/todoNames.js`: messages, plurals, right-to-left, and the localized Todoist project and task names.
- `_locales/<locale>/messages.json`: all UI text. `store/`: store listing images and descriptions (not shipped). `scripts/package.ps1`: builds the store zip.

## Commands

- `npm test`: unit tests (Node 20+) for sync, formatting, and translations. Run after every change.
- `npm run package`: builds `dist/tabstack-<version>.zip` with only the runtime files.
- Try it: `edge://extensions`, Developer mode, Load unpacked, select the repo root. Reload the extension after changes; reloading also runs a full sync (`syncAll({everything: true})`).
- UI checks: drive Edge with Playwright (`chromium.launchPersistentContext('', {channel: 'msedge', args: ['--disable-extensions-except=<repo>', '--load-extension=<repo>']})`), open `chrome-extension://<id>/src/sidepanel/sidepanel.html`, and dismiss the setup dialog with **Not now**. Keep Playwright out of `package.json`; install it in a temp folder. Check light and dark mode, and a narrow and a wide pane.

## Sync rules

- A record is a tab group or a tab. In Todoist, each record is a task in one project; a tab's task is a subtask of its group's task, and todos are subtasks of their record's task. So a group task's subtasks mix its own todos and its tabs' tasks: `syncRecord` tells them apart with `tabTaskIds` and `isTabTaskName`. Never treat a tab task as a group todo, and never delete one while syncing a group.
- Conflicts: a field changed here since `lastSyncAt` wins; otherwise a Todoist change (its `updated_at` differs from the stored `remoteModified`) is pulled. Keep `isDirty` in step with any new locally edited field.
- New todo fields must cope with records saved by older versions, where the field is missing. Missing means unknown: don't overwrite the Todoist value, and fill the field in from Todoist (see `due` and `withDue` in `sync.js`).
- Todoist task and project names are found by ID, then by name in any bundled language, including earlier formats (`*Legacy<n>` messages). When changing a name format, add the old one as a new legacy message rather than replacing it, so existing tasks are renamed instead of duplicated.
- Todoist API: completed tasks aren't listed but can be fetched by ID; the API's priority 4 is the UI's P1 (the star); `due_date` sets a full-day date and `due_string: "no date"` clears it; access tokens last an hour and refresh tokens rotate.
- Every sync bug fix gets a test in `test/sync.test.js` that fails without it. Extend the fake Todoist to behave like the real API when needed.

## UI conventions

- Styled after Microsoft To Do: cards, round checkboxes, the group's color as `--accent`. Use the CSS variables in `sidepanel.css`, never fixed colors, so dark mode and group colors work. Icons are inline 20x20 SVGs in `ICONS` in `sidepanel.js`.
- Use logical CSS properties (`margin-inline-start`, `inset-inline-end`) and `dir="auto"` on user text, so right-to-left languages mirror.
- Text boxes size themselves with `autoGrow`. A `flex: 1` textarea inside a column flexbox ignores that height; give it `flex: none`.
- `renderTodos` doesn't redraw while a task title is being edited or a date picker is open (`editingTitle`), and restores focus to the same button after a redraw. Keep that when adding controls to a task row.
- Notes and task titles are Markdown, as Todoist keeps them. `FormattedText` shows a textarea's bold and italic in a copy (`.md-view`) while it isn't focused; call its `render()` after setting the textarea's value in code. Text boxes get Ctrl+B and Ctrl+I from `addFormatKeys`.
- Edge's default extension-page CSS shrinks body text, so the pane sets its own font size.

## Localization

- Every UI string is a message in `_locales/en/messages.json` with a `description` for translators. Add the key to all 11 locales (`SUPPORTED_LOCALES` in `src/config.js`) in the same change; `npm test` fails on a missing key, a placeholder mismatch, or a `**bold**` mismatch. Only `en` has descriptions.
- Use `t(key, ...subs)` and `tp(key, count)` (plurals: `<key>_one`, `<key>_other`, and so on); format dates and numbers with `Intl` and `uiLanguage()`.
- The locale files round-trip through `JSON.stringify(obj, null, 4)` plus a trailing newline, LF line endings. Edit them with a Node script or the edit tool, not PowerShell `Set-Content`, which changes encoding and line endings.
- Non-English text is machine translated; say so when you add some.

## Privacy and store

- The extension has no server and sends data only to Todoist. Don't add analytics, remote code, or new hosts or permissions without updating [PRIVACY.md](PRIVACY.md) and the store's permission justifications.
- Store descriptions live in `store/descriptions/<locale>.txt`, with `en.txt` as the source. A user-visible feature should be reflected there in all languages.

## Before you finish

- `npm test` passes, and UI changes have been checked in Edge in light and dark mode.
- README.md describes any changed behavior, especially the Todoist mapping and known limitations.
- For a store release, bump `version` in `manifest.json` and `package.json`, then run `npm run package`.
