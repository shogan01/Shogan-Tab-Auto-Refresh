# Changelog

## 4.7.0 — 2026-12-30

### Security and privacy
- A page reached by submitting a form is opened fresh instead of reloaded, so the form is never sent again.
- The extension no longer has access to every website. "Tell me when it changes" asks for one site at a time, and nothing else needs it.
- Clear all also removes switches saved on pages that were never started, and the addresses of pages that tabs have left. A stopped page is remembered without its address. Running timers keep their page until they are stopped.
- Anything after "?" in an address is hidden in the popup and the icon's tooltip. Edit still shows the full address.
- Names and passwords in an address are never saved.
- Pages started in a private window are not saved, and the switches of saved pages can't be changed from one. Removing pages and Clear all still work there.
- Damaged saved entries are skipped, so they can't cause fast refreshing, stop other timers or break the popup.
- Commands are only taken from the extension's own popup, and web pages can't reach what is saved.

### Changed
- A page that can't be reached is tried less and less often, up to 5 minutes apart, then normally again once it loads. The same happens when a site answers with an error such as "too many requests", but only on sites the extension may read.
- "Also jump to that tab" jumps at most once every 5 minutes for each tab, even if its timer is restarted. Changes in between show NEW on the icon.

### Fixed
- Leaving a page that is stuck loading no longer sends the tab back to it.

### Compatibility
- Saved pages, times and switches are kept. For pages that already use "Tell me when it changes", turn it off and on once to allow it.
- One new permission, webNavigation, is used only to tell whether a page came from a form or failed to load.
- The timer, popup and update from 4.6.1 were checked in Chromium, and the popup was tried in Vivaldi.

## 4.6.1 — 2026-12-30

### Changed
- The button at the top now says Themes and opens a drop-down over the page, with a small picture of each one. Blades is the theme that comes up first; a theme already picked is kept.
- Starting by itself is off for new pages until it is switched on. Saved pages keep their setting, and a second tab of a page that is already running no longer starts another timer.
- The status just says Running, however the timer was started.

### Fixed
- Removing a recent page, or Clear all, can be undone.
- Addresses keep the part after "#". Parts such as "#/inbox" count as pages of their own.
- A saved page opens showing its saved interval.
- Switches set before the first Start are kept.
- Keyboard focus moves to the next useful button after Start, Stop, Use this page and removing pages.
- Choosing another page uses that page's own time and switches, or 1 minute if it was never started. A time picked by hand is kept.
- Tabs that can't be refreshed, such as browser pages, say so.
- The change check waits 4 seconds for text that loads late, and up to 8 if the page is still blank, or less on short timers. It says when a page has no text.

### Compatibility and validation
- No new permissions. Saved pages, their times and their switches are kept.
- Popup, themes, enlarged-text, undo and change-detection checks passed on the release ZIP and project in Chromium, and the popup was tried in Vivaldi.
- To update, extract the ZIP into the folder already in use, replacing the files, then press Reload extension. Loading it from a different folder starts with no saved pages.
- Release 4.5.0 remains available as a full fallback.

## 4.6.0 — 2026-12-30 (released as part of 4.6.1)

### New
- Four themes based on the Shogan Spark: Blades, Split, Fuse and Steel. They share one page and one set of controls.
- New icon, Turning Spark: the Spark as two refresh arrows around its star. Used on the toolbar and the extensions page.
- Running now lists every timer, with a button to go to or stop each one.
- The popup is under 600 pixels tall, shows its version, and shows the page's title with its address.
- Long timers count in hours and minutes, and digits no longer shift as they count.

### Fixed
- Stop lasts when the same tab is reloaded, until Start is pressed. Other tabs still auto-start.
- A tab that is redirected or goes to another page says why its timer stopped, with a "!" on the icon and a button to go back.
- A page that never finishes loading is tried again after 30 seconds instead of sticking at 0.
- The countdown keeps its time when the browser restarts the extension in the background.
- The popup always shows the page and interval that are really running. A new interval applies straight away.
- Blank, negative and too-short times, and text that isn't an address, are explained beside the box and never started.
- Changes to saved pages made at the same moment no longer overwrite each other.

### Changed
- The digits are dim with "Stopped" under them when no timer is running, and Stop looks different from Start.
- "Open tab when page changes" is now "Tell me when the page changes": a NEW badge until you look. Jumping to the tab is a separate choice, and a page that always changes jumps only once.

### Removed
- The silver Floating Digits design, Previous style and Classic design, with their fonts.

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
