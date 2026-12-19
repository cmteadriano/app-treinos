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
    if (p[2] === 't' && p[3]) return telaTreino(u, p[3]);
    return telaUsuario(u);
  }
  const ultimo = store.get('ultimoUsuario');
  if (ultimo && usuario(ultimo)) return ir('p/' + ultimo, true);
  telaInicio();
}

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
      <div><p class="sobre">${saudacao()},</p><h1 class="nome">${esc(u.nome)}</h1></div>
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
        <span class="suave" id="contagem"></span>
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
  progresso();
  pedirWakeLock();

  app.querySelectorAll('[data-video]').forEach(b => b.onclick = () => abrirVideo(b.dataset.video));
  app.querySelectorAll('[data-carga]').forEach(inp => inp.onchange = () => store.set(`carga:${u.id}:${inp.dataset.carga}`, inp.value));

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
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

carregar().then(rota).catch(err => {
  app.innerHTML = `<p class="carregando">Não consegui carregar os treinos.<br><span class="suave">${esc(err.message)}</span></p>`;
});
