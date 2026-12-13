# Como contribuir | open-lei14905-juros-br

Contribuicoes tecnicas sao bem-vindas para ampliar cenarios juridico-contabeis, reforcar a paridade entre Node.js 22+ e Python 3.12+ e manter a exatidao da aritmetica decimal.

## Regras obrigatorias de colaboracao

- **Zero dependencias de runtime:** o motor Node.js ESM (`src/`) e o espelho Python (`python/open_lei14905_juros_br/`) usam apenas bibliotecas nativas.
- **Aritmetica exata:** nunca use ponto flutuante binario (`Number`/`float`) em somas monetarias, fatores mensais, pro-rata die, imputacao ou arredondamento. Use exclusivamente `BigInt` em Node.js e `Decimal`/`int` em Python com suporte explicito a `ROUND_HALF_UP` e `ROUND_HALF_EVEN` (ABNT NBR 5891:2014).
- **Paridade Node/Python em bytes JSON:** toda mudanca de calculo deve ser implementada nos dois idiomas e comprovada por comparacao direta de bytes UTF-8 compactos (`--json-compact`).
- **Zero dados reais:** use apenas valores, datas e identificadores sinteticos em testes e exemplos.
- **Padrao editorial:** use portugues direto, aspas retas e zero travessoes Unicode (`U+2013` ou `U+2014`).

## Verificacao local antes de abrir pull request

Execute todos os comandos abaixo na raiz do repositorio e confirme saida zero em cada etapa. No PowerShell do Windows, use `npm.cmd` e `py -3`.

```sh
npm test
python -m unittest discover -s test -p "test_*.py" -v
node scripts/hygiene.mjs
npm run bench -- --iterations 50 --json
npm run check-package
```

Duvidas podem ser encaminhadas nas issues do repositorio ou para Enzo Bakker de Presbiteris (OAB/SP 511.579) em `enzopresbiteris@adv.oabsp.org.br`.
