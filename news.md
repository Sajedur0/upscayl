---
title: Upscayl News
version: 2025.12.15
dontShow: false
---

# Upscayl News 🎉

## v2.15 is out! 🥳

Upscayl 2.15 brings a refreshed interface, improved upscaling stability, and
a number of quality-of-life fixes across the app.

### What's new

- **Refreshed UI** — a cleaner, more polished interface across the app.
- **Improved progress reporting** — the progress bar and live log now parse
  upscayl-bin output more reliably, including non-numeric progress lines.
- **Better error handling** — failed upscaling runs are detected and reported
  more accurately, and the app recovers cleanly instead of hanging.
- **Security hardening** — the renderer process no longer has direct Node
  access enabled; all main-process features go through the secure preload
  bridge.
- **Custom model folders** — security-scoped bookmark resources are now always
  released after reading custom models, avoiding resource leaks on macOS.

### Upgrading

Just download the latest release from the
[releases page](https://github.com/upscayl/upscayl/releases/latest) and
replace your existing installation. Your settings and custom models are
kept.

Thanks to everyone who contributed, reported issues, and supported the project! ❤️
