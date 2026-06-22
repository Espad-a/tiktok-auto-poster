# 🎬 TikTok Auto Poster

An automated TikTok posting tool that uses **ADB (Android Debug Bridge)** to control an Android device and post videos hands-free. Built to work alongside **Remotion Studio** — a companion app that automates the creation of videos — to create a fully automated video production and posting pipeline.

---

## 🚀 What It Does

1. **Scans** a local output directory (from Remotion Studio) for batches of rendered `.mp4` videos
2. **Pushes** each video to a connected Android device via ADB
3. **Automates TikTok** — opens the app, navigates to upload, selects the video, types the caption, and posts it
4. **Tracks** which videos have been posted so it never double-posts
5. **Cleans up** the video from the device after posting

The agent uses a **deterministic hardcoded flow** for reliability, with an optional **Claude AI fallback** for dynamic UI navigation.

---

## 🔗 Part of a Larger Pipeline

This tool is designed to work alongside **Remotion Studio**, which:
- Uses AI to generate video scripts and captions
- Renders them as `.mp4` files using Remotion
- Outputs them into `batch_XXXXX` folders with matching `.txt` caption files

TikTok Auto Poster picks up where Remotion Studio leaves off — taking those rendered batches and posting them automatically.

---

## 📋 Requirements

- **Windows** (uses ADB + AutoHotkey)
- **Node.js** (v18+)
- **Android device** with USB Debugging enabled
- **ADB** — included in `scrcpy-win64-v4.0/`
- **Scrcpy** (optional, for live device view) — included in `scrcpy-win64-v4.0/`
- **AutoHotkey v1** — for the one-click launcher (`start_app.ahk`)
- **Clipper app** installed on the Android device (for clipboard-based caption pasting)
- An **Anthropic API key** (only needed if using Claude AI mode)

---

## ⚙️ Setup

### 1. Clone the repo

```bash
git clone https://github.com/yourusername/tiktok-auto-poster.git
cd tiktok-auto-poster
```

### 2. Install dependencies

```bash
npm install
```

### 3. Configure your local paths

Copy the example config and fill in your Remotion Studio output path:

```bash
cp local.config.example.json local.config.json
```

Edit `local.config.json`:

```json
{
  "remotionOutDir": "C:\\Users\\YourName\\your-remotion-project\\out"
}
```

> ⚠️ `local.config.json` is **gitignored** and will never be committed.

### 4. Connect your Android device

- Enable **USB Debugging** on your Android phone
- Plug it in via USB
- Confirm it's detected by running: `scrcpy-win64-v4.0\adb devices`

### 5. Start the app

**Option A — One click (recommended):**
Double-click `start_app.ahk`. This will:
- Start the dev server in the background
- Open the app in your browser with autostart enabled
- Automatically begin posting the first available batch

**Option B — Manual:**

```bash
npm run dev
```

Then open `http://localhost:8080` in your browser.

To trigger automation on load, add `?autostart=1`: `http://localhost:8080/?autostart=1`

---

## 🛑 Stopping the App

Right-click the **system tray icon** (from `start_app.ahk`) and choose:
- **Kill Automator** — kills the Node/Vite server process
- **Exit** — kills the server and closes the tray script entirely

---

## 🗂️ Expected Folder Structure (Remotion Studio Output)

```
your-remotion-project/out/
├── batch_1234567890/
│   ├── video1.mp4
│   ├── video1.txt       ← caption for video1
│   ├── video2.mp4
│   └── video2.txt
└── batch_0987654321/
    ├── clip_a.mp4
    └── clip_a.txt
```

---

## 🔒 Sensitive Info & Security

| Item | How it's handled |
|---|---|
| Anthropic API Key | Stored in browser `localStorage` only — never in code or committed |
| Remotion output path | Stored in `local.config.json` which is **gitignored** |
| Device screenshots / XML dumps | `screen.png`, `window_dump.xml` are **gitignored** |
| Post history | `pushed_batches_history.json`, `pushed_videos_history.json` are **gitignored** |
| Saved sequences | `saved_sequences/` folder is **gitignored** |

---

## 📁 Project Structure

```
tiktok-auto-poster/
├── src/
│   ├── pages/Index.tsx            # Main UI + automation logic
│   ├── components/
│   │   ├── TerminalLog.tsx        # Live log terminal
│   │   └── XmlViewer.tsx          # Interactive UI tree viewer
│   └── lib/adb.ts                 # ADB helper functions
├── vite.config.ts                 # Dev server + all ADB API endpoints
├── start_app.ahk                  # One-click launcher & system tray killer
├── local.config.example.json      # Template for local config (safe to commit)
├── scrcpy-win64-v4.0/             # Bundled ADB + Scrcpy binaries
└── saved_sequences/               # (gitignored) Saved automation sequences
```

---

## 📝 License

MIT