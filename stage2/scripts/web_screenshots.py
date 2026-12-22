"""Screenshots of the web app with fake data (docs/screenshots/web-*.png), plus a decision persistence check.

    .venv\\Scripts\\python scripts\\web_screenshots.py [out_dir]

Builds a throwaway sample database (tests/sample_data.py) and an empty one in a temp folder, serves each on its own
port in this process, drives Chromium with Playwright, then stops the servers. Never touches data/hiring.db.
"""
from __future__ import annotations

import sqlite3
import sys
import tempfile
import threading
import time
from pathlib import Path

import uvicorn
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from hiring.web import create_app  # noqa: E402
from tests import sample_data  # noqa: E402


def serve(db: Path, port: int, **kw) -> uvicorn.Server:
    server = uvicorn.Server(uvicorn.Config(create_app(db_path=str(db), data_dir=str(db.parent / (db.stem + "_files")), **kw), host="127.0.0.1", port=port, log_level="error"))
    threading.Thread(target=server.run, daemon=True).start()
    for _ in range(100):
        if server.started:
            return server
        time.sleep(0.05)
    raise RuntimeError(f"server on {port} did not start")


def email_shots(out: Path, tmp: Path) -> None:
    """Email feature screenshots (web-email-*.png). smtplib is mocked, so no real email can be sent; secrets and the
    template are temporary files with a fake password."""
    from unittest import mock
    db_path = tmp / "email.db"
    sample_data.build(db_path)
    (tmp / "secrets.toml").write_text('[email]\napp_password = "fakefakefakefake"\n', encoding="utf-8")
    (tmp / "config.toml").write_text(ROOT.joinpath("config.toml").read_text(encoding="utf-8"), encoding="utf-8")
    srv = serve(db_path, 8613, config_file=tmp / "config.toml", secrets_file=tmp / "secrets.toml",
                email_template_file=tmp / "email_template.toml", email_delay=0.2)
    base = "http://127.0.0.1:8613"
    try:
        with mock.patch("hiring.mailer.smtplib.SMTP") as smtp, sync_playwright() as p:
            b = p.chromium.launch()
            pg = b.new_page(viewport={"width": 1366, "height": 900})
            pg.goto(base + "/?tab=shortlisted")
            pg.wait_for_load_state("networkidle")
            pg.screenshot(path=str(out / "web-email-shortlisted.png"))
            pg.locator("[data-email-bulk]").click()
            pg.wait_for_selector(".mail-dlg .mail-preview")
            pg.screenshot(path=str(out / "web-email-confirm.png"))
            pg.get_by_role("button", name="Send", exact=True).click()
            pg.wait_for_selector(".mail-ok, .mail-bad")
            pg.screenshot(path=str(out / "web-email-result.png"))
            pg.get_by_role("button", name="Close").click()
            pg.wait_for_load_state("networkidle")
            pg.wait_for_selector(".email-sent")
            pg.screenshot(path=str(out / "web-email-sent.png"))
            assert smtp.return_value.__enter__.return_value.send_message.call_count == 2, "two shortlisted candidates"
            pg.locator('.card[data-key="priya.nair@example.com"]').click()
            pg.wait_for_selector(".drawer.open [data-email-section]")
            pg.wait_for_timeout(400)
            pg.screenshot(path=str(out / "web-email-panel.png"))
            pg.goto(base + "/settings")
            pg.wait_for_load_state("networkidle")
            pg.screenshot(path=str(out / "web-email-settings.png"), full_page=True)
            b.close()
    finally:
        srv.should_exit = True
        time.sleep(0.5)


