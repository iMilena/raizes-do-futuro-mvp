/* ---------------------------------------------------------------------------
   O app de campo.

   Uma linha reta: início, foto, material, peso, confere, guardado. Sem menu, sem
   aba, sem tela de configuração. Voltar existe em todo passo, porque errar o
   toque com dedo molhado é regra, não exceção.

   Este componente cuida de estado de tela e de efeitos do navegador (câmera,
   rede, GPS). A evidência em si é montada em `registro-de-campo.ts`, que não
   sabe o que é React e por isso pode ser testado de verdade.
--------------------------------------------------------------------------- */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BancoLocal } from '../armazenamento/bd.js';
import type { RegistroGuardado } from '../armazenamento/bd.js';
import { aplicarRetencao, DIAS_RETENCAO_PADRAO } from '../armazenamento/retencao.js';
import { IdentidadeDispositivo } from '../identidade/chave-dispositivo.js';
import { pseudonimoDe } from '../identidade/pseudonimo.js';
import { classificadorPadrao } from '../ia/classificador.js';
import type { Classificacao } from '../ia/classificador.js';
import { calcularPHash, reduzirParaCinza } from '../antifraude/phash.js';
import { estimarOcupacaoDaImagem } from '../antifraude/ocupacao.js';
import { Sincronizador } from '../sincronizacao/sincronizador.js';
import { lerConfigNuvem, TransporteSupabase } from '../nuvem/supabase.js';
import type { ConfigNuvem } from '../nuvem/supabase.js';
import { enviarFotosPendentes } from '../sincronizacao/fotos.js';
import * as auth from '../../lib/auth.js';
import type { Sessao } from '../../lib/auth.js';
import { devolverAFilaOQueNuncaSubiu } from '../sincronizacao/reenvio.js';
import { lerPosicao, registrarColeta } from './registro-de-campo.js';
import { CONFIG_PADRAO } from '../antifraude/deteccoes.js';
import type { ClasseMaterial, SituacaoFila, Sinalizacao } from '../dominio/tipos.js';
import TelaFoto from './telas/TelaFoto.js';
import TelaMaterial from './telas/TelaMaterial.js';
import TelaPeso, { pesoValido, textoParaPeso } from './telas/TelaPeso.js';
import { TelaConfirmacao, TelaSucesso } from './telas/TelaFim.js';
import { TelaFila, TelaInicio } from './telas/TelaInicio.js';
import TelaExportar from './telas/TelaExportar.js';
import TelaEntrar from './telas/TelaEntrar.js';
import type { EstadoExportacao } from './telas/TelaExportar.js';
import { exportarColetas } from '../exportacao/exportar-coletas.js';
import type { Exportacao } from '../exportacao/exportar-coletas.js';
import {
  compartilharArquivo, podeCompartilharArquivo, prepararFotoParaTreino, salvarArquivo,
} from '../exportacao/foto-para-treino.js';

type Passo = 'inicio' | 'foto' | 'material' | 'peso' | 'confere' | 'pronto' | 'fila' | 'exportar' | 'entrar';

/** Onde o aparelho lembra quando exportou pela última vez. Não é dado de coleta. */
const CHAVE_ULTIMA_EXPORTACAO = 'raizes-validacao:ultima-exportacao';

function lerUltimaExportacao(): string | null {
  try { return localStorage.getItem(CHAVE_ULTIMA_EXPORTACAO); } catch { return null; }
}

/** Dias até a retenção apagar a foto mais antiga, ou null se não há foto. */
function diasAteApagar(maisAntiga: string | null, agora = Date.now()): number | null {
  if (!maisAntiga) return null;
  const idadeDias = Math.floor((agora - new Date(maisAntiga).getTime()) / 86_400_000);
  return DIAS_RETENCAO_PADRAO - idadeDias;
}

const PASSOS_VISIVEIS: Partial<Record<Passo, string>> = {
  foto: '1 de 3', material: '2 de 3', peso: '3 de 3',
};

/**
 * Quem está usando o aparelho.
 *
 * No piloto, um aparelho é de um coletor, e a configuração entra uma vez na
 * instalação. Tela de login em campo seria uma barreira diária para resolver um
 * problema que o piloto não tem.
 */
