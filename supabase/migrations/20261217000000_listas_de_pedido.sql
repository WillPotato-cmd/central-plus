-- =====================================================================
-- Central+ · listas de pedido (Compras e Depósito)
-- =====================================================================
-- Rode no SQL Editor do projeto do CENTRAL+. Pode rodar de novo.
--
--   • Modelos de lista (ex.: "Lista de compras", "Lista de depósito"), cada um
--     com seus itens em ordem: seção, material, unidade, código no sistema,
--     estoque mínimo/máximo e observação. Já vem com as duas listas da Potato
--     Pinda (os 115 itens e códigos da guia "Pedido de Compras").
--   • Quem preenche: Líder da loja, Supervisão operacional e Diretoria,
--     item por item (estoque e pedido). Sem bloqueio de dia da semana.
--   • Ao finalizar, o site gera o PDF (código, material, unidade, estoque,
--     pedido), guarda aqui e avisa o setor Compras no celular.
--   • Quem vê as listas recebidas: setor Compras, Diretoria, Supervisão e o
--     líder da loja. Diretoria e Compras editam os itens e os códigos.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 1. Tabelas
-- ---------------------------------------------------------------------

create table if not exists public.listas_modelos (
  id        uuid primary key default gen_random_uuid(),
  nome      text not null check (length(trim(nome)) between 1 and 80),
  tipo      text not null check (tipo in ('compras', 'deposito')),
  grupo     text check (grupo in ('potato', 'kanpek')),   -- null = todas as lojas
  ativo     boolean not null default true,
  ordem     int not null default 0,
  criado_em timestamptz not null default now()
);

create table if not exists public.listas_itens (
  id          uuid primary key default gen_random_uuid(),
  modelo_id   uuid not null references public.listas_modelos(id) on delete cascade,
  ordem       int not null default 0,
  secao       text,
  nome        text not null check (length(trim(nome)) between 1 and 120),
  unidade     text,
  codigo      text,
  estoque_min numeric,
  estoque_max numeric,
  observacao  text,      -- dica mostrada no item (ex.: "No sistema: Touca falso tecido")
  ativo       boolean not null default true
);
alter table public.listas_itens add column if not exists observacao text;
create index if not exists listas_itens_modelo_idx on public.listas_itens (modelo_id, ordem);

create table if not exists public.listas_pedidos (
  id            uuid primary key default gen_random_uuid(),
  modelo_id     uuid references public.listas_modelos(id) on delete set null,
  modelo_nome   text not null,
  tipo          text not null check (tipo in ('compras', 'deposito')),
  loja          text not null,
  autor_id      uuid references auth.users(id) on delete set null,
  autor_nome    text,
  criado_em     timestamptz not null default now(),
  -- [{ secao, nome, unidade, codigo, estoque, pedido }]
  itens         jsonb not null default '[]'::jsonb check (jsonb_typeof(itens) = 'array'),
  itens_pedidos int not null default 0,
  observacao    text check (observacao is null or length(observacao) <= 1000),
  pdf_caminho   text,
  visto_em      timestamptz,
  visto_por     text
);
create index if not exists listas_pedidos_criado_idx on public.listas_pedidos (criado_em desc);

-- ---------------------------------------------------------------------
-- 2. Quem pode o quê
-- ---------------------------------------------------------------------

-- Edita modelos, itens e códigos: Diretoria e quem atende Compras
create or replace function public.pode_editar_listas()
returns boolean language sql stable security definer set search_path = public as $$
  select public.eh_diretoria() or public.pode_gerenciar_setor('Compras');
$$;

-- Vê uma lista preenchida: quem vê a loja ou quem atende Compras
create or replace function public.pode_ver_lista(p_loja text)
returns boolean language sql stable security definer set search_path = public as $$
  select public.pode_ver_loja(p_loja) or public.pode_gerenciar_setor('Compras')
      or exists (select 1 from usuarios u where u.id = auth.uid() and coalesce(u.ativo, true) and u.tag = 'Supervisão');
$$;

