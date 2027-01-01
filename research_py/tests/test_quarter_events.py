"""A rule picked at a quarter's start must not depend on that quarter or any later one."""
import numpy as np
import pandas as pd

from quant.quarter_events import walk


def test_picks_use_only_earlier_quarters():
    rng = np.random.default_rng(3)
    t = pd.bdate_range("2009-01-01", "2014-12-31")
    d = pd.DataFrame(rng.normal(0, .01, (len(t), 6)), index=t, columns=[(c,) for c in "abcdef"])
    d.columns = pd.Index(list("abcdef"))
    cut = pd.Period("2013Q2")
    def go(x):
        q = np.log1p(x).groupby(x.index.to_period("Q")).sum()
        known = pd.DataFrame(rng_known, index=q.index)
        return walk(x, q, known)
    rng_known = np.random.default_rng(4).normal(size=(24, 3))
    later = d.copy()
    later.loc[later.index.to_period("Q") > cut] *= -3
    a, b = go(d), go(later)
    for name in a:
        keep = a[name].index.to_period("Q") <= cut
        assert np.allclose(a[name][keep], b[name][keep]), name
    first = (a["best of the last quarter"].index.to_period("Q") == cut)
    best = np.log1p(d).groupby(d.index.to_period("Q")).sum().loc[cut - 1].idxmax()
    got = a["best of the last quarter"][first]
    assert np.allclose(got.iloc[1:], d.loc[got.index[1:], best])
