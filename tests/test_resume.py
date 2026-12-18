import json

import pytest

from hiring import resume as R
from hiring.content import label_posts
from hiring.models import Post


class FakeMsg:
    def __init__(self, text):
        self.content = [type("B", (), {"text": text})()]


class FakeClient:
    """Mock Anthropic client: replies are chosen by keyword found in the resume prompt."""

    def __init__(self, replies):
        self.replies, self.calls = replies, 0
        self.messages = self

    def create(self, **kw):
        self.calls += 1
        prompt = kw["messages"][0]["content"]
        r = self.replies(prompt) if callable(self.replies) else self.replies
        if isinstance(r, list):
            r = r[min(self.calls - 1, len(r) - 1)]
        return FakeMsg(r)


def reply(f, a, n, q='"x"'):
    mk = lambda s: {"score": s, "reason": f"Evidence {q}"}  # noqa: E731
    return json.dumps({"finance": mk(f), "ai": mk(a), "numbers": mk(n)})


def by_resume(prompt):
    if "STRONG" in prompt:
        return reply(5, 4, 5)
    if "NONUMBERS" in prompt:
        return reply(4, 3, 1)
    return reply(1, 1, 1)


RESUMES = {"strong": "STRONG: grew fintech Instagram 300% with 4.2x ROAS using ChatGPT",
           "nonumbers": "NONUMBERS: managed social media for a bank, used AI tools",
           "weak": "WEAK: fresher, hobby blogging"}


def test_strong_beats_nonumbers_beats_weak():
    client = FakeClient(by_resume)
    totals = {}
    for k, txt in RESUMES.items():
        ev = R.evaluate(txt, client)
        assert ev.ok
        totals[k] = sum(v["score"] for v in ev.scores.values())
    assert totals["strong"] > totals["nonumbers"] > totals["weak"]
    assert (totals["strong"], totals["nonumbers"], totals["weak"]) == (14, 8, 3)


def test_quote_verification():
    txt = "Grew follower base 300% in six months"
    r = json.dumps({c: {"score": 4, "reason": 'Shows "300% in six months".'} for c in R.CRITERIA})
    ev = R.evaluate(txt, FakeClient(r))
    assert ev.scores["finance"]["quote_found"] is True
    r2 = json.dumps({c: {"score": 4, "reason": 'Says "made up quote".'} for c in R.CRITERIA})
    assert R.evaluate(txt, FakeClient(r2)).scores["ai"]["quote_found"] is False


def test_fenced_json_and_preamble():
    ok = reply(3, 3, 3)
    assert R.evaluate("t", FakeClient("```json\n" + ok + "\n```")).ok
    assert R.evaluate("t", FakeClient("Here you go: " + ok)).ok


@pytest.mark.parametrize("bad", [
    "not json at all",
    json.dumps({"finance": {"score": 5, "reason": "x"}}),                       # missing criteria
    reply(6, 3, 3), reply(0, 3, 3), reply(3.5, 3, 3),                           # out of range / not int
    json.dumps({c: {"score": 3, "reason": ""} for c in R.CRITERIA}),            # empty reason
])
def test_invalid_json_is_failure_not_zero(bad):
    c = FakeClient(bad)
    ev = R.evaluate("t", c)
    assert not ev.ok and ev.scores == {} and "failed" in ev.error
    assert c.calls == 2  # one retry


def test_retry_recovers():
    ev = R.evaluate("t", FakeClient(["garbage", reply(2, 2, 2)]))
    assert ev.ok and ev.scores["ai"]["score"] == 2


def test_api_exception_handled():
    class Boom:
        class messages:  # noqa: N801
            @staticmethod
            def create(**kw):
                raise RuntimeError("rate limited")
    ev = R.evaluate("t", Boom())
    assert not ev.ok and "rate limited" in ev.error


def test_model_id_used():
    seen = {}

    class C(FakeClient):
        def create(self, **kw):
            seen.update(kw)
            return super().create(**kw)
    R.evaluate("t", C(reply(3, 3, 3)))
    assert seen["model"] == "claude-sonnet-5-5"


def test_extract_docx(tmp_path):
    import docx
    d = docx.Document()
    d.add_paragraph("Senior marketer. Grew revenue 40%.")
    p = tmp_path / "r.docx"
    d.save(p)
    assert "Grew revenue 40%" in R.extract_text(p)


def _tiny_pdf(text):
    objs = ["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1>>",
            "<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>",
            None, "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>"]
    stream = f"BT /F1 12 Tf 20 100 Td ({text}) Tj ET"
    objs[3] = f"<</Length {len(stream)}>>\nstream\n{stream}\nendstream"
    out, offs = "%PDF-1.4\n", []
    for i, o in enumerate(objs, 1):
        offs.append(len(out))
        out += f"{i} 0 obj\n{o}\nendobj\n"
    x = len(out)
    out += f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n" + "".join(f"{o:010d} 00000 n \n" for o in offs)
    out += f"trailer<</Size {len(objs) + 1}/Root 1 0 R>>\nstartxref\n{x}\n%%EOF"
    return out.encode("latin-1")


def test_extract_pdf(tmp_path):
    p = tmp_path / "r.pdf"
    p.write_bytes(_tiny_pdf("ROAS 4.2x on fintech"))
    assert "ROAS 4.2x" in R.extract_text(p)


def test_extract_errors(tmp_path):
    with pytest.raises(R.ResumeError):
        R.extract_text(tmp_path / "missing.pdf")
    (tmp_path / "x.xyz").write_text("a")
    with pytest.raises(R.ResumeError):
        R.extract_text(tmp_path / "x.xyz")


def test_evaluate_file_missing_is_flagged():
    text, ev = R.evaluate_file("", FakeClient(reply(3, 3, 3)))
    assert not ev.ok and ev.error == "no resume provided"
    text, ev = R.evaluate_file("nope.pdf", FakeClient(reply(3, 3, 3)))
    assert not ev.ok and "not found" in ev.error


def test_label_posts_mocked():
    posts = [Post("1", "2026-12-01", "SIP explained"), Post("2", "2026-12-02", "Buy my course"),
             Post("3", "2026-12-03", "Retweet of @SEBI_India")]
    c = FakeClient(json.dumps({"labels": ["educational", "promotional", "bogus"],
                               "credibility_signals": ["reposted SEBI_India"],
                               "content_quality": 4, "finance_relevance": 3, "credibility": 2, "reason": "ok"}))
    r = label_posts(posts, c)
    assert r["mix"] == {"educational": 0.3333, "other": 0.3333, "promotional": 0.3333}
    assert r["credibility_signals"] == ["reposted SEBI_India"] and r["finance_relevance"] == 3
    assert "error" in label_posts(posts, FakeClient(json.dumps({"labels": ["educational"]})))  # ratings missing
    assert "error" in label_posts(posts, FakeClient("junk"))


def test_company_evidence_passed_to_prompt():
    seen = {}

    class C(FakeClient):
        def create(self, **kw):
            seen["sys"], seen["prompt"] = kw["system"], kw["messages"][0]["content"]
            return super().create(**kw)
    r = json.dumps({c: {"score": 4, "reason": 'Shows "grew 5x".'} for c in R.CRITERIA})
    ev = R.evaluate("resume text", C(r), company_evidence="Acme page: grew 5x in a year")
    assert "COMPANY ACCOUNT RESULTS" in seen["prompt"] and "grew 5x" in seen["prompt"]
    assert ev.scores["numbers"]["quote_found"] is True
