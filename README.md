# App Treinos

Web app instalável no celular (PWA) para acompanhar treinos de academia. Sem cadastro: a pessoa toca no nome e o treino aparece. Cada exercício tem botão **▶ Vídeo** com a execução.

## Estrutura

```
index.html              tela única do app
css/style.css           visual (tema escuro, pensado para celular)
js/app.js               lógica: telas, séries, cargas, cronômetro, vídeos
sw.js                   service worker (funciona offline depois do 1º acesso)
manifest.webmanifest    dados para "instalar" na tela inicial
icons/                  ícones do app
data/exercicios.json    biblioteca de exercícios (nome, grupo, vídeo, dicas)
data/treinos.json       treinos de cada pessoa
videos/                 (opcional) vídeos próprios em .mp4
servir.bat              roda o app no PC para testar
```

## O que o app faz

- Lista de pessoas → treinos da pessoa (marca o **próximo** da sequência A/B/C).
- Ao abrir no celular de novo, já entra direto na última pessoa usada.
- Durante o treino: marca cada série, cronômetro de descanso automático (vibra e apita), campo de carga que fica salvo para a próxima vez, barra de progresso, tela não apaga.
- **Concluir treino** registra a data e passa a sugerir o próximo.
- Registros (séries, cargas, treinos concluídos) ficam no celular **e** são sincronizados com o Supabase quando há internet (veja abaixo). Sem internet, o app salva no aparelho e envia depois.

## Editar treinos

`data/treinos.json` — cada exercício do treino aponta para uma chave de `exercicios.json`:

```json
{ "ex": "supino-reto-barra", "series": 4, "reps": "8-10", "descanso": 90, "obs": "Última série até a falha" }
```

Para uma nova pessoa, copie um bloco de `usuarios` e mude `id` (sem espaço/acento) e `nome`.

## Vídeos

Em `data/exercicios.json`, preencha `"video"` com qualquer um destes:

- link do YouTube (`https://youtu.be/...`, `watch?v=...` ou `/shorts/...`) → abre embutido no app;
- arquivo próprio: `"videos/agachamento.mp4"` (grave no celular e coloque na pasta `videos/`);
- `"inicio": 35` (opcional) começa o vídeo do YouTube no segundo 35.

Enquanto o campo estiver vazio, o app mostra um atalho **Buscar no YouTube** já com o nome do exercício.

## Testar no PC

Dê dois cliques em `servir.bat` e abra `http://localhost:8000`.
Para ver no celular na mesma rede Wi-Fi, abra `http://IP-DO-PC:8000` (o IP aparece na janela). Nesse modo funciona, mas não instala como app — o navegador exige HTTPS.

## Colocar no celular como app (grátis)

Publique a pasta em um host HTTPS estático — o mais simples é **GitHub Pages** (repositório → Settings → Pages) ou **Netlify Drop** (arrastar a pasta em app.netlify.com/drop).
Depois, no celular: Android/Chrome → menu ⋮ → *Instalar app*; iPhone/Safari → Compartilhar → *Adicionar à Tela de Início*.

Ao atualizar os treinos, basta republicar: o app busca os dados novos sempre que tiver internet.

## Sincronização entre aparelhos (Supabase) — Fase 1

1. Crie um projeto em supabase.com (região São Paulo).
2. Abra **SQL Editor → New query**, cole todo o conteúdo de `supabase/schema.sql` e clique em **Run**. Pode rodar de novo sem duplicar.
3. Em **Project Settings → API**, copie a *Project URL* e a chave pública (*anon* ou *publishable*) para `js/config.js`. Nunca use a chave *service_role/secret*.
4. Publique (envie ao GitHub). O indicador abaixo do nome mostra: *Sincronizado*, *Sincronizando…*, *Sem internet · salvo no aparelho* ou *Salvo só neste aparelho* (sem configuração).

Na primeira abertura com o banco configurado, o app envia o que já estava salvo só naquele aparelho.

Tabelas: `academias → alunos → sessoes → series`, mais `cargas`. A visão `vw_series_detalhe` junta tudo para análise (SQL Editor ou Power BI via conexão Postgres).

**Segurança da fase 1:** sem login, quem tiver o link pode ler e gravar registros (não pode apagar). A fase de login substitui essas permissões por regras por academia.

## Próximos passos possíveis

- Histórico de cargas por exercício (gráfico de evolução).
- Sincronizar registros entre aparelhos (precisaria de um backend, ex.: Supabase).
- Tela de edição de treinos dentro do próprio app.
