---
name: verify
description: Check that a change to Shogan Auto Refresh works, on a separate copy in a hidden browser. Use after any change to the extension, before saying it's done, committing or releasing.
---

# Check Shogan Auto Refresh

1. From the project folder run `node .claude/skills/verify/check.js`. It runs the project's tests, loads a copy of the extension in a hidden browser, refreshes a small local page on a 5 second timer, checks that Stop works, and lists errors.
2. **Open the pictures it names and look at them.** No errors only means nothing crashed.
3. Try the change itself: `--do "document.querySelector('...').click()"` runs JavaScript in the popup, prints its answer, then takes the picture. Also try one bad input. This skips the timer check.
4. Tell Shogan what was tested and what wasn't.

## Limits

- It uses Playwright's test browser with a blank profile, not Vivaldi or Shogan's saved pages. How the icon and countdown look in Vivaldi's toolbar needs a look by Shogan.
- Long timers, computer sleep and restarting the browser aren't tested.
- Vivaldi keeps the old version until **Reload extension** is pressed in the popup.

Needs Node and Playwright: `npm install -g playwright`, then `playwright install chromium`.

`extension-browser.js` is the same file in KickKeeper. Fix both.
