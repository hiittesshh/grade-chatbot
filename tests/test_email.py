"""Congratulations emails: template, first name, no double send, bulk skips and failures, routes. smtplib is mocked:
nothing here can send a real email."""
import smtplib
from unittest import mock

import pytest
from fastapi.testclient import TestClient

from hiring import db, mailer, settings as S
from hiring.web import create_app
from tests import sample_data

SECRET = "abcdwxyzabcdwxyz"
PRIYA, MEERA = "priya.nair@example.com", "meera.pillai@example.com"


@pytest.fixture
def env(tmp_path):
    sample_data.build(tmp_path / "s.db")
    (tmp_path / "config.toml").write_text('[collectors]\nlinkedin = "apify"\n', encoding="utf-8")
    (tmp_path / "secrets.toml").write_text("", encoding="utf-8")
    return tmp_path


def app_client(tmp, **kw):
    return TestClient(create_app(db_path=str(tmp / "s.db"), data_dir=str(tmp / "data"), config_file=tmp / "config.toml",
                                 secrets_file=tmp / "secrets.toml", email_template_file=tmp / "email_template.toml",
                                 email_delay=0, **kw))


def conn(tmp):
    return db.connect(tmp / "s.db")


def with_password(tmp):
    S.set_email_password("abcd wxyz abcd wxyz", tmp / "secrets.toml")


@pytest.fixture
def smtp():
    with mock.patch("hiring.mailer.smtplib.SMTP") as m:
        yield m


def sent_messages(smtp):
    return [c.args[0] for c in smtp.return_value.__enter__.return_value.send_message.call_args_list]


# ---------------------------------------------------------------- template and first name
def test_first_name():
    assert mailer.first_name("priya nair") == "Priya"
    assert mailer.first_name("  MEERA   Pillai ") == "Meera"
    assert mailer.first_name("mary-anne x") == "Mary-Anne"
    assert mailer.first_name("") == "there" and mailer.first_name(None) == "there"


def test_default_template_matches_the_agreed_text():
    t = mailer.load_template(None if False else mailer.Path("nope.toml"))
    assert t["subject"] == "Update on your application for {role}: Grade Capital"
    assert t["sender_address"] == "harshita@grade.capital" and t["sender_name"] == "Harshita Raikwar"
    assert t["body"].startswith("Dear {first_name},\n\nThank you for applying") and t["body"].endswith("Regards,")
    assert t["sig_title"] == "Human Resource Executive" and t["sig_phone"] == "+91- 8799701923"
    committed = mailer.load_template()                      # the committed email_template.toml equals the defaults
    assert committed == t


def test_render_fills_placeholders_text_and_html():
    tpl = {**mailer.DEFAULT_TEMPLATE, "subject": "Hi {first_name} - {role}", "body": "Dear {name} <b>\n\nAbout {role} & {first_name}. {unknown}"}
    r = mailer.render(tpl, "priya nair")
    assert r.subject == "Hi Priya - Social Presence Officer"
    assert r.text.startswith("Dear priya nair <b>\n\nAbout Social Presence Officer & Priya. {unknown}\n\nHarshita Raikwar\n")
    assert "&lt;b&gt;" in r.html and "&amp;" in r.html and "<p" in r.html and "<b>" not in r.html.replace("<br>", "")


def test_template_save_roundtrip_and_validation(tmp_path):
    p = tmp_path / "t.toml"
    tpl = {**mailer.DEFAULT_TEMPLATE, "body": 'Line "quoted" \\ back\n\nTwo', "subject": 'Say "hi" {first_name}'}
    mailer.save_template(tpl, p)
    assert mailer.load_template(p)["body"] == tpl["body"] and mailer.load_template(p)["subject"] == tpl["subject"]
    for bad in ({"subject": "a\nBcc: x@y.com"}, {"subject": ""}, {"body": " "}, {"sender_address": "nope"},
                {"sender_name": "A <b>"}):
        with pytest.raises(ValueError):
            mailer.save_template({**mailer.DEFAULT_TEMPLATE, **bad}, p)


