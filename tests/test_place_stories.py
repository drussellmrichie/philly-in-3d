"""content/place_stories.yaml's check (pipeline/place_stories.py): sources, status, length, and the served file."""
from pipeline import place_stories as ps


def _run(stories, monkeypatch, tmp_path, write=True):
    monkeypatch.setattr(ps, "load", lambda: stories)
    monkeypatch.setattr(ps, "load_tour", lambda: [])
    out = tmp_path / "place_stories.json"
    monkeypatch.setattr(ps, "OUT", out)
    monkeypatch.setattr(ps, "ROOT", tmp_path)
    if write:
        out.write_text(ps._text(ps.served(stories)), encoding="utf-8")
    errs, warns = [], []
    ps.check(errs.append, warns.append)
    return errs, warns


OK = {"id": "a", "place": "P", "caption": "C", "text": "T", "status": "verified",
      "sources": [{"title": "S", "url": "https://example.org/"}]}


def test_the_repo_file_passes():
    errs, _ = [], []
    ps.check(errs.append, _.append)
    assert errs == []


def test_verified_needs_a_source(monkeypatch, tmp_path):
    errs, _ = _run([{**OK, "sources": []}, {**OK, "id": "b"}], monkeypatch, tmp_path)
    assert any("no source" in e for e in errs)


def test_a_source_without_url_needs_a_dated_citation(monkeypatch, tmp_path):
    errs, _ = _run([{**OK, "sources": [{"title": "A book"}]}, {**OK, "id": "b"}], monkeypatch, tmp_path)
    assert any("full citation" in e for e in errs)
    errs, _ = _run([{**OK, "sources": [{"title": "A book", "citation": "Smith, A Book (Penn Press, 1999)"}]}, {**OK, "id": "b"}],
                   monkeypatch, tmp_path)
    assert errs == []


def test_needs_check_is_kept_off_the_card(monkeypatch, tmp_path):
    stories = [OK, {**OK, "id": "b", "status": "needs_check", "sources": []}, {**OK, "id": "c"}]
    errs, warns = _run(stories, monkeypatch, tmp_path)
    assert errs == [] and any("b: needs_check" in w for w in warns)
    assert [s["id"] for s in ps.served(stories)["stories"]] == ["a", "c"]


def test_bad_status_long_caption_and_marketing(monkeypatch, tmp_path):
    errs, _ = _run([{**OK, "status": "maybe"}, {**OK, "id": "b", "caption": "x" * 200},
                    {**OK, "id": "c", "text": "An iconic street."}], monkeypatch, tmp_path)
    assert any("bad status" in e for e in errs)
    assert any("caption is 200" in e for e in errs)
    assert any("'iconic'" in e for e in errs)


def test_american_spelling(monkeypatch, tmp_path):
    errs, _ = _run([{**OK, "text": "The square at its centre."}, {**OK, "id": "b", "place": "Centre Square"}],
                   monkeypatch, tmp_path)
    assert sum("American spelling" in e for e in errs) == 2


def test_a_stale_served_file_fails(monkeypatch, tmp_path):
    errs, _ = _run([OK, {**OK, "id": "b"}], monkeypatch, tmp_path, write=False)
    assert any("missing" in e for e in errs)
    (tmp_path / "place_stories.json").write_text("{}", encoding="utf-8")
    errs, _ = _run([OK, {**OK, "id": "b"}], monkeypatch, tmp_path, write=False)
    assert any("stale" in e for e in errs)


def test_the_tour_goes_only_where_a_story_is():
    good = {"id": "a", "view": [-75.16, 39.95, 17, 55, 20]}
    assert ps.tour_faults([good], [OK]) == []
    faults = ps.tour_faults([good, good, {"id": "gone", "view": [0, 0, 17, 55, 20]}], [OK])
    assert len(faults) == 3 and any("twice" in f for f in faults)
    assert ps.served([OK], [good])["tour"] == [good]
