import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {QuickToggle, SystemIndicator} from 'resource:///org/gnome/shell/ui/quickSettings.js';

Gio._promisify(Gio.Subprocess.prototype, 'communicate_utf8_async');

const VoiceToggle = GObject.registerClass(
class VoiceToggle extends QuickToggle {
    constructor(directory) {
        super({
            title: 'Voice Isolation',
            iconName: 'audio-input-microphone-symbolic',
        });
        this._directory = directory;
        this._closed = false;
        this._busy = false;
        this.connect('clicked', () => this.refresh(this.checked ? 'off' : 'on'));
    }

    async _run(command) {
        const tool = GLib.build_filenamev([this._directory, 'voice-isolation']);
        const setup = GLib.build_filenamev([this._directory, 'setup-voice-isolation']);
        const args = command === 'on' ? [setup] : [tool, command];
        const process = Gio.Subprocess.new(args, Gio.SubprocessFlags.STDOUT_PIPE |
            Gio.SubprocessFlags.STDERR_PIPE);
        const [stdout, stderr] = await process.communicate_utf8_async(null, null);
        if (!process.get_successful())
            throw new Error(stderr.trim() || stdout.trim() || 'Voice Isolation command failed');
        return stdout.trim();
    }

    async refresh(command = 'status') {
        if (this._busy || this._closed)
            return;
        this._busy = true;
        this.reactive = false;
        if (command !== 'status')
            this.subtitle = command === 'on' ? 'Turning on…' : 'Turning off…';
        try {
            const status = await this._run('status');
            // Use the current backend state in case it was changed from a terminal.
            const enabled = status === 'Voice Isolation is on';
            if ((command === 'on' && !enabled) || (command === 'off' && enabled))
                await this._run(command);
            const current = command === 'status' ? status : await this._run('status');
            if (!this._closed) {
                this.checked = current === 'Voice Isolation is on';
                this.subtitle = this.checked ? 'On' : 'Off';
            }
        } catch (error) {
            if (!this._closed) {
                this.subtitle = 'Unavailable';
                if (command !== 'status')
                    Main.notifyError('Voice Isolation', error.message);
            }
            console.error(error);
        } finally {
            this._busy = false;
            if (!this._closed)
                this.reactive = true;
        }
    }

    destroy() {
        this._closed = true;
        super.destroy();
    }
});

export default class VoiceIsolationExtension extends Extension {
    enable() {
        const pathFile = this.dir.get_child('backend-path');
        const [, contents] = pathFile.load_contents(null);
        const directory = new TextDecoder().decode(contents).trimEnd();
        this._indicator = new SystemIndicator();
        this._toggle = new VoiceToggle(directory);
        this._indicator.quickSettingsItems.push(this._toggle);
        const quickSettings = Main.panel.statusArea.quickSettings;
        quickSettings.addExternalIndicator(this._indicator);
        this._menu = quickSettings.menu;
        this._openSignal = this._menu.connect('open-state-changed', (_menu, open) => {
            if (open)
                this._toggle.refresh();
        });
        this._toggle.refresh();
    }

    disable() {
        this._menu.disconnect(this._openSignal);
        this._toggle.destroy();
        this._indicator.destroy();
        this._menu = null;
        this._toggle = null;
        this._indicator = null;
    }
}
