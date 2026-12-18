# Pi Voice

Local speech-to-text for Pi.

Press a keyboard shortcut, talk, and the resulting transcript will be put directly into your chat.

## Install

This fork lives at [fore5fire/pi-voice](https://github.com/fore5fire/pi-voice) and adds Claude Code-style hold-Space dictation, live previews, and an optional high-quality final transcription model.

```bash
pi install git:github.com/fore5fire/pi-voice
```

Upstream npm package installation remains available with `pi install npm:@earendil-works/pi-voice` (without the fork additions below).

## Usage

The extension registers:

- a configurable terminal shortcut (`Ctrl+Space` by default) to start and stop recording;
- `/voice`, which does the same as the shortcut. While recording, `Space` also stops and transcribes, and `Escape` discards;
- a `transcribe_file` tool that the agent can use to transcribe local audio or video files;
- `/voice-settings` for preferred languages, model, transcription language, microphone, and shortcut settings.

`/transcribe` remains available as a compatibility alias for `/voice-settings`.

## Fork additions

### Hold-Space push-to-talk

`/hold-to-talk` toggles hold-to-talk mode (saved in `~/.pi/agent/hold-to-talk.json`).

- **Tap `Space`** normally — it types a space immediately, no delay.
- **Hold `Space`** past the ~300 ms warmup, speak, and **release** to stop and transcribe. The space inserted on keydown is removed once the hold is recognized.
- Auto-repeat events while held are swallowed so dictation does not insert a run of spaces.
- Requires Kitty keyboard protocol release events (Ghostty, Kitty, WezTerm, foot, …).

```text
/hold-to-talk          # toggle
/hold-to-talk on|off   # set
/hold-to-talk status   # show protocol/mode
```

### Live preview

While listening, streaming models (such as the default Parakeet Unified EN) insert a provisional transcript **inline in the prompt editor** at the cursor, updating as you speak. On release, the final transcript replaces the provisional text in place. If the editor is unavailable, it falls back to a dim preview below the recording meter widget.

Press **Enter** while provisional text is showing and the submit is deferred until the final transcript lands, so a preview is never sent instead of the final text. **Esc** cancels as usual.

### High-quality final model

Add a `finalModel` block to `~/.pi/agent/pi-voice.json` to run a slower, higher-accuracy model on the finished take after the local streaming preview.

Local catalog model (fast on CPU/iGPU via transcribe-cpp, no network):

```json
"finalModel": {
  "type": "catalog",
  "id": "whisper-large-v3-turbo",
  "path": "/home/bazzite/.cache/huggingface/hub/models--handy-computer--whisper-large-v3-turbo-gguf/snapshots/5eaf945c7978e564bae5b28a5b1639dd93c2bfb1/whisper-large-v3-turbo-Q8_0.gguf"
}
```

Or a remote OpenAI-compatible endpoint (for example Speaches on a GPU):

```json
"finalModel": {
  "type": "openai-audio",
  "baseUrl": "https://speaches.tail258d76.ts.net/v1",
  "model": "Systran/faster-whisper-large-v3",
  "timeoutMs": 15000
}
```

`apiKey` is optional. The local streaming model still provides the live preview (and the fallback if a remote endpoint fails); the final model provides the final text. `/health` is probed in parallel for remote endpoints so an unreachable endpoint falls back in ~1.2 s instead of waiting for the TCP timeout. The key is preserved when `/voice-settings` changes the streaming model.

## Upgrading from pi-transcribe

It's recommended to install Pi Voice via NPM. If you have an older install of pi-transcribe uninstall it via: 

```bash
pi remove git:github.com/earendil-works/pi-transcribe
```

If you installed it into a project with `-l`, run `pi remove -l git:github.com/earendil-works/pi-transcribe` from that project instead. Then install Pi Voice with:

```bash
pi install npm:@earendil-works/pi-voice
```

## File transcription and FFmpeg

The agent can call `transcribe_file` for local audio or video files. Decoded audio is limited to 512 MiB (about 2.3 hours). File decoding requires the `ffmpeg` executable. Install FFmpeg with your system package manager if you don't already have it installed

```bash
# macOS with Homebrew
brew install ffmpeg

# Debian or Ubuntu
sudo apt install ffmpeg

# Windows with winget
winget install Gyan.FFmpeg
```

If FFmpeg is installed outside `PATH`, point Pi Voice at it before starting Pi:

```bash
export PI_VOICE_FFMPEG_PATH=/path/to/ffmpeg
```

The legacy `PI_TRANSCRIBE_FFMPEG_PATH` variable remains supported when `PI_VOICE_FFMPEG_PATH` is not set.

When FFmpeg is unavailable, `transcribe_file` reports platform-specific guidance to the agent. The agent should ask before running a package-manager command. Model setup is still explicit: run `/voice-settings` once in the interactive TUI to choose and, after confirmation, download a local model.

### Keeping `transcribe_file` out of the context

To keep `transcribe_file` out of the model's tool list and the `codemode` description while leaving it discoverable and callable, set `transcribeFileExposure` in `~/.pi/agent/pi-voice.json` from `"direct"` to `"deferred"` once `/voice-settings` has run (add the key if the file predates it):

```json
"transcribeFileExposure": "deferred"
```

Applies on the next start or `/reload`. Scripts find it with `searchTools()` when `codemode` is enabled (`"defaultTools": ["+codemode"]`), and `tool_search` can load it if enabled. Requires Pi 0.99.2 or later; older Pi ignores it. Resuming a session started before the change keeps the tool declared in that session.

## Developing & Building Pi Voice

To develop or run it from a checkout:

```bash
git clone git@github.com:fore5fire/pi-voice.git
cd pi-voice
npm install --ignore-scripts
pi -e .
```

If you want to be able to re-run onboarding you can enable the debug env var when starting Pi. This enables the `/voice-onboarding` command.

```bash
PI_VOICE_DEBUG=1 pi -e /absolute/path/to/pi-voice
```
