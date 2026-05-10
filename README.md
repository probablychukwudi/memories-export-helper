# Memories Export Helper

A local-only Chrome extension for exporting media that a person owns or has permission to keep. The user selects a source folder, selects a destination folder, and the extension copies image and video files into a dated export folder on their computer.

## What it does

- Scans a user-selected local folder, such as an unzipped Snapchat data export.
- Copies images and videos into a user-selected destination folder.
- Can preserve the original folder structure or group files into `Images` and `Videos`.
- Writes an optional `export-report.json` with copied, skipped, and failed items.
- Does not connect to Snapchat, scrape pages, read chats, use cookies, or upload files.

## Install locally

1. Open Chrome and go to `chrome://extensions`.
2. Enable `Developer mode`.
3. Click `Load unpacked`.
4. Select this folder: `snapchat-media-exporter`.
5. Click the extension icon, then `Open exporter`.

## Suggested user flow

1. Export your Snapchat data from Snapchat's official account tools.
2. Download and unzip the archive on your computer.
3. Use this extension to select the unzipped folder as the source.
4. Select an output folder.
5. Start the export.

## Privacy model

The extension only uses local browser APIs. It has no host permissions, no content scripts, and no remote network calls.
