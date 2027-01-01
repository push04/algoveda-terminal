"""Did headlines say where a share would go after the next opening? Chosen on 2019-22, checked on 2023-26.

    PYTHONPATH=research_py python -m quant.news_years        after quant.old_news and quant.bench build new

Each story goes to the first opening after it was published (before 09:15 on a trading day: that day's), so nothing is bought
before it was public. A share's move is counted against the average of the 800 most traded shares of the same day. The names are
today's, so companies that have since vanished are missing, which flatters good and bad news alike.
"""
from __future__ import annotations

import json
import re
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.feature_extraction.text import CountVectorizer
from sklearn.linear_model import Ridge

from .bench import Market
from .headline_test import tone
from .old_news import DIR

PLAIN = {"trident", "force", "indian", "bharat", "national", "shree", "general", "global", "universal", "united", "premier", "standard", "century", "summit", "focus", "orient",
         "eternal", "gateway", "emerald", "integra", "advance", "reliance", "swiggy"}


def names() -> dict[tuple[str, ...], str]:
    """Words of a name -> symbol: the whole name, and its first two words when no other company shares them."""
    full, short = {}, {}
    for symbol, name in json.loads(Path("state/names.json").read_text(encoding="utf-8")).items():
        words = tuple(re.sub(r"[^a-z0-9]+", " ", re.sub(r"\b(limited|ltd)\b\.?|\(.*?\)", "", name.lower())).split())
        if len(words) >= 2 or (words and len(words[0]) >= 5 and words[0] not in PLAIN):
            full[words[:5]] = symbol
        if len(words) > 2:
            short.setdefault(words[:2], set()).add(symbol)
    taken = {w[:2] for w in full if len(w) == 2}
    full.update({w: next(iter(s)) for w, s in short.items() if len(s) == 1 and w not in taken and len(" ".join(w)) >= 7})
    full.update({(a,): s for a, s in {"tcs": "TCS", "infosys": "INFY", "sbi": "SBIN", "airtel": "BHARTIARTL", "ril": "RELIANCE", "maruti": "MARUTI", "zomato": "ETERNAL", "paytm": "PAYTM", "nykaa": "NYKAA", "itc": "ITC",
                                      "ongc": "ONGC", "ntpc": "NTPC", "bhel": "BHEL", "hul": "HINDUNILVR", "irctc": "IRCTC", "vedanta": "VEDL", "biocon": "BIOCON", "cipla": "CIPLA", "wipro": "WIPRO"}.items()})
    return full


def named(file: Path) -> pd.DataFrame:
    """The stories of one month that name exactly one company, its name taken out of the headline."""
    known, d = names(), pd.read_csv(file)
    rows = []
    for at, title in zip(d["at"], d["title"].astype(str)):
        w, found, rest, i = title.lower().split(), set(), [], 0
        while i < len(w):
            n = next((n for n in (5, 4, 3, 2, 1) if tuple(w[i:i + n]) in known and i + n <= len(w)), 0)
            if n:
                found.add(known[tuple(w[i:i + n])])
            else:
                rest.append(w[i])
            i += n or 1
        if len(found) == 1:
            rest = " ".join(re.sub(r"\d+", "#", x) for x in rest)
            rows.append((at, found.pop(), rest, tone(title)))
    return pd.DataFrame(rows, columns=["at", "s", "title", "tone"])


def first_open(at: pd.Series, days: pd.DatetimeIndex) -> np.ndarray:
    ist = pd.to_datetime(at, utc=True, format="ISO8601").dt.tz_convert("Asia/Kolkata").dt.tz_localize(None)
    late = (ist.dt.hour * 60 + ist.dt.minute) >= 555
    return days.searchsorted(ist.dt.normalize() + pd.to_timedelta(late.astype(int), unit="D"))


def by_day(x: pd.DataFrame, score: str, move: str, hold: int) -> str:
    """Each day's tenth with the highest score against its lowest tenth, in per cent; t from days far enough apart not to overlap."""
    x = x[[score, move, "i"]].dropna()
    g = x.groupby("i")
    x = x[g[score].transform("size") >= 20]
    rank = x.groupby("i")[score].rank(pct=True, method="first")
    top, low = (x[m].groupby("i")[move].mean() for m in (rank > .9, rank <= .1))
    d = (top - low).dropna()
    link = x.groupby("i").apply(lambda v: v[score].corr(v[move], method="spearman"), include_groups=False)
    t = d.mean() / (d.std() / np.sqrt(len(d) / hold))
    return f"link {link.mean():+.3f}, top tenth {top.mean():+.2f}%, bottom tenth {low.mean():+.2f}%, apart {d.mean():+.2f}% (t {t:+.1f}, {len(d)} days)"


