"""Congratulations emails for shortlisted candidates, sent from Google Workspace over SMTP.

Template (subject, body, sender name and address) lives in email_template.toml (not secret, committed).
The Google App Password lives only in secrets.toml under [email] app_password (see settings.py).
Every attempt is logged in the `emails` table; a candidate who was sent the email is never emailed again unless
the caller passes again=True.
"""
from __future__ import annotations

import html
import re
import smtplib
import ssl
import threading
import time
import tomllib
from dataclasses import dataclass
from datetime import datetime
from email.message import EmailMessage
from email.utils import formataddr
from pathlib import Path
from typing import Callable, Optional

from . import db
from .config import ROOT, read_path, write_path

SMTP_HOST, SMTP_PORT = "smtp.gmail.com", 587
PLACEHOLDERS = ("first_name", "name", "role")

DEFAULT_TEMPLATE = {
    "sender_address": "harshita@grade.capital",
    "sender_name": "Harshita Raikwar",
    "role": "Social Presence Officer",
    "subject": "Update on your application for {role}: Grade Capital",
    "body": """Dear {first_name},

Thank you for applying for the {role} role at Grade Capital. We truly appreciate the time and effort you put into your application.

We're happy to let you know that you've been shortlisted for the next round. Our team will reach out to you shortly with the next steps.

Regards,""",
    # the signature under the message (the logo is assets/signature_logo.png, embedded in the email)
    "sig_company": "GRADE CAPITAL",
    "sig_tagline": "Crypto With Confidence",
    "sig_name": "Harshita Raikwar",
    "sig_title": "Human Resource Executive",
    "sig_phone": "+91- 8799701923",
    "sig_linkedin": "https://www.linkedin.com/company/grade-capital",
    "sig_website": "https://grade.capital",
}
SIG_FIELDS = ("sig_company", "sig_tagline", "sig_name", "sig_title", "sig_phone", "sig_linkedin", "sig_website")
LOGO_PATH = ROOT / "assets" / "signature_logo.png"
LOGO_CID = "gc-signature-logo"
SAMPLE = {"name": "Priya Sharma", "role": "Social Presence Officer"}
NO_PASSWORD = "Add the email password in Settings first."
_EMAIL = re.compile(r"^[^@\s,;<>\"']+@[^@\s,;<>\"']+\.[^@\s,;<>\"']+$")
_send_lock = threading.Lock()                  # one send run at a time, so two clicks can never double-send


# ---------------------------------------------------------------- template file
def load_template(path: Path | None = None) -> dict:
    p = path or read_path("email_template.toml")
    data: dict = {}
    if p.exists():
        try:
            data = tomllib.loads(p.read_text(encoding="utf-8"))
        except Exception:  # noqa: BLE001
            data = {}
    out = dict(DEFAULT_TEMPLATE)
    for k in out:
        if isinstance(data.get(k), str) and (data[k].strip() or k in SIG_FIELDS):
            out[k] = data[k].replace("\r\n", "\n").replace("\r", "\n").strip()
    return out


def _single_line(label: str, value: str) -> str:
    value = (value or "").strip()
    if not value:
        raise ValueError(f"{label} cannot be empty.")
    if "\n" in value or "\r" in value:
        raise ValueError(f"{label} must be a single line.")
    return value


def validate(tpl: dict) -> dict:
    """Clean the editable fields; raises ValueError with a plain message."""
    out = dict(tpl)
    out["subject"] = _single_line("The subject", tpl.get("subject", ""))
    out["sender_name"] = _single_line("The sender name", tpl.get("sender_name", ""))
    out["sender_address"] = _single_line("The sender address", tpl.get("sender_address", ""))
    if not _EMAIL.match(out["sender_address"]):
        raise ValueError("The sender address does not look like an email address.")
    if "<" in out["sender_name"] or ">" in out["sender_name"]:
        raise ValueError("The sender name cannot contain < or >.")
    body = (tpl.get("body") or "").replace("\r\n", "\n").replace("\r", "\n").strip()
    if not body:
        raise ValueError("The message cannot be empty.")
    out["body"] = body
    out["role"] = _single_line("The role", tpl.get("role") or DEFAULT_TEMPLATE["role"])
    for k in SIG_FIELDS:
        v = str(tpl.get(k, DEFAULT_TEMPLATE[k]) or "").strip()
        if "\n" in v or "\r" in v:
            raise ValueError("Each signature line must be a single line.")
        if k in ("sig_linkedin", "sig_website") and v and not re.match(r"^https?://[^\s\"'<>]+$", v):
            raise ValueError("The LinkedIn and website links must start with https://")
        out[k] = v
    return out


