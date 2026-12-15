"""Retreina a IA com as fotos das coletas que estão na base, num comando só.

    SUPABASE_URL=https://xxxx.supabase.co \\
    SUPABASE_SERVICE_ROLE_KEY=... \\
    python -m raizes_modelo.retreinar

O que acontece, em ordem:

1. baixa da base as fotos das coletas (`dados/da_base.py` diz quais entram)
2. pega o modelo em produção como ponto de partida
3. afina esse modelo com as fotos novas, misturadas com parte das públicas
4. compara o novo com o atual, nas fotos de teste da ilha e nas públicas
5. SÓ SE FOR MELHOR, exporta para `public/modelo/`, onde o app busca
6. apaga deste computador as fotos baixadas

O passo 5 é a razão de este script existir em vez de um treino automático. O
modelo novo vai para o celular de todos os coletores de uma vez: um modelo pior
publicado sem ninguém ver erraria em todas as praias ao mesmo tempo. Por isso ele
só troca os arquivos do modelo; quem publica é uma pessoa, com commit e revisão.

PARTIDA DO MODELO EM PRODUÇÃO. Cada retreino aceito grava o checkpoint em
`checkpoints/em-producao.pt`, versionado. O próximo parte dele: o que a IA já
aprendeu com as fotos de meses anteriores fica nos pesos, e as fotos podem ser
apagadas no prazo. Na primeira vez esse arquivo não existe, e o modelo base é
treinado antes, do zero, com os dados públicos (40 a 90 minutos a mais).
"""
from __future__ import annotations

import argparse
import json
import shutil
import time
from pathlib import Path
from typing import Any

from .configuracao import carregar
from .dados import da_base


def decidir(
    ilha_antes: float, ilha_depois: float,
    publico_antes: float, publico_depois: float,
    queda_maxima: float,
) -> tuple[bool, str]:
    """O modelo novo entra no lugar do atual? Devolve a decisão e o motivo."""
    if ilha_depois <= ilha_antes:
        return False, (f"nas fotos da ilha, o acerto não subiu ({ilha_antes:.3f} → {ilha_depois:.3f})")
    queda = publico_antes - publico_depois
    if queda > queda_maxima:
        return False, (f"melhorou na ilha ({ilha_antes:.3f} → {ilha_depois:.3f}), mas desaprendeu nas fotos "
                       f"públicas ({publico_antes:.3f} → {publico_depois:.3f}, limite de queda {queda_maxima})")
    return True, (f"acerto na ilha subiu de {ilha_antes:.3f} para {ilha_depois:.3f}; "
                  f"nas fotos públicas, de {publico_antes:.3f} para {publico_depois:.3f}")


def _ponto_de_partida(cfg) -> str:
    """Nome da execução de onde o retreino parte, criando-a se for preciso."""
    producao = cfg.caminho(cfg["retreino"]["checkpoint_producao"])
    if producao.exists():
        pasta = cfg.caminho("execucoes", "em-producao")
        pasta.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(producao, pasta / "melhor.pt")
        return "em-producao"

    if not cfg.caminho("execucoes", "padrao", "melhor.pt").exists():
        from .treino import treinar

        print("\nO modelo base ainda não existe neste computador. Treinando do zero com os dados "
              "públicos, só desta vez (40 a 90 minutos)…")
        treinar(cfg, "padrao")
    return "padrao"


def _garantir_dados_publicos(cfg) -> None:
    conjunto = cfg.dir_dados / "conjunto"
    if conjunto.exists() and any(conjunto.glob("*/*.jpg")):
        return
    from .dados.preparar import preparar

    print("\nBaixando os dados públicos (TrashNet e TACO), só na primeira vez…")
    preparar(cfg)


def _restaurar(relatorios: dict[Path, bytes]) -> None:
    """Os relatórios voltam a descrever o modelo que está no ar."""
    for caminho, conteudo in relatorios.items():
        caminho.write_bytes(conteudo)


