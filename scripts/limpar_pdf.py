#!/usr/bin/env python3
"""
Limpeza de privacidade em PDFs antes de publicar.

  - remove metadados (Info: autor, título, criador... e XMP);
  - com --tarjar-emails, TARJA (remove de fato o texto, não só cobre) todos os
    e-mails do documento, exceto os informados em --manter, e apaga links mailto:.

PDFs com assinatura digital são recusados: qualquer regravação invalida a
assinatura. Use --forcar somente se o documento for reassinado em seguida.

Uso:
  python3 scripts/limpar_pdf.py publicacoes/Arquivo.pdf [...]
  python3 scripts/limpar_pdf.py --tarjar-emails --manter contato@exemplo.org publicacoes/Arquivo.pdf
  python3 scripts/limpar_pdf.py --verificar publicacoes/*.pdf     # só relatório, não altera

Os endereços tarjados não são exibidos nem gravados em lugar nenhum.
"""
from __future__ import annotations

import argparse
import os
import re
import sys
import tempfile

try:
    import pymupdf
except ImportError:  # pragma: no cover
    sys.exit("Instale a dependência: pip install pymupdf")

RE_EMAIL = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}")


def assinado(caminho: str, doc: "pymupdf.Document") -> bool:
    with open(caminho, "rb") as f:
        bruto = f.read()
    return doc.get_sigflags() > 0 or b"/ByteRange" in bruto


def emails_no_documento(doc: "pymupdf.Document") -> set[str]:
    """E-mails no texto, nos links e em qualquer objeto/stream do PDF."""
    achados: set[str] = set()
    for page in doc:
        achados |= set(RE_EMAIL.findall(page.get_text()))
        for ln in page.get_links():
            achados |= set(RE_EMAIL.findall(ln.get("uri") or ""))
    for xref in range(1, doc.xref_length()):
        try:
            obj = doc.xref_object(xref, compressed=False) or ""
            achados |= set(RE_EMAIL.findall(obj))
            # Imagens e fontes são binárias: bytes aleatórios podem "parecer" e-mails
            binario = re.search(r"/Subtype\s*/Image|/Length[123]\b|/FontFile|/Subtype\s*/(Type1C|CIDFontType0C|OpenType)", obj)
            if doc.xref_is_stream(xref) and not binario:
                dados = doc.xref_stream(xref) or b""
                achados |= set(RE_EMAIL.findall(dados.decode("latin-1", "ignore")))
        except Exception:
            continue
    m = doc.metadata or {}
    achados |= set(RE_EMAIL.findall(" ".join(v for v in m.values() if v)))
    achados |= set(RE_EMAIL.findall(doc.get_xml_metadata() or ""))
    return achados


def tarjar(doc: "pymupdf.Document", manter: set[str]) -> int:
    total = 0
    for page in doc:
        alvos = {e for e in RE_EMAIL.findall(page.get_text()) if e.lower() not in manter}
        for e in alvos:
            for ret in page.search_for(e):
                page.add_redact_annot(ret, fill=(0, 0, 0))
                total += 1
        # links mailto:/URLs que contenham e-mails a ocultar
        for ln in page.get_links():
            uri = ln.get("uri") or ""
            if any(e.lower() not in manter for e in RE_EMAIL.findall(uri)):
                page.add_redact_annot(ln["from"], fill=None)
                page.delete_link(ln)
        if alvos:
            page.apply_redactions(images=pymupdf.PDF_REDACT_IMAGE_NONE)
    return total


def limpar_metadados(doc: "pymupdf.Document") -> None:
    doc.set_metadata({})
    doc.del_xml_metadata()


def processar(caminho: str, args) -> bool:
    doc = pymupdf.open(caminho)
    nome = os.path.basename(caminho)
    manter = {m.lower() for m in args.manter}
    restantes = {e for e in emails_no_documento(doc) if e.lower() not in manter}
    meta = [k for k, v in (doc.metadata or {}).items() if v and k not in ("format", "encryption")]
    sig = assinado(caminho, doc)

    if args.verificar:
        print(f"{nome}: assinado={'sim' if sig else 'não'} | metadados={meta or '-'} | "
              f"xmp={'sim' if doc.get_xml_metadata() else 'não'} | e-mails além dos mantidos={len(restantes)}")
        return True
    if sig and not args.forcar:
        print(f"{nome}: IGNORADO – possui assinatura digital (use --forcar e reassine depois)")
        return False

    n = tarjar(doc, manter) if args.tarjar_emails else 0
    limpar_metadados(doc)
    pasta = os.path.dirname(os.path.abspath(caminho))
    fd, tmp = tempfile.mkstemp(suffix=".pdf", dir=pasta)
    os.close(fd)
    try:
        doc.save(tmp, garbage=4, deflate=True, clean=True)
        doc.close()
        # Verificação pós-gravação: nada de e-mail remanescente (se tarjado) nem metadados
        novo = pymupdf.open(tmp)
        sobra = {e for e in emails_no_documento(novo) if e.lower() not in manter} if args.tarjar_emails else set()
        meta_sobra = [k for k, v in (novo.metadata or {}).items() if v and k not in ("format", "encryption")]
        novo.close()
        if sobra:
            raise RuntimeError(f"{len(sobra)} e-mail(s) ainda presentes após a tarja")
        os.replace(tmp, caminho)
    except Exception as e:
        os.unlink(tmp)
        print(f"{nome}: ERRO – {e}; arquivo original mantido")
        return False
    print(f"{nome}: metadados removidos{f'; {n} ocorrência(s) de e-mail tarjada(s)' if n else ''}"
          f"{f' (restou: {meta_sobra})' if meta_sobra else ''}")
    return True


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("pdfs", nargs="+")
    ap.add_argument("--tarjar-emails", action="store_true", help="tarja e-mails (exceto --manter)")
    ap.add_argument("--manter", action="append", default=[], help="e-mail que não deve ser tarjado (repetível)")
    ap.add_argument("--verificar", action="store_true", help="apenas relatório, sem alterar arquivos")
    ap.add_argument("--forcar", action="store_true", help="processa mesmo PDFs assinados (invalida a assinatura)")
    args = ap.parse_args()
    ok = all([processar(p, args) for p in args.pdfs])
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
