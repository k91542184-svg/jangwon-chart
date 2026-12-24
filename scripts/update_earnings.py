"""실적 발표일 수집 스크립트 (GitHub Actions에서 update_data.py 다음에 실행)

data/earnings.json 에 종목별로 저장합니다.
- past : 최근 4분기 실적 발표일 (YYYY-MM-DD)
- next : 다음 실적 발표 예정일 (YYYY-MM-DD, 없으면 null)
- when : 발표 시점 설명 (장 전 / 장 마감 후, 알 수 있을 때만)
출처: Nasdaq (천기누설 차트와 같은 출처). Nasdaq이 막히면 Yahoo(yfinance)로 보충합니다.
가져오지 못한 종목은 지난번에 받은 값을 그대로 둡니다. 지수·ETF처럼 실적이 없는 종목은 건너뜁니다.
"""
import json, os, re, sys, time, datetime as dt, urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "earnings.json"
cfg = json.loads((ROOT / "config.json").read_text(encoding="utf-8"))
symbols = sorted({s.strip().upper() for f in cfg.get("folders", []) for s in f.get("symbols", []) if s and s.strip()})
SKIP = {"SPX", "IXIC", "DJI", "TNX", "VIX"}
old = json.loads(OUT.read_text(encoding="utf-8")) if OUT.exists() else {}
old_syms = old.get("symbols", {})

HDR = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
    "Accept": "application/json, text/plain, */*",
    "Accept-Language": "en-US,en;q=0.9",
    "Origin": "https://www.nasdaq.com",
    "Referer": "https://www.nasdaq.com/",
}
MON = {m: i + 1 for i, m in enumerate(["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"])}


def get_json(url):
    req = urllib.request.Request(url, headers=HDR)
    with urllib.request.urlopen(req, timeout=8) as r:
        return json.loads(r.read().decode("utf-8"))


def mdy(s):
    """'9/30/2026' → '2026-09-30'"""
    m = re.match(r"^\s*(\d{1,2})/(\d{1,2})/(\d{4})", str(s or ""))
    return f"{int(m[3]):04d}-{int(m[1]):02d}-{int(m[2]):02d}" if m else None


def nasdaq(sym):
    past, nxt, when = [], None, None
    j = get_json(f"https://api.nasdaq.com/api/company/{sym}/earnings-surprise")
    rows = (((j or {}).get("data") or {}).get("earningsSurpriseTable") or {}).get("rows") or []
    for r in rows:
        d = mdy(r.get("dateReported"))
        if d:
            past.append(d)
    time.sleep(0.4)
    j = get_json(f"https://api.nasdaq.com/api/analyst/{sym}/earnings-date")
    data = (j or {}).get("data") or {}
    txt = data.get("reportText") or ""
    m = re.search(r"report earnings on\s+(\d{1,2}/\d{1,2}/\d{4})", txt)
    if m:
        nxt = mdy(m[1])
    else:
        m = re.search(r":\s*([A-Z][a-z]{2})\s+(\d{1,2}),\s*(\d{4})", data.get("announcement") or "")
        if m and m[1] in MON:
            nxt = f"{int(m[3]):04d}-{MON[m[1]]:02d}-{int(m[2]):02d}"
    if re.search(r"after market close", txt, re.I):
        when = "장 마감 후"
    elif re.search(r"before market open", txt, re.I):
        when = "장 시작 전"
    return past, nxt, when


def yahoo(sym):
    import yfinance as yf
    df = yf.Ticker(sym).get_earnings_dates(limit=8)
    if df is None or df.empty:
        return [], None, None
    today = dt.datetime.now(dt.timezone.utc).date()
    days = sorted({ts.tz_convert("America/New_York").date() if ts.tzinfo else ts.date() for ts in df.index})
    past = [d.isoformat() for d in days if d <= today][-4:]
    fut = [d.isoformat() for d in days if d > today]
    return past, (fut[0] if fut else None), None


out = {"updated": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "symbols": {}}
ok = 0
# 새 종목만 바로 받을 때(ONLY_NEW=1)는 아직 실적 정보가 없는 종목만 확인하고 나머지는 그대로 둠
ONLY_NEW = os.environ.get("ONLY_NEW", "") == "1"
checked = set(old.get("checked", [])) or set(old_syms)
nq_fail = 0  # Nasdaq 연속 실패 수: 3번 이어지면 이번 실행에서는 막힌 것으로 보고 Yahoo만 씀 (종목마다 기다려 27분씩 걸리던 문제)
for sym in symbols:
    if sym in SKIP:
        continue
    if ONLY_NEW and sym in checked:
        if sym in old_syms:
            out["symbols"][sym] = old_syms[sym]
        continue
    past, nxt, when, src = [], None, None, None
    if nq_fail < 3:
        try:
            past, nxt, when = nasdaq(sym)
            src = "nasdaq"
            nq_fail = 0
        except Exception as e:
            nq_fail += 1
            print(f"{sym}: Nasdaq 실패 {e}" + (" — 이번에는 Yahoo만 사용" if nq_fail == 3 else ""), file=sys.stderr)
    if not past and not nxt:
        try:
            past, nxt, when = yahoo(sym)
            src = "yahoo"
        except Exception as e:
            print(f"{sym}: Yahoo 실패 {e}", file=sys.stderr)
    today = dt.date.today().isoformat()
    if nxt and nxt < today:  # 이미 지난 날짜면 예정일이 아님
        if nxt not in past:
            past.append(nxt)
        nxt = None
    past = sorted(set(past))[-4:]
    if past or nxt:
        out["symbols"][sym] = {"past": past, "next": nxt, "when": when, "src": src}
        ok += 1
        print(f"{sym}: 최근 {', '.join(past)} / 다음 {nxt or '-'} ({src})")
    elif sym in old_syms:
        out["symbols"][sym] = old_syms[sym]
        print(f"{sym}: 받지 못해 지난 값 유지")
    else:
        print(f"{sym}: 실적 정보 없음 (ETF 등)")
    time.sleep(0.5)

out["checked"] = [s for s in symbols if s not in SKIP]
OUT.parent.mkdir(parents=True, exist_ok=True)
OUT.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
print(f"완료: {ok}개 종목 실적 발표일 저장")
