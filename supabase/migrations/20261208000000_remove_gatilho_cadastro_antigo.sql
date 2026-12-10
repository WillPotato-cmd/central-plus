-- Central+ · remove o gatilho de cadastro do sistema antigo
--
-- O gatilho on_auth_user_created (função handle_new_user) criava uma ficha em
-- public.usuarios com cargo **Diretoria** para todo login novo. Isso:
--   • quebrava o cadastro pela tela (erro "duplicate key ... usuarios_pkey");
--   • daria acesso de Diretoria a qualquer conta criada fora da tela.
-- No Central+ quem cria a ficha é a função admin-create-user, com o cargo escolhido.
-- Pode rodar de novo sem problema.

drop trigger if exists on_auth_user_created on auth.users;
drop function if exists public.handle_new_user();

-- Conferência: contas com cargo Diretoria (veja se todas deveriam ter esse acesso)
select u.nome, u.email, u.ativo, a.created_at as criado_em, a.last_sign_in_at as ultimo_login
  from public.usuarios u
  join auth.users a on a.id = u.id
 where u.tag = 'Diretoria'
 order by a.created_at;
