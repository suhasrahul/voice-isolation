"""Tests for the voice-isolation command.

Unit tests replace pactl and systemd with a fake audio server, so they run
anywhere. Set VOICE_ISOLATION_LIVE=1 to also run the live test, which turns
the real filter off and on in your desktop session.
"""

import contextlib
import importlib.machinery
import importlib.util
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
TOOL = ROOT / "voice-isolation"


def load_tool():
    loader = importlib.machinery.SourceFileLoader("voice_isolation", str(TOOL))
    spec = importlib.util.spec_from_loader(loader.name, loader)
    module = importlib.util.module_from_spec(spec)
    loader.exec_module(module)
    return module


vi = load_tool()


class FakeAudio:
    """Just enough of pactl and systemctl to drive the tool."""

    def __init__(self, sources, default):
        self.sources = list(sources)
        self.default = default
        self.unit_active = False
        self.calls = []

    def run(self, *args, check=True):
        self.calls.append(args)
        out, code = "", 0
        if args[0] == "pactl":
            cmd = args[1:]
            if cmd == ("--format=json", "list", "sources"):
                out = json.dumps([{"name": n, "description": n.title()} for n in self.sources])
            elif cmd == ("--format=json", "list", "modules"):
                out = "[]"
            elif cmd == ("get-default-source",):
                out = self.default
            elif cmd[0] == "set-default-source":
                self.default = cmd[1]
        elif args[0] == "systemd-run":
            self.unit_active = True
            self.sources.append(vi.SOURCE)
        elif args[:2] == ("systemctl", "--user"):
            if args[2] == "is-active":
                code = 0 if self.unit_active else 3
            elif args[2] == "stop":
                self.unit_active = False
                if vi.SOURCE in self.sources:
                    self.sources.remove(vi.SOURCE)
        return SimpleNamespace(stdout=out, stderr="", returncode=code)


class VoiceIsolationTests(unittest.TestCase):
    MIC = "alsa_input.laptop_mic"

    def setUp(self):
        self.state = Path(tempfile.mkdtemp())
        self.audio = FakeAudio([self.MIC, self.MIC + ".monitor"], self.MIC)
        self.plugin = self.state / "librnnoise_ladspa.so"
        self.plugin.write_bytes(b"")
        for patch in (mock.patch.object(vi, "run", self.audio.run),
                      mock.patch.object(vi, "STATE", self.state / "state")):
            patch.start()
            self.addCleanup(patch.stop)

    def cli(self, *args):
        out = io.StringIO()
        with mock.patch.object(sys, "argv", ["voice-isolation", *args]), \
                contextlib.redirect_stdout(out):
            vi.main()
        return out.getvalue().strip()

    def test_status_reports_off_then_on(self):
        self.assertEqual(self.cli("status"), "Voice Isolation is off")
        self.audio.sources.append(vi.SOURCE)
        self.assertEqual(self.cli("status"), "Voice Isolation is on")

    def test_mics_hides_monitors_and_the_filter(self):
        self.audio.sources.append(vi.SOURCE)
        self.assertEqual(self.cli("mics"), f"{self.MIC}\t{self.MIC.title()}")

    @unittest.skipUnless(Path("/usr/share/pipewire/filter-chain.conf").is_file(),
                         "needs PipeWire's filter-chain.conf")
    def test_on_creates_filter_and_makes_it_default(self):
        self.cli("on", "--plugin", str(self.plugin), "--make-default")
        self.assertIn(vi.SOURCE, self.audio.sources)
        self.assertEqual(self.audio.default, vi.SOURCE)
        self.assertEqual((self.state / "state/previous-source").read_text().strip(), self.MIC)
        config = (self.state / "state/filter-chain.conf").read_text()
        self.assertIn(json.dumps(str(self.plugin)), config)
        self.assertIn(f'target.object = "{self.MIC}"', config)
        self.assertIn("noise_suppressor_mono", config)

    @unittest.skipUnless(Path("/usr/share/pipewire/filter-chain.conf").is_file(),
                         "needs PipeWire's filter-chain.conf")
    def test_off_restores_previous_microphone(self):
        self.cli("on", "--plugin", str(self.plugin), "--make-default")
        self.assertEqual(self.cli("off"), "Voice Isolation is off")
        self.assertEqual(self.audio.default, self.MIC)
        self.assertNotIn(vi.SOURCE, self.audio.sources)
        self.assertFalse((self.state / "state/previous-source").exists())

    def test_off_keeps_a_microphone_the_user_picked(self):
        other = "alsa_input.usb_headset"
        self.audio.sources += [other, vi.SOURCE]
        self.audio.unit_active = True
        (self.state / "state").mkdir()
        (self.state / "state/previous-source").write_text(self.MIC + "\n")
        self.audio.default = other
        self.cli("off")
        self.assertEqual(self.audio.default, other)

    def test_on_rejects_monitor_sources(self):
        with self.assertRaisesRegex(RuntimeError, "Choose a microphone"):
            self.cli("on", "--plugin", str(self.plugin), "--mic", self.MIC + ".monitor")

    def test_on_requires_existing_plugin(self):
        with self.assertRaisesRegex(RuntimeError, "Plugin file not found"):
            self.cli("on", "--plugin", str(self.state / "missing.so"))


@unittest.skipUnless(os.environ.get("VOICE_ISOLATION_LIVE") == "1",
                     "set VOICE_ISOLATION_LIVE=1 to test the real audio server")
class LiveTest(unittest.TestCase):
    """Turns the real filter off and on, then leaves it as it was."""

    def sh(self, *args):
        return subprocess.run(args, cwd=ROOT, capture_output=True, text=True, check=True).stdout.strip()

    def test_round_trip(self):
        was_on = self.sh("./voice-isolation", "status") == "Voice Isolation is on"
        try:
            self.sh("./voice-isolation", "off")
            self.assertEqual(self.sh("./voice-isolation", "status"), "Voice Isolation is off")
            self.assertNotEqual(self.sh("pactl", "get-default-source"), vi.SOURCE)
            self.sh("./setup-voice-isolation")
            self.assertEqual(self.sh("./voice-isolation", "status"), "Voice Isolation is on")
            self.assertEqual(self.sh("pactl", "get-default-source"), vi.SOURCE)
        finally:
            if not was_on:
                self.sh("./voice-isolation", "off")


if __name__ == "__main__":
    unittest.main()
