"""
Builds prices.js for The Sleep Test (the app reads this file; nothing is fetched in the browser).

  python build_data.py          real prices from Yahoo Finance (needs internet + `pip install yfinance pandas numpy scikit-learn`)
  python build_data.py --demo   SIMULATED prices (for testing without internet). The app shows a DEMO banner.
                                News is left empty in demo mode: headlines are never made up.
  add --no-news                 to skip the headline download in real mode.

What it stores for each ticker: its daily % change (not the price), as whole numbers in units of 0.01%
(so +1.23% is stored as 123), plus the last close so a broker file can be turned into dollar amounts.
Daily changes use adjusted closes, so splits and dividends are already in them.
Every stock is tagged with the currency it trades in (USD, or SGD for .SI tickers), and the USD/SGD exchange rate
is stored as one more daily series, so the app can show your portfolio in S$ or US$ with currency moves included.
It also trains a small clustering model (scikit-learn k-means) that labels every past day calm or stormy and stores the labels.
It also writes news.js (headline, source, link, date for each stock; no article text) and build_log.txt.
"""
import sys, json, math
from datetime import date
import numpy as np
import pandas as pd

YEARS = 5
MIN_OBS = 500          # need at least ~2 years of days or the ticker is dropped
BAD_MOVE = 0.5         # a one-day move bigger than 50% is treated as a data error and blanked

