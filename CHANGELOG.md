# Historico de versoes | open-lei14905-juros-br

Registro das entregas publicas do pacote `open-lei14905-juros-br`, mantido por Enzo Bakker de Presbiteris (OAB/SP 511.579).

## 1.0.0 (2026-12-13)

Lancamento inaugural do motor deterministico zero-dependencia da Lei 14.905/2024 e da Resolucao CMN 5.171/2024 com paridade em bytes JSON canonicos entre Node.js 22+ e Python 3.12+.

- **Aritmetica exata (`src/racional.mjs` e `python/open_lei14905_juros_br/racional.py`):** operacoes racionais em `BigInt`/`Fraction`, arredondamento `ROUND_HALF_EVEN` (ABNT NBR 5891:2014) e `ROUND_HALF_UP`, validacao lexical estrita contra `float`/notacao cientifica/`-0` e calculo exato de raiz 252 e potencias racionais de contingencia.
- **Taxa Legal e catalogos versionados (`src/taxa-legal.mjs`, `src/catalogo.mjs` e espelhos Python):** formula composta oficial da Resolucao CMN 5.171/2024 com piso zero, validacao contra Comunicados BCB 42.059, 42.071, 42.900 e 43.771, verificacao de integridade SHA-256 e bloqueio de divergencias (`E_TL_DIVERGENTE`, `E_TL_ANTERIOR`, `E_HASH`).
- **Motor contabil e transicao normativa (`src/calendario.mjs`, `src/motor.mjs` e espelhos Python):** segmentacao civil sem fuso horario no corte de `2024-08-30`, suporte a `selic_tema_1368`, `historico_1pct`, `lei_14905`, `somente_taxa_legal`, `racional_exato` vs `bcb_6_pct`, `permitir_deflacao` vs `preservar_nominal`, imputacao do art. 354 CC, depositos em garantia informativos (Tema 677 STJ) e multa/honorarios separados do art. 523 CPC.
- **CLI, higiene, benchmarks e CI:** `bin/cli.mjs` e `python -m open_lei14905_juros_br` com `--json` e `--json-compact`, `scripts/hygiene.mjs` com `--require-private-terms` fail-closed, `scripts/check-package.mjs` com inventario exato, `scripts/bench.mjs` e matriz CI Node 22/24 + Python 3.12/3.13 + Gitleaks em `.github/workflows/ci.yml`.
