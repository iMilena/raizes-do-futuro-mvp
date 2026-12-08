/* Tipos de auth.js, para o módulo de Validação de Coleta (TypeScript) usar a
   MESMA sessão do resto do app, em vez de ter um login seu. O painel, o app de
   campo e a tela de revisão estão no mesmo domínio: quem entrou num, entrou em
   todos. */

export interface ConfigSupabase {
  url: string;
  anonKey: string;
}

export interface PapelSessao {
  papel: 'coletor' | 'validador' | 'gestor';
  nome: string;
  organizacao?: string | null;
  signatario?: string | null;
}

export interface Sessao {
  access_token: string;
  refresh_token: string;
  expira_em: number;
  usuario: { id: string; email: string };
  papel: PapelSessao | null;
}

export function restaurar(): Sessao | null;
export function atual(): Sessao | null;
export function logado(): boolean;
export function aoMudar(_fn: (_s: Sessao | null) => void): () => void;
/** @throws Error com mensagem em português; `semPapel` quando falta a linha em `papeis` */
export function entrar(_cfg: ConfigSupabase, _email: string, _senha: string): Promise<Sessao>;
export function token(_cfg: ConfigSupabase): Promise<string | null>;
export function sair(_cfg: ConfigSupabase): Promise<void>;
export function _definirSessao(_s: Sessao | null): void;