# ticker: (name, sector, market beta, sector loading, own (idiosyncratic) annual vol, annual drift, start price)
U = {
     "ANET": ("Arista Networks", "tech", 1.20, 0.7, 0.30, 0.20, 90), "PYPL": ("PayPal", "fin", 1.20, 0.6, 0.30, 0.02, 70),
 "ADI": ("Analog Devices", "tech", 1.15, 0.7, 0.24, 0.10, 230), "LRCX": ("Lam Research", "tech", 1.50, 0.8, 0.36, 0.18, 90),
 "KLAC": ("KLA", "tech", 1.35, 0.8, 0.32, 0.16, 700), "C": ("Citigroup", "fin", 1.25, 0.8, 0.22, 0.08, 70),
 "BLK": ("BlackRock", "fin", 1.15, 0.8, 0.20, 0.12, 950), "SPGI": ("S&P Global", "fin", 1.00, 0.6, 0.18, 0.14, 480),
 "CVS": ("CVS Health", "health", 0.60, 0.8, 0.22, 0.04, 60), "MDT": ("Medtronic", "health", 0.70, 0.8, 0.18, 0.06, 90),
 "DHR": ("Danaher", "health", 1.00, 0.8, 0.22, 0.08, 240), "GILD": ("Gilead Sciences", "health", 0.50, 0.8, 0.22, 0.04, 80),
 "CL": ("Colgate-Palmolive", "cons", 0.45, 0.9, 0.12, 0.04, 90), "MAR": ("Marriott", "cons", 1.25, 0.7, 0.22, 0.12, 260),
 "HON": ("Honeywell", "ind", 1.10, 0.8, 0.20, 0.06, 200), "DE": ("Deere & Company", "ind", 1.10, 0.8, 0.24, 0.12, 420),
 "EOG": ("EOG Resources", "energy", 1.20, 1.0, 0.28, 0.06, 120), "NEE": ("NextEra Energy", "ind", 0.45, 0.6, 0.16, 0.08, 80),
 "CMCSA": ("Comcast", "comm", 0.95, 1.0, 0.22, -0.04, 40), "TMUS": ("T-Mobile US", "comm", 0.55, 1.0, 0.18, 0.12, 220),
     "IBM": ("IBM", "tech", 0.75, 0.6, 0.18, 0.05, 180), "TXN": ("Texas Instruments", "tech", 1.00, 0.7, 0.22, 0.08, 170),
 "MU": ("Micron", "tech", 1.40, 0.8, 0.40, 0.20, 90), "AMAT": ("Applied Materials", "tech", 1.45, 0.8, 0.32, 0.18, 150),
 "INTU": ("Intuit", "tech", 1.15, 0.6, 0.26, 0.15, 600), "NOW": ("ServiceNow", "tech", 1.15, 0.6, 0.30, 0.20, 800),
 "WFC": ("Wells Fargo", "fin", 1.15, 0.8, 0.22, 0.10, 60), "MS": ("Morgan Stanley", "fin", 1.25, 0.8, 0.22, 0.14, 100),
 "SCHW": ("Charles Schwab", "fin", 1.10, 0.7, 0.24, 0.10, 80), "AXP": ("American Express", "fin", 1.15, 0.7, 0.22, 0.15, 250),
 "ABT": ("Abbott Laboratories", "health", 0.70, 0.8, 0.16, 0.08, 120), "TMO": ("Thermo Fisher", "health", 0.95, 0.8, 0.20, 0.12, 550),
 "ISRG": ("Intuitive Surgical", "health", 1.25, 0.6, 0.26, 0.20, 500), "PG": ("Procter & Gamble", "cons", 0.45, 0.9, 0.12, 0.06, 160),
 "TGT": ("Target", "cons", 0.95, 0.8, 0.26, 0.04, 120), "LOW": ("Lowe's", "cons", 1.10, 0.8, 0.22, 0.12, 250),
 "BKNG": ("Booking Holdings", "cons", 1.20, 0.6, 0.26, 0.20, 5000), "COP": ("ConocoPhillips", "energy", 1.20, 1.0, 0.28, 0.05, 100),
 "LMT": ("Lockheed Martin", "ind", 0.40, 0.7, 0.18, 0.10, 450), "UNP": ("Union Pacific", "ind", 1.05, 0.8, 0.20, 0.08, 230),
    "DIS": ("Disney", "cons", 1.20, 0.6, 0.26, -0.03, 140),
 "AAPL": ("Apple", "tech", 1.05, 0.5, 0.18, 0.14, 150), "MSFT": ("Microsoft", "tech", 1.05, 0.6, 0.16, 0.16, 280),
 "NVDA": ("NVIDIA", "tech", 1.45, 0.9, 0.34, 0.40, 40),   "GOOGL": ("Alphabet", "tech", 1.05, 0.5, 0.20, 0.12, 100),
 "AMZN": ("Amazon", "tech", 1.20, 0.5, 0.24, 0.12, 110),  "META": ("Meta Platforms", "tech", 1.25, 0.6, 0.30, 0.20, 200),
 "TSLA": ("Tesla", "tech", 1.60, 0.4, 0.45, 0.20, 250),   "AVGO": ("Broadcom", "tech", 1.20, 0.8, 0.25, 0.30, 400),
 "AMD": ("AMD", "tech", 1.50, 0.9, 0.38, 0.20, 90),       "NFLX": ("Netflix", "tech", 1.10, 0.3, 0.32, 0.15, 350),
 "ORCL": ("Oracle", "tech", 0.95, 0.6, 0.22, 0.18, 80),   "CRM": ("Salesforce", "tech", 1.10, 0.6, 0.26, 0.08, 200),
 "ADBE": ("Adobe", "tech", 1.10, 0.6, 0.26, 0.06, 450),   "INTC": ("Intel", "tech", 1.00, 0.7, 0.30, -0.08, 50),
 "CSCO": ("Cisco", "tech", 0.85, 0.5, 0.18, 0.06, 50),    "QCOM": ("Qualcomm", "tech", 1.25, 0.8, 0.28, 0.10, 140),
 "PLTR": ("Palantir", "tech", 1.70, 0.4, 0.55, 0.35, 12), "UBER": ("Uber", "tech", 1.30, 0.3, 0.35, 0.18, 40),
 "JPM": ("JPMorgan Chase", "fin", 1.05, 0.7, 0.16, 0.14, 140), "BAC": ("Bank of America", "fin", 1.15, 0.8, 0.20, 0.08, 38),
 "GS": ("Goldman Sachs", "fin", 1.15, 0.8, 0.20, 0.14, 330), "V": ("Visa", "fin", 0.95, 0.4, 0.15, 0.12, 220),
 "MA": ("Mastercard", "fin", 1.00, 0.4, 0.16, 0.13, 350), "BRK-B": ("Berkshire Hathaway B", "fin", 0.80, 0.5, 0.12, 0.12, 300),
 "JNJ": ("Johnson & Johnson", "health", 0.55, 0.8, 0.14, 0.04, 165), "UNH": ("UnitedHealth", "health", 0.65, 0.9, 0.22, 0.08, 500),
 "LLY": ("Eli Lilly", "health", 0.65, 0.8, 0.26, 0.35, 330), "PFE": ("Pfizer", "health", 0.60, 0.9, 0.22, -0.08, 45),
 "MRK": ("Merck", "health", 0.50, 0.8, 0.18, 0.08, 90),   "ABBV": ("AbbVie", "health", 0.65, 0.8, 0.19, 0.12, 140),
 "WMT": ("Walmart", "cons", 0.55, 0.8, 0.15, 0.10, 140),  "COST": ("Costco", "cons", 0.80, 0.8, 0.16, 0.18, 500),
 "KO": ("Coca-Cola", "cons", 0.55, 0.9, 0.12, 0.06, 58),  "PEP": ("PepsiCo", "cons", 0.55, 0.9, 0.13, 0.05, 170),
 "MCD": ("McDonald's", "cons", 0.65, 0.9, 0.14, 0.07, 250), "NKE": ("Nike", "cons", 1.05, 0.7, 0.24, -0.04, 130),
 "DIS": ("Disney", "cons", 1.20, 0.6, 0.26, -0.03, 140),  "SBUX": ("Starbucks", "cons", 1.00, 0.7, 0.24, 0.02, 100),
 "HD": ("Home Depot", "cons", 1.05, 0.7, 0.18, 0.10, 320),
 "XOM": ("Exxon Mobil", "energy", 0.85, 1.0, 0.18, 0.12, 60), "CVX": ("Chevron", "energy", 0.85, 1.0, 0.18, 0.10, 110),
 "BA": ("Boeing", "ind", 1.35, 0.8, 0.32, -0.04, 200),    "CAT": ("Caterpillar", "ind", 1.05, 0.9, 0.20, 0.14, 200),
 "GE": ("GE Aerospace", "ind", 1.15, 0.8, 0.24, 0.20, 80), "T": ("AT&T", "comm", 0.55, 1.0, 0.18, 0.02, 20),
 "VZ": ("Verizon", "comm", 0.45, 1.0, 0.17, 0.00, 45),
 "SPY": ("SPDR S&P 500 ETF", "none", 1.00, 0.0, 0.010, 0.11, 400), "VOO": ("Vanguard S&P 500 ETF", "none", 1.00, 0.0, 0.010, 0.11, 370),
 "VTI": ("Vanguard Total US Market ETF", "none", 1.02, 0.0, 0.015, 0.10, 210), "QQQ": ("Invesco QQQ (Nasdaq-100)", "tech", 1.10, 0.35, 0.03, 0.15, 340),
 "VGT": ("Vanguard Info Tech ETF", "tech", 1.12, 0.55, 0.04, 0.16, 400), "VT": ("Vanguard Total World ETF", "none", 0.88, 0.0, 0.030, 0.08, 95),
 "SCHD": ("Schwab US Dividend ETF", "none", 0.72, 0.0, 0.060, 0.07, 70), "BND": ("Vanguard Total Bond ETF", "bond", -0.02, 1.0, 0.010, 0.02, 80),
 "TLT": ("iShares 20+ Year Treasury ETF", "bond", -0.05, 2.7, 0.030, -0.02, 120), "GLD": ("SPDR Gold Shares", "gold", 0.03, 1.0, 0.020, 0.09, 170),
 "ES3.SI": ("SPDR Straits Times Index ETF (SGD)", "sg", 0.30, 1.0, 0.030, 0.06, 3.1), "D05.SI": ("DBS Group (SGD)", "sg", 0.40, 1.1, 0.100, 0.14, 30),
 "O39.SI": ("OCBC (SGD)", "sg", 0.40, 1.1, 0.100, 0.10, 12),   "U11.SI": ("UOB (SGD)", "sg", 0.40, 1.1, 0.100, 0.10, 27),
 "Z74.SI": ("Singtel (SGD)", "sg", 0.35, 0.9, 0.150, 0.08, 2.6),
}


