"""Erros contratuais deterministicos com codigos de saida padronizados."""

from __future__ import annotations

EXIT_CODE_BY_ERROR: dict[str, int] = {
    "E_SCHEMA": 2,
    "E_FLOAT": 2,
    "E_DECIMAL": 2,
    "E_ESCALA": 2,
    "E_DATA": 2,
    "E_PERIODO": 2,
    "E_FATOR": 2,
    "E_ROUNDING_MODE": 2,
    "E_JSON_DUPLICADO": 2,
    "E_PAGAMENTO_DUPLICADO": 2,
    "E_INDICE_AUSENTE": 3,
    "E_INDICE_FUTURO": 3,
    "E_SELIC_CUMULADA": 4,
    "E_CAPITALIZACAO_TL": 4,
    "E_TRANSICAO": 4,
    "E_TL_ANTERIOR": 4,
    "E_IMPUTACAO": 4,
    "E_ART523_PRAZO": 4,
    "E_ART523_DUPLICADO": 4,
    "E_HASH": 5,
    "E_INDICE_DUPLICADO": 5,
    "E_TL_DIVERGENTE": 5,
    "E_IO": 7,
}


class Lei14905Error(ValueError):
    def __init__(
        self,
        codigo: str,
        mensagem: str,
        *,
        campo: str | None = None,
        competencia: str | None = None,
        exit_code: int | None = None,
    ) -> None:
        super().__init__(mensagem)
        self.codigo = codigo
        self.campo = campo
        self.competencia = competencia
        self.exit_code = exit_code if exit_code is not None else EXIT_CODE_BY_ERROR.get(codigo, 1)

    def to_json(self) -> dict[str, object]:
        return {
            "erro": {
                "campo": self.campo,
                "codigo": self.codigo,
                "competencia": self.competencia,
                "mensagem": str(self),
            }
        }


def criar_erro(
    codigo: str,
    mensagem: str,
    *,
    campo: str | None = None,
    competencia: str | None = None,
    exit_code: int | None = None,
) -> Lei14905Error:
    return Lei14905Error(codigo, mensagem, campo=campo, competencia=competencia, exit_code=exit_code)