const COLETOR_PADRAO = import.meta.env['VITE_COLETOR_ID'] ?? 'BOI-001';
const PONTO_PADRAO = import.meta.env['VITE_PONTO_COLETA'] ?? 'ponto-cueira';

export default function AppCampo() {
  const [passo, setPasso] = useState<Passo>('inicio');
  const [banco, setBanco] = useState<BancoLocal | null>(null);
  const [identidade, setIdentidade] = useState<IdentidadeDispositivo | null>(null);
  const [pseudonimo, setPseudonimo] = useState<string>('');

  const [foto, setFoto] = useState<File | null>(null);
  const [previa, setPrevia] = useState<string | null>(null);
  const [analisando, setAnalisando] = useState(false);
  const [evidenciaFoto, setEvidenciaFoto] = useState<{ pHash: string; ocupacao: number | null } | null>(null);
  const [sugestao, setSugestao] = useState<Classificacao | null>(null);
  const [material, setMaterial] = useState<ClasseMaterial | null>(null);
  const [pesoTexto, setPesoTexto] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [sinalizacoes, setSinalizacoes] = useState<Sinalizacao[]>([]);

  const [contagem, setContagem] = useState<Record<SituacaoFila, number>>({
    pendente: 0, enviando: 0, enviado: 0, falhou: 0,
  });
  const [registros, setRegistros] = useState<RegistroGuardado[]>([]);
  const [situacoes, setSituacoes] = useState<Map<string, SituacaoFila>>(new Map());
  const [online, setOnline] = useState(navigator.onLine);
  const [sincronizando, setSincronizando] = useState(false);

  const [fotosGuardadas, setFotosGuardadas] = useState<{ quantidade: number; maisAntiga: string | null }>({
    quantidade: 0, maisAntiga: null,
  });
  const [estadoExportacao, setEstadoExportacao] = useState<EstadoExportacao>({ fase: 'parado' });
  const [ultimaExportacao, setUltimaExportacao] = useState<string | null>(lerUltimaExportacao);
  const exportacao = useRef<Exportacao | null>(null);
  const podeCompartilhar = useMemo(() => podeCompartilharArquivo(), []);

  const [nuvem, setNuvem] = useState<ConfigNuvem | null>(null);
  const [fotosAEnviar, setFotosAEnviar] = useState(0);
  const [sessao, setSessao] = useState<Sessao | null>(() => auth.atual());
  const [entrando, setEntrando] = useState(false);
  const [erroEntrar, setErroEntrar] = useState<string | null>(null);

  const classificador = useMemo(() => classificadorPadrao(), []);
  const sincronizador = useRef<Sincronizador | null>(null);

  /* Só envia com projeto configurado E alguém da operação conectado. Sem isso a
     coleta fica na fila, "a enviar", que é a verdade: ela não saiu do celular. */
  const podeEnviar = Boolean(nuvem && sessao?.refresh_token && sessao.papel);

  useEffect(() => auth.aoMudar(setSessao), []);

  /* ------------------------------------------------------------ abertura --- */

  useEffect(() => {
    let vivo = true;
    (async () => {
      const aberto = await BancoLocal.abrir();
      const id = await IdentidadeDispositivo.carregar(aberto);
      const pseudo = await pseudonimoDe(COLETOR_PADRAO);
      if (!vivo) return;

      setBanco(aberto);
      setIdentidade(id);
      setPseudonimo(pseudo);

      /* Retenção das fotos, na abertura. É o único momento com garantia de
         execução no celular do catador: tarefa de fundo em PWA não tem. */
      void aplicarRetencao(aberto).then(({ apagadas }) => {
        if (apagadas > 0) console.info(`[validação] ${apagadas} foto(s) apagadas pelo prazo de retenção`);
      });
      /* O transporte é a base compartilhada (Supabase), e só existe quando o site
         tem projeto configurado. Sem ele, nada sai do aparelho. */
      const cfg = await lerConfigNuvem();
      if (!vivo) return;
      setNuvem(cfg);
      if (cfg) sincronizador.current = new Sincronizador(aberto, new TransporteSupabase(cfg));

      // O modelo carrega em segundo plano: a primeira tela não espera por ele.
      void classificador.iniciar();
    })();
    return () => { vivo = false; };
  }, [classificador]);

  const atualizarResumo = useCallback(async (bancoAtual: BancoLocal) => {
    setContagem(await bancoAtual.contarFila());
    const lista = await bancoAtual.registrosRecentes(50);
    setRegistros(lista);
    const itens = await bancoAtual.itensDaFila();
    setSituacoes(new Map(itens.map(i => [i.id, i.situacao])));
    setFotosGuardadas(await bancoAtual.resumoFotos());
    setFotosAEnviar((await bancoAtual.fotosNaoEnviadas()).length);
  }, []);

  useEffect(() => {
    if (banco) void atualizarResumo(banco);
  }, [banco, atualizarResumo]);

  /* --------------------------------------------------------------- rede --- */

  const sincronizar = useCallback(async (opcoes: { manual?: boolean } = {}) => {
    if (!banco || !sincronizador.current || sincronizando || !podeEnviar) return;
    setSincronizando(true);
    try {
      /* Uma vez por aparelho: o que a versão antiga marcou como "enviado" sem
         enviar volta para a fila. */
      await devolverAFilaOQueNuncaSubiu(banco);
      /* Tocar em "Enviar agora" é uma pessoa pedindo nova tentativa: o que tinha
         desistido depois de várias falhas volta para a fila. */
      if (opcoes.manual) {
        const falharam = await banco.itensDaFila('falhou');
        if (falharam.length > 0) {
          await banco.atualizarItensFila(falharam.map(i => ({ ...i, situacao: 'pendente' as const, tentativas: 0 })));
        }
      }
      const resultado = await sincronizador.current.sincronizar();
      if (resultado.erro) console.warn('[sincronização]', resultado.erro);
      /* Fotos depois dos registros: a base só aceita a foto de coleta que já
         está lá em nome de quem envia. E só com o envio de fotos ligado. */
      if (nuvem?.enviarFotos) {
        const fotos = await enviarFotosPendentes(banco, nuvem, { preparar: prepararFotoParaTreino });
        if (fotos.erro) console.warn('[fotos]', fotos.erro);
      }
      await atualizarResumo(banco);
    } finally {
      setSincronizando(false);
    }
  }, [banco, nuvem, sincronizando, podeEnviar, atualizarResumo]);

  // Ao abrir, e logo depois de entrar: se tem rede, já sobe o que estava esperando.
  useEffect(() => {
    if (banco && podeEnviar && navigator.onLine) void sincronizar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [banco, podeEnviar]);

  /* ------------------------------------------------------------- conta --- */

  const entrar = useCallback(async (email: string, senha: string) => {
    if (!nuvem) return;
    setEntrando(true);
    setErroEntrar(null);
    try {
      await auth.entrar(nuvem, email, senha);
      setPasso('inicio');
    } catch (e) {
      setErroEntrar(e instanceof Error ? e.message : String(e));
      // Entrou sem papel: a sessão não serve para enviar, então não fica.
      if ((e as { semPapel?: boolean }).semPapel) await auth.sair(nuvem);
    } finally {
      setEntrando(false);
    }
  }, [nuvem]);

  const sair = useCallback(async () => {
    if (nuvem) await auth.sair(nuvem);
  }, [nuvem]);

  useEffect(() => {
    const entrou = () => { setOnline(true); void sincronizar(); };
    const saiu = () => setOnline(false);
    window.addEventListener('online', entrou);
    window.addEventListener('offline', saiu);
    return () => {
      window.removeEventListener('online', entrou);
      window.removeEventListener('offline', saiu);
    };
  }, [sincronizar]);

  /* --------------------------------------------------------------- foto --- */

  const aoEscolherFoto = useCallback(async (arquivo: File) => {
    setFoto(arquivo);
    setPrevia(anterior => {
      if (anterior) URL.revokeObjectURL(anterior);
      return URL.createObjectURL(arquivo);
    });
    setAnalisando(true);
    setSugestao(null);
    setEvidenciaFoto(null);

    const bitmap = await createImageBitmap(arquivo);
    try {
      // pHash e ocupação primeiro: são baratos e não dependem do modelo, então
      // a evidência antifraude existe mesmo se a classificação falhar.
      const pHash = calcularPHash(reduzirParaCinza(bitmap));
      const ocupacao = estimarOcupacaoDaImagem(bitmap);
      setEvidenciaFoto({ pHash, ocupacao });

      const resultado = await classificador.classificar(bitmap);
      setSugestao(resultado);
      if (resultado) setMaterial(resultado.classe);
    } finally {
      bitmap.close();
      setAnalisando(false);
    }
  }, [classificador]);

  /* ------------------------------------------------------------- guardar --- */

  const salvar = useCallback(async () => {
    if (!banco || !identidade || !foto || !evidenciaFoto || !material) return;
    setSalvando(true);
    try {
      const posicao = await lerPosicao();
      const resultado = await registrarColeta({
        foto,
        pHash: evidenciaFoto.pHash,
        ocupacaoQuadro: evidenciaFoto.ocupacao,
        classeSugerida: sugestao?.classe ?? material,
        // Sem modelo, a confiança é a da pessoa que estava lá, e isso é
        // registrado como 1 com correção humana marcada.
        confianca: sugestao?.confianca ?? 1,
        classeFinal: material,
        versaoModelo: sugestao?.versaoModelo ?? 'sem-modelo',
        pesoKg: textoParaPeso(pesoTexto),
        pontoColetaId: PONTO_PADRAO,
        coletorPseudonimo: pseudonimo,
        posicao,
      }, banco, identidade, {
        // Um limiar só: o que deixa a tela em dúvida é o que manda para conferência.
        configDeteccao: { ...CONFIG_PADRAO, confiancaMinima: classificador.limiar },
      });

      setSinalizacoes(resultado.sinalizacoes);
      setPasso('pronto');
      await atualizarResumo(banco);
      if (navigator.onLine) void sincronizar();
    } finally {
      setSalvando(false);
    }
  }, [banco, identidade, foto, evidenciaFoto, material, sugestao, pesoTexto, pseudonimo,
      classificador, atualizarResumo, sincronizar]);

  const limpar = useCallback(() => {
    setFoto(null);
    setPrevia(anterior => { if (anterior) URL.revokeObjectURL(anterior); return null; });
    setEvidenciaFoto(null);
    setSugestao(null);
    setMaterial(null);
    setPesoTexto('');
    setSinalizacoes([]);
  }, []);

  /* ------------------------------------------------------------ exportar --- */

  const abrirExportar = useCallback(() => {
    exportacao.current = null;
    setEstadoExportacao({ fase: 'parado' });
    setPasso('exportar');
  }, []);

  const prepararExportacao = useCallback(async () => {
    if (!banco) return;
    setEstadoExportacao({ fase: 'preparando', feitas: 0, total: 0 });
    try {
      const pronta = await exportarColetas(banco, {
        prepararFoto: prepararFotoParaTreino,
        aoProgredir: (feitas, total) => setEstadoExportacao({ fase: 'preparando', feitas, total }),
      });
      exportacao.current = pronta;
      setEstadoExportacao({
        fase: 'pronto', resumo: pronta.resumo, nomeArquivo: pronta.nomeArquivo, entregue: null,
      });
    } catch (erro) {
      console.error('[exportação]', erro);
      setEstadoExportacao({
        fase: 'erro',
        mensagem: 'Pode faltar espaço no celular. Feche outros aplicativos e tente de novo.',
      });
    }
  }, [banco]);

  const entregarExportacao = useCallback(async (como: 'compartilhar' | 'salvar') => {
    const pronta = exportacao.current;
    if (!pronta) return;
    const resultado = como === 'compartilhar'
      ? await compartilharArquivo(pronta.arquivo, pronta.nomeArquivo)
      : salvarArquivo(pronta.arquivo, pronta.nomeArquivo);
    if (resultado === 'cancelado') return;

    const agora = new Date().toISOString();
    try { localStorage.setItem(CHAVE_ULTIMA_EXPORTACAO, agora); } catch { /* modo privado */ }
    setUltimaExportacao(agora);
    setEstadoExportacao(estado => estado.fase === 'pronto' ? { ...estado, entregue: resultado } : estado);
  }, []);

  /* --------------------------------------------------------------- telas --- */

  const conteudo = () => {
    switch (passo) {
      case 'foto':
        return (
          <TelaFoto
            previa={previa}
            analisando={analisando}
            aoEscolherFoto={arquivo => { void aoEscolherFoto(arquivo); }}
            aoContinuar={() => setPasso('material')}
            aoCancelar={() => { limpar(); setPasso('inicio'); }}
          />
        );

      case 'material':
        return (
          <TelaMaterial
            sugestao={sugestao
              ? { classe: sugestao.classe, confianca: sugestao.confianca, confiavel: sugestao.confiavel }
              : null}
            motivoSemModelo={classificador.motivoIndisponivel}
            escolhido={material}
            aoEscolher={setMaterial}
            aoConfirmar={() => setPasso('peso')}
            aoVoltar={() => setPasso('foto')}
          />
        );

      case 'peso':
        return (
          <TelaPeso
            material={material ?? 'outros'}
            valor={pesoTexto}
            aoDigitar={setPesoTexto}
            aoConfirmar={() => setPasso('confere')}
            aoVoltar={() => setPasso('material')}
          />
        );

      case 'confere':
        return (
          <TelaConfirmacao
            material={material ?? 'outros'}
            pesoTexto={pesoTexto}
            pontoColetaId={PONTO_PADRAO}
            salvando={salvando}
            aoSalvar={() => { void salvar(); }}
            aoVoltar={() => setPasso('peso')}
          />
        );

      case 'pronto':
        return (
          <TelaSucesso
            pesoTexto={pesoTexto}
            material={material ?? 'outros'}
            sinalizacoes={sinalizacoes}
            aoNovaColeta={() => { limpar(); setPasso('foto'); }}
            aoVerFila={() => { limpar(); setPasso('fila'); }}
          />
        );

      case 'fila':
        return (
          <TelaFila
            registros={registros}
            situacoes={situacoes}
            aoVoltar={() => setPasso('inicio')}
            aoExportar={abrirExportar}
          />
        );

      case 'entrar':
        return (
          <TelaEntrar
            entrando={entrando}
            erro={erroEntrar}
            aoEntrar={(email, senha) => { void entrar(email, senha); }}
            aoVoltar={() => setPasso('inicio')}
          />
        );

      case 'exportar':
        return (
          <TelaExportar
            estado={estadoExportacao}
            fotosGuardadas={fotosGuardadas.quantidade}
            diasAteApagar={diasAteApagar(fotosGuardadas.maisAntiga)}
            ultimaExportacao={ultimaExportacao}
            podeCompartilhar={podeCompartilhar}
            aoPreparar={() => { void prepararExportacao(); }}
            aoCompartilhar={() => { void entregarExportacao('compartilhar'); }}
            aoSalvar={() => { void entregarExportacao('salvar'); }}
            aoVoltar={() => { exportacao.current = null; setPasso('inicio'); }}
          />
        );

      default:
        return (
          <TelaInicio
            contagem={contagem}
            online={online}
            sincronizando={sincronizando}
            aoRegistrar={() => { limpar(); setPasso('foto'); }}
            aoSincronizar={() => { void sincronizar({ manual: true }); }}
            aoVerFila={() => setPasso('fila')}
            diasAteApagar={diasAteApagar(fotosGuardadas.maisAntiga)}
            aoExportar={abrirExportar}
            conta={{
              nuvemConfigurada: nuvem !== null,
              nome: podeEnviar ? (sessao?.papel?.nome ?? sessao?.usuario.email ?? null) : null,
              fotosAEnviar: nuvem?.enviarFotos ? fotosAEnviar : null,
            }}
            aoEntrar={() => { setErroEntrar(null); setPasso('entrar'); }}
            aoSair={() => { void sair(); }}
          />
        );
    }
  };

  const pendentes = contagem.pendente + contagem.enviando;

  return (
    <div className="campo">
      <header className="campo-topo">
        <h1>Coleta</h1>
        {PASSOS_VISIVEIS[passo] && <span className="campo-passo">{PASSOS_VISIVEIS[passo]}</span>}
        <span className="campo-estado">
          <span className={'bolinha' + (online ? '' : ' offline')} />
          {online ? (pendentes > 0 ? `${pendentes} a enviar` : 'em dia') : 'sem internet'}
        </span>
      </header>

      {banco ? conteudo() : <div className="campo-corpo"><p className="campo-dica">Abrindo…</p></div>}
    </div>
  );
}

// Peso válido é conferido na tela; reexportado aqui para o teste do fluxo.
export { pesoValido };