# One-line "what is this" for the hover card, written by hand (not pulled from anywhere). ticker: (label, description)
INFO = {
     "ANET": ("Tech", "Network switches that connect large data centres and AI clusters."),
 "PYPL": ("Payments", "Online payments and digital wallet service."),
 "ADI": ("Tech", "Makes analogue and mixed-signal chips for industry and cars."),
 "LRCX": ("Tech", "Makes equipment that etches and deposits layers on chips."),
 "KLAC": ("Tech", "Makes inspection tools that check chips for defects."),
 "C": ("Bank", "Global US bank with large operations overseas."),
 "BLK": ("Bank", "Asset manager behind the iShares ETF range."),
 "SPGI": ("Fin data", "Credit ratings and financial data, including S&P 500 indexes."),
 "CVS": ("Health", "Pharmacy chain that also runs health insurance."),
 "MDT": ("Health", "Makes medical devices like pacemakers and insulin pumps."),
 "DHR": ("Health", "Makes lab equipment and diagnostic tests."),
 "GILD": ("Health", "Drug maker known for HIV and liver disease treatments."),
 "CL": ("Cons", "Toothpaste, soap and pet food brands."),
 "MAR": ("Cons", "Global hotel chain that owns and franchises hotels."),
 "HON": ("Ind", "Industrial company making aerospace parts and building controls."),
 "DE": ("Ind", "Makes farm and construction machinery."),
 "EOG": ("Energy", "Oil and gas producer focused on US shale fields."),
 "NEE": ("Utility", "Largest US renewable energy generator and power utility."),
 "CMCSA": ("Comms", "Owns Xfinity cable and the NBC and Universal media businesses."),
 "TMUS": ("Comms", "US mobile network operator."),
     "IBM": ("Tech", "Enterprise software, consulting and cloud services."),
 "TXN": ("Tech", "Makes analogue chips used in cars, factories and electronics."),
 "MU": ("Tech", "Makes memory chips for computers, phones and servers."),
 "AMAT": ("Tech", "Makes the machines that manufacture computer chips."),
 "INTU": ("Tech", "Owns TurboTax, QuickBooks and Credit Karma."),
 "NOW": ("Tech", "Software that helps companies run their workflows."),
 "WFC": ("Bank", "US bank for consumers, businesses and mortgages."),
 "MS": ("Bank", "Investment bank and wealth management firm."),
 "SCHW": ("Bank", "Brokerage and banking for individual investors."),
 "AXP": ("Payments", "Credit cards and payment network with premium customers."),
 "ABT": ("Health", "Medical devices, diagnostic tests and nutrition products."),
 "TMO": ("Health", "Supplies lab instruments and research materials."),
 "ISRG": ("Health", "Makes the da Vinci robots used in surgery."),
 "PG": ("Cons", "Household brands like Tide, Pampers and Gillette."),
 "TGT": ("Cons", "US discount retail chain selling groceries and everyday goods."),
 "LOW": ("Cons", "US home improvement stores."),
 "BKNG": ("Cons", "Online travel booking, including Booking.com and Kayak."),
 "COP": ("Energy", "Oil and gas producer with operations around the world."),
 "LMT": ("Ind", "Defence contractor that builds fighter jets and missiles."),
 "UNP": ("Ind", "US railroad moving freight across the western US."),
    "DIS": ("Cons", "Theme parks, films and streaming."),
 "AAPL": ("Tech", "Makes the iPhone, Mac and iPad, and earns from apps and services."),
 "MSFT": ("Tech", "Software and cloud company: Windows, Office, Azure and LinkedIn."),
 "NVDA": ("Tech", "Designs the chips most AI systems run on, plus gaming graphics cards."),
 "GOOGL": ("Tech", "Parent of Google Search, YouTube and Google Cloud."),
 "AMZN": ("Tech", "Online shopping, plus Amazon Web Services, a major cloud business."),
 "META": ("Tech", "Owns Facebook, Instagram and WhatsApp; earns mostly from ads."),
 "TSLA": ("Tech", "Electric cars, batteries and solar; also works on self-driving."),
 "AVGO": ("Tech", "Chips and infrastructure software, including networking and AI chips."),
 "AMD": ("Tech", "Makes processors and graphics chips for PCs, servers and game consoles."),
 "NFLX": ("Tech", "Streaming service for films and series."),
 "ORCL": ("Tech", "Database and business software, and a growing cloud business."),
 "CRM": ("Tech", "Cloud software that companies use to manage their customers."),
 "ADBE": ("Tech", "Software for creatives: Photoshop, Illustrator and Acrobat."),
 "INTC": ("Tech", "Makes computer processors and runs its own chip factories."),
 "CSCO": ("Tech", "Networking equipment and software that connects offices and data centres."),
 "QCOM": ("Tech", "Designs the chips and modems inside many smartphones."),
 "PLTR": ("Tech", "Data analysis software, mainly for governments and large companies."),
 "UBER": ("Tech", "Ride-hailing and food delivery app."),
 "JPM": ("Bank", "The biggest US bank, serving consumers, companies and investors."),
 "BAC": ("Bank", "Big US bank for everyday banking, loans and wealth management."),
 "GS": ("Bank", "Investment bank that advises companies and runs trading and asset management."),
 "V": ("Payments", "Runs the Visa card network and earns a small fee on each payment."),
 "MA": ("Payments", "Runs the Mastercard network and earns a small fee on each payment."),
 "BRK-B": ("Holding co.", "Holding company that owns insurers, railways, utilities and a large stock portfolio."),
 "JNJ": ("Health", "Healthcare company: medicines and medical devices."),
 "UNH": ("Health", "Large US health insurer, plus the Optum healthcare services business."),
 "LLY": ("Health", "Drugmaker known for diabetes and weight-loss medicines."),
 "PFE": ("Health", "Drugmaker: vaccines and medicines."),
 "MRK": ("Health", "Drugmaker: vaccines, cancer and other medicines."),
 "ABBV": ("Health", "Drugmaker: immune-disease medicines and Botox."),
 "WMT": ("Retail", "The largest US retailer: supermarkets, discount stores and online."),
 "COST": ("Retail", "Warehouse club that sells in bulk to paying members."),
 "KO": ("Consumer", "Soft drinks maker: Coca-Cola and other drinks."),
 "PEP": ("Consumer", "Drinks and snacks: Pepsi, Lay's and Quaker."),
 "MCD": ("Consumer", "Fast-food chain, mostly run by franchise owners."),
 "NKE": ("Consumer", "Sports shoes and clothing."),
 "DIS": ("Media", "Theme parks, film studios, Disney+ and ESPN."),
 "SBUX": ("Consumer", "Coffee shop chain."),
 "HD": ("Retail", "Home improvement retailer: tools, building supplies and appliances."),
 "XOM": ("Energy", "One of the world's largest oil and gas companies."),
 "CVX": ("Energy", "Large oil and gas company."),
 "BA": ("Industrial", "Makes passenger jets, defence and space equipment."),
 "CAT": ("Industrial", "Makes construction and mining machinery."),
 "GE": ("Industrial", "Makes jet engines for aircraft (GE Aerospace)."),
 "T": ("Telecom", "US phone, mobile and internet provider."),
 "VZ": ("Telecom", "US phone, mobile and internet provider."),
 "SPY": ("Fund", "Fund that tracks the S&P 500, the 500 largest US companies."),
 "VOO": ("Fund", "Fund that tracks the S&P 500, the 500 largest US companies."),
 "VTI": ("Fund", "Fund holding almost the whole US stock market."),
 "QQQ": ("Fund", "Fund tracking the 100 biggest Nasdaq companies, heavy in tech."),
 "VGT": ("Fund", "Fund holding US technology companies."),
 "VT": ("Fund", "Fund holding stocks from around the world."),
 "SCHD": ("Fund", "Fund of US companies that pay steady dividends."),
 "BND": ("Bonds", "Fund of US bonds (loans to the government and companies)."),
 "TLT": ("Bonds", "Fund of long-term US government bonds. Moves a lot when interest rates change."),
 "GLD": ("Gold", "Fund that holds physical gold, so it follows the gold price."),
 "ES3.SI": ("Singapore fund", "Fund tracking Singapore's 30 biggest listed companies (Straits Times Index)."),
 "D05.SI": ("Singapore bank", "Singapore bank, the biggest in Southeast Asia."),
 "O39.SI": ("Singapore bank", "One of Singapore's three local banks."),
 "U11.SI": ("Singapore bank", "One of Singapore's three local banks."),
 "Z74.SI": ("Singapore telecom", "Singapore phone and internet provider."),
}
assert set(INFO) == set(U), "every ticker needs a description: " + str(set(U) ^ set(INFO))


