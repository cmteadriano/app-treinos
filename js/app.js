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

/* ---------- Tela: escolher pessoa ---------- */
function telaInicio() {
  app.innerHTML = `
    <h1>Treinos</h1>
    <p class="suave">Toque no seu nome para ver seu treino.</p>
    <div class="lista">
      ${DB.usuarios.map(u => `
        <button class="cartao pessoa" data-u="${esc(u.id)}">
          <span class="avatar">${esc(u.nome.charAt(0).toUpperCase())}</span>
          <span><h2>${esc(u.nome)}</h2><span class="suave">${u.treinos.length} treino(s)</span></span>
        </button>`).join('')}
    </div>`;
  app.querySelectorAll('[data-u]').forEach(b => b.onclick = () => ir('p/' + b.dataset.u));
}

/* ---------- Tela: treinos da pessoa ---------- */
function proximoTreino(u) {
  let maisRecente = null, idx = -1;
  u.treinos.forEach((t, i) => {
    const d = store.get(`ultimo:${u.id}:${t.id}`);
    if (d && (!maisRecente || d >= maisRecente)) { maisRecente = d; idx = i; }
  });
  return u.treinos[(idx + 1) % u.treinos.length]?.id;
}

function telaUsuario(u) {
  const prox = proximoTreino(u);
  app.innerHTML = `
    <div class="topo">
      <h1>Olá, ${esc(u.nome)}</h1>
      <button class="link" id="trocar">Trocar pessoa</button>
    </div>
    ${u.observacao ? `<p class="suave">${esc(u.observacao)}</p>` : ''}
    <div class="lista">
      ${u.treinos.map(t => {
        const ult = store.get(`ultimo:${u.id}:${t.id}`);
        return `
          <button class="cartao ${t.id === prox ? 'proximo' : ''}" data-t="${esc(t.id)}">
            <h2>${esc(t.nome)}${t.id === prox ? '<span class="selo">próximo</span>' : ''}</h2>
            <p class="suave">${t.exercicios.length} exercícios${ult ? ' · último em ' + dataBR(ult) : ''}</p>
          </button>`;
      }).join('')}
    </div>`;
  $('#trocar').onclick = () => { store.del('ultimoUsuario'); ir(''); };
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
    $('#barra').style.width = total ? (100 * n / total) + '%' : '0';
    $('#contagem').textContent = `${n} de ${total} séries`;
  };

  app.innerHTML = `
    <div class="topo"><button class="voltar" id="voltar">‹ ${esc(u.nome)}</button></div>
    <h1>${esc(t.nome)}</h1>
    ${t.observacao ? `<p class="suave">${esc(t.observacao)}</p>` : ''}
    <div class="progresso"><div id="barra"></div></div>
    <p class="suave" id="contagem"></p>
    <div class="lista">
      ${t.exercicios.map((e, i) => {
        const ex = exercicio(e.ex);
        const marc = feito[i] || [];
        const carga = store.get(`carga:${u.id}:${e.ex}`, '');
        return `
          <div class="cartao ex ${marc.filter(Boolean).length === e.series ? 'feito' : ''}" data-i="${i}">
            <div class="ex-cab">
              <div>
                <h2>${i + 1}. ${esc(ex.nome)}</h2>
                <div class="ex-meta">${e.series} × ${esc(e.reps)}${e.descanso ? ' · descanso ' + e.descanso + 's' : ''}${ex.grupo ? ' · ' + esc(ex.grupo) : ''}</div>
              </div>
              <button class="btn-video" data-video="${esc(e.ex)}">▶ Vídeo</button>
            </div>
            ${e.obs ? `<div class="ex-obs">${esc(e.obs)}</div>` : ''}
            <div class="series">
              ${Array.from({ length: e.series }, (_, s) => `<button class="serie ${marc[s] ? 'ok' : ''}" data-s="${s}">${s + 1}</button>`).join('')}
            </div>
            <label class="carga">Carga (kg)
              <input type="number" inputmode="decimal" step="0.5" min="0" value="${esc(carga)}" data-carga="${esc(e.ex)}">
            </label>
          </div>`;
      }).join('')}
    </div>
    <button class="btn-principal" id="concluir">Concluir treino</button>`;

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
      card.classList.toggle('feito', feito[i].filter(Boolean).length === e.series);
      store.set(chave, feito);
      progresso();
      if (feito[i][s] && e.descanso) iniciarTimer(e.descanso);
    });
  });

  $('#concluir').onclick = () => {
    store.set(`ultimo:${u.id}:${t.id}`, hoje());
    pararTimer();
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
let fimTimer = 0, intervalo = null;
function iniciarTimer(seg) {
  fimTimer = Date.now() + seg * 1000;
  $('#timer').classList.remove('oculto', 'fim');
  clearInterval(intervalo);
  intervalo = setInterval(tick, 250);
  tick();
}
function tick() {
  const resta = Math.max(0, Math.round((fimTimer - Date.now()) / 1000));
  $('#timer-valor').textContent = `${Math.floor(resta / 60)}:${String(resta % 60).padStart(2, '0')}`;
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
$('#timer-mais').onclick = () => { fimTimer = Math.max(fimTimer, Date.now()) + 15000; $('#timer').classList.remove('fim'); clearInterval(intervalo); intervalo = setInterval(tick, 250); tick(); };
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
