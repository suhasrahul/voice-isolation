// SPDX-License-Identifier: GPL-2.0-or-later
// Tests the GNOME extension backend against a fake audio server.
// Run with: gjs -m tests/test_backend.js

import GLib from 'gi://GLib';
import System from 'system';

import {Backend, SOURCE, PLUGIN, buildConfig} from '../gnome-extension/backend.js';

const MIC = 'alsa_input.laptop_mic';

class FakeAudio {
    constructor() {
        this.sources = [MIC, `${MIC}.monitor`];
        this.defaultSource = MIC;
        this.unitActive = false;
        this.calls = [];
    }

    async run(argv, {check = true} = {}) {
        this.calls.push(argv);
        let stdout = '', code = 0;
        const [cmd, ...args] = argv;
        if (cmd === 'pactl' && args[2] === 'sources')
            stdout = JSON.stringify(this.sources.map(name => ({name})));
        else if (cmd === 'pactl' && args[0] === 'get-default-source')
            stdout = this.defaultSource;
        else if (cmd === 'pactl' && args[0] === 'set-default-source')
            this.defaultSource = args[1];
        else if (cmd === 'systemd-run')
            this._setUnit(true);
        else if (cmd === 'systemctl' && args[1] === 'is-active')
            code = this.unitActive ? 0 : 3;
        else if (cmd === 'systemctl' && args[1] === 'stop')
            this._setUnit(false);
        if (check && code)
            throw new Error(`${cmd} failed`);
        return {stdout, code};
    }

    _setUnit(active) {
        this.unitActive = active;
        this.sources = this.sources.filter(name => name !== SOURCE);
        if (active)
            this.sources.push(SOURCE);
    }
}

function setup(dirs = []) {
    const audio = new FakeAudio();
    const stateDir = GLib.dir_make_tmp('vi-test-XXXXXX');
    const backend = new Backend({run: (...a) => audio.run(...a), stateDir, dirs});
    return {audio, backend, stateDir};
}

function read(path) {
    return new TextDecoder().decode(GLib.file_get_contents(path)[1]);
}

function assert(condition, message) {
    if (!condition)
        throw new Error(message);
}

const tests = {
    async 'on uses WebRTC when RNNoise is missing and makes the filter default'() {
        const {audio, backend, stateDir} = setup();
        await backend.on();
        assert(await backend.isOn(), 'filter should be on');
        assert(audio.defaultSource === SOURCE, 'filter should be default');
        assert(read(`${stateDir}/previous-source`).trim() === MIC, 'previous mic saved');
        const config = read(`${stateDir}/filter-chain.conf`);
        assert(config.includes('aec/libspa-aec-webrtc'), 'WebRTC config expected');
        assert(config.includes(`target.object = "${MIC}"`), 'mic targeted');
    },

    async 'on uses RNNoise when the plugin is installed'() {
        const pluginDir = GLib.dir_make_tmp('vi-ladspa-XXXXXX');
        GLib.file_set_contents(`${pluginDir}/${PLUGIN}`, '');
        const {backend, stateDir} = setup(['/nonexistent', pluginDir]);
        await backend.on();
        const config = read(`${stateDir}/filter-chain.conf`);
        assert(config.includes(`plugin = "${pluginDir}/${PLUGIN}"`), 'RNNoise plugin path expected');
        assert(config.includes('noise_suppressor_mono'), 'RNNoise label expected');
    },

    async 'off restores the previous microphone'() {
        const {audio, backend, stateDir} = setup();
        await backend.on();
        await backend.off();
        assert(!await backend.isOn(), 'filter should be off');
        assert(audio.defaultSource === MIC, 'mic restored');
        assert(!GLib.file_test(`${stateDir}/previous-source`, GLib.FileTest.EXISTS), 'state cleared');
    },

    async 'off keeps a microphone the user picked meanwhile'() {
        const {audio, backend} = setup();
        await backend.on();
        audio.sources.push('alsa_input.usb_headset');
        audio.defaultSource = 'alsa_input.usb_headset';
        await backend.off();
        assert(audio.defaultSource === 'alsa_input.usb_headset', 'user choice kept');
    },

    async 'on refuses a monitor as the microphone'() {
        const {audio, backend} = setup();
        audio.defaultSource = `${MIC}.monitor`;
        let message = '';
        await backend.on().catch(e => (message = e.message));
        assert(message.includes('Choose a microphone'), `unexpected: ${message}`);
    },
};

// Used by the Python tests to check both tools write the same config.
if (ARGV[0] === '--config') {
    print(buildConfig(ARGV[1], ARGV[2] || null));
    System.exit(0);
}

let failed = 0;
for (const [name, test] of Object.entries(tests)) {
    try {
        await test();
        print(`ok   ${name}`);
    } catch (error) {
        failed++;
        print(`FAIL ${name}: ${error.message}`);
    }
}
print(`${Object.keys(tests).length - failed} passed, ${failed} failed`);
System.exit(failed ? 1 : 0);
