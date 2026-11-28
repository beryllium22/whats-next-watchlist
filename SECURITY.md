# Security policy

## Supported versions

Security fixes are issued for the latest published release of Whats Next. Older portable-folder builds are not patched in place; update by extracting a newer release and copying your closed **Data** folder, as described in the README.

## Reporting a vulnerability

Please use [GitHub private vulnerability reporting](https://github.com/beryllium22/whats-next-watchlist/security/advisories/new) on this repository. Do not open a public issue, pull request, or discussion for a vulnerability.

Include the affected version or commit, what you observed, and enough detail to reproduce it. Do not attach real library backups, watch history, notes, or API keys.

We aim to acknowledge a report within 7 days and to follow up with a fix plan or a request for more information. Timing can vary with the issue and with available review time.

## Data and credentials

Whats Next is local-first. Watch history, notes, playlists and backups live in the app folder (or in the browser profile for the development build). Backups are not encrypted. Optional TMDB and OMDb credentials stay in memory for the current session and must not be committed or written into a backup, the library, or source control.
