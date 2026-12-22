# Windows overlay test report

After building from the repository root, start PoE 2 and run this in PowerShell 7 with the actual display mode.

```powershell
pwsh -File scripts/overlay-check.ps1 -GameMode Borderless
```

The script runs the isolated Electron smoke test and prints a Markdown checklist. It exits with code 1 if smoke failed, the build is missing, the mode is unknown, fewer than two displays are available or no matching game window was found. A matching process is only a hint. Confirm the window is PoE 2.

Launch the desktop app separately. Repeat each row at 100%, 125% and 150% scale. Record the real resolution and scale for each monitor since reported bounds can be virtualized. Include a display left of the primary if available. Move the game, then confirm the overlay tracks the new client area. Check the saved layout again after restart and after removing a monitor. Record the original display configuration and restore it after testing.

Replace Untested only with observed results. Include the commit, app version, display mode and reproduction steps in #18. Remove account names and private clipboard or chat contents before sharing. The script never posts the report or changes display settings.
