"""Download global market series that are known before the Indian open (free, via yfinance).
US session of day D ends about 1:30am IST on D+1, so it is safe to use for forecasting the open of D+1."""
from __future__ import annotations
import sys
import warnings
from pathlib import Path
import pandas as pd
import yfinance as yf

warnings.filterwarnings("ignore")
SERIES = {"SP500": "^GSPC", "NASDAQ": "^IXIC", "USVIX": "^VIX", "CRUDE": "CL=F", "GOLD": "GC=F", "USDINR": "USDINR=X", "US10Y": "^TNX", "DOLLAR": "DX-Y.NYB", "INDIAVIX": "^INDIAVIX", "BANKNIFTY": "^NSEBANK",
          "DOW": "^DJI", "NDX": "^NDX", "RUSSELL": "^RUT", "NIKKEI": "^N225", "HANGSENG": "^HSI", "SHANGHAI": "000001.SS", "KOSPI": "^KS11", "ASX": "^AXJO", "TAIWAN": "^TWII", "STI": "^STI",
          "DAX": "^GDAXI", "FTSE": "^FTSE", "CAC": "^FCHI", "STOXX50": "^STOXX50E", "BRENT": "BZ=F", "SILVER": "SI=F", "COPPER": "HG=F", "ALUMINIUM": "ALI=F", "ZINC": "ZINC.L"}
OUT = Path("data_global")


def main(start="2018-06-01"):
    OUT.mkdir(exist_ok=True)
    failed = 0
    for name, tk in SERIES.items():
        try:
            d = yf.download(tk, start=start, auto_adjust=False, progress=False)
            if isinstance(d.columns, pd.MultiIndex):
                d.columns = d.columns.get_level_values(0)
            d = d.dropna(subset=["Close"])
            if d.empty:
                raise ValueError("nothing downloaded, the earlier file is kept")
            out = pd.DataFrame({"t": d.index.strftime("%Y-%m-%d"), "c": d["Close"].values})
            out.to_csv(OUT / f"{name}.csv", index=False)
            print(f"{name:10s} {tk:10s} {len(out)} rows, {out.t.iloc[0]} to {out.t.iloc[-1]}")
        except Exception as e:
            failed += 1
            print(f"{name:10s} {tk:10s} FAILED {str(e)[:80]}")
    return failed


if __name__ == "__main__":
    # one or two missing is usual; more than a fifth is a failed run and must not pass for a good one
    sys.exit(1 if main() > len(SERIES) / 5 else 0)