def _toml_str(s: str) -> str:
    if "\n" not in s:
        return '"' + s.replace("\\", "\\\\").replace('"', '\\"') + '"'
    return '"""\n' + s.replace("\\", "\\\\").replace('"', '\\"') + '\n"""'


def save_template(tpl: dict, path: Path | None = None) -> dict:
    tpl = validate(tpl)
    p = path or write_path("email_template.toml")
    lines = ["# Congratulations email. Not secret; edit on the Settings page or here.",
             "# Placeholders: {first_name}, {name}, {role}. The App Password is NOT here (secrets.toml, [email]).", ""]
    for k in ("sender_address", "sender_name", "role", "subject", "body", *SIG_FIELDS):
        lines.append(f"{k} = {_toml_str(tpl[k])}")
    p.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return tpl


# ---------------------------------------------------------------- rendering
def first_name(name: Optional[str]) -> str:
    """First word of the name, title-cased ('PRIYA  nair' -> 'Priya'). 'there' when there is no name."""
    words = (name or "").split()
    return words[0].title() if words else "there"


def fill(text: str, name: Optional[str], role: str) -> str:
    vals = {"first_name": first_name(name), "name": " ".join((name or "").split()) or "there", "role": role}
    for k, v in vals.items():
        text = text.replace("{" + k + "}", v)
    return text


@dataclass
class Rendered:
    subject: str
    text: str
    html: str


def _sig(tpl: dict, k: str) -> str:
    return str(tpl.get(k, DEFAULT_TEMPLATE.get(k, "")) or "").strip()


def signature_text(tpl: dict) -> str:
    lines = [_sig(tpl, k) for k in ("sig_name", "sig_title", "sig_company", "sig_phone", "sig_website", "sig_linkedin")]
    return "\n".join(x for x in lines if x)


def signature_html(tpl: dict, logo_src: Optional[str]) -> str:
    """Email-safe signature: logo on the left, a red rule, then company, tagline, links, name, title, phone."""
    e = html.escape
    font = "font-family:Arial,Helvetica,sans-serif;"
    link = "color:#1155cc;font-weight:bold;text-decoration:underline"
    links = [f'<a href="{e(_sig(tpl, k))}" style="{link}">{label}</a>'
             for k, label in (("sig_linkedin", "LinkedIn"), ("sig_website", "Website")) if _sig(tpl, k)]
    rows = []
    if _sig(tpl, "sig_company"):
        rows.append(f'<div style="{font}font-size:21px;font-weight:bold;color:#202124;line-height:1.3">{e(_sig(tpl, "sig_company"))}</div>')
    if _sig(tpl, "sig_tagline"):
        rows.append(f'<div style="{font}font-size:14px;color:#202124;line-height:1.5">{e(_sig(tpl, "sig_tagline"))}</div>')
    if links:
        rows.append(f'<div style="{font}font-size:14px;color:#202124;line-height:1.5">{" | ".join(links)}</div>')
    for k in ("sig_name", "sig_title"):
        if _sig(tpl, k):
            rows.append(f'<div style="{font}font-size:14px;font-weight:bold;color:#888888;line-height:1.5">{e(_sig(tpl, k))}</div>')
    if _sig(tpl, "sig_phone"):
        tel = re.sub(r"[^\d+]", "", _sig(tpl, "sig_phone"))
        rows.append(f'<div style="{font}font-size:14px;line-height:1.5"><a href="tel:{e(tel)}" style="{link}">'
                    f'{e(_sig(tpl, "sig_phone"))}</a></div>')
    logo = (f'<td style="padding:0 16px 0 24px;vertical-align:middle"><img src="{e(logo_src)}" width="90" height="90" '
            f'alt="{e(_sig(tpl, "sig_company") or "Logo")}" style="display:block;border:0"></td>') if logo_src else ""
    return ('<table cellpadding="0" cellspacing="0" border="0" style="margin-top:8px;border-collapse:collapse"><tr>'
            f'{logo}<td style="border-left:3px solid #c0161d;padding:2px 0 2px 12px;vertical-align:middle">'
            f'{"".join(rows)}</td></tr></table>')


