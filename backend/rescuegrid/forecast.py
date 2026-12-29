"""River discharge forecasting experiment, compared with persistence.

Data: ERA5 daily rainfall at one upstream point and GloFAS modelled discharge
near Vadodara, 1995-2024, through Open-Meteo. The target is itself the output of
a hydrological model driven by reanalysis rainfall, so good scores here show
that the regression can imitate GloFAS. They do not show skill against a real
river gauge; no open gauge record of the Vishwamitri was found.

Model: ridge regression on log discharge, predicting the change from today so
that zero coefficients mean persistence.
"""

from __future__ import annotations

from datetime import date, timedelta

import numpy as np

LAGS = 7
HORIZONS = (1, 2, 3)
TRAIN_END, VALID_END = date(2014, 12, 31), date(2018, 12, 31)


class Series:
    def __init__(self, daily: dict):
        start = date.fromisoformat(daily["start"])
        self.rain = np.array([np.nan if v is None else v for v in daily["rain_mm"]], float)
        self.flow = np.array([np.nan if v is None else v for v in daily["discharge_m3s"]], float)
        self.days = [start + timedelta(i) for i in range(len(self.rain))]
        self.month = np.array([d.month for d in self.days])
        # Antecedent precipitation index: soil wetness proxy with 0.9/day decay.
        api = np.zeros(len(self.rain))
        for i, r in enumerate(np.nan_to_num(self.rain)):
            api[i] = 0.9 * (api[i - 1] if i else 0) + r
        self.api = api

    def index(self, d: date) -> int:
        return (d - self.days[0]).days

    def features(self, i: np.ndarray, horizon: int, future_rain: bool) -> np.ndarray:
        """Everything known at the end of day ``i``.

        ``future_rain`` adds the rain that will actually fall up to the target
        day. That is a perfect rain forecast, i.e. an upper bound and not
        something available in operation.
        """
        lq = np.log1p(self.flow)
        cols = [lq[i], lq[i] - lq[i - 1], lq[i - 1] - lq[i - 2], np.log1p(self.api[i])]
        cols += [np.log1p(self.rain[i - k]) for k in range(LAGS)]
        cols.append(np.log1p(self.rain[i]) * np.log1p(self.api[i - 1]))
        doy = np.array([self.days[k].timetuple().tm_yday for k in i]) * 2 * np.pi / 365.25
        cols += [np.sin(doy), np.cos(doy)]
        if future_rain:
            cols += [np.log1p(self.rain[i + k]) for k in range(1, horizon + 1)]
            cols.append(np.log1p(self.rain[i + horizon]) * np.log1p(self.api[i]))
        return np.column_stack(cols)

    def usable(self, horizon: int) -> np.ndarray:
        """Monsoon days (June-October) with every input and target present."""
        n = len(self.flow)
        i = np.arange(LAGS, n - max(HORIZONS))
        ok = np.isin(self.month[i], (6, 7, 8, 9, 10))
        for k in (0, -1, -2, horizon):
            ok &= np.isfinite(self.flow[i + k])
        return i[ok]


class Ridge:
    def fit(self, x: np.ndarray, y: np.ndarray, lam: float) -> Ridge:
        self.mu, self.sd = x.mean(0), x.std(0) + 1e-9
        z = (x - self.mu) / self.sd
        # No intercept on purpose: zero input change must stay persistence-like.
        self.b0 = y.mean()
        self.beta = np.linalg.solve(z.T @ z + lam * len(z) * np.eye(z.shape[1]), z.T @ (y - self.b0))
        return self

    def predict(self, x: np.ndarray) -> np.ndarray:
        return self.b0 + (x - self.mu) / self.sd @ self.beta


def nse(obs: np.ndarray, pred: np.ndarray) -> float:
    """Nash-Sutcliffe efficiency: 1 is perfect, 0 equals predicting the mean."""
    return float(1 - ((obs - pred) ** 2).sum() / ((obs - obs.mean()) ** 2).sum())


def _metrics(obs: np.ndarray, pred: np.ndarray, high: float) -> dict:
    hit = int(((obs >= high) & (pred >= high)).sum())
    miss, false = int(((obs >= high) & (pred < high)).sum()), int(((obs < high) & (pred >= high)).sum())
    return {
        "mae": round(float(np.abs(obs - pred).mean()), 3),
        "rmse": round(float(np.sqrt(((obs - pred) ** 2).mean())), 3),
        "nse": round(nse(obs, pred), 3),
        "high_flow_hits": hit, "high_flow_misses": miss, "high_flow_false_alarms": false,
    }


def _bootstrap_skill(days: list[date], obs, pred, base, seed: int = 0) -> list[float]:
    """95 % interval of the MAE skill, resampling whole years."""
    years = np.array([d.year for d in days])
    groups = [np.flatnonzero(years == y) for y in np.unique(years)]
    rng = np.random.default_rng(seed)
    out = []
    for _ in range(1000):
        idx = np.concatenate([groups[g] for g in rng.integers(0, len(groups), len(groups))])
        out.append(1 - np.abs(obs[idx] - pred[idx]).mean() / np.abs(obs[idx] - base[idx]).mean())
    return [round(float(v), 3) for v in np.percentile(out, [2.5, 97.5])]


def run_experiment(series: Series) -> dict:
    result = {"horizons": [], "series": None}
    for h in HORIZONS:
        i = series.usable(h)
        day = np.array([series.days[k + h] for k in i])
        tr, va, te = day <= TRAIN_END, (day > TRAIN_END) & (day <= VALID_END), day > VALID_END
        q, target = series.flow[i], series.flow[i + h]
        dy = np.log1p(target) - np.log1p(q)
        high = float(np.nanpercentile(series.flow[i[tr]], 95))
        row = {"horizon_days": h, "n_train": int(tr.sum()), "n_valid": int(va.sum()), "n_test": int(te.sum()),
               "test_years": sorted({d.year for d in day[te]}), "high_flow_threshold_m3s": round(high, 2), "models": {}}
        row["models"]["persistence"] = _metrics(target[te], q[te], high)
        for name, future in (("ridge", False), ("ridge_perfect_rain", True)):
            x = series.features(i, h, future)
            fits = {lam: Ridge().fit(x[tr], dy[tr], lam) for lam in (1e-4, 1e-3, 1e-2, 1e-1, 1.0)}

            def back(m, mask, x=x, q=q):
                return np.expm1(np.log1p(q[mask]) + m.predict(x[mask])).clip(0)

            lam = min(fits, key=lambda k: np.abs(back(fits[k], va) - target[va]).mean())
            both = tr | va
            pred = back(Ridge().fit(x[both], dy[both], lam), te)
            m = _metrics(target[te], pred, high)
            m["lambda"] = lam
            m["mae_skill_vs_persistence"] = round(1 - m["mae"] / row["models"]["persistence"]["mae"], 3)
            m["skill_ci95"] = _bootstrap_skill(list(day[te]), target[te], pred, q[te])
            row["models"][name] = m
            if h == 1:
                sel = np.array([date(2024, 8, 10) <= d <= date(2024, 9, 15) for d in day[te]])
                s = result["series"] or {"dates": [d.isoformat() for d in day[te][sel]],
                                         "observed": target[te][sel].round(2).tolist(),
                                         "persistence": q[te][sel].round(2).tolist()}
                s[name] = pred[sel].round(2).tolist()
                result["series"] = s
        result["horizons"].append(row)
    return result