-- Preenchimento: autor, data e contagem vêm do banco
create or replace function public.listas_pedidos_preencher()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.autor_id   := auth.uid();
    new.autor_nome := (select nome from usuarios where id = auth.uid());
    new.criado_em  := now();
    new.visto_em   := null;
    new.visto_por  := null;
    new.itens_pedidos := (
      select count(*) from jsonb_array_elements(new.itens) e
      where coalesce(trim(e->>'pedido'), '') <> ''
    );
  else
    -- Depois de enviada, a lista não muda (só a marcação de "visto")
    new.modelo_id := old.modelo_id; new.modelo_nome := old.modelo_nome; new.tipo := old.tipo;
    new.loja := old.loja; new.autor_id := old.autor_id; new.autor_nome := old.autor_nome;
    new.criado_em := old.criado_em; new.itens := old.itens; new.itens_pedidos := old.itens_pedidos;
    new.observacao := old.observacao; new.pdf_caminho := old.pdf_caminho;
  end if;
  return new;
end $$;

drop trigger if exists trg_listas_pedidos_preencher on public.listas_pedidos;
create trigger trg_listas_pedidos_preencher
  before insert or update on public.listas_pedidos
  for each row execute function public.listas_pedidos_preencher();

alter table public.listas_modelos enable row level security;
alter table public.listas_itens   enable row level security;
alter table public.listas_pedidos enable row level security;

drop policy if exists listas_modelos_select on public.listas_modelos;
create policy listas_modelos_select on public.listas_modelos for select to authenticated
  using (public.eh_usuario_ativo());
drop policy if exists listas_modelos_escrita on public.listas_modelos;
create policy listas_modelos_escrita on public.listas_modelos for all to authenticated
  using (public.pode_editar_listas()) with check (public.pode_editar_listas());

drop policy if exists listas_itens_select on public.listas_itens;
create policy listas_itens_select on public.listas_itens for select to authenticated
  using (public.eh_usuario_ativo());
drop policy if exists listas_itens_escrita on public.listas_itens;
create policy listas_itens_escrita on public.listas_itens for all to authenticated
  using (public.pode_editar_listas()) with check (public.pode_editar_listas());

drop policy if exists listas_pedidos_select on public.listas_pedidos;
create policy listas_pedidos_select on public.listas_pedidos for select to authenticated
  using (public.pode_ver_lista(loja));
drop policy if exists listas_pedidos_insert on public.listas_pedidos;
create policy listas_pedidos_insert on public.listas_pedidos for insert to authenticated
  with check (public.pode_ver_loja(loja));

revoke all on public.listas_modelos, public.listas_itens, public.listas_pedidos from anon;
grant select, insert, update, delete on public.listas_modelos, public.listas_itens to authenticated;
grant select, insert on public.listas_pedidos to authenticated;
revoke update, delete on public.listas_pedidos from authenticated;

