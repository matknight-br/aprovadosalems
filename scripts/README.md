# Coletor de nomeações — II Concurso ALEMS

Alimenta a página `/nomeacoes` (`nomeacoes.html` + `nomeacoes.js`).

## Arquivos de dados (`data/`)

| Arquivo | Origem | Conteúdo |
|---|---|---|
| `nomeacoes.json` | gerado | Anexo III do Edital 23/2026 (lista de alternância/nomeação) + notas/classificação do Anexo II |
| `situacoes_auto.json` | gerado | Nomeação/posse/exercício/desistência detectados nos Diários Oficiais de `publicacoes/diario/` |
| `situacoes.json` | **manual** | Situações conferidas pela comissão (prevalecem sobre as automáticas) |
| `vagas.json` | **manual** | Vagas imediatas por cargo (e, opcionalmente, até qual ordem já houve convocação) |
| `fonte_diario.json` | manual/gerado | Endereço do Diário Oficial ALEMS e controle das edições já lidas |

## Execução local

```bash
pip install -r scripts/requirements.txt
python3 scripts/coletar_nomeacoes.py            # baixa (se configurado) e processa
python3 scripts/coletar_nomeacoes.py processar  # só reprocessa os PDFs locais
```

## Automação

O workflow `.github/workflows/atualizar-nomeacoes.yml` roda em dias úteis (e manualmente
em *Actions › Run workflow*). Para baixar as edições direto do Diário Oficial ALEMS, defina
em *Settings › Secrets and variables › Actions › Variables* **uma** das variáveis:

- `ALEMS_DO_URL_TEMPLATE` — URL de uma edição em PDF com `{numero}` no lugar do número
  (o coletor tenta as edições seguintes à `ultima_edicao`);
- `ALEMS_DO_LISTING_URL` — página que lista os PDFs das edições.

Sem essas variáveis, coloque manualmente os PDFs das edições em `publicacoes/diario/`
(o push dispara o processamento). Só são guardadas as edições que citam o concurso
ou algum candidato.

## Situação manual (`data/situacoes.json`)

```json
{ "situacoes": [
  { "cargo": "25", "inscricao": "0009547d", "status": "nomeado", "fonte": "DO ALEMS n. 3201, pág. 5" }
] }
```

`status`: `nomeado`, `posse`, `exercicio`, `desistencia`, `final_fila`, `sem_efeito`.
Registre apenas dados já publicados oficialmente (nome/inscrição/ato) — nada de CPF,
contato ou outro dado pessoal.