def render(tpl: dict, name: Optional[str], role: Optional[str] = None, logo_src: Optional[str] = "cid") -> Rendered:
    """logo_src: "cid" for a real email (the logo travels inside it), a URL for a page preview, None for no logo."""
    role = role or tpl.get("role") or DEFAULT_TEMPLATE["role"]
    subject = " ".join(fill(tpl["subject"], name, role).split())
    sig_t = signature_text(tpl)
    text = fill(tpl["body"], name, role).strip() + ("\n\n" + sig_t if sig_t else "") + "\n"
    paras = [p for p in re.split(r"\n\s*\n", fill(tpl["body"], name, role).strip()) if p.strip()]
    body = "".join(f'<p style="margin:0 0 14px">{html.escape(p).replace(chr(10), "<br>")}</p>' for p in paras)
    if logo_src == "cid":
        logo_src = f"cid:{LOGO_CID}" if LOGO_PATH.exists() else None
    page = ('<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#1d2530">'
            f"{body}{signature_html(tpl, logo_src)}</div>")
    return Rendered(subject, text, page)


def valid_address(addr: Optional[str]) -> bool:
    return bool(addr and _EMAIL.match(addr.strip()))


# ---------------------------------------------------------------- sending
def friendly_error(exc: Exception) -> str:
    if isinstance(exc, smtplib.SMTPAuthenticationError):
        return "Google rejected the sign-in. Check the App Password in Settings."
    if isinstance(exc, smtplib.SMTPRecipientsRefused):
        return "The address was refused by the mail server."
    if isinstance(exc, (TimeoutError, ConnectionError, OSError)) and not isinstance(exc, smtplib.SMTPException):
        return "Could not reach Google's mail server. Check the internet connection."
    msg = " ".join(str(exc).split()) or exc.__class__.__name__
    return msg[:200]


def smtp_send(to: str, rendered: Rendered, sender_name: str, sender_address: str, password: str) -> None:
    """Send one message. Raises on any failure. No CC, no BCC."""
    msg = EmailMessage()
    msg["From"] = formataddr((sender_name, sender_address))
    msg["To"] = to
    msg["Subject"] = rendered.subject
    msg.set_content(rendered.text)
    msg.add_alternative(rendered.html, subtype="html")
    if f"cid:{LOGO_CID}" in rendered.html and LOGO_PATH.exists():
        msg.get_body(("html",)).add_related(LOGO_PATH.read_bytes(), "image", "png", cid=f"<{LOGO_CID}>",
                                            filename="logo.png", disposition="inline")
    with smtplib.SMTP(SMTP_HOST, SMTP_PORT, timeout=30) as s:
        s.ehlo()
        s.starttls(context=ssl.create_default_context())
        s.ehlo()
        s.login(sender_address, password)
        s.send_message(msg)


def send_test(to: str, tpl: dict, password: str) -> Rendered:
    """Send the template, filled with sample values, to `to`. Returns what was sent."""
    if not password:
        raise ValueError(NO_PASSWORD)
    if not valid_address(to):
        raise ValueError("Type a valid email address to send the test to.")
    tpl = validate(tpl)
    r = render(tpl, SAMPLE["name"], SAMPLE["role"] if tpl["role"] == DEFAULT_TEMPLATE["role"] else tpl["role"])
    smtp_send(to.strip(), r, tpl["sender_name"], tpl["sender_address"], password)
    return r