def _clean_items(raw, per):
    """Turn yfinance news items (old or new shape) into {t, s, u, d}. Unsafe or incomplete items are dropped."""
    from datetime import datetime, timezone
    items = []
    for n in raw or []:
        if not isinstance(n, dict):
            continue
        c = n.get("content", n)                          # newer yfinance nests everything under "content"
        title = c.get("title")
        url = (c.get("canonicalUrl") or {}).get("url") or (c.get("clickThroughUrl") or {}).get("url") or c.get("link")
        src = (c.get("provider") or {}).get("displayName") or c.get("publisher") or ""
        when = c.get("pubDate") or c.get("providerPublishTime")
        if isinstance(when, (int, float)):
            when = datetime.fromtimestamp(when, tz=timezone.utc).isoformat()
        if title and url and str(url).startswith(("http://", "https://")):
            items.append({"t": str(title), "s": str(src), "u": str(url), "d": str(when or "")[:10]})
    return items[:per]


def _parse_rss(xml_text, per):
    """Headlines from a Yahoo Finance RSS feed (plain standard-library fallback)."""
    import xml.etree.ElementTree as ET
    from email.utils import parsedate_to_datetime
    items = []
    for it in ET.fromstring(xml_text).iter("item"):
        title, link, pub = (it.findtext("title") or "").strip(), (it.findtext("link") or "").strip(), it.findtext("pubDate") or ""
        try:
            d = parsedate_to_datetime(pub).date().isoformat()
        except Exception:
            d = ""
        if title and link.startswith(("http://", "https://")):
            items.append({"t": title, "s": "Yahoo Finance", "u": link, "d": d})
    return items[:per]


