from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))
APP_VERSION = "2.0.2"
EXTENSION_VERSION = "2.0.1"


class VersionConsistencyTests(unittest.TestCase):
    def test_current_version_is_consistent_across_runtime_and_packaging(self):
        from app.version import APP_DISPLAY_NAME, APP_VERSION as runtime_version

        self.assertEqual(runtime_version, APP_VERSION)

        manifest = json.loads(
            (ROOT / "chrome_extension" / "manifest.json").read_text(encoding="utf-8")
        )
        self.assertEqual(manifest["version"], EXTENSION_VERSION)
        self.assertEqual(manifest["version_name"], f"KOLConnect v{EXTENSION_VERSION}")

        windows_build = (ROOT / "packaging" / "build_release.ps1").read_text(encoding="utf-8")
        macos_build = (ROOT / "packaging" / "build_macos.sh").read_text(encoding="utf-8")
        workflow = (ROOT / ".github" / "workflows" / "build.yml").read_text(encoding="utf-8")

        self.assertIn(f'$releaseVersion = "v{APP_VERSION}"', windows_build)
        self.assertIn(f'VERSION="v{APP_VERSION}"', macos_build)

        windows_metadata = (ROOT / "packaging" / "windows_version_info.txt").read_text(
            encoding="utf-8-sig"
        )
        windows_installer = (ROOT / "packaging" / "installer" / "KOLConnect.iss").read_text(
            encoding="utf-8-sig"
        )
        windows_spec = (ROOT / "packaging" / "spec" / "KOLConnect.spec").read_text(
            encoding="utf-8-sig"
        )
        mac_arm_spec = (ROOT / "packaging" / "spec" / "KOLConnect_mac.spec").read_text(
            encoding="utf-8-sig"
        )
        mac_intel_spec = (ROOT / "packaging" / "spec" / "KOLConnect_mac_intel.spec").read_text(
            encoding="utf-8-sig"
        )
        extension_schema = (ROOT / "chrome_extension" / "core" / "schema.js").read_text(
            encoding="utf-8"
        )
        extension_ui = (ROOT / "chrome_extension" / "content" / "floating_assistant.js").read_text(
            encoding="utf-8"
        )
        web_index = (ROOT / "webapp" / "index.html").read_text(encoding="utf-8")
        web_app = (ROOT / "webapp" / "app.js").read_text(encoding="utf-8")
        readme = (ROOT / "README.md").read_text(encoding="utf-8")

        self.assertIn(f'RELEASE_NAME = "KOLConnect_v{APP_VERSION}"', windows_spec)
        self.assertIn(f"KOLConnect v{APP_VERSION}", windows_metadata)
        self.assertIn(f"'{APP_VERSION}.0'", windows_metadata)
        self.assertIn(f'#define AppVersion "{APP_VERSION}"', windows_installer)
        self.assertIn(f"KOLConnect_v{APP_VERSION}.exe", windows_installer)
        for spec in (mac_arm_spec, mac_intel_spec):
            self.assertIn(f'"CFBundleShortVersionString": "{APP_VERSION}"', spec)
            self.assertIn(f'"CFBundleVersion": "{APP_VERSION}"', spec)
        self.assertIn(f'EXTENSION_VERSION = "v{EXTENSION_VERSION}"', extension_schema)
        self.assertIn(f"KOLConnect v{EXTENSION_VERSION}", extension_ui)
        self.assertEqual("KOL Connect", APP_DISPLAY_NAME)
        launcher = (ROOT / "app" / "launcher.py").read_text(encoding="utf-8")
        self.assertIn("APP_DISPLAY_NAME", launcher)
        self.assertIn("webview.create_window(", launcher)
        self.assertNotIn("webview.create_window(\n        APP_DISPLAY_VERSION", launcher.replace("\r\n", "\n"))
        # Native window title uses the display name, never the version string.
        self.assertRegex(launcher, r"webview\.create_window\(\s*APP_DISPLAY_NAME,")
        self.assertIn(">KOL Connect<", web_index)
        self.assertIn(f'<span class="app-version" id="settings-app-version">v{APP_VERSION}</span>', web_index)
        self.assertNotIn(f"KOLConnect v{APP_VERSION}", web_index)
        self.assertEqual(1, web_index.count('class="app-version"'))
        self.assertIn(f"KOLConnect v{APP_VERSION}", web_app)
        self.assertIn(f"KOLConnect_v{APP_VERSION}_Windows_x64.zip", readme)

        artifacts = (
            f"KOLConnect_v{APP_VERSION}_Windows_x64.zip",
            f"KOLConnect_v{APP_VERSION}_mac_arm64.dmg",
            f"KOLConnect_v{APP_VERSION}_mac_intel.dmg",
        )
        for artifact in artifacts:
            self.assertIn(artifact, workflow)

        self.assertIn('RELEASE_FORMAT = ONEDIR', windows_build)
        self.assertIn('$releaseDirectory', windows_build)
        self.assertIn('$releaseZip', windows_build)

        self.assertIn("workflow_dispatch:", workflow)
        self.assertNotIn("softprops/action-gh-release", workflow)
        self.assertNotIn("refs/tags/v", workflow)


if __name__ == "__main__":
    unittest.main()
