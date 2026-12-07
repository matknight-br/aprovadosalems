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
contato ou outro dado pessoal. É este arquivo que vale para **todos os acessos**; as
marcações feitas na página (Assumir, Desistência, Final de Fila, Alvo) são só uma
simulação guardada no navegador de quem clicou.

Três formas de atualizar (todas validam cargo, inscrição, status e fonte contra
`data/nomeacoes.json` e mesclam pela chave cargo + inscrição + status — repetir a chave
só troca a fonte):

1. **Painel da comissão** (`nomeacoes.html` › *Comissão: situações oficiais*): monte o
   rascunho (busca por inscrição ou nome, ou *Trazer da minha simulação*, que converte
   Assumir → `posse`, Desistência → `desistencia`, Final de Fila → `final_fila`; confira e
   ajuste cada linha). A fonte é obrigatória. Depois:
   - **A — workflow (recomendado):** *Copiar lote e abrir workflow* › em *Run workflow*,
     cole no campo `lote` › *Run workflow*;
   - **B — arquivo completo:** *Baixar* ou *Copiar e abrir editor* › no editor do GitHub,
     substitua todo o conteúdo e faça o commit.

   O rascunho fica só no navegador (`localStorage`) até ser limpo.
2. **Workflow** *Registrar situação oficial (nomeações)* (`.github/workflows/registrar-situacao.yml`),
   em *Actions › Run workflow*: um registro por vez (ação, cargo, inscrição, status, fonte)
   ou um lote JSON. Só quem tem permissão de escrita no repositório consegue executar; o
   lote com qualquer erro é recusado inteiro e nada é gravado.
3. **Linha de comando** (`scripts/situacao.py`):

   ```bash
   python3 scripts/situacao.py adicionar --cargo 25 --inscricao 0009547d --status nomeado --fonte "DO ALEMS n. 3201, pág. 5"
   python3 scripts/situacao.py remover   --cargo 25 --inscricao 0009547d [--status nomeado]
   python3 scripts/situacao.py importar  lote.json      # lote do painel (ou "-" para ler de SITUACAO_LOTE/stdin)
   python3 scripts/situacao.py listar    [--cargo 25]
   ```

Após o commit, o GitHub Pages publica a mudança em cerca de 1 minuto.

## Compartilhar a simulação (página de nomeações)

A simulação de cada pessoa fica no `localStorage` do navegador (chave
`caalems-nomeacoes-v1`): não vai para o servidor, não aparece para outros acessos e se
perde ao limpar os dados do navegador. Para levá-la a outro computador ou mostrar a alguém:

- **Exportar arquivo**: baixa `caalems-simulacao-AAAA-MM-DD.json` com as marcações de
  todos os cargos;
- **Importar arquivo**: lê esse arquivo e pergunta se deve *Substituir* (troca as
  marcações dos cargos importados) ou *Mesclar* (soma; em conflito vale o arquivo). Os
  demais cargos não mudam;
- **Copiar link**: gera `nomeacoes.html?cargo=XX#sim=...`. A simulação vai no fragmento
  (`#`), que o navegador não envia ao servidor; ao abrir, a página pede confirmação antes
  de importar e retira o fragmento do endereço.

Na importação, cargos, inscrições e situações que não existem são descartados.

## Regra de ocupação das cadeiras (`nomeacoes.js`)

Cada linha da lista de alternância é uma **cadeira fixa**: Ordem e modalidade não mudam.

1. Vagas imediatas = as primeiras N cadeiras de cada modalidade (N = vagas do edital).
2. **Cascata completa por modalidade:** os candidatos ativos de cada modalidade
   ocupam as cadeiras daquela modalidade na ordem de classificação. Quem não assume,
   desiste ou tem a nomeação sem efeito sai da fila, e todos os seguintes da mesma
   modalidade sobem uma cadeira. Exemplo: se sai o 1º AC, o 2º AC passa à 1ª cadeira
   AC, o 3º à 2ª, e o 1º do cadastro reserva entra na última cadeira imediata.
3. Com `final_fila`, o candidato vai para o fim da fila da sua modalidade.
4. O candidato que está em mais de uma lista entra pela **posição mais favorável**: a
   cadeira de menor Ordem a que chegar, seja AC ou cota. Nas outras listas, a vez passa
   ao seguinte. Como isso já decorre da lista oficial, a página mostra esses
   deslocamentos em cinza ("ajuste da lista") e não os conta como reposição;
   verde/âmbar ficam só para mudanças por situação ou simulação.
5. Cadeira reservada imediata sem remanescentes da cota reverte à AC.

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
