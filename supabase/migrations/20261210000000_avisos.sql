-- =====================================================================
-- Central+ · avisos para os líderes
-- =====================================================================
-- Rode no SQL Editor do projeto do CENTRAL+. Pode rodar de novo.
--
--   • Quem envia: Diretoria e Supervisão operacional.
--   • Para quem: todas as lojas, um grupo (Potato/Kanpek) ou lojas escolhidas.
--     Recebem os Líderes dessas lojas.
--   • O líder confirma com "Li e estou ciente"; quem envia vê quem confirmou.
--   • Pode ter anexo (foto ou PDF) e ser marcado como importante.
--   • Ao enviar, os líderes recebem notificação no celular.
--   • "Remover" tira o aviso do painel dos líderes, mas guarda o histórico.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 1. Tabelas
-- ---------------------------------------------------------------------

create table if not exists public.avisos (
  id            uuid primary key default gen_random_uuid(),
  titulo        text not null check (length(trim(titulo)) between 1 and 120),
  mensagem      text not null check (length(trim(mensagem)) between 1 and 4000),
  importante    boolean not null default false,
  destino       text not null check (destino in ('todas', 'grupo', 'lojas')),
  grupo         text check (grupo in ('potato', 'kanpek')),
  lojas         text[] not null default '{}',
  anexo_caminho text,
  anexo_nome    text,
  autor_id      uuid references auth.users(id) on delete set null,
  autor_nome    text,
  criado_em     timestamptz not null default now(),
  ativo         boolean not null default true,
  constraint avisos_destino_completo check (
       (destino = 'todas')
    or (destino = 'grupo' and grupo is not null)
    or (destino = 'lojas' and cardinality(lojas) > 0)
  )
);
create index if not exists avisos_criado_idx on public.avisos (criado_em desc);

create table if not exists public.avisos_leituras (
  aviso_id      uuid not null references public.avisos(id) on delete cascade,
  usuario_id    uuid not null references auth.users(id) on delete cascade,
  lido_em       timestamptz not null default now(),
  primary key (aviso_id, usuario_id)
);

-- ---------------------------------------------------------------------
-- 2. Quem pode o quê
-- ---------------------------------------------------------------------

create or replace function public.pode_enviar_aviso()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from usuarios u
    where u.id = auth.uid() and coalesce(u.ativo, true) and (
         u.tag = 'Diretoria'
      or (u.tag = 'Supervisão' and u.tipo_supervisao = 'operacao')
    )
  );
$$;

-- O aviso alcança alguma destas lojas?
create or replace function public.aviso_alcanca(p_destino text, p_grupo text, p_lojas text[], p_minhas text[])
returns boolean language sql stable security definer set search_path = public as $$
  select case p_destino
    when 'todas' then cardinality(coalesce(p_minhas, '{}')) > 0
    when 'grupo' then exists (select 1 from lojas l where l.nome = any(coalesce(p_minhas, '{}')) and l.grupo = p_grupo)
    when 'lojas' then coalesce(p_lojas, '{}') && coalesce(p_minhas, '{}')
    else false
  end;
$$;

-- O aviso é para mim (Líder ativo de alguma loja alcançada)?
create or replace function public.aviso_e_para_mim(p_destino text, p_grupo text, p_lojas text[])
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from usuarios u
    where u.id = auth.uid() and coalesce(u.ativo, true) and u.tag = 'Líder'
      and public.aviso_alcanca(p_destino, p_grupo, p_lojas, u.lojas_acesso)
  );
$$;

-- Preenche autor e data no servidor (ninguém escreve em nome de outro)
create or replace function public.avisos_preencher()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.autor_id   := auth.uid();
    new.autor_nome := (select nome from usuarios where id = auth.uid());
    new.criado_em  := now();
    new.ativo      := true;
    new.titulo     := trim(new.titulo);
    new.mensagem   := trim(new.mensagem);
    if new.destino <> 'grupo' then new.grupo := null; end if;
    if new.destino <> 'lojas' then new.lojas := '{}'; end if;
  else
    -- Depois de enviado, só dá para remover (ou recolocar) o aviso
    new.titulo := old.titulo; new.mensagem := old.mensagem; new.importante := old.importante;
    new.destino := old.destino; new.grupo := old.grupo; new.lojas := old.lojas;
    new.anexo_caminho := old.anexo_caminho; new.anexo_nome := old.anexo_nome;
    new.autor_id := old.autor_id; new.autor_nome := old.autor_nome; new.criado_em := old.criado_em;
  end if;
  return new;
end $$;

drop trigger if exists trg_avisos_preencher on public.avisos;
create trigger trg_avisos_preencher
  before insert or update on public.avisos
  for each row execute function public.avisos_preencher();

alter table public.avisos          enable row level security;
alter table public.avisos_leituras enable row level security;

drop policy if exists avisos_select on public.avisos;
create policy avisos_select on public.avisos for select to authenticated
  using (public.pode_enviar_aviso() or (ativo and public.aviso_e_para_mim(destino, grupo, lojas)));

drop policy if exists avisos_insert on public.avisos;
create policy avisos_insert on public.avisos for insert to authenticated
  with check (public.pode_enviar_aviso());

