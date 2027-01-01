# Third-party data, media and models

The MIT licence in `LICENSE` covers the source code. Everything below keeps its own licence.

## Map

`data/vadodara/city.json` (roads, buildings, river, ponds, parks, hospitals and other places) is
a derived database made from OpenStreetMap, © OpenStreetMap contributors, and is available under
the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/). The extract was
taken through the Overpass API; its timestamp is in the file. Changes: clipped to a 6.0 × 6.6 km
window, projected to UTM 43N, simplified, road graph contracted, one spelling error corrected.

## Elevation

`data/vadodara/terrain.npz` is derived from the Copernicus DEM GLO-30.
© DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the
European Union and ESA; all rights reserved. The organisations in charge of the Copernicus programme
by law or by delegation do not incur any liability for any use of the Copernicus WorldDEM-30.
Changes: resampled to a 30 m UTM grid; a second layer estimates the ground under buildings and trees.

## Satellite images

`data/vadodara/satellite.npz` contains modified Copernicus Sentinel data 2024: two Sentinel-1
radar scenes (16 and 28 August 2024, radiometrically terrain corrected by Catalyst and distributed by
Microsoft Planetary Computer) and one Sentinel-2 L2A scene (8 October 2024, from Earth Search on AWS). Changes: clipped,
resampled to 10 m and quantised. `site/public/satellite.webp` is
the Sentinel-2 picture again, compressed. `site/public/twin.bin` holds the terrain grids and the OpenStreetMap
buildings and roads named above, packed; `frontend/public/login.webp` is a picture of them.

## Weather and river discharge

`data/vadodara/meteo.json` holds data from [Open-Meteo.com](https://open-meteo.com/)
([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)): ERA5 reanalysis rainfall
(Copernicus Climate Change Service, ECMWF) and GloFAS modelled river discharge (Copernicus
Emergency Management Service). Neither the European Commission nor ECMWF is responsible for any use
made of the Copernicus information it contains.

## Detection model

`scripts/fetch_model.py` downloads YOLOX weights in ONNX form from the official release.
YOLOX is © Megvii Inc., [Apache License 2.0](https://github.com/Megvii-BaseDetection/YOLOX/blob/main/LICENSE).
The weights were trained on COCO. They are not stored in this repository.

## Sample videos

See `samples/CREDITS.md`.

## Evaluation data (not included)

The accuracy figures in `docs/EVALUATION.md` were measured on COCO val2017
(annotations CC BY 4.0, images under their Flickr licences) and on part of VisDrone2019-DET-val,
which its authors offer for academic use. Neither data set is redistributed here.

## Fonts

Barlow and Barlow Condensed, © The Barlow Project Authors, SIL Open Font License 1.1, installed from
npm (`@fontsource/barlow`, `@fontsource/barlow-condensed`).

## Earlier project

RescueGrid follows on from [AeroGuard](https://github.com/Nishan3411/Drone-Project), a drone
monitoring dashboard by the same author. No AeroGuard code is copied. Two ideas carried over: a
person must confirm each detection, and on-screen labels say what is simulated. The trimmed rescue
clip comes from its samples folder.