# ---------------------------------------------------------------- who gets it
def nice_time(iso: Optional[str]) -> str:
    """UTC ISO time -> local '18 Dec, 4:30 PM'."""
    if not iso:
        return ""
    try:
        d = datetime.fromisoformat(iso).astimezone()
    except ValueError:
        return iso[:16]
    return f"{d.day} {d:%b}, {d.hour % 12 or 12}:{d:%M} {'AM' if d.hour < 12 else 'PM'}"


def describe(state: Optional[dict]) -> dict:
    """{"state": 'sent'|'failed'|None, "text": ..., "sent": bool} from db.email_states()[key]."""
    state = state or {}
    if state.get("sent"):
        return {"state": "sent", "sent": True, "text": f"Congratulations email sent · {nice_time(state['sent']['sent_at'])}"}
    if state.get("failed"):
        return {"state": "failed", "sent": False, "text": f"Email failed: {state['failed']['error'] or 'unknown error'}"}
    return {"state": None, "sent": False, "text": ""}


def shortlisted_keys(conn) -> list[str]:
    """Shortlisted, scored candidates, best first."""
    dec = db.all_decisions(conn)
    keys = [k for k in db.all_candidate_keys(conn) if (dec.get(k) or {}).get("status") == "shortlisted"]
    def rank(k):
        sc = db.load_score(conn, k)
        return (sc["rank"] if sc else 10 ** 9, k)
    return sorted(keys, key=rank)


def plan(conn, keys: list[str], again: bool = False) -> dict:
    """Split keys into people who would get the email and people skipped (with the reason)."""
    sent = db.email_states(conn)
    dec = db.all_decisions(conn)
    to_send, skipped = [], []
    for k in dict.fromkeys(keys):
        c = db.candidate_row(conn, k)
        if c is None:
            skipped.append({"key": k, "name": k, "reason": "Not in the candidate list."})
            continue
        name = c["name"] or k
        addr = (c["email"] or "").strip()
        if (dec.get(k) or {}).get("status") != "shortlisted":
            skipped.append({"key": k, "name": name, "reason": "Not shortlisted."})
        elif not valid_address(addr):
            skipped.append({"key": k, "name": name, "reason": "No email address.", "no_email": True})
        elif (sent.get(k) or {}).get("sent") and not again:
            skipped.append({"key": k, "name": name, "reason": "Already emailed.", "already": True})
        else:
            to_send.append({"key": k, "name": name, "email": addr})
    return {"recipients": to_send, "skipped": skipped}


def send_to_candidates(conn, keys: list[str], tpl: dict, password: str, again: bool = False, delay: float = 1.0,
                       sleep: Callable[[float], None] = time.sleep) -> dict:
    """Send one by one with a pause between messages. A failure is logged and the rest continue.
    -> {"sent": [...], "failed": [{..., "error"}], "skipped": [...]}"""
    if not password:
        raise ValueError(NO_PASSWORD)
    tpl = validate(tpl)
    result = {"sent": [], "failed": [], "skipped": []}
    with _send_lock:
        p = plan(conn, keys, again)               # decided after taking the lock, so a finished run is respected
        result["skipped"] = p["skipped"]
        first = True
        for r in p["recipients"]:
            if not first and delay:
                sleep(delay)
            first = False
            rendered = render(tpl, r["name"])
            try:
                smtp_send(r["email"], rendered, tpl["sender_name"], tpl["sender_address"], password)
            except Exception as e:  # noqa: BLE001
                err = friendly_error(e)
                db.record_email(conn, r["key"], r["email"], rendered.subject, "failed", err)
                result["failed"].append({**r, "error": err})
            else:
                db.record_email(conn, r["key"], r["email"], rendered.subject, "sent")
                result["sent"].append(r)
    return result
