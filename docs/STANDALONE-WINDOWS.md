# Windows delivery

The earlier single-EXE 0.2.0 build was **no-install**, but kept its library in `%APPDATA%\whats-next` and self-extracted its runtime into Windows Temp. That is not the self-contained folder requested for the current distribution.

The current download is the **PortableFolder Windows x64 ZIP** on the repository's [GitHub Releases page](https://github.com/beryllium22/whats-next-watchlist/releases): a complete app folder with its own **Data** directory. Choose that asset, not GitHub's automatic Source code archives. See [portable folder usage, migration, updates and storage](PORTABLE-FOLDER.md) for the current filename and instructions.

To bring an older library forward, export from the old version and import through the new version's settings. The old profile is not silently copied, moved or deleted. Keep the complete new folder together, and close the app before copying or updating it. The old standalone smoke script remains as historical validation; current CI runs `portable-folder-windows-smoke.mjs` against the actual ZIP payload.
