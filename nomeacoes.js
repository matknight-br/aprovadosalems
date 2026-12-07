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

    function toast(msg, ms = 1800) {
        const t = $('#toast');
        const dlg = document.querySelector('dialog[open]'); // diálogo modal fica na camada superior
        if (t.parentElement !== (dlg || document.body)) (dlg || document.body).appendChild(t);
        t.textContent = msg;
        t.style.opacity = '1';
        clearTimeout(toast._t);
        toast._t = setTimeout(() => { t.style.opacity = '0'; }, ms);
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
        base: null, edital: null, vagas: {}, oficiais: {}, manualBruto: [], mencoes: {}, local: lerLocal(),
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

    const convocado = (st) => !!st && ['nomeado', 'posse', 'exercicio', 'assumiu'].includes(st.status);

    /**
     * Ocupação das cadeiras: cascata completa dentro de cada modalidade.
     *
     * Cada linha da lista de alternância é uma CADEIRA fixa: a Ordem e a modalidade
     * (AC / PPP / PCD / IND) não mudam; muda apenas quem a ocupa.
     *  - Cadeiras imediatas = as primeiras N cadeiras de cada modalidade (N = vagas do
     *    edital). Vaga reservada sem linha correspondente na lista passa à AC.
     *  - Os candidatos ATIVOS de cada modalidade ocupam as cadeiras daquela modalidade
     *    na ordem de classificação. Quem não assume / desiste / tem nomeação sem efeito
     *    sai da fila e todos os seguintes da mesma modalidade sobem uma cadeira
     *    (ex.: sai o 1º AC -> o 2º AC passa à 1ª cadeira AC, o 3º à 2ª...). Assim o
     *    primeiro do cadastro reserva entra na última cadeira imediata.
     *  - Final de fila: o candidato vai para o fim da fila da sua modalidade.
     *  - Candidato presente em mais de uma lista entra pela posição mais favorável
     *    (a cadeira de menor Ordem a que chegar), seja AC ou cota; nas demais
     *    listas, a vez passa ao seguinte.
     *  - Cadeira reservada imediata sem remanescentes da cota reverte à AC.
     */
    function distribuir(cargo, q, comSituacoes) {
        const st = (i) => (comSituacoes ? situacao(i) : null);
        const linhas = cargo.lista.slice().sort((a, b) => a.o - b.o);
        const porMod = { AC: [], PPP: [], PCD: [], IND: [] };
        for (const e of linhas) (porMod[e.m] = porMod[e.m] || []).push(e);

        // cadeiras imediatas
        const quota = Object.assign({ AC: 0, PPP: 0, PCD: 0, IND: 0 }, q || {});
        const nImed = {};
        let extraAC = 0;
        for (const m of ORDEM_MODS) {
            if (m === 'AC') continue;
            nImed[m] = Math.min(quota[m] || 0, porMod[m].length);
            extraAC += (quota[m] || 0) - nImed[m];
        }
        nImed.AC = Math.min((quota.AC || 0) + extraAC, porMod.AC.length);
        const imediata = new Set();
        for (const m of ORDEM_MODS) porMod[m].slice(0, nImed[m]).forEach((e) => imediata.add(e.o));

        // fila de cada modalidade: classificação original sem inativos; final de fila ao fim
        const pool = {}, ptr = {};
        for (const m of Object.keys(porMod)) {
            pool[m] = porMod[m].filter((e) => !inativo(st(e.i)) && !noFinal(st(e.i)))
                .concat(porMod[m].filter((e) => noFinal(st(e.i))));
            ptr[m] = 0;
        }
        const ocup = new Map();     // ordem da cadeira -> linha de origem do ocupante
        const sentado = new Map();  // inscrição -> ordem da cadeira ocupada
        const proximo = (m) => {
            const P = pool[m] || [];
            while (ptr[m] < P.length && sentado.has(P[ptr[m]].i)) ptr[m] += 1;
            return ptr[m] < P.length ? P[ptr[m]++] : null;
        };

        // cadeiras em ordem: cada uma recebe o próximo ativo da sua modalidade
        const revertida = new Set();
        for (const e of linhas) {
            let c = proximo(e.m);
            if (!c && e.m !== 'AC' && imediata.has(e.o)) { c = proximo('AC'); if (c) revertida.add(e.o); }
            if (c) { ocup.set(e.o, c); sentado.set(c.i, e.o); }
        }

        // posições atuais: kª vaga imediata / kº na fila do CR da modalidade
        const posImed = new Map(), posCR = new Map(), ci = {}, cr = {};
        for (const e of linhas) {
            if (imediata.has(e.o)) { ci[e.m] = (ci[e.m] || 0) + 1; posImed.set(e.o, ci[e.m]); }
            else if (ocup.has(e.o)) { cr[e.m] = (cr[e.m] || 0) + 1; posCR.set(e.o, cr[e.m]); }
        }
        // reposição = cadeira imediata ocupada por quem veio do cadastro reserva
        const entrou = new Set([...imediata].filter((o) => ocup.has(o) && !imediata.has(ocup.get(o).o)));
        return { ocup, sentado, imediata, revertida, nImed, posImed, posCR, entrou };
    }

    function calcular() {
        const cargo = estado.cargo;
        const q = cotas(cargo);
        const atual = distribuir(cargo, q, true);
        // Lista "pura" (sem situações nem simulação): deslocamentos que já existem nela
        // vêm de candidatos em mais de uma lista e não são alteração de ninguém.
        const lista = distribuir(cargo, q, false);
        const imedLista = new Set([...lista.imediata].map((o) => lista.ocup.get(o)).filter(Boolean).map((x) => x.i));
        atual.entrou = new Set([...atual.imediata].filter((o) => atual.ocup.has(o) && !imedLista.has(atual.ocup.get(o).i)));
        const porOrdem = new Map(cargo.lista.map((e) => [e.o, e]));
        return { q, atual, lista, porOrdem, reposicoes: atual.entrou.size };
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
        const A = calc.atual;
        const cad = A.sentado.get(insc);
        let msg;
        if (inativo(st)) {
            msg = ROTULO_STATUS[st.status];
        } else if (cad === undefined) {
            msg = 'Sem cadeira disponível na lista';
        } else {
            const m = calc.porOrdem.get(cad).m;
            if (A.imediata.has(cad)) msg = `Vaga imediata: cadeira ${ord(cad)} (${A.posImed.get(cad)}ª/${A.nImed[m]} ${MOD[m].curto})`;
            else if (convocado(st)) msg = `Convocado(a) do CR: cadeira ${ord(cad)} (${MOD[m].curto})`;
            else if (!calc.q) msg = `Cadeira ${ord(cad)} • vagas imediatas deste cargo ainda não cadastradas`;
            else {
                const p = A.posCR.get(cad);
                msg = `Cadeira ${ord(cad)} • ${p}º no CR ${MOD[m].curto} — faltam ${plural(p, 'saída', 'saídas')}`;
            }
        }
        const ordens = entradas.map((e) => e.o).join(' / ');
        return { titulo: `Alvo: ${pessoa.n.split(' ').slice(0, 2).join(' ')}`, valor: `Ordem original ${ordens} • ${pessoa.i}`, sub: msg };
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
                `${sit.nomeado} nomeado(s) aguardando • ${calc.reposicoes} reposição(ões)`, 'azul'),
            card('Desist. / Final fila', sit.desist + sit.final, `${sit.desist} desist. • ${sit.final} final fila`, 'vermelho'),
            alvo ? card(esc(alvo.titulo), esc(alvo.valor), esc(alvo.sub), 'indigo')
                 : card('Alvo', '—', 'Clique em <i class="fa-solid fa-crosshairs"></i> ALVO em uma linha para acompanhar um candidato', 'indigo'),
        ].join('');
    }

    function enquadramento(e, calc) {
        const A = calc.atual;
        const c = A.ocup.get(e.o);
        const selo = (cls, txt) => `<span class="inline-block rounded-md border px-2.5 py-1 text-xs font-bold ${cls}">${esc(txt)}</span>`;
        const VERDE = 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-200 dark:border-emerald-700';
        const AZUL = 'border-blue-300 bg-blue-50 text-blue-800 dark:bg-blue-900/30 dark:text-blue-200 dark:border-blue-700';
        const NEUTRO = 'border-slate-200 bg-white text-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-600 font-semibold';
        if (!c) {
            return `<span class="text-xs font-semibold text-slate-500">Sem candidato remanescente nesta modalidade</span>`;
        }
        if (A.imediata.has(e.o)) {
            const base = `Vaga Imediata (${A.posImed.get(e.o)}ª/${A.nImed[e.m]} ${MOD[e.m].curto})`;
            const rev = A.revertida.has(e.o) ? '<div class="text-[11px] text-amber-600 mt-1">cota sem remanescentes: revertida à AC</div>' : '';
            return (A.entrou.has(e.o) ? selo(VERDE, `Reposição • ${base}`) : selo(AZUL, base)) + rev;
        }
        if (convocado(situacao(c.i))) return selo(AZUL, `Convocado(a) do CR (${MOD[e.m].curto})`);
        const p = A.posCR.get(e.o);
        const rot = calc.q ? 'Cadastro Reserva' : 'Classificado(a)';
        return selo(NEUTRO, `${rot}${p ? ` • ${p}º na fila ${MOD[e.m].curto}` : ''}`)
            + (noFinal(situacao(c.i)) ? '<div class="text-[11px] text-amber-600 mt-1">reposicionado(a) no final da fila</div>' : '');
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
        return `<div class="flex flex-wrap gap-1.5">${b('assumiu', 'Assumir')}${b('desistencia', 'Não assume / Desistência')}${b('final_fila', 'Final de Fila')}${b('alvo', '<i class="fa-solid fa-crosshairs"></i> Alvo')}</div>
                <div class="mt-1.5 text-xs">${status}${fonte}${alerta}</div>`;
    }

    // Categorias da cadeira para os filtros (ocupante atual + titular substituído)
    function categoria(e, calc) {
        const A = calc.atual;
        const c = A.ocup.get(e.o);
        const cats = new Set();
        if (A.imediata.has(e.o)) cats.add('imediata');
        if (c) {
            const s = situacao(c.i);
            if (!s) cats.add('aguardando');
            else if (['assumiu', 'posse', 'exercicio'].includes(s.status)) cats.add('assumiu');
            else if (s.status === 'nomeado') { cats.add('nomeado'); cats.add('aguardando'); }
            else if (s.status === 'final_fila') cats.add('final_fila');
        }
        if (!c || c.i !== e.i) {
            const t = situacao(e.i);
            if (inativo(t)) cats.add('desistencia');
            else if (noFinal(t)) cats.add('final_fila');
        }
        return cats;
    }

    function filtrar(calc) {
        const termo = norm(estado.busca);
        const cfg = estado.vagas[estado.cargo.codigo] || {};
        const A = calc.atual;
        return estado.cargo.lista.filter((e) => {
            if (estado.soConvocados && cfg.convocados && e.o > cfg.convocados && !A.imediata.has(e.o)) return false;
            if (estado.modalidade !== 'todas' && e.m !== estado.modalidade) return false;
            if (estado.situacao !== 'todos' && !categoria(e, calc).has(estado.situacao)) return false;
            if (termo) {
                const c = A.ocup.get(e.o);
                const bate = (x) => x && (norm(x.n).includes(termo) || x.i.toUpperCase().includes(termo));
                if (!bate(c) && !bate(e)) return false;
            }
            return true;
        });
    }

    // O titular está fora da própria cadeira só por causa da lista oficial
    // (candidato em mais de uma lista), sem situação nem simulação envolvida.
    function ajusteDaLista(e, calc) {
        const t = situacao(e.i);
        const onde = calc.atual.sentado.get(e.i);
        return !inativo(t) && !noFinal(t) && onde !== undefined && onde !== e.o && onde === calc.lista.sentado.get(e.i);
    }

    // Por que o titular original não ocupa mais a própria cadeira
    function motivoTitular(e, calc) {
        const t = situacao(e.i);
        const onde = calc.atual.sentado.get(e.i);
        if (ajusteDaLista(e, calc)) {
            const m = calc.porOrdem.get(onde).m;
            const ir = `<button type="button" class="underline" data-ir="${onde}">${ord(onde)}</button>`;
            return m !== e.m
                ? `já convocado(a) na Ordem ${ir} (${MOD[m].curto}), sua posição mais favorável; esta cadeira passa ao próximo da ${MOD[e.m].curto}`
                : `ocupa a cadeira ${ir}, pois há candidato(s) em duas listas acima`;
        }
        if (inativo(t)) return esc(ROTULO_STATUS[t.status]);
        if (onde !== undefined && onde !== e.o) {
            const m = calc.porOrdem.get(onde).m;
            const ir = `<button type="button" class="underline" data-ir="${onde}">${ord(onde)}</button>`;
            if (noFinal(t)) return `final de fila → cadeira ${ir} (${MOD[m].curto})`;
            if (m !== e.m) return `convocado(a) na cadeira ${ir} (${MOD[m].curto})`;
            return `${onde < e.o ? 'subiu' : 'desceu'} para a cadeira ${ir}`;
        }
        if (noFinal(t)) return 'final de fila';
        return 'fora da lista';
    }

    function linha(e, calc) {
        const A = calc.atual;
        const c = A.ocup.get(e.o);
        const alvoInsc = localCargo().alvo;
        const alvo = c && alvoInsc === c.i;
        const vazia = !c;
        const nota = c && c.nf != null ? `Nota ${c.nf.toFixed(2).replace('.', ',')}` : '';
        const clas = c ? [c.cl ? `${c.cl}º na lista ${MOD[c.m].curto}` : '', c.cg && c.m !== 'AC' ? `${c.cg}º geral` : ''].filter(Boolean).join(' • ') : '';

        let origem = '';
        const daLista = c && c.o !== e.o && (calc.lista.ocup.get(e.o) || {}).o === c.o;
        if (daLista) {
            origem = `<div class="text-[11px] mt-0.5 text-slate-500 dark:text-slate-400" title="Ajuste da própria lista oficial: candidato que figura em duas listas é convocado pela posição mais favorável (a Ordem que vem antes), e a vez passa ao seguinte da modalidade. Não é alteração nem simulação.">
                <i class="fa-solid fa-list-ol mr-1"></i>Vem da Ordem ${ord(c.o)} (ajuste da lista: candidato em duas listas)</div>`;
        } else if (c && c.o !== e.o) {
            const sobe = c.o > e.o;
            origem = `<div class="text-[11px] mt-0.5 ${sobe ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-600'}">
                <i class="fa-solid ${sobe ? 'fa-arrow-up' : 'fa-arrow-down'} mr-1"></i>${sobe ? 'Subiu' : 'Desceu'} da Ordem ${ord(c.o)}${c.m !== e.m ? ` (lista ${MOD[c.m].curto})` : ''}</div>`;
        }
        let titular = '';
        if (!c || c.i !== e.i) {
            const sim = localCargo().sim[e.i];
            const desfazer = sim && sim !== 'assumiu'
                ? ` <button type="button" class="btn-acao" data-acao="${esc(sim)}" data-insc="${esc(e.i)}" title="Desfazer a simulação local deste titular">desfazer</button>` : '';
            const saiu = inativo(situacao(e.i));
            const rotulo = ajusteDaLista(e, calc) ? 'Titular desta Ordem' : 'Titular original';
            titular = `<div class="text-[11px] text-slate-400 dark:text-slate-500 mt-1"><span class="${saiu ? 'line-through' : ''}">${rotulo}: ${esc(e.n)} (${esc(e.i)})</span> — ${motivoTitular(e, calc)}${desfazer}</div>`;
        }

        const candidato = c
            ? `<span class="copiavel font-bold text-slate-900 dark:text-white" data-copiar="${esc(c.n)}" title="Copiar nome">${esc(c.n)}</span>
               ${c.sj ? '<span class="ml-1 inline-block rounded bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200 px-1.5 py-0.5 text-[10px] font-bold uppercase">sub judice</span>' : ''}
               <div class="text-[11px] text-slate-500">${esc([nota, clas].filter(Boolean).join(' • '))}</div>${origem}`
            : '<span class="text-slate-400 italic">Cadeira sem ocupante</span>';

        return `<tr class="${vazia ? 'linha-inativa bg-slate-50 dark:bg-slate-900/40' : (A.entrou.has(e.o) ? 'bg-emerald-50/60 dark:bg-emerald-900/10' : 'hover:bg-slate-50 dark:hover:bg-slate-700/40')} ${alvo ? 'ring-2 ring-inset ring-indigo-400' : ''}" data-ordem="${e.o}">
            <td class="px-4 py-3 text-center align-middle">
                <span class="inline-block rounded-md border border-slate-300 dark:border-slate-600 bg-slate-50 dark:bg-slate-700 px-2 py-1 text-xs font-extrabold">${ord(e.o)}</span>
                <div class="text-[11px] text-slate-500 mt-1">Cód. ${esc(estado.cargo.codigo)}${e.p ? ` • pág. ${e.p}` : ''}</div>
            </td>
            <td class="px-4 py-3 align-middle">${c ? `<code class="copiavel text-xs font-semibold" data-copiar="${esc(c.i)}" title="Copiar inscrição">${esc(c.i)}</code>` : '—'}</td>
            <td class="px-4 py-3 align-middle">${candidato}${titular}</td>
            <td class="px-4 py-3 align-middle">${badgeMod(e.m)}<div class="text-[11px] text-slate-500 mt-1">${esc(MOD[e.m] ? (e.m === 'AC' ? 'Ampla Concorrência' : 'Vaga reservada') : '')}</div></td>
            <td class="px-4 py-3 align-middle">${enquadramento(e, calc)}</td>
            <td class="px-4 py-3 align-middle manter">${c ? acoes(c) : ''}</td>
        </tr>`;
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

    // ------------------------------------------- compartilhar a simulação local
    // A simulação fica só no navegador (localStorage). Para levar a outro
    // computador/navegador ou mostrar a alguém: arquivo .json ou link (#sim=...).
    // O fragmento (#) não é enviado ao servidor.
    const TIPO_SIM = 'caalems-simulacao';
    const STATUS_SIM = ['assumiu', 'desistencia', 'final_fila'];
    const CURTO_SIM = { assumiu: 'a', desistencia: 'd', final_fila: 'f' };
    const MAX_ARQ = 512 * 1024;
    const MAX_LINK = 100000;

    const hoje = () => new Date().toISOString().slice(0, 10);

    // inscrição (minúscula) -> { i: inscrição canônica, o: primeira ordem, n: nome, m: modalidade }
    const _insc = {};
    function inscricoesDe(codigo) {
        if (_insc[codigo]) return _insc[codigo];
        const c = estado.base.cargos.find((x) => x.codigo === codigo);
        const mapa = new Map();
        for (const e of (c ? c.lista : [])) {
            const k = String(e.i).toLowerCase();
            if (!mapa.has(k)) mapa.set(k, { i: e.i, o: e.o, n: e.n || e.nome || '', m: e.m });
        }
        return (_insc[codigo] = mapa);
    }

    function baixar(nome, texto) {
        const url = URL.createObjectURL(new Blob([texto], { type: 'application/json' }));
        const a = document.createElement('a');
        a.href = url; a.download = nome; a.rel = 'noopener';
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    async function copiar(texto) {
        try { await navigator.clipboard.writeText(texto); return true; } catch { return false; }
    }

    const b64url = (str) => {
        let bin = '';
        new TextEncoder().encode(str).forEach((b) => { bin += String.fromCharCode(b); });
        return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    };
    const deB64url = (s) => {
        s = s.replace(/-/g, '+').replace(/_/g, '/');
        while (s.length % 4) s += '=';
        return new TextDecoder().decode(Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0)));
    };

    function pacoteSimulacao() {
        const cargos = {};
        for (const [c, v] of Object.entries(estado.local)) {
            if (!v || (!Object.keys(v.sim || {}).length && !v.alvo)) continue;
            cargos[c] = { sim: { ...(v.sim || {}) }, alvo: v.alvo || null };
        }
        return { tipo: TIPO_SIM, versao: 1, gerado_em: new Date().toISOString(), cargos };
    }

    // Aceita só cargos/inscrições existentes e status da simulação; o resto é descartado.
    function validarPacote(obj) {
        if (!obj || typeof obj !== 'object' || obj.tipo !== TIPO_SIM || !obj.cargos || typeof obj.cargos !== 'object' || Array.isArray(obj.cargos)) {
            throw new Error('O arquivo não é uma simulação exportada desta página.');
        }
        const cargos = {};
        let ignorados = 0;
        for (const [k, v] of Object.entries(obj.cargos)) {
            const codigo = String(k).padStart(2, '0');
            if (!/^\d{2}$/.test(codigo) || !estado.base.cargos.some((c) => c.codigo === codigo) || !v || typeof v !== 'object') { ignorados++; continue; }
            const mapa = inscricoesDe(codigo);
            const sim = {};
            for (const [i, s] of Object.entries(v.sim && typeof v.sim === 'object' ? v.sim : {})) {
                const e = mapa.get(String(i).toLowerCase());
                if (e && STATUS_SIM.includes(s)) sim[e.i] = s; else ignorados++;
            }
            let alvo = null;
            if (v.alvo) {
                const e = mapa.get(String(v.alvo).toLowerCase());
                if (e) alvo = e.i; else ignorados++;
            }
            if (Object.keys(sim).length || alvo) cargos[codigo] = { sim, alvo };
        }
        if (!Object.keys(cargos).length) throw new Error('Nenhuma marcação válida encontrada.');
        return { cargos, ignorados };
    }

    function aplicarPacote(p, modo) {
        for (const [c, v] of Object.entries(p.cargos)) {
            if (modo === 'substituir') estado.local[c] = { sim: { ...v.sim }, alvo: v.alvo };
            else {
                const atual = estado.local[c] || { sim: {}, alvo: null };
                Object.assign(atual.sim, v.sim);
                if (v.alvo) atual.alvo = v.alvo;
                estado.local[c] = atual;
            }
        }
        gravarLocal();
        render();
        const n = Object.keys(p.cargos).length;
        toast(`Simulação importada (${plural(n, 'cargo', 'cargos')})`);
    }

    function perguntarImportacao(p) {
        const linhas = Object.entries(p.cargos).map(([c, v]) => {
            const cargo = estado.base.cargos.find((x) => x.codigo === c);
            const n = Object.keys(v.sim).length;
            return `<li><strong>Cargo ${esc(c)}</strong> – ${esc(cargo ? cargo.nome : '')}: ${esc(plural(n, 'marcação', 'marcações'))}${v.alvo ? ' + alvo' : ''}${estado.local[c] && (Object.keys(estado.local[c].sim || {}).length || estado.local[c].alvo) ? ' <span class="text-amber-600 dark:text-amber-400">(já há marcações neste navegador)</span>' : ''}</li>`;
        }).join('');
        $('#dlgImportarResumo').innerHTML = `<ul class="list-disc pl-5 space-y-0.5">${linhas}</ul>${p.ignorados ? `<p class="text-amber-600 dark:text-amber-400">${esc(plural(p.ignorados, 'item ignorado', 'itens ignorados'))} (cargo, inscrição ou situação inexistente).</p>` : ''}`;
        const dlg = $('#dlgImportar');
        dlg.returnValue = '';
        dlg.addEventListener('close', () => {
            if (dlg.returnValue === 'substituir' || dlg.returnValue === 'mesclar') aplicarPacote(p, dlg.returnValue);
        }, { once: true });
        dlg.showModal();
    }

    function importarTexto(texto) {
        try { perguntarImportacao(validarPacote(JSON.parse(texto))); }
        catch (e) { toast(e instanceof SyntaxError ? 'Arquivo JSON inválido' : e.message, 3500); }
    }

    function linkSimulacao() {
        const p = pacoteSimulacao();
        const c = {};
        for (const [cod, v] of Object.entries(p.cargos)) {
            const s = {};
            for (const [i, st] of Object.entries(v.sim)) if (CURTO_SIM[st]) s[i] = CURTO_SIM[st];
            c[cod] = v.alvo ? { s, a: v.alvo } : { s };
        }
        if (!Object.keys(c).length) return null;
        const url = new URL(location.href);
        url.search = `?cargo=${encodeURIComponent(estado.cargo.codigo)}`;
        url.hash = `sim=${b64url(JSON.stringify({ v: 1, c }))}`;
        return url.toString();
    }

    function lerLinkSimulacao() {
        const m = /^#sim=([A-Za-z0-9_-]+)$/.exec(location.hash);
        if (!m) return;
        history.replaceState(null, '', location.pathname + location.search); // tira do endereço
        if (m[1].length > MAX_LINK) { toast('Link de simulação grande demais', 3500); return; }
        try {
            const obj = JSON.parse(deB64url(m[1]));
            const longo = Object.fromEntries(Object.entries(CURTO_SIM).map(([k, v]) => [v, k]));
            const cargos = {};
            for (const [cod, v] of Object.entries((obj && obj.c) || {})) {
                const sim = {};
                for (const [i, s] of Object.entries((v && v.s) || {})) if (longo[s]) sim[i] = longo[s];
                cargos[cod] = { sim, alvo: (v && v.a) || null };
            }
            perguntarImportacao(validarPacote({ tipo: TIPO_SIM, cargos }));
        } catch (e) {
            toast('Link de simulação inválido', 3500);
        }
    }

    // ------------------------------------- painel da comissão (situações oficiais)
    // Gera o lote para o workflow "Registrar situação oficial" ou o arquivo
    // data/situacoes.json completo. Mesmas regras de scripts/situacao.py.
    const REPO = 'matknight-br/aprovadosalems';
    const URL_WORKFLOW = `https://github.com/${REPO}/actions/workflows/registrar-situacao.yml`;
    const URL_EDITOR = `https://github.com/${REPO}/edit/main/data/situacoes.json`;
    const CHAVE_RASCUNHO = 'caalems-oficial-rascunho-v1';
    const STATUS_OF = ['nomeado', 'posse', 'exercicio', 'desistencia', 'final_fila', 'sem_efeito'];
    const SIM_PARA_OF = { assumiu: 'posse', desistencia: 'desistencia', final_fila: 'final_fila' };
    const LEIA_ME = "Situações confirmadas manualmente pela comissão (têm prioridade sobre data/situacoes_auto.json). status: nomeado | posse | exercicio | desistencia | final_fila | sem_efeito. Informe sempre a fonte oficial (ex.: 'DO ALEMS n. 3201, pág. 5'). Não inclua dados além dos já publicados no Diário Oficial. Atualize com scripts/situacao.py, pelo workflow 'Registrar situação oficial' ou pelo painel da comissão em nomeacoes.html.";
    const MAX_FONTE = 200;
    const MAX_LOTE = 500;

    const limparFonte = (f) => String(f || '').replace(/\s+/g, ' ').trim();
    const fonteValida = (f) => !!f && f.length <= MAX_FONTE && !/[\u0000-\u001f<>]/.test(f);
    const chaveOf = (r) => `${r.cargo}|${r.inscricao}|${r.status}`;

    let rascunho = [];
    try {
        const r = JSON.parse(localStorage.getItem(CHAVE_RASCUNHO));
        if (Array.isArray(r)) rascunho = r.filter((x) => x && typeof x === 'object');
    } catch { /* vazio */ }
    const gravarRascunho = () => { try { localStorage.setItem(CHAVE_RASCUNHO, JSON.stringify(rascunho)); } catch { /* modo privado */ } };

    function regValido(r) {
        const e = /^\d{2}$/.test(r.cargo) && inscricoesDe(r.cargo).get(r.inscricao);
        return !!e && STATUS_OF.includes(r.status) && fonteValida(r.fonte);
    }

    function incluirRascunho(r) {
        const k = chaveOf(r);
        const ex = rascunho.find((x) => chaveOf(x) === k);
        if (ex) { ex.fonte = r.fonte || ex.fonte; return false; }
        rascunho.push(r);
        return true;
    }

    function preencherCandidatos() {
        const cod = $('#ofCargo').value;
        $('#ofLista').innerHTML = [...inscricoesDe(cod).values()]
            .map((e) => `<option value="${esc(e.i)}">${esc(`Ordem ${e.o} — ${e.n} (${e.m})`)}</option>`).join('');
    }

    function resolverCandidato(cod, txt) {
        const mapa = inscricoesDe(cod);
        const t = String(txt || '').trim();
        const direto = mapa.get(t.toLowerCase()) || mapa.get(t.split(/\s/)[0].toLowerCase());
        if (direto) return direto;
        const alvo = norm(t);
        const achados = [...mapa.values()].filter((e) => norm(e.n) === alvo);
        return achados.length === 1 ? achados[0] : null;
    }

    function renderPainel() {
        const opts = (s) => STATUS_OF.map((x) => `<option value="${x}"${x === s ? ' selected' : ''}>${esc(ROTULO_STATUS[x])}</option>`).join('');
        $('#ofPendentes').innerHTML = rascunho.length ? rascunho.map((r, idx) => {
            const e = inscricoesDe(r.cargo).get(r.inscricao);
            const jaOficial = (estado.manualBruto || []).some((s) => s && String(s.cargo).padStart(2, '0') === r.cargo && String(s.inscricao).toLowerCase() === r.inscricao && s.status === r.status);
            return `<tr data-idx="${idx}" class="${e ? '' : 'bg-rose-50 dark:bg-rose-900/20'}">
                <td class="px-2 py-1.5 font-mono">${esc(r.cargo)}</td>
                <td class="px-2 py-1.5">${e ? `<span class="font-mono">${esc(r.inscricao)}</span> — Ordem ${esc(e.o)} — ${esc(e.n)}` : `<span class="text-rose-600">${esc(r.inscricao)} (não consta no cargo)</span>`}${jaOficial ? ' <span class="text-[10px] text-emerald-600">(já registrado: atualiza a fonte)</span>' : ''}</td>
                <td class="px-2 py-1.5"><select class="campo py-1" data-campo="status">${opts(r.status)}</select></td>
                <td class="px-2 py-1.5"><input class="campo py-1${fonteValida(r.fonte) ? '' : ' erro'}" data-campo="fonte" maxlength="${MAX_FONTE}" value="${esc(r.fonte)}" placeholder="Fonte obrigatória"></td>
                <td class="px-2 py-1.5 text-right"><button type="button" data-remover="${idx}" class="text-rose-600 hover:text-rose-800" aria-label="Remover"><i class="fa-solid fa-xmark"></i></button></td>
            </tr>`;
        }).join('') : '<tr><td colspan="5" class="px-3 py-6 text-center text-slate-500">Nenhuma situação no rascunho. Adicione acima ou traga da sua simulação.</td></tr>';
        const n = (estado.manualBruto || []).length;
        $('#ofTotal').textContent = `${plural(rascunho.length, 'registro', 'registros')} no rascunho • ${plural(n, 'situação oficial publicada', 'situações oficiais publicadas')}`;
    }

    // Confere o rascunho; devolve os registros normalizados ou null (com aviso).
    function rascunhoPronto() {
        if (!rascunho.length) { toast('O rascunho está vazio', 3000); return null; }
        if (rascunho.length > MAX_LOTE) { toast(`Máximo de ${MAX_LOTE} registros por lote`, 3500); return null; }
        const ruins = rascunho.filter((r) => !regValido(r));
        if (ruins.length) {
            renderPainel();
            toast(`${plural(ruins.length, 'registro', 'registros')} sem fonte oficial ou com dado inválido`, 3500);
            return null;
        }
        return rascunho.map((r) => ({ cargo: r.cargo, inscricao: r.inscricao, status: r.status, fonte: r.fonte }));
    }

    function situacoesCompleto(regs) {
        const lista = (estado.manualBruto || []).filter((s) => s && typeof s === 'object').map((s) => ({ ...s }));
        const idx = new Map(lista.map((s) => [`${String(s.cargo).padStart(2, '0')}|${String(s.inscricao).toLowerCase()}|${s.status}`, s]));
        for (const r of regs) {
            const ex = idx.get(chaveOf(r));
            if (ex) ex.fonte = r.fonte;
            else { lista.push(r); idx.set(chaveOf(r), r); }
        }
        const ordemDe = (s) => { const e = inscricoesDe(String(s.cargo).padStart(2, '0')).get(String(s.inscricao).toLowerCase()); return e ? e.o : 1e9; };
        lista.sort((a, b) => String(a.cargo).padStart(2, '0').localeCompare(String(b.cargo).padStart(2, '0'))
            || ordemDe(a) - ordemDe(b)
            || String(a.inscricao).toLowerCase().localeCompare(String(b.inscricao).toLowerCase())
            || STATUS_OF.indexOf(a.status) - STATUS_OF.indexOf(b.status));
        return `${JSON.stringify({ _leia_me: LEIA_ME, situacoes: lista }, null, 2)}\n`;
    }

    function abrirExterno(url) { window.open(url, '_blank', 'noopener,noreferrer'); }

    function ligarPainel() {
        const dlg = $('#dlgOficial');
        const sel = $('#ofCargo');
        sel.innerHTML = estado.base.cargos.map((c) => `<option value="${esc(c.codigo)}">${esc(c.codigo)} – ${esc(c.nome)}</option>`).join('');

        $('#btnOficial').addEventListener('click', () => {
            sel.value = estado.cargo.codigo;
            preencherCandidatos();
            renderPainel();
            dlg.showModal();
        });
        $('#ofFechar').addEventListener('click', () => dlg.close());
        sel.addEventListener('change', () => { $('#ofCand').value = ''; preencherCandidatos(); });

        $('#formOficial').addEventListener('submit', (ev) => {
            ev.preventDefault();
            const cod = sel.value;
            const e = resolverCandidato(cod, $('#ofCand').value);
            const fonte = limparFonte($('#ofFonte').value);
            $('#ofCand').classList.toggle('erro', !e);
            $('#ofFonte').classList.toggle('erro', !fonteValida(fonte));
            if (!e) { toast(`Candidato não encontrado no cargo ${cod}`, 3000); return; }
            if (!fonteValida(fonte)) { toast('Informe a fonte oficial (até 200 caracteres, sem < >)', 3500); return; }
            const novo = incluirRascunho({ cargo: cod, inscricao: String(e.i).toLowerCase(), status: $('#ofStatus').value, fonte });
            gravarRascunho();
            renderPainel();
            $('#ofCand').value = '';
            $('#ofCand').focus();
            toast(novo ? 'Adicionado ao rascunho' : 'Fonte atualizada no rascunho');
        });

        $('#ofDaSimulacao').addEventListener('click', () => {
            const cod = sel.value;
            const sim = (estado.local[cod] || {}).sim || {};
            const fonte = limparFonte($('#ofFonte').value);
            let n = 0;
            for (const [i, st] of Object.entries(sim)) {
                const e = inscricoesDe(cod).get(String(i).toLowerCase());
                if (!e || !SIM_PARA_OF[st]) continue;
                if (incluirRascunho({ cargo: cod, inscricao: String(e.i).toLowerCase(), status: SIM_PARA_OF[st], fonte })) n++;
            }
            gravarRascunho();
            renderPainel();
            $('#ofInfo').textContent = n ? `${plural(n, 'registro trazido', 'registros trazidos')} do cargo ${cod}. Confira a situação e a fonte de cada um.` : `Nenhuma marcação nova na simulação do cargo ${cod}.`;
        });

        $('#ofPendentes').addEventListener('change', (ev) => {
            const tr = ev.target.closest('tr[data-idx]');
            const campo = ev.target.dataset.campo;
            if (!tr || !campo) return;
            const r = rascunho[Number(tr.dataset.idx)];
            if (!r) return;
            if (campo === 'status' && STATUS_OF.includes(ev.target.value)) r.status = ev.target.value;
            if (campo === 'fonte') r.fonte = limparFonte(ev.target.value);
            // mesma chave repetida após a edição: funde
            const vistos = new Map();
            rascunho = rascunho.filter((x) => { const k = chaveOf(x); if (vistos.has(k)) { vistos.get(k).fonte = x.fonte || vistos.get(k).fonte; return false; } vistos.set(k, x); return true; });
            gravarRascunho();
            renderPainel();
        });
        $('#ofPendentes').addEventListener('click', (ev) => {
            const b = ev.target.closest('button[data-remover]');
            if (!b) return;
            rascunho.splice(Number(b.dataset.remover), 1);
            gravarRascunho();
            renderPainel();
        });

        $('#ofCopiarLote').addEventListener('click', async () => {
            const regs = rascunhoPronto();
            if (!regs) return;
            const lote = JSON.stringify(regs);
            if (lote.length > 60000) { toast('Lote grande demais para o workflow: use o arquivo completo (opção B)', 4000); return; }
            if (await copiar(lote)) toast('Lote copiado. Cole no campo "lote" e clique em Run workflow', 4000);
            else { baixar(`lote-situacoes-${hoje()}.json`, lote); toast('Não foi possível copiar: lote baixado como arquivo', 4000); }
            abrirExterno(URL_WORKFLOW);
        });
        $('#ofBaixar').addEventListener('click', () => {
            const regs = rascunhoPronto();
            if (!regs) return;
            baixar('situacoes.json', situacoesCompleto(regs));
            toast('situacoes.json gerado');
        });
        $('#ofEditor').addEventListener('click', async () => {
            const regs = rascunhoPronto();
            if (!regs) return;
            const txt = situacoesCompleto(regs);
            if (await copiar(txt)) toast('JSON copiado. No editor: selecione tudo, cole e faça o commit', 4000);
            else { baixar('situacoes.json', txt); toast('Não foi possível copiar: arquivo baixado', 4000); }
            abrirExterno(URL_EDITOR);
        });
        $('#ofLimpar').addEventListener('click', () => {
            if (!rascunho.length || !confirm('Apagar o rascunho de situações oficiais deste navegador?')) return;
            rascunho = [];
            gravarRascunho();
            renderPainel();
        });
    }

    function ligarCompartilhar() {
        $('#btnExportar').addEventListener('click', () => {
            const p = pacoteSimulacao();
            if (!Object.keys(p.cargos).length) { toast('Nenhuma marcação para exportar', 3000); return; }
            baixar(`caalems-simulacao-${hoje()}.json`, `${JSON.stringify(p, null, 2)}\n`);
            toast(`Simulação exportada (${plural(Object.keys(p.cargos).length, 'cargo', 'cargos')})`);
        });
        $('#btnImportar').addEventListener('click', () => $('#arqImportar').click());
        $('#arqImportar').addEventListener('change', async (ev) => {
            const f = ev.target.files && ev.target.files[0];
            ev.target.value = '';
            if (!f) return;
            if (f.size > MAX_ARQ) { toast('Arquivo grande demais', 3000); return; }
            importarTexto(await f.text());
        });
        $('#btnLink').addEventListener('click', async () => {
            const url = linkSimulacao();
            if (!url) { toast('Nenhuma marcação para compartilhar', 3000); return; }
            if (url.length > 8000) toast('Simulação extensa: prefira exportar o arquivo', 3500);
            else if (await copiar(url)) toast('Link copiado: quem abrir verá a sua simulação', 3000);
            else window.prompt('Copie o link:', url);
        });
        ligarPainel();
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
            estado.manualBruto = Array.isArray(manual && manual.situacoes) ? manual.situacoes : [];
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
        ligarCompartilhar();
        render();
        lerLinkSimulacao();
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
    else iniciar();
})();
