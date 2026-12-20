/* 장원 차트: 앱에서 관심 폴더에 넣은 종목을 GitHub의 config.json에 자동 등록 */
(() => {
  const J = () => window.JWC;
  if (!J()) return;
  const LSg = (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch(e){ return d; } };
  const LSs = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch(e){} };
  const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const $ = s => document.querySelector(s);
  const hm = location.hostname.match(/^([^.]+)\.github\.io$/i), seg = location.pathname.split('/').filter(Boolean)[0];
  const owner = (window.JWC_GH && window.JWC_GH.owner) || (hm && hm[1]), repo = (window.JWC_GH && window.JWC_GH.repo) || seg;
  const token = () => LSg('jwc2.ghtoken', '');
  /* 자동 등록 중계 서버: 설정돼 있으면 기기마다 토큰 없이 종목이 서버에 등록됨 */
  const RELAY = String(window.JWC_RELAY || '').replace(/\/+$/, '');
  const relayOn = () => !!RELAY;
  const linked = () => relayOn() || !!token();
  const toast = t => J().toast(t);
  const b64dec = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, '')), c => c.charCodeAt(0)));
  const b64enc = s => { let bin = ''; new TextEncoder().encode(s).forEach(x => { bin += String.fromCharCode(x); }); return btoa(bin); };
  async function api(path, opt = {}, tok){
    let r, j = null;
    try {
      r = await fetch(`https://api.github.com/repos/${owner}/${repo}${path}`, {...opt, cache:'no-store', headers:{
        'Accept':'application/vnd.github+json', 'Authorization':`Bearer ${tok || token()}`, 'X-GitHub-Api-Version':'2022-11-28', ...(opt.body ? {'Content-Type':'application/json'} : {})}});
    } catch(_){ throw {status:0, msg:'인터넷 연결을 확인하세요'}; }
    try { j = await r.json(); } catch(_){}
    if (!r.ok) throw {status:r.status, msg:(j && j.message) || ('HTTP ' + r.status)};
    return j;
  }
  /* 저장소 파일을 GitHub API로 바로 읽기: 웹사이트(Pages) 반영을 기다리지 않아 새 종목이 1~2분 안에 보임 */
  async function rawFile(path){
    if (relayOn()){
      const q = await fetch(`${RELAY}/file?path=${encodeURIComponent(path)}`, {cache:'no-store'});
      if (!q.ok) throw {status:q.status, msg:'HTTP ' + q.status};
      return q.json();
    }
    const r = await fetch(`https://api.github.com/repos/${owner}/${repo}/contents/${path}?ref=main`, {cache:'no-store', headers:{
      'Accept':'application/vnd.github.raw', 'Authorization':`Bearer ${token()}`, 'X-GitHub-Api-Version':'2022-11-28'}});
    if (!r.ok) throw {status:r.status, msg:'HTTP ' + r.status};
    return r.json();
  }
  const errText = e => e.status === 401 ? '토큰이 맞지 않거나 만료되었습니다' : e.status === 403 || e.status === 404 ? '토큰에 이 저장소(jangwon-chart)의 Contents 쓰기 권한이 없습니다' : e.msg;

  /* ---------- 앱 폴더 ↔ config.json ---------- */
  const appFolders = () => J().folders.map(f => ({name:f.name, symbols:f.syms.filter(s => !s.startsWith('DEMO'))})).filter(f => f.symbols.length);
  const norm = fs => JSON.stringify((fs || []).map(f => [f.name, [...(f.symbols || [])].map(s => String(s).toUpperCase()).sort()]).sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const allSyms = fs => new Set((fs || []).flatMap(f => (f.symbols || []).map(s => String(s).toUpperCase())));
  const serverSyms = () => new Set(Object.keys(((J().srv || {}).meta || {}).symbols || {}));
  const serverErr = s => (((J().srv || {}).meta || {}).errors || {})[s];
  function missing(){ const have = serverSyms(), out = new Set(); J().folders.forEach(f => f.syms.forEach(s => { if (!s.startsWith('DEMO') && !have.has(s)) out.add(s); })); return [...out]; }
  let lastSig = null, busy = false, timer = 0, poll = 0, again = false;
  /* 중계 서버 방식: 이 기기에서 넣거나 뺀 종목만(지난번과 달라진 것만) 보냄 */
  const SNAPK = 'jwc2.relaySnap';
  const snapOf = () => Object.fromEntries(appFolders().map(f => [f.name, [...f.symbols]]));
  async function relayPush(quiet){
    if (!J().srv.on) return;
    if (busy){ again = true; return; }
    busy = true;
    const cur = snapOf(), prev = LSg(SNAPK, null), add = [], remove = [];
    if (!prev || typeof prev !== 'object'){
      const miss = new Set(missing());
      Object.entries(cur).forEach(([n, ss]) => ss.forEach(s => { if (miss.has(s)) add.push([n, s]); }));
    } else {
      Object.entries(cur).forEach(([n, ss]) => { const p = new Set(prev[n] || []); ss.forEach(s => { if (!p.has(s)) add.push([n, s]); }); });
      Object.entries(prev).forEach(([n, ss]) => { const c = new Set(cur[n] || []); (ss || []).forEach(s => { if (!c.has(s)) remove.push([n, s]); }); });
    }
    if (!add.length && !remove.length){ LSs(SNAPK, cur); lastSig = norm(appFolders()); busy = false; setState(); return; }
    setState('서버에 등록 중…');
    try {
      let r, j = {};
      try { r = await fetch(`${RELAY}/sync`, {method:'POST', cache:'no-store', headers:{'Content-Type':'application/json'}, body:JSON.stringify({add, remove})}); }
      catch(_){ throw {msg:'인터넷 연결을 확인하세요'}; }
      try { j = await r.json(); } catch(_){}
      if (!r.ok) throw {msg:j.error || ('HTTP ' + r.status)};
      LSs(SNAPK, cur); lastSig = norm(appFolders());
      const a = j.added || [], d = j.removed || [];
      if (a.length) toast(`${a.join(', ')} 서버에 등록했습니다. 보통 1~2분 안에 차트가 자동으로 나타납니다.`);
      else if (!quiet && d.length) toast(`서버 목록에서 ${d.join(', ')}을(를) 뺐습니다.`);
      if (missing().filter(s => !serverErr(s)).length) fastPoll();
    } catch(e){ toast(`서버 등록 실패: ${e.msg}`); }
    busy = false; setState(); decorate();
    if (again){ again = false; relayPush(true); }
  }
  async function push(quiet){
    if (relayOn()) return relayPush(quiet);
    if (!owner || !token() || !J().srv.on) return;
    if (busy){ again = true; return; }
    busy = true; setState('서버에 등록 중…');
    try {
      for (let attempt = 0; attempt < 2; attempt++){
        const f = await api('/contents/config.json');
        const cfg = JSON.parse(b64dec(f.content)), mine = appFolders();
        if (norm(cfg.folders) === norm(mine)){ lastSig = norm(mine); break; }
        const before = allSyms(cfg.folders), after = allSyms(mine);
        const add = [...after].filter(s => !before.has(s)), del = [...before].filter(s => !after.has(s));
        const note = [add.length ? '+' + add.join(', +') : '', del.length ? '−' + del.join(', −') : ''].filter(Boolean).join(' ') || '폴더 구성';
        cfg.folders = mine;
        try {
          await api('/contents/config.json', {method:'PUT', body:JSON.stringify({message:`관심 종목 갱신: ${note}`, content:b64enc(JSON.stringify(cfg, null, 2) + '\n'), sha:f.sha})});
        } catch(e){ if ((e.status === 409 || e.status === 422) && attempt === 0) continue; throw e; }
        lastSig = norm(mine); LSs('jwc2.cfgSig', JSON.stringify(mine));
        if (!quiet || add.length) toast(add.length ? `${add.join(', ')} 서버에 등록했습니다. 보통 1~2분 안에 차트가 자동으로 나타납니다.` : `서버 목록을 갱신했습니다 (${note}).`);
        if (add.length) fastPoll();
        break;
      }
    } catch(e){ toast(`서버 등록 실패: ${errText(e)}`); }
    busy = false; setState(); decorate();
    if (again){ again = false; push(true); }
  }
  /* 새로 등록한 종목: 15초마다 저장소를 직접 확인해 데이터가 생기는 즉시 차트에 넣음 (최대 12분) */
  let fastBusy = false;
  async function fastFetch(){
    if (fastBusy || !linked()) return;
    fastBusy = true;
    try {
      const meta = await rawFile('data/meta.json');
      if (meta && meta.symbols){
        const before = missing(), cur = J().srv.meta || {};
        if (!cur.updated || !meta.updated || meta.updated >= cur.updated) J().srv.meta = meta;
        const ready = before.filter(s => meta.symbols[s]), changed = new Set();
        for (const s of ready){
          for (const k of ['d', 'm']){
            const ver = meta.symbols[s][k]; if (!ver) continue;
            try { if (await J().srvIngest(s, k, await rawFile(`data/${k === 'd' ? 'daily' : 'm30'}/${encodeURIComponent(s)}.json`), ver)) changed.add(s); } catch(_){}
          }
        }
        if (changed.size) J().srvAfter(changed, 0, `${[...changed].join(', ')} 데이터가 들어왔습니다.`);
      }
    } catch(_){}
    fastBusy = false;
  }
  function fastPoll(){
    clearInterval(poll); let n = 0;
    const tick = async () => {
      n++; await fastFetch(); decorate();
      if (!missing().filter(s => !serverErr(s)).length || n > 48){ clearInterval(poll); poll = 0; decorate(); if (n > 48) J().srvSync(false); }
    };
    poll = setInterval(tick, 15000);
  }
  setInterval(() => {
    if (!owner || !linked() || !J().srv.on) return;
    const sig = norm(appFolders());
    if (lastSig === null) return;
    if (sig !== lastSig){ lastSig = sig; clearTimeout(timer); timer = setTimeout(() => push(false), 2000); }
  }, 1200);

  /* ---------- 여러 종목 한 번에 추가 ---------- */
  function addMany(raw, folder){
    const f = folder || J().curFolder();
    const list = String(raw).toUpperCase().split(/[\s,;/]+/).map(s => s.trim()).filter(Boolean);
    const bad = list.filter(s => !J().validSym(s)), ok = list.filter(s => J().validSym(s));
    const added = ok.filter(s => !f.syms.includes(s));
    added.forEach(s => f.syms.push(s));
    if (added.length){ J().saveFolders(); J().renderFolders(); J().renderList(); J().renderQuote(); }
    const parts = [];
    if (added.length) parts.push(`‘${f.name}’에 ${added.join(', ')} 추가`);
    if (ok.length > added.length) parts.push(`${ok.filter(s => !added.includes(s)).join(', ')}은(는) 이미 있음`);
    if (bad.length) parts.push(`${bad.join(', ')}은(는) 코드 형식이 아님`);
    if (added.length && !linked() && J().srv.on) parts.push('자동으로 데이터를 받으려면 ‘GitHub 연결’을 한 번 해 두세요');
    if (parts.length) toast(parts.join('. ') + '.');
    if (added.length && !linked() && J().srv.on && !LSg('jwc2.ghHinted', false)){ LSs('jwc2.ghHinted', true); setTimeout(() => openConnect(), 600); }
    return added;
  }
  const inp = $('#addSym'), btn = $('#addBtn');
  if (inp && btn){
    inp.placeholder = '종목 추가 (예: AAPL, MSFT)'; inp.maxLength = 200;
    const go = e => { e.preventDefault(); e.stopImmediatePropagation(); if (inp.value.trim()){ addMany(inp.value); inp.value = ''; } };
    btn.addEventListener('click', go, true);
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') go(e); }, true);
  }

  /* ---------- 연결 화면 ---------- */
  const panel = $('#srvPanel');
  const sec = document.createElement('div');
  sec.innerHTML = `<div class="qh" style="margin-top:14px">GitHub 연결: 앱에서 종목을 넣으면 서버에 자동 등록</div>
    <p id="ghState" style="margin:2px 0 6px"></p>
    <div class="srow" id="ghForm"><input id="ghTok" type="password" autocomplete="off" placeholder="github_pat_ 로 시작하는 토큰" style="flex:1;min-width:180px;height:30px;border:1px solid var(--line);border-radius:6px;background:var(--panel2);padding:0 8px"><button class="btn primary" id="ghConnect">연결</button></div>
    <div class="srow" id="ghOn" hidden><button class="btn" id="ghSyncNow">지금 서버와 맞추기</button><button class="btn" id="ghOff">연결 해제</button></div>
    <details id="ghHow"><summary>토큰 만드는 법 (처음 한 번, 3분)</summary>
      <ol style="margin:6px 0;padding-left:20px;line-height:1.7;font-size:12.5px">
        <li><a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">GitHub 토큰 만들기 화면</a>을 엽니다.</li>
        <li><b>Token name</b>: 장원 차트, <b>Expiration</b>: 1년(366 days) 등 원하는 기간</li>
        <li><b>Repository access</b>: <b>Only select repositories</b> → <b>${esc(repo || 'jangwon-chart')}</b> 선택</li>
        <li><b>Permissions</b> → Repository permissions → <b>Contents</b>를 <b>Read and write</b>로</li>
        <li>맨 아래 <b>Generate token</b> → 나온 토큰을 복사해 위 칸에 붙여넣고 <b>연결</b></li>
      </ol>
      <p style="font-size:12px">이 토큰은 이 저장소의 파일만 고칠 수 있고, 이 브라우저에만 저장됩니다. 다른 기기에서도 쓰려면 같은 토큰을 그 기기에서 한 번 넣으면 됩니다.</p>
    </details>`;
  if (panel) panel.insertBefore(sec, panel.querySelector('.qh'));
  function setState(busyText){
    const st = $('#ghState'); if (!st) return;
    const on = !!token();
    $('#ghForm').hidden = on || relayOn(); $('#ghOn').hidden = !on && !relayOn(); $('#ghHow').hidden = relayOn(); $('#ghHow').open = !on && $('#ghHow').open;
    if (relayOn() && $('#ghOff')) $('#ghOff').hidden = true;
    const miss = missing();
    st.innerHTML = busyText ? esc(busyText) : relayOn()
      ? `자동 등록 서버에 연결되어 있습니다 (토큰 필요 없음). 관심 폴더에 종목을 넣거나 빼면 서버 목록이 자동으로 따라갑니다.${miss.length ? ` 데이터 기다리는 종목: <b>${miss.map(esc).join(', ')}</b>` : ''}`
      : on
      ? `연결됨 (${esc(owner)}/${esc(repo)}). 관심 폴더에 종목을 넣거나 빼면 서버 목록이 자동으로 따라갑니다.${miss.length ? ` 데이터 기다리는 종목: <b>${miss.map(esc).join(', ')}</b>` : ''}`
      : '연결되어 있지 않습니다. 연결해 두면 앱에서 종목을 넣기만 하면 됩니다.';
  }
  function openConnect(){ J().openApi(); setTimeout(() => { setState(); const h = $('#ghHow'); if (h && !token()) h.open = true; const t = $('#ghTok'); if (t && !token()) t.focus(); sec.scrollIntoView({block:'nearest'}); }, 50); }
  $('#ghConnect') && $('#ghConnect').addEventListener('click', async () => {
    const t = $('#ghTok').value.trim(); if (!t){ toast('토큰을 붙여넣어 주세요.'); return; }
    setState('연결 확인 중…');
    try {
      const r = await api('', {}, t);
      if (!r.permissions || !r.permissions.push) throw {status:403};
      LSs('jwc2.ghtoken', t); $('#ghTok').value = ''; lastSig = null;
      toast('GitHub에 연결했습니다. 이제 앱에서 종목을 넣기만 하면 됩니다.');
      await push(true);
    } catch(e){ toast(`연결 실패: ${errText(e)}`); }
    setState();
  });
  $('#ghOff') && $('#ghOff').addEventListener('click', () => { LSs('jwc2.ghtoken', ''); lastSig = null; setState(); toast('연결을 해제했습니다. 토큰은 이 브라우저에서 지웠습니다.'); });
  $('#ghSyncNow') && $('#ghSyncNow').addEventListener('click', () => push(false));
  $('#srvBtn') && $('#srvBtn').addEventListener('click', () => setTimeout(setState, 30));

  /* ---------- 목록·빈 화면·검색에 상태와 추가 버튼 ---------- */
  const css = document.createElement('style');
  css.textContent = `.slist li{display:flex;align-items:center;gap:4px}.slist li>button[data-ss]{flex:1}.sadd{flex:none;height:30px;border:1px solid var(--line);border-radius:6px;background:var(--panel);color:var(--accent);font-size:12px;padding:0 8px}.wc.reg{color:var(--accent)!important}.wc.bad{color:#d33d43!important}#ghWarn{margin:6px 8px;padding:9px 10px;border:1px solid #f0b429;background:var(--warn-bg);color:var(--ink);border-radius:8px;font-size:12px;line-height:1.5;display:flex;flex-direction:column;gap:4px}#ghWarn[hidden]{display:none}#ghWarn b{color:var(--warn)}#ghWarn .btn{align-self:flex-start;height:28px;margin-top:2px}#list .wc.none{cursor:pointer}`;
  document.head.appendChild(css);
  let decorating = false;
  function decorate(){
    if (decorating || !J().srv.on) return; decorating = true;
    const pending = new Set(missing());
    document.querySelectorAll('#list li[data-li]').forEach(li => {
      const s = li.dataset.li, wc = li.querySelector('.wc.none'); if (!wc || !pending.has(s)) return;
      const e = serverErr(s), text = e ? '코드 확인 필요' : linked() ? '받는 중…' : '서버 미등록';
      if (wc.textContent !== text){ wc.textContent = text; wc.classList.toggle('bad', !!e); wc.classList.toggle('reg', !e && linked()); wc.title = e || (linked() ? '서버가 데이터를 받는 중입니다 (보통 1~2분)' : '눌러서 GitHub 연결: 연결하면 자동으로 등록됩니다'); }
    });
    const warn = $('#ghWarn');
    if (warn){
      const miss = [...pending].filter(s => !serverErr(s));
      const show = !linked() && miss.length > 0;
      const html = show ? `<b>새 종목 ${miss.length}개가 서버에 등록되지 않았습니다</b><span>${miss.map(esc).join(', ')}. 이 브라우저에 GitHub 연결이 없어 자동 등록이 멈춰 있습니다.</span><button class="btn primary" data-gh="conn">GitHub 연결하기</button>` : '';
      if (warn.dataset.h !== html){ warn.innerHTML = html; warn.dataset.h = html; }
      warn.hidden = !show;
    }
    const em = $('#empty');
    if (em && !em.hidden && !em.querySelector('[data-gh]')){
      const s = (J().sym || '').toUpperCase(), inFolder = J().folders.some(f => f.syms.includes(s));
      if (s && !serverSyms().has(s) && !s.startsWith('DEMO')){
        const acts = em.querySelector('.acts'), p = em.querySelector('p');
        if (p) p.textContent = serverErr(s) ? `서버가 ${s} 데이터를 받지 못했습니다: ${serverErr(s)}` : inFolder ? (linked() ? '서버에 등록했습니다. 보통 1~2분 안에 자동으로 나타납니다.' : '‘GitHub 연결’을 해 두면 관심 폴더에 넣은 종목이 자동으로 등록됩니다.') : '관심 폴더에 넣으면 서버에 등록되고 1~2분 뒤 차트가 나타납니다.';
        if (acts){
          acts.innerHTML = (inFolder ? '' : `<button class="btn primary" data-gh="add">‘${esc(J().curFolder().name)}’에 추가</button>`) + (linked() ? '' : `<button class="btn" data-gh="conn">GitHub 연결</button>`) || `<span data-gh="x"></span>`;
        }
      }
    }
    decorating = false;
  }
  $('#ghWarn') && $('#ghWarn').addEventListener('click', e => { if (e.target.closest('[data-gh="conn"]')) openConnect(); });
  $('#list') && $('#list').addEventListener('click', e => {
    const wc = e.target.closest('.wc.none'); if (!wc || linked() || !J().srv.on) return;
    const li = wc.closest('li[data-li]'); if (!li || !missing().includes(li.dataset.li)) return;
    e.preventDefault(); e.stopPropagation(); openConnect();
  }, true);
  $('#empty') && $('#empty').addEventListener('click', e => {
    const b = e.target.closest('[data-gh]'); if (!b) return;
    if (b.dataset.gh === 'add'){ addMany(J().sym); $('#empty').innerHTML = ''; $('#empty').dataset.h = ''; }
    else if (b.dataset.gh === 'conn') openConnect();
  });
  const sl = $('#searchList');
  function decorateSearch(){
    if (!sl) return;
    const f = J().curFolder();
    sl.querySelectorAll('li').forEach(li => {
      const b = li.querySelector('button[data-ss]'); if (!b || li.querySelector('.sadd')) return;
      const s = b.dataset.ss; if (f.syms.includes(s)) return;
      const a = document.createElement('button'); a.className = 'sadd'; a.textContent = '＋ 추가'; a.title = `‘${f.name}’에 추가`;
      a.addEventListener('click', ev => { ev.stopPropagation(); addMany(s); a.remove(); });
      li.appendChild(a);
    });
  }
  new MutationObserver(() => decorate()).observe($('#list'), {childList:true});
  new MutationObserver(() => setTimeout(decorate, 0)).observe($('#empty'), {childList:true, attributes:true, attributeFilter:['hidden']});
  if (sl) new MutationObserver(decorateSearch).observe(sl, {childList:true});

  /* 빠르게 입력해도 검색창이 글자를 놓치지 않도록: 검색창이 열려 있는데 초점이 다른 곳이면 바로 옮김 */
  document.addEventListener('keydown', e => {
    const ov = $('#searchOv'), si = $('#searchIn');
    if (!ov || !si || !ov.classList.contains('open') || document.activeElement === si) return;
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey){ si.focus(); const n = si.value.length; si.setSelectionRange(n, n); }
  }, true);

  /* 시작: 서버 모드가 켜지면 한 번 맞춰 보고 감시 시작 */
  const start = setInterval(() => {
    if (!J().srv.on) return;
    clearInterval(start); setState(); decorate();
    if (linked() && owner){ lastSig = norm(appFolders()); push(true).then(() => { if (missing().filter(s => !serverErr(s)).length && !poll) fastPoll(); }); }
    else lastSig = norm(appFolders());
  }, 500);
  setTimeout(() => clearInterval(start), 30000);
})();

