/* ---------------------------------------------------------------------------
   Entrar com o usuário do projeto, uma vez por aparelho.

   Sem isso as coletas ficam guardadas no celular e não chegam à coordenação.
   É uma tela de uma vez só: a sessão fica gravada e se renova sozinha, então o
   catador não vê isto todo dia. Registrar coleta nunca depende de ter entrado.
--------------------------------------------------------------------------- */
import React, { useState } from 'react';

interface Props {
  entrando: boolean;
  erro: string | null;
  aoEntrar: (_email: string, _senha: string) => void;
  aoVoltar: () => void;
}

export default function TelaEntrar({ entrando, erro, aoEntrar, aoVoltar }: Props) {
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const pronto = email.includes('@') && senha.length > 0 && !entrando;

  return (
    <form
      className="campo-form"
      onSubmit={e => { e.preventDefault(); if (pronto) aoEntrar(email.trim(), senha); }}
    >
      <div className="campo-corpo">
        <button type="button" className="botao-voltar" onClick={aoVoltar}>← Voltar</button>
        <h2 className="campo-pergunta">Entrar</h2>
        <p className="campo-dica">
          Use o e-mail e a senha que a coordenação passou. É só uma vez neste celular:
          depois disso, as coletas são enviadas sozinhas quando tiver internet.
        </p>

        <label className="campo-rotulo">
          E-mail
          <input
            className="campo-entrada"
            type="email"
            inputMode="email"
            autoComplete="username"
            autoCapitalize="none"
            value={email}
            onChange={e => setEmail(e.target.value)}
          />
        </label>
        <label className="campo-rotulo">
          Senha
          <input
            className="campo-entrada"
            type="password"
            autoComplete="current-password"
            value={senha}
            onChange={e => setSenha(e.target.value)}
          />
        </label>

        {erro && (
          <div className="aviso" role="alert">
            <b>Não deu para entrar.</b>
            <span>{erro}</span>
          </div>
        )}
      </div>

      <div className="campo-rodape">
        <button type="submit" className="botao botao-principal" disabled={!pronto}>
          {entrando ? 'Entrando…' : 'Entrar'}
        </button>
      </div>
    </form>
  );
}
