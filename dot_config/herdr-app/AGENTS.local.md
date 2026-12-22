# Local setup notes

- The win98 and main ("Herdr") layouts are unwanted. Herdr reinstalls shipped layouts on every
  start, so deleting their files doesn't stick. Instead they are skipped: `ctrl-shift-l` runs
  `mod.open:layout-next` (cycles layouts minus `SKIPPED`), and `my-palette` filters them via
  `SKIPPED_LAYOUTS`. Keep both sets in step.
- Config syncs through chezmoi (`~/.local/share/chezmoi/dot_config/herdr-app`). After editing a
  synced file here, `chezmoi re-add` it (or `chezmoi add` for new files) and commit.
