#!/usr/bin/env python3
"""
Coletor de nomeações do II Concurso Público da ALEMS.

Etapas:
  1. baixar     -> (opcional) baixa novas edições do Diário Oficial ALEMS
                   conforme data/fonte_diario.json (ou variáveis de ambiente)
                   e guarda em publicacoes/diario/ apenas as edições que
                   citam o concurso ou algum candidato.
  2. processar  -> lê o PDF da homologação (Anexo II e Anexo III do
                   Edital 23/2026, DO n. 3190) e gera data/nomeacoes.json;
                   varre os PDFs de publicacoes/diario/ em busca de atos de
                   nomeação/posse/exercício/desistência e gera
                   data/situacoes_auto.json.

Uso:
  python3 scripts/coletar_nomeacoes.py            # baixar + processar
  python3 scripts/coletar_nomeacoes.py processar  # apenas reprocessa os PDFs locais
  python3 scripts/coletar_nomeacoes.py baixar

Segurança:
  - Só baixa por HTTPS, apenas do host configurado, com limite de tamanho e
    verificação da assinatura %PDF. Os PDFs são tratados apenas como texto.
  - Nenhum dado é enviado a serviços externos; somente os dados já
    publicados no Diário Oficial (nome, inscrição, lista, nota, ordem)
    são extraídos. Nada além disso é coletado.
"""
from __future__ import annotations

import json
import os
import re
import sys
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from datetime import date
from pathlib import Path

try:
    import pdfplumber
except ImportError:  # pragma: no cover
    sys.exit("Instale a dependência: pip install -r scripts/requirements.txt")

RAIZ = Path(__file__).resolve().parent.parent
DADOS = RAIZ / "data"
DIARIO_DIR = RAIZ / "publicacoes" / "diario"
CONFIG = DADOS / "fonte_diario.json"

MAX_PDF_BYTES = 60 * 1024 * 1024
TIMEOUT = 60
USER_AGENT = "CAALEMS-coletor/1.0 (+atualizacao automatica de nomeacoes)"

LISTAS = {
    "AMPLA CONCORRÊNCIA": "AC",
    "VAGA RESERVADA NEGROS": "PPP",
    "VAGA RESERVADA PESSOA COM DEFICIÊNCIA": "PCD",
    "VAGA RESERVADA INDÍGENAS": "IND",
}

SECOES_ANEXO_II = [
    ("CANDIDATOS HABILITADOS EM ORDEM DE CLASSIFICAÇÃO", "AC"),
    ("CANDIDATOS COM DEFICIÊNCIA HABILITADOS", "PCD"),
    ("CANDIDATOS NEGROS HABILITADOS", "PPP"),
    ("CANDIDATOS INDÍGENAS HABILITADOS", "IND"),
]

RE_INSC = re.compile(r"\b(\d{7}[a-k])\b")
RE_CARGO = re.compile(r"CARGO/ÁREA/ESPECIALIDADE:\s*(\d{2})\s*-\s*(.+)")
RE_LINHA_CLASS = re.compile(
    r"^\s*(\d{7}[a-k])\s+(.+?)\s+(\d+\.\d{2})\s+(\d+)\s*$"
)
RE_EDICAO = re.compile(r"Diário\s*Oficial\s*ALEMS\s*n\.\s*(\d+)", re.I)
RE_PAGINA = re.compile(r"Página\s+(\d+)|^\s*(\d{1,4})\s*\n")
RE_DATA = re.compile(r"(\d{1,2})\s*DE\s*([A-ZÇ]+?)\s*DE\s*(\d{4})")
MESES = {m: i for i, m in enumerate(
    ["JANEIRO", "FEVEREIRO", "MARÇO", "ABRIL", "MAIO", "JUNHO", "JULHO",
     "AGOSTO", "SETEMBRO", "OUTUBRO", "NOVEMBRO", "DEZEMBRO"], start=1)}


def log(msg: str) -> None:
    print(msg, flush=True)


def normalizar(txt: str) -> str:
    """Maiúsculas, sem acentos e com espaços simples (para comparar nomes)."""
    txt = unicodedata.normalize("NFKD", txt)
    txt = "".join(c for c in txt if not unicodedata.combining(c))
    return re.sub(r"\s+", " ", txt).strip().upper()