def main(out: Path) -> None:
    out.mkdir(parents=True, exist_ok=True)
    tmp = Path(tempfile.mkdtemp(prefix="gc-web-"))
    full, empty = tmp / "sample.db", tmp / "empty.db"
    print(sample_data.build(full))
    email_shots(out, tmp)
    s1, s2 = serve(full, 8611), serve(empty, 8612)
    base, base_empty = "http://127.0.0.1:8611", "http://127.0.0.1:8612"
    try:
        with sync_playwright() as p:
            b = p.chromium.launch()
            pg = b.new_page(viewport={"width": 1366, "height": 900}, device_scale_factor=1)
            pg.goto(base + "/")
            pg.wait_for_load_state("networkidle")
            pg.screenshot(path=str(out / "web-home.png"), full_page=True)

            # decision persists: Maybe on Rohan, reload, still pressed and stored in the database
            card = pg.locator('.card[data-key="rohan.mehta@example.com"]')
            card.locator('[data-decide="maybe"]').click()
            pg.wait_for_selector('.card[data-key="rohan.mehta@example.com"][data-status="maybe"]')
            pg.reload()
            pressed = pg.locator('.card[data-key="rohan.mehta@example.com"] [data-decide="maybe"]').get_attribute("aria-pressed")
            stored = sqlite3.connect(full).execute(
                "SELECT status FROM decisions WHERE candidate_key='rohan.mehta@example.com'").fetchone()
            assert pressed == "true" and stored == ("maybe",), (pressed, stored)
            print("Decision persisted after reload:", stored[0])

            pg.goto(base + "/?tab=review")
            pg.wait_for_load_state("networkidle")
            pg.screenshot(path=str(out / "web-home-to-review.png"), full_page=False)

            pg.goto(base + "/")
            pg.locator('.card[data-key="priya.nair@example.com"]').click()
            pg.wait_for_selector(".drawer.open [data-panel]")
            pg.wait_for_timeout(400)
            pg.screenshot(path=str(out / "web-panel.png"))
            pg.locator(".drawer details.more summary").click()
            pg.wait_for_timeout(200)
            pg.locator(".drawer").evaluate("el => el.scrollTo(0, el.scrollHeight * 0.45)")
            pg.screenshot(path=str(out / "web-panel-details.png"))

            pg.goto(base + "/")
            pg.locator('.card[data-key="meera.pillai@example.com"]').click()
            pg.wait_for_selector(".drawer.open [data-panel]")
            pg.wait_for_timeout(400)
            pg.screenshot(path=str(out / "web-panel-managed.png"))

            tp = b.new_page(viewport={"width": 1900, "height": 760}, device_scale_factor=1)
            tp.goto(base + "/table")
            tp.wait_for_load_state("networkidle")
            tp.locator('[data-sort-col="4"]').click()           # sort by Total, check the click sorts
            first = tp.locator("tr[data-row]").first.get_attribute("data-key")
            tp.locator('[data-sort-col="4"]').click()
            assert tp.locator("tr[data-row]").first.get_attribute("data-key") != first
            tp.locator('[data-sort-col="0"]').click()           # back to rank order
            tp.screenshot(path=str(out / "web-table.png"))

            pg.goto(base + "/add")
            pg.wait_for_load_state("networkidle")
            pg.set_input_files("[data-file]", str(ROOT / "tests" / "fixtures" / "stage1_sheet.csv"))
            pg.wait_for_selector("[data-preview]:not([hidden])")
            pg.screenshot(path=str(out / "web-add.png"), full_page=True)

            pg.goto(base + "/scoring")
            pg.wait_for_load_state("networkidle")
            pg.screenshot(path=str(out / "web-scoring.png"), full_page=True)
            pg.locator("details.edit summary").click()
            pg.screenshot(path=str(out / "web-scoring-edit.png"), full_page=True)

            pg.goto(base + "/settings")
            pg.wait_for_load_state("networkidle")
            pg.screenshot(path=str(out / "web-settings.png"), full_page=True)

            pg.goto(base_empty + "/")
            pg.wait_for_load_state("networkidle")
            pg.screenshot(path=str(out / "web-empty.png"), full_page=True)

            narrow = b.new_page(viewport={"width": 1024, "height": 800})
            narrow.goto(base + "/")
            narrow.wait_for_load_state("networkidle")
            narrow.screenshot(path=str(out / "web-home-1024.png"))
            b.close()
    finally:
        s1.should_exit = s2.should_exit = True
        time.sleep(0.5)
    print("Screenshots in", out)


if __name__ == "__main__":
    main(Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "docs" / "screenshots")