def main() -> None:
    files = sorted(DIR.glob("*.csv.gz"))
    with ProcessPoolExecutor(4) as ex:
        d = pd.concat(ex.map(named, files, chunksize=12), ignore_index=True)
    m = Market("new")
    col = {s: i for i, s in enumerate(m.s)}
    d["j"] = d.s.map(col)
    d["i"] = first_open(d["at"], m.t)
    d = d.dropna(subset=["j"]).astype({"j": int})
    d = d[(d.i > 260) & (d.i < len(m.t) - 1)]
    print(f"{len(d):,} stories naming one company, {d.s.nunique():,} companies")
    opens = m.adj * m.o  # the table keeps an opening against the same day's close
    opens = np.where(np.isfinite(opens) & m.traded, opens, np.nan)
    moves = {"gap": opens / np.vstack([np.full(m.adj.shape[1], np.nan), m.adj[:-1]]) - 1}
    for name, h in (("day", 1), ("week", 5), ("month", 21)):
        end = np.full_like(m.adj, np.nan)
        end[:len(m.t) - h + 1] = m.adj[h - 1:]
        moves[name] = end / opens - 1
    big = np.zeros(m.adj.shape, bool)
    for i in range(260, len(m.t)):
        big[i, m.universe(i - 1, 800, 60)] = True
    for k, v in moves.items():
        v = np.where(big, np.clip(v, -.5, .5), np.nan) * 100
        moves[k] = v - np.nanmean(v, axis=1, keepdims=True)
    x = d.groupby(["i", "j"]).agg(title=("title", " . ".join), tone=("tone", "mean"), n=("title", "size")).reset_index()
    for k, v in moves.items():
        x[k] = v[x.i, x.j]
    x = x.dropna(subset=["day", "gap"])
    early = (x.i < m.t.searchsorted(pd.Timestamp("2022-12-01"))).to_numpy()
    late = (x.i >= m.t.searchsorted(pd.Timestamp("2023-01-01"))).to_numpy()
    print(f"{len(x):,} company days, {early.sum():,} to choose on, {late.sum():,} to check on")
    vec = CountVectorizer(ngram_range=(1, 2), min_df=30, max_features=40_000, binary=True, token_pattern=r"[a-z#]{2,}|#")
    w = vec.fit_transform(x.title[early])
    every = vec.transform(x.title)
    hold = {"gap": 1, "day": 1, "week": 5, "month": 21}
    words = np.array(vec.get_feature_names_out())
    for k, h in hold.items():
        ok = x.loc[early, k].notna().to_numpy()
        fit = Ridge(alpha=300).fit(w[ok], x.loc[early, k].to_numpy()[ok].clip(-15, 15))
        x[f"model {k}"] = fit.predict(every)
        o = np.argsort(fit.coef_)
        print(f"\n{k}: trained words, best {', '.join(words[o[-8:]])} | worst {', '.join(words[o[:8]])}")
        for score in ("tone", f"model {k}"):
            for lab, part in (("2019-22", early), ("2023-26", late)):
                if not (score != "tone" and lab == "2019-22"):
                    print(f"  {score:12s} {lab}: {by_day(x[part & (x.tone != 0) if score == 'tone' else part], score, k, h)}")
    # a share suddenly in the news: stories in five days against its own usual number
    many = np.zeros(m.adj.shape, "float32")
    np.add.at(many, (d.i.to_numpy(), d.j.to_numpy()), 1)
    c = pd.DataFrame(many)
    sudden = (c.rolling(5).sum() / (c.rolling(120, min_periods=60).mean().shift(5) * 5 + 1)).to_numpy()
    i, j = np.nonzero(big)
    a = pd.DataFrame({"i": i, "j": j, "sudden": sudden[i, j], "day": moves["day"][i, j], "week": moves["week"][i, j], "month": moves["month"][i, j]})
    cut = m.t.searchsorted(pd.Timestamp("2023-01-01"))
    print()
    for k in ("day", "week", "month"):
        for lab, part in (("2019-22", a.i < cut), ("2023-26", a.i >= cut)):
            print(f"in the news more than usual, {k}, {lab}: {by_day(a[part & (a.i % 3 == 0)], 'sudden', k, hold[k] / 3 if hold[k] > 3 else 1)}")
    # the whole market: the day's tone against what the average share did from the next opening
    whole = {k: np.nanmean(np.where(big, v, np.nan), axis=1) for k, v in {"day": m.adj / opens - 1, "week": np.vstack([m.adj[4:], np.full((4, m.adj.shape[1]), np.nan)]) / opens - 1}.items()}
    mood = d.groupby("i").tone.mean().reindex(range(len(m.t)))
    mood -= mood.rolling(60).mean().shift(1)
    for k, h in (("day", 1), ("week", 5)):
        for lab, part in (("2019-22", mood.index < cut), ("2023-26", mood.index >= cut)):
            v = pd.DataFrame({"a": mood[part], "b": whole[k][part]}).dropna()
            r = v.a.corr(v.b)
            print(f"mood of all headlines against the market's next {k}, {lab}: link {r:+.3f} (t {r * np.sqrt(len(v) / h):+.1f})")


if __name__ == "__main__":
    main()
