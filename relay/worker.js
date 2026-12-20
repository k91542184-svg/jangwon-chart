/* 장원 차트 자동 등록 중계 서버 (Cloudflare Worker)
   - 앱에서 관심 폴더에 종목을 넣거나 빼면, 이 서버가 GitHub의 config.json을 대신 고칩니다.
   - GitHub 토큰은 이 서버의 비밀 값(GH_TOKEN)에만 한 번 저장되고, 각 기기에는 필요 없습니다.
   - 장원 차트 사이트(k91542184-svg.github.io)에서 온 요청만 받습니다.
   - 장원 차트 PC·휴대폰 관심 폴더·순서·색 표시 연동: /jc/state (GitHub jangwon/state.json 에 보관)
   - 천기누설 StageBox 차트(휴대폰 웹앱·PC 프로그램)의 관심 종목·설정 연동: /cg/state (GitHub cheongi/state.json 에 보관) */
const OWNER = 'k91542184-svg', REPO = 'jangwon-chart';
const ALLOW = ['https://k91542184-svg.github.io', 'app://chart'];  /* app://chart = 천기누설 PC 프로그램 */
const CG_FILE = 'cheongi/state.json';
const JC_FILE = 'jangwon/state.json';  /* 장원 차트 PC·휴대폰 연동 */
const SYM = /^[A-Z0-9][A-Z0-9.\-]{0,11}$/;
const FILE = /^data\/(meta\.json|(daily|m30)\/[A-Z0-9.\-]{1,12}\.json)$/;
const MAX_SYMS = 500, MAX_FOLDERS = 40;

const dec = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, '')), c => c.charCodeAt(0)));
const enc = s => { let b = ''; new TextEncoder().encode(s).forEach(x => { b += String.fromCharCode(x); }); return btoa(b); };

function gh(env, path, opt = {}){
  return fetch(`https://api.github.com/repos/${OWNER}/${REPO}${path}`, {
    method: opt.method || 'GET', body: opt.body,
    headers: {
      'Authorization': `Bearer ${env.GH_TOKEN}`, 'Accept': opt.accept || 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'jangwon-chart-relay',
      ...(opt.body ? {'Content-Type': 'application/json'} : {})
    }
  });
}