# ---------------------------------------------------------------- sending
def test_message_is_plain_plus_html_without_cc_or_bcc(env, smtp):
    c = conn(env)
    db.set_decision(c, PRIYA, "shortlisted")
    res = mailer.send_to_candidates(c, [PRIYA], mailer.load_template(), SECRET, delay=0)
    assert [r["key"] for r in res["sent"]] == [PRIYA]
    m = sent_messages(smtp)[0]
    assert m["To"] == PRIYA and "Harshita Raikwar" in m["From"] and "<harshita@grade.capital>" in m["From"]
    assert m["Cc"] is None and m["Bcc"] is None
    assert m.get_body(("plain",)).get_content().startswith("Dear Priya,") and m.get_body(("html",)) is not None
    s = smtp.return_value.__enter__.return_value
    s.starttls.assert_called_once()
    s.login.assert_called_once_with("harshita@grade.capital", SECRET)
    assert smtp.call_args.args[:2] == ("smtp.gmail.com", 587)
    row = c.execute("SELECT * FROM emails").fetchone()
    assert (row["candidate_key"], row["to_addr"], row["status"], row["error"]) == (PRIYA, PRIYA, "sent", None)


def test_no_double_send_unless_again(env, smtp):
    c = conn(env)
    db.set_decision(c, PRIYA, "shortlisted")
    tpl = mailer.load_template()
    mailer.send_to_candidates(c, [PRIYA], tpl, SECRET, delay=0)
    second = mailer.send_to_candidates(c, [PRIYA], tpl, SECRET, delay=0)
    assert not second["sent"] and second["skipped"][0]["already"] and len(sent_messages(smtp)) == 1
    again = mailer.send_to_candidates(c, [PRIYA], tpl, SECRET, again=True, delay=0)
    assert len(again["sent"]) == 1 and len(sent_messages(smtp)) == 2
    assert c.execute("SELECT COUNT(*) FROM emails WHERE status='sent'").fetchone()[0] == 2


def test_bulk_skips_sent_and_survives_failures(env, smtp):
    c = conn(env)
    for k in db.all_candidate_keys(c):
        db.set_decision(c, k, None)
    for k in (PRIYA, MEERA, "dev.kapoor@example.com"):
        db.set_decision(c, k, "shortlisted")
    mailer.send_to_candidates(c, [PRIYA], mailer.load_template(), SECRET, delay=0)
    smtp.reset_mock()
    inner = smtp.return_value.__enter__.return_value
    inner.send_message.side_effect = [smtplib.SMTPRecipientsRefused({}), None]
    slept = []
    res = mailer.send_to_candidates(c, mailer.shortlisted_keys(c), mailer.load_template(), SECRET, delay=1.0, sleep=slept.append)
    assert len(res["sent"]) == 1 and len(res["failed"]) == 1 and "refused" in res["failed"][0]["error"]
    assert [s["key"] for s in res["skipped"]] == [PRIYA] and slept == [1.0]
    states = db.email_states(c)
    assert states[PRIYA]["sent"] and states[res["failed"][0]["key"]]["failed"]
    assert mailer.describe(states[res["failed"][0]["key"]])["text"].startswith("Email failed: ")
    # the failed one is retried by the next bulk run, the sent ones are not
    inner.send_message.side_effect = None
    res2 = mailer.send_to_candidates(c, mailer.shortlisted_keys(c), mailer.load_template(), SECRET, delay=0)
    assert [r["key"] for r in res2["sent"]] == [res["failed"][0]["key"]]


def test_auth_error_is_friendly(env, smtp):
    c = conn(env)
    db.set_decision(c, PRIYA, "shortlisted")
    smtp.return_value.__enter__.return_value.login.side_effect = smtplib.SMTPAuthenticationError(535, b"bad")
    res = mailer.send_to_candidates(c, [PRIYA], mailer.load_template(), "wrong", delay=0)
    assert "App Password" in res["failed"][0]["error"] and not res["sent"]


def test_missing_password_sends_nothing(env, smtp):
    c = conn(env)
    db.set_decision(c, PRIYA, "shortlisted")
    with pytest.raises(ValueError, match="Add the email password in Settings first"):
        mailer.send_to_candidates(c, [PRIYA], mailer.load_template(), "", delay=0)
    smtp.assert_not_called()
    assert c.execute("SELECT COUNT(*) FROM emails").fetchone()[0] == 0


def test_candidate_without_email_or_not_shortlisted_is_skipped(env, smtp):
    c = conn(env)
    c.execute("UPDATE candidates SET email='' WHERE key=?", (MEERA,))
    c.commit()
    db.set_decision(c, MEERA, "shortlisted")
    db.set_decision(c, PRIYA, "maybe")
    res = mailer.send_to_candidates(c, [MEERA, PRIYA], mailer.load_template(), SECRET, delay=0)
    assert not res["sent"] and not res["failed"]
    assert {s["reason"] for s in res["skipped"]} == {"No email address.", "Not shortlisted."}
    smtp.assert_not_called()


