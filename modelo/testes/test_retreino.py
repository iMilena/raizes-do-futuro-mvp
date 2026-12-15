"""Testes do retreino com as fotos da base.

O que quebra em silêncio aqui: uma foto rejeitada que ensina errado, a mesma foto
no treino e no teste (acerto inflado), a foto de uma pessoa esquecida no disco, e
um modelo pior que vai para o celular de todo mundo.
"""
from __future__ import annotations

import base64
import json

import pytest

from raizes_modelo.classes import CLASSES
from raizes_modelo.dados import da_base
from raizes_modelo.retreinar import decidir

URL = "https://exemplo.supabase.co"


def _jwt(papel: str) -> str:
    corpo = base64.urlsafe_b64encode(json.dumps({"role": papel}).encode()).decode().rstrip("=")
    return f"cabecalho.{corpo}.assinatura"


SERVICO = _jwt("service_role")


class Resposta:
    def __init__(self, status_code, json_=None, content=b"", text=""):
        self.status_code, self._json, self.content, self.text = status_code, json_, content, text

    def json(self):
        return self._json


class BaseFalsa:
    """Imita o PostgREST (lista em páginas) e o Storage (404 para foto que não há)."""

    def __init__(self, linhas, fotos, balde_existe=True):
        self.linhas, self.fotos, self.balde_existe, self.pedidos = linhas, fotos, balde_existe, []

    def get(self, url, params=None, headers=None, timeout=None):
        self.pedidos.append(url)
        assert headers["Authorization"] == f"Bearer {SERVICO}"
        if "/rest/v1/evidencias_coleta" in url:
            ini, lim = params["offset"], params["limit"]
            return Resposta(200, json_=self.linhas[ini:ini + lim])
        if not self.balde_existe:
            return Resposta(400, text='{"statusCode":"404","error":"Bucket not found"}')
        ident = url.rsplit("/", 1)[1].removesuffix(".jpg")
        return Resposta(200, content=b"jpg") if ident in self.fotos else Resposta(400, text="not_found")


def coleta(ident, material="PET", decisao=None, alertas=()):
    return {
        "id": ident, "material": material,
        "revisao": {"decisao": decisao} if decisao else None,
        "sinalizacoes": [{"codigo": c} for c in alertas],
    }


# ------------------------------------------------------------ quais entram ---

@pytest.mark.parametrize("linha, entra", [
    (coleta("a"), True),
    (coleta("a", alertas=["confianca_baixa"]), True),             # a que mais ensina
    (coleta("a", alertas=["peso_incoerente"]), True),             # peso não muda o material
    (coleta("a", decisao="rejeitado"), False),
    (coleta("a", decisao="aprovado", alertas=["pilha_recontada"]), True),
    (coleta("a", alertas=["pilha_recontada"]), False),            # espera a conferência
    (coleta("a", alertas=["sequencia_improvavel"]), False),
    (coleta("a", decisao="aprovado", alertas=["foto_reaproveitada"]), False),
])
def test_quais_fotos_entram_no_treino(linha, entra):
    assert (da_base.motivo_de_fora(linha) is None) == entra


# ---------------------------------------------------------------- download ---

def test_baixa_na_pasta_do_material_confirmado(tmp_path):
    base = BaseFalsa([coleta("a", "vidro"), coleta("b", "PET", "rejeitado"), coleta("c", "PET")], {"a", "b"})
    r = da_base.baixar(tmp_path, CLASSES, URL + "/", SERVICO, base)

    assert (tmp_path / "vidro" / "a.jpg").read_bytes() == b"jpg"
    assert r["por_classe"] == {"vidro": 1}
    assert r["fora"] == {"rejeitada na conferência": 1, "sem foto na base": 1}
    assert not any("b.jpg" in p for p in base.pedidos), "foto rejeitada nem chega a ser pedida"


def test_percorre_todas_as_paginas(tmp_path, monkeypatch):
    monkeypatch.setattr(da_base, "POR_PAGINA", 2)
    ids = [str(i) for i in range(5)]
    r = da_base.baixar(tmp_path, CLASSES, URL, SERVICO, BaseFalsa([coleta(i) for i in ids], set(ids)))
    assert r["por_classe"] == {"PET": 5}


def test_sem_armazenamento_diz_qual_migracao_falta(tmp_path):
    with pytest.raises(SystemExit, match="migração 08"):
        da_base.baixar(tmp_path, CLASSES, URL, SERVICO, BaseFalsa([coleta("a")], set(), balde_existe=False))


@pytest.mark.parametrize("chave", [None, "", "sb_publishable_abc", _jwt("anon")])
def test_recusa_chave_que_nao_e_de_servico(chave):
    with pytest.raises(SystemExit):
        da_base.conferir_chave(chave)


# ---------------------------------------------------------------- decisão ---

@pytest.mark.parametrize("antes, depois, pub_antes, pub_depois, aceita", [
    (0.60, 0.75, 0.80, 0.80, True),
    (0.60, 0.75, 0.80, 0.78, True),    # queda pequena nas públicas é aceitável
    (0.60, 0.75, 0.80, 0.70, False),   # melhorou na ilha e desaprendeu o resto
    (0.60, 0.60, 0.80, 0.85, False),   # não melhorou onde importa
    (0.60, 0.55, 0.80, 0.80, False),
])
def test_so_troca_o_modelo_se_for_melhor(antes, depois, pub_antes, pub_depois, aceita):
    aceito, motivo = decidir(antes, depois, pub_antes, pub_depois, 0.03)
    assert aceito is aceita
    assert motivo


# ------------------------------------------------- fotos não ficam no disco ---

def test_queda_no_meio_do_download_nao_deixa_foto_no_computador(tmp_path, monkeypatch):
    from raizes_modelo import configuracao
    from raizes_modelo.retreinar import retreinar

    monkeypatch.setattr(configuracao, "RAIZ", tmp_path)
    cfg = configuracao.carregar()
    minha = cfg.caminho("dados/boipeba/PET/exportada-do-celular.jpg")
    minha.parent.mkdir(parents=True)
    minha.write_bytes(b"jpg")

    class CaiNaSegunda(BaseFalsa):
        def get(self, url, **kw):
            if url.endswith("/b.jpg"):
                raise ConnectionError("caiu")
            return super().get(url, **kw)

    with pytest.raises(ConnectionError):
        retreinar(cfg, URL, SERVICO, "teste",
                  sessao=CaiNaSegunda([coleta("a"), coleta("b")], {"a", "b"}))
    assert list(tmp_path.rglob("*.jpg")) == [minha]
