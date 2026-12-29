/* App Treinos — PWA simples, sem cadastro.
   Dados: data/exercicios.json (biblioteca) e data/treinos.json (treinos por pessoa).
   Registro de séries e cargas fica no próprio aparelho (localStorage). */

const VERSAO = '2026.12.29';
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

let audioBriefing = null;
function rota() {
  pararWakeLock();
  if (audioBriefing) { audioBriefing.pause(); audioBriefing = null; }
  if (!$('#modal').classList.contains('oculto')) fecharModal();
  const p = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  if (p[0] === 'p' && p[1]) {
    const u = usuario(p[1]);
    if (!u) return ir('', true);
    store.set('ultimoUsuario', u.id);
    if (p[2] === 't' && p[3]) telaTreino(u, p[3]);
    else if (p[2] === 'historico') telaHistorico(u, p[3]);
    else telaUsuario(u);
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
  } else if (op.tipo === 'kcal') {
    if (sync.semKcal) return;
    const id = await sessaoId(op.u, op.t, op.d);
    await api(`sessoes?id=eq.${id}`, { method: 'PATCH', body: { kcal: op.kcal }, prefer: 'return=minimal' });
  } else if (op.tipo === 'concluir') {
    const id = await sessaoId(op.u, op.t, op.d);
    await api(`sessoes?id=eq.${id}`, { method: 'PATCH', body: { concluida_em: new Date(op.em).toISOString() }, prefer: 'return=minimal' });
  }
}

function enfileirar(op) {
  if (!NUVEM) return;
  let fila = store.get('nuvem:fila', []);
  if (op.tipo === 'kcal') fila = fila.filter(o => !(o.tipo === 'kcal' && o.u === op.u && o.t === op.t && o.d === op.d));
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
    let sess;
    try {
      sess = await api(`sessoes?aluno_id=eq.${id}&or=(concluida_em.not.is.null,kcal.gt.0)&select=data,treino,kcal,concluida_em&order=data.asc&limit=3000`);
      sync.semKcal = false;
    } catch (e) {
      if (e.status !== 400) throw e;   // banco ainda sem a coluna kcal: segue sem ela
      sync.semKcal = true;
      sess = await api(`sessoes?aluno_id=eq.${id}&concluida_em=not.is.null&select=data,treino,concluida_em&order=data.asc&limit=3000`);
    }
    const cargas = await api(`cargas?aluno_id=eq.${id}&select=exercicio,carga`);
    const antes = JSON.stringify([sessoesLocais(u), cargas.map(c => store.get(`carga:${u.id}:${c.exercicio}`, ''))]);
    for (const x of sess) {
      const loc = sessoesLocais(u)[x.data + '|' + x.treino] || {};
      const pend = pendente(o => (o.tipo === 'kcal' || o.tipo === 'concluir') && o.u === u.id && o.t === x.treino && o.d === x.data);
      salvarSessao(u, x.data, x.treino, {
        ok: !!x.concluida_em || !!loc.ok,
        kcal: pend ? loc.kcal : (x.kcal != null ? +x.kcal : loc.kcal ?? null),
      });
      if (x.concluida_em && (store.get(`ultimo:${u.id}:${x.treino}`) || '') < x.data) store.set(`ultimo:${u.id}:${x.treino}`, x.data);
    }
    for (const c of cargas) {
      if (!pendente(o => o.tipo === 'carga' && o.u === u.id && o.ex === c.exercicio))
        store.set(`carga:${u.id}:${c.exercicio}`, c.carga == null ? '' : String(+c.carga));
    }
    if (sync.estado === 'erro') sync.estado = 'ok';
    mostrarSync();
    return antes !== JSON.stringify([sessoesLocais(u), cargas.map(c => store.get(`carga:${u.id}:${c.exercicio}`, ''))]);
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
    for (const x of Object.values(sessoesLocais(u))) if (x.kcal > 0) enfileirar({ tipo: 'kcal', u: u.id, t: x.t, d: x.d, kcal: x.kcal });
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
    if (t) telaTreino(u, t.id); else if (p[2] === 'historico') telaHistorico(u, p[3]); else telaUsuario(u);
    window.scrollTo(0, y);
  });
}

