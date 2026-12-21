"""Exercise the real module entry point in a disposable WebView2 process."""
import os
from pathlib import Path
import subprocess
import sys
import time

import pytest


@pytest.mark.skipif(sys.platform != "win32", reason="Windows WebView2")
def test_desktop_frontend(tmp_path):
    subprocess.run(
        [sys.executable, "-m", "tests.test_frontend_webview"],
        env={**os.environ, "WEBSSH_DATA_DIR": str(tmp_path / "data")},
        check=True,
        timeout=45,
    )


def run_smoke_test():
    import webview
    from app import desktop, main

    # Keep the same HTTP routes and desktop bridge, without starting the search service.
    main.searxng.start = lambda *_: None
    create_window, start = webview.create_window, webview.start
    script = Path(__file__).with_name("frontend_smoke.js").read_text(encoding="utf-8")
    outcome = []

    def check():
        window = webview.windows[0]
        try:
            if not window.events.loaded.wait(15):
                raise TimeoutError("WebView2 did not load the page")
            window.evaluate_js(script)
            deadline = time.monotonic() + 20
            while time.monotonic() < deadline:
                result = window.evaluate_js("window.smokeResult")
                if result:
                    if result != "ok":
                        raise AssertionError(result)
                    outcome.append(None)
                    return
                time.sleep(0.1)
            raise TimeoutError("WebView2 test did not complete")
        except Exception as exc:
            outcome.append(exc)
        finally:
            window.destroy()

    webview.create_window = lambda *a, **kw: create_window(*a, **kw, hidden=True)
    webview.start = lambda **kw: start(check, **kw)
    desktop.run_desktop()
    if not outcome:
        raise RuntimeError("WebView2 closed before the checks completed")
    if outcome[0] is not None:
        raise outcome[0]


if __name__ == "__main__":
    # Never initialize the test launcher against an existing desktop profile.
    Path(os.environ["WEBSSH_DATA_DIR"]).mkdir(exist_ok=False)
    run_smoke_test()
