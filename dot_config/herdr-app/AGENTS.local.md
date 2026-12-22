# Local setup notes

- The win98 and main ("Herdr") layouts are unwanted. Herdr reinstalls shipped layouts on every
  start, so deleting their files doesn't stick. Instead they are skipped: `ctrl-shift-l` runs
  `mod.open:layout-next` (cycles layouts minus `SKIPPED`), and `my-palette` filters them via
  `SKIPPED_LAYOUTS`. Keep both sets in step.
- One personal layout per machine: `work` (with the local-only `morning` and `br-usage` mods) on
  work machines, `home` everywhere else. `.chezmoiignore` picks by the chezmoi `email` data
  (`@tesla.com` = work). Ignoring doesn't delete an existing copy: when a machine switches type,
  or on a machine set up before this rule, delete the other layout's JSON by hand.
- Config syncs through chezmoi (`~/.local/share/chezmoi/dot_config/herdr-app`). After editing a
  synced file here, `chezmoi re-add` it (or `chezmoi add` for new files) and commit.
