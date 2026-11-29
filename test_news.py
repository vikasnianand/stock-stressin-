"""Checks build_data.fetch_news without internet: both yfinance news formats, an unsafe link, the search and RSS fallbacks,
and a stock where every route fails (the real error text must be logged)."""
import sys, types
sys.argv = ['x']
import build_data as b
new_shape = [{"content": {"title": "Headline A", "canonicalUrl": {"url": "https://example.com/a"}, "provider": {"displayName": "Example Wire"}, "pubDate": "2026-11-20T14:30:00Z"}},
             {"content": {"title": "Bad link", "canonicalUrl": {"url": "javascript:alert(1)"}, "provider": {"displayName": "X"}, "pubDate": "2026-11-19T00:00:00Z"}}]
old_shape = [{"title": "Headline B", "link": "https://example.com/b", "publisher": "Old Wire", "providerPublishTime": 1763600000}, {"title": "No link"}]
RSS = """<?xml version="1.0"?><rss><channel>
<item><title>RSS headline one</title><link>https://example.com/r1</link><pubDate>Fri, 20 Nov 2026 14:30:00 +0000</pubDate></item>
<item><title>Unsafe</title><link>javascript:alert(1)</link><pubDate>Fri, 20 Nov 2026 10:00:00 +0000</pubDate></item>
<item><title>RSS headline two</title><link>https://example.com/r2</link></item></channel></rss>"""
r = b._parse_rss(RSS, 3)
assert [x["t"] for x in r] == ["RSS headline one", "RSS headline two"] and r[0]["d"] == "2026-11-20" and r[1]["d"] == "" and r[0]["s"] == "Yahoo Finance", r

class T:
    def __init__(s, t): s.t = t
    @property
    def news(s):
        if s.t == "AAA": return new_shape
        if s.t == "BBB": return old_shape
        raise RuntimeError("boom " + s.t)
class S:
    def __init__(s, t, news_count=3): s.news = new_shape if t == "DDD" else (_ for _ in ()).throw(ValueError("search down"))
fake = types.ModuleType("yfinance"); fake.Ticker = T; fake.Search = S; sys.modules["yfinance"] = fake
b._rss_news = lambda t, per: b._parse_rss(RSS, per) if t == "EEE" else (_ for _ in ()).throw(OSError("no network"))
out, log = b.fetch_news(["AAA", "BBB", "CCC", "DDD", "EEE"])
assert out["AAA"] == [{"t": "Headline A", "s": "Example Wire", "u": "https://example.com/a", "d": "2026-11-20"}]
assert out["BBB"][0]["u"] == "https://example.com/b" and out["BBB"][0]["d"] == "2025-11-20" and len(out["BBB"]) == 1
assert out["DDD"][0]["t"] == "Headline A", "falls back to search when the news route fails"
assert [x["t"] for x in out["EEE"]] == ["RSS headline one", "RSS headline two"], "falls back to RSS when news and search fail"
assert out["CCC"] == []
assert log[0] == "news: headlines found for 4 of 5 stocks", log[0]
line = [l for l in log if l.startswith("news CCC")][0]
assert "RuntimeError: boom CCC" in line and "ValueError: search down" in line and "OSError: no network" in line, line
print("news parsing OK: both formats, unsafe link dropped, search + RSS fallbacks, real error text logged")
