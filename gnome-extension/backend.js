// SPDX-License-Identifier: GPL-2.0-or-later
// Creates the Voice Isolation microphone with a private PipeWire process.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

export const SOURCE = 'fedora_voice_isolation';
export const UNIT = 'fedora-voice-isolation.service';
export const PLUGIN = 'librnnoise_ladspa.so';

Gio._promisify(Gio.Subprocess.prototype, 'communicate_utf8_async');

export async function runCommand(argv, {check = true} = {}) {
    const process = Gio.Subprocess.new(argv,
        Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
    const [stdout, stderr] = await process.communicate_utf8_async(null, null);
    const code = process.get_if_exited() ? process.get_exit_status() : 1;
    if (check && code !== 0) {
        const detail = stderr.trim() || stdout.trim() || 'command failed';
        throw new Error(`${argv.slice(0, 2).join(' ')}: ${detail}`);
    }
    return {stdout: stdout.trim(), code};
}

export function pluginDirs() {
    const fromEnv = (GLib.getenv('LADSPA_PATH') ?? '').split(':').filter(Boolean);
    return [...fromEnv, GLib.build_filenamev([GLib.get_home_dir(), '.ladspa']),
        '/usr/local/lib64/ladspa', '/usr/local/lib/ladspa', '/usr/lib64/ladspa', '/usr/lib/ladspa'];
}

// RNNoise sounds best but must be installed separately; PipeWire's own WebRTC
// noise suppression is the fallback.
export function buildConfig(mic, plugin) {
    const capture = `capture.props = {
                node.name = "capture.${SOURCE}"
                node.passive = true
                node.dont-fallback = true
                target.object = ${JSON.stringify(mic)}
            }`;
    const filter = plugin ? `{ name = libpipewire-module-filter-chain
        args = {
            node.description = "Voice Isolation"
            media.name = "Voice Isolation"
            audio.rate = 48000
            audio.position = [ MONO ]
            filter.graph = {
                nodes = [
                    { type = ladspa
                      name = rnnoise
                      plugin = ${JSON.stringify(plugin)}
                      label = noise_suppressor_mono
                      control = { "VAD Threshold (%)" = 0 }
                    }
                ]
            }
            ${capture}
            playback.props = {
                node.name = "${SOURCE}"
                media.class = Audio/Source
            }
        }
    }` : `{ name = libpipewire-module-echo-cancel
        args = {
            library.name = aec/libspa-aec-webrtc
            monitor.mode = true
            audio.rate = 48000
            audio.channels = 1
            audio.position = [ MONO ]
            aec.args = {
                webrtc.high_pass_filter = true
                webrtc.noise_suppression = true
                webrtc.voice_detection = true
                webrtc.gain_control = false
            }
            ${capture}
            source.props = {
                node.name = "${SOURCE}"
                node.description = "Voice Isolation"
                media.class = Audio/Source
            }
        }
    }`;
    return `context.properties = { log.level = 2 }
context.spa-libs = {
    audio.convert.* = audioconvert/libspa-audioconvert
    support.*       = support/libspa-support
}
context.modules = [
    { name = libpipewire-module-rt args = { } flags = [ ifexists nofail ] }
    { name = libpipewire-module-protocol-native }
    { name = libpipewire-module-client-node }
    { name = libpipewire-module-adapter }
    ${filter}
]
`;
}

export class Backend {
    constructor({
        run = runCommand,
        stateDir = GLib.build_filenamev([GLib.get_user_state_dir(), 'voice-isolation']),
        dirs = pluginDirs(),
    } = {}) {
        this._run = run;
        this._stateDir = stateDir;
        this._dirs = dirs;
        this._timeout = 0;
        this._destroyed = false;
    }

    async _pactl(...args) {
        return (await this._run(['pactl', ...args])).stdout;
    }

    async _sources() {
        return JSON.parse(await this._pactl('--format=json', 'list', 'sources'));
    }

    _path(name) {
        return GLib.build_filenamev([this._stateDir, name]);
    }

    _sleep(ms) {
        return new Promise(resolve => {
            this._timeout = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
                this._timeout = 0;
                resolve();
                return GLib.SOURCE_REMOVE;
            });
        });
    }

    findPlugin() {
        for (const dir of this._dirs) {
            const path = GLib.build_filenamev([dir, PLUGIN]);
            if (GLib.file_test(path, GLib.FileTest.IS_REGULAR))
                return path;
        }
        return null;
    }

    async isOn() {
        return (await this._sources()).some(source => source.name === SOURCE);
    }

    async _unitActive() {
        return (await this._run(['systemctl', '--user', 'is-active', '--quiet', UNIT],
            {check: false})).code === 0;
    }

    async on() {
        const names = new Set((await this._sources()).map(source => source.name));
        const current = await this._pactl('get-default-source');
        if (!names.has(SOURCE)) {
            if (!names.has(current) || current.endsWith('.monitor'))
                throw new Error('Choose a microphone in Settings → Sound, then try again.');
            await this._start(current);
        }
        if (current !== SOURCE) {
            GLib.mkdir_with_parents(this._stateDir, 0o700);
            GLib.file_set_contents(this._path('previous-source'), `${current}\n`);
            await this._pactl('set-default-source', SOURCE);
        }
    }

    async _start(mic) {
        GLib.mkdir_with_parents(this._stateDir, 0o700);
        const config = this._path('filter-chain.conf');
        GLib.file_set_contents(config, buildConfig(mic, this.findPlugin()));
        await this._run(['systemd-run', '--user', '--collect', `--unit=${UNIT}`,
            '/usr/bin/pipewire', '-c', config]);
        for (let i = 0; i < 50 && !this._destroyed; i++) {
            if (await this.isOn())
                return;
            if (!await this._unitActive())
                break;
            await this._sleep(100);
        }
        await this._run(['systemctl', '--user', 'stop', UNIT], {check: false});
        throw new Error('The noise filter did not start. ' +
            `See: journalctl --user -u ${UNIT}`);
    }

    async off() {
        const names = new Set((await this._sources()).map(source => source.name));
        const previous = this._path('previous-source');
        if (names.has(SOURCE) && GLib.file_test(previous, GLib.FileTest.IS_REGULAR)) {
            const [, bytes] = GLib.file_get_contents(previous);
            const mic = new TextDecoder().decode(bytes).trim();
            if (names.has(mic) && await this._pactl('get-default-source') === SOURCE)
                await this._pactl('set-default-source', mic);
        }
        if (await this._unitActive())
            await this._run(['systemctl', '--user', 'stop', UNIT]);
        GLib.unlink(previous);
    }

    destroy() {
        this._destroyed = true;
        if (this._timeout) {
            GLib.source_remove(this._timeout);
            this._timeout = 0;
        }
    }
}
