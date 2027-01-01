from pipeline.timemodel import date_to_decimal


def test_date_to_decimal():
    assert date_to_decimal("1890") == 1890
    assert abs(date_to_decimal("2024-07-04") - 2024.5) < 0.01
    assert date_to_decimal(-3563) == -3563
