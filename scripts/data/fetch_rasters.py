"""One-off setup: read small windows of public rasters around Vadodara.

Only the window that covers the area of interest is read (HTTP range requests);
whole scenes are never downloaded. The output .npz files are committed so the
application never needs the network.

    python scripts/data/fetch_rasters.py <raw_output_dir>

Sources
  Copernicus DEM GLO-30 (AWS open data)            surface height, 30 m
  Sentinel-1 RTC (Microsoft Planetary Computer)    VV backscatter, 10 m
  Sentinel-2 L2A (Element84 / AWS open data)       B03, B04, B02, B08, 10 m
"""

import json
import sys
import urllib.request
from pathlib import Path

import numpy as np
import rasterio
from rasterio.enums import Resampling
from rasterio.transform import from_origin
from rasterio.vrt import WarpedVRT

# Area of interest in UTM zone 43N (EPSG:32643), metres. 6 km x 6.6 km.
CRS = "EPSG:32643"
X0, Y0, WIDTH_M, HEIGHT_M = 310_500, 2_464_200, 6_000, 6_600

DEM = (
    "/vsicurl/https://copernicus-dem-30m.s3.amazonaws.com/"
    "Copernicus_DSM_COG_10_N22_00_E073_00_DEM/Copernicus_DSM_COG_10_N22_00_E073_00_DEM.tif"
)
PC = "https://planetarycomputer.microsoft.com/api"
S1_SCENES = {
    "before": "S1A_IW_GRDH_1SDV_20240816T010238_20240816T010303_055231_06BB87_rtc",
    "during": "S1A_IW_GRDH_1SDV_20240828T010239_20240828T010304_055406_06C204_rtc",
}
S2_ITEM = (
    "https://earth-search.aws.element84.com/v1/collections/sentinel-2-l2a/items/"
    "S2B_43QCE_20241008_0_L2A"
)


def get_json(url: str) -> dict:
    with urllib.request.urlopen(url, timeout=60) as r:  # noqa: S310 - fixed https hosts
        return json.load(r)


def read_window(url: str, res: float, resampling: Resampling) -> np.ndarray:
    w, h = int(WIDTH_M / res), int(HEIGHT_M / res)
    transform = from_origin(X0, Y0 + HEIGHT_M, res, res)
    with rasterio.open(url) as src, WarpedVRT(
        src, crs=CRS, transform=transform, width=w, height=h, resampling=resampling
    ) as vrt:
        return vrt.read(1)


def main(out: Path) -> None:
    out.mkdir(parents=True, exist_ok=True)
    env = rasterio.Env(
        GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", GDAL_HTTP_TIMEOUT=60, GDAL_HTTP_MAX_RETRY=3
    )
    with env:
        dem = read_window(DEM, 30, Resampling.bilinear).astype("float32")
        np.savez_compressed(out / "dem.npz", dem=dem)
        print("dem", dem.shape, dem.min(), dem.max())

        token = get_json(f"{PC}/sas/v1/token/sentinel-1-rtc")["token"]
        s1 = {}
        for name, item_id in S1_SCENES.items():
            item = get_json(f"{PC}/stac/v1/collections/sentinel-1-rtc/items/{item_id}")
            url = f"/vsicurl/{item['assets']['vv']['href']}?{token}"
            s1[name] = read_window(url, 10, Resampling.bilinear).astype("float32")
            print("s1", name, s1[name].shape, np.nanpercentile(s1[name], [2, 50, 98]))
        np.savez_compressed(out / "s1_vv.npz", **s1)

        item = get_json(S2_ITEM)
        bands = {}
        for name in ("green", "red", "blue", "nir"):
            bands[name] = read_window(
                "/vsicurl/" + item["assets"][name]["href"], 10, Resampling.bilinear
            ).astype("uint16")
            print("s2", name, np.percentile(bands[name], [2, 50, 98]))
        np.savez_compressed(out / "s2.npz", **bands)


if __name__ == "__main__":
    main(Path(sys.argv[1]))
