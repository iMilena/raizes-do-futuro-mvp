"""Baixa da base as fotos das coletas, já separadas por material.

    python -m raizes_modelo.dados.da_base        # só baixa, sem treinar

É o passo que antes era manual (baixar o ZIP na Conferência e descompactar em
`dados/boipeba/`). `raizes_modelo.retreinar` chama este módulo sozinho.

O RÓTULO é o material que ficou valendo na coleta (`material`, igual ao
`classeFinal`): o que a pessoa confirmou ou corrigiu, nunca o palpite do modelo.

NEM TODA FOTO ENTRA. Três tipos ficam de fora:

- coleta **rejeitada** na conferência: alguém olhou e disse que não vale
- foto **reaproveitada** (mesmo aprovada): a mesma imagem em duas coletas cairia
  no treino e no teste ao mesmo tempo, e o número de acerto sairia inflado
- coleta com suspeita de **pilha recontada** ou **sequência improvável** ainda
  sem decisão: espera a conferência

Dúvida da IA (`confianca_baixa`) e peso incoerente NÃO tiram a foto: o material
foi confirmado por uma pessoa, e foto que o modelo não reconheceu é justamente a
que ensina mais.

PRIVACIDADE. As fotos podem mostrar pessoas e casas. Elas ficam só em
`dados/boipeba/` (fora do git) enquanto o treino roda, e o `retreinar` as apaga no
fim. A chave de serviço passa por cima de todas as regras da base: ela vem só de
variável de ambiente, nunca de arquivo do repositório.
"""
from __future__ import annotations

import base64
import json
import os
from collections import Counter
from pathlib import Path
from typing import Any, Iterable

import requests

BALDE = "fotos-coleta"
POR_PAGINA = 500

# Alertas que só deixam a foto entrar depois de a conferência aprovar.
ESPERA_CONFERENCIA = {"pilha_recontada", "sequencia_improvavel"}


def conferir_chave(chave: str | None) -> str:
    """Recusa chave que dá para reconhecer como não sendo a de serviço."""
    if not chave:
        raise SystemExit(
            "Defina SUPABASE_SERVICE_ROLE_KEY (Supabase → Project Settings → API → service_role).")
    if chave.startswith("sb_publishable_"):
        raise SystemExit("Essa é a chave pública (publishable). O retreino precisa da chave de serviço.")
    partes = chave.split(".")
    if len(partes) == 3:
        try:
            corpo = partes[1] + "=" * (-len(partes[1]) % 4)
            papel = json.loads(base64.urlsafe_b64decode(corpo)).get("role")
        except (ValueError, json.JSONDecodeError):
            return chave  # não é JWT legível; a base decide
        if papel != "service_role":
            raise SystemExit(f'Essa chave é de "{papel}". O retreino precisa da service_role.')
    return chave


def motivo_de_fora(linha: dict[str, Any]) -> str | None:
    """Por que a foto desta coleta não entra no treino, ou None se entra."""
    decisao = (linha.get("revisao") or {}).get("decisao")
    if decisao == "rejeitado":
        return "rejeitada na conferência"
    codigos = {s.get("codigo") for s in (linha.get("sinalizacoes") or [])}
    if "foto_reaproveitada" in codigos:
        return "foto reaproveitada"
    if decisao is None and codigos & ESPERA_CONFERENCIA:
        return "esperando conferência"
    return None


def _listar(url: str, chave: str, sessao) -> Iterable[dict[str, Any]]:
    """Todas as coletas da base, em páginas. Só as colunas que o rótulo precisa."""
    cabecalhos = {"apikey": chave, "Authorization": f"Bearer {chave}"}
    inicio = 0
    while True:
        r = sessao.get(
            f"{url}/rest/v1/evidencias_coleta",
            params={
                "select": "id,material,revisao,sinalizacoes:registro->sinalizacoes",
                "order": "id", "offset": inicio, "limit": POR_PAGINA,
            },
            headers=cabecalhos, timeout=60,
        )
        if r.status_code != 200:
            raise SystemExit(
                f"A base recusou a lista de coletas ({r.status_code}): {r.text[:300]}\n"
                "Confira a chave e se a migração 07 foi aplicada.")
        pagina = r.json()
        yield from pagina
        if len(pagina) < POR_PAGINA:
            return
        inicio += POR_PAGINA


def baixar(
    destino: Path,
    classes: list[str],
    url: str,
    chave: str,
    sessao=None,
) -> dict[str, Any]:
    """Baixa as fotos elegíveis para `destino/<classe>/<id>.jpg`.

    Foto que já está no disco não baixa de novo. Coleta sem foto na base (envio
    desligado, ou prazo vencido) é contada e pulada, sem erro.
    """
    sessao = sessao or requests.Session()
    url = url.rstrip("/")
    chave = conferir_chave(chave)
    cabecalhos = {"apikey": chave, "Authorization": f"Bearer {chave}"}

    baixadas, por_classe, fora = [], Counter(), Counter()
    for linha in _listar(url, chave, sessao):
        material = linha["material"]
        if material not in classes:
            fora[f"material desconhecido ({material})"] += 1
            continue
        motivo = motivo_de_fora(linha)
        if motivo:
            fora[motivo] += 1
            continue

        arquivo = destino / material / f"{linha['id']}.jpg"
        if not arquivo.exists():
            r = sessao.get(f"{url}/storage/v1/object/{BALDE}/{linha['id']}.jpg",
                           headers=cabecalhos, timeout=60)
            if r.status_code in (400, 404):  # o Storage responde 400 para "não existe"
                if "bucket not found" in r.text.lower():
                    raise SystemExit(
                        "A base não tem o armazenamento das fotos. Aplique a migração 08 "
                        "(supabase/migracoes/08-fotos-coleta.sql) e ligue VITE_ENVIAR_FOTOS=sim na Vercel.")
                fora["sem foto na base"] += 1
                continue
            if r.status_code != 200:
                raise SystemExit(f"A base recusou a foto {linha['id']} ({r.status_code}): {r.text[:200]}")
            arquivo.parent.mkdir(parents=True, exist_ok=True)
            arquivo.write_bytes(r.content)
        baixadas.append(arquivo)
        por_classe[material] += 1

    return {"arquivos": baixadas, "por_classe": dict(por_classe), "fora": dict(fora)}


def imprimir_resumo(resumo: dict[str, Any]) -> None:
    total = len(resumo["arquivos"])
    print(f"fotos para o treino: {total}")
    for classe, n in sorted(resumo["por_classe"].items(), key=lambda kv: -kv[1]):
        print(f"  {classe:10s} {n:5d}")
    for motivo, n in sorted(resumo["fora"].items(), key=lambda kv: -kv[1]):
        print(f"  fora: {n} — {motivo}")


def credenciais() -> tuple[str, str]:
    url = os.environ.get("SUPABASE_URL")
    if not url:
        raise SystemExit("Defina SUPABASE_URL (Supabase → Project Settings → API → Project URL).")
    return url, conferir_chave(os.environ.get("SUPABASE_SERVICE_ROLE_KEY"))


def principal() -> None:
    from ..configuracao import carregar

    cfg = carregar()
    url, chave = credenciais()
    imprimir_resumo(baixar(cfg.caminho(cfg["afinamento"]["diretorio_fotos"]), cfg.classes, url, chave))


if __name__ == "__main__":
    principal()
