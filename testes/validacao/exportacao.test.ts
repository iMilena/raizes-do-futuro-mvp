/* ---------------------------------------------------------------------------
   Exportação das coletas para o retreino da IA.

   O que quebra em silêncio aqui, e por isso tem teste:
   · ZIP que o gerador acha certo e o descompactador não abre. O leitor abaixo é
     independente do gerador, e o CRC é conferido pelo zlib do Node.
   · foto na pasta do material errado: ensina o modelo errado, sem erro nenhum.
   · demonstração no meio dos dados reais.
   · foto original (com EXIF) entrando quando a preparação falha.
--------------------------------------------------------------------------- */
import 'fake-indexeddb/auto';
import { crc32 as crc32Node } from 'node:zlib';
import { beforeEach, describe, expect, it } from 'vitest';
import { BancoLocal } from '../../src/validacao/armazenamento/bd.js';
import { IdentidadeDispositivo } from '../../src/validacao/identidade/chave-dispositivo.js';
import { pseudonimoDe } from '../../src/validacao/identidade/pseudonimo.js';
import { registrarColeta } from '../../src/validacao/campo/registro-de-campo.js';
import type { RascunhoColeta } from '../../src/validacao/campo/registro-de-campo.js';
import { semearDemonstracao } from '../../src/validacao/revisao/dados-de-demonstracao.js';
import { exportarColetas, PASTA_FOTOS } from '../../src/validacao/exportacao/exportar-coletas.js';
import type { PrepararFoto } from '../../src/validacao/exportacao/exportar-coletas.js';
import { crc32, montarZip } from '../../src/validacao/exportacao/zip.js';

/* ------------------------------------------------------ leitor de ZIP --- */

interface ArquivoLido { nome: string; dados: Uint8Array; crc: number }