// enquanto o app está aberto, confere a cada 30 s se houve treino registrado em outro aparelho
setInterval(() => { if (NUVEM && !document.hidden && navigator.onLine) { sync.puxado = {}; enviarFila(); puxarTela(); } }, 30000);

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
  calendario: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3.5" y="5" width="17" height="15" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>',
  atualizar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/></svg>',
  pause: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6.5" y="5" width="4" height="14" rx="1.2"/><rect x="13.5" y="5" width="4" height="14" rx="1.2"/></svg>',
  fone: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3" y="14" width="5" height="7" rx="2"/><rect x="16" y="14" width="5" height="7" rx="2"/></svg>',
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
/* Sessões por pessoa: { 'AAAA-MM-DD|A': { d, t, kcal, ok } } — ok = treino concluído */
function sessoesLocais(u) {
  let m = store.get(`sess:${u.id}`);
  if (!m) {
    m = {};
    for (const x of store.get(`hist:${u.id}`, [])) m[x.d + '|' + x.t] = { d: x.d, t: x.t, kcal: null, ok: true };
    store.set(`sess:${u.id}`, m);
  }
  return m;
}
function salvarSessao(u, d, t, dados) {
  const m = sessoesLocais(u);
  m[d + '|' + t] = { ...(m[d + '|' + t] || { d, t, kcal: 0, ok: false }), ...dados };
  store.set(`sess:${u.id}`, m);
}
function historico(u) { return Object.values(sessoesLocais(u)).filter(x => x.ok).sort((a, b) => a.d.localeCompare(b.d)); }
function diasTreinados(u) { return Object.values(sessoesLocais(u)).filter(x => x.ok || x.kcal > 0).sort((a, b) => a.d.localeCompare(b.d)); }

/* Calorias estimadas: MET × peso (kg) × tempo (h).
   Tempo de execução vem das repetições (~3 s cada) ou do tempo/distância da série;
   no descanso entre séries conta-se MET 2,5 (frequência cardíaca ainda elevada). */
const PESO_PADRAO = 70, MET_PADRAO = 6, MET_DESCANSO = 2.5;
function segundosExec(e) {
  const r = String(e.reps).toLowerCase();
  const n = (r.match(/\d+(?:[.,]\d+)?/g) || ['10']).map(x => +x.replace(',', '.'));
  const media = n.length > 1 ? (n[0] + n[1]) / 2 : n[0];
  const lados = /cada/.test(r) ? 2 : 1;
  if (/min/.test(r)) return media * 60;
  if (/\d\s*s\b|seg/.test(r)) return media * lados;
  if (/\d\s*m\b/.test(r)) return media * lados;          // metros: ~1 m/s carregando peso
  return media * (exercicio(e.ex).segPorRep || 3) * lados;
}
function kcalSerie(u, e) {
  const peso = u.peso || PESO_PADRAO;
  const met = exercicio(e.ex).met || MET_PADRAO;
  return peso * (met * segundosExec(e) + MET_DESCANSO * (e.descanso || 0)) / 3600;
}
function kcalFeito(u, t, feito) {
  let k = 0;
  t.exercicios.forEach((e, i) => (feito[i] || []).forEach(v => { if (v) k += kcalSerie(u, e); }));
  return Math.round(k);
}
function kcalTreino(u, t) { return Math.round(t.exercicios.reduce((s, e) => s + e.series * kcalSerie(u, e), 0)); }
/* kcal de uma sessão; registros antigos sem kcal contam o treino completo */
function kcalDe(u, x) {
  if (x.kcal != null) return Math.round(x.kcal);
  const t = u.treinos.find(y => y.id === x.t);
  return t ? kcalTreino(u, t) : 0;
}
const fmt = n => Math.round(n).toLocaleString('pt-BR');
function saudacao() { const h = new Date().getHours(); return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite'; }
function diasAtras(iso) {
  const n = Math.round((new Date(hoje()) - new Date(iso)) / 864e5);
  return n === 0 ? 'hoje' : n === 1 ? 'ontem' : `há ${n} dias`;
}
function foto(id) { return exercicio(id).fotos?.[0] || ''; }
/* Botão ↻: envia o que estiver pendente, limpa o cache do app e recarrega com a versão mais nova. */
async function atualizarApp(btn) {
  btn?.classList.add('girando');
  try { await enviarFila(); } catch { }
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    await reg?.update();
    const ks = await caches.keys();
    await Promise.all(ks.map(k => caches.delete(k)));
  } catch { }
  sessionStorage.setItem('atualizado', '1');
  location.replace(location.pathname + '?v=' + Date.now() + location.hash);
}
const btnAtualizar = () => `<button class="icone atualizar" data-atualizar aria-label="Atualizar app" title="Atualizar">${ICO.atualizar}</button>`;
function ligarAtualizar() { app.querySelectorAll('[data-atualizar]').forEach(b => b.onclick = () => atualizarApp(b)); }
const rodapeVersao = () => `<p class="versao">versão ${VERSAO}</p>`;

