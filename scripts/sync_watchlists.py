"""천기누설 차트 ↔ 장원 차트 관심종목 연동
   두 프로그램의 목록(cheongi/state.json, jangwon/state.json)이 바뀔 때마다 실행되어 서로 맞춥니다.
   지난번에 맞춘 목록(sync/last.json)과 비교해, 한쪽에서 넣은 종목은 다른 쪽에도 넣고 한쪽에서 뺀 종목은 다른 쪽에서도 뺍니다.
   설정·색 표시·폴더 이름과 기존 순서는 건드리지 않습니다."""
import json, os, re, sys
from datetime import datetime, timezone, timedelta

CG, JC, LAST, CFG = 'cheongi/state.json', 'jangwon/state.json', 'sync/last.json', 'config.json'
FOLDER = '천기누설 추가'                     # 천기누설에서 넣은 종목이 들어가는 장원 차트 폴더
TO_JC = {'^GSPC': 'SPX', '^DJI': 'DJI', '^IXIC': 'IXIC', '^TNX': 'TNX', '^VIX': 'VIX', 'CL=F': 'WTI-OIL', 'HG=F': 'COPPER'}
TO_CG = {v: k for k, v in TO_JC.items()}
OK = re.compile(r'^[A-Z0-9][A-Z0-9.\-]{0,11}$')
MAX_DEL = 15                                  # 한 번에 이보다 많이 빠지면 오류로 보고 삭제하지 않음


def load(p):
    try:
        with open(p, encoding='utf-8') as f:
            return json.load(f)
    except (FileNotFoundError, ValueError):
        return None


def uniq(a):
    return list(dict.fromkeys(a))


def later(*stamps):
    """두 프로그램이 받아 가도록 기존 저장 시각보다 확실히 뒤인 시각"""
    now = datetime.now(timezone.utc)
    for s in stamps:
        try:
            now = max(now, datetime.fromisoformat(s.replace('Z', '+00:00')) + timedelta(seconds=1))
        except (ValueError, AttributeError):
            pass
    return now.strftime('%Y-%m-%dT%H:%M:%S.') + '%03dZ' % (now.microsecond // 1000)


def merge(cg, jc, last):
    """반환: (새 cg, 새 jc, 공통 목록, 설명). 바뀐 것이 없으면 cg/jc 는 None"""
    c = uniq(TO_JC.get(t, t) for t in cg['tickers'])
    c = [t for t in c if OK.match(t)]
    j = uniq(s for f in jc['folders'] for s in f['syms'] if not s.startswith('DEMO'))
    C, J = set(c), set(j)
    base = set(last) if last is not None else C & J      # 처음에는 합치기만 하고 빼지 않음
    gone = {t for t in base if t not in C or t not in J}
    note = []
    if len(gone) > MAX_DEL or not C or not J:
        note.append('한 번에 %d개가 빠져 삭제는 반영하지 않음' % len(gone))
        gone = set()
    want = (C | J) - gone
    addC = [t for t in j if t in want and t not in C]
    addJ = [t for t in c if t in want and t not in J]
    delC, delJ = C - want, J - want
    ncg = njc = None
    if addC or delC:
        ncg = dict(cg, tickers=[t for t in cg['tickers'] if TO_JC.get(t, t) not in delC] + [TO_CG.get(t, t) for t in addC])
    if addJ or delJ:
        fs = [dict(f, syms=[s for s in f['syms'] if s not in delJ]) for f in jc['folders']]
        if addJ:
            f = next((f for f in fs if f['name'] == FOLDER), None)
            if f is None:
                f = {'name': FOLDER, 'syms': []}
                fs.append(f)
            f['syms'] = f['syms'] + addJ
        njc = dict(jc, folders=fs)
    for k, v in (('천기누설 +', addC), ('천기누설 −', delC), ('장원 +', addJ), ('장원 −', delJ)):
        if v:
            note.append(k + ','.join(sorted(v)))
    return ncg, njc, sorted(want), ' / '.join(note)


def config_sync(cfg, jc):
    """장원 차트 시세 수집 목록(config.json)에 없는 종목을 추가. 빼는 일은 기존 앱 기능에 맡김"""
    have = {s for f in cfg.get('folders', []) for s in f.get('symbols', [])}
    add = []
    for f in jc['folders']:
        for s in f['syms']:
            if s.startswith('DEMO') or s in have or not OK.match(s):
                continue
            fd = next((x for x in cfg['folders'] if x['name'] == f['name']), None)
            if fd is None:
                fd = {'name': f['name'], 'symbols': []}
                cfg['folders'].append(fd)
            fd['symbols'].append(s)
            have.add(s)
            add.append(s)
    return add


def main():
    cg, jc, last = load(CG), load(JC), load(LAST)
    if not cg or not isinstance(cg.get('tickers'), list) or not jc or not isinstance(jc.get('folders'), list):
        print('목록 파일을 읽지 못해 아무것도 바꾸지 않습니다')
        return
    ncg, njc, common, note = merge(cg, jc, last['symbols'] if last else None)
    at = later(cg.get('savedAt'), jc.get('savedAt'))

    def save(p, o, ind):
        os.makedirs(os.path.dirname(p) or '.', exist_ok=True)
        with open(p, 'w', encoding='utf-8') as f:
            f.write(json.dumps(o, ensure_ascii=False, indent=ind) + '\n')
    if ncg:
        save(CG, dict(ncg, savedAt=at, **{'from': '장원 차트'}), 1)
    if njc:
        save(JC, dict(njc, savedAt=at, **{'from': '천기누설'}), 1)
    if last is None or last['symbols'] != common:
        save(LAST, {'symbols': common}, 0)
    cfg, added = load(CFG), []
    if cfg:
        added = config_sync(cfg, njc or jc)
        if added:
            save(CFG, cfg, 2)
    print(note or '이미 같음', '| 공통 %d종목' % len(common), '| 수집 추가 %d' % len(added))
    out = os.environ.get('GITHUB_OUTPUT')
    if out:
        with open(out, 'a') as f:
            f.write('new=%s\n' % ('1' if added else ''))


if __name__ == '__main__':
    main()
