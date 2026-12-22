/* App Treinos — PWA simples, sem cadastro.
   Dados: data/exercicios.json (biblioteca) e data/treinos.json (treinos por pessoa).
   Registro de séries e cargas fica no próprio aparelho (localStorage). */

const $ = (s, el = document) => el.querySelector(s);
const app = $('#app');
const DB = { exercicios: {}, usuarios: [] };

const store = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sem armazenamento */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* idem */ } },
};

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hoje = () => new Date().toLocaleDateString('sv-SE'); // AAAA-MM-DD no fuso local
const dataBR = iso => iso ? iso.split('-').reverse().join('/') : '';
const usuario = id => DB.usuarios.find(u => u.id === id);
const exercicio = id => DB.exercicios[id] || { nome: id, grupo: '', video: '', dicas: [] };

async function carregar() {
  const pegar = url => fetch(url, { cache: 'no-cache' }).then(r => { if (!r.ok) throw new Error(url); return r.json(); });
  const [ex, tr] = await Promise.all([pegar('data/exercicios.json'), pegar('data/treinos.json')]);
  DB.exercicios = ex;
  DB.usuarios = tr.usuarios || [];
}

/* ---------- Navegação ---------- */
function ir(caminho, substituir = false) {
  const url = '#/' + caminho;
  if (substituir) { history.replaceState(null, '', url); rota(); } else { location.hash = url; }
}

function rota() {
  pararWakeLock();
  const p = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  if (p[0] === 'p' && p[1]) {
    const u = usuario(p[1]);
    if (!u) return ir('', true);
    store.set('ultimoUsuario', u.id);
    if (p[2] === 't' && p[3]) telaTreino(u, p[3]); else telaUsuario(u);
    puxarTela();
    return;
  }
  const ultimo = store.get('ultimoUsuario');
  if (ultimo && usuario(ultimo)) return ir('p/' + ultimo, true);
  telaInicio();
}

/* ---------- Sincronização (Supabase) ----------
   O aparelho continua sendo a fonte imediata: tudo é salvo localmente na hora
   e entra numa fila que é enviada ao banco quando há internet. Ao abrir uma tela,
   o app busca o que foi registrado em outros aparelhos e mescla. */
const CFG = window.TREINO_CONFIG || {};
const NUVEM = !!(CFG.supabaseUrl && CFG.supabaseAnonKey);
const sync = { estado: NUVEM ? 'ok' : 'local', enviando: false, puxado: {} };

