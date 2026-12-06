# Voice Isolation for Fedora

Remove background noise from your microphone with one click. Voice Isolation adds a filtered **Voice Isolation** microphone using PipeWire. Audio is processed locally on your computer.

It works in Zoom, browsers (WhatsApp Web, Google Meet), Discord and any other app. Choose **Voice Isolation** as the microphone in the app, or leave the app on its system default microphone.

## Noise suppression engines

- **RNNoise** (recommended): the best quality. It's used when `librnnoise_ladspa.so` from [Noise Suppression for Voice](https://github.com/werman/noise-suppression-for-voice) is installed in `~/.ladspa` or another LADSPA folder. `./setup-voice-isolation` installs it for you.
- **WebRTC**: PipeWire's built-in noise suppression. It's used automatically when RNNoise isn't installed, so the extension works without any download.

## GNOME Quick Settings toggle

Install from a clone of this repository (GNOME 51):

```sh
./install-gnome-extension
```

Open the system menu at the top right and click **Voice Isolation**. Turning it on makes the filtered microphone the default. Turning it off switches back to your previous microphone. If GNOME doesn't show the extension yet, log out and back in.

To get RNNoise quality, also run `./setup-voice-isolation` once.

## Command-line setup

On x86-64 Fedora Workstation, run this from your desktop terminal. It downloads RNNoise to `~/.ladspa`, starts the filter and makes it the default microphone:

```sh
./setup-voice-isolation
```

Other commands (requires Python 3 and `pactl`, provided by `pulseaudio-utils`):

```sh
./voice-isolation mics                 # list microphones
./voice-isolation on --make-default    # start the filter (RNNoise if installed, otherwise WebRTC)
./voice-isolation on --mic NAME        # filter a specific microphone from the mics list
./voice-isolation status
./voice-isolation off                  # stop and restore your previous microphone
```

The command-line tool and the extension share their state, so you can turn the filter on with one and off with the other.

## Testing

Run the tests to check that everything works:

```sh
python3 -m unittest discover -s tests -v
```

These tests use a simulated audio server, so they don't change your microphone. They cover the command-line tool and the GNOME extension's backend (the extension tests need `gjs`, which GNOME already includes). They also check that both write the same PipeWire configuration.

To also test with your real audio, run this from your desktop terminal. It turns Voice Isolation off and on with both RNNoise and WebRTC, then puts everything back the way it was:

```sh
VOICE_ISOLATION_LIVE=1 python3 -m unittest discover -s tests -v
```

All tests should report `ok`. If a live test fails, check the PipeWire log:

```sh
journalctl --user -u fedora-voice-isolation.service
```

## Building the extension package

```sh
mkdir -p dist
gnome-extensions pack gnome-extension --extra-source=backend.js --out-dir=dist --force
```

This creates `dist/voice-isolation@suhasrahul.shell-extension.zip`.

## License

GPL-2.0-or-later. See [LICENSE](LICENSE).