def _rss_news(t, per):
    import urllib.request, urllib.parse
    url = "https://feeds.finance.yahoo.com/rss/2.0/headline?s=" + urllib.parse.quote(t) + "&region=US&lang=en-US"
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=15) as r:
        return _parse_rss(r.read(), per)


def fetch_news(tickers, per=3):
    """Headline, source, link and date only (no article text). Real mode only; needs internet.
    Tries three routes per stock (yfinance news, yfinance search, Yahoo RSS) and logs the real error text of each."""
    import time
    import yfinance as yf
    out, log, why = {}, [], {}
    for t in tickers:
        items, errs = [], []
        routes = [("news", lambda: yf.Ticker(t).get_news(count=per + 3) if hasattr(yf.Ticker(t), "get_news") else yf.Ticker(t).news),
                  ("search", lambda: yf.Search(t, news_count=per + 3).news),
                  ("rss", lambda: _rss_news(t, per))]
        for name, fn in routes:
            try:
                raw = fn() or []
                items = raw[:per] if name == "rss" else _clean_items(raw, per)
                if items:
                    break
                errs.append(f"{name}: empty")
            except Exception as e:
                errs.append(f"{name}: {type(e).__name__}: {str(e)[:90]}")
            time.sleep(0.3)
        out[t] = items
        if not items:
            log.append(f"news {t}: none ({'; '.join(errs)})")
            why[errs[0] if errs else "?"] = why.get(errs[0] if errs else "?", 0) + 1
        time.sleep(0.15)
    got = sum(1 for v in out.values() if v)
    log.insert(0, f"news: headlines found for {got} of {len(tickers)} stocks")
    if got == 0:
        log.append("news: NOTHING came back. The prices are fine; the app will just show no headlines. See the first error above.")
    return out, log


