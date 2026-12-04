# Security

## Reporting a problem

Please report security or privacy problems privately through GitHub's **Report a vulnerability** option on this repository's Security tab, rather than in a public issue. Include steps to reproduce and the browser you used.

## How Browza handles data

- Browza doesn't collect any data. There are no accounts, analytics, or tracking.
- Models run in the browser. Chats, attachments, and settings are stored only in the browser's site storage.
- In Online mode, a short search query is sent to Mwmbl when a question needs the web. Nothing else leaves the device.
- Search result links are checked before they're shown, and only `http` and `https` links without embedded credentials are allowed.
- The site sends a content security policy and cross-origin isolation headers (see `vercel.json`).
