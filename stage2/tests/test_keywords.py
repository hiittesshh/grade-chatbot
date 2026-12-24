from hiring import keywords as K


def groups(text):
    return {g["group"]: g for g in K.find(text)}


def test_finds_each_group_and_lists_terms():
    g = groups("Ran SEO and GEO for a fintech; wrote SIP explainers with ChatGPT and Midjourney.")
    assert g["SEO"]["found"] and g["SEO"]["terms"] == ["SEO"]
    assert g["GEO / AI search"]["terms"] == ["GEO"]
    assert g["AI tools"]["terms"] == ["ChatGPT", "Midjourney"]
    assert {"fintech", "SIP"} <= set(g["Finance"]["terms"])


def test_not_found_and_no_false_hits_from_lookalike_words():
    g = groups("Studied geography in Seoul; managed a fashion brand's Instagram.")
    assert not g["SEO"]["found"] and not g["GEO / AI search"]["found"]
    assert not g["AI tools"]["found"] and not g["Finance"]["found"]
    assert [x["group"] for x in K.find("")] == ["SEO", "GEO / AI search", "AI tools", "Finance"]


def test_long_forms():
    g = groups("Generative engine optimisation and search engine optimization; prompt engineering; mutual funds.")
    assert g["GEO / AI search"]["found"] and g["SEO"]["found"] and "prompt writing" in g["AI tools"]["terms"]
    assert "mutual funds" in g["Finance"]["terms"]