def limpar(txt: str | None) -> str:
    return re.sub(r"\s+", " ", txt or "").strip()


def ler_config() -> dict:
    cfg = {}
    if CONFIG.exists():
        cfg = json.loads(CONFIG.read_text(encoding="utf-8"))
    # Variáveis de ambiente (ex.: repository variables do GitHub) têm prioridade
    for chave, env in (("url_modelo_edicao", "ALEMS_DO_URL_TEMPLATE"),
                       ("url_listagem", "ALEMS_DO_LISTING_URL")):
        if os.environ.get(env):
            cfg[chave] = os.environ[env]
    return cfg


# --------------------------------------------------------------------------
# 1. Download do Diário Oficial
# --------------------------------------------------------------------------
def _host_permitido(url: str, hosts: set[str]) -> bool:
    p = urllib.parse.urlparse(url)
    return p.scheme == "https" and p.hostname is not None and p.hostname in hosts


def _baixar(url: str) -> bytes | None:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT) as resp:
            dados = resp.read(MAX_PDF_BYTES + 1)
    except urllib.error.HTTPError as e:
        if e.code != 404:
            log(f"  ! HTTP {e.code} em {url}")
        return None
    except (urllib.error.URLError, TimeoutError) as e:
        log(f"  ! falha de rede em {url}: {e}")
        return None
    if len(dados) > MAX_PDF_BYTES:
        log(f"  ! arquivo acima do limite ignorado: {url}")
        return None
    return dados


def _relevante(pdf_bytes: bytes, termos: list[str]) -> bool:
    import io
    with pdfplumber.open(io.BytesIO(pdf_bytes)) as pdf:
        texto = normalizar(" ".join((p.extract_text() or "") for p in pdf.pages))
    if "II CONCURSO PUBLICO" in texto:
        return True
    return any(t in texto for t in termos)


