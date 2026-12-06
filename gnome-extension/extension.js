// SPDX-License-Identifier: GPL-2.0-or-later

import GObject from 'gi://GObject';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {QuickToggle, SystemIndicator} from 'resource:///org/gnome/shell/ui/quickSettings.js';

import {Backend} from './backend.js';

const VoiceToggle = GObject.registerClass(
class VoiceToggle extends QuickToggle {
    constructor(backend) {
        super({
            title: 'Voice Isolation',
            iconName: 'audio-input-microphone-symbolic',
        });
        this._backend = backend;
        this._closed = false;
        this._busy = false;
        this.connect('clicked', () => this.refresh(this.checked ? 'off' : 'on'));
    }

    async refresh(command = 'status') {
        if (this._busy || this._closed)
            return;
        this._busy = true;
        this.reactive = false;
        if (command !== 'status')
            this.subtitle = command === 'on' ? 'Turning on…' : 'Turning off…';
        try {
            // Check the current state in case it was changed from a terminal.
            const enabled = await this._backend.isOn();
            if (command === 'on' && !enabled)
                await this._backend.on();
            else if (command === 'off' && enabled)
                await this._backend.off();
            const current = command === 'status' ? enabled : await this._backend.isOn();
            if (!this._closed) {
                this.checked = current;
                this.subtitle = current ? 'On' : 'Off';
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
        this._backend = new Backend();
        this._indicator = new SystemIndicator();
        this._toggle = new VoiceToggle(this._backend);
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

    // The filter itself keeps running, so locking the screen during a call
    // does not cut the microphone.
    disable() {
        this._menu.disconnect(this._openSignal);
        this._backend.destroy();
        this._toggle.destroy();
        this._indicator.destroy();
        this._menu = null;
        this._toggle = null;
        this._indicator = null;
        this._backend = null;
    }
}