def test_crlf_in_address_is_not_valid():
    assert not mailer.valid_address("a@b.com\nBcc: x@y.com") and not mailer.valid_address("a@b.com, c@d.com")
    assert mailer.valid_address("a.b+c@d.co.in")


# ---------------------------------------------------------------- routes
def test_routes_preview_send_and_status(env, smtp):
    cl = app_client(env)
    cl.post("/api/decision", json={"key": PRIYA, "status": "shortlisted"})
    pv = cl.post("/api/email/preview", json={"keys": []}).json()
    assert pv["password_ok"] is False and "Add the email password in Settings first" in pv["message"]
    assert cl.post("/api/email/send", json={"keys": [PRIYA]}).status_code == 400
    smtp.assert_not_called()

    with_password(env)
    pv = cl.post("/api/email/preview", json={"keys": []}).json()
    assert pv["password_ok"] and pv["recipients"][0]["key"] == PRIYA
    assert pv["example"]["to"] == PRIYA and pv["example"]["body"].startswith("Dear Priya,")
    assert SECRET not in str(pv)

    r = cl.post("/api/email/send", json={"keys": [PRIYA]}).json()
    assert r["ok"] and len(r["sent"]) == 1
    assert cl.post("/api/email/send", json={"keys": [PRIYA]}).json()["sent"] == []        # no double send
    assert len(sent_messages(smtp)) == 1
    assert cl.post("/api/email/preview", json={"keys": [PRIYA], "again": True}).json()["recipients"]

    card = cl.get("/").text
    assert "Congratulations email sent · " in card and 'data-emailed="1"' in card and "Email shortlisted (" in card
    panel = cl.get("/panel", params={"key": PRIYA}).text
    assert "Congratulations email sent · " in panel and "Send again" in panel
    other = cl.get("/panel", params={"key": MEERA}).text
    assert "Send congratulations email" in other and "data-email-section" in other
    table = cl.get("/table").text
    assert ">Email<" in table and "Sent " in table and "Not sent" in table
    assert "Email" in cl.get("/table.csv").text.splitlines()[0]


def test_pending_count_and_failed_text(env, smtp):
    cl = app_client(env)
    with_password(env)
    smtp.return_value.__enter__.return_value.send_message.side_effect = OSError("boom")
    cl.post("/api/decision", json={"key": PRIYA, "status": "shortlisted"})
    n_before = cl.get("/").text.count("Email shortlisted (")
    out = cl.post("/api/email/send", json={"keys": [PRIYA]}).json()
    assert out["failed"] and not out["sent"]
    html = cl.get("/").text
    assert "Email failed: Could not reach Google" in html and n_before == 1


def test_email_settings_save_and_test_button(env, smtp):
    cl = app_client(env)
    page = cl.get("/settings").text
    assert "Password saved: <b>no</b>" in page and "harshita@grade.capital" in page and "Send test email to myself" in page
    r = cl.post("/settings/email", data={"sender_address": "h@grade.capital", "sender_name": "H R", "subject": "Hello {first_name}",
                                          "body": "Body {first_name}", "app_password": " abcd wxyz abcd wxyz "}, follow_redirects=False)
    assert r.status_code == 303
    assert mailer.load_template(env / "email_template.toml")["subject"] == "Hello {first_name}"
    assert S.saved_email_password(env / "secrets.toml") == SECRET
    assert f'app_password = "{SECRET}"' in (env / "secrets.toml").read_text()
    # blank password keeps the saved one; bad address is refused and nothing changes
    cl.post("/settings/email", data={"sender_address": "h@grade.capital", "sender_name": "H R", "subject": "S", "body": "B"})
    assert S.saved_email_password(env / "secrets.toml") == SECRET
    bad = cl.post("/settings/email", data={"sender_address": "nope", "sender_name": "H", "subject": "S", "body": "B"}, follow_redirects=True)
    assert "does not look like an email address" in bad.text

    t = cl.post("/api/email/test", json={"to": "me@example.com", "subject": "Typed {first_name}", "body": "Typed body {name}"}).json()
    assert t["ok"]
    m = sent_messages(smtp)[0]
    assert m["To"] == "me@example.com" and m["Subject"] == "Typed Priya" and "Typed body Priya Sharma" in m.get_body(("plain",)).get_content()
    assert cl.post("/api/email/test", json={"to": "not an address"}).status_code == 400
    assert db.connect(env / "s.db").execute("SELECT COUNT(*) FROM emails").fetchone()[0] == 0   # a test is not logged


def test_test_email_without_password_explains(env, smtp):
    r = app_client(env).post("/api/email/test", json={"to": "me@example.com"})
    assert r.status_code == 400 and "Add the email password in Settings first" in r.json()["error"]
    smtp.assert_not_called()


