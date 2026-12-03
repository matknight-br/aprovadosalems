/* =========================================================================
 * Nomeações e Convocações — II Concurso ALEMS (CAALEMS)
 *
 * Dados:   data/nomeacoes.json      (gerado por scripts/coletar_nomeacoes.py)
 *          data/vagas.json          (vagas imediatas por cargo — manual)
 *          data/situacoes.json      (situações oficiais conferidas — manual)
 *          data/situacoes_auto.json (situações detectadas nos Diários Oficiais)
 *
 * Privacidade: nenhuma informação digitada ou marcada nesta página sai do
 * navegador. A simulação (Assumir/Desistência/Final de fila/Alvo) fica apenas
 * no localStorage do próprio usuário.
 * ========================================================================= */
(function () {
    'use strict';

    const CHAVE_LOCAL = 'caalems-nomeacoes-v1';
    const LOTE = 300; // linhas renderizadas por vez

    const MOD = {
        AC:  { nome: 'Ampla Concorrência', curto: 'AC',  cor: 'bg-blue-100 text-blue-800 border-blue-200 dark:bg-blue-900/40 dark:text-blue-200 dark:border-blue-800' },
        PPP: { nome: 'Negros (PPP)',       curto: 'PPP', cor: 'bg-violet-100 text-violet-800 border-violet-200 dark:bg-violet-900/40 dark:text-violet-200 dark:border-violet-800' },
        PCD: { nome: 'Pessoa com Deficiência', curto: 'PCD', cor: 'bg-teal-100 text-teal-800 border-teal-200 dark:bg-teal-900/40 dark:text-teal-200 dark:border-teal-800' },
        IND: { nome: 'Indígena',           curto: 'IND', cor: 'bg-orange-100 text-orange-800 border-orange-200 dark:bg-orange-900/40 dark:text-orange-200 dark:border-orange-800' },
    };
    const ORDEM_MODS = ['AC', 'PPP', 'PCD', 'IND'];

    const ROTULO_STATUS = {
        nomeado: 'Nomeado(a)', posse: 'Tomou posse', exercicio: 'Em exercício', assumiu: 'Assumiu',
        desistencia: 'Desistência', final_fila: 'Final de fila', sem_efeito: 'Nomeação sem efeito',
    };
    const PRIORIDADE = ['sem_efeito', 'desistencia', 'final_fila', 'exercicio', 'posse', 'nomeado'];

    // ------------------------------------------------------------------ util
    const $ = (s) => document.querySelector(s);
    const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
    const ord = (n) => `${String(n).padStart(2, '0')}º`;
    const plural = (n, s, p) => `${n} ${n === 1 ? s : p}`;

    function toast(msg) {
        const t = $('#toast');
        t.textContent = msg;
        t.style.opacity = '1';
        clearTimeout(toast._t);
        toast._t = setTimeout(() => { t.style.opacity = '0'; }, 1800);
    }

    async function carregarJSON(url, padrao) {
        try {
            const r = await fetch(url, { cache: 'no-cache' });
            if (!r.ok) throw new Error(r.status);
            return await r.json();
        } catch (e) {
            if (padrao !== undefined) return padrao;
            throw e;
        }
    }

    function lerLocal() {
        try { return JSON.parse(localStorage.getItem(CHAVE_LOCAL)) || {}; } catch { return {}; }
    }
    function gravarLocal() {
        try { localStorage.setItem(CHAVE_LOCAL, JSON.stringify(estado.local)); } catch { /* modo privado */ }
    }

    // ---------------------------------------------------------------- estado
    const estado = {
        base: null, edital: null, vagas: {}, oficiais: {}, mencoes: {}, local: lerLocal(),
        cargo: null, busca: '', modalidade: 'todas', situacao: 'todos', soConvocados: false, limite: LOTE,
    };

    function localCargo() {
        const c = estado.cargo.codigo;
        estado.local[c] = estado.local[c] || { sim: {}, alvo: null };
        return estado.local[c];
    }

    // Situação oficial por cargo+inscrição (manual > automática; maior prioridade vence)
    function montarOficiais(manual, auto) {
        const indexar = (lista, origem) => {
            const mapa = {};
            for (const s of lista || []) {
                if (!s || !s.cargo || !s.inscricao || !ROTULO_STATUS[s.status]) continue;
                const k = `${String(s.cargo).padStart(2, '0')}|${String(s.inscricao).toLowerCase()}`;
                if (s.ambiguo) { // homônimo/cargo não identificado: só alerta, não altera o cálculo
                    (estado.mencoes[k] = estado.mencoes[k] || []).push(`${ROTULO_STATUS[s.status]} — ${s.fonte || ''}`);
                    continue;
                }
                const ex = mapa[k];
                if (!ex || PRIORIDADE.indexOf(s.status) < PRIORIDADE.indexOf(ex.status)) {
                    mapa[k] = { status: s.status, fonte: s.fonte || '', origem };
                }
            }
            return mapa;
        };
        // Situações conferidas manualmente sobrepõem as detectadas automaticamente
        return Object.assign(indexar(auto && auto.situacoes, 'auto'), indexar(manual && manual.situacoes, 'manual'));
    }

    function oficial(insc) {
        return estado.oficiais[`${estado.cargo.codigo}|${insc.toLowerCase()}`] || null;
    }

    // Situação efetiva: simulação local > oficial
    function situacao(insc) {
        const sim = localCargo().sim[insc];
        if (sim) return { status: sim, local: true };
        const of = oficial(insc);
        return of ? { status: of.status, local: false, fonte: of.fonte, origem: of.origem } : null;
    }
    const inativo = (st) => !!st && (st.status === 'desistencia' || st.status === 'sem_efeito');
    const noFinal = (st) => !!st && st.status === 'final_fila';

    // --------------------------------------------------------------- cálculo
    function cotas(cargo) {
        const cfg = estado.vagas[cargo.codigo] || {};
        const ed = infoEdital(cargo.codigo);
        const q = { AC: 0, PPP: 0, PCD: 0, IND: 0 };
        const explicito = ORDEM_MODS.some((m) => Number.isFinite(cfg[m.toLowerCase()]));
        if (!explicito && ed && ed.vagas) {
            // Vagas do Anexo VI do Edital 01/2025 (já com retificações publicadas)
            for (const m of ORDEM_MODS) q[m] = Number(ed.vagas[m.toLowerCase()]) || 0;
            q.total = ORDEM_MODS.reduce((s, m) => s + q[m], 0);
            q.fonte = ed.fonte_vagas || '';
            return q;
        }
        if (!explicito && !cfg.imediatas) return null;
        if (explicito) {
            for (const m of ORDEM_MODS) q[m] = Number(cfg[m.toLowerCase()]) || 0;
        } else {
            // Divisão por modalidade = posições da lista de alternância dentro das vagas imediatas
            for (const e of cargo.lista) if (e.o <= cfg.imediatas) q[e.m] = (q[e.m] || 0) + 1;
        }
        q.total = ORDEM_MODS.reduce((s, m) => s + q[m], 0);
        q.fonte = cfg.fonte || 'data/vagas.json';
        return q;
    }

    function infoEdital(codigo) {
        return (estado.edital && estado.edital.cargos && estado.edital.cargos[codigo]) || null;
    }

    /**
     * Distribui as vagas imediatas seguindo a ordem de nomeação.
     * - candidato já convocado em outra lista: a linha repetida é "pulada";
     * - desistência / sem efeito: sai da fila e a vaga vai ao próximo da mesma modalidade;
     * - final de fila: vai para o fim da lista;
     * - vaga reservada sem candidatos remanescentes reverte para a ampla concorrência.
     */
    function distribuir(cargo, q, comSituacoes) {
        const st = (i) => (comSituacoes ? situacao(i) : null);
        const seq = cargo.lista.filter((e) => !noFinal(st(e.i))).concat(cargo.lista.filter((e) => noFinal(st(e.i))));
        const assento = new Map();   // ordem -> {mod, idx}
        const pessoa = new Map();    // inscrição -> ordem em que foi convocada
        const usados = { AC: 0, PPP: 0, PCD: 0, IND: 0 };
        const quota = Object.assign({}, q || { AC: 0, PPP: 0, PCD: 0, IND: 0 });

        const passar = (somente) => {
            for (const e of seq) {
                if (somente && e.m !== somente) continue;
                if (assento.has(e.o) || pessoa.has(e.i) || inativo(st(e.i))) continue;
                if (usados[e.m] < quota[e.m]) {
                    usados[e.m] += 1;
                    assento.set(e.o, { mod: e.m, idx: usados[e.m] });
                    pessoa.set(e.i, e.o);
                }
            }
        };
        passar(null);
        const sobra = ['PPP', 'PCD', 'IND'].reduce((s, m) => s + Math.max(0, quota[m] - usados[m]), 0);
        if (sobra > 0 && q) { quota.AC += sobra; passar('AC'); }

        // Fila do cadastro reserva por modalidade
        const fila = new Map();
        const pos = { AC: 0, PPP: 0, PCD: 0, IND: 0 };
        for (const e of seq) {
            if (assento.has(e.o) || pessoa.has(e.i) || inativo(st(e.i))) continue;
            pos[e.m] += 1;
            fila.set(e.o, pos[e.m]);
        }
        return { assento, pessoa, fila, quota };
    }

    function calcular() {
        const cargo = estado.cargo;
        const q = cotas(cargo);
        const base = distribuir(cargo, q, false);
        const atual = distribuir(cargo, q, true);

        // Vagas desocupadas (estavam no quadro inicial e saíram) -> reposições
        const porOrdem = new Map(cargo.lista.map((e) => [e.o, e]));
        const saidas = [...base.assento.keys()].filter((o) => !atual.assento.has(o)).sort((a, b) => a - b);
        const entradas = [...atual.assento.keys()].filter((o) => !base.assento.has(o)).sort((a, b) => a - b);
        const reposPara = new Map(); // ordem que saiu -> ordem que entrou
        const reposDe = new Map();   // ordem que entrou -> ordem que saiu
        const livres = entradas.slice();
        for (const o of saidas) {
            const m = porOrdem.get(o).m;
            let i = livres.findIndex((x) => porOrdem.get(x).m === m);
            if (i < 0) i = livres.findIndex((x) => porOrdem.get(x).m === 'AC');
            if (i < 0) i = 0;
            if (livres[i] !== undefined) {
                reposPara.set(o, livres[i]);
                reposDe.set(livres[i], o);
                livres.splice(i, 1);
            }
        }
        // Linhas cuja vaga saiu porque o próprio candidato foi convocado por outra lista
        for (const o of saidas) {
            const e = porOrdem.get(o);
            if (atual.pessoa.has(e.i) && !reposPara.has(o)) reposPara.set(o, null);
        }
        return { q, base, atual, reposPara, reposDe, porOrdem };
    }

    // ------------------------------------------------------------- renderização
    function badgeMod(m) {
        const d = MOD[m] || { nome: m, cor: 'bg-slate-100 text-slate-700 border-slate-200' };
        return `<span class="inline-block whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-bold ${d.cor}">${esc(d.nome)}</span>`;
    }

    function resumoCotas(q) {
        if (!q) return 'Não cadastradas';
        if (!q.total) return 'Somente cadastro reserva';
        return ORDEM_MODS.filter((m) => q[m]).map((m) => `${q[m]} ${MOD[m].curto}`).join(' • ');
    }

    function card(titulo, valor, sub, tema) {
        const temas = {
            neutro: 'border-slate-200 dark:border-slate-700',
            verde: 'border-emerald-300 dark:border-emerald-700',
            azul: 'border-blue-300 dark:border-blue-700',
            vermelho: 'border-rose-300 dark:border-rose-700',
            indigo: 'border-indigo-300 dark:border-indigo-700',
        };
        const corTitulo = { neutro: 'text-slate-500 dark:text-slate-400', verde: 'text-emerald-700 dark:text-emerald-400', azul: 'text-blue-700 dark:text-blue-400', vermelho: 'text-rose-700 dark:text-rose-400', indigo: 'text-indigo-700 dark:text-indigo-300' }[tema];
        const corValor = { neutro: 'text-slate-900 dark:text-white', verde: 'text-emerald-700 dark:text-emerald-400', azul: 'text-blue-800 dark:text-blue-300', vermelho: 'text-rose-700 dark:text-rose-400', indigo: 'text-indigo-900 dark:text-indigo-200' }[tema];
        return `<div class="bg-white dark:bg-slate-800 rounded-xl border ${temas[tema]} shadow-sm p-4 min-w-0">
            <div class="text-[11px] font-bold uppercase tracking-wider ${corTitulo}">${titulo}</div>
            <div class="mt-1 ${tema === 'indigo' ? 'text-base' : 'text-2xl'} font-extrabold ${corValor} break-words">${valor}</div>
            <div class="mt-1 text-xs text-slate-500 dark:text-slate-400">${sub}</div></div>`;
    }

    function textoAlvo(calc) {
        const insc = localCargo().alvo;
        if (!insc) return null;
        const entradas = estado.cargo.lista.filter((e) => e.i === insc);
        if (!entradas.length) return null;
        const pessoa = entradas[0];
        const st = situacao(insc);
        let msg;
        if (calc.atual.pessoa.has(insc)) {
            const o = calc.atual.pessoa.get(insc);
            const a = calc.atual.assento.get(o);
            msg = `Dentro das vagas imediatas (${a.idx}ª/${calc.atual.quota[a.mod]} ${MOD[a.mod].curto})`;
        } else if (inativo(st)) {
            msg = ROTULO_STATUS[st.status];
        } else if (!calc.q) {
            msg = 'Vagas imediatas deste cargo ainda não cadastradas';
        } else {
            let melhor = null;
            for (const e of entradas) {
                const p = calc.atual.fila.get(e.o);
                if (p && (!melhor || p < melhor.p)) melhor = { p, m: e.m };
            }
            msg = melhor ? `Faltam ${plural(melhor.p, 'saída imediata', 'saídas imediatas')} na ${MOD[melhor.m].curto}` : '—';
        }
        const ordens = entradas.map((e) => e.o).join(' / ');
        return { titulo: `Alvo: ${pessoa.n.split(' ').slice(0, 2).join(' ')}`, valor: `Ordem ${ordens} • ${pessoa.i}`, sub: msg };
    }

    function renderCards(calc) {
        const cargo = estado.cargo;
        const cfg = estado.vagas[cargo.codigo] || {};
        const distintos = new Set(cargo.lista.map((e) => e.i)).size;
        const convocados = cfg.convocados || null;
        const sit = { assumiu: 0, desist: 0, final: 0, nomeado: 0 };
        for (const i of new Set(cargo.lista.map((e) => e.i))) {
            const s = situacao(i);
            if (!s) continue;
            if (['assumiu', 'posse', 'exercicio'].includes(s.status)) sit.assumiu++;
            else if (s.status === 'nomeado') sit.nomeado++;
            else if (s.status === 'final_fila') sit.final++;
            else if (inativo(s)) sit.desist++;
        }
        const q = calc.q;
        const alvo = textoAlvo(calc);
        $('#cards').innerHTML = [
            card(convocados ? 'Total convocados' : 'Total na lista', convocados || cargo.lista.length,
                convocados ? `Ordem 1 a ${convocados} no PDF • lista com ${cargo.lista.length}` : `${distintos} candidatos distintos`, 'neutro'),
            card('Vagas imediatas', q ? q.total : '—', q ? esc(resumoCotas(q)) : 'Cadastre em data/vagas.json', 'verde'),
            card('Cadastro de reserva', q ? Math.max(0, (convocados || distintos) - q.total) : distintos,
                convocados ? 'Demais convocados (CR)' : 'Demais classificados (CR)', 'neutro'),
            card('Assumiram / Exercício', sit.assumiu,
                `${sit.nomeado} nomeado(s) aguardando • ${calc.reposDe.size} reposição(ões)`, 'azul'),
            card('Desist. / Final fila', sit.desist + sit.final, `${sit.desist} desist. • ${sit.final} final fila`, 'vermelho'),
            alvo ? card(esc(alvo.titulo), esc(alvo.valor), esc(alvo.sub), 'indigo')
                 : card('Alvo', '—', 'Clique em <i class="fa-solid fa-crosshairs"></i> ALVO em uma linha para acompanhar um candidato', 'indigo'),
        ].join('');
    }

    function enquadramento(e, calc) {
        const a = calc.atual.assento.get(e.o);
        const st = situacao(e.i);
        if (a) {
            const de = calc.reposDe.get(e.o);
            const base = `Vaga Imediata (${a.idx}ª/${calc.atual.quota[a.mod]} ${MOD[a.mod].curto})`;
            if (de !== undefined) {
                return `<span class="inline-block rounded-md border border-emerald-300 bg-emerald-50 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-200 dark:border-emerald-700 px-2.5 py-1 text-xs font-bold">Reposição • ${esc(base)}</span>
                        <div class="text-[11px] text-slate-500 mt-1">na vaga da Ordem ${de}</div>`;
            }
            return `<span class="inline-block rounded-md border border-blue-300 bg-blue-50 text-blue-800 dark:bg-blue-900/30 dark:text-blue-200 dark:border-blue-700 px-2.5 py-1 text-xs font-bold">${esc(base)}</span>`;
        }
        if (inativo(st)) return `<span class="text-xs font-semibold text-slate-500">Fora da fila</span>`;
        const outra = calc.atual.pessoa.get(e.i);
        if (outra !== undefined && outra !== e.o) {
            const m = calc.porOrdem.get(outra).m;
            return `<span class="inline-block rounded-md border border-slate-300 bg-slate-100 text-slate-600 dark:bg-slate-700 dark:text-slate-300 dark:border-slate-600 px-2.5 py-1 text-xs font-semibold">Convocado(a) na Ordem ${outra} (${MOD[m].curto})</span>`;
        }
        const p = calc.atual.fila.get(e.o);
        const rot = calc.q ? 'Cadastro Reserva' : 'Classificado(a)';
        return `<span class="inline-block rounded-md border border-slate-200 bg-white text-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-600 px-2.5 py-1 text-xs font-semibold">${rot}${p ? ` • ${p}º na fila ${MOD[e.m].curto}` : ''}</span>${noFinal(st) ? '<div class="text-[11px] text-amber-600 mt-1">reposicionado(a) no final da fila</div>' : ''}`;
    }

    function acoes(e) {
        const sim = localCargo().sim[e.i];
        const of = oficial(e.i);
        const alvo = localCargo().alvo === e.i;
        const b = (acao, txt) => `<button type="button" class="btn-acao" data-acao="${acao}" data-insc="${esc(e.i)}" aria-pressed="${(acao === 'alvo' ? alvo : sim === acao) ? 'true' : 'false'}">${txt}</button>`;
        let status = '<span class="text-slate-500">Status: Aguardando</span>';
        if (sim) status = `<span class="text-indigo-600 dark:text-indigo-300 font-semibold">Status: ${esc(ROTULO_STATUS[sim])} <span class="font-normal text-slate-400">(simulação local)</span></span>`;
        else if (of) status = `<span class="text-emerald-700 dark:text-emerald-400 font-semibold"><i class="fa-solid fa-landmark mr-1"></i>${esc(ROTULO_STATUS[of.status])}</span>`;
        const fonte = of ? `<div class="text-[11px] text-slate-500 mt-0.5" title="${of.origem === 'auto' ? 'Detectado automaticamente no Diário Oficial — sujeito a conferência' : 'Conferido pela comissão'}">${esc(of.fonte)}${of.origem === 'auto' ? ' • auto' : ''}${sim ? ` • oficial: ${esc(ROTULO_STATUS[of.status])}` : ''}</div>` : '';
        const mencoes = estado.mencoes[`${estado.cargo.codigo}|${e.i.toLowerCase()}`];
        const alerta = mencoes ? `<div class="text-[11px] text-amber-600 dark:text-amber-400 mt-0.5" title="Nome citado em ato do Diário Oficial sem identificação clara do cargo. Conferir.">⚠ Possível menção: ${esc(mencoes.join('; '))} (conferir)</div>` : '';
        return `<div class="flex flex-wrap gap-1.5">${b('assumiu', 'Assumir')}${b('desistencia', 'Desistência')}${b('final_fila', 'Final de Fila')}${b('alvo', '<i class="fa-solid fa-crosshairs"></i> Alvo')}</div>
                <div class="mt-1.5 text-xs">${status}${fonte}${alerta}</div>`;
    }

    function categoria(e, calc) {
        const s = situacao(e.i);
        const cats = new Set();
        if (calc.atual.assento.has(e.o)) cats.add('imediata');
        if (!s) cats.add('aguardando');
        else if (['assumiu', 'posse', 'exercicio'].includes(s.status)) cats.add('assumiu');
        else if (s.status === 'nomeado') { cats.add('nomeado'); cats.add('aguardando'); }
        else if (s.status === 'final_fila') cats.add('final_fila');
        else cats.add('desistencia');
        return cats;
    }

    function filtrar(calc) {
        const termo = norm(estado.busca);
        const cfg = estado.vagas[estado.cargo.codigo] || {};
        return estado.cargo.lista.filter((e) => {
            if (estado.soConvocados && cfg.convocados && e.o > cfg.convocados && !calc.atual.assento.has(e.o)) return false;
            if (estado.modalidade !== 'todas' && e.m !== estado.modalidade) return false;
            if (estado.situacao !== 'todos' && !categoria(e, calc).has(estado.situacao)) return false;
            if (termo && !norm(e.n).includes(termo) && !e.i.toUpperCase().includes(termo)) return false;
            return true;
        });
    }

    function linha(e, calc) {
        const st = situacao(e.i);
        const fora = inativo(st) || noFinal(st);
        const alvo = localCargo().alvo === e.i;
        const nota = e.nf != null ? `Nota ${e.nf.toFixed(2).replace('.', ',')}` : '';
        const clas = [e.cl ? `${e.cl}º na lista ${MOD[e.m].curto}` : '', e.cg && e.m !== 'AC' ? `${e.cg}º geral` : ''].filter(Boolean).join(' • ');
        let html = `<tr class="${fora ? 'linha-inativa bg-slate-50 dark:bg-slate-900/40' : 'hover:bg-slate-50 dark:hover:bg-slate-700/40'} ${alvo ? 'ring-2 ring-inset ring-indigo-400' : ''}" data-ordem="${e.o}">
            <td class="px-4 py-3 text-center align-middle">
                <span class="inline-block rounded-md border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-700 px-2 py-1 text-xs font-extrabold">${ord(e.o)}</span>
                <div class="text-[11px] text-slate-500 mt-1">Cód. ${esc(estado.cargo.codigo)}${e.p ? ` • pág. ${e.p}` : ''}</div>
            </td>
            <td class="px-4 py-3 align-middle"><code class="copiavel text-xs font-semibold" data-copiar="${esc(e.i)}" title="Copiar inscrição">${esc(e.i)}</code></td>
            <td class="px-4 py-3 align-middle">
                <span class="copiavel font-bold text-slate-900 dark:text-white" data-copiar="${esc(e.n)}" title="Copiar nome">${esc(e.n)}</span>
                ${e.sj ? '<span class="ml-1 inline-block rounded bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200 px-1.5 py-0.5 text-[10px] font-bold uppercase">sub judice</span>' : ''}
                <div class="text-[11px] text-slate-500">${esc([nota, clas].filter(Boolean).join(' • '))}</div>
            </td>
            <td class="px-4 py-3 align-middle">${badgeMod(e.m)}<div class="text-[11px] text-slate-500 mt-1">${esc(MOD[e.m] ? (e.m === 'AC' ? 'Ampla Concorrência' : 'Vaga reservada') : '')}</div></td>
            <td class="px-4 py-3 align-middle">${enquadramento(e, calc)}</td>
            <td class="px-4 py-3 align-middle manter">${acoes(e)}</td>
        </tr>`;
        if (calc.reposPara.has(e.o)) {
            const novo = calc.reposPara.get(e.o);
            const ent = novo != null ? calc.porOrdem.get(novo) : null;
            html += `<tr class="bg-emerald-50/70 dark:bg-emerald-900/10"><td></td><td colspan="5" class="px-4 py-2 text-xs text-emerald-800 dark:text-emerald-300">
                <i class="fa-solid fa-arrow-turn-up rotate-90 mr-2"></i>${ent
                    ? `<strong>Reposição:</strong> Ordem ${ent.o} — <strong>${esc(ent.n)}</strong> (${esc(MOD[ent.m].curto)}) assume esta vaga imediata.`
                    : 'Vaga redistribuída: candidato(a) convocado(a) por outra lista.'}
                ${ent ? `<button type="button" class="ml-2 underline" data-ir="${ent.o}">ir para a linha</button>` : ''}</td></tr>`;
        }
        return html;
    }

    function render() {
        if (!estado.cargo) return;
        const calc = calcular();
        const cargo = estado.cargo;
        const cfg = estado.vagas[cargo.codigo] || {};
        const q = calc.q;

        $('#tituloCargo').textContent = `(Cargo ${cargo.codigo})`;
        $('#resumoVagas').textContent = q ? resumoCotas(q) : 'Não cadastradas';
        $('#tituloQuadro').textContent = `Quadro de Convocações e Reposições — Cargo ${cargo.codigo} (${cargo.nome})`;
        const f = estado.base.fonte;
        $('#subtituloQuadro').textContent = `Cód. ${cargo.codigo} • ${f.diario}${f.data ? ` (${f.data.split('-').reverse().join('/')})` : ''}${cargo.paginas ? ` • págs. ${cargo.paginas[0]}–${cargo.paginas[1]}` : ''} • Clique no nome ou inscrição para copiar`;
        $('#badgeQuadro').textContent = q
            ? (q.total ? `${q.total} Imediatas (${resumoCotas(q)})${cfg.convocados ? ` • ${Math.max(0, cfg.convocados - q.total)} CR` : ''}` : 'Somente cadastro reserva')
            : `${cargo.lista.length} na lista de alternância`;
        $('#badgeQuadro').title = q && q.fonte ? `Vagas: ${q.fonte}` : '';
        renderEdital(q);

        const wrap = $('#wrapConvocados');
        wrap.classList.toggle('hidden', !cfg.convocados);
        $('#lblConvocados').textContent = cfg.convocados ? `Somente convocados (Ordem 1 a ${cfg.convocados})` : '';

        renderCards(calc);

        const linhas = filtrar(calc);
        const visiveis = linhas.slice(0, estado.limite);
        $('#corpoTabela').innerHTML = visiveis.length
            ? visiveis.map((e) => linha(e, calc)).join('')
            : '<tr><td colspan="6" class="px-4 py-10 text-center text-slate-500"><i class="fa-solid fa-magnifying-glass-minus mr-2"></i>Nenhum registro com os filtros atuais.</td></tr>';
        $('#rodapeTabela').innerHTML = linhas.length > visiveis.length
            ? `<button type="button" id="btnMais" class="rounded-lg bg-institucional-600 hover:bg-institucional-800 text-white text-sm font-semibold px-5 py-2">Mostrar mais ${Math.min(LOTE, linhas.length - visiveis.length)} de ${linhas.length - visiveis.length} restantes</button>`
            : '';
        const pessoas = new Set(linhas.map((e) => e.i)).size;
        $('#contagem').textContent = `Exibindo ${linhas.length} linha(s) (${pessoas} candidato(s))`;

        const dados = new URLSearchParams(location.search);
        if (dados.get('cargo') !== cargo.codigo) {
            dados.set('cargo', cargo.codigo);
            history.replaceState(null, '', `${location.pathname}?${dados.toString()}`);
        }
    }

    // ------------------------------------------------- painel do edital
    const brl = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    const dataBR = (iso) => iso ? iso.split('-').reverse().join('/') : '';

    function renderEdital(q) {
        const painel = $('#painelEdital');
        const ed = infoEdital(estado.cargo.codigo);
        if (!estado.edital || !ed) { painel.classList.add('hidden'); return; }
        const itens = [];
        const item = (icone, titulo, valor, sub) => itens.push(`<div class="min-w-0">
            <div class="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400"><i class="fa-solid ${icone} mr-1"></i>${titulo}</div>
            <div class="mt-0.5 text-sm font-semibold text-slate-800 dark:text-slate-100">${valor}</div>
            ${sub ? `<div class="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">${sub}</div>` : ''}</div>`);

        item('fa-graduation-cap', 'Nível', esc(ed.nivel || '—'));
        if (ed.remuneracao && ed.remuneracao.inicial) {
            const r = ed.remuneracao;
            item('fa-money-bill-wave', 'Remuneração inicial', brl(r.inicial),
                r.base && r.encargos ? `Salário base ${brl(r.base)} + encargos ${brl(r.encargos)}` : '');
        }
        if (q) {
            const v = ed.vagas_edital;
            const mudou = v && ed.vagas && v.total === ed.vagas.total && ['ac', 'pcd', 'ppp', 'ind'].some((k) => v[k] !== ed.vagas[k]);
            const original = mudou ? `Original: ${ORDEM_MODS.filter((m) => v[m.toLowerCase()]).map((m) => `${v[m.toLowerCase()]} ${MOD[m].curto}`).join(' • ')}. ` : '';
            item('fa-chair', 'Vagas do edital', `${q.total ? `${q.total} (${esc(resumoCotas(q))})` : 'Nenhuma imediata'} + cadastro reserva`,
                esc(original + (q.fonte || '')));
        }
        if (ed.limite_habilitados) {
            const l = ed.limite_habilitados;
            const txt = ORDEM_MODS.filter((m) => l[m.toLowerCase()]).map((m) => `${MOD[m].curto} até ${l[m.toLowerCase()]}ª`).join(' • ');
            item('fa-filter', 'Limite de habilitados', esc(txt || '—'), 'Candidatos mais bem classificados considerados habilitados, por lista (Edital 01/2025)');
        }
        const pct = estado.edital.reservas_pct || {};
        if (pct.pcd || pct.ppp || pct.ind) {
            item('fa-scale-balanced', 'Reserva de vagas', esc([pct.pcd && `PCD ${pct.pcd}%`, pct.ppp && `Negros ${pct.ppp}%`, pct.ind && `Indígenas ${pct.ind}%`].filter(Boolean).join(' • ')),
                'Inclui as vagas que surgirem na validade do concurso');
        }
        const hom = estado.base.fonte.data;
        const anos = estado.edital.validade_anos;
        if (hom && anos) {
            const d = new Date(hom + 'T12:00:00');
            const fim = new Date(d); fim.setFullYear(d.getFullYear() + anos);
            const prorr = new Date(d); prorr.setFullYear(d.getFullYear() + 2 * anos);
            const iso = (x) => x.toISOString().slice(0, 10);
            item('fa-hourglass-half', 'Validade do concurso', `Até ${dataBR(iso(fim))}`,
                `${anos} anos da homologação (${dataBR(hom)}), prorrogável até ${dataBR(iso(prorr))}`);
        }
        $('#painelEditalItens').innerHTML = itens.join('');
        const f = estado.edital.fonte || {};
        $('#painelEditalFonte').innerHTML = `${esc(f.edital || 'Edital')} • ${esc(f.diario || '')}${f.data ? ` (${esc(dataBR(f.data))})` : ''}${f.arquivo ? ` • <a class="underline hover:text-institucional-600" href="${esc(f.arquivo)}" target="_blank" rel="noopener">abrir PDF</a>` : ''}`;
        painel.classList.remove('hidden');
    }

    // ---------------------------------------------------------------- eventos
    function grupoChips(sel, chave) {
        $(sel).addEventListener('click', (ev) => {
            const b = ev.target.closest('button[data-valor]');
            if (!b) return;
            estado[chave] = b.dataset.valor;
            estado.limite = LOTE;
            $(sel).querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', x === b ? 'true' : 'false'));
            render();
        });
    }

    function ligarEventos() {
        $('#selCargo').addEventListener('change', (ev) => {
            estado.cargo = estado.base.cargos.find((c) => c.codigo === ev.target.value);
            estado.limite = LOTE;
            estado.soConvocados = !!(estado.vagas[estado.cargo.codigo] || {}).convocados;
            $('#chkConvocados').checked = estado.soConvocados;
            render();
        });
        let tBusca;
        $('#busca').addEventListener('input', (ev) => {
            clearTimeout(tBusca);
            tBusca = setTimeout(() => { estado.busca = ev.target.value; estado.limite = LOTE; render(); }, 150);
        });
        $('#chkConvocados').addEventListener('change', (ev) => { estado.soConvocados = ev.target.checked; render(); });
        grupoChips('#filtroModalidade', 'modalidade');
        grupoChips('#filtroSituacao', 'situacao');

        $('#btnRepor').addEventListener('click', () => {
            if (!confirm(`Apagar a simulação local (Assumir/Desistência/Final de Fila/Alvo) do Cargo ${estado.cargo.codigo}? As situações oficiais não são afetadas.`)) return;
            estado.local[estado.cargo.codigo] = { sim: {}, alvo: null };
            gravarLocal();
            render();
            toast('Estado inicial restaurado');
        });

        $('#rodapeTabela').addEventListener('click', (ev) => {
            if (ev.target.id === 'btnMais') { estado.limite += LOTE; render(); }
        });

        $('#corpoTabela').addEventListener('click', async (ev) => {
            const btn = ev.target.closest('button[data-acao]');
            if (btn) {
                const insc = btn.dataset.insc;
                const lc = localCargo();
                const acao = btn.dataset.acao;
                if (acao === 'alvo') lc.alvo = lc.alvo === insc ? null : insc;
                else if (lc.sim[insc] === acao) delete lc.sim[insc];
                else lc.sim[insc] = acao;
                gravarLocal();
                render();
                return;
            }
            const ir = ev.target.closest('button[data-ir]');
            if (ir) {
                let tr = document.querySelector(`tr[data-ordem="${CSS.escape(ir.dataset.ir)}"]`);
                if (!tr) { estado.busca = ''; $('#busca').value = ''; estado.limite = Infinity; render(); tr = document.querySelector(`tr[data-ordem="${CSS.escape(ir.dataset.ir)}"]`); }
                if (tr) { tr.scrollIntoView({ behavior: 'smooth', block: 'center' }); tr.classList.add('ring-2', 'ring-emerald-400'); setTimeout(() => tr.classList.remove('ring-2', 'ring-emerald-400'), 1600); }
                return;
            }
            const c = ev.target.closest('[data-copiar]');
            if (c) {
                try { await navigator.clipboard.writeText(c.dataset.copiar); toast(`Copiado: ${c.dataset.copiar}`); }
                catch { toast('Não foi possível copiar'); }
            }
        });
    }

    // ------------------------------------------------------------------ início
    async function iniciar() {
        try {
            const [base, edital, vagas, manual, auto] = await Promise.all([
                carregarJSON('data/nomeacoes.json'),
                carregarJSON('data/edital.json', null),
                carregarJSON('data/vagas.json', {}),
                carregarJSON('data/situacoes.json', { situacoes: [] }),
                carregarJSON('data/situacoes_auto.json', { situacoes: [] }),
            ]);
            estado.base = base;
            estado.edital = edital;
            estado.vagas = vagas || {};
            estado.oficiais = montarOficiais(manual, auto);
        } catch (e) {
            $('#corpoTabela').innerHTML = '<tr><td colspan="6" class="px-4 py-10 text-center text-rose-600"><i class="fa-solid fa-circle-exclamation mr-2"></i>Não foi possível carregar os dados. Tente novamente mais tarde.</td></tr>';
            return;
        }

        const f = estado.base.fonte;
        $('#fonteBadge span').textContent = `${f.diario}${f.data ? ` • ${new Date(f.data + 'T12:00:00').toLocaleDateString('pt-BR', { day: '2-digit', month: 'long', year: 'numeric' })}` : ''}`;
        if (f.arquivo) $('#linkPdf').href = f.arquivo;

        const sel = $('#selCargo');
        sel.innerHTML = estado.base.cargos.map((c) => `<option value="${esc(c.codigo)}">${esc(c.codigo)} – ${esc(c.nome)} (${c.lista.length})</option>`).join('');
        const pedido = new URLSearchParams(location.search).get('cargo');
        const inicial = estado.base.cargos.find((c) => c.codigo === (pedido || '').padStart(2, '0'))
            || estado.base.cargos.find((c) => c.codigo === '25') || estado.base.cargos[0];
        estado.cargo = inicial;
        sel.value = inicial.codigo;
        estado.soConvocados = !!(estado.vagas[inicial.codigo] || {}).convocados;
        $('#chkConvocados').checked = estado.soConvocados;

        ligarEventos();
        render();
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
    else iniciar();
})();