def regimes(r):
    """Calm vs stormy market, found by machine learning (unsupervised clustering).
    r: daily returns of a market fund (SPY), NaN allowed. For every day I measure two things using only the days
    up to and including it: how jumpy the last 21 trading days were (annualised volatility) and how far the fund is
    below its highest level of the last 126 days. K-means with 2 clusters then splits the days into two groups, and
    the group with the higher average volatility is called "stormy".
    Returns (labels, info). labels: array of -1 (not enough history yet), 0 calm, 1 stormy. info checks the model:
    how jumpy the following 21 days really were after calm vs stormy days (it should be clearly higher after stormy)."""
    from sklearn.cluster import KMeans
    s = pd.Series(np.asarray(r, dtype=float))
    vol = s.rolling(21, min_periods=21).std() * math.sqrt(252)
    level = (1 + s.fillna(0)).cumprod()
    dd = 1 - level / level.rolling(126, min_periods=21).max()
    X = pd.concat([vol, dd], axis=1); ok = X.notna().all(axis=1).values
    Xv = X[ok].values
    sd = Xv.std(axis=0); sd[sd == 0] = 1.0
    Z = (Xv - Xv.mean(axis=0)) / sd
    km = KMeans(n_clusters=2, n_init=10, random_state=0).fit(Z)
    stormy = int(np.argmax(km.cluster_centers_[:, 0]))
    lab = np.full(len(s), -1, dtype=int)
    lab[ok] = (km.labels_ == stormy).astype(int)
    fwd = (s.rolling(21).std().shift(-21) * math.sqrt(252)).values        # volatility of the NEXT 21 days
    nv = []
    for g in (0, 1):
        m = (lab == g) & np.isfinite(fwd)
        nv.append(float(np.mean(fwd[m])) if m.sum() else float("nan"))
    n0, n1 = int((lab == 0).sum()), int((lab == 1).sum())
    info = {"share": [n0 / max(1, n0 + n1), n1 / max(1, n0 + n1)], "nextVol": nv, "days": [n0, n1]}
    return lab, info