-- Compras marca a lista como vista
create or replace function public.marcar_lista_vista(p_lista uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.pode_editar_listas() then
    raise exception 'Sem acesso.' using errcode = '42501';
  end if;
  update listas_pedidos
     set visto_em = now(), visto_por = (select nome from usuarios where id = auth.uid())
   where id = p_lista and visto_em is null;
end $$;
revoke execute on function public.marcar_lista_vista(uuid) from public, anon;
grant execute on function public.marcar_lista_vista(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 3. PDFs · bucket privado "listas", caminho <uid>/<id>.pdf
-- ---------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('listas', 'listas', false, 5242880, array['application/pdf'])
on conflict (id) do update
  set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists listas_files_insert on storage.objects;
create policy listas_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'listas' and (storage.foldername(name))[1] = auth.uid()::text and public.eh_usuario_ativo());

drop policy if exists listas_files_select on storage.objects;
create policy listas_files_select on storage.objects for select to authenticated
  using (
    bucket_id = 'listas' and (
      (storage.foldername(name))[1] = auth.uid()::text
      or exists (select 1 from public.listas_pedidos p
                  where p.pdf_caminho = storage.objects.name and public.pode_ver_lista(p.loja))
    )
  );

-- ---------------------------------------------------------------------
-- 4. Aviso no celular para o setor Compras
-- ---------------------------------------------------------------------

create or replace function privado.listas_notificar()
returns trigger language plpgsql security definer set search_path = public, privado as $$
begin
  perform privado.disparar_notificacao(jsonb_build_object(
    'tipo', 'lista', 'id', new.id, 'autor', new.autor_id));
  return null;
end $$;

drop trigger if exists trg_listas_notificar on public.listas_pedidos;
create trigger trg_listas_notificar
  after insert on public.listas_pedidos
  for each row execute function privado.listas_notificar();

do $$ begin
  alter publication supabase_realtime add table public.listas_pedidos;
exception when duplicate_object then null; when undefined_object then null; end $$;

-- ---------------------------------------------------------------------
-- 5. Listas iniciais (LISTA POTATO PINDA, com os códigos achados no Odhen)
--    Sem código: Mistura, Mistura func e Banderinha. Complete pela tela "Listas de pedido".
-- ---------------------------------------------------------------------

insert into public.listas_modelos (id, nome, tipo, grupo, ordem) values
  ('00000000-0000-4000-a000-000000000001', 'Lista de compras', 'compras', 'potato', 1),
  ('00000000-0000-4000-a000-000000000002', 'Lista de depósito', 'deposito', 'potato', 2)
on conflict (id) do nothing;

-- compras: 39 itens
insert into public.listas_itens (modelo_id, ordem, secao, nome, unidade, codigo, estoque_min, estoque_max, observacao)
select * from (values
  ('00000000-0000-4000-a000-000000000001'::uuid, 1, 'Mega G', 'Açúcar refinado', 'KG', '1.15.25.000.01', 5, 10, null),
  ('00000000-0000-4000-a000-000000000001'::uuid, 2, 'Mega G', 'Azeite de dendê Cepera', 'UND', '1.15.30.005.01', 7, 10, 'Outras apresentações no sistema: 1.15.30.005.00'),
  ('00000000-0000-4000-a000-000000000001'::uuid, 3, 'Mega G', 'Azeitona preta fatiada', 'BD', '1.15.05.000.03', 1, 1, 'Outras apresentações no sistema: 1.15.05.000.02, 1.15.05.000.01'),
  ('00000000-0000-4000-a000-000000000001'::uuid, 4, 'Mega G', 'Azeitona verde fatiada', 'BD', '1.15.05.005.02', 1, 1, 'Outras apresentações no sistema: 1.15.05.005.01'),
  ('00000000-0000-4000-a000-000000000001'::uuid, 5, 'Mega G', 'Caldo de carne Qualimax', 'CX', '1.15.25.055.00', 2, 3, null),
  ('00000000-0000-4000-a000-000000000001'::uuid, 6, 'Mega G', 'Caldo de galinha Qualimax', 'CX', '1.15.25.060.00', 3, 5, null),
  ('00000000-0000-4000-a000-000000000001'::uuid, 7, 'Mega G', 'Conhaque', 'CX', '9.15.19.003.01', null, null, 'Outras apresentações no sistema: 9.15.19.003.00'),
  ('00000000-0000-4000-a000-000000000001'::uuid, 8, 'Mega G', 'Creme de leite caixinha', 'CX', '1.15.25.080.01', 24, 48, null),
  ('00000000-0000-4000-a000-000000000001'::uuid, 9, 'Mega G', 'Extrato de tomate Cica 4 kg', 'UND', '1.15.25.095.01', 10, 14, 'Outras apresentações no sistema: 1.15.25.095.02'),
  ('00000000-0000-4000-a000-000000000001'::uuid, 10, 'Mega G', 'Farinha de trigo s/ fermento', 'KG', '1.15.25.100.01', 10, 15, null),
  ('00000000-0000-4000-a000-000000000001'::uuid, 11, 'Mega G', 'Leite de coco 500 ml', 'UND', '1.15.25.245.01', 7, 10, 'Outras apresentações no sistema: 1.15.25.245.05, 1.15.25.245.02'),
  ('00000000-0000-4000-a000-000000000001'::uuid, 12, 'Mega G', 'Leite em pó Purelac culinário', 'FD 10 KG', '1.15.15.005.01', null, null, 'Outras apresentações no sistema: 1.15.15.005.02'),
  ('00000000-0000-4000-a000-000000000001'::uuid, 13, 'Mega G', 'Molho de salada sachê', 'CX', '1.15.25.261.00', 1, 2, 'Provável: é o único molho em sachê do cadastro. Confira.'),
  ('00000000-0000-4000-a000-000000000001'::uuid, 14, 'Mega G', 'Mandioca tolete', 'CX 10 KG', '1.15.25.255.01', 20, 40, 'Outras apresentações no sistema: 1.15.25.255.02'),
  ('00000000-0000-4000-a000-000000000001'::uuid, 15, 'Mega G', 'Margarina Amélia 1 kg', 'CX', '1.15.25.260.01', 16, 20, 'Outras apresentações no sistema: 1.15.25.260.02'),
  ('00000000-0000-4000-a000-000000000001'::uuid, 16, 'Mega G', 'Milho verde lata 2 kg', 'UND', '1.15.05.015.02', 48, 60, null),
  ('00000000-0000-4000-a000-000000000001'::uuid, 17, 'Mega G', 'Mostarda em pó', 'PCT 500 GR', '1.15.30.045.01', null, null, 'Outras apresentações no sistema: 1.15.30.045.00'),
  ('00000000-0000-4000-a000-000000000001'::uuid, 18, 'Mega G', 'Curry', 'UND', '1.15.30.020.01', null, null, null),
  ('00000000-0000-4000-a000-000000000001'::uuid, 19, 'Mega G', 'Palito de dente sachê', 'CX', '2.00.00.260.00', 1, 1, null),
  ('00000000-0000-4000-a000-000000000001'::uuid, 20, 'Mega G', 'Pimenta calabresa', 'PCT 500 GR', '1.15.30.065.00', 1, 1, 'No sistema só existe por KG.'),
  ('00000000-0000-4000-a000-000000000001'::uuid, 21, 'Mega G', 'Sal refinado', 'KG', '1.15.25.175.01', 5, 10, null),
  ('00000000-0000-4000-a000-000000000001'::uuid, 22, 'Mega G', 'Sal sachê', 'CX', '1.15.25.185.01', 1, 1, 'Outras apresentações no sistema: 1.15.25.185.00'),
  ('00000000-0000-4000-a000-000000000001'::uuid, 23, 'Mega G', 'Mussarela', 'CX', '1.15.15.025.02', 5, 7, 'Outras apresentações no sistema: 1.15.15.025.00'),
  ('00000000-0000-4000-a000-000000000001'::uuid, 24, 'Mega G', 'Palmito picado', 'CX', '1.15.05.020.01', 14, 21, null),
  ('00000000-0000-4000-a000-000000000001'::uuid, 25, 'Mega G', 'Tomate pelado', 'UND', '1.15.25.190.01', 10, 14, null),
  ('00000000-0000-4000-a000-000000000001'::uuid, 26, 'Mega G', 'Carne seca', 'KG', '1.00.05.010.01', 5, 7, 'Outras apresentações no sistema: 1.00.05.010.00'),
  ('00000000-0000-4000-a000-000000000001'::uuid, 27, 'Consumo interno', 'Pó de café', 'KG', '1.15.10.005.01', 3, 5, null),
  ('00000000-0000-4000-a000-000000000001'::uuid, 28, 'Consumo interno', 'Arroz tipo 1', 'KG', '1.15.10.000.01', 10, 20, null),
  ('00000000-0000-4000-a000-000000000001'::uuid, 29, 'Consumo interno', 'Feijão carioca', 'KG', '1.15.10.015.01', 6, 10, null),
  ('00000000-0000-4000-a000-000000000001'::uuid, 30, 'Consumo interno', 'Suco em pó Qualimax', 'PCT', '1.15.10.025.06', 3, 5, 'Outras apresentações no sistema: 1.15.10.025.05, 1.15.10.025.03, 1.15.10.025.04, 1.15.10.025.01'),
  ('00000000-0000-4000-a000-000000000001'::uuid, 31, 'Consumo interno', 'Feijão preto', 'KG', '1.15.10.020.01', 2, 4, 'Outras apresentações no sistema: 1.15.10.020.00'),
  ('00000000-0000-4000-a000-000000000001'::uuid, 32, 'AG Distribuidora', 'Catchup Quero 1 kg', 'CX', '1.15.25.065.01', 1, 1, null),
  ('00000000-0000-4000-a000-000000000001'::uuid, 33, 'AG Distribuidora', 'Champignon fatiado', 'BD 2 KG', '1.15.05.010.01', 10, 12, 'Outras apresentações no sistema: 1.15.05.010.00'),
  ('00000000-0000-4000-a000-000000000001'::uuid, 34, 'AG Distribuidora', 'Provolone', 'PEÇA', '1.15.15.035.00', 1, 2, null),
  ('00000000-0000-4000-a000-000000000001'::uuid, 35, 'AG Distribuidora', 'Ervas finas', 'PCT', '1.15.25.085.02', 1, 1, 'Outras apresentações no sistema: 1.15.25.085.01'),
  ('00000000-0000-4000-a000-000000000001'::uuid, 36, 'Prime', 'Carne moída', 'KG', '1.00.05.005.01', 12, 24, 'Outras apresentações no sistema: 1.00.05.005.00'),
  ('00000000-0000-4000-a000-000000000001'::uuid, 37, 'Prime', 'Mistura', null, null, 1, 1, null),
  ('00000000-0000-4000-a000-000000000001'::uuid, 38, 'Santa Marina', 'Requeijão cheddar', 'CX 6 UND', '1.15.15.045.01', 12, 18, 'Outras apresentações no sistema: 1.15.15.045.02'),
  ('00000000-0000-4000-a000-000000000001'::uuid, 39, 'Alper', 'M-01 (isopor branco)', 'Fardo 400 un', '2.00.00.010.01', 10, 15, null)
) v(modelo_id, ordem, secao, nome, unidade, codigo, estoque_min, estoque_max, observacao)
where not exists (select 1 from public.listas_itens where modelo_id = '00000000-0000-4000-a000-000000000001'::uuid);

-- deposito: 76 itens
insert into public.listas_itens (modelo_id, ordem, secao, nome, unidade, codigo, estoque_min, estoque_max, observacao)
select * from (values
  ('00000000-0000-4000-a000-000000000002'::uuid, 1, 'Câmara fria', 'Bacalhau desfiado', 'KG', '1.00.20.005.00', null, null, null),
  ('00000000-0000-4000-a000-000000000002'::uuid, 2, 'Câmara fria', 'Camarão 7 barbas', 'KG', '1.00.15.005.02', null, null, 'Outras apresentações no sistema: 1.00.15.005.00'),
  ('00000000-0000-4000-a000-000000000002'::uuid, 3, 'Câmara fria', 'Strogonoff de frango', 'CX', '6.30.05.000.01', null, null, null),
  ('00000000-0000-4000-a000-000000000002'::uuid, 4, 'Câmara fria', 'Strogonoff de carne', 'CX', '6.30.00.000.01', null, null, null),
  ('00000000-0000-4000-a000-000000000002'::uuid, 5, 'Câmara fria', 'Frango grelhado', 'CX', '6.30.05.005.01', null, null, null),
  ('00000000-0000-4000-a000-000000000002'::uuid, 6, 'Câmara fria', 'Bacon', 'CX', '1.00.10.040.01', null, null, null),
  ('00000000-0000-4000-a000-000000000002'::uuid, 7, 'Câmara fria', 'Molho branco', 'CX', '6.25.00.000.03', null, null, null),
  ('00000000-0000-4000-a000-000000000002'::uuid, 8, 'Câmara fria', 'Brócolis', 'PCT', '1.10.00.045.00', null, null, null),
  ('00000000-0000-4000-a000-000000000002'::uuid, 9, 'Câmara fria', 'Cebolinha', 'PCT', '1.10.00.060.01', null, null, null),
  ('00000000-0000-4000-a000-000000000002'::uuid, 10, 'Câmara fria', 'Mistura func', 'PCT', null, null, null, null),
  ('00000000-0000-4000-a000-000000000002'::uuid, 11, 'Câmara fria', 'Alho', 'KG', '1.10.00.030.00', null, null, null),
  ('00000000-0000-4000-a000-000000000002'::uuid, 12, 'Escritório', 'Martine', 'UND', '9.15.05.120.01', 1, 1, null),
  ('00000000-0000-4000-a000-000000000002'::uuid, 13, 'Escritório', 'Noz moscada', 'PCT', '1.15.25.262.00', 1, 1, null),
  ('00000000-0000-4000-a000-000000000002'::uuid, 14, 'Escritório', 'Durex', 'PCT 10 UND', '2.00.00.105.00', 1, 2, null),
  ('00000000-0000-4000-a000-000000000002'::uuid, 15, 'Escritório', 'Vinho branco', 'UND', '9.15.05.241.00', 1, 1, null),
  ('00000000-0000-4000-a000-000000000002'::uuid, 16, 'Escritório', 'Comanda senha Potato', 'UND', '3.00.00.005.00', 1, 1, null),
  ('00000000-0000-4000-a000-000000000002'::uuid, 17, 'Escritório', 'Cartão de ponto', 'PCT', '3.00.00.000.01', 1, 1, null),
  ('00000000-0000-4000-a000-000000000002'::uuid, 18, 'Escritório', 'Rede preta para cabelo', 'PCT 10', '5.00.00.111.00', 1, 1, null),
  ('00000000-0000-4000-a000-000000000002'::uuid, 19, 'Estoque seco', 'Batata palha', 'CX', '1.10.05.005.01', 3, 5, null),
  ('00000000-0000-4000-a000-000000000002'::uuid, 20, 'Estoque seco', 'Batata palha viagem', 'CX', '1.10.05.010.01', 10, 12, null),
  ('00000000-0000-4000-a000-000000000002'::uuid, 21, 'Estoque seco', 'Batata bruta', 'CX', '1.10.05.000.01', 15, 30, null),
  ('00000000-0000-4000-a000-000000000002'::uuid, 22, 'Estoque seco', 'Óleo de cozinha', 'CX', '1.15.25.160.01', 1, 1, null),
  ('00000000-0000-4000-a000-000000000002'::uuid, 23, 'Estoque seco', 'Cebola', 'SACO', '1.10.00.055.00', null, null, null),
  ('00000000-0000-4000-a000-000000000002'::uuid, 24, 'Produtos de limpeza', 'Água sanitária', 'UND', '2.05.00.085.00', 2, 4, null),
  ('00000000-0000-4000-a000-000000000002'::uuid, 25, 'Produtos de limpeza', 'Álcool', 'UND', '2.05.00.010.01', null, null, 'Confira a apresentação: frasco 500 ml, litro, caixa, spray ou gel. Outras apresentações no sistema: 2.05.00.010.00, 2.05.00.010.02, 2.05.00.070.00, 2.05.00.165.00'),
  ('00000000-0000-4000-a000-000000000002'::uuid, 26, 'Produtos de limpeza', 'Bombril', 'UND', '2.05.00.050.00', null, null, 'Outras apresentações no sistema: 2.05.00.050.01, 2.05.00.050.02, 2.05.00.045.00'),
  ('00000000-0000-4000-a000-000000000002'::uuid, 27, 'Produtos de limpeza', 'Desengordurante', 'UND', '2.05.00.135.00', null, null, null),
  ('00000000-0000-4000-a000-000000000002'::uuid, 28, 'Produtos de limpeza', 'Detergente', 'CX', '2.05.00.020.01', 1, 2, 'Outras apresentações no sistema: 2.05.00.020.00'),
  ('00000000-0000-4000-a000-000000000002'::uuid, 29, 'Produtos de limpeza', 'Fósforo', 'FD 24', '2.00.00.200.00', 1, 2, null),
  ('00000000-0000-4000-a000-000000000002'::uuid, 30, 'Produtos de limpeza', 'Limpa alumínio', 'UND', '2.05.00.060.00', null, null, 'Outras apresentações no sistema: 2.05.00.060.01'),
  ('00000000-0000-4000-a000-000000000002'::uuid, 31, 'Produtos de limpeza', 'Limpa forno', 'UND', '2.05.00.055.00', null, null, 'Outras apresentações no sistema: 2.05.00.055.01, 2.05.00.055.02'),
  ('00000000-0000-4000-a000-000000000002'::uuid, 32, 'Produtos de limpeza', 'Rodo', 'UND', '2.05.00.170.00', 1, 1, null),
  ('00000000-0000-4000-a000-000000000002'::uuid, 33, 'Produtos de limpeza', 'Vassoura', 'UND', '2.05.00.100.00', 1, 1, null),
  ('00000000-0000-4000-a000-000000000002'::uuid, 34, 'Produtos de limpeza', 'Sabão em pedra', 'PCT 5 UND', '2.05.00.105.00', null, null, null),
  ('00000000-0000-4000-a000-000000000002'::uuid, 35, 'Produtos de limpeza', 'Pano de chão', 'UND', '2.05.00.150.00', 2, 2, null),
  ('00000000-0000-4000-a000-000000000002'::uuid, 36, 'Produtos de limpeza', 'Sabão em pó', 'UND', '2.05.00.140.00', null, null, null),
  ('00000000-0000-4000-a000-000000000002'::uuid, 37, 'Produtos de limpeza', 'Luva de borracha', 'UND', '2.05.00.175.00', 2, 2, null),
  ('00000000-0000-4000-a000-000000000002'::uuid, 38, 'Produtos de limpeza', 'Saco alvejado', 'UND', '2.00.00.335.00', null, null, 'No sistema aparece como Pano alvejado.'),
  ('00000000-0000-4000-a000-000000000002'::uuid, 39, 'Depósito', 'Avental transparente 1,00 m', 'UN', '2.00.00.000.00', 1, 2, null),
  ('00000000-0000-4000-a000-000000000002'::uuid, 40, 'Depósito', 'Bandeja L600 antiaderente Potato', 'UN', '4.00.00.010.00', null, null, 'Provável: Bandeja Potato. Confira.'),
  ('00000000-0000-4000-a000-000000000002'::uuid, 41, 'Depósito', 'Banderinha', 'CX', null, null, null, null),
  ('00000000-0000-4000-a000-000000000002'::uuid, 42, 'Depósito', 'Bobina plástica 25x35', 'UN', '2.00.00.035.00', 1, 2, null),
  ('00000000-0000-4000-a000-000000000002'::uuid, 43, 'Depósito', 'Bobina plástica 35x50', 'UN', '2.00.00.040.00', 1, 2, null),
  ('00000000-0000-4000-a000-000000000002'::uuid, 44, 'Depósito', 'Bobina térmica', 'CX', '2.00.00.050.01', 1, 2, 'Outras apresentações no sistema: 2.00.00.050.00'),
  ('00000000-0000-4000-a000-000000000002'::uuid, 45, 'Depósito', 'Canudo sachê', 'CX 3.000', '2.00.00.065.00', 1, 2, 'Outras apresentações no sistema: 2.00.00.065.02'),
  ('00000000-0000-4000-a000-000000000002'::uuid, 46, 'Depósito', 'Colher Plastfood', 'CX 250', '2.00.00.075.01', 10, 12, null),
  ('00000000-0000-4000-a000-000000000002'::uuid, 47, 'Depósito', 'Copo 300 ml', 'CX 2.000', '2.00.00.085.01', 1, 2, 'Outras apresentações no sistema: 2.00.00.085.00'),
  ('00000000-0000-4000-a000-000000000002'::uuid, 48, 'Depósito', 'Embalagem delivery', 'CX 600', '2.00.05.000.02', 1, 2, 'Outras apresentações no sistema: 2.00.05.000.00'),
  ('00000000-0000-4000-a000-000000000002'::uuid, 49, 'Depósito', 'Etiqueta Potato', 'Rolo 2.000', '2.00.00.130.00', 1, 2, null),
  ('00000000-0000-4000-a000-000000000002'::uuid, 50, 'Depósito', 'Etiqueta lacre iFood', 'Rolo', '2.00.00.150.00', 1, 2, null),
  ('00000000-0000-4000-a000-000000000002'::uuid, 51, 'Depósito', 'Etiqueta sugestões', 'UND', '2.00.00.155.00', 1, 2, null),
  ('00000000-0000-4000-a000-000000000002'::uuid, 52, 'Depósito', 'Etiquetas produto 50x37', 'Rolo 1.500', '2.00.00.160.00', 1, 2, null),
  ('00000000-0000-4000-a000-000000000002'::uuid, 53, 'Depósito', 'Bucha azul', 'UND', '2.05.00.015.00', 1, 2, 'Provável: Bucha Scotch-Brite. Confira. Outras apresentações no sistema: 2.05.00.015.01, 2.05.00.18C.00'),
  ('00000000-0000-4000-a000-000000000002'::uuid, 54, 'Depósito', 'Fibra verde limpeza pesada', 'PCT 5', '2.05.00.130.00', 1, 2, null),
  ('00000000-0000-4000-a000-000000000002'::uuid, 55, 'Depósito', 'Fibra verde uso geral', 'PCT 5', '2.05.00.120.00', 1, 2, null),
  ('00000000-0000-4000-a000-000000000002'::uuid, 56, 'Depósito', 'Filme plástico 300 m', 'Rolo', '2.00.00.175.00', 1, 2, null),
  ('00000000-0000-4000-a000-000000000002'::uuid, 57, 'Depósito', 'Pote 4 divisórias (prato)', 'CX 100', '2.00.00.295.00', 1, 2, 'Outras apresentações no sistema: 2.00.00.295.01'),
  ('00000000-0000-4000-a000-000000000002'::uuid, 58, 'Depósito', 'Guardanapo emb. Potato', 'CX 2.000', '2.00.00.235.01', 1, 2, 'Outras apresentações no sistema: 2.00.00.235.00'),
  ('00000000-0000-4000-a000-000000000002'::uuid, 59, 'Depósito', 'KCP X 60', 'Rolo 300 m', '2.05.00.090.00', 1, 2, 'No sistema: Wiper Sanno (rolo).'),
  ('00000000-0000-4000-a000-000000000002'::uuid, 60, 'Depósito', 'Kit garfo/faca', 'CX 150', '2.00.00.240.01', 1, 2, null),
  ('00000000-0000-4000-a000-000000000002'::uuid, 61, 'Depósito', 'Luva de vinil G', 'CX 100', '2.00.00.255.01', 1, 2, 'Outras apresentações no sistema: 2.00.00.255.00, 2.00.00.255.02'),
  ('00000000-0000-4000-a000-000000000002'::uuid, 62, 'Depósito', 'Luva de vinil M', 'CX 100', '2.05.00.145.00', null, null, 'Outras apresentações no sistema: 2.05.00.145.01'),
  ('00000000-0000-4000-a000-000000000002'::uuid, 63, 'Depósito', 'Luva plástica descartável', 'PC 100', '2.00.00.245.01', 3, 6, null),
  ('00000000-0000-4000-a000-000000000002'::uuid, 64, 'Depósito', 'Luva térmica', 'UN', '2.00.00.250.00', 3, 3, null),
  ('00000000-0000-4000-a000-000000000002'::uuid, 65, 'Depósito', 'Porta batata', 'Milheiro', '2.00.05.030.02', 4, 6, 'Outras apresentações no sistema: 2.00.05.030.00'),
  ('00000000-0000-4000-a000-000000000002'::uuid, 66, 'Depósito', 'Saco amostra', 'PCT', '2.00.00.340.00', 1, 2, null),
  ('00000000-0000-4000-a000-000000000002'::uuid, 67, 'Depósito', 'Saco de lixo branco 60 L', 'FD 100', '2.05.00.180.00', null, null, 'Atenção: no sistema o de 60 L é PRETO. Não existe branco 60 L.'),
  ('00000000-0000-4000-a000-000000000002'::uuid, 68, 'Depósito', 'Saco de lixo branco 100 L', 'FD 100', '2.05.00.115.00', 1, 2, null),
  ('00000000-0000-4000-a000-000000000002'::uuid, 69, 'Depósito', 'Saco iFood M', 'FD 100', '2.00.00.380.00', 2, 3, 'Outras apresentações no sistema: 2.00.00.380.01'),
  ('00000000-0000-4000-a000-000000000002'::uuid, 70, 'Depósito', 'Saco iFood P', 'FD 100', '2.00.00.385.01', 3, 5, 'Outras apresentações no sistema: 2.00.00.385.00'),
  ('00000000-0000-4000-a000-000000000002'::uuid, 71, 'Depósito', 'Saco iFood sobremesa', 'FD 100', '2.00.00.390.01', 1, 2, 'Outras apresentações no sistema: 2.00.00.390.00'),
  ('00000000-0000-4000-a000-000000000002'::uuid, 72, 'Depósito', 'Saco plástico 10x20', 'PCT 1 KG', '2.00.00.400.00', 1, 2, null),
  ('00000000-0000-4000-a000-000000000002'::uuid, 73, 'Depósito', 'Sacola plástica bebida', 'PCT', '2.00.00.405.00', 1, 2, 'Provável: Sacola plástica (genérica). Confira.'),
  ('00000000-0000-4000-a000-000000000002'::uuid, 74, 'Depósito', 'Sacola plástica Potato', 'FD 2.500', '2.00.00.410.00', 1, 2, 'Outras apresentações no sistema: 2.00.00.410.01'),
  ('00000000-0000-4000-a000-000000000002'::uuid, 75, 'Depósito', 'Touca branca', 'PCT 100', '2.00.00.425.01', 1, 2, 'No sistema: Touca falso tecido. Outras apresentações no sistema: 2.00.00.425.00'),
  ('00000000-0000-4000-a000-000000000002'::uuid, 76, 'Depósito', 'Saco de lixo 15 L', null, '2.05.00.025.00', 1, 2, 'Não existe 15 L no sistema. Os mais próximos são 20 L branco e 30 L. Outras apresentações no sistema: 2.05.00.18B.00')
) v(modelo_id, ordem, secao, nome, unidade, codigo, estoque_min, estoque_max, observacao)
where not exists (select 1 from public.listas_itens where modelo_id = '00000000-0000-4000-a000-000000000002'::uuid);

commit;
