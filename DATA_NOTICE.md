# Where the map's data comes from, and its terms

The license for Open Philly's code does not cover the map files. They were made from other people's records, and each source
keeps its own terms. Open Philly can't give you rights in those records that it doesn't have. This page says what we know of the
terms. It is not legal advice.

## This project's own part

What Open Philly itself drew, measured, or chose, in the map files and in `data/manual/`, such as buildings traced by hand and dates
looked up one by one, is made available under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/) (ODbL;
full text in [LICENSE-DATA](LICENSE-DATA)). Copyright 2026 Russell Richie. You may use it for anything, commercial use included, if you credit Open
Philly. If you publish a changed version of the data, you must share it under the same license. This covers only the project's own part,
not the records below.

## OpenStreetMap

Contains information from [OpenStreetMap](https://www.openstreetmap.org/copyright), © OpenStreetMap contributors, which is made
available under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/) (ODbL). The parts of these files
taken from OpenStreetMap, or worked out from it, are available under that same license. It allows any use, commercial use included.
If you publish a changed version of that data, you must share it under the same license and keep this credit.

At least these files, in `scene/`, hold some: `addresses`, `airfields`, `bridges`, `building_cards`, `buildings`, `cemeteries`,
`entrances`, `footbridges`, `ground_drives`, `indego`, `landcover`, `landmark_roofs`, `landmarks`, `markings`, `park_areas`,
`park_furniture`, `park_map`, `park_marks`, `park_paths`, `parked_cars`, `parks`, `rail`, `rail_yard_ground`, `rail_yards`,
`roads`, `stadium_seats`, `terrain_profiles`, `traffic`, and `tunnel_portals`.
Many also hold records from the sources below.

## City of Philadelphia

Building outlines and heights, property records, streets, curbs, parks, trees, the 2025 laser survey, and the historic streams come
from City open data. The City keeps its copyright in its records and provides them "as is", without any warranty. Our licenses cover only
what we added, not the City's records. The City's [terms](https://metadata.phila.gov/#help/help-faqs/what-are-the-terms-of-use/) make
whoever uses the data responsible for that use, and do not say whether data worked out from it may be passed on, so read them before
you reuse these files. The City did not make or endorse this map.

The historic streams (`streams`) were mapped by the Philadelphia Water Department from Charles Ellet's 1842 survey and an earlier
study of its own ([dataset](https://opendataphilly.org/datasets/historic-streams/)).

## Pennsylvania Department of Transportation

Some lane lines and painted medians in `markings` were worked out from PennDOT's record of state roads (March 2024). They are this
project's own work from that record. They are not a PennDOT approved file, and the Department retains the master files. PennDOT's file
is not included here, and its terms do not let us pass it on.

## SEPTA

SEPTA's schedule data is used under its [license agreement](https://www.septa.org/license-agreement/), and is provided "as is".
SEPTA did not make or endorse this map, and its name and logos are not licensed to you here.

## Parking lots

The outlines in `parking_lots` were found on the City's 2025 aerial photographs by
[SegFormer-large-parking](https://huggingface.co/UTEL-UIUC/SegFormer-large-parking) (UTEL-UIUC), whose model page gives its license as
Apache 2.0. The model and the photographs are not included.

## Tall buildings

The completion years of many tall buildings come from [The Skyscraper Center](https://www.skyscrapercenter.com/city/philadelphia)
of the Council on Vertical Urbanism, formerly the Council on Tall Buildings and Urban Habitat (CTBUH). Its
[FAQ](https://www.skyscrapercenter.com/faq) asks anyone who uses its data to credit CTBUH, so keep this credit. The
archive that `pipeline fetch` downloads holds its completed Philadelphia buildings: name, years, position, and height. Its images are not
included.

## Federal and other open sources

Records from the U.S. Geological Survey, the Census Bureau, NOAA, the EPA, and the Historic American Buildings Survey are works of the
U.S. government. Most rail lines come from OpenHistoricalMap (CC0). This product uses the Census Bureau Data API but is not endorsed or
certified by the Census Bureau.

The [methodology page](https://openphilly.org/methodology.html) lists every source and what it was used for.