def retreinar(
    cfg, url: str, chave: str, execucao: str,
    manter_fotos: bool = False, sessao=None,
) -> dict[str, Any]:
    pasta_fotos = cfg.caminho(cfg["afinamento"]["diretorio_fotos"])
    r = cfg["retreino"]
    baixadas: list[Path] = []
    ja_estavam = set(pasta_fotos.glob("*/*.jpg"))
    relatorios = cfg.caminho("relatorios")
    relatorio_anterior = {
        p: p.read_bytes() for p in relatorios.glob("*") if p.is_file()
    } if relatorios.exists() else {}
    aceito = False

    try:
        print("1/6 · Baixando as fotos das coletas da base")
        resumo = da_base.baixar(pasta_fotos, cfg.classes, url, chave, sessao)
        baixadas = resumo["arquivos"]
        da_base.imprimir_resumo(resumo)
        if len(baixadas) < r["minimo_fotos"]:
            raise SystemExit(
                f"\nAinda é pouco: {len(baixadas)} fotos, e o mínimo é {r['minimo_fotos']}. "
                "Com menos que isso, não dá para saber se o modelo melhorou ou se foi sorte.")

        print("\n2/6 · Modelo em produção")
        _garantir_dados_publicos(cfg)
        base = _ponto_de_partida(cfg)
        print(f"  partindo de: {base}")

        from .afinar import afinar
        from .avaliacao import avaliar_execucao
        from .exportar import exportar_execucao

        print("\n3/6 · Treinando com as fotos novas")
        afinar(cfg, execucao, base)
        historico = json.loads(
            cfg.caminho("execucoes", execucao, "historico.json").read_text(encoding="utf-8"))

        print("\n4/6 · Comparando com o modelo atual")
        publico_antes = avaliar_execucao(cfg, base)["teste"]["f1_macro"]
        publico_depois = avaliar_execucao(cfg, execucao)["teste"]["f1_macro"]
        aceito, motivo = decidir(
            historico["antes"], historico["depois"],
            publico_antes, publico_depois, r["queda_publica_maxima"])
        print(f"  {motivo}")

        resultado = {
            "execucao": execucao, "base": base, "data": time.strftime("%Y-%m-%d"),
            "fotos": resumo["por_classe"],
            "f1_ilha": {"antes": round(historico["antes"], 4), "depois": round(historico["depois"], 4)},
            "f1_publico": {"antes": round(publico_antes, 4), "depois": round(publico_depois, 4)},
            "aceito": aceito, "motivo": motivo,
        }

        if aceito:
            print("\n5/6 · Melhorou: exportando para o app")
            exportar_execucao(cfg, execucao)
            producao = cfg.caminho(r["checkpoint_producao"])
            producao.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(cfg.caminho("execucoes", execucao, "melhor.pt"), producao)
        else:
            print("\n5/6 · NÃO melhorou: o modelo do app continua o mesmo")
            _restaurar(relatorio_anterior)

        registro = cfg.caminho("relatorios", "retreinos.json")
        historia = json.loads(registro.read_text(encoding="utf-8")) if registro.exists() else []
        registro.write_text(json.dumps([*historia, resultado], indent=2, ensure_ascii=False) + "\n",
                            encoding="utf-8")
        return resultado
    except BaseException:
        # Parou no meio (erro, Ctrl+C): o relatório não pode ficar descrevendo um
        # modelo que não foi para o app.
        if not aceito:
            _restaurar(relatorio_anterior)
        raise
    finally:
        if manter_fotos:
            print(f"\n6/6 · Fotos mantidas em {pasta_fotos} (--manter-fotos). Apague quando terminar.")
        else:
            # Se a conexão caiu no meio do download, `baixadas` está vazia, mas há
            # fotos no disco: por isso a conta é pelo que apareceu na pasta.
            apagar = set(baixadas) | (set(pasta_fotos.glob("*/*.jpg")) - ja_estavam)
            for arquivo in apagar:
                arquivo.unlink(missing_ok=True)
            print(f"\n6/6 · {len(apagar)} foto(s) apagada(s) deste computador.")


def principal() -> None:
    p = argparse.ArgumentParser(description="Retreina a IA com as fotos das coletas da base")
    p.add_argument("--config", default=None)
    p.add_argument("--execucao", default=f"boipeba-{time.strftime('%Y-%m-%d')}",
                   help="nome desta execução (padrão: boipeba-<data>)")
    p.add_argument("--manter-fotos", action="store_true",
                   help="não apaga as fotos no fim, para repetir o treino sem baixar de novo")
    args = p.parse_args()

    url, chave = da_base.credenciais()
    resultado = retreinar(carregar(args.config), url, chave, args.execucao, args.manter_fotos)

    if resultado["aceito"]:
        print("\nPronto. Para publicar o modelo novo, faça o commit destes arquivos e abra um PR:\n"
              "  public/modelo/classificador.onnx\n"
              "  public/modelo/classificador.json\n"
              "  modelo/checkpoints/em-producao.pt\n"
              "  modelo/relatorios/")


if __name__ == "__main__":
    principal()