function lerZip(bytes: Uint8Array): ArquivoLido[] {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const fim = bytes.length - 22;
  expect(v.getUint32(fim, true)).toBe(0x06054b50);
  const total = v.getUint16(fim + 10, true);
  let p = v.getUint32(fim + 16, true);
  const decodificador = new TextDecoder('utf-8', { fatal: true });
  const arquivos: ArquivoLido[] = [];

  for (let i = 0; i < total; i++) {
    expect(v.getUint32(p, true)).toBe(0x02014b50);
    expect(v.getUint16(p + 8, true) & 0x0800).toBe(0x0800);
    const crc = v.getUint32(p + 16, true);
    const tamanho = v.getUint32(p + 24, true);
    const tamNome = v.getUint16(p + 28, true);
    const local = v.getUint32(p + 42, true);
    const nome = decodificador.decode(bytes.subarray(p + 46, p + 46 + tamNome));

    expect(v.getUint32(local, true)).toBe(0x04034b50);
    const inicio = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    const dados = bytes.subarray(inicio, inicio + tamanho);
    expect(crc32Node(dados)).toBe(crc);
    arquivos.push({ nome, dados, crc });
    p += 46 + tamNome + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  return arquivos;
}

async function bytesDe(blob: Blob): Promise<Uint8Array> {
  return new Uint8Array(await blob.arrayBuffer());
}

describe('zip', () => {
  it('confere o CRC com o do zlib', () => {
    for (const texto of ['', 'a', 'Raízes do Futuro', 'x'.repeat(10_000)]) {
      const dados = new TextEncoder().encode(texto);
      expect(crc32(dados)).toBe(crc32Node(dados));
    }
  });

  it('gera um arquivo que um leitor independente abre, com nome acentuado', async () => {
    const enc = new TextEncoder();
    const zip = montarZip([
      { nome: 'papelão/um.txt', dados: enc.encode('primeiro') },
      { nome: 'vazio.txt', dados: new Uint8Array(0) },
      { nome: 'b/c/d.bin', dados: new Uint8Array([0, 255, 1, 254]) },
    ]);
    const lidos = lerZip(await bytesDe(zip));
    expect(lidos.map(a => a.nome)).toEqual(['papelão/um.txt', 'vazio.txt', 'b/c/d.bin']);
    expect(new TextDecoder().decode(lidos[0]!.dados)).toBe('primeiro');
    expect([...lidos[2]!.dados]).toEqual([0, 255, 1, 254]);
  });
});

/* -------------------------------------------------------- exportação --- */

let banco: BancoLocal;
let identidade: IdentidadeDispositivo;
let contador = 0;
let sequenciaId = 0;

beforeEach(async () => {
  banco = await BancoLocal.abrir(`exportacao-${++contador}`);
  identidade = await IdentidadeDispositivo.carregar(banco);
  sequenciaId = 0;
});

const fotoFalsa = (texto: string) => new Blob([texto], { type: 'image/jpeg' });
const semMudar: PrepararFoto = async foto => foto;
const FUSO = 'America/Bahia';

async function coletar(quando: string, mudancas: Partial<RascunhoColeta> = {}) {
  const rascunho: RascunhoColeta = {
    foto: fotoFalsa(`foto ${quando}`),
    pHash: (++sequenciaId).toString(16).padStart(16, 'a'),
    ocupacaoQuadro: 0.45,
    classeSugerida: 'PET',
    confianca: 0.93,
    classeFinal: 'PET',
    versaoModelo: 'mobilenetv3_small-padrao-e12',
    pesoKg: 12.5,
    pontoColetaId: 'ponto-cueira',
    coletorPseudonimo: await pseudonimoDe('BOI-001'),
    posicao: { lat: -13.6320, lng: -38.9170 },
    ...mudancas,
  };
  return registrarColeta(rascunho, banco, identidade, {
    agora: () => new Date(quando),
    novoId: () => `3f2504e0-4f89-41d3-9a0c-0305e82c${String(sequenciaId).padStart(4, '0')}`,
  });
}

function planilhaDe(arquivos: ArquivoLido[]): string[][] {
  const csv = arquivos.find(a => a.nome.startsWith('planilhas/'));
  expect(csv).toBeDefined();
  const texto = new TextDecoder('utf-8', { ignoreBOM: true }).decode(csv!.dados);
  expect(texto.startsWith('﻿')).toBe(true);
  return texto.slice(1).trim().split('\r\n').map(l => l.split(';'));
}

describe('exportar coletas', () => {
  it('põe cada foto na pasta do material que ficou valendo, não no que a IA sugeriu', async () => {
    await coletar('2026-12-01T13:05:00.000Z');
    // A IA disse PET, o catador corrigiu para vidro: é foto de vidro.
    await coletar('2026-12-01T14:10:00.000Z', { classeSugerida: 'PET', classeFinal: 'vidro', confianca: 0.61 });

    const { arquivo, resumo } = await exportarColetas(banco, { prepararFoto: semMudar, fusoHorario: FUSO });
    const nomes = lerZip(await bytesDe(arquivo)).map(a => a.nome);

    expect(nomes).toContain(`${PASTA_FOTOS}/PET/2026-12-01_1005_3f2504e0.jpg`);
    expect(nomes).toContain(`${PASTA_FOTOS}/vidro/2026-12-01_1110_3f2504e0.jpg`);
    expect(nomes).toContain('LEIA-ME.txt');
    expect(resumo).toMatchObject({ coletas: 2, fotos: 2, corrigidas: 1, semFoto: 0 });
    expect(resumo.porMaterial).toMatchObject({ PET: 1, vidro: 1, aluminio: 0 });
  });

  it('a foto no ZIP é a que a preparação devolveu', async () => {
    await coletar('2026-12-01T13:05:00.000Z');
    const preparada = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    const { arquivo } = await exportarColetas(banco, {
      prepararFoto: async () => new Blob([preparada], { type: 'image/jpeg' }),
    });
    const foto = lerZip(await bytesDe(arquivo)).find(a => a.nome.endsWith('.jpg'));
    expect([...foto!.dados]).toEqual([...preparada]);
  });

  it('uma linha de planilha por coleta, com o que a avaliação da IA precisa', async () => {
    await coletar('2026-12-01T13:05:00.000Z', { pesoKg: 3.75, ocupacaoQuadro: 0.123 });
    await coletar('2026-12-01T14:10:00.000Z', { classeSugerida: 'aluminio', classeFinal: 'papelao', confianca: 0.512 });

    const { arquivo } = await exportarColetas(banco, { prepararFoto: semMudar, fusoHorario: FUSO });
    const [cabecalho, primeira, segunda] = planilhaDe(lerZip(await bytesDe(arquivo)));

    const coluna = (linha: string[] | undefined, nome: string) => linha![cabecalho!.indexOf(nome)];
    expect(cabecalho).toContain('material_sugerido_ia');
    expect(coluna(primeira, 'data')).toBe('2026-12-01');
    expect(coluna(primeira, 'hora')).toBe('10:05');
    expect(coluna(primeira, 'peso_kg')).toBe('3,75');
    expect(coluna(primeira, 'ocupacao_quadro_pct')).toBe('12,3');
    expect(coluna(primeira, 'confianca_ia_pct')).toBe('93,0');
    expect(coluna(primeira, 'corrigido_pelo_catador')).toBe('não');
    expect(coluna(segunda, 'material_sugerido_ia')).toBe('aluminio');
    expect(coluna(segunda, 'material_final')).toBe('papelao');
    expect(coluna(segunda, 'corrigido_pelo_catador')).toBe('sim');
  });

  it('não leva pseudônimo do coletor nem posição', async () => {
    const pseudonimo = await pseudonimoDe('BOI-001');
    const { registro } = await coletar('2026-12-01T13:05:00.000Z');

    const { arquivo } = await exportarColetas(banco, { prepararFoto: semMudar });
    const textos = lerZip(await bytesDe(arquivo))
      .filter(a => !a.nome.endsWith('.jpg'))
      .map(a => new TextDecoder().decode(a.dados))
      .join('\n');

    expect(textos).not.toContain(pseudonimo);
    expect(textos).not.toContain(registro.conteudo.geohash);
    expect(textos).not.toContain('-13.63');
  });

  it('sem modelo carregado, as colunas da IA ficam vazias', async () => {
    await coletar('2026-12-01T13:05:00.000Z', {
      versaoModelo: 'sem-modelo', confianca: 1, classeSugerida: 'vidro', classeFinal: 'vidro',
    });
    const { arquivo } = await exportarColetas(banco, { prepararFoto: semMudar });
    const [cabecalho, linha] = planilhaDe(lerZip(await bytesDe(arquivo)));
    const coluna = (nome: string) => linha![cabecalho!.indexOf(nome)];
    expect(coluna('material_sugerido_ia')).toBe('');
    expect(coluna('confianca_ia_pct')).toBe('');
    expect(coluna('corrigido_pelo_catador')).toBe('');
    expect(coluna('material_final')).toBe('vidro');
  });

  it('deixa a demonstração de fora', async () => {
    await semearDemonstracao(banco, { dia: '2026-12-01', identidade });
    await coletar('2026-12-01T13:05:00.000Z');
    const { arquivo, resumo } = await exportarColetas(banco, { prepararFoto: semMudar });
    expect(resumo.coletas).toBe(1);
    expect(planilhaDe(lerZip(await bytesDe(arquivo)))).toHaveLength(2);
  });

  it('coleta com foto já apagada entra na planilha, sem foto', async () => {
    const { registro } = await coletar('2026-12-01T13:05:00.000Z');
    await banco.apagarFoto(registro.conteudo.id);

    const { arquivo, resumo } = await exportarColetas(banco, { prepararFoto: semMudar });
    const arquivos = lerZip(await bytesDe(arquivo));
    expect(arquivos.some(a => a.nome.endsWith('.jpg'))).toBe(false);
    expect(resumo).toMatchObject({ coletas: 1, fotos: 0, semFoto: 1 });
    const [cabecalho, linha] = planilhaDe(arquivos);
    expect(linha![cabecalho!.indexOf('foto')]).toMatch(/^apagada/);
  });

  it('se a preparação falha, a foto original NÃO entra (pode ter GPS no EXIF)', async () => {
    await coletar('2026-12-01T13:05:00.000Z');
    const { arquivo, resumo } = await exportarColetas(banco, {
      prepararFoto: async () => { throw new Error('imagem corrompida'); },
    });
    expect(lerZip(await bytesDe(arquivo)).some(a => a.nome.endsWith('.jpg'))).toBe(false);
    expect(resumo).toMatchObject({ fotos: 0, fotosIlegiveis: 1 });
  });

  it('o mesmo registro gera o mesmo nome de foto em exportações diferentes', async () => {
    await coletar('2026-12-01T13:05:00.000Z');
    const nomes = async () => lerZip(await bytesDe((await exportarColetas(banco, {
      prepararFoto: semMudar, fusoHorario: FUSO,
      agora: () => new Date(Date.now() + Math.random() * 1e9),
    })).arquivo)).filter(a => a.nome.endsWith('.jpg')).map(a => a.nome);
    expect(await nomes()).toEqual(await nomes());
  });

  it('avisa o progresso foto a foto', async () => {
    await coletar('2026-12-01T13:05:00.000Z');
    await coletar('2026-12-01T13:30:00.000Z');
    const passos: string[] = [];
    await exportarColetas(banco, { prepararFoto: semMudar, aoProgredir: (f, t) => passos.push(`${f}/${t}`) });
    expect(passos).toEqual(['1/2', '2/2']);
  });
});

describe('resumo das fotos guardadas', () => {
  it('conta as fotos e acha a mais antiga', async () => {
    expect(await banco.resumoFotos()).toEqual({ quantidade: 0, maisAntiga: null });
    await coletar('2026-12-01T13:05:00.000Z');
    await coletar('2026-11-20T09:00:00.000Z');
    expect(await banco.resumoFotos()).toEqual({ quantidade: 2, maisAntiga: '2026-11-20T09:00:00.000Z' });
  });
});