export default {
  async fetch(req, env){
    const origin = req.headers.get('Origin') || '';
    const h = {
      'Access-Control-Allow-Origin': ALLOW.includes(origin) ? origin : ALLOW[0],
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Vary': 'Origin'
    };
    const json = (o, s = 200) => new Response(JSON.stringify(o), {status: s, headers: {...h, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'}});
    if (req.method === 'OPTIONS') return new Response(null, {headers: h});
    const url = new URL(req.url);
    if (url.pathname === '/ping') return json({ok: true, token: !!env.GH_TOKEN});
    if (origin && !ALLOW.includes(origin)) return json({error: '허용되지 않은 사이트입니다'}, 403);
    if (!env.GH_TOKEN) return json({error: '중계 서버에 GitHub 토큰(GH_TOKEN)이 없습니다'}, 500);

    /* 천기누설 차트 연동: 관심 종목·설정 읽기/저장 (나중에 저장한 쪽 기준) */
    if (url.pathname === '/cg/state' && req.method === 'GET'){
      const r = await gh(env, `/contents/${CG_FILE}?ref=main`);
      if (r.status === 404) return json({});
      if (!r.ok) return json({error: `GitHub 읽기 실패 (${r.status})`}, 502);
      const f = await r.json();
      try { return json(JSON.parse(dec(f.content))); } catch(_){ return json({}); }
    }
    if (url.pathname === '/cg/state' && req.method === 'POST'){
      if (!origin) return json({error: '허용되지 않은 요청입니다'}, 403);
      let b; try { b = await req.json(); } catch(_){ return json({error: '잘못된 요청'}, 400); }
      const tk = /^[A-Z0-9.^=\-]{1,15}$/;
      if (!b || !Array.isArray(b.tickers) || typeof b.savedAt !== 'string') return json({error: '잘못된 요청'}, 400);
      const st = {
        tickers: [...new Set(b.tickers.map(x => String(x || '').trim().toUpperCase()).filter(x => tk.test(x)))].slice(0, MAX_SYMS),
        settings: b.settings && typeof b.settings === 'object' ? b.settings : {},
        show: b.show && typeof b.show === 'object' ? b.show : {},
        savedAt: b.savedAt.slice(0, 40), from: String(b.from || '').slice(0, 20)
      };
      const body = JSON.stringify(st, null, 1);
      if (body.length > 60000) return json({error: '저장 내용이 너무 큽니다'}, 400);
      for (let attempt = 0; attempt < 3; attempt++){
        const r = await gh(env, `/contents/${CG_FILE}?ref=main`);
        let sha;
        if (r.ok){
          const f = await r.json(); sha = f.sha;
          try { const cur = JSON.parse(dec(f.content)); if (cur.savedAt && cur.savedAt > st.savedAt) return json({ok: false, newer: cur}); } catch(_){}
        } else if (r.status !== 404) return json({error: `GitHub 읽기 실패 (${r.status})`}, 502);
        const p = await gh(env, `/contents/${CG_FILE}`, {method: 'PUT', body: JSON.stringify({message: `천기누설 차트 연동 (${st.from || '기기'}) ${st.tickers.length}종목`, content: enc(body + '\n'), ...(sha ? {sha} : {})})});
        if (p.ok) return json({ok: true, savedAt: st.savedAt});
        if (p.status !== 409 && p.status !== 422) return json({error: `GitHub 저장 실패 (${p.status === 401 ? '토큰 만료 또는 오류' : p.status})`}, 502);
      }
      return json({error: '잠시 뒤 다시 시도해 주세요'}, 503);
    }

    /* 장원 차트 PC·휴대폰 연동: 관심 폴더(순서)·티커 글자색·색 슬롯·관심 색 점 (나중에 저장한 쪽 기준) */
    if (url.pathname === '/jc/state' && req.method === 'GET'){
      const r = await gh(env, `/contents/${JC_FILE}?ref=main`);
      if (r.status === 404) return json({});
      if (!r.ok) return json({error: `GitHub 읽기 실패 (${r.status})`}, 502);
      const f = await r.json();
      try { return json(JSON.parse(dec(f.content))); } catch(_){ return json({}); }
    }
    if (url.pathname === '/jc/state' && req.method === 'POST'){
      if (!origin) return json({error: '허용되지 않은 요청입니다'}, 403);
      let b; try { b = await req.json(); } catch(_){ return json({error: '잘못된 요청'}, 400); }
      if (!b || !Array.isArray(b.folders) || typeof b.savedAt !== 'string') return json({error: '잘못된 요청'}, 400);
      const HEX = /^#[0-9a-fA-F]{6}$/, SLOT = /^(cyan|green|blue|orange|yellow)$/, SK = /^[A-Z0-9][A-Z0-9.\-]{0,15}$/;
      const obj = o => o && typeof o === 'object' && !Array.isArray(o) ? o : {};
      const map = (o, ok) => Object.fromEntries(Object.entries(obj(o)).filter(([k, v]) => SK.test(k) && ok(v)).slice(0, 1000));
      const folders = b.folders.slice(0, MAX_FOLDERS).map(f => ({
        name: String((f || {}).name || '').trim().slice(0, 40),
        syms: [...new Set((Array.isArray((f || {}).syms) ? f.syms : []).map(x => String(x || '').trim().toUpperCase()).filter(x => SK.test(x)))].slice(0, MAX_SYMS)
      })).filter(f => f.name);
      if (!folders.length) return json({error: '폴더가 비어 있습니다'}, 400);
      const st = {
        folders,
        symColors: map(b.symColors, v => HEX.test(v) || SLOT.test(v)),
        palette: Object.fromEntries(Object.entries(obj(b.palette)).filter(([k, v]) => SLOT.test(k) && HEX.test(v))),
        myColors: (Array.isArray(b.myColors) ? b.myColors : []).filter(c => HEX.test(c)).slice(0, 5),
        symMarks: map(b.symMarks, v => HEX.test(v)),
        savedAt: b.savedAt.slice(0, 40), from: String(b.from || '').slice(0, 20)
      };
      const body = JSON.stringify(st, null, 1);
      if (body.length > 200000) return json({error: '저장 내용이 너무 큽니다'}, 400);
      const n = new Set(folders.flatMap(f => f.syms).filter(x => !x.startsWith('DEMO'))).size;
      for (let attempt = 0; attempt < 3; attempt++){
        const r = await gh(env, `/contents/${JC_FILE}?ref=main`);
        let sha;
        if (r.ok){
          const f = await r.json(); sha = f.sha;
          try { const cur = JSON.parse(dec(f.content)); if (cur.savedAt && cur.savedAt > st.savedAt) return json({ok: false, newer: cur}); } catch(_){}
        } else if (r.status !== 404) return json({error: `GitHub 읽기 실패 (${r.status})`}, 502);
        const p = await gh(env, `/contents/${JC_FILE}`, {method: 'PUT', body: JSON.stringify({message: `장원 차트 연동 (${st.from || '기기'}) ${n}종목`, content: enc(body + '\n'), ...(sha ? {sha} : {})})});
        if (p.ok) return json({ok: true, savedAt: st.savedAt});
        if (p.status !== 409 && p.status !== 422) return json({error: `GitHub 저장 실패 (${p.status === 401 ? '토큰 만료 또는 오류' : p.status})`}, 502);
      }
      return json({error: '잠시 뒤 다시 시도해 주세요'}, 503);
    }

    /* 새 종목 데이터 빨리 읽기 (웹사이트 반영을 기다리지 않음) */
    if (url.pathname === '/file' && req.method === 'GET'){
      const p = url.searchParams.get('path') || '';
      if (!FILE.test(p)) return json({error: '잘못된 경로'}, 400);
      const r = await gh(env, `/contents/${p}?ref=main`, {accept: 'application/vnd.github.raw'});
      return new Response(r.body, {status: r.status, headers: {...h, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'}});
    }

    /* 관심 종목 변경 반영: {add:[[폴더, 티커]...], remove:[[폴더, 티커]...]} */
    if (url.pathname === '/sync' && req.method === 'POST'){
      if (!origin) return json({error: '허용되지 않은 요청입니다'}, 403);
      let b; try { b = await req.json(); } catch(_){ return json({error: '잘못된 요청'}, 400); }
      const clean = a => (Array.isArray(a) ? a : []).slice(0, 300)
        .map(x => [String((x || [])[0] || '').trim().slice(0, 40), String((x || [])[1] || '').trim().toUpperCase()])
        .filter(([n, s]) => n && SYM.test(s));
      const add = clean(b.add), rem = clean(b.remove);
      for (let attempt = 0; attempt < 3; attempt++){
        const r = await gh(env, '/contents/config.json');
        if (!r.ok) return json({error: `GitHub 읽기 실패 (${r.status === 401 ? '토큰 만료 또는 오류' : r.status})`}, 502);
        const f = await r.json(), cfg = JSON.parse(dec(f.content));
        if (!Array.isArray(cfg.folders)) cfg.folders = [];
        const all = () => new Set(cfg.folders.flatMap(x => x.symbols || []));
        const before = all(); let changed = false;
        for (const [n, s] of add){
          let fd = cfg.folders.find(x => x.name === n);
          if (!fd){ if (cfg.folders.length >= MAX_FOLDERS) continue; fd = {name: n, symbols: []}; cfg.folders.push(fd); }
          if (!fd.symbols.includes(s)){ fd.symbols.push(s); changed = true; }
        }
        for (const [n, s] of rem){
          const fd = cfg.folders.find(x => x.name === n);
          if (fd && fd.symbols.includes(s)){ fd.symbols = fd.symbols.filter(x => x !== s); changed = true; }
        }
        if (!changed) return json({ok: true, added: [], removed: []});
        cfg.folders = cfg.folders.filter(x => x.symbols && x.symbols.length);
        const after = all();
        if (after.size > MAX_SYMS) return json({error: `종목이 너무 많습니다 (최대 ${MAX_SYMS}개)`}, 400);
        const added = [...after].filter(s => !before.has(s)), removed = [...before].filter(s => !after.has(s));
        const note = [added.length ? '+' + added.join(', +') : '', removed.length ? '−' + removed.join(', −') : ''].filter(Boolean).join(' ') || '폴더 구성';
        const p = await gh(env, '/contents/config.json', {method: 'PUT', body: JSON.stringify({message: `관심 종목 갱신: ${note}`, content: enc(JSON.stringify(cfg, null, 2) + '\n'), sha: f.sha})});
        if (p.ok) return json({ok: true, added, removed});
        if (p.status !== 409 && p.status !== 422) return json({error: `GitHub 저장 실패 (${p.status === 401 ? '토큰 만료 또는 오류' : p.status})`}, 502);
      }
      return json({error: '잠시 뒤 다시 시도해 주세요'}, 503);
    }
    return json({error: 'not found'}, 404);
  },

  /* 정해진 시각 자동 갱신 (Cloudflare Cron Triggers)
     GitHub 자체 예약 실행은 몇 시간씩 늦는 일이 많아, 이 서버가 제시간에 GitHub 갱신(Update chart data)을 직접 실행시킵니다.
     Cloudflare 설정 → Triggers → Cron Triggers 에 아래 두 줄을 넣으면 됩니다 (시간은 UTC):
       40 21 * * MON-FRI  → 한국시간 화~토 오전 6:40 (미국 장 마감 뒤)
       40 1 * * TUE-SAT   → 한국시간 화~토 오전 10:40 (늦게 정정된 데이터 반영)
     ※ Cloudflare 요일 숫자는 1=일요일이라, 숫자 대신 MON-FRI처럼 영문으로 적어야 합니다.
     기존 토큰 권한(Contents 쓰기)으로 동작하는 repository_dispatch 방식을 씁니다. */
  async scheduled(event, env, ctx){
    if (!env.GH_TOKEN) return;
    ctx.waitUntil(gh(env, '/dispatches', {method: 'POST', body: JSON.stringify({event_type: 'update-data', client_payload: {cron: event.cron || ''}})}));
  }
};
