# Voice Isolation for Fedora

Creates a virtual **Voice Isolation** microphone using PipeWire and RNNoise. Audio processing happens locally. Choose it in Zoom or in the browser handling your WhatsApp call. For apps that follow the system microphone, choose it under **GNOME Settings → Sound → Input** before joining. Reopen the app or rejoin the call if it cached its input devices.

## GNOME Quick Settings

On GNOME 51, run this from your desktop terminal:

```sh
./install-gnome-extension
```

Open the system menu at the top right and click **Voice Isolation**. If GNOME
hasn't discovered the extension yet, follow the installer's logout and enable
instructions. The first click downloads the plugin if needed and sets the
filtered input as the default microphone. Turning it off restores the previous
default if it is still available and Voice Isolation is still selected.
The extension uses the tools in this directory, so rerun the installer if you
move the workspace.

## Command-line setup

On x86-64 Fedora Workstation, run `./setup-voice-isolation` from your desktop terminal to download the plugin, start the filter, and make it the default microphone.

For manual setup, use Python 3 and `pactl` (provided by `pulseaudio-utils`). Download the Linux archive for your architecture from the [Noise Suppression for Voice releases](https://github.com/werman/noise-suppression-for-voice/releases) and extract it. Pass the path to the extracted LADSPA plugin:

```sh
./voice-isolation mics
./voice-isolation on --plugin /path/to/librnnoise_ladspa.so
./voice-isolation status
```

The tool filters the current default input. To pick a different microphone, add `--mic NAME` using the first column from `mics`. Choose **Voice Isolation** in your call app or in GNOME Sound settings. Confirm it with Zoom's microphone test or a short local recording before relying on it in a call.

To stop, switch your app or GNOME back to the original microphone, then run:

```sh
./voice-isolation off
```

The virtual input lasts until you turn it off or the PipeWire session ends. The filter activates when an app uses the virtual microphone. Call detection is manual. RNNoise reduces background noise, and other people speaking nearby can still be audible.

## Testing

Run the tests to check that everything works:

```sh
python3 -m unittest discover -s tests -v
```

These tests use a simulated audio server, so they don't change your microphone. To also test your real audio setup, run this from your desktop terminal. It turns Voice Isolation off and on again, then puts it back the way it was:

```sh
VOICE_ISOLATION_LIVE=1 python3 -m unittest discover -s tests -v
```

All tests should report `ok`. If the live test fails, run `./voice-isolation status` and check the PipeWire log with `journalctl --user -u fedora-voice-isolation.service`.
