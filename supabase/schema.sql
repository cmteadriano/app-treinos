-- =====================================================================
-- App Treinos — Fase 1: registros sincronizados (séries, cargas, sessões)
-- Rode este arquivo inteiro no Supabase: SQL Editor → New query → Run.
-- Pode ser executado mais de uma vez sem duplicar nada.
--
-- Estrutura já pensada para várias academias:
--   academias → alunos → sessoes (um treino feito num dia) → series
--   cargas = última carga usada por aluno/exercício
-- Os treinos (fichas) e a biblioteca de exercícios continuam nos arquivos
-- data/*.json nesta fase; 'treino' e 'exercicio' guardam as chaves de lá.
-- =====================================================================

create extension if not exists pgcrypto;

create table if not exists public.academias (
  id         uuid primary key default gen_random_uuid(),
  slug       text not null unique,
  nome       text not null,
  criado_em  timestamptz not null default now()
);

create table if not exists public.alunos (
  id           uuid primary key default gen_random_uuid(),
  academia_id  uuid not null references public.academias(id) on delete cascade,
  slug         text not null,
  nome         text not null,
  criado_em    timestamptz not null default now(),
  unique (academia_id, slug)
);

create table if not exists public.sessoes (
  id             uuid primary key default gen_random_uuid(),
  aluno_id       uuid not null references public.alunos(id) on delete cascade,
  treino         text not null,                 -- ex.: 'A', 'B'
  data           date not null,
  concluida_em   timestamptz,                   -- nulo = em andamento
  criado_em      timestamptz not null default now(),
  unique (aluno_id, treino, data)
);
create index if not exists sessoes_aluno_data on public.sessoes (aluno_id, data desc);
-- calorias estimadas da sessão (atualizadas a cada série marcada) — adicionada em dez/2026
alter table public.sessoes add column if not exists kcal numeric(7,1);

create table if not exists public.series (
  sessao_id      uuid not null references public.sessoes(id) on delete cascade,
  ordem          int  not null,                 -- posição do exercício na ficha (0, 1, 2…)
  serie          int  not null,                 -- número da série (1, 2, 3…)
  exercicio      text not null,                 -- chave em data/exercicios.json
  feita          boolean not null default true,
  carga          numeric(6,2),                  -- kg no momento da série
  registrado_em  timestamptz not null default now(),
  primary key (sessao_id, ordem, serie)
);

create table if not exists public.cargas (
  aluno_id       uuid not null references public.alunos(id) on delete cascade,
  exercicio      text not null,
  carga          numeric(6,2),
  atualizado_em  timestamptz not null default now(),
  primary key (aluno_id, exercicio)
);

-- ---------------------------------------------------------------------
-- Acesso (FASE 1, sem login): o app lê e grava com a chave pública.
-- Quem tiver o link do site consegue ler e gravar registros.
-- Na fase de login estas políticas serão trocadas por regras por academia.
-- Não há permissão de apagar pela chave pública.
-- ---------------------------------------------------------------------
grant usage on schema public to anon, authenticated;
grant select on public.academias, public.alunos to anon, authenticated;
grant select, insert, update on public.sessoes, public.series, public.cargas to anon, authenticated;

alter table public.academias enable row level security;
alter table public.alunos    enable row level security;
alter table public.sessoes   enable row level security;
alter table public.series    enable row level security;
alter table public.cargas    enable row level security;

do $$
declare t text;
begin
  foreach t in array array['academias','alunos','sessoes','series','cargas'] loop
    execute format('drop policy if exists fase1_ler on public.%I', t);
    execute format('create policy fase1_ler on public.%I for select to anon, authenticated using (true)', t);
  end loop;
  foreach t in array array['sessoes','series','cargas'] loop
    execute format('drop policy if exists fase1_inserir on public.%I', t);
    execute format('create policy fase1_inserir on public.%I for insert to anon, authenticated with check (true)', t);
    execute format('drop policy if exists fase1_atualizar on public.%I', t);
    execute format('create policy fase1_atualizar on public.%I for update to anon, authenticated using (true) with check (true)', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Dados iniciais
-- ---------------------------------------------------------------------
insert into public.academias (slug, nome) values ('casa', 'Adriano & Renata')
on conflict (slug) do nothing;

insert into public.alunos (academia_id, slug, nome)
select a.id, v.slug, v.nome
from public.academias a
cross join (values ('adriano', 'Adriano'), ('renata', 'Renata')) as v(slug, nome)
where a.slug = 'casa'
on conflict (academia_id, slug) do nothing;

-- ---------------------------------------------------------------------
-- Visão para análise (Power BI / SQL): uma linha por série registrada.
-- Não é exposta ao app; consulte pelo SQL Editor ou conexão Postgres.
-- ---------------------------------------------------------------------
drop view if exists public.vw_series_detalhe;
create view public.vw_series_detalhe with (security_invoker = true) as
select ac.slug  as academia,
       al.nome  as aluno,
       se.data,
       se.treino,
       se.concluida_em,
       se.kcal as kcal_sessao,
       sr.ordem,
       sr.exercicio,
       sr.serie,
       sr.feita,
       sr.carga,
       sr.registrado_em
from public.series sr
join public.sessoes se  on se.id = sr.sessao_id
join public.alunos al   on al.id = se.aluno_id
join public.academias ac on ac.id = al.academia_id;

revoke all on public.vw_series_detalhe from anon, authenticated;