function toast(msg) {
  const t = document.createElement('div'); t.className = 'toast'; t.innerHTML = msg;
  document.body.appendChild(t); setTimeout(() => t.classList.add('sai'), 2200); setTimeout(() => t.remove(), 2700);
}

/* ---------- Tela: escolher pessoa ---------- */
function telaInicio() {
  app.innerHTML = `
    <header class="marca">${logo}<span>TREINO<b>.</b></span>${btnAtualizar()}</header>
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
  app.insertAdjacentHTML('beforeend', rodapeVersao());
  ligarAtualizar();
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
  const dias = diasTreinados(u);
  const kcalSemana = dias.filter(x => x.d >= inicioSemana()).reduce((s, x) => s + kcalDe(u, x), 0);
  const kcalTotal = dias.reduce((s, x) => s + kcalDe(u, x), 0);
  app.innerHTML = `
    <header class="topo">
      <div><p class="sobre">${saudacao()},</p><h1 class="nome">${esc(u.nome)}</h1><span id="sync" class="sync"></span></div>
      <div class="topo-acoes">${btnAtualizar()}<button class="avatar pequeno" id="trocar" title="Trocar pessoa">${esc(u.nome.charAt(0))}</button></div>
    </header>

    <button class="stats" id="ver-historico" aria-label="Ver calendário e histórico">
      <div class="stat"><span class="stat-n">${semana}<small>/${meta}</small></span><span class="stat-l">treinos na semana</span>
        <div class="barra"><div style="width:${Math.min(100, 100 * semana / meta)}%"></div></div></div>
      <div class="stat"><span class="stat-n fogo">${ICO.fogo}${fmt(kcalSemana)}</span><span class="stat-l">kcal na semana</span></div>
      <div class="stat largo"><span class="stat-l">${ICO.calendario} <b>${h.length}</b> treinos · <b>${fmt(kcalTotal)}</b> kcal no total${ult ? ' · último ' + diasAtras(ult.d) : ''}</span><span class="stat-link">Calendário ${ICO.seta}</span></div>
    </button>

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
    ${nomeUlt ? `<p class="rodape-txt">Último: ${esc(nomeUlt)} · ${dataBR(ult.d)}</p>` : ''}
    ${rodapeVersao()}`;
  mostrarSync();
  ligarAtualizar();
  $('#trocar').onclick = () => { store.del('ultimoUsuario'); ir(''); };
  $('#iniciar').onclick = () => ir(`p/${u.id}/t/${prox.id}`);
  $('#ver-historico').onclick = () => ir(`p/${u.id}/historico`);
  app.querySelectorAll('[data-t]').forEach(b => b.onclick = () => ir(`p/${u.id}/t/${b.dataset.t}`));
}

/* ---------- Tela: calendário e histórico ---------- */
function telaHistorico(u, mesParam) {
  const hojeS = hoje();
  const mes = /^\d{4}-\d{2}$/.test(mesParam || '') ? mesParam : hojeS.slice(0, 7);
  const [Y, M] = mes.split('-').map(Number);
  const mesesAtras = (y, m) => { const d = new Date(y, m - 1, 1); return d.toLocaleDateString('sv-SE').slice(0, 7); };
  const anterior = mesesAtras(Y, M - 1), seguinte = mesesAtras(Y, M + 1);
  const nomeMes = new Date(Y, M - 1, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });

  const todas = diasTreinados(u);
  const doMes = todas.filter(x => x.d.startsWith(mes));
  const soma = l => l.reduce((s, x) => s + kcalDe(u, x), 0);
  const concl = l => l.filter(x => x.ok).length;
  const porDia = {};
  for (const x of doMes) (porDia[x.d] = porDia[x.d] || []).push(x);
  const porTreino = {};
  for (const x of doMes.filter(x => x.ok)) porTreino[x.t] = (porTreino[x.t] || 0) + 1;

  // semanas seguidas (até a atual) com pelo menos um treino concluído
  let seq = 0;
  { const d = new Date(inicioSemana() + 'T12:00');
    const semanas = new Set(historico(u).map(x => { const z = new Date(x.d + 'T12:00'); z.setDate(z.getDate() - ((z.getDay() + 6) % 7)); return z.toLocaleDateString('sv-SE'); }));
    if (!semanas.has(d.toLocaleDateString('sv-SE'))) d.setDate(d.getDate() - 7);   // semana atual ainda pode estar vazia
    while (semanas.has(d.toLocaleDateString('sv-SE'))) { seq++; d.setDate(d.getDate() - 7); } }

  const inicio = (new Date(Y, M - 1, 1).getDay() + 6) % 7;
  const nDias = new Date(Y, M, 0).getDate();
  const celulas = [];
  for (let i = 0; i < inicio; i++) celulas.push('<span class="dia vazio"></span>');
  for (let dia = 1; dia <= nDias; dia++) {
    const iso = `${mes}-${String(dia).padStart(2, '0')}`;
    const ss = porDia[iso] || [];
    const cls = ['dia', ss.some(x => x.ok) ? 'treinou' : ss.length ? 'parcial' : '', iso === hojeS ? 'hoje' : '', iso > hojeS ? 'futuro' : ''].join(' ');
    celulas.push(`<button class="${cls}" ${ss.length ? `data-dia="${iso}"` : 'disabled'}>
      <span class="dia-n">${dia}</span>${ss.length ? `<span class="dia-t">${ss.map(x => esc(x.t)).join('·')}</span>` : ''}</button>`);
  }
  const nomeT = id => (u.treinos.find(t => t.id === id)?.nome || 'Treino ' + id).replace(/^Treino\s+\w+\s+—\s+/, '');

  app.innerHTML = `
    <header class="topo-treino">
      <button class="icone" id="voltar" aria-label="Voltar">${ICO.voltar}</button>
      <div class="titulo-treino"><span class="sobre">${esc(u.nome)}</span><h1>Calendário</h1>
        <span id="sync" class="sync mini"></span></div>
      ${btnAtualizar()}
    </header>

    <section class="totais">
      <div class="total"><span class="total-n">${concl(todas)}</span><span class="stat-l">treinos no total</span></div>
      <div class="total"><span class="total-n fogo">${ICO.fogo}${fmt(soma(todas))}</span><span class="stat-l">kcal no total</span></div>
      <div class="total"><span class="total-n">${seq}</span><span class="stat-l">${seq === 1 ? 'semana seguida' : 'semanas seguidas'}</span></div>
    </section>

    <section class="cartao calendario">
      <div class="cal-topo">
        <button class="icone" data-mes="${anterior}" aria-label="Mês anterior">${ICO.voltar}</button>
        <div class="cal-titulo"><strong>${nomeMes}</strong>
          <span class="suave">${concl(doMes)} treinos · ${fmt(soma(doMes))} kcal</span></div>
        <button class="icone" data-mes="${seguinte}" aria-label="Próximo mês" ${seguinte > hojeS.slice(0, 7) ? 'disabled' : ''}>${ICO.seta}</button>
      </div>
      <div class="cal-semana">${['S', 'T', 'Q', 'Q', 'S', 'S', 'D'].map(d => `<span>${d}</span>`).join('')}</div>
      <div class="cal-grade">${celulas.join('')}</div>
      <div class="cal-legenda"><span><i class="lg treinou"></i>concluído</span><span><i class="lg parcial"></i>incompleto</span>
        ${Object.keys(porTreino).sort().map(t => `<span class="chip">${esc(t)} × ${porTreino[t]}</span>`).join('')}</div>
    </section>

    <h3 class="secao">Treinos de ${new Date(Y, M - 1, 1).toLocaleDateString('pt-BR', { month: 'long' })}</h3>
    <div class="lista" id="lista-mes">
      ${doMes.length ? doMes.slice().reverse().map(x => `
        <div class="cartao sessao" id="s-${x.d}">
          <span class="letra grande ${x.ok ? '' : 'contorno'}">${esc(x.t)}</span>
          <span class="treino-txt"><strong>${esc(nomeT(x.t))}</strong>
            <span class="suave">${new Date(x.d + 'T12:00').toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' })} · ${x.ok ? 'concluído' : 'incompleto'}</span></span>
          <span class="sessao-kcal">${ICO.fogo}${fmt(kcalDe(u, x))}<small>kcal</small></span>
        </div>`).join('') : '<p class="suave vazio-txt">Nenhum treino registrado neste mês.</p>'}
    </div>
    <p class="rodape-txt">Calorias estimadas (MET × peso de ${u.peso || PESO_PADRAO} kg × tempo de cada série). Servem para acompanhar a evolução; o gasto real varia com intensidade e condicionamento.</p>`;

  mostrarSync();
  ligarAtualizar();
  $('#voltar').onclick = () => ir('p/' + u.id);
  app.querySelectorAll('[data-mes]').forEach(b => b.onclick = () => ir(`p/${u.id}/historico/${b.dataset.mes}`, true));
  app.querySelectorAll('[data-dia]').forEach(b => b.onclick = () => {
    const el = document.getElementById('s-' + b.dataset.dia);
    if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); el.classList.add('pisca'); setTimeout(() => el.classList.remove('pisca'), 1200); }
  });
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
    const kc = kcalFeito(u, t, feito);
    $('#kcal').innerHTML = `${ICO.fogo}<b>${fmt(kc)}</b> de ~${fmt(kcalTreino(u, t))} kcal`;
    return kc;
  };

  app.innerHTML = `
    <header class="topo-treino">
      <button class="icone" id="voltar" aria-label="Voltar">${ICO.voltar}</button>
      <div class="titulo-treino">
        <span class="sobre">Treino ${esc(t.id)} · ${esc(u.nome)}</span>
        <h1>${esc(t.nome.replace(/^Treino\s+\w+\s+—\s+/, ''))}</h1>
        <span class="suave" id="contagem"></span> <span id="sync" class="sync mini"></span>
        <span class="kcal" id="kcal"></span>
      </div>
      <div class="anel" id="anel"><span id="anel-txt">0%</span></div>
    </header>
    ${t.observacao ? `<p class="nota-curta">${esc(t.observacao)}</p>` : ''}
    ${t.briefing ? `
    <section class="cartao briefing" id="briefing">
      <div class="briefing-linha">
        <button class="play-briefing" id="play-briefing" aria-label="Ouvir briefing" disabled>${ICO.play}</button>
        <div class="briefing-info">
          <strong>${ICO.fone} Briefing do treinador</strong>
          <span class="suave" id="briefing-tempo">carregando…</span>
          <div class="barra"><div id="briefing-prog" style="width:0"></div></div>
        </div>
      </div>
      <details class="briefing-texto"><summary>Ler o briefing</summary><p>${esc(t.briefing.texto)}</p></details>
    </section>` : ''}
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
  if (t.briefing) ligarBriefing(t.briefing);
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
      const kc = progresso();
      salvarSessao(u, hoje(), t.id, { kcal: kc });
      enfileirar({ tipo: 'kcal', u: u.id, t: t.id, d: hoje(), kcal: kc });
      if (navigator.vibrate) navigator.vibrate(15);
      if (feito[i][s] && e.descanso && !completo) iniciarTimer(e.descanso);
      else if (completo) { pararTimer(); const prox = card.nextElementSibling; if (prox) setTimeout(() => prox.scrollIntoView({ behavior: 'smooth', block: 'center' }), 250); }
    });
  });

  $('#concluir').onclick = () => {
    const kc = kcalFeito(u, t, feito);
    salvarSessao(u, hoje(), t.id, { ok: true, kcal: kc });
    enfileirar({ tipo: 'kcal', u: u.id, t: t.id, d: hoje(), kcal: kc });
    store.set(`ultimo:${u.id}:${t.id}`, hoje());
    enfileirar({ tipo: 'concluir', u: u.id, t: t.id, d: hoje() });
    pararTimer();
    toast(`${ICO.fogo} Treino ${esc(t.id)} concluído · ${fmt(kc)} kcal`);
    ir('p/' + u.id);
  };
}

