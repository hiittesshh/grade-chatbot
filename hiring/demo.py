"""Build a demo database from the fixture sheet with fake collectors and a fake AI client.
No network, no real profiles. Usage: python -m hiring.demo   (then HIRING_DB=data/demo.db streamlit run dashboard.py)
"""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path

from .collectors.base import Collector
from .config import ROOT, load_config
from .models import FetchResult, Post, Profile, utcnow
from . import pipeline
from .sheet import import_sheet


class _Fake(Collector):
    name = "demo"

    def __init__(self, platform):
        super().__init__()
        self.platform = platform

    def _fetch(self, handle):
        if "chitra" in handle:
            return FetchResult.failure(self.platform, "demo", "demo: simulated block")
        h = int(hashlib.md5(handle.encode()).hexdigest()[:6], 16)
        n = 5 + h % 40
        posts = [Post(str(i), (utcnow()).isoformat(), f"Demo post {i} about SIP and markets", likes=20 + h % 200,
                      comments=2 + h % 15, views=None if self.platform == "linkedin" else 500 + h % 4000,
                      type="text" if self.platform != "instagram" else "image") for i in range(n)]
        return FetchResult(platform=self.platform, source="demo", raw={"demo": True},
                           profile=Profile(self.platform, handle, followers=300 + (h % 12) * 900,
                                           bio="demo bio"), posts=posts)


class _Msg:
    def __init__(self, t):
        self.content = [type("B", (), {"text": t})()]


class _FakeClient:
    messages = None

    def __init__(self):
        self.messages = self

    def create(self, **kw):
        p = kw["messages"][0]["content"]
        if p.startswith("RESUME:"):
            k = int(hashlib.md5(p.encode()).hexdigest()[:2], 16) % 5 + 1
            q = p[8:30].replace('"', "")
            return _Msg(json.dumps({c: {"score": k, "reason": f'Demo reason quoting "{q}"'}
                                    for c in ("finance", "ai", "numbers")}))
        k = int(hashlib.md5(p.encode()).hexdigest()[:2], 16) % 5 + 1
        return _Msg(json.dumps({"labels": ["educational"] * 5, "content_quality": k, "finance_relevance": k,
                                "credibility": max(1, k - 1), "credibility_signals": [], "reason": "demo judgement"}))


def build(db_path: str = "data/demo.db") -> str:
    cfg = load_config()
    cfg["general"]["db_path"] = db_path
    cfg["general"]["data_dir"] = str(Path(db_path).parent / "demo_snapshots")
    resdir = ROOT / "data" / "demo_resumes"
    resdir.mkdir(parents=True, exist_ok=True)
    sheet = (ROOT / "tests" / "fixtures" / "stage1_sheet.csv").read_text(encoding="utf-8")
    for n, txt in (("asha", "Fintech marketer. Grew AUM 40% using ChatGPT."), ("asha2", "Fintech marketer. ROAS 4x."),
                   ("ben", "Brand manager for Bens Brand.")):
        (resdir / f"{n}.txt").write_text(txt, encoding="utf-8")
    sheet = sheet.replace("resumes/asha.pdf", str(resdir / "asha.txt")).replace("resumes/asha2.pdf", str(resdir / "asha2.txt")) \
        .replace("https://drive.example.com/ben.pdf", str(resdir / "ben.txt"))
    tmp = ROOT / "data" / "demo_sheet.csv"
    tmp.write_text(sheet, encoding="utf-8")
    cands, _ = import_sheet(tmp)
    stats = pipeline.run_candidates(cands, cfg, {}, client=_FakeClient(), factory=lambda p: _Fake(p))
    return stats.summary()


if __name__ == "__main__":
    print(build())
    print("Demo database at data/demo.db. View it with:  set HIRING_DB=data/demo.db && streamlit run dashboard.py")