-- Remover: a Diretoria remove qualquer um; a Supervisão, os seus
drop policy if exists avisos_update on public.avisos;
create policy avisos_update on public.avisos for update to authenticated
  using (public.eh_diretoria() or (public.pode_enviar_aviso() and autor_id = auth.uid()))
  with check (public.eh_diretoria() or (public.pode_enviar_aviso() and autor_id = auth.uid()));

drop policy if exists leituras_select on public.avisos_leituras;
create policy leituras_select on public.avisos_leituras for select to authenticated
  using (usuario_id = auth.uid() or public.pode_enviar_aviso());

revoke all on public.avisos, public.avisos_leituras from anon;
grant select, insert, update on public.avisos to authenticated;
grant select on public.avisos_leituras to authenticated;
revoke insert, update, delete on public.avisos_leituras from authenticated;
revoke delete on public.avisos from authenticated;

-- "Li e estou ciente"
create or replace function public.confirmar_aviso(p_aviso uuid)
returns timestamptz language plpgsql security definer set search_path = public as $$
declare v_quando timestamptz;
begin
  if not exists (
    select 1 from avisos a
    where a.id = p_aviso and a.ativo and public.aviso_e_para_mim(a.destino, a.grupo, a.lojas)
  ) then
    raise exception 'Aviso não encontrado.' using errcode = '42501';
  end if;
  insert into avisos_leituras (aviso_id, usuario_id) values (p_aviso, auth.uid())
  on conflict (aviso_id, usuario_id) do nothing;
  select lido_em into v_quando from avisos_leituras where aviso_id = p_aviso and usuario_id = auth.uid();
  return v_quando;
end $$;

-- Quem já confirmou e quem falta (para quem envia)
create or replace function public.leituras_do_aviso(p_aviso uuid)
returns table (usuario_id uuid, nome text, lojas text[], lido_em timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.pode_enviar_aviso() then
    raise exception 'Sem acesso.' using errcode = '42501';
  end if;
  return query
    select u.id, u.nome::text, u.lojas_acesso, l.lido_em
      from avisos a
      join usuarios u
        on u.tag = 'Líder' and coalesce(u.ativo, true)
       and public.aviso_alcanca(a.destino, a.grupo, a.lojas, u.lojas_acesso)
      left join avisos_leituras l on l.aviso_id = a.id and l.usuario_id = u.id
     where a.id = p_aviso
     order by l.lido_em is not null, u.nome;
end $$;

-- Quantos líderes cada aviso alcança e quantos já confirmaram (lista de quem envia)
create or replace function public.resumo_leituras_avisos()
returns table (aviso_id uuid, total int, lidos int)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.pode_enviar_aviso() then
    raise exception 'Sem acesso.' using errcode = '42501';
  end if;
  return query
    select a.id, count(u.id)::int, count(l.usuario_id)::int
      from avisos a
      left join usuarios u
        on u.tag = 'Líder' and coalesce(u.ativo, true)
       and public.aviso_alcanca(a.destino, a.grupo, a.lojas, u.lojas_acesso)
      left join avisos_leituras l on l.aviso_id = a.id and l.usuario_id = u.id
     group by a.id;
end $$;

revoke execute on function public.resumo_leituras_avisos() from public, anon;
grant execute on function public.resumo_leituras_avisos() to authenticated;

revoke execute on function public.confirmar_aviso(uuid) from public, anon;
revoke execute on function public.leituras_do_aviso(uuid) from public, anon;
grant execute on function public.confirmar_aviso(uuid) to authenticated;
grant execute on function public.leituras_do_aviso(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 3. Anexos (foto ou PDF) · bucket privado "avisos", caminho <uid>/<arquivo>
-- ---------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avisos', 'avisos', false, 15728640,
        array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/gif', 'application/pdf'])
on conflict (id) do update
  set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists avisos_files_insert on storage.objects;
create policy avisos_files_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'avisos' and public.pode_enviar_aviso()
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists avisos_files_select on storage.objects;
create policy avisos_files_select on storage.objects for select to authenticated
  using (
    bucket_id = 'avisos' and (
      public.pode_enviar_aviso()
      or exists (
        select 1 from public.avisos a
        where a.anexo_caminho = storage.objects.name and a.ativo
          and public.aviso_e_para_mim(a.destino, a.grupo, a.lojas)
      )
    )
  );

drop policy if exists avisos_files_delete on storage.objects;
create policy avisos_files_delete on storage.objects for delete to authenticated
  using (bucket_id = 'avisos' and (public.eh_diretoria() or (storage.foldername(name))[1] = auth.uid()::text));

-- ---------------------------------------------------------------------
-- 4. Notificação no celular ao enviar
-- ---------------------------------------------------------------------

create or replace function privado.avisos_notificar()
returns trigger language plpgsql security definer set search_path = public, privado as $$
begin
  perform privado.disparar_notificacao(jsonb_build_object(
    'tipo', 'aviso', 'id', new.id, 'autor', new.autor_id));
  return null;
end $$;

drop trigger if exists trg_avisos_notificar on public.avisos;
create trigger trg_avisos_notificar
  after insert on public.avisos
  for each row execute function privado.avisos_notificar();

-- ---------------------------------------------------------------------
-- 5. Tempo real (o aviso aparece sem recarregar)
-- ---------------------------------------------------------------------

do $$ begin
  alter publication supabase_realtime add table public.avisos;
exception when duplicate_object then null; when undefined_object then null; end $$;

commit;