/* ---------- Briefing em áudio ---------- */
const mmss = s => isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '–:––';
function ligarBriefing(b) {
  const btn = $('#play-briefing'), tempo = $('#briefing-tempo'), prog = $('#briefing-prog');
  const audio = new Audio();
  audio.preload = 'metadata';
  audioBriefing = audio;
  audio.onloadedmetadata = () => { btn.disabled = false; tempo.textContent = `${mmss(audio.duration)} · ouça antes de começar`; };
  audio.onerror = () => { btn.disabled = true; $('#briefing').classList.add('sem-audio'); tempo.textContent = 'Áudio em breve · leia abaixo'; };
  audio.ontimeupdate = () => { prog.style.width = (100 * audio.currentTime / (audio.duration || 1)) + '%'; tempo.textContent = `${mmss(audio.currentTime)} / ${mmss(audio.duration)}`; };
  audio.onplay = () => { btn.innerHTML = ICO.pause; $('#briefing').classList.add('tocando'); };
  audio.onpause = () => { btn.innerHTML = ICO.play; $('#briefing').classList.remove('tocando'); };
  audio.onended = () => { prog.style.width = '100%'; tempo.textContent = 'Bom treino! 💪'; };
  btn.onclick = () => audio.paused ? audio.play().catch(() => {}) : audio.pause();
  audio.src = b.audio;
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
  audioBriefing?.pause();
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

/* ---------- Cronômetro de descanso ----------
   Fim do descanso: bipes curtos em 3-2-1, bipe longo no zero e, no modo "voz",
   o celular fala "O intervalo acabou!". Os bipes são agendados no relógio de áudio
   assim que o descanso começa, então tocam no tempo certo mesmo se a tela estiver ocupada. */
let fimTimer = 0, intervalo = null, durTimer = 1, falou = false;
let actx = null, agendados = [];
const MODOS_SOM = { voz: 'Bipe + voz', bip: 'Só bipe', mudo: 'Sem som' };
const somModo = () => store.get('somTimer', 'voz');

function audioCtx() {
  try {
    if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)();
    if (actx.state === 'suspended') actx.resume();
  } catch { actx = null; }
  return actx;
}
// o celular só libera áudio depois de um toque: aproveita o primeiro toque para destravar
document.addEventListener('pointerdown', () => {
  audioCtx();
  if ('speechSynthesis' in window && !window.vozPronta) {
    try { speechSynthesis.speak(Object.assign(new SpeechSynthesisUtterance(' '), { volume: 0 })); } catch { }
    window.vozPronta = true;
  }
}, { capture: true });