def test_password_never_in_any_page(env, smtp):
    with_password(env)
    cl = app_client(env)
    cl.post("/api/decision", json={"key": PRIYA, "status": "shortlisted"})
    cl.post("/api/email/send", json={"keys": [PRIYA]})
    pages = ["/", "/table", "/table.csv", "/settings", "/scoring", "/add", f"/panel?key={PRIYA}", "/export.csv?status=all"]
    for p in pages:
        assert SECRET not in cl.get(p).text, p
    assert "Password saved: <b>yes</b>" in cl.get("/settings").text
    assert 'value="' + SECRET not in cl.get("/settings").text
    assert SECRET not in cl.post("/api/email/preview", json={"keys": []}).text
    assert SECRET not in cl.post("/api/email/test", json={"to": "me@example.com"}).text


def test_shortlisted_page_lists_people_with_email_buttons(env, smtp):
    cl = app_client(env)
    for k in [r["candidate_key"] for r in conn(env).execute("SELECT candidate_key FROM decisions")]:
        cl.post("/api/decision", json={"key": k, "status": None})
    empty = cl.get("/shortlisted")
    assert empty.status_code == 200 and "No one shortlisted yet" in empty.text
    cl.post("/api/decision", json={"key": PRIYA, "status": "shortlisted"})
    cl.post("/api/decision", json={"key": MEERA, "status": "maybe"})
    page = cl.get("/shortlisted").text
    assert PRIYA in page and MEERA not in page
    assert "Email is not set up yet" in page and "data-email-row" in page and "data-email-all" in page
    assert "Send email to all not yet emailed (1)" in page and 'href="/shortlisted"' in page
    with_password(env)
    cl.post("/api/email/send", json={"keys": [PRIYA]})
    page = cl.get("/shortlisted").text
    assert "Email is not set up yet" not in page and "Send again" in page and "Congratulations email sent · " in page
    assert "Send email to all not yet emailed (0)" in page and "1 emailed" in page
    assert SECRET not in page


def test_signature_with_embedded_logo_and_links(env, smtp):
    c = conn(env)
    db.set_decision(c, PRIYA, "shortlisted")
    tpl = {**mailer.load_template(), "sig_linkedin": "https://www.linkedin.com/company/example"}
    mailer.send_to_candidates(c, [PRIYA], tpl, SECRET, delay=0)
    m = sent_messages(smtp)[0]
    page = m.get_body(("html",)).get_content()
    assert "GRADE CAPITAL" in page and "Crypto With Confidence" in page and "Human Resource Executive" in page
    assert 'href="tel:+918799701923"' in page and ">LinkedIn</a>" in page and 'href="https://grade.capital"' in page
    assert "border-left:3px solid #c0161d" in page and f'src="cid:{mailer.LOGO_CID}"' in page
    imgs = [p for p in m.walk() if p.get_content_type() == "image/png"]
    assert len(imgs) == 1 and imgs[0]["Content-ID"] == f"<{mailer.LOGO_CID}>"
    plain = m.get_body(("plain",)).get_content()
    assert plain.rstrip().endswith("https://www.linkedin.com/company/example") and "Human Resource Executive" in plain
    assert m["Bcc"] is None and m["Cc"] is None


def test_empty_linkedin_is_left_out_and_bad_links_refused(tmp_path):
    r = mailer.render({**mailer.DEFAULT_TEMPLATE, "sig_linkedin": ""}, "priya")
    assert ">LinkedIn<" not in r.html and ">Website<" in r.html
    with pytest.raises(ValueError):
        mailer.save_template({**mailer.DEFAULT_TEMPLATE, "sig_website": "javascript:alert(1)"}, tmp_path / "t.toml")
    with pytest.raises(ValueError):
        mailer.save_template({**mailer.DEFAULT_TEMPLATE, "sig_name": "a\nBcc: x@y.com"}, tmp_path / "t.toml")


def test_preview_shows_signature_and_logo_is_served(env, smtp):
    cl = app_client(env)
    cl.post("/api/decision", json={"key": PRIYA, "status": "shortlisted"})
    ex = cl.post("/api/email/preview", json={"keys": [PRIYA]}).json()["example"]
    assert "Human Resource Executive" in ex["html"] and 'src="/email/logo.png"' in ex["html"]
    assert cl.get("/email/logo.png").headers["content-type"] == "image/png"
    page = cl.get("/settings").text
    assert 'name="sig_linkedin"' in page and "mail-frame" in page
