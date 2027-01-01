"""Is the headline model of news_years more than past price moves? Trained again each year, on earlier years only.

    PYTHONPATH=research_py python -m quant.news_check
"""
from __future__ import annotations

from concurrent.futures import ProcessPoolExecutor

import numpy as np
import pandas as pd
from sklearn.feature_extraction.text import CountVectorizer
from sklearn.linear_model import Ridge

from .bench import Market
from .news_years import DIR, by_day, first_open, named

PAST = ["gap", "r1", "r5", "r21", "r60", "n"]


def main() -> None:
    with ProcessPoolExecutor(4) as ex:
        d = pd.concat(ex.map(named, sorted(DIR.glob("*.csv.gz")), chunksize=12), ignore_index=True)
    m = Market("new")
    d["j"] = d.s.map({s: i for i, s in enumerate(m.s)})
    d["i"] = first_open(d["at"], m.t)
    d = d.dropna(subset=["j"]).astype({"j": int})
    d = d[(d.i > 65) & (d.i < len(m.t) - 1)]
    before = np.vstack([np.full((1, m.adj.shape[1]), np.nan), m.adj[:-1]])
    opens = np.where(np.isfinite(m.o) & m.traded, m.adj * m.o, np.nan)
    big = np.zeros(m.adj.shape, bool)
    for i in range(65, len(m.t)):
        big[i, m.universe(i - 1, 800, 60)] = True

    def over(v):
        v = np.where(big, np.clip(v, -.5, .5), np.nan) * 100
        return v - np.nanmean(v, axis=1, keepdims=True)

    def ahead(h):
        e = np.full_like(m.adj, np.nan)
        e[:len(m.t) - h + 1] = m.adj[h - 1:]
        return over(e / opens - 1)

    def back(h):
        e = np.full_like(m.adj, np.nan)
        e[h + 1:] = m.adj[h:-1] / m.adj[:-h - 1] - 1
        return over(e)

    hold = {"day": 1, "week": 5, "month": 21}
    x = d.groupby(["i", "j"]).agg(title=("title", " . ".join), n=("title", "size")).reset_index()
    for k, v in {**{k: ahead(h) for k, h in hold.items()}, "gap": over(opens / before - 1), **{f"r{h}": back(h) for h in (1, 5, 21, 60)}}.items():
        x[k] = v[x.i, x.j]
    x = x.dropna(subset=["day", "gap", "r60"]).reset_index(drop=True)
    x["y"], x["n"] = m.t[x.i].year, np.log(x.n)
    for k, h in hold.items():
        for y in range(2022, 2027):
            cut = m.t.searchsorted(pd.Timestamp(f"{y}-01-01"))
            train, test = x[(x.i < cut - h - 1) & x[k].notna()], x.y == y
            vec = CountVectorizer(ngram_range=(1, 2), min_df=30, max_features=40_000, binary=True, token_pattern=r"[a-z#]{2,}|#")
            w, t, now = vec.fit_transform(train.title), train[k].clip(-15, 15), vec.transform(x.title[test])
            past = Ridge(alpha=1).fit(train[PAST], t)
            x.loc[test, "prices only"] = past.predict(x.loc[test, PAST])
            x.loc[test, "words"] = Ridge(alpha=300).fit(w, t).predict(now)
            x.loc[test, "words, prices taken out"] = Ridge(alpha=300).fit(w, t - past.predict(train[PAST])).predict(now)
        late = x[x.y >= 2022]
        for score in ("words", "words, prices taken out", "prices only"):
            print(f"{k}, {score}: {by_day(late, score, k, h)}")
            rank = late.groupby("i")[score].rank(pct=True)
            full = late.groupby("i")[score].transform("size") >= 20
            print("   by year, top and bottom tenth:", " | ".join(f"{y} {late[k][full & (late.y == y) & (rank > .9)].mean():+.2f} {late[k][full & (late.y == y) & (rank <= .1)].mean():+.2f}" for y in range(2022, 2027)))


if __name__ == "__main__":
    main()
