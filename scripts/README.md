# Coletor de nomeações — II Concurso ALEMS

Alimenta a página `/nomeacoes` (`nomeacoes.html` + `nomeacoes.js`).

## Arquivos de dados (`data/`)

| Arquivo | Origem | Conteúdo |
|---|---|---|
| `nomeacoes.json` | gerado | Anexo III do Edital 23/2026 (lista de alternância/nomeação) + notas/classificação do Anexo II |
| `situacoes_auto.json` | gerado | Nomeação/posse/exercício/desistência detectados nos Diários Oficiais de `publicacoes/diario/` |
| `situacoes.json` | **manual** | Situações conferidas pela comissão (prevalecem sobre as automáticas) |
| `edital.json` | gerado | Do Edital 01/2025 (`publicacoes/Edital01-2025.pdf`): vagas por cargo/modalidade (Anexo VI), limite de habilitados, remuneração, % de reserva e validade. Aplica automaticamente retificações de vagas publicadas (ex.: Edital 22/2026 – cargo 16) |
| `vagas.json` | **manual** | Ajustes: até qual ordem já houve convocação (`convocados`) ou sobreposição de vagas (`ac`, `ppp`, `pcd`, `ind`) |
| `fonte_diario.json` | manual/gerado | Endereço do Diário Oficial ALEMS e controle das edições já lidas |

> A **ordem de nomeação** vem exclusivamente da homologação (Anexo III do Edital 23/2026).
> O edital de abertura é usado só para a quantidade de vagas e informações complementares.
>
> O PDF do edital tem fonte sem mapeamento para algumas letras ("t", "f"), por isso textos
> longos (como requisitos) não são extraídos — apenas números.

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

## Regra de ocupação das cadeiras (`nomeacoes.js`)

Cada linha da lista de alternância é uma **cadeira fixa**: Ordem e modalidade não mudam.

1. Vagas imediatas = as primeiras N cadeiras de cada modalidade (N = vagas do edital).
2. O titular ativo de uma cadeira imediata permanece nela. O mesmo vale para quem já
   foi convocado (nomeado/posse/exercício/assumiu).
3. Quando uma dessas cadeiras fica vaga (`desistencia`/não assume, `sem_efeito`,
   `final_fila` ou titular já convocado por outra lista), ela é ocupada pelo **próximo
   candidato disponível do cadastro reserva da mesma modalidade**. Se a cota não tiver
   remanescentes, a vaga reverte à AC.
4. No cadastro reserva, os candidatos restantes de cada modalidade sobem em cascata,
   na ordem. Exemplo: se AC 1, 14 e 15 não assumem, as AC 17, 19 e 20 ocupam as
   cadeiras 1, 14 e 15, e a AC da Ordem 22 passa à cadeira 17.
5. Com `final_fila`, o candidato vai para o fim da fila da sua modalidade.

## Limpeza de privacidade de PDFs (`scripts/limpar_pdf.py`)

Antes de publicar um PDF novo em `publicacoes/`:

```bash
pip install pymupdf
python3 scripts/limpar_pdf.py --verificar publicacoes/NovoArquivo.pdf
python3 scripts/limpar_pdf.py --tarjar-emails --manter <e-mail-da-comissão> publicacoes/NovoArquivo.pdf
```

- remove metadados (autor, título, XMP);
- `--tarjar-emails` apaga de fato (não só cobre) os e-mails de terceiros e links `mailto:`;
- PDFs **assinados digitalmente são recusados**: regravar invalida a assinatura. O ideal é
  limpar/tarjar o documento **antes** de assiná-lo.
- Imagens (prints, comprovantes) não são tratadas: revise-as manualmente.