/* 장원 차트 PC·휴대폰 연동: 관심 폴더(추가·삭제·순서)·티커 글자색·관심 색 점을 중계 서버로 맞춤.
   어느 기기에서 바꾸든 서버 파일(jangwon/state.json)에 저장하고, 다른 기기는 열 때·화면으로 돌아올 때·1분마다 읽어 맞춤.
   두 기기에서 따로 바꾼 경우 나중에 바꾼 쪽 기준. */
(() => {
  const J = () => window.JWC;
  const RELAY = String(window.JWC_RELAY || '').replace(/\/+$/, '');
  if (!J() || !J().syncGet || !RELAY) return;
  const LSg = (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch(e){ return d; } };
  const LSs = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch(e){} };
  const ua = navigator.userAgent;
  const FROM = /Electron/i.test(ua) ? 'PC' : /Android|iPhone|iPad|Mobile/i.test(ua) ? '휴대폰' : 'PC 브라우저';
  const norm = st => JSON.stringify({
    folders:(st.folders || []).map(f => ({name:f.name, syms:f.syms || []})),
    symColors:st.symColors || {}, palette:st.palette || {}, myColors:st.myColors || [], symMarks:st.symMarks || {}});
  const now = () => new Date().toISOString();
  const toast = t => J().toast(t);
  let lastSig = null, busy = false, timer = 0, again = false, failShown = false;
  /* 다른 기기 목록을 받아 적용한 뒤, 기존 자동 등록(config.json)이 같은 변경을 다시 보내지 않도록 기준을 맞춤 */
  function fixSnap(){
    const snap = {};
    J().folders.forEach(f => { const ss = f.syms.filter(s => !s.startsWith('DEMO')); if (ss.length) snap[f.name] = ss; });
    LSs('jwc2.relaySnap', snap);
  }
  function adopt(st, at){
    if (!J().syncApply(st)) return false;
    lastSig = norm(J().syncGet()); LSs('jwc2.syncAt', at || st.savedAt); LSs('jwc2.syncDirty', false); fixSnap();
    return true;
  }
  async function getRemote(){
    const r = await fetch(`${RELAY}/jc/state`, {cache:'no-store'});
    if (!r.ok) throw 0;
    return r.json();
  }
  async function push(){
    if (busy){ again = true; return; }
    busy = true;
    try {
      const st = J().syncGet(), at = LSg('jwc2.syncAt', '') || now();
      let r, j = {};
      try { r = await fetch(`${RELAY}/jc/state`, {method:'POST', cache:'no-store', headers:{'Content-Type':'application/json'}, body:JSON.stringify({...st, savedAt:at, from:FROM})}); }
      catch(_){ throw '인터넷 연결을 확인하세요'; }
      try { j = await r.json(); } catch(_){}
      if (!r.ok) throw j.error || ('HTTP ' + r.status);
      if (j.newer){ if (adopt(j.newer)) toast('다른 기기에서 더 나중에 바꾼 관심 목록이 있어 그쪽으로 맞췄습니다.'); }
      else { LSs('jwc2.syncAt', at); LSs('jwc2.syncDirty', false); }
      failShown = false;
    } catch(e){ if (!failShown){ failShown = true; toast(`PC·휴대폰 연동 저장 실패: ${e}. 연결되면 다시 저장합니다.`); } }
    busy = false;
    if (again){ again = false; push(); }
  }
  async function pull(){
    if (busy) return;
    let rem;
    try { rem = await getRemote(); } catch(_){ return; }
    if (busy) return;
    const la = LSg('jwc2.syncAt', '');
    /* 서버에 아직 연동 파일이 없음: 이 기기 목록을 처음 기준으로 올림 */
    if (!rem || !Array.isArray(rem.folders) || !rem.folders.length){
      if (!la) LSs('jwc2.syncAt', now());
      LSs('jwc2.syncDirty', true); lastSig = norm(J().syncGet());
      return push();
    }
    /* 이 기기가 처음 연동: 서버 목록(폴더·순서)을 따르고, 색 표시는 이 기기 것도 합침 */
    if (!la){
      const mine = J().syncGet();
      const merged = {...rem,
        symColors:{...mine.symColors, ...rem.symColors}, symMarks:{...mine.symMarks, ...rem.symMarks},
        palette:{...mine.palette, ...rem.palette}, myColors:(rem.myColors && rem.myColors.length) ? rem.myColors : mine.myColors};
      if (adopt(merged, rem.savedAt)){
        toast(`PC·휴대폰 연동을 시작했습니다. 관심 목록을 다른 기기(${rem.from || '서버'})와 맞췄습니다.`);
        if (norm(merged) !== norm(rem)){ LSs('jwc2.syncAt', now()); LSs('jwc2.syncDirty', true); push(); }
      }
      return;
    }
    if (rem.savedAt > la){
      if (norm(rem) !== norm(J().syncGet())){ if (adopt(rem)) toast(`다른 기기(${rem.from || '서버'})에서 바꾼 관심 목록을 반영했습니다.`); }
      else { LSs('jwc2.syncAt', rem.savedAt); LSs('jwc2.syncDirty', false); }
    } else if (LSg('jwc2.syncDirty', false)) push();
  }
  /* 이 기기에서 바뀐 것 감시 → 1.5초 뒤 저장 */
  setInterval(() => {
    if (lastSig === null || busy) return;
    const sig = norm(J().syncGet());
    if (sig === lastSig) return;
    lastSig = sig; LSs('jwc2.syncAt', now()); LSs('jwc2.syncDirty', true);
    clearTimeout(timer); timer = setTimeout(push, 1500);
  }, 1000);
  const start = setInterval(async () => {
    if (!J().srv || !J().srv.on) return;
    clearInterval(start);
    await pull();
    if (lastSig === null) lastSig = norm(J().syncGet());
    document.addEventListener('visibilitychange', () => { if (!document.hidden) pull(); });
    window.addEventListener('focus', () => pull());
    window.addEventListener('online', () => pull());
    setInterval(() => { if (!document.hidden) pull(); }, 60000);
  }, 500);
  setTimeout(() => clearInterval(start), 30000);
})();
