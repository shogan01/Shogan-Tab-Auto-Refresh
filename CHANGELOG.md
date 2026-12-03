# Changelog

## 4.5.0 — 2026-12-03

### New dropdown design
- Introduced the approved Floating Digits layout in silver and graphite, with a larger Josefin Sans timer, icon watermark, and soft cool glow.
- Added a single-line AUTO Refresh header and centered the Start/Stop button label.
- Polished the metallic interval buttons and hover states; the selected interval uses heavier bold text and an underline.
- Replaced the main option checkboxes visually with metallic sliders while retaining native keyboard behavior.
- Removed the visible Countdown label and kept “until the next refresh” below the digits. Status remains available to assistive technology.
- Kept custom intervals, page editing, history, reload, and existing refresh behavior connected to the real controls.

### Compatibility and validation
- Interval buttons wrap for enlarged text; reduced-motion and forced-color preferences are supported.
- Popup, fallback navigation, enlarged-text, and background change-detection checks passed.
- No new permissions. Previous style and Classic design remain available; release 4.4.7 retains the prior red metallic design as a full fallback.
- Reload an updated local installation, or extract the release ZIP and load its folder through the browser extensions page.


## 4.4.7 — 2026-11-09

### Fixed
- Keep the toolbar countdown numeric during refresh instead of briefly replacing it with a refresh symbol.
- Reapply the badge when page loading starts; resume the countdown when loading completes.

### Maintenance
- Remove superseded theme declarations while preserving the current appearance.
- Remove a redundant timer redraw and an obsolete stylesheet version marker.
- Use an isolated Chromium browser for automated popup tests instead of requiring Edge.
- Add regression coverage for the badge during reload, countdown restart, and stopping.

### Updating and fallback
- No new settings or permissions. Existing timers, saved pages, and fallback designs are retained.
- Reload an updated unpacked installation. For a downloaded installation, extract the new ZIP and load its folder through the browser's extensions page.
- Release 4.4.6 remains available as a fallback.

Earlier release notes are available on the repository's GitHub Releases page.
