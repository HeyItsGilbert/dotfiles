# Local setup notes

- The win98 layout is unwanted. Herdr reinstalls shipped layouts on every start, so deleting
  `layouts/win98.json` doesn't stick. Instead it is skipped: `ctrl-shift-l` runs
  `mod.open:layout-next` (cycles layouts minus `SKIPPED`), and `my-palette` filters it via
  `SKIPPED_LAYOUTS`. Add other unwanted layouts to both sets. `my-palette` also skips `main`
  ("Herdr"); `ctrl-shift-l` still cycles through it.
- Config syncs through chezmoi (`~/.local/share/chezmoi/dot_config/herdr-app`). After editing a
  synced file here, `chezmoi re-add` it (or `chezmoi add` for new files) and commit.