def ccy(t):
    return "SGD" if t.endswith(".SI") else "USD"


def build_demo(end):
    rng = np.random.default_rng(7)
    n = YEARS * 252 + 40
    dates = pd.bdate_range(end=end, periods=n)
    # market factor: fat tails (t, 4 dof), volatility that comes in waves, and one built-in crash
    vol = np.exp(np.cumsum(np.r_[0, rng.normal(0, 0.10, n - 1)]) * 0.35)
    vol = vol / np.sqrt(np.mean(vol ** 2))
    M = rng.standard_t(4, n) / math.sqrt(2) * 0.0092 * vol
    M[680:693] += -0.019
    M[693:720] += 0.007
    sect = {}
    for s, sd in {"tech": 0.0075, "fin": 0.0065, "health": 0.0060, "cons": 0.0050, "energy": 0.0110, "ind": 0.0060,
                  "comm": 0.0060, "sg": 0.0060, "bond": 0.0035, "gold": 0.0080, "none": 0.0}.items():
        sect[s] = rng.standard_t(5, n) / math.sqrt(5 / 3) * sd * vol ** 0.5
    rets, last = {}, {}
    for t, (name, s, b, sb, iv, mu, p0) in U.items():
        idio = rng.standard_t(5, n) / math.sqrt(5 / 3) * iv / math.sqrt(252)
        r = mu / 252 + b * M + sb * sect[s] + idio
        r = np.clip(r, -0.35, 0.35)
        rets[t] = r
        last[t] = float(p0 * np.prod(1 + r))
    fx = rng.normal(-0.01 / 252, 0.0033, n)
    fx_last = float(1.40 * np.prod(1 + fx))
    return dates, rets, last, ["DEMO DATA: simulated, not real prices or exchange rates"], fx, fx_last


