import numpy as np
import pandas as pd

from quant.learn_swing import OWN, WIDE, learn


def breakouts(start: str, seed: int) -> pd.DataFrame:
    rng, days = np.random.default_rng(seed), pd.bdate_range(start, periods=900)
    i = np.sort(rng.integers(0, 880, 3000))
    d = pd.DataFrame(rng.random((3000, len(OWN + WIDE))), columns=OWN + WIDE)
    return d.assign(i=i, j=rng.integers(0, 20, 3000), sold=i + 30, paid=100.0, made=d.rise250 - .5 + rng.normal(0, .1, 3000), t=days[i])


def test_an_opinion_never_uses_a_later_trade():
    old, new = breakouts("2011-01-03", 1), breakouts("2020-01-01", 2)
    then = {(w, c): np.full(20, 100.0) for w, d in (("old", old), ("new", new)) for c in d.groupby(d.t.dt.to_period("Q")).i.min()}
    a, b = learn(((OWN + WIDE, "line"), old, new, then))
    assert a[old.t < "2012"].isna().all() and a.corr(old.made) > .5
    late = new.t >= "2021-07-01"
    cut = new.i[late].min()
    changed = new.assign(made=np.where(new.sold >= cut, 9.0, new.made))  # what was not yet known on that day
    _, c = learn(((OWN + WIDE, "line"), old, changed, then))
    first = new.t < "2021-10-01"
    assert np.allclose(b[first], c[first]) and not np.allclose(b[~first], c[~first])