async function api(caminho, { method = 'GET', body, prefer } = {}) {
  const r = await fetch(`${CFG.supabaseUrl.replace(/\/+$/, '')}/rest/v1/${caminho}`, {
    method,
    headers: { apikey: CFG.supabaseAnonKey, 'Content-Type': 'application/json', ...(prefer ? { Prefer: prefer } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) throw Object.assign(new Error(`${r.status} ${(await r.text()).slice(0, 200)}`), { status: r.status });
  const tipo = r.headers.get('content-type') || '';
  return r.status === 204 || !tipo.includes('json') ? null : r.json();
}

const ids = store.get('nuvem:ids', { alunos: {}, sessoes: {} });
const salvarIds = () => store.set('nuvem:ids', ids);

async function alunoId(slug) {
  if (ids.alunos[slug]) return ids.alunos[slug];
  const r = await api(`alunos?select=id,academias!inner(slug)&slug=eq.${encodeURIComponent(slug)}&academias.slug=eq.${encodeURIComponent(CFG.academia || 'casa')}`);
  if (!r?.length) throw new Error(`Aluno "${slug}" não cadastrado no banco`);
  ids.alunos[slug] = r[0].id; salvarIds();
  return r[0].id;
}

async function sessaoId(u, t, d) {
  const k = `${u}:${t}:${d}`;
  if (ids.sessoes[k]) return ids.sessoes[k];
  const r = await api('sessoes?on_conflict=aluno_id,treino,data&select=id', {
    method: 'POST', body: { aluno_id: await alunoId(u), treino: t, data: d },
    prefer: 'resolution=merge-duplicates,return=representation',
  });
  ids.sessoes[k] = r[0].id; salvarIds();
  return r[0].id;
}

async function executar(op) {
  if (op.tipo === 'serie') {
    await api('series?on_conflict=sessao_id,ordem,serie', {
      method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal',
      body: { sessao_id: await sessaoId(op.u, op.t, op.d), ordem: op.ordem, serie: op.serie, exercicio: op.ex,
              feita: op.feita, carga: op.carga === '' || op.carga == null ? null : +op.carga, registrado_em: new Date(op.em).toISOString() },
    });
  } else if (op.tipo === 'carga') {
    await api('cargas?on_conflict=aluno_id,exercicio', {
      method: 'POST', prefer: 'resolution=merge-duplicates,return=minimal',
      body: { aluno_id: await alunoId(op.u), exercicio: op.ex, carga: op.carga === '' ? null : +op.carga, atualizado_em: new Date(op.em).toISOString() },
    });
  } else if (op.tipo === 'concluir') {
    const id = await sessaoId(op.u, op.t, op.d);
    await api(`sessoes?id=eq.${id}`, { method: 'PATCH', body: { concluida_em: new Date(op.em).toISOString() }, prefer: 'return=minimal' });
  }
}

function enfileirar(op) {
  if (!NUVEM) return;
  const fila = store.get('nuvem:fila', []);
  fila.push({ ...op, em: op.em || Date.now() });
  store.set('nuvem:fila', fila);
  enviarFila();
}

async function enviarFila() {
  if (!NUVEM || sync.enviando) return;
  sync.enviando = true;
  try {
    for (;;) {
      const fila = store.get('nuvem:fila', []);
      if (!fila.length) { sync.estado = 'ok'; break; }
      if (!navigator.onLine) { sync.estado = 'offline'; break; }
      sync.estado = 'salvando'; mostrarSync();
      try {
        await executar(fila[0]);
        store.set('nuvem:fila', store.get('nuvem:fila', []).slice(1));
      } catch (e) {
        console.warn('[sync]', e);
        // erro de dados (4xx) não se resolve tentando de novo: descarta a operação
        if (e.status >= 400 && e.status < 500 && e.status !== 401 && e.status !== 408 && e.status !== 429) {
          store.set('nuvem:fila', store.get('nuvem:fila', []).slice(1));
          continue;
        }
        sync.estado = e.status ? 'erro' : 'offline';
        setTimeout(enviarFila, 15000);
        break;
      }
    }
  } finally { sync.enviando = false; mostrarSync(); }
}

const pendente = filtro => store.get('nuvem:fila', []).some(filtro);

/* Busca histórico e cargas da pessoa; devolve true se algo mudou. */
async function puxarUsuario(u) {
  if (!NUVEM || !navigator.onLine) return false;
  const k = 'u:' + u.id;
  if (Date.now() - (sync.puxado[k] || 0) < 20000) return false;
  sync.puxado[k] = Date.now();
  try {
    const id = await alunoId(u.id);
    const [sess, cargas] = await Promise.all([
      api(`sessoes?aluno_id=eq.${id}&concluida_em=not.is.null&select=data,treino&order=data.asc&limit=1000`),
      api(`cargas?aluno_id=eq.${id}&select=exercicio,carga`),
    ]);
    const antes = JSON.stringify([historico(u), cargas.map(c => store.get(`carga:${u.id}:${c.exercicio}`, ''))]);
    const h = historico(u);
    for (const s of sess) {
      if (!h.some(x => x.d === s.data && x.t === s.treino)) h.push({ d: s.data, t: s.treino });
      if ((store.get(`ultimo:${u.id}:${s.treino}`) || '') < s.data) store.set(`ultimo:${u.id}:${s.treino}`, s.data);
    }
    h.sort((a, b) => a.d.localeCompare(b.d));
    store.set(`hist:${u.id}`, h.slice(-200));
    for (const c of cargas) {
      if (!pendente(o => o.tipo === 'carga' && o.u === u.id && o.ex === c.exercicio))
        store.set(`carga:${u.id}:${c.exercicio}`, c.carga == null ? '' : String(+c.carga));
    }
    if (sync.estado === 'erro') sync.estado = 'ok';
    mostrarSync();
    return antes !== JSON.stringify([historico(u), cargas.map(c => store.get(`carga:${u.id}:${c.exercicio}`, ''))]);
  } catch (e) { console.warn('[sync]', e); sync.estado = e.status ? 'erro' : 'offline'; mostrarSync(); return false; }
}

/* Busca as séries de hoje deste treino feitas em outro aparelho. */
async function puxarTreino(u, t) {
  if (!NUVEM || !navigator.onLine) return false;
  const k = `t:${u.id}:${t.id}`;
  if (Date.now() - (sync.puxado[k] || 0) < 10000) return false;
  sync.puxado[k] = Date.now();
  try {
    const mudouU = await puxarUsuario(u);
    const id = await alunoId(u.id);
    const r = await api(`sessoes?aluno_id=eq.${id}&treino=eq.${encodeURIComponent(t.id)}&data=eq.${hoje()}&select=id,series(ordem,serie,feita)`);
    if (!r.length) return mudouU;
    ids.sessoes[`${u.id}:${t.id}:${hoje()}`] = r[0].id; salvarIds();
    const chave = `feito:${u.id}:${t.id}:${hoje()}`;
    const feito = store.get(chave, {});
    const antes = JSON.stringify(feito);
    for (const s of r[0].series) {
      if (pendente(o => o.tipo === 'serie' && o.u === u.id && o.t === t.id && o.d === hoje() && o.ordem === s.ordem && o.serie === s.serie)) continue;
      feito[s.ordem] = feito[s.ordem] || [];
      feito[s.ordem][s.serie - 1] = s.feita;
    }
    store.set(chave, feito);
    return mudouU || antes !== JSON.stringify(feito);
  } catch (e) { console.warn('[sync]', e); sync.estado = e.status ? 'erro' : 'offline'; mostrarSync(); return false; }
}

/* Primeira conexão: envia o que já estava registrado só neste aparelho. */
function migrarLocal() {
  if (!NUVEM || store.get('nuvem:migrado')) return;
  for (const u of DB.usuarios) {
    for (const t of u.treinos) {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        const m = k && k.match(new RegExp(`^feito:${u.id}:${t.id}:(\\d{4}-\\d{2}-\\d{2})$`));
        if (!m) continue;
        const feito = store.get(k, {});
        Object.entries(feito).forEach(([ordem, arr]) => (arr || []).forEach((v, s) => {
          if (v && t.exercicios[+ordem]) enfileirar({ tipo: 'serie', u: u.id, t: t.id, d: m[1], ordem: +ordem, serie: s + 1, ex: t.exercicios[+ordem].ex, feita: true, carga: store.get(`carga:${u.id}:${t.exercicios[+ordem].ex}`, '') });
        }));
      }
    }
    for (const x of historico(u)) enfileirar({ tipo: 'concluir', u: u.id, t: x.t, d: x.d });
    for (const ex of Object.keys(DB.exercicios)) {
      const c = store.get(`carga:${u.id}:${ex}`, '');
      if (c !== '') enfileirar({ tipo: 'carga', u: u.id, ex, carga: c });
    }
  }
  store.set('nuvem:migrado', true);
}

function mostrarSync() {
  const el = $('#sync');
  if (!el) return;
  const txt = { local: 'Salvo só neste aparelho', ok: 'Sincronizado', salvando: 'Sincronizando…', offline: 'Sem internet · salvo no aparelho', erro: 'Erro ao sincronizar · salvo no aparelho' }[sync.estado];
  el.className = 'sync ' + sync.estado;
  el.textContent = txt;
}

/* Busca dados de outros aparelhos para a tela atual e redesenha só se algo mudou. */
function puxarTela() {
  const hash = location.hash;
  const p = hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  const u = p[0] === 'p' && usuario(p[1]);
  if (!u) return;
  const t = p[2] === 't' && u.treinos.find(x => x.id === p[3]);
  (t ? puxarTreino(u, t) : puxarUsuario(u)).then(mudou => {
    if (!mudou || location.hash !== hash || !$('#modal').classList.contains('oculto') || document.activeElement?.matches?.('input')) return;
    const y = window.scrollY;
    t ? telaTreino(u, t.id) : telaUsuario(u);
    window.scrollTo(0, y);
  });
}

window.addEventListener('online', () => { enviarFila(); puxarTela(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) { sync.puxado = {}; enviarFila(); puxarTela(); } });

/* ---------- Ícones ---------- */
const ICO = {
  play: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13l11-6.5z"/></svg>',
  relogio: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  haltere: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 7v10M3 9.5v5M18 7v10M21 9.5v5M6 12h12"/></svg>',
  seta: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>',
  voltar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M15 6l-6 6 6 6"/></svg>',
  fogo: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2s5 4.6 5 10a5 5 0 0 1-10 0c0-2.2 1.2-3.9 2-4.8.2 1.6 1 2.8 2 3.3C11 7.6 12 2 12 2z"/></svg>',
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
};
const logo = `<span class="logo">${ICO.haltere}</span>`;

/* ---------- Apoio ---------- */
function duracao(t) {
  let s = 300; // aquecimento
  for (const e of t.exercicios) {
    const n = String(e.reps).match(/\d+/g);
    if (/min/.test(e.reps) && n) s += +n[n.length - 1] * 60;
    else s += e.series * (45 + (e.descanso || 0));
  }
  return Math.round(s / 300) * 5;
}
function inicioSemana() { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.toLocaleDateString('sv-SE'); }
function historico(u) { return store.get(`hist:${u.id}`, []); }
function saudacao() { const h = new Date().getHours(); return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite'; }
function diasAtras(iso) {
  const n = Math.round((new Date(hoje()) - new Date(iso)) / 864e5);
  return n === 0 ? 'hoje' : n === 1 ? 'ontem' : `há ${n} dias`;
}
function foto(id) { return exercicio(id).fotos?.[0] || ''; }
function toast(msg) {
  const t = document.createElement('div'); t.className = 'toast'; t.innerHTML = msg;
  document.body.appendChild(t); setTimeout(() => t.classList.add('sai'), 2200); setTimeout(() => t.remove(), 2700);
}

/* ---------- Tela: escolher pessoa ---------- */
function telaInicio() {
  app.innerHTML = `
    <header class="marca">${logo}<span>TREINO<b>.</b></span></header>
    <section class="hero">
      <p class="sobre">Academia · ${DB.usuarios.length} atletas</p>
      <h1>Seu treino de hoje,<br><em>na palma da mão.</em></h1>
      <p class="sub">Toque no seu nome. Séries, cargas, cronômetro e vídeo de cada exercício — sem cadastro.</p>
    </section>
    <div class="lista">
      ${DB.usuarios.map(u => `
        <button class="cartao pessoa" data-u="${esc(u.id)}">
          <span class="avatar">${esc(u.nome.charAt(0).toUpperCase())}</span>
          <span class="pessoa-txt"><strong>${esc(u.nome)}</strong>
            <span class="suave">${esc(u.foco || '')}${u.foco ? ' · ' : ''}${u.treinos.length}x por semana</span></span>
          <span class="chev">${ICO.seta}</span>
        </button>`).join('')}
    </div>`;
  app.querySelectorAll('[data-u]').forEach(b => b.onclick = () => ir('p/' + b.dataset.u));
}

/* ---------- Tela: treinos da pessoa ---------- */
function proximoTreino(u) {
  const h = historico(u);
  let idx = -1;
  if (h.length) idx = u.treinos.findIndex(t => t.id === h[h.length - 1].t);
  else u.treinos.forEach((t, i) => { const d = store.get(`ultimo:${u.id}:${t.id}`); if (d) idx = i; });
  return u.treinos[(idx + 1) % u.treinos.length];
}

function telaUsuario(u) {
  const prox = proximoTreino(u);
  const h = historico(u);
  const semana = h.filter(x => x.d >= inicioSemana()).length;
  const meta = u.meta || u.treinos.length;
  const ult = h[h.length - 1];
  const nomeUlt = ult && u.treinos.find(t => t.id === ult.t)?.nome.split('—')[0].trim();
  app.innerHTML = `
    <header class="topo">
      <div><p class="sobre">${saudacao()},</p><h1 class="nome">${esc(u.nome)}</h1><span id="sync" class="sync"></span></div>
      <button class="avatar pequeno" id="trocar" title="Trocar pessoa">${esc(u.nome.charAt(0))}</button>
    </header>

    <section class="stats">
      <div class="stat"><span class="stat-n">${semana}<small>/${meta}</small></span><span class="stat-l">treinos na semana</span>
        <div class="barra"><div style="width:${Math.min(100, 100 * semana / meta)}%"></div></div></div>
      <div class="stat"><span class="stat-n fogo">${ICO.fogo}${h.length}</span><span class="stat-l">${ult ? 'último ' + diasAtras(ult.d) : 'treinos feitos'}</span></div>
    </section>

    <section class="destaque" style="${foto(prox.exercicios[0].ex) ? `--img:url('${esc(foto(prox.exercicios[0].ex))}')` : ''}">
      <div class="destaque-fundo"></div>
      <div class="destaque-txt">
        <span class="etiqueta">Próximo treino</span>
        <h2>${esc(prox.nome.replace(/^Treino\s+\w+\s+—\s+/, ''))}</h2>
        <p class="meta-linha"><span class="letra">${esc(prox.id)}</span>${ICO.haltere}${prox.exercicios.length} exercícios ${ICO.relogio}~${duracao(prox)} min</p>
        <button class="btn-principal" id="iniciar">${ICO.play} Iniciar treino</button>
      </div>
    </section>

    ${u.observacao ? `<details class="nota"><summary>Orientações do programa</summary><p>${esc(u.observacao)}</p></details>` : ''}

    <h3 class="secao">Todos os treinos</h3>
    <div class="lista">
      ${u.treinos.map(t => {
        const d = store.get(`ultimo:${u.id}:${t.id}`);
        return `
          <button class="cartao treino ${t.id === prox.id ? 'ativo' : ''}" data-t="${esc(t.id)}">
            <span class="letra grande">${esc(t.id)}</span>
            <span class="treino-txt"><strong>${esc(t.nome.replace(/^Treino\s+\w+\s+—\s+/, ''))}</strong>
              <span class="suave">${t.exercicios.length} exercícios · ~${duracao(t)} min${d ? ' · feito ' + diasAtras(d) : ''}</span></span>
            <span class="chev">${ICO.seta}</span>
          </button>`;
      }).join('')}
    </div>
    ${nomeUlt ? `<p class="rodape-txt">Último: ${esc(nomeUlt)} · ${dataBR(ult.d)}</p>` : ''}`;
  mostrarSync();
  $('#trocar').onclick = () => { store.del('ultimoUsuario'); ir(''); };
  $('#iniciar').onclick = () => ir(`p/${u.id}/t/${prox.id}`);
  app.querySelectorAll('[data-t]').forEach(b => b.onclick = () => ir(`p/${u.id}/t/${b.dataset.t}`));
}

/* ---------- Tela: execução do treino ---------- */
function telaTreino(u, tid) {
  const t = u.treinos.find(x => x.id === tid);
  if (!t) return ir('p/' + u.id, true);
  const chave = `feito:${u.id}:${t.id}:${hoje()}`;
  const feito = store.get(chave, {});
  const total = t.exercicios.reduce((s, e) => s + (e.series || 0), 0);

  const progresso = () => {
    const n = Object.values(feito).flat().filter(Boolean).length;
    const pct = total ? n / total : 0;
    $('#anel').style.setProperty('--p', pct);
    $('#anel-txt').textContent = Math.round(pct * 100) + '%';
    $('#contagem').textContent = `${n} de ${total} séries`;
    $('#concluir').classList.toggle('pronto', n === total);
  };

  app.innerHTML = `
    <header class="topo-treino">
      <button class="icone" id="voltar" aria-label="Voltar">${ICO.voltar}</button>
      <div class="titulo-treino">
        <span class="sobre">Treino ${esc(t.id)} · ${esc(u.nome)}</span>
        <h1>${esc(t.nome.replace(/^Treino\s+\w+\s+—\s+/, ''))}</h1>
        <span class="suave" id="contagem"></span> <span id="sync" class="sync mini"></span>
      </div>
      <div class="anel" id="anel"><span id="anel-txt">0%</span></div>
    </header>
    ${t.observacao ? `<p class="nota-curta">${esc(t.observacao)}</p>` : ''}
    <div class="lista">
      ${t.exercicios.map((e, i) => {
        const ex = exercicio(e.ex);
        const marc = feito[i] || [];
        const carga = store.get(`carga:${u.id}:${e.ex}`, '');
        const img = foto(e.ex);
        return `
          <article class="cartao ex ${marc.filter(Boolean).length === e.series ? 'feito' : ''}" data-i="${i}">
            <div class="ex-cab">
              <button class="thumb" data-video="${esc(e.ex)}" aria-label="Ver vídeo de ${esc(ex.nome)}" ${img ? `style="background-image:url('${esc(img)}')"` : ''}>
                <span class="thumb-play">${ICO.play}</span>
              </button>
              <div class="ex-info">
                <span class="ex-num">${String(i + 1).padStart(2, '0')}${ex.grupo ? ' · ' + esc(ex.grupo) : ''}</span>
                <h2>${esc(ex.nome)}</h2>
                <div class="chips">
                  <span class="chip forte">${e.series} × ${esc(e.reps)}</span>
                  ${e.descanso ? `<span class="chip">${ICO.relogio}${e.descanso}s</span>` : ''}
                </div>
              </div>
              <span class="ok-badge">${ICO.check}</span>
            </div>
            ${e.obs ? `<div class="ex-obs">${esc(e.obs)}</div>` : ''}
            <div class="ex-rodape">
              <div class="series">
                ${Array.from({ length: e.series }, (_, s) => `<button class="serie ${marc[s] ? 'ok' : ''}" data-s="${s}" aria-label="Série ${s + 1}">${s + 1}</button>`).join('')}
              </div>
              ${ex.semCarga ? '' : `
              <label class="carga"><input type="number" inputmode="decimal" step="0.5" min="0" placeholder="–" value="${esc(carga)}" data-carga="${esc(e.ex)}"><span>kg</span></label>`}
            </div>
          </article>`;
      }).join('')}
    </div>
    <button class="btn-principal fixo" id="concluir">${ICO.check} Concluir treino</button>`;

  $('#voltar').onclick = () => ir('p/' + u.id);
  mostrarSync();
  progresso();
  pedirWakeLock();

  app.querySelectorAll('[data-video]').forEach(b => b.onclick = () => abrirVideo(b.dataset.video));
  app.querySelectorAll('[data-carga]').forEach(inp => inp.onchange = () => { store.set(`carga:${u.id}:${inp.dataset.carga}`, inp.value); enfileirar({ tipo: 'carga', u: u.id, ex: inp.dataset.carga, carga: inp.value }); });

  app.querySelectorAll('.ex').forEach(card => {
    const i = +card.dataset.i;
    const e = t.exercicios[i];
    card.querySelectorAll('[data-s]').forEach(b => b.onclick = () => {
      const s = +b.dataset.s;
      feito[i] = feito[i] || [];
      feito[i][s] = !feito[i][s];
      b.classList.toggle('ok', feito[i][s]);
      const completo = feito[i].filter(Boolean).length === e.series;
      card.classList.toggle('feito', completo);
      store.set(chave, feito);
      enfileirar({ tipo: 'serie', u: u.id, t: t.id, d: hoje(), ordem: i, serie: s + 1, ex: e.ex, feita: !!feito[i][s], carga: store.get(`carga:${u.id}:${e.ex}`, '') });
      progresso();
      if (navigator.vibrate) navigator.vibrate(15);
      if (feito[i][s] && e.descanso && !completo) iniciarTimer(e.descanso);
      else if (completo) { pararTimer(); const prox = card.nextElementSibling; if (prox) setTimeout(() => prox.scrollIntoView({ behavior: 'smooth', block: 'center' }), 250); }
    });
  });

  $('#concluir').onclick = () => {
    const h = historico(u);
    if (!h.some(x => x.d === hoje() && x.t === t.id)) { h.push({ d: hoje(), t: t.id }); store.set(`hist:${u.id}`, h.slice(-200)); }
    store.set(`ultimo:${u.id}:${t.id}`, hoje());
    enfileirar({ tipo: 'concluir', u: u.id, t: t.id, d: hoje() });
    pararTimer();
    toast(`${ICO.fogo} Treino ${esc(t.id)} concluído. Bom trabalho!`);
    ir('p/' + u.id);
  };
}

/* ---------- Vídeos ---------- */
function idYouTube(url) {
  if (!url) return null;
  if (/^[\w-]{11}$/.test(url)) return url;
  const m = url.match(/(?:youtu\.be\/|v=|\/shorts\/|\/embed\/|\/live\/)([\w-]{11})/);
  return m ? m[1] : null;
}

function slideVideo(ex) {
  const v = (ex.video || '').trim();
  const yt = idYouTube(v);
  const vertical = /\/shorts\//.test(v) || ex.vertical;
  if (yt) {
    const params = `rel=0&playsinline=1&autoplay=1&modestbranding=1&enablejsapi=1${vertical ? '&loop=1&playlist=' + yt : ''}${ex.inicio ? '&start=' + ex.inicio : ''}`;
    return {
      html: `<div class="video ${vertical ? 'vertical' : ''}">
        <iframe id="player" src="https://www.youtube-nocookie.com/embed/${yt}?${params}" title="${esc(ex.nome)}"
          allow="accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture; fullscreen" allowfullscreen></iframe></div>`,
      rodape: `<a href="https://www.youtube.com/watch?v=${yt}" target="_blank" rel="noopener">Vídeo não carregou? Abrir no YouTube ›</a>`,
    };
  }
  if (/\.(mp4|webm|mov)$/i.test(v)) {
    return { html: `<div class="video ${vertical ? 'vertical' : ''}"><video id="player" src="${esc(v)}" controls playsinline loop autoplay muted preload="metadata"></video></div>`, rodape: '' };
  }
  const busca = 'https://www.youtube.com/results?search_query=' + encodeURIComponent('como fazer ' + ex.nome + ' execução correta');
  return { html: `<div class="sem-video">Vídeo ainda não cadastrado.<br><a href="${busca}" target="_blank" rel="noopener">Buscar no YouTube ›</a></div>`, rodape: '' };
}

function pausarVideo() {
  const p = $('#player');
  if (!p) return;
  if (p.tagName === 'VIDEO') p.pause();
  else p.contentWindow?.postMessage(JSON.stringify({ event: 'command', func: 'pauseVideo', args: [] }), '*');
}

function abrirVideo(id) {
  const ex = exercicio(id);
  const vid = slideVideo(ex);
  const fotos = ex.fotos || [];
  const rotulos = ['Vídeo', ...fotos.map((_, i) => fotos.length === 2 ? (i ? 'Fim' : 'Início') : 'Foto ' + (i + 1))];
  $('#modal-conteudo').innerHTML = `
    <div class="carrossel" id="carrossel">
      <div class="slide">${vid.html}</div>
      ${fotos.map((f, i) => `<div class="slide"><img src="${esc(f)}" alt="${esc(ex.nome)} — ${rotulos[i + 1]}" loading="lazy"
          onerror="this.replaceWith(Object.assign(document.createElement('div'),{className:'sem-video',textContent:'Foto indisponível sem internet.'}))"></div>`).join('')}
    </div>
    ${fotos.length ? `<div class="pontos">${rotulos.map((r, i) => `<button data-slide="${i}" class="${i ? '' : 'ativo'}">${r}</button>`).join('')}</div>
      <p class="suave credito">Passe para o lado para ver as fotos · fotos: free-exercise-db</p>` : ''}
    ${vid.rodape ? `<p class="suave link-yt">${vid.rodape}</p>` : ''}
    <h2>${esc(ex.nome)}</h2>
    ${ex.grupo ? `<p class="suave">${esc(ex.grupo)}</p>` : ''}
    ${ex.dicas?.length ? `<ul class="dicas">${ex.dicas.map(d => `<li>${esc(d)}</li>`).join('')}</ul>` : ''}`;
  $('#modal').classList.remove('oculto');

  const car = $('#carrossel');
  let atual = 0;
  const marcar = i => {
    if (i === atual) return;
    if (atual === 0) pausarVideo();
    atual = i;
    document.querySelectorAll('[data-slide]').forEach(b => b.classList.toggle('ativo', +b.dataset.slide === i));
  };
  car.addEventListener('scroll', () => marcar(Math.round(car.scrollLeft / car.clientWidth)), { passive: true });
  document.querySelectorAll('[data-slide]').forEach(b => b.onclick = () => car.scrollTo({ left: +b.dataset.slide * car.clientWidth, behavior: 'smooth' }));
}
function fecharModal() { $('#modal').classList.add('oculto'); $('#modal-conteudo').innerHTML = ''; }
$('#modal-fechar').onclick = fecharModal;
$('#modal').onclick = e => { if (e.target.id === 'modal') fecharModal(); };

/* ---------- Cronômetro de descanso ---------- */
let fimTimer = 0, intervalo = null, durTimer = 1;
function iniciarTimer(seg) {
  fimTimer = Date.now() + seg * 1000; durTimer = seg;
  $('#timer').classList.remove('oculto', 'fim');
  clearInterval(intervalo);
  intervalo = setInterval(tick, 250);
  tick();
}
function tick() {
  const resta = Math.max(0, Math.round((fimTimer - Date.now()) / 1000));
  $('#timer-valor').textContent = `${Math.floor(resta / 60)}:${String(resta % 60).padStart(2, '0')}`;
  $('#timer').style.setProperty('--p', Math.max(0, (fimTimer - Date.now()) / 1000 / durTimer));
  if (resta === 0) {
    clearInterval(intervalo);
    $('#timer').classList.add('fim');
    $('#timer-valor').textContent = 'Bora!';
    if (navigator.vibrate) navigator.vibrate([300, 120, 300]);
    bip();
    setTimeout(pararTimer, 4000);
  }
}
function pararTimer() { clearInterval(intervalo); $('#timer').classList.add('oculto'); }
$('#timer-mais').onclick = () => { fimTimer = Math.max(fimTimer, Date.now()) + 15000; durTimer = Math.max(durTimer, (fimTimer - Date.now()) / 1000); $('#timer').classList.remove('fim'); clearInterval(intervalo); intervalo = setInterval(tick, 250); tick(); };
$('#timer-pular').onclick = pararTimer;

function bip() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.value = 880; o.connect(g); g.connect(ctx.destination);
    g.gain.setValueAtTime(0.2, ctx.currentTime);
    o.start(); o.stop(ctx.currentTime + 0.4);
  } catch { /* sem áudio */ }
}

/* ---------- Tela ligada durante o treino ---------- */
let wakeLock = null;
async function pedirWakeLock() { try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* não suportado */ } }
function pararWakeLock() { try { wakeLock?.release(); } catch { } wakeLock = null; }

/* ---------- Início ---------- */
window.addEventListener('hashchange', rota);
if ('serviceWorker' in navigator) {
  const tinhaControle = !!navigator.serviceWorker.controller;
  let recarregou = false;
  // versão nova do app instalada: recarrega uma vez para usá-la (fora do meio de um treino com cronômetro)
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!tinhaControle || recarregou) return;
    recarregou = true;
    if ($('#timer').classList.contains('oculto') && $('#modal').classList.contains('oculto')) location.reload();
  });
  navigator.serviceWorker.register('sw.js').then(r => r.update()).catch(() => {});
}

carregar().then(() => { migrarLocal(); enviarFila(); rota(); }).catch(err => {
  app.innerHTML = `<p class="carregando">Não consegui carregar os treinos.<br><span class="suave">${esc(err.message)}</span></p>`;
});
