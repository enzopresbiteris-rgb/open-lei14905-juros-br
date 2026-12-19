"""Suite Python stdlib (unittest / pytest) com paridade literal de bytes UTF-8 contra Node.js."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "python"))

from open_lei14905_juros_br import (  # noqa: E402
    CATALOGO_AMOSTRA_MINIMO,
    Lei14905Error,
    arredondar_razao,
    calcular_art523,
    calcular_atualizacao,
    calcular_correcao,
    calcular_fator_ipca15,
    calcular_fator_selic,
    calcular_pro_rata,
    calcular_selic_unica,
    calcular_taxa_legal_mensal,
    formatar_racional_arredondado,
    imputar_pagamento,
    json_canonico,
    parse_json_estrito,
    rat_from_decimal,
    sha256_canonico,
    validar_catalogo,
)

NODE_CLI = ROOT / "bin" / "cli.mjs"


def run_node_cli(args: list[str], stdin_bytes: bytes | None = None) -> subprocess.CompletedProcess[bytes]:
    node = shutil.which("node")
    assert node is not None
    return subprocess.run([node, str(NODE_CLI), *args], input=stdin_bytes, capture_output=True, check=False)


def run_py_cli(args: list[str], stdin_bytes: bytes | None = None) -> subprocess.CompletedProcess[bytes]:
    env = dict(os.environ)
    env["PYTHONPATH"] = str(ROOT / "python")
    return subprocess.run(
        [sys.executable, "-m", "open_lei14905_juros_br", *args],
        input=stdin_bytes,
        capture_output=True,
        env=env,
        check=False,
    )


def base_politicas(**extra: object) -> dict[str, object]:
    pol: dict[str, object] = {
        "arredondamentoMonetario": "ROUND_HALF_EVEN",
        "precisaoProRata": "racional_exato",
        "correcaoParcial": "competencias_fechadas",
        "deflacao": "permitir_deflacao",
        "indiceAusente": "erro",
        "transicaoSaldo": "preservar_acessorios",
        "imputacaoPadrao": "art_354",
    }
    pol.update(extra)
    return pol


class TestOpenLei14905Python(unittest.TestCase):
    def test_vetores_oficiais_bcb_e_empates_tl01_a_tl11(self) -> None:
        casos = [
            ("1.00907122", "1.0030", "0.605306", False, "303561", "501500"),
            ("1.00867512", "1.0019", "0.676227", False, "169378", "250475"),
            ("1.00985322", "1.0123", "0.000000", True, "-122339", "506150"),
            ("1.01164156", "0.9986", "1.305984", False, "326039", "249650"),
            ("1.01000000", "1.0050", "0.497512", False, "100", "201"),
            ("1.00160313", "1.0016", "0.000312", False, "1", "3200"),
            ("1.00160939", "1.0016", "0.000938", False, "3", "3200"),
            ("1.00000000", "1.0000", "0.000000", False, "0", "1"),
            ("1.00000000", "1.0100", "0.000000", True, "-100", "101"),
            ("1.00000000", "0.9900", "1.010101", False, "100", "99"),
        ]
        for fs, fi, tl_exp, piso_exp, n_exp, d_exp in casos:
            with self.subTest(fs=fs, fi=fi):
                res = calcular_taxa_legal_mensal({"fatorSelic": fs, "fatorIpca15": fi})
                self.assertEqual(res["tlPct"], tl_exp)
                self.assertEqual(res["pisoZero"], piso_exp)
                self.assertEqual(res["brutaPct"], {"d": d_exp, "n": n_exp})

                node_p = run_node_cli(["taxa-legal", "--fator-selic", fs, "--fator-ipca15", fi, "--json-compact"])
                py_p = run_py_cli(["taxa-legal", "--fator-selic", fs, "--fator-ipca15", fi, "--json-compact"])
                self.assertEqual(node_p.returncode, 0)
                self.assertEqual(py_p.returncode, 0)
                self.assertEqual(node_p.stdout, py_p.stdout)
                self.assertEqual(node_p.stdout, json_canonico(res).encode("utf-8"))

        tl01 = calcular_taxa_legal_mensal({"fatorSelic": "1.00907122", "fatorIpca15": "1.0030"})
        self.assertEqual(len(json_canonico(tl01).encode("utf-8")), 76)
        self.assertEqual(sha256_canonico(tl01), "6ac264870f78e77ec74e4fa7e19986c90d5785e952283d0aedcffb900e5bc0c7")
        self.assertEqual(
            sha256_canonico(CATALOGO_AMOSTRA_MINIMO),
            "c424aff58d68528a3a95d3376d0ac51821db02ea6de9156a3fe9e502a0f069d6",
        )
        self.assertTrue(validar_catalogo(CATALOGO_AMOSTRA_MINIMO)["valido"])

    def test_fatores_raizes_nbr5891_pro_rata_correcao_art523(self) -> None:
        self.assertEqual(calcular_fator_selic({"taxaAnualPct": "10.40"})["fatorDiario"], "1.00039270")
        self.assertEqual(calcular_fator_selic({"fatoresDiarios": ["1.00039270"] * 23})["fatorSelic"], "1.00907122")
        self.assertEqual(
            calcular_fator_selic({"fatorAnterior": "1.01000000", "diasUteisAtual": "21", "diasUteisAnterior": "20"})["fatorSelic"],
            "1.01050262",
        )
        self.assertEqual(calcular_fator_ipca15({"variacaoPct": "0.30"})["fatorIpca15"], "1.0030")
        self.assertEqual(calcular_fator_ipca15({"variacaoPct": "-0.14"})["fatorIpca15"], "0.9986")
        self.assertEqual(calcular_fator_ipca15({"variacaoPct": "0.00"})["fatorIpca15"], "1.0000")

        self.assertEqual(arredondar_razao(5, 2, "ROUND_HALF_EVEN"), 2)
        self.assertEqual(arredondar_razao(5, 2, "ROUND_HALF_UP"), 3)
        self.assertEqual(formatar_racional_arredondado(rat_from_decimal("-1.225"), 2, "ROUND_HALF_EVEN"), "-1.22")
        self.assertEqual(formatar_racional_arredondado(rat_from_decimal("-1.225"), 2, "ROUND_HALF_UP"), "-1.23")

        pr = calcular_pro_rata({"competencia": "2024-08", "tlPct": "0.605306", "dias": "1"})
        self.assertEqual(pr["taxaProporcionalPct"], "0.019526")
        self.assertEqual(pr["taxaUnitariaExata"], {"d": "50000000", "n": "9763"})

        self.assertEqual(
            calcular_correcao({"principalCentavos": "100000", "variacoesPct": ["-0.02"], "politicaDeflacao": "preservar_nominal"})["valorCorrigidoCentavos"],
            "100000",
        )
        self.assertEqual(
            calcular_art523({"saldoExigivelCentavos": "100005", "custasElegiveisCentavos": "0", "incidenciaConfirmada": True, "arredondamento": "ROUND_HALF_UP"})["totalCentavos"],
            "120007",
        )
        self.assertEqual(
            imputar_pagamento({"principalCentavos": "100000", "jurosVencidosCentavos": "1000", "pagamentoCentavos": "1500"})["principalRestanteCentavos"],
            "99500",
        )
        self.assertEqual(
            calcular_selic_unica({"principalCentavos": "100000", "parcelas": [{"competencia": "2024-08", "taxaMensalPct": "0.93", "dias": "31"}]})["totalCentavos"],
            "100930",
        )

    def test_paridade_bytes_cli_vetor_integrado_transicao_e_bigint(self) -> None:
        cat_int = {
            "id": "cat-int",
            "versao": "1.0.0",
            "linhas": [
                {"serie": "IBGE_IPCA", "mes": "2025-01", "fonte": "SIM:C1", "variacaoPct": "1.00"},
                {"serie": "IBGE_IPCA", "mes": "2025-02", "fonte": "SIM:C2", "variacaoPct": "2.00"},
                {"serie": "SIMULADA", "mes": "2025-01", "fonte": "SIM:J1", "variacaoPct": "1.00"},
                {"serie": "SIMULADA", "mes": "2025-02", "fonte": "SIM:J2", "variacaoPct": "2.00"},
            ],
        }
        ent_int = {
            "schemaVersao": "1.0.0",
            "moeda": "BRL",
            "principalCentavos": "100000",
            "dataBase": "2024-12-31",
            "dataFinal": "2025-02-28",
            "primeiroDiaJuros": "2025-01-01",
            "primeiroDiaCorrecao": "2025-01-01",
            "convencaoDias": "excluir_inicio_incluir_fim",
            "regimePre": None,
            "regimePos": {
                "modo": "juros_contratual_ou_titulo",
                "serieCorrecao": "IBGE_IPCA",
                "serieJuros": "SIMULADA",
                "taxaMensalPct": None,
                "fundamento": "Vetor integrado 17.10",
            },
            "politicas": base_politicas(),
            "pagamentos": [
                {
                    "id": "pg-m1",
                    "data": "2025-01-31",
                    "sequencia": "1",
                    "valorCentavos": "1500",
                    "natureza": "pagamento_voluntario",
                    "imputacao": "art_354",
                    "fundamento": None,
                }
            ],
            "art523": {
                "aplicar": True,
                "dataLimitePagamento": "2025-02-28",
                "prazoConfirmado": True,
                "custasElegiveisCentavos": "0",
                "incidenciaConfirmada": True,
            },
            "catalogo": {"id": "cat-int", "versao": "1.0.0", "sha256": sha256_canonico(cat_int)},
        }

        cat_big = {
            "id": "cat-big",
            "versao": "1.0.0",
            "linhas": [
                {"serie": "BCB_TL", "mes": "2024-08", "fonte": "BCB:42059", "fatorSelic": "1.00907122", "fatorIpca15": "1.0030", "tlPct": "0.605306"},
                {"serie": "BCB_TL", "mes": "2024-09", "fonte": "SIM:TL", "tlPct": "0.605306"},
                {"serie": "BCB_SELIC_4390", "mes": "2024-08", "fonte": "SIM:SELIC", "variacaoPct": "0.93"},
            ],
        }
        ent_big = {
            "schemaVersao": "1.0.0",
            "moeda": "BRL",
            "principalCentavos": "9007199254740993",
            "dataBase": "2024-08-28",
            "dataFinal": "2024-09-30",
            "primeiroDiaJuros": "2024-08-29",
            "primeiroDiaCorrecao": None,
            "convencaoDias": "excluir_inicio_incluir_fim",
            "regimePre": {
                "modo": "selic_tema_1368",
                "serieCorrecao": None,
                "serieJuros": "BCB_SELIC_4390",
                "taxaMensalPct": None,
                "acumulacaoSelic": "selic_soma_simples",
                "politicaSelicExclusivaJuros": "selic_integral_por_titulo",
                "fundamento": "Tema 1.368 STJ",
            },
            "regimePos": {
                "modo": "somente_taxa_legal",
                "serieCorrecao": None,
                "serieJuros": "BCB_TL",
                "taxaMensalPct": None,
                "fundamento": "Lei 14.905/2024",
            },
            "politicas": base_politicas(),
            "pagamentos": [],
            "art523": None,
            "catalogo": {"id": "cat-big", "versao": "1.0.0", "sha256": sha256_canonico(cat_big)},
        }

        with tempfile.TemporaryDirectory() as tmp:
            for nome, ent, cat, exp_total in [
                ("integrado", ent_int, cat_int, "125485"),
                ("transicao_bigint", ent_big, cat_big, None),
            ]:
                with self.subTest(caso=nome):
                    e_path = Path(tmp) / f"{nome}-ent.json"
                    c_path = Path(tmp) / f"{nome}-cat.json"
                    e_path.write_text(json.dumps(ent), encoding="utf-8", newline="\n")
                    c_path.write_text(json.dumps(cat), encoding="utf-8", newline="\n")
                    py_res = calcular_atualizacao(ent, cat)
                    if exp_total is not None:
                        self.assertEqual(py_res["resumo"]["totalCentavos"], exp_total)
                    node_p = run_node_cli(["calcular", "--input", str(e_path), "--catalogo", str(c_path), "--json-compact"])
                    py_p = run_py_cli(["calcular", "--input", str(e_path), "--catalogo", str(c_path), "--json-compact"])
                    self.assertEqual(node_p.returncode, 0, node_p.stderr.decode("utf-8", "replace"))
                    self.assertEqual(py_p.returncode, 0, py_p.stderr.decode("utf-8", "replace"))
                    self.assertEqual(node_p.stdout, py_p.stdout)
                    self.assertEqual(node_p.stdout, json_canonico(py_res).encode("utf-8"))

    def test_paridade_erros_contratuais(self) -> None:
        from open_lei14905_juros_br import data_para_ordinal, ordinal_para_data

        with self.assertRaises(Lei14905Error) as ctx:
            parse_json_estrito('{"x":"1","x":"2"}')
        self.assertEqual(ctx.exception.codigo, "E_JSON_DUPLICADO")

        # B01: epoca ordinal comum 1970-01-01 == 0
        self.assertEqual(data_para_ordinal("1970-01-01"), 0)
        self.assertEqual(ordinal_para_data(0), "1970-01-01")

        # A10 / B02 / M13: > MAX_SAFE_INTEGER, duplicada esquerda->direita, surrogate isolado
        with self.assertRaises(Lei14905Error) as ctx2:
            parse_json_estrito('{"x":9007199254740993}')
        self.assertEqual(ctx2.exception.codigo, "E_DECIMAL")
        with self.assertRaises(Lei14905Error) as ctx3:
            parse_json_estrito('{"a":1,"a":{"z":2,"z":3}}')
        self.assertEqual(ctx3.exception.codigo, "E_JSON_DUPLICADO")
        self.assertEqual(ctx3.exception.campo, "a")
        with self.assertRaises(Lei14905Error) as ctx4:
            parse_json_estrito('"' + chr(92) + 'ud800"')
        self.assertEqual(ctx4.exception.codigo, "E_SCHEMA")

        # Inteiro JSON com 5000 digitos deve falhar com E_DECIMAL (paridade Node/Python, sem ValueError 4300 digitos)
        huge = '{"x":' + ("9" * 5000) + "}"
        with self.assertRaises(Lei14905Error) as ctx5:
            parse_json_estrito(huge)
        self.assertEqual(ctx5.exception.codigo, "E_DECIMAL")
        node_huge = run_node_cli(["canonizar", "--input", "-", "--json-compact"], stdin_bytes=huge.encode("utf-8"))
        py_huge = run_py_cli(["canonizar", "--input", "-", "--json-compact"], stdin_bytes=huge.encode("utf-8"))
        self.assertEqual(node_huge.returncode, py_huge.returncode)
        self.assertEqual(node_huge.stderr, py_huge.stderr)

        node_err = run_node_cli(["taxa-legal", "--fator-selic", "1.00000000", "--fator-ipca15", "0.0000", "--json-compact"])
        py_err = run_py_cli(["taxa-legal", "--fator-selic", "1.00000000", "--fator-ipca15", "0.0000", "--json-compact"])
        self.assertEqual(node_err.returncode, 2)
        self.assertEqual(py_err.returncode, 2)
        self.assertEqual(json.loads(node_err.stderr.decode("utf-8"))["erro"]["codigo"], "E_FATOR")
        self.assertEqual(json.loads(py_err.stderr.decode("utf-8"))["erro"]["codigo"], "E_FATOR")


if __name__ == "__main__":
    unittest.main()
