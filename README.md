# Shogan Auto Refresh

A lightweight Chrome extension that automatically refreshes selected web pages at custom intervals.

Shogan Auto Refresh was built to stay simple: choose a page, choose a timer, start it, and let it run.

## Features

- Refresh pages at preset intervals from **5 seconds to 10 minutes**
- Set a **custom refresh interval**
- Choose a specific page URL to monitor
- Continue refreshing while the tab is in the background
- Live countdown on the extension toolbar badge
- **Recent pages** history
- Remembers the last refresh interval used for saved sites
- Optional **Auto-start** when a saved page is opened
- Start or stop refreshing at any time
- Stores settings and history locally in Chrome
- Compact popup with a large countdown that shows whether the timer is stopped, running or waiting
- Four themes to choose from, behind the **Themes** button: **Blades**, **Split**, **Fuse** and **Steel**
- **Running now** lists every timer, with a button to go to or stop each one
- Reload extension directly from the popup
- Optional **Tell me when the page changes**: a NEW badge on the toolbar icon, off by default for each page. **Also jump to that tab** brings it forward too
- Says why when a timer stops because the tab went to another page
- No account, subscription, or external service required

## Current Version

**4.7.0**

## Installation

1. Go to the latest GitHub release.
2. Download **`Shogan-Auto-Refresh-v4.7.0.zip`** from the release assets.
3. Extract the ZIP to a permanent folder.
4. Open Chrome and go to `chrome://extensions`.
5. Enable **Developer mode**.
6. Click **Load unpacked**.
7. Select the extracted folder that contains `manifest.json`.
8. Pin **Shogan Auto Refresh** to the Chrome toolbar if desired.

> Do not delete or move the extracted extension folder after loading it into Chrome.

## How to Use

1. Open the page you want to refresh.
2. Click the **Shogan Auto Refresh** toolbar icon.
3. Confirm or enter the page URL.
4. Choose a refresh interval.
5. Click **Start refreshing**.

The extension will keep refreshing the selected page until you stop it or navigate away from that saved target.

### Recent pages and Auto-start

When you start refreshing a page, Shogan Auto Refresh remembers the page and its last timer. Auto-start is off until you turn on **Start when I open this page**.

Saved pages appear under **Recent pages**. Auto-start can be enabled or disabled for each saved page.

When Auto-start is enabled, opening that exact saved page will automatically restart its remembered refresh timer.

## Important Notes

- Shogan Auto Refresh is currently installed as an **unpacked Chrome extension**.
- The **5-second option** is intended for unpacked / Developer Mode installs.
- Chrome may delay refreshes while the computer is sleeping. Refreshing resumes after the computer wakes.
- Site history and settings are stored locally in Chrome.

## Updating

When a new version is released:

1. Download the new release ZIP.
2. Extract it into the folder you already use, replacing the files there.
3. Open the extension and press **Reload extension**.

> Removing the extension, or loading it from a different folder, clears its saved pages and settings.

## Privacy

Shogan Auto Refresh does not require an account or external service. Its saved site history and settings are stored locally by Chrome.

- Up to 12 recent pages are kept until you remove them or press **Clear all**. Pages started in a private window aren't saved.
- Addresses are saved in full so the right page can be refreshed, but anything after "?" is hidden on screen unless you press **Edit**.
- It can't read any website until you turn on **Tell me when it changes**, which asks for that one site. It keeps only the length and a fingerprint of the page's text.

## Releases

Stable versions are published through the repository's **Releases** section.

## Project Goal

Keep automatic page refreshing straightforward, useful, and free without unnecessary complexity or subscription features.

### Page changes

The check compares the text of the page after each refresh, so clocks, ads and counters count as changes. A page that changes every time only jumps forward once. It waits a few seconds for text that loads late (less on short timers), but can miss changes that are only pictures or that load after that. Page text is never stored, only a short fingerprint of it.

## Release history

See [CHANGELOG.md](CHANGELOG.md) for fixes, changes, and update notes.
