# open-lei14905-juros-br

[Read in English](README.en.md)

Motor deterministico de codigo aberto em Node.js ESM puro (zero dependencias de producao) com espelho em Python (biblioteca padrao), mantido por Enzo Bakker de Presbiteris (OAB/SP 511.579). O pacote executa calculos juridicos exatos da Lei 14.905/2024, da Resolucao CMN 5.171/2024 (Taxa Legal), da correcao monetaria supletiva pelo IPCA, da transicao pre e pos 30/08/2024 (incluindo o Tema Repetitivo 1.368 do STJ, transitado em julgado em 12/11/2025), da imputacao de pagamentos do art. 354 do Codigo Civil e dos acrescimos do art. 523 do CPC, sem ponto flutuante binario.

## Inicio rapido

Requer Node.js 22 ou superior. Python 3.12 ou superior e opcional para rodar `python/open_lei14905_juros_br/` e a suite `unittest` (compativel com `pytest`) de paridade em bytes JSON canonicos. Os scripts em [examples/](https://github.com/enzopresbiteris-rgb/open-lei14905-juros-br/tree/main/examples) executam a partir de uma copia do repositorio. No PowerShell do Windows, use `npm.cmd` e `py -3`.

```sh
node bin/cli.mjs taxa-legal --fator-selic 1.00907122 --fator-ipca15 1.0030 --json-compact
PYTHONPATH=python python -m open_lei14905_juros_br versao --json-compact
node examples/taxa-legal-e-transicao.mjs
python examples/paridade_python.py
npm test
npm run bench
```

No PowerShell do Windows, defina `$env:PYTHONPATH = "python"` antes de executar `py -3 -m open_lei14905_juros_br`.

## Pilares juridico-matematicos

- **Taxa Legal oficial (art. 406 CC e Resolucao CMN 5.171/2024):** aplica a razao composta `100 * max(FS / FI - 1, 0)` com `Fator Selic` em 8 casas e `Fator IPCA-15` do mes anterior em 4 casas, piso zero por competencia e arredondamento `ROUND_HALF_EVEN` (ABNT NBR 5891:2014) para 6 casas percentuais. Reproduz integralmente os Comunicados BCB 42.059 (`0.605306%`), 42.071 (`0.676227%`), 42.900 (`0.000000%` com piso zero) e 43.771 (`1.305984%` com deflacao do IPCA-15).
- **Fator Selic diario e contingencia:** calcula `(1 + S/100)^(1/252)` e a contingencia do art. 3o, par. unico, da Resolucao CMN 5.171/2024 `(FS_md)^(nm/nmd)` por comparacao inteira exata em `BigInt`/`int`, sem `Math.pow` nem `float`.
- **Juros simples vs correcao composta:** aplica juros legais em capitalizacao simples sobre a base monetariamente atualizada (arts. 6o e 7o da Resolucao CMN 5.171/2024) e impede capitalizacao composta da Taxa Legal (`E_CAPITALIZACAO_TL`).
- **Transicao de 30/08/2024 e STJ Tema 1.368:** separa explicitamente o periodo ate `2024-08-29` (`selic_tema_1368` sem cumulacao, `historico_1pct` com aviso explicito, `juros_contratual_ou_titulo`, `somente_correcao`, `somente_juros_liquidos` e `sem_encargos`) do periodo a partir de `2024-08-30` (`lei_14905`, `somente_taxa_legal`, `somente_correcao`, `juros_contratual_ou_titulo` e `sem_encargos`).
- **Pro rata die, deflacao, art. 354 CC e art. 523 CPC:** oferece `racional_exato` e `bcb_6_pct` sobre dias corridos reais do mes (`28`/`29`/`30`/`31`), politicas `permitir_deflacao` e `preservar_nominal` (Tema 678 STJ), imputacao prioritaria em juros vencidos (art. 354 CC), tratamento informativo de `deposito_garantia` (Tema 677 STJ) e calculo separado de multa de 10% e honorarios de 10% do art. 523 do CPC (REsp 1.757.033/DF).
- **Paridade Node/Python em bytes JSON canonicos:** todos os valores monetarios entram e saem como strings decimais ou inteiras exatas, incluindo montantes acima de `Number.MAX_SAFE_INTEGER`. A CLI (`bin/cli.mjs` e `python -m open_lei14905_juros_br`) emite JSON ordenado (`--json`) ou JSON canonico compacto sem LF final (`--json-compact`) com identidade literal de bytes UTF-8.

## Autoria e licenca

Enzo Bakker de Presbiteris, advogado, OAB/SP 511.579. Contato profissional: `enzopresbiteris@adv.oabsp.org.br`. [Site profissional](https://enzo-presbiteris.web.app).

Licenca [MIT](LICENSE) · [Citacao](CITATION.cff) · [Benchmarks](docs/BENCHMARKS.md) · [Historico](CHANGELOG.md) · [Como contribuir](CONTRIBUTING.md) · [Seguranca](SECURITY.md) · [Codigo de conduta](CODE_OF_CONDUCT.md).
