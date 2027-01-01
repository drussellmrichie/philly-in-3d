from pipeline.kinds import kind_for


def test_kinds():
    assert kind_for("SINGLE FAMILY", "ROW 2 STY MASONRY") == "row"
    assert kind_for("SINGLE FAMILY", "S/D W/B GAR 2 STY MASONRY") == "row"      # semi-detached counts as row
    assert kind_for("SINGLE FAMILY", "DET W/D GAR 2 STY FRAME") == "detached"
    assert kind_for("APARTMENTS  > 4 UNITS", "APTS 5-50 UNITS MASONRY") == "apartment"
    assert kind_for("INDUSTRIAL", "IND WAREHOUSE MASONRY") == "industrial"
    assert kind_for("COMMERCIAL", "OFFICE BLDG") == "commercial"
    assert kind_for("VACANT LAND", "VACANT LAND RESIDE < ACRE") == "unknown"
    assert kind_for(None, None) == "unknown"
