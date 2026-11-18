# Platform

Everything that runs, ships or checks AgroSyntra; none of it is part of the product's code.

| Folder | What |
|---|---|
| [`scripts/`](scripts) | Windows: `start-all.ps1` (installs, migrates, starts the servers), `auto-update.ps1` (keeps the folder in step with GitHub), `phone-link.ps1` + `online-server.mjs` (the online link: landing page at `/`, the app beside it), smoke checks |
| [`deploy/`](deploy) | `cloud/`: a server that sets itself up from a cloud-config and updates itself; `backup/`: nightly backups and restore |
| [`docs/`](docs) | architecture, API, deployment, security, testing, design system |
| [`e2e/`](e2e) | Playwright tests on desktop, tablet and phone, in English and Arabic: start the stack, then `npm test` |
| [`ml/`](ml) | training and export of the plant-disease models shipped in `Frontend/public/models` |