function tom(ctx, quando, freq, dur, vol = 0.3) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = 'sine'; o.frequency.value = freq;
  g.gain.setValueAtTime(0, quando);
  g.gain.linearRampToValueAtTime(vol, quando + 0.01);
  g.gain.setValueAtTime(vol, quando + dur - 0.03);
  g.gain.linearRampToValueAtTime(0, quando + dur);
  o.connect(g); g.connect(ctx.destination);
  o.start(quando); o.stop(quando + dur + 0.02);
  agendados.push(o);
}
function cancelarBipes() { agendados.forEach(o => { try { o.stop(); } catch { } }); agendados = []; }
function agendarBipes(segRestantes) {
  cancelarBipes();
  if (somModo() === 'mudo') return;
  const ctx = audioCtx();
  if (!ctx) return;
  const t0 = ctx.currentTime;
  for (const k of [3, 2, 1]) if (segRestantes > k + 0.2) tom(ctx, t0 + segRestantes - k, 880, 0.12);
  tom(ctx, t0 + segRestantes, 1320, 0.5);
}
function falarFim() {
  if (somModo() !== 'voz' || !('speechSynthesis' in window)) return;
  const frases = ['O intervalo acabou! Bora pra próxima série!', 'Acabou o descanso! Vamos!', 'Hora de voltar! Próxima série!'];
  const u = new SpeechSynthesisUtterance(frases[Math.floor(Math.random() * frases.length)]);
  u.lang = 'pt-BR'; u.rate = 1.05;
  const v = speechSynthesis.getVoices().find(x => /pt[-_]BR/i.test(x.lang)) || speechSynthesis.getVoices().find(x => /^pt/i.test(x.lang));
  if (v) u.voice = v;
  speechSynthesis.cancel();
  setTimeout(() => speechSynthesis.speak(u), 550);   // depois do bipe longo
}
function mostrarModoSom() {
  const b = $('#timer-som');
  if (b) { b.dataset.modo = somModo(); b.title = MODOS_SOM[somModo()]; b.setAttribute('aria-label', 'Som do descanso: ' + MODOS_SOM[somModo()]); }
}

