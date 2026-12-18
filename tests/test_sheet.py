from pathlib import Path

import pandas as pd

from hiring import sheet as S

FIX = Path(__file__).parent / "fixtures" / "stage1_sheet.csv"


def test_column_mapping_fuzzy():
    cm = S.map_columns(list(S.read_table(FIX).columns))
    f = cm["fields"]
    assert f["email"] == "Email Address" and f["phone"] == "Phone Number"
    assert f["expected_ctc"] == "Expected CTC" and f["current_ctc"] == "Current CTC (LPA)"
    assert f["notice"] == "How soon can you join?" and f["work_mode"] == "Remote or in office?"
    assert f["linkedin"] == "LinkedIn Profile Link" and f["x"] == "X (Twitter)"
    assert f["youtube"] == "YouTube Channel" and f["resume"] == "Upload Resume"
    assert cm["company"]["all"] == "Is any shared profile a company account?"
    assert f["name"] == "Full Name"


def test_column_override_wins():
    cm = S.map_columns(["Foo", "Mail"], overrides={"email": "Foo"})
    assert cm["fields"]["email"] == "Foo"


def test_import_normalisation_and_dedupe():
    cands, _ = S.import_sheet(FIX)
    assert len(cands) == 3  # Asha twice (case-different email) -> merged
    asha = next(c for c in cands if c.email == "asha@example.com")
    assert asha.phone == "9876543210"
    assert asha.profiles["linkedin"]["handle"] == "asha-rao"
    assert asha.profiles["x"]["handle"] == "asha_fin"
    assert asha.profiles["youtube"]["handle"] == "ashafin"
    assert asha.profiles["instagram"]["url"] == "https://www.instagram.com/asha.fin/"
    assert asha.notice_days == 15 and asha.work_mode == "Hybrid"  # later row wins
    assert asha.expected_ctc == 15.0 and asha.resume == "resumes/asha2.pdf"
    assert not any(p["is_company"] for p in asha.profiles.values())


def test_company_flags():
    cands, _ = S.import_sheet(FIX)
    ben = next(c for c in cands if c.email == "ben@example.com")
    assert ben.profiles["linkedin"]["is_company"] is True      # /company/ URL
    assert ben.profiles["instagram"]["is_company"] is True     # cell says "Instagram"
    assert ben.current_ctc == 12.0 and ben.expected_ctc == 18.0 and ben.notice_days == 30
    chitra = next(c for c in cands if c.phone == "9999900000")
    assert chitra.email == "" and chitra.key == "phone:9999900000"   # dedupe fallback key
    assert all(p["is_company"] for p in chitra.profiles.values())     # "Yes" -> all shared
    assert chitra.expected_ctc == 120.0 and chitra.notice_days == 60


def test_parsers():
    assert S.parse_notice_days("Immediate") == 0 and S.parse_notice_days("3 weeks") == 21
    assert S.parse_notice_days("") is None and S.parse_notice_days("soonish") is None
    assert S.parse_ctc_lpa("₹ 12,00,000") == 12.0 and S.parse_ctc_lpa("12L") == 12.0
    assert S.parse_ctc_lpa("") is None
    assert S.norm_social("youtube", "https://youtube.com/channel/UC" + "a" * 22)[1].endswith("a" * 22)
    assert S.norm_social("x", "https://x.com/foo?s=20")[0] == "foo"
    assert S.norm_social("instagram", "") == ("", "", False)


def test_combined_social_column():
    df = pd.DataFrame([{"Name": "Z", "Email": "z@x.com",
                        "Social profiles": "https://instagram.com/zed, https://twitter.com/zed_x youtube.com/@zedtv"}])
    cands, _ = S.parse_dataframe(df)
    assert set(cands[0].profiles) == {"instagram", "x", "youtube"}
    assert cands[0].profiles["x"]["handle"] == "zed_x"


def test_xlsx_roundtrip(tmp_path):
    p = tmp_path / "s.xlsx"
    S.read_table(FIX).to_excel(p, index=False)
    cands, _ = S.import_sheet(p)
    assert len(cands) == 3

def test_easy_apply_export_names_and_setup_column():
    import pandas as pd
    from hiring.sheet import parse_dataframe, tidy_name
    assert tidy_name("Ansh, Agarwal") == "Ansh Agarwal" and tidy_name("hitesh, mehta") == "Hitesh Mehta"
    assert tidy_name("Asha Rao") == "Asha Rao"
    df = pd.DataFrame([{"Name": "Ansh, Agarwal", "Email": "a@x.com", "Which setup works for you?": "Remote, Hybrid",
                        "LinkedIn profile link": "http://www.linkedin.com/in/anshagarwal99",
                        "Social profile link (personal account or one you manage professionally)":
                            "https://www.instagram.com/ansh7996?hvrq=MTIy%3D%3D&utm_source=qr"}])
    cands, _ = parse_dataframe(df)
    c = cands[0]
    assert c.name == "Ansh Agarwal" and c.work_mode == "Remote, Hybrid"
    assert c.profiles["instagram"]["handle"] == "ansh7996"
    assert c.profiles["linkedin"]["handle"] == "anshagarwal99"
