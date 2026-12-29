"""Coordinate conversions between WGS84, UTM zone 43N and the local map frame.

The local frame is metres east (x) and north (y) of the south-west corner of the
area of interest. All geometry in the application uses it; latitude/longitude
appears only at the edges (telemetry in, API responses and reports out).

The transverse Mercator projection uses the Krueger series to third order in n,
which is accurate to under a millimetre inside a UTM zone. Implementing it
here keeps GDAL/PROJ out of the runtime dependencies; the tests compare it with
PROJ through rasterio.
"""

from __future__ import annotations

import math
from dataclasses import dataclass

_A = 6378137.0
_F = 1 / 298.257223563
_K0 = 0.9996
_E0 = 500_000.0
_N = _F / (2 - _F)
_RECT = _A / (1 + _N) * (1 + _N**2 / 4 + _N**4 / 64)
_ALPHA = (
    _N / 2 - 2 * _N**2 / 3 + 5 * _N**3 / 16,
    13 * _N**2 / 48 - 3 * _N**3 / 5,
    61 * _N**3 / 240,
)
_BETA = (
    _N / 2 - 2 * _N**2 / 3 + 37 * _N**3 / 96,
    _N**2 / 48 + _N**3 / 15,
    17 * _N**3 / 480,
)
_DELTA = (
    2 * _N - 2 * _N**2 / 3 - 2 * _N**3,
    7 * _N**2 / 3 - 8 * _N**3 / 5,
    56 * _N**3 / 15,
)


def wgs84_to_utm(lat: float, lon: float, zone: int = 43) -> tuple[float, float]:
    phi = math.radians(lat)
    dlam = math.radians(lon - (zone * 6 - 183))
    s = 2 * math.sqrt(_N) / (1 + _N)
    t = math.sinh(math.atanh(math.sin(phi)) - s * math.atanh(s * math.sin(phi)))
    xi = math.atan2(t, math.cos(dlam))
    eta = math.atanh(math.sin(dlam) / math.sqrt(1 + t * t))
    e, n = eta, xi
    for j, a in enumerate(_ALPHA, start=1):
        e += a * math.cos(2 * j * xi) * math.sinh(2 * j * eta)
        n += a * math.sin(2 * j * xi) * math.cosh(2 * j * eta)
    return _E0 + _K0 * _RECT * e, _K0 * _RECT * n


def utm_to_wgs84(easting: float, northing: float, zone: int = 43) -> tuple[float, float]:
    xi = northing / (_K0 * _RECT)
    eta = (easting - _E0) / (_K0 * _RECT)
    xp, ep = xi, eta
    for j, b in enumerate(_BETA, start=1):
        xp -= b * math.sin(2 * j * xi) * math.cosh(2 * j * eta)
        ep -= b * math.cos(2 * j * xi) * math.sinh(2 * j * eta)
    chi = math.asin(math.sin(xp) / math.cosh(ep))
    phi = chi + sum(d * math.sin(2 * j * chi) for j, d in enumerate(_DELTA, start=1))
    lam = math.atan2(math.sinh(ep), math.cos(xp))
    return math.degrees(phi), zone * 6 - 183 + math.degrees(lam)


@dataclass(frozen=True)
class Frame:
    """Local metric frame anchored at a UTM south-west corner."""

    x0: float
    y0: float
    width: float
    height: float
    zone: int = 43

    def to_local(self, lat: float, lon: float) -> tuple[float, float]:
        e, n = wgs84_to_utm(lat, lon, self.zone)
        return e - self.x0, n - self.y0

    def to_latlon(self, x: float, y: float) -> tuple[float, float]:
        return utm_to_wgs84(x + self.x0, y + self.y0, self.zone)

    def contains(self, x: float, y: float) -> bool:
        return 0 <= x < self.width and 0 <= y < self.height


VADODARA = Frame(x0=310_500, y0=2_464_200, width=6_000, height=6_600)
