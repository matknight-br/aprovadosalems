#!/usr/bin/env python3
"""
Atualização das situações OFICIAIS (data/situacoes.json) da página de nomeações.

Cada registro precisa de cargo, inscrição, status e fonte (o ato publicado no
Diário Oficial). O script confere se a inscrição existe na lista do cargo
(data/nomeacoes.json) antes de gravar.

Uso:
  python3 scripts/situacao.py adicionar --cargo 25 --inscricao 0004020e --status nomeado \\
          --fonte "DO ALEMS n. 3201, pág. 5"
  python3 scripts/situacao.py remover   --cargo 25 --inscricao 0004020e [--status nomeado]
  python3 scripts/situacao.py importar  lote.json        # lote gerado pela página (painel da comissão)
  python3 scripts/situacao.py listar    [--cargo 25]

Também aceita o lote em texto (JSON) pela variável de ambiente SITUACAO_LOTE
(usado pelo workflow "Registrar situação oficial"):
  SITUACAO_LOTE='[{"cargo":"25","inscricao":"0004020e","status":"nomeado","fonte":"DO ..."}]' \\
      python3 scripts/situacao.py importar -

Registre apenas o que já foi publicado oficialmente (inscrição, status e ato).
Nada de CPF, contato ou outro dado pessoal.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
ARQ_SITUACOES = RAIZ / "data" / "situacoes.json"
ARQ_NOMEACOES = RAIZ / "data" / "nomeacoes.json"

STATUS = ["nomeado", "posse", "exercicio", "desistencia", "final_fila", "sem_efeito"]
RE_CARGO = re.compile(r"^\d{1,2}$")
RE_INSC = re.compile(r"^[0-9A-Za-z]{4,12}$")
MAX_FONTE = 200
MAX_LOTE = 500

LEIA_ME = ("Situações confirmadas manualmente pela comissão (têm prioridade sobre "
           "data/situacoes_auto.json). status: nomeado | posse | exercicio | desistencia | "
           "final_fila | sem_efeito. Informe sempre a fonte oficial (ex.: 'DO ALEMS n. 3201, "
           "pág. 5'). Não inclua dados além dos já publicados no Diário Oficial. "
           "Atualize com scripts/situacao.py, pelo workflow 'Registrar situação oficial' ou "
           "pelo painel da comissão em nomeacoes.html.")


class ErroValidacao(ValueError):
    pass


def carregar_listas() -> dict[str, dict[str, int]]:
    """cargo -> {inscrição (minúscula) -> primeira ordem na lista}."""
    base = json.loads(ARQ_NOMEACOES.read_text(encoding="utf-8"))
    listas: dict[str, dict[str, int]] = {}
    for c in base.get("cargos", []):
        d: dict[str, int] = {}
        for e in c.get("lista", []):
            d.setdefault(str(e["i"]).lower(), int(e["o"]))
        listas[str(c["codigo"]).zfill(2)] = d
    return listas


def carregar_situacoes() -> dict:
    if ARQ_SITUACOES.exists():
        dados = json.loads(ARQ_SITUACOES.read_text(encoding="utf-8"))
    else:
        dados = {}
    dados.setdefault("situacoes", [])
    return dados


def validar(reg: dict, listas: dict[str, dict[str, int]], exigir_fonte: bool = True) -> dict:
    if not isinstance(reg, dict):
        raise ErroValidacao("registro inválido (esperado objeto JSON)")
    cargo = str(reg.get("cargo", "")).strip()
    insc = str(reg.get("inscricao", "")).strip()
    status = str(reg.get("status", "")).strip().lower()
    fonte = " ".join(str(reg.get("fonte", "")).split())
    if not RE_CARGO.match(cargo):
        raise ErroValidacao(f"cargo inválido: {cargo!r}")
    cargo = cargo.zfill(2)
    if cargo not in listas:
        raise ErroValidacao(f"cargo {cargo} não existe em data/nomeacoes.json")
    if not RE_INSC.match(insc):
        raise ErroValidacao(f"inscrição inválida: {insc!r}")
    if insc.lower() not in listas[cargo]:
        raise ErroValidacao(f"inscrição {insc} não consta na lista do cargo {cargo}")
    if status not in STATUS:
        raise ErroValidacao(f"status inválido: {status!r} (use: {', '.join(STATUS)})")
    if exigir_fonte and not fonte:
        raise ErroValidacao(f"informe a fonte oficial (cargo {cargo}, inscrição {insc})")
    if len(fonte) > MAX_FONTE or re.search(r"[\x00-\x1f<>]", fonte):
        raise ErroValidacao(f"fonte inválida (máx. {MAX_FONTE} caracteres, sem < >)")
    return {"cargo": cargo, "inscricao": insc.lower(), "status": status, "fonte": fonte}


def chave(r: dict) -> tuple:
    return (r["cargo"], r["inscricao"].lower(), r["status"])


def ordenar(regs: list[dict], listas: dict[str, dict[str, int]]) -> list[dict]:
    def k(r):
        return (r["cargo"], listas.get(r["cargo"], {}).get(r["inscricao"].lower(), 10**9),
                r["inscricao"].lower(), STATUS.index(r["status"]) if r["status"] in STATUS else 99)
    return sorted(regs, key=k)


def gravar(dados: dict, listas) -> None:
    saida = {"_leia_me": LEIA_ME, "situacoes": ordenar(dados["situacoes"], listas)}
    tmp = ARQ_SITUACOES.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(saida, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.replace(tmp, ARQ_SITUACOES)


def mesclar(dados: dict, novos: list[dict]) -> tuple[int, int]:
    """Adiciona ou atualiza (mesma chave cargo+inscrição+status => troca a fonte)."""
    idx = {chave(r): r for r in dados["situacoes"] if isinstance(r, dict) and "status" in r}
    inc = atu = 0
    for r in novos:
        k = chave(r)
        if k in idx:
            if idx[k].get("fonte") != r["fonte"]:
                idx[k]["fonte"] = r["fonte"]
                atu += 1
        else:
            dados["situacoes"].append(r)
            idx[k] = r
            inc += 1
    return inc, atu


def ler_lote(origem: str) -> list:
    if origem == "-":
        texto = os.environ.get("SITUACAO_LOTE") or sys.stdin.read()
    else:
        texto = Path(origem).read_text(encoding="utf-8")
    texto = texto.strip()
    if not texto:
        return []
    obj = json.loads(texto)
    if isinstance(obj, dict):  # aceita {"situacoes": [...]} (arquivo completo)
        obj = obj.get("situacoes", [])
    if not isinstance(obj, list):
        raise ErroValidacao("o lote deve ser uma lista JSON de registros")
    if len(obj) > MAX_LOTE:
        raise ErroValidacao(f"lote grande demais (máx. {MAX_LOTE})")
    return obj


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    a = sub.add_parser("adicionar")
    a.add_argument("--cargo", required=True)
    a.add_argument("--inscricao", required=True)
    a.add_argument("--status", required=True, choices=STATUS)
    a.add_argument("--fonte", required=True)
    r = sub.add_parser("remover")
    r.add_argument("--cargo", required=True)
    r.add_argument("--inscricao", required=True)
    r.add_argument("--status", choices=STATUS)
    i = sub.add_parser("importar")
    i.add_argument("arquivo", help="arquivo JSON do lote, ou - para ler de SITUACAO_LOTE/stdin")
    lst = sub.add_parser("listar")
    lst.add_argument("--cargo")
    args = ap.parse_args()

    listas = carregar_listas()
    dados = carregar_situacoes()
    try:
        if args.cmd == "adicionar":
            reg = validar(vars(args), listas)
            inc, atu = mesclar(dados, [reg])
            gravar(dados, listas)
            print(f"OK: {inc} incluído(s), {atu} atualizado(s).")
        elif args.cmd == "remover":
            alvo = validar({**vars(args), "status": args.status or "nomeado", "fonte": "-"}, listas)
            antes = len(dados["situacoes"])
            dados["situacoes"] = [
                s for s in dados["situacoes"]
                if not (str(s.get("cargo", "")).zfill(2) == alvo["cargo"]
                        and str(s.get("inscricao", "")).lower() == alvo["inscricao"]
                        and (args.status is None or s.get("status") == args.status))
            ]
            removidos = antes - len(dados["situacoes"])
            if not removidos:
                print("Nada a remover.")
                return 1
            gravar(dados, listas)
            print(f"OK: {removidos} removido(s).")
        elif args.cmd == "importar":
            brutos = ler_lote(args.arquivo)
            erros, regs = [], []
            for n, b in enumerate(brutos, 1):
                try:
                    regs.append(validar(b, listas))
                except ErroValidacao as e:
                    erros.append(f"registro {n}: {e}")
            if erros:  # tudo ou nada: não grava lote com erro
                print("Lote recusado:\n  " + "\n  ".join(erros), file=sys.stderr)
                return 2
            inc, atu = mesclar(dados, regs)
            gravar(dados, listas)
            print(f"OK: {inc} incluído(s), {atu} atualizado(s) de {len(regs)} registro(s).")
        elif args.cmd == "listar":
            cargo = args.cargo.zfill(2) if args.cargo else None
            for s in ordenar(dados["situacoes"], listas):
                if cargo and s["cargo"] != cargo:
                    continue
                print(f'{s["cargo"]}  {s["inscricao"]:<10} {s["status"]:<12} {s.get("fonte", "")}')
    except (ErroValidacao, json.JSONDecodeError) as e:
        print(f"Erro: {e}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
