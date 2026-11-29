# Contributing

Thanks for taking a look! This is a small, dependency-free DSH plugin — the best way
to help is a focused issue or a small PR.

## Development setup

```bash
git clone https://github.com/yongzhangwhu/dsh-autoharness.git
cd dsh-autoharness
node --version        # needs >= 20

# link it into a DSH profile so you can try changes in the real UI
dsh plugin --profile <profile> add file:"$PWD"
```

- Host half (`index.js`) changes require a DSH restart.
- Client half (`client.js`) is loaded by the DSH web client; refresh the page after
  editing. There is no build step — keep it a plain browser module.

## Tests

```bash
npm test        # panel harness + host route harness, uses test/fixtures/demo-runs.json
```

Both harnesses are self-contained: they stub React, `fetch` and `os.homedir()`, so
they never touch your real `~/.dsh/autoharness-runs.json`. Please add a check to
`test/panel-harness.mjs` when you change panel behaviour, and to
`test/host-routes.mjs` when you change a route or the run store.

To inspect the rendered panel without DSH:

```bash
node test/render-preview.mjs test/out/run-detail.html   # then open the HTML file
```

## Ground rules

- **No personal data in the repo.** Screenshots and fixtures must use the fictional
  runs in `test/fixtures/demo-runs.json`. Never commit `~/.dsh/autoharness-runs.json`
  or previews rendered from real task text.
- **No new runtime dependencies.** The host half must stay installable as a plain
  package; the client half must stay a single browser module (no bundler).
- **Stay within the DSH plugin API** (`tools`, `webServer`, client slots); do not
  reach into DSH internals.
- Keep the panel usable at ~400 px width — it lives in the sidebar.
- Code style: ES2019-compatible syntax, `var`-free is not required but match the
  surrounding file; the UI strings are Chinese, keep them consistent.

## Pull requests

1. Open an issue first for anything larger than a bug fix or a small polish.
2. Keep the change focused; update `README.md` / `README.zh-CN.md` and `CHANGELOG.md`
   when behaviour changes.
3. Run `npm test` and paste the summary in the PR description.
4. If the change affects the panel, include a screenshot rendered from the fixture.

## Reporting bugs

Please include: DSH version, Node version, the run's `status` and the panel page you
were on, and — if it is an execution problem — the `error` / `stack` shown in the
task detail view. Redact anything private before pasting.
