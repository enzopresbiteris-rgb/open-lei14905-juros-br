# Benchmarks locais | open-lei14905-juros-br v1.0.0

Medicoes executadas com `npm run bench -- --json` sobre a versao `1.0.0` do pacote `open-lei14905-juros-br`, mantido por Enzo Bakker de Presbiteris (OAB/SP 511.579). O benchmark avalia o custo da aritmetica racional exata em `BigInt` para Taxa Legal oficial (Resolucao CMN 5.171/2024), pro rata die, raiz 252 exata do Fator Selic, imputacao do art. 354 do Codigo Civil, multa e honorarios separados do art. 523 do CPC e atualizacao completa com transicao normativa e pagamento parcial.

## Ambiente e metodologia

O script [scripts/bench.mjs](https://github.com/enzopresbiteris-rgb/open-lei14905-juros-br/blob/main/scripts/bench.mjs) roda em memoria, sem rede e sem dependencias externas. Cada rotina executa chamadas de aquecimento antes de coletar medicoes individuais com `performance.now()`.

- **Runtime:** Node.js 24 LTS (`x64`), zero dependencias de producao.
- **Execucao:** nucleo unico em estacao `x86_64` (resultados variam conforme hardware e versao do runtime).

## Reproducao local

Para repetir as medicoes a partir de uma copia local do repositorio, rode os comandos abaixo. No PowerShell do Windows, use `npm.cmd` e `py -3`.

```sh
npm run bench
npm run bench -- --json
npm run bench -- --iterations 50 --json
python -m unittest discover -s test -p "test_*.py" -v
python examples/paridade_python.py
```

O pipeline `.github/workflows/ci.yml` executa `--iterations 50 --json` em Ubuntu e Windows (Node.js 22 e 24) e roda a suite Python via `unittest` da biblioteca padrao em Python 3.12 e 3.13, sem pacotes externos do PyPI.