def build_real():
    import yfinance as yf
    log = []
    raw = yf.download(list(U), period=f"{YEARS}y", interval="1d", auto_adjust=True, progress=False, group_by="ticker", threads=True)
    closes = {}
    for t in U:
        try:
            c = raw[t]["Close"].dropna()
        except Exception:
            c = pd.Series(dtype=float)
        if len(c) < MIN_OBS + 1:
            log.append(f"dropped {t}: only {len(c)} price days"); continue
        closes[t] = c
    px = pd.DataFrame(closes).sort_index()
    first = {t: px[t].first_valid_index() for t in px}
    px = px.ffill(limit=5)                       # a market holiday carries the last close forward
    ret = px.pct_change(fill_method=None)
    for t in ret:                                # nothing before a stock's first day
        ret.loc[ret.index < first[t], t] = np.nan
        bad = ret[t].abs() > BAD_MOVE
        if bad.any():
            log.append(f"{t}: blanked {int(bad.sum())} one-day move(s) over {int(BAD_MOVE * 100)}% (likely data error): " + ", ".join(str(d.date()) for d in ret.index[bad]))
            ret.loc[bad, t] = np.nan
    ret = ret.iloc[1:]
    last = {t: float(px[t].dropna().iloc[-1]) for t in px}
    fx, fx_last = None, None
    try:                                         # "SGD=X" is how many Singapore dollars one US dollar buys
        f = yf.download("SGD=X", period=f"{YEARS}y", interval="1d", auto_adjust=True, progress=False)["Close"]
        f = f.squeeze().dropna()
        fxr = f.reindex(px.index).ffill(limit=5).pct_change(fill_method=None).iloc[1:]
        fx, fx_last = fxr.to_numpy(), float(f.iloc[-1])
        if len(f) < MIN_OBS: raise ValueError("too few exchange-rate days")
    except Exception as e:
        log.append(f"exchange rate USD/SGD unavailable ({type(e).__name__}): the app will add US and Singapore amounts without converting")
        fx, fx_last = None, None
    return ret.index, {t: ret[t].to_numpy() for t in ret}, last, log, fx, fx_last


def main():
    demo = "--demo" in sys.argv
    end = pd.Timestamp("2026-11-20") if demo else pd.Timestamp(date.today())
    dates, rets, last, log, fx, fx_last = build_demo(end) if demo else build_real()
    out = {"asof": str(dates[-1].date()), "demo": demo, "dates": [str(d.date()) for d in dates], "t": {}}
    if fx is not None:
        out["fx"] = {"USDSGD": {"last": round(fx_last, 4), "r": [None if not np.isfinite(x) else int(round(x * 1e4)) for x in fx]}}
    if "SPY" in rets:
        try:
            lab, rinfo = regimes(rets["SPY"])
            if min(rinfo["days"]) >= 60 and all(np.isfinite(rinfo["nextVol"])):
                out["reg"] = {"names": ["calm", "stormy"], "lab": [int(x) for x in lab], "now": int(lab[-1]), "share": [round(x, 3) for x in rinfo["share"]],
                              "nextVol": [round(x, 4) for x in rinfo["nextVol"]], "days": rinfo["days"]}
                log.append(f"regime model: {rinfo['days'][0]} calm and {rinfo['days'][1]} stormy days; the month after a stormy day was {rinfo['nextVol'][1] / rinfo['nextVol'][0]:.1f}x as jumpy as after a calm day; today the model says {'stormy' if lab[-1] == 1 else 'calm'}")
            else:
                log.append(f"regime model skipped: too few days in one group {rinfo['days']}")
        except Exception as e:
            log.append(f"regime model skipped: {type(e).__name__}: {str(e)[:100]} (pip install scikit-learn)")
    for t, r in rets.items():
        out["t"][t] = {"n": U[t][0], "c": ccy(t), "s": INFO[t][0], "i": INFO[t][1], "last": round(last[t], 2),
                       "r": [None if (x is None or not np.isfinite(x)) else int(round(x * 1e4)) for x in r]}
    with open("prices.js", "w") as f:
        f.write("window.PRICES = " + json.dumps(out, separators=(",", ":")) + ";\n")
    news = {"asof": out["asof"], "demo": demo, "items": {}}
    if not demo and "--no-news" not in sys.argv:
        news["items"], nlog = fetch_news(list(out["t"]))
        log += nlog
        log.append(f"news: {sum(len(v) for v in news['items'].values())} headlines for {sum(1 for v in news['items'].values() if v)} tickers")
    with open("news.js", "w") as f:
        f.write("window.NEWS = " + json.dumps(news, separators=(",", ":")) + ";\n")
    with open("build_log.txt", "w") as f:
        f.write("\n".join(log) + "\n")
    print(f"{'DEMO' if demo else 'REAL'} prices.js: {len(out['t'])} tickers, {len(out['dates'])} days, as of {out['asof']}")
    for line in [l for l in log if not l.startswith("news ")][:10] + [l for l in log if l.startswith("news ")][:3]:
        print(" ", line[:230])


if __name__ == "__main__":
    main()