def baixar_diarios(termos: list[str]) -> None:
    cfg = ler_config()
    modelo = cfg.get("url_modelo_edicao") or ""
    listagem = cfg.get("url_listagem") or ""
    if not modelo and not listagem:
        log("Download do Diário Oficial não configurado "
            "(defina url_modelo_edicao/url_listagem em data/fonte_diario.json "
            "ou ALEMS_DO_URL_TEMPLATE/ALEMS_DO_LISTING_URL). Usando apenas PDFs locais.")
        return

    hosts = {urllib.parse.urlparse(u).hostname for u in (modelo, listagem) if u}
    DIARIO_DIR.mkdir(parents=True, exist_ok=True)
    processadas = set(map(str, cfg.get("edicoes_processadas", [])))
    candidatos: list[tuple[str, str]] = []  # (id, url)

    if modelo:
        ultima = int(cfg.get("ultima_edicao", 0))
        falhas = 0
        n = ultima + 1
        while falhas < int(cfg.get("max_falhas_consecutivas", 5)) and n <= ultima + 60:
            url = modelo.replace("{numero}", str(n))
            if not _host_permitido(url, hosts):
                log("URL fora do host configurado; abortando.")
                return
            dados = _baixar(url)
            if dados and dados.startswith(b"%PDF"):
                falhas = 0
                _salvar_se_relevante(str(n), dados, termos)
                processadas.add(str(n))
                cfg["ultima_edicao"] = n
            else:
                falhas += 1
            n += 1

    if listagem:
        if not _host_permitido(listagem, hosts):
            log("URL de listagem precisa ser https.")
            return
        html = _baixar(listagem)
        if html:
            hrefs = re.findall(rb'href=["\']([^"\']+\.pdf[^"\']*)["\']', html, re.I)
            for h in hrefs:
                url = urllib.parse.urljoin(listagem, h.decode("utf-8", "ignore"))
                ident = Path(urllib.parse.urlparse(url).path).stem
                if ident in processadas or not _host_permitido(url, hosts):
                    continue
                candidatos.append((ident, url))
        for ident, url in candidatos[: int(cfg.get("max_por_execucao", 30))]:
            dados = _baixar(url)
            if dados and dados.startswith(b"%PDF"):
                _salvar_se_relevante(ident, dados, termos)
                processadas.add(ident)

    cfg["edicoes_processadas"] = sorted(processadas, key=lambda x: (len(x), x))[-500:]
    cfg["ultima_verificacao"] = date.today().isoformat()
    CONFIG.write_text(json.dumps(cfg, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def _salvar_se_relevante(ident: str, dados: bytes, termos: list[str]) -> None:
    nome = re.sub(r"[^A-Za-z0-9_-]", "_", ident)[:60]
    if _relevante(dados, termos):
        destino = DIARIO_DIR / f"DO-{nome}.pdf"
        destino.write_bytes(dados)
        log(f"  + edição {ident} cita o concurso -> {destino.relative_to(RAIZ)}")
    else:
        log(f"  - edição {ident} sem menção ao concurso (descartada)")


# --------------------------------------------------------------------------
# 2. Leitura da homologação (Anexos II e III do Edital 23/2026)
# --------------------------------------------------------------------------
def info_pagina(texto: str) -> tuple[int | None, int | None]:
    ed = RE_EDICAO.search(texto)
    pg = RE_PAGINA.search(texto)
    num = (pg.group(1) or pg.group(2)) if pg else None
    return (int(ed.group(1)) if ed else None, int(num) if num else None)


def ler_homologacao(caminho: Path) -> dict:
    log(f"Lendo homologação: {caminho.relative_to(RAIZ)}")
    cargos: dict[str, dict] = {}
    classif: dict[tuple[str, str, str], tuple[float, int]] = {}
    edicao = None
    data_pub = None

    with pdfplumber.open(caminho) as pdf:
        secao = None
        cargo_atual = None
        em_anexo_iii = False
        for page in pdf.pages:
            texto = page.extract_text() or ""
            ed, pg = info_pagina(texto)
            edicao = edicao or ed
            if data_pub is None:
                m = RE_DATA.search(texto)
                if m and m.group(2) in MESES:
                    data_pub = date(int(m.group(3)), MESES[m.group(2)], int(m.group(1))).isoformat()

            if "ORDEM DE" in texto and "NOMEAÇÃO" in texto and "INSCRIÇÃO" in texto:
                em_anexo_iii = True
            if em_anexo_iii:
                for tabela in page.extract_tables():
                    for lin in tabela:
                        if not lin or len(lin) < 6:
                            continue
                        cod = limpar(lin[0])
                        if not re.fullmatch(r"\d{2}", cod):
                            continue
                        nome = limpar(lin[2])
                        sub_judice = "SUB JUDICE" in nome.upper()
                        nome = limpar(re.sub(r"\(\s*SUB JUDICE\s*\)", "", nome, flags=re.I))
                        lista_txt = limpar(lin[4]).upper()
                        cargo = cargos.setdefault(cod, {
                            "codigo": cod,
                            "nome": limpar(lin[1]).replace(" - ", " – ").replace("- ", "– "),
                            "lista": [],
                        })
                        cargo["lista"].append({
                            "o": int(limpar(lin[5])),
                            "i": limpar(lin[3]),
                            "n": nome,
                            "m": LISTAS.get(lista_txt, lista_txt),
                            "p": pg,
                            **({"sj": 1} if sub_judice else {}),
                        })
                continue

            # Anexo II: classificações e notas por lista
            for linha in texto.splitlines():
                for titulo, mod in SECOES_ANEXO_II:
                    if titulo in linha:
                        secao = mod
                mc = RE_CARGO.search(linha)
                if mc:
                    cargo_atual = mc.group(1)
                    continue
                ml = RE_LINHA_CLASS.match(linha)
                if ml and secao and cargo_atual:
                    classif[(cargo_atual, ml.group(1), secao)] = (float(ml.group(3)), int(ml.group(4)))

    # Junta nota/classificação da lista correspondente e a classificação geral (AC)
    for cod, cargo in cargos.items():
        cargo["lista"].sort(key=lambda e: e["o"])
        for e in cargo["lista"]:
            nota_cl = classif.get((cod, e["i"], e["m"]))
            geral = classif.get((cod, e["i"], "AC"))
            if nota_cl:
                e["nf"], e["cl"] = nota_cl
            elif geral:
                e["nf"] = geral[0]
            if geral:
                e["cg"] = geral[1]
        nomes = re.sub(r"\s+", " ", cargo["nome"])
        cargo["nome"] = nomes
        paginas = [e["p"] for e in cargo["lista"] if e.get("p")]
        cargo["paginas"] = [min(paginas), max(paginas)] if paginas else None

    log(f"  {sum(len(c['lista']) for c in cargos.values())} registros em {len(cargos)} cargos "
        f"(edição {edicao}, {data_pub})")
    return {"edicao": edicao, "data": data_pub, "cargos": cargos}


# --------------------------------------------------------------------------
# 3. Varredura dos Diários Oficiais posteriores (atos de nomeação etc.)
# --------------------------------------------------------------------------
PADROES_STATUS = [
    ("sem_efeito", re.compile(r"TORNA(R)? SEM EFEITO|TORNADO SEM EFEITO")),
    ("desistencia", re.compile(r"DESISTENCIA|DESISTIU|RENUNCIA")),
    ("final_fila", re.compile(r"FINAL DA? (LISTA|FILA)|REPOSICIONAMENTO")),
    ("exercicio", re.compile(r"ENTRA(DA|RAM|OU)? EM EXERCICIO|INICIO DO EXERCICIO")),
    ("posse", re.compile(r"\bPOSSE\b")),
    ("nomeado", re.compile(r"\bNOMEA(R|CAO|DOS?|DAS?)\b|\bNOMEIA\b|\bNOMEIO\b")),
]


def varrer_diarios(base: dict, homologacao: Path) -> list[dict]:
    if not DIARIO_DIR.exists():
        return []
    indice_insc: dict[str, list[tuple[str, dict]]] = {}
    indice_nome: dict[str, list[tuple[str, dict]]] = {}
    for cod, cargo in base["cargos"].items():
        for e in cargo["lista"]:
            indice_insc.setdefault(e["i"].upper(), []).append((cod, e))
            if len(e["n"].split()) >= 3:
                indice_nome.setdefault(normalizar(e["n"]), []).append((cod, e))

    achados: dict[tuple[str, str, str], dict] = {}
    for pdf_path in sorted(DIARIO_DIR.glob("*.pdf")):
        if pdf_path.resolve() == homologacao.resolve():
            continue
        try:
            pdf = pdfplumber.open(pdf_path)
        except Exception as e:  # PDF corrompido / malformado
            log(f"  ! não foi possível ler {pdf_path.name}: {e}")
            continue
        with pdf:
            for page in pdf.pages:
                bruto = page.extract_text() or ""
                ed, pg = info_pagina(bruto)
                texto = normalizar(bruto)
                # Divide em blocos por ato/edital para não misturar contextos
                blocos = re.split(r"(?=\bATO N[º°O.]|\bEDITAL N[º°O.]|\bPORTARIA N[º°O.]|_{10,})", texto)
                for bloco in blocos:
                    status = next((s for s, rx in PADROES_STATUS if rx.search(bloco)), None)
                    if not status:
                        continue
                    if "II CONCURSO" not in bloco and "CONCURSO PUBLICO" not in bloco \
                            and status not in ("nomeado", "posse", "exercicio"):
                        continue
                    encontrados = []
                    for insc in RE_INSC.findall(bloco.lower()):
                        encontrados += indice_insc.get(insc.upper(), [])
                    if not encontrados:
                        for nome, ents in indice_nome.items():
                            if nome in bloco:
                                encontrados += ents
                    encontrados = _desambiguar(encontrados, bloco, base)
                    for cod, e in encontrados:
                        chave = (cod, e["i"], status)
                        if chave in achados:
                            continue
                        achados[chave] = {
                            "cargo": cod,
                            "inscricao": e["i"],
                            "status": status,
                            "fonte": f"DO ALEMS n. {ed or '?'}, pág. {pg or '?'}",
                            "arquivo": str(pdf_path.relative_to(RAIZ)),
                            "auto": True,
                            **({"ambiguo": True} if e.get("_ambiguo") else {}),
                        }
    log(f"  {len(achados)} situação(ões) detectada(s) automaticamente nos Diários Oficiais")
    return list(achados.values())


def _desambiguar(encontrados: list[tuple[str, dict]], bloco: str, base: dict) -> list[tuple[str, dict]]:
    """Mesma pessoa/homônimo em mais de um cargo: mantém o cargo citado no ato."""
    cargos = {c for c, _ in encontrados}
    if len(cargos) <= 1:
        return encontrados
    citados = set()
    for cod in cargos:
        nome = normalizar(base["cargos"][cod]["nome"])
        nivel, _, area = nome.partition("–")
        nivel = "ANALISTA" if nivel.startswith("AN") else "TECNICO"
        area = area.strip()
        if area and area in bloco and nivel in bloco:
            citados.add(cod)
    if citados:
        return [(c, e) for c, e in encontrados if c in citados]
    # Não foi possível decidir: mantém todos, marcados para conferência manual
    return [(c, {**e, "_ambiguo": True}) for c, e in encontrados]


# --------------------------------------------------------------------------
# 4. Edital de abertura (Anexo VI – vagas) e retificações de vagas
#    Obs.: a ORDEM de nomeação vem exclusivamente da homologação (Anexo III do
#    Edital 23/2026). Do edital de abertura usamos apenas a quantidade de vagas
#    e informações complementares.
# --------------------------------------------------------------------------
RE_TOKEN_VAGA = re.compile(r"^(\d+|-+)$")
RE_BARREIRA = re.compile(r"(\d+)ª\s*posição|---")
RE_EDITAL_NUM = re.compile(r"EDITAL\s*N[º°o.]*\s*(\d+/\d{4})", re.I)


def _sem_espaco(txt: str) -> str:
    return re.sub(r"\s+", "", txt or "")


def _reais(valor: str) -> float:
    return float(valor.replace(".", "").replace(",", "."))


def _linha_vagas(linha: str) -> tuple[str, dict] | None:
    """'25 11 1 3 -'  ->  ('25', {ac:11, pcd:1, ppp:3, ind:0})  (colunas do Anexo VI)."""
    toks = linha.split()
    if len(toks) < 5 or not re.fullmatch(r"\d{2}", toks[0]) or not 1 <= int(toks[0]) <= 99:
        return None
    ult = toks[-4:]
    if not all(RE_TOKEN_VAGA.match(t) for t in ult):
        return None
    ac, pcd, ppp, ind = (int(t) if t.isdigit() else 0 for t in ult)
    return toks[0], {"ac": ac, "pcd": pcd, "ppp": ppp, "ind": ind, "total": ac + pcd + ppp + ind}


def ler_edital(caminho: Path) -> dict:
    log(f"Lendo edital de abertura: {caminho.relative_to(RAIZ)}")
    vagas: dict[str, dict] = {}
    barreira: dict[str, dict] = {}
    valores_rem: dict[str, list[float]] = {}
    edicao = data_pub = None
    validade = None
    reservas = {}
    em_quadro = False
    with pdfplumber.open(caminho) as pdf:
        for page in pdf.pages:
            texto = page.extract_text() or ""
            junto = _sem_espaco(texto)
            ed, _ = info_pagina(texto)
            if ed and not edicao:
                edicao = ed
            if not data_pub:
                m = RE_DATA.search(texto)
                if m and m.group(2) in MESES:
                    data_pub = date(int(m.group(3)), MESES[m.group(2)], int(m.group(1))).isoformat()

            for chave, rx in (("inicial", r"RemuneraçãoInicial:R\$([\d.]+,\d{2})"),
                              ("base", r"SalárioBasedeR\$([\d.]+,\d{2})"),
                              ("encargos", r"EncargosdoCargodeR\$([\d.]+,\d{2})")):
                valores_rem.setdefault(chave, []).extend(_reais(v) for v in re.findall(rx, junto))
            mv = re.search(r"validadede(\d+)\((\w+)\)anos", junto)
            if mv and not validade:
                validade = int(mv.group(1))
            for chave, rx in (("pcd", r"percen\S{0,3}ualde(\d+)%"), ("ppp", r"negros\(pre\S{0,3}osepardos\)(\d+)%"),
                              ("ind", r"indígenas(\d+)%")):
                mr = re.search(rx, junto)
                if mr and chave not in reservas:
                    reservas[chave] = int(mr.group(1))

            if "QUADROSDEDISTRIBUI" in junto:
                em_quadro = True
            for linha in texto.splitlines():
                if em_quadro and ("ANEXOVII" in _sem_espaco(linha) or "CRONOGRAMA" in linha):
                    em_quadro = False
                if em_quadro:
                    r = _linha_vagas(linha)
                    if r:
                        vagas[r[0]] = r[1]
                if "posição" in linha and re.match(r"^\s*\d{2}\b", linha):
                    pos = [int(x) if x else None for x in RE_BARREIRA.findall(linha)]
                    if len(pos) == 4:
                        barreira[linha.split()[0]] = dict(zip(("ac", "pcd", "ppp", "ind"), pos))
    # 1º bloco = Analista (superior), 2º = Técnico (médio), na ordem do edital
    remuneracao = [dict(zip(valores_rem, vals)) for vals in zip(*valores_rem.values())] if valores_rem else []
    log(f"  vagas de {len(vagas)} cargos; limite de habilitados de {len(barreira)} cargos")
    return {"edicao": edicao, "data": data_pub, "vagas": vagas, "barreira": barreira,
            "remuneracao": remuneracao, "validade_anos": validade, "reservas_pct": reservas}


def ler_retificacoes_vagas(pdfs: list[Path]) -> dict[str, dict]:
    """Procura editais que retificam a distribuição de vagas (ex.: Edital 22/2026)."""
    achados: dict[str, dict] = {}
    for caminho in pdfs:
        try:
            pdf = pdfplumber.open(caminho)
        except Exception as e:
            log(f"  ! não foi possível ler {caminho.name}: {e}")
            continue
        with pdf:
            for page in pdf.pages:
                texto = page.extract_text() or ""
                junto = _sem_espaco(texto).upper()
                if "RETIFICA" not in junto or "DISTRIBUIÇÃODEVAGAS" not in junto:
                    continue
                ed, pg = info_pagina(texto)
                num = RE_EDITAL_NUM.search(texto)
                for linha in texto.splitlines():
                    r = _linha_vagas(linha)
                    if r:
                        achados[r[0]] = {**r[1], "fonte": f"Edital nº {num.group(1) if num else '?'} "
                                                          f"(DO ALEMS n. {ed or '?'}, pág. {pg or '?'})",
                                         "_ordem": (ed or 0, pg or 0)}
    # Mantém a retificação mais recente de cada cargo
    return achados


def gerar_edital(base: dict, hom: Path) -> None:
    cfg = ler_config()
    rel = cfg.get("arquivo_edital", "publicacoes/Edital01-2025.pdf")
    caminho = (RAIZ / rel).resolve()
    if RAIZ not in caminho.parents or not caminho.exists():
        log(f"Edital de abertura não encontrado ({rel}); data/edital.json não atualizado.")
        return
    ed = ler_edital(caminho)
    pdfs = [hom] + (sorted(DIARIO_DIR.glob("*.pdf")) if DIARIO_DIR.exists() else [])
    retif = ler_retificacoes_vagas(pdfs)
    fonte_ed = f"Edital nº 01/2025 – Anexo VI (DO ALEMS n. {ed['edicao']})"

    niveis = {"ANALISTA": 0, "TECNICO": 1}
    cargos = {}
    for c in base["cargos"].values():
        cod = c["codigo"]
        nivel = "TECNICO" if normalizar(c["nome"]).startswith("TECNICO") else "ANALISTA"
        v = ed["vagas"].get(cod)
        item = {"nivel": "Técnico Legislativo – Ensino Médio" if nivel == "TECNICO"
                else "Analista Legislativo – Ensino Superior",
                "cadastro_reserva": True}
        if v:
            item["vagas_edital"] = v
            item["vagas"] = dict(v)
            item["fonte_vagas"] = fonte_ed
        if cod in retif:
            r = {k: val for k, val in retif[cod].items() if not k.startswith("_")}
            item["vagas"] = {k: r[k] for k in ("ac", "pcd", "ppp", "ind", "total")}
            item["fonte_vagas"] = f"{r['fonte']} – retifica o Anexo VI"
        if cod in ed["barreira"]:
            item["limite_habilitados"] = ed["barreira"][cod]
        rem = ed["remuneracao"]
        if len(rem) > niveis[nivel]:
            item["remuneracao"] = rem[niveis[nivel]]
        cargos[cod] = item

    saida = {
        "fonte": {"edital": "Edital nº 01/2025 (abertura)", "diario": f"Diário Oficial ALEMS n. {ed['edicao']}",
                  "data": ed["data"], "arquivo": rel},
        "validade_anos": ed["validade_anos"],
        "reservas_pct": ed["reservas_pct"],
        "gerado_em": date.today().isoformat(),
        "cargos": cargos,
    }
    _gravar_se_mudou(DADOS / "edital.json", json.dumps(saida, ensure_ascii=False, indent=1) + "\n",
                     ignorar="gerado_em")


# --------------------------------------------------------------------------
def localizar_homologacao() -> Path:
    cfg = ler_config()
    rel = cfg.get("arquivo_homologacao", "publicacoes/Diversos06.pdf")
    caminho = (RAIZ / rel).resolve()
    if RAIZ not in caminho.parents:
        sys.exit("arquivo_homologacao precisa estar dentro do repositório")
    if not caminho.exists():
        sys.exit(f"Arquivo de homologação não encontrado: {rel}")
    return caminho


def processar() -> None:
    hom = localizar_homologacao()
    base = ler_homologacao(hom)
    saida = {
        "fonte": {
            "descricao": "Edital nº 23/2026 – Anexo III (lista de alternância/nomeação) e Anexo II (classificação)",
            "diario": f"Diário Oficial ALEMS n. {base['edicao']}",
            "data": base["data"],
            "arquivo": str(hom.relative_to(RAIZ)),
        },
        "gerado_em": date.today().isoformat(),
        "cargos": [base["cargos"][k] for k in sorted(base["cargos"])],
    }
    destino = DADOS / "nomeacoes.json"
    novo = json.dumps(saida, ensure_ascii=False, separators=(",", ":"))
    _gravar_se_mudou(destino, novo, ignorar="gerado_em")

    gerar_edital(base, hom)

    situacoes = varrer_diarios(base, hom)
    _gravar_se_mudou(DADOS / "situacoes_auto.json",
                     json.dumps({"situacoes": situacoes}, ensure_ascii=False, indent=1) + "\n")


def _gravar_se_mudou(destino: Path, conteudo: str, ignorar: str | None = None) -> None:
    """Evita commits apenas pela data de geração."""
    if destino.exists() and ignorar:
        try:
            a = json.loads(destino.read_text(encoding="utf-8"))
            b = json.loads(conteudo)
            a.pop(ignorar, None)
            b.pop(ignorar, None)
            if a == b:
                log(f"  {destino.relative_to(RAIZ)} sem alterações")
                return
        except json.JSONDecodeError:
            pass
    elif destino.exists() and destino.read_text(encoding="utf-8") == conteudo:
        log(f"  {destino.relative_to(RAIZ)} sem alterações")
        return
    destino.parent.mkdir(parents=True, exist_ok=True)
    destino.write_text(conteudo, encoding="utf-8")
    log(f"  gravado {destino.relative_to(RAIZ)}")


def termos_busca() -> list[str]:
    arq = DADOS / "nomeacoes.json"
    if not arq.exists():
        return []
    dados = json.loads(arq.read_text(encoding="utf-8"))
    return sorted({normalizar(e["i"]) for c in dados["cargos"] for e in c["lista"]})


def main(argv: list[str]) -> None:
    acao = argv[1] if len(argv) > 1 else "tudo"
    if acao not in ("tudo", "baixar", "processar"):
        sys.exit(__doc__)
    if acao in ("tudo", "baixar"):
        baixar_diarios(termos_busca())
    if acao in ("tudo", "processar"):
        processar()


if __name__ == "__main__":
    main(sys.argv)
