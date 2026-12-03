/* ---------------------------------------------------------------------------
   Um ZIP mínimo, sem compressão.

   Por que não uma biblioteca: o app de campo baixa em 3G de ilha, e o que
   precisamos é pouco. As fotos já são JPEG, que não comprime mais nada; a
   planilha é pequena. Então cada arquivo entra "guardado" (método 0), e o
   formato se resume a cabeçalho, bytes e um índice no fim.

   Sem ZIP64: limite de 4 GB e 65.535 arquivos, muito acima de uma exportação
   de coletas (cem fotos reduzidas dão uns 20 MB). Passar disso lança erro em
   vez de gerar um arquivo que abre corrompido.
--------------------------------------------------------------------------- */

export interface EntradaZip {
  /** Caminho dentro do ZIP, com barras normais: `boipeba/PET/foto.jpg`. */
  nome: string;
  dados: Uint8Array<ArrayBuffer>;
  /** Data que o descompactador mostra. Padrão: agora. */
  modificadoEm?: Date;
}

const TABELA_CRC = (() => {
  const tabela = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    tabela[n] = c >>> 0;
  }
  return tabela;
})();

export function crc32(dados: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < dados.length; i++) {
    crc = TABELA_CRC[(crc ^ dados[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Data e hora no formato do MS-DOS, que é o que o ZIP guarda (resolução de 2 s). */
function dataDos(data: Date): { hora: number; dia: number } {
  const ano = Math.max(1980, data.getFullYear());
  return {
    hora: (data.getHours() << 11) | (data.getMinutes() << 5) | Math.floor(data.getSeconds() / 2),
    dia: ((ano - 1980) << 9) | ((data.getMonth() + 1) << 5) | data.getDate(),
  };
}

const LIMITE = 0xffffffff;

export function montarZip(entradas: EntradaZip[]): Blob {
  if (entradas.length > 0xffff) throw new Error('arquivos demais para um ZIP sem ZIP64');

  const codificador = new TextEncoder();
  const partes: BlobPart[] = [];
  const indice: Uint8Array<ArrayBuffer>[] = [];
  let deslocamento = 0;

  for (const entrada of entradas) {
    const nome = codificador.encode(entrada.nome);
    const { hora, dia } = dataDos(entrada.modificadoEm ?? new Date());
    const crc = crc32(entrada.dados);
    const tamanho = entrada.dados.length;
    if (tamanho >= LIMITE || deslocamento >= LIMITE) {
      throw new Error('exportação grande demais para um ZIP sem ZIP64');
    }

    // Bit 11: nome em UTF-8. Sem ele, "papelão" vira lixo no Windows.
    const flags = 0x0800;

    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);         // versão necessária
    local.setUint16(6, flags, true);
    local.setUint16(8, 0, true);          // método: guardado
    local.setUint16(10, hora, true);
    local.setUint16(12, dia, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, tamanho, true);   // comprimido
    local.setUint32(22, tamanho, true);   // original
    local.setUint16(26, nome.length, true);
    local.setUint16(28, 0, true);         // campo extra

    const central = new DataView(new ArrayBuffer(46));
    central.setUint32(0, 0x02014b50, true);
    central.setUint16(4, 20, true);       // feito por
    central.setUint16(6, 20, true);       // versão necessária
    central.setUint16(8, flags, true);
    central.setUint16(10, 0, true);
    central.setUint16(12, hora, true);
    central.setUint16(14, dia, true);
    central.setUint32(16, crc, true);
    central.setUint32(20, tamanho, true);
    central.setUint32(24, tamanho, true);
    central.setUint16(28, nome.length, true);
    central.setUint16(30, 0, true);       // extra
    central.setUint16(32, 0, true);       // comentário
    central.setUint16(34, 0, true);       // disco
    central.setUint16(36, 0, true);       // atributos internos
    central.setUint32(38, 0, true);       // atributos externos
    central.setUint32(42, deslocamento, true);

    partes.push(new Uint8Array(local.buffer), nome, entrada.dados);
    indice.push(new Uint8Array(central.buffer), nome);
    deslocamento += 30 + nome.length + tamanho;
  }

  const tamanhoIndice = indice.reduce((soma, parte) => soma + parte.length, 0);
  const fim = new DataView(new ArrayBuffer(22));
  fim.setUint32(0, 0x06054b50, true);
  fim.setUint16(8, entradas.length, true);
  fim.setUint16(10, entradas.length, true);
  fim.setUint32(12, tamanhoIndice, true);
  fim.setUint32(16, deslocamento, true);

  return new Blob([...partes, ...indice, new Uint8Array(fim.buffer)], { type: 'application/zip' });
}