function iniciarTimer(seg) {
  fimTimer = Date.now() + seg * 1000; durTimer = seg; falou = false;
  $('#timer').classList.remove('oculto', 'fim');
  clearInterval(intervalo);
  intervalo = setInterval(tick, 250);
  agendarBipes(seg);
  mostrarModoSom();
  tick();
}
function tick() {
  const resta = Math.max(0, Math.round((fimTimer - Date.now()) / 1000));
  $('#timer-valor').textContent = `${Math.floor(resta / 60)}:${String(resta % 60).padStart(2, '0')}`;
  $('#timer').style.setProperty('--p', Math.max(0, (fimTimer - Date.now()) / 1000 / durTimer));
  $('#timer').classList.toggle('final', resta > 0 && resta <= 3);
  if (resta === 0 && !falou) {
    falou = true;
    clearInterval(intervalo);
    $('#timer').classList.add('fim');
    $('#timer-valor').textContent = 'Bora!';
    if (navigator.vibrate) navigator.vibrate([300, 120, 300]);
    if (!agendados.length && somModo() !== 'mudo') { const ctx = audioCtx(); if (ctx) tom(ctx, ctx.currentTime, 1320, 0.5); }
    agendados = [];
    falarFim();
    setTimeout(pararTimer, 4000);
  }
}
function pararTimer() { clearInterval(intervalo); cancelarBipes(); $('#timer').classList.add('oculto'); }
$('#timer-mais').onclick = () => {
  fimTimer = Math.max(fimTimer, Date.now()) + 15000; falou = false;
  durTimer = Math.max(durTimer, (fimTimer - Date.now()) / 1000);
  $('#timer').classList.remove('fim'); clearInterval(intervalo); intervalo = setInterval(tick, 250);
  agendarBipes((fimTimer - Date.now()) / 1000); tick();
};
$('#timer-pular').onclick = pararTimer;
$('#timer-som').onclick = () => {
  const ordem = ['voz', 'bip', 'mudo'];
  store.set('somTimer', ordem[(ordem.indexOf(somModo()) + 1) % ordem.length]);
  mostrarModoSom();
  if (!$('#timer').classList.contains('fim')) agendarBipes(Math.max(0, (fimTimer - Date.now()) / 1000));
  toast(`${ICO.relogio} Fim do descanso: ${MODOS_SOM[somModo()]}`);
};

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

carregar().then(() => {
  migrarLocal(); enviarFila(); rota();
  if (sessionStorage.getItem('atualizado')) { sessionStorage.removeItem('atualizado'); toast(`${ICO.check} App atualizado · versão ${VERSAO}`); }
}).catch(err => {
  app.innerHTML = `<p class="carregando">Não consegui carregar os treinos.<br><span class="suave">${esc(err.message)}</span></p>`;
});
