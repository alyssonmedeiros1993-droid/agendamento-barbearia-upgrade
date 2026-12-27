/* ============================================================================
   Barbearia Upgrade — Área do barbeiro (página separada, link só do Alysson)
   GitHub Pages + Google Apps Script — MESMO backend da página do cliente.
   O PIN é conferido no servidor; nada de gestão fica na página do cliente.
   ========================================================================== */
const CONFIG = {
  // Mesma URL do Web App usada em app.js — NÃO trocar por outra.
  API_URL: "https://script.google.com/macros/s/AKfycbxOBlr7xpV_DH0aZ9GfFfTQo_-xpOBZb1LnbboC2NbF_3dmbtunW37H_FwX3p-1u4bq_A/exec",
  PIX_KEY: "62.000.184/0001-47",
  OPEN_HOUR: 9, CLOSE_HOUR: 21,
};
const SERVICE_LABEL = {
  corte: "Corte", barba: "Barba", combo: "Combo corte + barba",
  sobrancelha: "Sobrancelha", progressiva: "Progressiva",
};
/* Duração padrão de cada serviço, igual à tabela do backend (DURATIONS):
   corte 30, barba 30, combo 60, sobrancelha 30, progressiva 30. */
const DURATIONS = { corte: 30, barba: 30, combo: 60, sobrancelha: 30, progressiva: 30 };
const METHOD_LABEL = { pix: "Pix", dinheiro: "Dinheiro", cartao: "Cartão", outro: "Outro" };
const METHOD_IDS = ["pix", "dinheiro", "cartao", "outro"];

const state = {
  staffToken: sessionStorage.getItem("upgrade_staff_token") || "",
  staffDate: localToday(),
  caixaDate: localToday(),
  caixaMonth: localToday().slice(0, 7),
  membersFilter: "todos",
  editingMemberPhone: "",
  defaultDurations: null, // tempos padrão vindos do servidor (null = tabela fixa DURATIONS)
};
/* Data de HOJE no horário local (Fortaleza, UTC-3). Nunca usar
   new Date().toISOString() aqui: depois das 21h ele já é o dia
   seguinte em UTC e a agenda abria vazia no dia errado. */
function localToday(d){
  const n = d || new Date();
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, "0")}-${String(n.getDate()).padStart(2, "0")}`;
}
function addDaysStr(iso, n){
  const [y, m, d] = iso.split("-").map(Number);
  return localToday(new Date(y, m - 1, d + n));
}
const $ = id => document.getElementById(id);
function money(v){ return "R$ " + Number(v || 0).toFixed(0); }
function onlyDigits(v){ return String(v == null ? "" : v).replace(/\D/g, ""); }
/** Link do WhatsApp do cliente: o wa.me exige o número internacional (55 + DDD + número). Sem o 55, o 84 vira código do Vietnã e o WhatsApp diz que o número não existe. */
function waUrl_(phone){ var d = onlyDigits(phone); return "https://wa.me/" + (d.startsWith("55") ? d : "55" + d); }
function fmtPhone(d){ d = onlyDigits(d); if (d.length === 11) return `(${d.slice(0,2)}) ${d.slice(2,7)}-${d.slice(7)}`; return d; }
function addMinutes(hhmm, min){
  const [h, m] = hhmm.split(":").map(Number);
  const t = h * 60 + m + min;
  return String(Math.floor(t / 60)).padStart(2, "0") + ":" + String(t % 60).padStart(2, "0");
}
/* Tempo padrão da comanda = soma das durações padrão dos serviços.
   Se o agendamento dura outro tempo, é o tempo personalizado daquele
   cliente: o backend guarda por cliente e serviços (chave tipo
   "combo+sobrancelha", que o identifyClient devolve em customDurations)
   e reaplica nos próximos agendamentos dele. */
/* Tempos padrão vindos do servidor (o barbeiro edita em Ajustes);
   enquanto o servidor não tem a função, vale a tabela fixa DURATIONS. */
function defaultDurations(){ return state.defaultDurations || DURATIONS; }
function standardMinutes(services){ const d = defaultDurations(); return (services || []).reduce((s, x) => s + (d[x] || 30), 0); }
function servicesKey(services){ return (services || []).slice().sort().join("+"); }
/* Recusa do servidor em palavras simples: a ação ainda não existe no
   servidor (chega com a atualização pendente), ou o tempo novo bate
   com o próximo agendamento. Qualquer outro erro vem como o servidor
   escreveu (já é português claro por convenção). */
function minutesErrorText(msg){
  const m = String(msg || "");
  if (/ação desconhecida/i.test(m)) return "O servidor ainda não tem a função de editar tempo — ela chega com a atualização do servidor que está pendente. Tente de novo depois.";
  if (/ocupad|conflit|sobrep/i.test(m)) return "Esse tempo não cabe: ele bate com o próximo agendamento. Escolha um tempo menor.";
  return m || "Não consegui salvar o tempo. Tente de novo.";
}
/* Texto do lembrete ao cliente: nome, serviço e hora, sem preço;
   "daqui a pouco" + hora do agendamento; "(lembrete automático)"
   discreto no final. Combo vira "corte + barba". */
function reminderServicesLabel(services){
  const map = { corte: "corte", barba: "barba", combo: "corte + barba", sobrancelha: "sobrancelha", progressiva: "progressiva" };
  return (services || []).map(s => map[s] || s).join(" + ");
}
function reminderText(a){
  return `${a.name}! Passando pra te lembrar que nosso agendamento de ${reminderServicesLabel(a.services)} é daqui a pouco, às ${a.time}. Até já! (lembrete automático)`;
}
/* Texto de confirmação ao cliente: serviço, dia e hora, sem preço;
   termina com o link de agendamento para a próxima vez. */
function confirmText(a){
  return `Olá, ${a.name}! Passando para confirmar seu horário na Barbearia Upgrade: ${a.services.map(s => SERVICE_LABEL[s] || s).join(" + ")}, ${fmtDateLongBR(a.date)} às ${a.time}. Te espero!\n\nQuando você quiser agendar a próxima vez, pode utilizar esse link: https://alyssonmedeiros1993-droid.github.io/agendamento-barbearia-upgrade/`;
}
/* Lembrete de retorno (25/12/2026): o Alysson toca no botão quando o
   cliente está na barbearia, a conversa abre com o texto pronto e ele
   PROGRAMA o envio dentro do WhatsApp para 7 ou 15 dias depois.
   Começa pelo nome, sem cumprimento, sem preço, e fecha com o link. */
function returnText(a, days){
  return `${a.name}, seu último atendimento foi há ${days} dias. Se quiser agendar novamente, está aqui o link: https://alyssonmedeiros1993-droid.github.io/agendamento-barbearia-upgrade/`;
}
function fmtDateBR(iso){
  if (!iso) return "—";
  const p = String(iso).split("-");
  return p.length === 3 ? `${p[2]}/${p[1]}/${p[0]}` : String(iso);
}

async function api(action, payload = {}){
  const res = await fetch(CONFIG.API_URL, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" }, // evita preflight CORS
    body: JSON.stringify({ action, ...payload }),
  });
  const data = await res.json();
  if (!data.ok) throw new Error(data.error || "Erro no servidor");
  return data;
}
function showApiError(msg){
  const el = $("apiError"); el.textContent = "Erro: " + msg + " Tente de novo."; el.classList.remove("hidden");
}
function clearApiError(){ $("apiError").classList.add("hidden"); }

/* ---------- PIN (conferido no servidor) ---------- */
$("btnPin").addEventListener("click", async () => {
  clearApiError();
  const pin = $("pin").value.trim();
  if (!/^\d{4,8}$/.test(pin)){ $("pinMsg").textContent = "O PIN tem de 4 a 8 dígitos."; return; }
  try {
    const r = await api("verifyPin", { pin });
    state.staffToken = r.token; sessionStorage.setItem("upgrade_staff_token", r.token);
    $("pinCard").classList.add("hidden"); $("staffArea").classList.remove("hidden");
    loadStaff();
  } catch (e){ $("pinMsg").textContent = "PIN incorreto. Tente de novo."; }
});
$("btnLogout").addEventListener("click", () => {
  state.staffToken = ""; sessionStorage.removeItem("upgrade_staff_token");
  $("staffArea").classList.add("hidden"); $("pinCard").classList.remove("hidden"); $("pin").value = "";
});
$("btnChangePin").addEventListener("click", async () => {
  const np = $("newPin").value.trim();
  if (!/^\d{4,8}$/.test(np)){ $("settingsMsg").textContent = "Novo PIN: 4 a 8 dígitos."; return; }
  try { await api("changePin", { token: state.staffToken, newPin: np }); $("settingsMsg").textContent = "PIN trocado. Guarde o novo PIN — o antigo não funciona mais."; $("newPin").value = ""; }
  catch (e){ showApiError(e.message); }
});
/* ---------- Tempos padrão dos serviços (só o barbeiro, em Ajustes) ----------
   O barbeiro define quantos minutos cada serviço leva por padrão
   (ex.: sobrancelha 10 em vez de 30). O servidor guarda em
   updateDefaultDurations e devolve em getDefaultDurations; se o
   servidor ainda não tem a função (chega com a atualização pendente),
   vale a tabela fixa DURATIONS e salvar avisa em palavras simples. */
const DURATIONS_SERVICES = ["corte", "barba", "combo", "sobrancelha", "progressiva"];
function durInputId(s){ return "dur" + s[0].toUpperCase() + s.slice(1); }
function fillDurationsForm(){
  const d = defaultDurations();
  DURATIONS_SERVICES.forEach(s => { const el = $(durInputId(s)); if (el) el.value = d[s]; });
}
fillDurationsForm();
$("btnSaveDurations").addEventListener("click", async () => {
  const msg = $("durationsMsg");
  const values = {};
  for (const s of DURATIONS_SERVICES){
    const el = $(durInputId(s));
    const v = Number(el ? el.value : NaN);
    if (!Number.isInteger(v) || v < 5 || v > 480){ msg.textContent = `Tempo de ${SERVICE_LABEL[s]}: de 5 a 480 minutos.`; return; }
    values[s] = v;
  }
  msg.textContent = "Salvando…";
  try {
    await api("updateDefaultDurations", { token: state.staffToken, durations: values });
    state.defaultDurations = values;
    msg.textContent = "Tempos padrão salvos. Os próximos agendamentos já usam esses tempos.";
  } catch (e){
    msg.textContent = /ação desconhecida/i.test(e.message || "")
      ? "O servidor ainda não tem a função de tempos padrão — ela chega com a atualização do servidor que está pendente. Tente de novo depois."
      : (e.message || "Não consegui salvar. Tente de novo.");
  }
});
$("btnCopyPix").addEventListener("click", () => {
  navigator.clipboard?.writeText(CONFIG.PIX_KEY).then(() => alert("Chave Pix copiada: " + CONFIG.PIX_KEY));
});

/* ---------- agenda do dia ---------- */
function setStaffDate(d){ state.staffDate = d; $("staffDate").value = d; refreshDay_(); }
$("btnToday").addEventListener("click", () => setStaffDate(localToday()));
$("btnPrevDay").addEventListener("click", () => setStaffDate(addDaysStr(state.staffDate, -1)));
$("btnNextDay").addEventListener("click", () => setStaffDate(addDaysStr(state.staffDate, 1)));
$("staffDate").addEventListener("change", e => setStaffDate(e.target.value));
$("btnBlock").addEventListener("click", async () => {
  const start = $("blockStart").value.trim(), end = $("blockEnd").value.trim(), reason = $("blockReason").value.trim();
  if (!start || !end || !reason){ alert("Informe início, fim e o motivo do bloqueio."); return; }
  try { await api("createBlock", { token: state.staffToken, date: state.staffDate, start, end, reason }); refreshDay_(); }
  catch (e){ showApiError(e.message); }
});
/* ---------- identificação do cliente no novo agendamento ----------
   Pedido do Alysson (25/12/2026): ao digitar o WhatsApp no formulário
   de agendar pelo cliente, o programa identifica o cadastro sozinho —
   o nome aparece preenchido e a linha abaixo diz se ele é Sócio
   Upgrade ativo (o preço de sócio o servidor já aplica). E dá para
   PESQUISAR pelo nome: digitando, os clientes cadastrados aparecem e
   um toque preenche nome e WhatsApp. */
let nbClientsCache = null;
let nbIdentTimer = null;
function nbSetIdent(html){ const el = $("nbIdent"); if (el) el.innerHTML = html || ""; }
function nbNorm(s){ return String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase(); }
async function nbLoadClients(){
  if (nbClientsCache) return nbClientsCache;
  try {
    const r = await api("listClients", { token: state.staffToken });
    nbClientsCache = (r && r.clients) || [];
  } catch (e){ nbClientsCache = []; }
  return nbClientsCache;
}
function nbIdentLineFor(c){
  if (!c) return "";
  return c.isMember
    ? `✓ <b>${esc(c.name)}</b> — Sócio Upgrade <b>ativo</b>`
    : `✓ <b>${esc(c.name)}</b> — cliente já cadastrado`;
}
$("nbPhone").addEventListener("input", () => {
  const d = onlyDigits($("nbPhone").value);
  clearTimeout(nbIdentTimer);
  if (d.length < 10){ nbSetIdent(""); return; }
  nbSetIdent("Identificando…");
  nbIdentTimer = setTimeout(async () => {
    try {
      const r = await api("identifyClient", { phone: d });
      const c = r && r.clients && r.clients[0];
      if (c){
        if (c.name) $("nbName").value = c.name;
        nbSetIdent(c.isMember
          ? `✓ <b>${esc(c.name)}</b> — Sócio Upgrade <b>ativo</b>${c.expiresOn ? ` (vence ${String(c.expiresOn).split("-").reverse().join("/")})` : ""} — o preço de sócio entra sozinho`
          : `✓ <b>${esc(c.name)}</b> — cliente já cadastrado`);
      } else {
        nbSetIdent("Número novo — o cadastro será criado neste agendamento.");
      }
    } catch (e){ nbSetIdent(""); }
  }, 400);
});
$("nbSearch").addEventListener("input", async () => {
  const q = nbNorm($("nbSearch").value.trim());
  const box = $("nbSearchResults");
  if (q.length < 2){ box.innerHTML = ""; return; }
  const list = await nbLoadClients();
  const qd = onlyDigits($("nbSearch").value);
  const hits = list.filter(c => nbNorm(c.name).includes(q) || (qd.length >= 3 && onlyDigits(c.phone).includes(qd))).slice(0, 8);
  box.innerHTML = hits.length
    ? hits.map((c, i) => `<button type="button" class="btn btn-ghost btn-whats" data-nb-pick="${i}" style="margin-top:6px;text-align:left">${esc(c.name)} — ${fmtPhone(c.phone)}${c.isMember ? " · Sócio ativo" : ""}</button>`).join("")
    : `<p class="muted small" style="margin-top:6px">Nenhum cliente cadastrado com esse nome.</p>`;
  box.querySelectorAll("button[data-nb-pick]").forEach(b => b.addEventListener("click", () => {
    const c = hits[Number(b.dataset.nbPick)];
    if (!c) return;
    $("nbPhone").value = onlyDigits(c.phone);
    $("nbName").value = c.name || "";
    nbSetIdent(nbIdentLineFor(c));
    box.innerHTML = "";
    $("nbSearch").value = "";
  }));
});
/* ---------- novo agendamento (walk-in / agendar pelo cliente) ---------- */
$("btnNewBooking").addEventListener("click", async () => {
  clearApiError();
  const name = $("nbName").value.trim();
  const phone = onlyDigits($("nbPhone").value);
  const date = $("nbDate").value || state.staffDate;
  const time = $("nbTime").value.trim();
  const services = [...document.querySelectorAll("input[name=nbService]:checked")].map(x => x.value);
  const msg = $("nbMsg");
  if (!name){ msg.textContent = "Informe o nome do cliente."; return; }
  if (phone.length < 10 || phone.length > 11){ msg.textContent = "WhatsApp inválido. Digite com DDD, só números."; return; }
  if (!services.length){ msg.textContent = "Escolha ao menos um serviço."; return; }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)){ msg.textContent = "Escolha a data."; return; }
  if (!/^\d{2}:\d{2}$/.test(time)){ msg.textContent = "Horário no formato HH:MM (ex.: 14:30)."; return; }
  msg.textContent = "Criando…";
  try {
    const r = await api("createAppointment", { phone, name, services, date, time, reminderMinutes: null });
    if (r.conflict){ msg.textContent = "Esse horário já está ocupado. Escolha outro."; return; }
    msg.textContent = `Agendamento criado: ${name} — ${date.split("-").reverse().join("/")} às ${time} · ${money(r.total)}.`;
    $("nbName").value = ""; $("nbPhone").value = ""; $("nbTime").value = "";
    nbSetIdent(""); $("nbSearch").value = ""; $("nbSearchResults").innerHTML = ""; nbClientsCache = null;
    document.querySelectorAll("input[name=nbService]:checked").forEach(x => { x.checked = false; });
    setStaffDate(date);
  } catch (e){ showApiError(e.message); msg.textContent = ""; }
});
function staffWindow_(){
  const today = localToday();
  return { from: addDaysStr(state.staffDate < today ? state.staffDate : today, -1),
           to: addDaysStr(state.staffDate > today ? state.staffDate : today, 14) };
}
function paintStaffHead_(){
  $("staffDate").value = state.staffDate;
  if ($("nbDate") && !$("nbDate").value) $("nbDate").value = state.staffDate;
  const d = new Date(state.staffDate + "T12:00:00");
  $("staffDateTitle").textContent = `${["domingo","segunda","terça","quarta","quinta","sexta","sábado"][d.getDay()]}, ${d.getDate()}/${d.getMonth()+1}/${d.getFullYear()}`;
}
function renderAgenda_(all, blocks){
  const day = all.filter(a => a.date === state.staffDate && a.status !== "cancelado");
  const dayBlocks = blocks.filter(b => b.date === state.staffDate);
  sheetDayAppts = day; sheetDayBlocks = dayBlocks;
  renderDaySheet(day, dayBlocks);
  $("staffSummary").innerHTML = `<div class="kv"><span>Agendamentos no dia</span><b>${day.length}</b></div>
    <div class="kv"><span>Recebido no dia</span><b>${money(day.filter(a => a.paid).reduce((s, a) => s + a.total, 0))}</b></div>`;
  renderUpcoming(all);
}
/* Recarga LEVE da agenda (27/12/2026, velocidade): só agendamentos e
   bloqueios. É o que roda depois de bloquear, agendar, receber,
   concluir, cancelar, editar tempo e ao trocar de dia — antes tudo
   isso chamava o loadStaff() inteiro e esperava também sócios, caixa,
   investidor e cupons, e a folha do dia demorava junto. */
async function refreshDay_(){
  if (!state.staffToken) return;
  paintStaffHead_();
  const w = staffWindow_();
  const [apptsR, blocksR] = await Promise.all([
    apiWithRetry("listAppointments", { token: state.staffToken, from: w.from, to: w.to }),
    apiWithRetry("listBlocks", { token: state.staffToken, from: w.from, to: w.to }),
  ]);
  if (apptsR.ok) renderAgenda_(apptsR.data.appointments || [], blocksR.ok ? (blocksR.data.blocks || []) : []);
}
/* Sócios, tempos padrão, caixa, investidor e cupons carregam em
   segundo plano: NÃO seguram mais a folha do dia (o listMembers era
   o mais pesado e a agenda esperava por ele à toa). */
function loadStaffExtras_(){
  apiWithRetry("listMembers", { token: state.staffToken }).then(membersR => {
    if (membersR.ok) renderMembers(membersR.data.members || []);
    else { const ml = $("membersList"); if (ml) ml.innerHTML = `<p class="muted">Não consegui carregar os sócios agora.</p>`; }
  });
  /* Tempos padrão do servidor (para a comparação do tempo
     personalizado e para o formulário em Ajustes); se o servidor
     ainda não tem a função, fica a tabela fixa DURATIONS. */
  apiWithRetry("getDefaultDurations", {}).then(durR => {
    if (durR.ok && durR.data && durR.data.durations) state.defaultDurations = durR.data.durations;
    fillDurationsForm();
  });
  refreshCaixa();
  loadInvestor();
  loadCoupons();
}
async function loadStaff(){
  if (!state.staffToken) return;
  paintStaffHead_();
  clearApiError();
  $("staffSummary").innerHTML = `<p class="muted">Carregando agenda…</p>`;
  $("timeline").innerHTML = `<p class="muted">Carregando agenda…</p>`;
  $("reminders").innerHTML = "";
  // UMA só busca de agendamentos (28 dias ao redor do dia exibido) e a
  // agenda do dia e a lista de próximos filtram ESSES mesmos dados.
  // Antes eram duas buscas separadas e elas divergiam: a do dia não
  // mostrava o que a de próximos mostrava.
  const w = staffWindow_();
  const [apptsR, blocksR] = await Promise.all([
    apiWithRetry("listAppointments", { token: state.staffToken, from: w.from, to: w.to }),
    apiWithRetry("listBlocks", { token: state.staffToken, from: w.from, to: w.to }),
  ]);
  if (apptsR.ok){
    renderAgenda_(apptsR.data.appointments || [], blocksR.ok ? (blocksR.data.blocks || []) : []);
  } else {
    $("staffSummary").innerHTML = "";
    $("timeline").innerHTML = "";
    showApiError("Não consegui carregar a agenda agora. Toque em Hoje para tentar de novo.");
    renderUpcoming(null);
  }
  loadStaffExtras_();
}
async function apiWithRetry(action, payload){
  try { return { ok: true, data: await api(action, payload) }; }
  catch (e){
    await new Promise(s => setTimeout(s, 2000));
    try { return { ok: true, data: await api(action, payload) }; }
    catch (e2){ return { ok: false, error: e2.message }; }
  }
}
/* ---------- setor administrativo: sócios ----------
   Mesmas regras do aplicativo: ativo = vencimento vigente E anuidade
   paga. O administrativo NUNCA faz Pix nem renova pagando — só confirma
   o recebimento e edita as datas (início e vencimento independentes). */
let membersCache = [];
function memberStatus(m){
  if (m.feePending) return "aguardando";
  if (m.daysLeft !== null && m.daysLeft !== undefined && m.daysLeft < 0) return "vencido";
  if (m.isMember && m.daysLeft !== null && m.daysLeft !== undefined && m.daysLeft <= 60) return "vencendo";
  return "ativo";
}
const MEMBER_STATUS_LABEL = { aguardando: "Aguardando Pix", vencendo: "Para vencer", vencido: "Vencido", ativo: "Ativo" };
const MEMBER_STATUS_ORDER = { aguardando: 0, vencendo: 1, vencido: 2, ativo: 3 };
function renderMembers(members){
  membersCache = members || [];
  const ml = $("membersList"); if (!ml) return;
  const f = state.membersFilter;
  const filtered = membersCache.filter(m => f === "todos" || memberStatus(m) === f || (f === "vencidos" && memberStatus(m) === "vencido"));
  const sorted = filtered.slice().sort((a, b) => {
    const oa = MEMBER_STATUS_ORDER[memberStatus(a)], ob = MEMBER_STATUS_ORDER[memberStatus(b)];
    if (oa !== ob) return oa - ob;
    const da = (a.daysLeft === null || a.daysLeft === undefined) ? 9999 : a.daysLeft;
    const db = (b.daysLeft === null || b.daysLeft === undefined) ? 9999 : b.daysLeft;
    if (da !== db) return da - db;
    return String(a.name).localeCompare(String(b.name));
  });
  document.querySelectorAll("#memberFilters button").forEach(b => {
    b.classList.toggle("btn-gold", b.dataset.filter === state.membersFilter);
    b.classList.toggle("btn-ghost", b.dataset.filter !== state.membersFilter);
  });
  if (!sorted.length){ ml.innerHTML = `<p class="muted">Nenhum sócio nesta lista.</p>`; return; }
  ml.innerHTML = sorted.map(m => {
    const st = memberStatus(m);
    const venc = m.expiresOn ? `vence ${fmtDateBR(m.expiresOn)}` : "sem vencimento";
    const falta = (m.daysLeft !== null && m.daysLeft !== undefined)
      ? (m.daysLeft >= 0 ? ` · faltam ${m.daysLeft} dia${m.daysLeft === 1 ? "" : "s"}` : ` · vencido há ${-m.daysLeft} dia${m.daysLeft === -1 ? "" : "s"}`)
      : "";
    const renov = m.earlyRenewal ? ` · renovação R$ ${m.renewalFee}` : "";
    return `<div class="member-row">
      <div class="member-info"><b>${m.name} ${m.isMember ? "👑" : ""}</b>
        <span class="tag tag-${st}">${MEMBER_STATUS_LABEL[st]}</span><br>
        <span class="muted small">${fmtPhone(m.phone)} · ${venc}${falta} · economizou ${money(m.savedThisYear || 0)} esse ano${renov}</span></div>
      <div class="member-actions">
        ${m.feePending ? `<button class="btn btn-gold" type="button" data-confirm="${m.phone}">Confirmar Pix recebido</button>` : ""}
        <button class="btn btn-ghost" type="button" data-edit="${m.phone}">Editar datas</button>
        <button class="btn btn-ghost" type="button" data-wa="${m.phone}">WhatsApp</button>
      </div></div>`;
  }).join("");
  ml.querySelectorAll("button[data-confirm]").forEach(b => b.addEventListener("click", async () => {
    if (!b.dataset.armed){ b.dataset.armed = "1"; b.textContent = "Tocar de novo para confirmar o Pix"; return; }
    b.disabled = true; b.textContent = "Confirmando…";
    try {
      const r = await api("confirmMemberPayment", { token: state.staffToken, phone: b.dataset.confirm });
      $("membersMsg").textContent = r.alreadyConfirmed
        ? "A anuidade desse sócio já estava confirmada — nada mudou."
        : "Pix confirmado: sócio ativo por um ano. Confira as datas no cartão dele.";
      loadStaff();
    } catch (e){ showApiError(e.message); b.disabled = false; }
  }));
  ml.querySelectorAll("button[data-edit]").forEach(b => b.addEventListener("click", () => openMemberEdit(b.dataset.edit)));
  ml.querySelectorAll("button[data-wa]").forEach(b => b.addEventListener("click", () => window.open(waUrl_(b.dataset.wa), "_blank")));
}
document.querySelectorAll("#memberFilters button").forEach(b => b.addEventListener("click", () => {
  state.membersFilter = b.dataset.filter;
  renderMembers(membersCache);
}));
/* ---------- cupons de influenciador (26/12/2026) ----------
   O barbeiro cria um código por influenciador. Cliente novo que agenda
   com o cupom paga preço de sócio naquele agendamento (uma vez por
   pessoa, só quem não tem cadastro). Aqui ele cria, ativa/desativa,
   exclui e vê quantas vezes cada cupom foi usado. */
async function loadCoupons(){
  const box = $("couponsList"); if (!box) return;
  try {
    const r = await api("listCoupons", { token: state.staffToken });
    renderCoupons(r.coupons || []);
  } catch (e){
    box.innerHTML = `<p class="muted">Não consegui carregar os cupons agora.</p>`;
  }
}
function renderCoupons(coupons){
  const box = $("couponsList"); if (!box) return;
  if (!coupons.length){ box.innerHTML = `<p class="muted">Nenhum cupom criado ainda.</p>`; return; }
  box.innerHTML = coupons.map(c => `<div class="member-row">
      <div class="member-info"><b>🎟️ ${c.code}</b>
        <span class="tag ${c.active ? "tag-ativo" : "tag-vencido"}">${c.active ? "Ativo" : "Desativado"}</span><br>
        <span class="muted small">${c.label ? c.label + " · " : ""}usado ${c.uses} vez${c.uses === 1 ? "" : "es"}</span>
        ${(c.usesList && c.usesList.length) ? `<div style="margin-top:6px">${c.usesList.map(u => `<div class="small">👤 ${u.name || "Cliente"} · ${fmtPhone(u.phone)}${u.date ? ` · agendou ${fmtDateBR(u.date)}${u.time ? " às " + u.time : ""}` : ""} · ${money(u.total || 0)}${u.status === "concluido" ? " · concluído ✓" : ""}</div>`).join("")}</div>` : ""}
      </div>
      <div class="member-actions">
        <button class="btn btn-ghost" type="button" data-cptoggle="${c.code}">${c.active ? "Desativar" : "Ativar"}</button>
        <button class="btn btn-ghost" type="button" data-cpdel="${c.code}">Excluir</button>
      </div></div>`).join("");
  box.querySelectorAll("button[data-cptoggle]").forEach(b => b.addEventListener("click", async () => {
    const c = coupons.find(x => x.code === b.dataset.cptoggle); if (!c) return;
    b.disabled = true;
    try {
      await api("setCouponActive", { token: state.staffToken, code: c.code, active: !c.active });
      $("couponsMsg").textContent = `Cupom ${c.code} ${c.active ? "desativado" : "ativado"}.`;
      loadCoupons();
    } catch (e){ showApiError(e.message); b.disabled = false; }
  }));
  box.querySelectorAll("button[data-cpdel]").forEach(b => b.addEventListener("click", async () => {
    if (!b.dataset.armed){ b.dataset.armed = "1"; b.textContent = "Tocar de novo para excluir"; return; }
    b.disabled = true;
    try {
      await api("deleteCoupon", { token: state.staffToken, code: b.dataset.cpdel });
      $("couponsMsg").textContent = `Cupom ${b.dataset.cpdel} excluído.`;
      loadCoupons();
    } catch (e){ showApiError(e.message); b.disabled = false; }
  }));
}
$("btnCreateCoupon").addEventListener("click", async () => {
  const code = $("cpCode").value.trim().toUpperCase();
  const label = $("cpLabel").value.trim();
  if (!code){ $("couponsMsg").textContent = "Digite o código do cupom (ex.: MARIA10)."; return; }
  const btn = $("btnCreateCoupon"); btn.disabled = true; btn.textContent = "Criando…";
  try {
    const r = await api("createCoupon", { token: state.staffToken, code, label });
    $("couponsMsg").textContent = `Cupom ${r.coupon.code} criado e ativo. É só passar esse código para o influenciador distribuir.`;
    $("cpCode").value = ""; $("cpLabel").value = "";
    loadCoupons();
  } catch (e){ $("couponsMsg").textContent = "Erro: " + e.message; }
  btn.disabled = false; btn.textContent = "Criar cupom";
});
/* Editar as datas do sócio: início e vencimento independentes (v8, A5).
   O início vem em branco (manter o atual); o vencimento vem preenchido
   com o atual. O backend só muda o que for enviado. */
function openMemberEdit(phone){
  const m = membersCache.find(x => onlyDigits(x.phone) === onlyDigits(phone));
  if (!m) return;
  state.editingMemberPhone = onlyDigits(m.phone);
  $("memberEditWho").textContent = `${m.name} · ${fmtPhone(m.phone)} — ${MEMBER_STATUS_LABEL[memberStatus(m)]}${m.expiresOn ? ` · vence ${fmtDateBR(m.expiresOn)}` : ""}`;
  $("meName").value = m.name || "";
  $("meStart").value = "";
  $("meExpires").value = m.expiresOn || "";
  $("memberEditMsg").textContent = "";
  $("memberEdit").classList.remove("hidden");
  $("memberEdit").scrollIntoView({ behavior: "smooth", block: "start" });
}
$("btnMemberCancel").addEventListener("click", () => {
  $("memberEdit").classList.add("hidden");
  state.editingMemberPhone = "";
});
$("btnMemberSave").addEventListener("click", async () => {
  const msg = $("memberEditMsg");
  const payload = { token: state.staffToken, phone: state.editingMemberPhone };
  const name = $("meName").value.trim();
  if (name) payload.name = name;
  const start = $("meStart").value;
  if (start) payload.startDate = start;
  payload.expiresOn = $("meExpires").value || "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(payload.expiresOn) && payload.expiresOn !== ""){ msg.textContent = "Vencimento inválido (use o seletor de data)."; return; }
  msg.textContent = "Salvando…";
  try {
    await api("updateMember", payload);
    msg.textContent = "Datas salvas.";
    $("memberEdit").classList.add("hidden");
    state.editingMemberPhone = "";
    loadStaff();
  } catch (e){ msg.textContent = "Erro: " + e.message; }
});

/* ---------- caixa (mesmo contrato do aplicativo) ----------
   Abrir com saldo inicial, receber entra sozinho ao marcar a comanda
   como paga, fechar guarda o total do dia, reabrir corrige. A anuidade
   do sócio nunca entra no caixa — só comandas. */
function parseBRL(raw){
  const s = String(raw || "").trim().replace(/^R\$\s*/i, "");
  if (!s) return 0;
  const normalized = s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : s;
  const v = Number(normalized);
  return Number.isFinite(v) ? v : NaN;
}
function caixaMethodRows(day){
  return METHOD_IDS.map(id => {
    const rows = (day.recebimentos || []).filter(r => r.method === id);
    return { id, count: rows.length, total: rows.reduce((s, r) => s + (Number(r.amount) || 0), 0) };
  }).filter(r => r.count > 0);
}
function renderCaixaDay(day){
  const st = $("caixaStatus");
  const pill = day.fechado ? `<span class="tag tag-fechado">Caixa fechado</span>`
    : day.aberto ? `<span class="tag tag-ok">Caixa aberto</span>`
    : `<span class="tag tag-warn">Caixa não aberto</span>`;
  st.innerHTML = `${pill} <span class="muted">${fmtDateBR(day.date)}${day.fechado && day.fechadoTotal !== null ? ` · fechado com ${money(day.fechadoTotal)}` : ""}</span>`;
  $("caixaTotals").innerHTML = `<div class="kv"><span>Saldo inicial</span><b>${money(day.saldoInicial)}</b></div>
    <div class="kv"><span>Recebido no dia (${day.countRecebimentos} comanda${day.countRecebimentos === 1 ? "" : "s"})</span><b>${money(day.totalRecebido)}</b></div>
    <div class="kv"><span>Total no caixa</span><b>${money(day.total)}</b></div>`;
  const byMethod = caixaMethodRows(day);
  $("caixaByMethod").innerHTML = byMethod.length
    ? byMethod.map(r => `<div class="kv"><span>${METHOD_LABEL[r.id]} (${r.count})</span><b>${money(r.total)}</b></div>`).join("")
    : `<p class="muted small">Nenhum recebimento por método ainda neste dia.</p>`;
  $("caixaReceipts").innerHTML = (day.recebimentos || []).length
    ? day.recebimentos.map(r => `<div class="kv"><span>${r.name}<br><span class="muted small">${METHOD_LABEL[r.method] || r.method || "—"}</span></span><b>${money(r.amount)}</b></div>`).join("")
    : `<p class="muted">Nenhum recebimento neste dia ainda.</p>`;
  $("btnOpenCaixa").disabled = day.aberto;
  $("btnCloseCaixa").disabled = !day.aberto || day.fechado;
  $("btnReopenCaixa").disabled = !day.fechado;
}
async function loadCaixaDay(){
  const cd = $("caixaDate"); if (cd) cd.value = state.caixaDate;
  try {
    const r = await api("getCaixaDay", { token: state.staffToken, date: state.caixaDate });
    renderCaixaDay(r.day);
  } catch (e){ $("caixaMsg").textContent = "Não consegui carregar o caixa do dia: " + e.message; }
}
function monthLabel(yyyyMm){
  const [y, m] = yyyyMm.split("-").map(Number);
  return new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric" }).format(new Date(y, m - 1, 1));
}
function renderCaixaMonth(m, ranking){
  $("caixaMonthSummary").innerHTML = `<div class="kv"><span>Total recebido em ${monthLabel(m.month)} (${m.countRecebimentosMes} comanda${m.countRecebimentosMes === 1 ? "" : "s"})</span><b>${money(m.totalRecebidoMes)}</b></div>
    <div class="kv"><span>Total do mês (com saldos iniciais)</span><b>${money(m.totalMes)}</b></div>`
    + ((m.days || []).length
      ? m.days.map(d => `<div class="kv"><span>${fmtDateBR(d.date)} · ${d.count} comanda${d.count === 1 ? "" : "s"}${d.fechado ? " · fechado" : d.aberto ? " · aberto" : ""}</span><b>${money(d.total)}</b></div>`).join("")
      : `<p class="muted small">Nenhum dia com caixa neste mês ainda.</p>`);
  if (!ranking.length){ $("caixaTop").innerHTML = `<p class="muted">Ninguém gastou neste mês ainda.</p>`; $("caixaVip").innerHTML = ""; return; }
  $("caixaTop").innerHTML = ranking.map((r, i) => `<div class="kv${i === 0 ? " vip-first" : ""}"><span>${i + 1}º · ${r.name}<br><span class="muted small">${r.count} comanda${r.count === 1 ? "" : "s"}</span></span><b>${money(r.total)}</b></div>`).join("");
  // VIP do mês: só o NOME, nunca o telefone — igual à vitrine do cliente.
  $("caixaVip").innerHTML = `<div class="vip-banner"><p class="vip-title">Cliente VIP do mês</p><p class="vip-name">${ranking[0].name}</p><p class="vip-sub">${monthLabel(m.month)} · ${money(ranking[0].total)} em serviços</p></div>`;
}
async function loadCaixaMonth(){
  const cm = $("caixaMonth"); if (cm) cm.value = state.caixaMonth;
  try {
    const [m, t] = await Promise.all([
      api("getCaixaMonth", { token: state.staffToken, month: state.caixaMonth }),
      api("getTopSpenders", { token: state.staffToken, month: state.caixaMonth }),
    ]);
    renderCaixaMonth(m, t.ranking || []);
  } catch (e){ $("caixaMsg").textContent = "Não consegui carregar o caixa do mês: " + e.message; }
}
async function refreshCaixa(){
  if (!state.staffToken) return;
  await loadCaixaDay();
  await loadCaixaMonth();
}
$("caixaDate").addEventListener("change", e => { state.caixaDate = e.target.value || localToday(); loadCaixaDay(); });
$("btnCaixaToday").addEventListener("click", () => { state.caixaDate = localToday(); loadCaixaDay(); });
$("caixaMonth").addEventListener("change", e => { state.caixaMonth = e.target.value || localToday().slice(0, 7); loadCaixaMonth(); });
$("btnOpenCaixa").addEventListener("click", async () => {
  const initial = parseBRL($("caixaInitial").value);
  if (Number.isNaN(initial) || initial < 0){ $("caixaMsg").textContent = "Saldo inicial inválido (ex.: 20 ou 20,50). Deixe em branco para abrir com R$ 0."; return; }
  $("caixaMsg").textContent = "Abrindo o caixa…";
  try {
    const r = await api("openCaixa", { token: state.staffToken, date: state.caixaDate, initialAmount: initial });
    $("caixaMsg").textContent = `Caixa aberto com ${money(r.day.saldoInicial)}${r.day.countRecebimentos > 0 ? ` e ${r.day.countRecebimentos} comanda${r.day.countRecebimentos === 1 ? "" : "s"} já recebida${r.day.countRecebimentos === 1 ? "" : "s"} somada${r.day.countRecebimentos === 1 ? "" : "s"}` : ""}. Total: ${money(r.day.total)}.`;
    $("caixaInitial").value = "";
    refreshCaixa();
  } catch (e){ $("caixaMsg").textContent = "Erro ao abrir o caixa: " + e.message; }
});
$("btnCloseCaixa").addEventListener("click", async () => {
  const b = $("btnCloseCaixa");
  if (!b.dataset.armed){ b.dataset.armed = "1"; b.textContent = "Tocar de novo para confirmar o fechamento"; return; }
  delete b.dataset.armed; b.textContent = "Fechar caixa";
  try {
    const r = await api("closeCaixa", { token: state.staffToken, date: state.caixaDate });
    $("caixaMsg").textContent = `Caixa fechado: ${money(r.day.total)} no total. Para corrigir, reabra o caixa.`;
    refreshCaixa();
  } catch (e){ $("caixaMsg").textContent = "Erro ao fechar o caixa: " + e.message; }
});
$("btnReopenCaixa").addEventListener("click", async () => {
  try {
    await api("reopenCaixa", { token: state.staffToken, date: state.caixaDate });
    $("caixaMsg").textContent = "Caixa reaberto: a abertura e os recebimentos continuam — corrija e feche de novo.";
    refreshCaixa();
  } catch (e){ $("caixaMsg").textContent = "Erro ao reabrir o caixa: " + e.message; }
});

/* Próximos agendamentos: todos os dias à frente, não só o dia
   selecionado — é aqui que o barbeiro vê o que vai chegar. */
function renderUpcoming(list){
  const el = $("upcoming"); if (!el) return;
  if (list === null){ el.innerHTML = `<p class="muted">Não consegui carregar os próximos agendamentos agora.</p>`; return; }
  const today = localToday();
  const next = list.filter(a => a.status === "agendado" && a.date >= today)
    .sort((x, y) => (x.date + x.time) < (y.date + y.time) ? -1 : 1);
  if (!next.length){ el.innerHTML = `<p class="muted">Nenhum agendamento nos próximos 14 dias.</p>`; return; }
  el.innerHTML = next.map(a => {
    const [y, m, d] = a.date.split("-").map(Number);
    const label = `${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}/${y}`;
    return `<div class="kv"><span><b>${label} · ${a.time}</b> — ${a.name}<br><span class="muted small">${a.services.map(s => SERVICE_LABEL[s] || s).join(" + ")} · ${money(a.total)} · ${fmtPhone(a.phone)}</span></span><button class="btn btn-ghost" style="width:auto;padding:6px 12px" type="button" data-day="${a.date}">Ver dia</button></div>`;
  }).join("");
  el.querySelectorAll("button[data-day]").forEach(b => b.addEventListener("click", () => {
    setStaffDate(b.dataset.day);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }));
}
/* ---------- folha do dia 9h–21h (mesmo modelo do app) ----------
   Cada agendamento ocupa na folha o espaço físico do tempo dele:
   30 min = 52 px, combo (1h) = 104 px — igual à folha do aplicativo.
   Horário livre é tocável e já abre o formulário com aquele horário.
   A faixa abre os detalhes e as ações do agendamento. */
const SHEET_SLOT_PX = 52;   /* altura de 30 min na folha */
const SHEET_GUTTER_PX = 52; /* largura da coluna das horas */
let sheetDayAppts = [], sheetDayBlocks = [];
function timeToMin(hhmm){ const p = String(hhmm).split(":").map(Number); return p[0] * 60 + p[1]; }
function minToTime(min){ return String(Math.floor(min / 60)).padStart(2, "0") + ":" + String(min % 60).padStart(2, "0"); }
/* Primeiro horário livre do dia, para o botão dourado "Agendar
   cliente" abrir o formulário já neste dia e num horário livre. */
function firstFreeSheetTime(appts, blocks){
  const today = localToday();
  const now = new Date(); const nowMin = now.getHours() * 60 + now.getMinutes();
  for (let slot = CONFIG.OPEN_HOUR * 60; slot + 30 <= CONFIG.CLOSE_HOUR * 60; slot += 30){
    if (state.staffDate === today && slot + 30 <= nowMin) continue;
    const busy = appts.some(a => {
      const s = timeToMin(a.time);
      return s < slot + 30 && slot < s + (a.minutes || 30);
    }) || blocks.some(b => {
      const s = timeToMin(b.start), e = timeToMin(b.end);
      return s < slot + 30 && slot < e;
    });
    if (!busy) return minToTime(slot);
  }
  return null;
}
function openNewBookingAt(time){
  $("nbDate").value = state.staffDate;
  $("nbTime").value = time;
  const card = $("newBookingCard");
  if (card) card.scrollIntoView({ behavior: "smooth", block: "start" });
  const phoneEl = $("nbPhone"); if (phoneEl) phoneEl.focus({ preventScroll: true });
}
$("btnAgendarCliente").addEventListener("click", () => {
  const t = firstFreeSheetTime(sheetDayAppts, sheetDayBlocks);
  if (!t){ alert("Não há horário livre neste dia: a folha está toda ocupada ou os horários já passaram. Escolha outro dia."); return; }
  openNewBookingAt(t);
});
/* Toque num horário livre da folha: o barbeiro escolhe entre agendar
   um cliente ali ou bloquear aquele horário (30 min) na hora, sem
   formulário de início/fim — pedido do Alysson, 25/12/2026. */
function openSlotActions(time){
  closeApptDetail();
  const end = addMinutes(time, 30);
  const el = document.createElement("div");
  el.className = "sheet-detail-backdrop";
  el.innerHTML = `<div class="sheet-detail" role="dialog" aria-modal="true" aria-label="Horário livre às ${time}">
    <div class="sheet-detail-head"><h3>Horário livre · ${time}–${end}</h3>
    <button type="button" class="sheet-detail-close" aria-label="Fechar">✕</button></div>
    <p class="muted">O que você quer fazer com este horário?</p>
    <div class="actions">
      <button data-slot-act="book" type="button">Agendar cliente</button>
      <button data-slot-act="block" type="button">Bloquear horário</button>
    </div>
    <p class="muted small">Bloquear trava só estes 30 minutos. Para travar um período maior, toque em cada meia hora ou use o formulário "Bloquear horário" abaixo da folha. Para desbloquear, toque duas vezes na faixa bloqueada.</p>
  </div>`;
  el.addEventListener("click", (e) => { if (e.target === el) closeApptDetail(); });
  el.querySelector(".sheet-detail-close").addEventListener("click", closeApptDetail);
  el.querySelectorAll("button[data-slot-act]").forEach(btn => btn.addEventListener("click", async () => {
    if (btn.dataset.slotAct === "book"){ closeApptDetail(); openNewBookingAt(time); return; }
    btn.disabled = true; btn.textContent = "Bloqueando…";
    try {
      await api("createBlock", { token: state.staffToken, date: state.staffDate, start: time, end, reason: "Bloqueado" });
      closeApptDetail();
      refreshDay_();
    } catch (e){ showApiError(e.message); btn.disabled = false; btn.textContent = "Bloquear horário"; }
  }));
  document.body.appendChild(el);
  sheetDetailEl = el;
}
/* Detalhes da faixa tocada: painel sobre a folha, com as ações
   (as mesmas de antes: Receber, Concluir, Cancelar, WhatsApp). */
let sheetDetailEl = null;
function closeApptDetail(){ if (sheetDetailEl){ sheetDetailEl.remove(); sheetDetailEl = null; } }
function openApptDetail(a){
  closeApptDetail();
  const end = addMinutes(a.time, a.minutes || 30);
  const stdMin = standardMinutes(a.services);
  /* Tempo personalizado: o agendamento dura diferente do padrão da
     comanda (ou o servidor marcou isCustom). É esse tempo que fica
     guardado por cliente e serviços para os próximos agendamentos. */
  const isCustom = a.isCustom === true || (a.minutes || 30) !== stdMin;
  /* Serviços que ainda cabem nesta comanda (27/12/2026): o que já está
     nela não se repete, e "combo" já cobre corte e barba. Adicionar usa
     a action updateAppointment do servidor, que normaliza (corte+barba
     viram combo), recalcula o preço na tabela certa (sócio/cupom) e o
     tempo do novo conjunto, e recusa se bater em outro agendamento ou
     passar das 21h. */
  const coveredSvc = new Set(a.services);
  if (coveredSvc.has("combo")){ coveredSvc.add("corte"); coveredSvc.add("barba"); }
  const addableSvc = ["corte", "barba", "sobrancelha", "progressiva"].filter(s => !coveredSvc.has(s));
  const el = document.createElement("div");
  el.className = "sheet-detail-backdrop";
  el.innerHTML = `<div class="sheet-detail" role="dialog" aria-modal="true" aria-label="Detalhes do agendamento de ${a.name}">
    <div class="sheet-detail-head"><h3>${a.time}–${end} · ${a.services.map(s => SERVICE_LABEL[s] || s).join(" + ")}</h3>
    <button type="button" class="sheet-detail-close" aria-label="Fechar detalhes">✕</button></div>
    <p><b>${a.name}</b> · ${fmtPhone(a.phone)}</p>
    <p>${money(a.total)} · ${a.paid ? "pago ✓" : "pagamento pendente"} · ${a.status === "concluido" ? "concluído" : a.status === "faltou" ? "faltou" : "agendado"}</p>
    ${a.couponCode ? `<p>🎟️ Cupom <b>${a.couponCode}</b> — preço de sócio aplicado neste agendamento</p>` : ""}
    <div class="actions">
      <button data-act="paid" type="button">${a.paid ? "Desfazer recebido" : "Receber (Pix/dinheiro/cartão)"}</button>
      <button data-act="done" type="button">Concluir</button>
      <button data-act="cancel" type="button">Cancelar</button>
      <button data-act="wa" type="button">Confirmar no WhatsApp</button>
      ${a.status === "agendado" ? `<button data-act="minutes" type="button">Editar tempo</button>` : ""}
      ${a.status === "agendado" && addableSvc.length ? `<button data-act="addsvc" type="button">Adicionar serviço</button>` : ""}
    </div>
    <p class="muted small" style="margin:12px 0 6px"><b>Lembrete de retorno no WhatsApp</b> — toque num botão para abrir a conversa com o texto pronto e programe o envio no WhatsApp:</p>
    <div class="actions">
      <button data-act="ret7" type="button">Lembrete de 7 dias</button>
      <button data-act="ret15" type="button">Lembrete de 15 dias</button>
    </div>
    ${a.status === "agendado" ? `<div class="edit-panel minutes-edit hidden">
      <p><b>Tempo do atendimento</b> · atual: <b>${a.minutes || 30} min</b> (${a.time}–${end}) · padrão: ${stdMin} min</p>
      ${isCustom ? `<p class="muted small">Tempo personalizado de ${a.name} para ${a.services.map(s => SERVICE_LABEL[s] || s).join(" + ")} — fica guardado e vale nos próximos agendamentos dele.</p>` : ""}
      <label class="muted small">Novo tempo (minutos, de 5 a 480)</label>
      <div class="btn-row minutes-chips" style="margin:.4rem 0">
        ${[15, 30, 45, 60, 90].map(m => `<button class="btn btn-ghost" type="button" data-chip="${m}">${m} min</button>`).join("")}
      </div>
      <input class="minutes-input" type="number" min="5" max="480" step="5" inputmode="numeric" value="${a.minutes || 30}" style="width:6rem">
      <div class="btn-row" style="margin-top:.6rem">
        <button class="btn btn-gold" type="button" data-min-save>Salvar tempo</button>
        ${isCustom ? `<button class="btn btn-ghost" type="button" data-min-reset>Voltar ao padrão (${stdMin} min)</button>` : ""}
      </div>
      <p class="minutes-msg muted small"></p>
    </div>` : ""}
    ${a.status === "agendado" && addableSvc.length ? `<div class="edit-panel addsvc-edit hidden">
      <p><b>Adicionar serviço</b> — toque no serviço que o cliente fez a mais. O preço e o tempo da comanda são recalculados na hora${(a.services.includes("corte") || a.services.includes("barba")) && !a.services.includes("combo") ? " (corte + barba viram combo)" : ""}.</p>
      <div class="btn-row addsvc-list" style="margin:.4rem 0">
        ${addableSvc.map(s => `<button class="btn btn-ghost" type="button" data-addsvc="${s}">${SERVICE_LABEL[s] || s}</button>`).join("")}
      </div>
      <p class="addsvc-msg muted small"></p>
    </div>` : ""}</div>`;
  el.addEventListener("click", (e) => { if (e.target === el) closeApptDetail(); });
  el.querySelector(".sheet-detail-close").addEventListener("click", closeApptDetail);
  el.querySelectorAll("button[data-act]").forEach(btn => btn.addEventListener("click", async () => {
    try {
      if (btn.dataset.act === "minutes"){
        const panel = el.querySelector(".minutes-edit");
        if (panel) panel.classList.toggle("hidden");
        return;
      }
      if (btn.dataset.act === "addsvc"){
        const panel = el.querySelector(".addsvc-edit");
        if (panel) panel.classList.toggle("hidden");
        return;
      }
      if (btn.dataset.act === "wa"){ window.open(waUrl_(a.phone) + "?text=" + encodeURIComponent(confirmText(a)), "_blank"); return; }
      if (btn.dataset.act === "ret7"){ window.open(waUrl_(a.phone) + "?text=" + encodeURIComponent(returnText(a, 7)), "_blank"); return; }
      if (btn.dataset.act === "ret15"){ window.open(waUrl_(a.phone) + "?text=" + encodeURIComponent(returnText(a, 15)), "_blank"); return; }
      if (btn.dataset.act === "paid"){
        if (a.paid){ await api("setPayment", { token: state.staffToken, id: a.id, paid: false }); }
        else {
          /* Receber pede o método antes de lançar no caixa: o total do
             dia é separado por Pix/dinheiro/cartão. Sem método, tudo
             cairia como Pix — era o que o botão antigo fazia. */
          const actionsEl = el.querySelector(".actions");
          actionsEl.innerHTML = `<p class="muted small" style="width:100%">Como o cliente pagou?</p>`
            + METHOD_IDS.map(m => `<button data-method="${m}" type="button">${METHOD_LABEL[m]}</button>`).join("")
            + `<button data-method-cancel type="button">Voltar</button>`;
          actionsEl.querySelectorAll("button[data-method]").forEach(mb => mb.addEventListener("click", async () => {
            try {
              await api("setPayment", { token: state.staffToken, id: a.id, paid: true, method: mb.dataset.method });
              closeApptDetail();
              refreshDay_();
            } catch (e){ showApiError(e.message); }
          }));
          const cancelBtn = actionsEl.querySelector("[data-method-cancel]");
          if (cancelBtn) cancelBtn.addEventListener("click", () => { closeApptDetail(); openApptDetail(a); });
          return;
        }
      }
      if (btn.dataset.act === "done"){ await api("setStatus", { token: state.staffToken, id: a.id, status: "concluido" }); }
      if (btn.dataset.act === "cancel"){
        if (btn.dataset.armed){ await api("setStatus", { token: state.staffToken, id: a.id, status: "cancelado" }); }
        else { btn.dataset.armed = "1"; btn.textContent = "Tocar de novo para confirmar o cancelamento"; return; }
      }
      closeApptDetail();
      refreshDay_();
    } catch (e){ showApiError(e.message); }
  }));
  /* Editar o tempo do atendimento (só agendamento ainda "agendado"):
     o tempo novo fica guardado para esse cliente e serviços e a folha
     passa a ocupar o novo espaço depois de salvar. "Voltar ao padrão"
     tira o tempo personalizado e volta a duração padrão da comanda. */
  const minPanel = el.querySelector(".minutes-edit");
  if (minPanel){
    const minInput = minPanel.querySelector(".minutes-input");
    const minMsg = minPanel.querySelector(".minutes-msg");
    minPanel.querySelectorAll("button[data-chip]").forEach(ch => ch.addEventListener("click", () => { minInput.value = ch.dataset.chip; minInput.focus(); }));
    const saveBtn = minPanel.querySelector("[data-min-save]");
    if (saveBtn) saveBtn.addEventListener("click", async () => {
      const v = Number(minInput.value);
      if (!Number.isInteger(v) || v < 5 || v > 480){ minMsg.textContent = "O tempo precisa ser de 5 a 480 minutos."; return; }
      saveBtn.disabled = true; minMsg.textContent = "Salvando…";
      try {
        await api("updateAppointmentMinutes", { token: state.staffToken, id: a.id, minutes: v });
        closeApptDetail();
        refreshDay_();
      } catch (e){ minMsg.textContent = minutesErrorText(e.message); saveBtn.disabled = false; }
    });
    const resetBtn = minPanel.querySelector("[data-min-reset]");
    if (resetBtn) resetBtn.addEventListener("click", async () => {
      resetBtn.disabled = true; minMsg.textContent = "Voltando ao padrão…";
      try {
        await api("updateAppointmentMinutes", { token: state.staffToken, id: a.id, reset: true });
        closeApptDetail();
        refreshDay_();
      } catch (e){ minMsg.textContent = minutesErrorText(e.message); resetBtn.disabled = false; }
    });
  }
  /* Adicionar serviço à comanda (27/12/2026): manda o conjunto novo
     para o servidor (updateAppointment) e reabre os detalhes já com
     serviços, preço e horário de término recalculados. */
  const svcPanel = el.querySelector(".addsvc-edit");
  if (svcPanel){
    const svcMsg = svcPanel.querySelector(".addsvc-msg");
    svcPanel.querySelectorAll("button[data-addsvc]").forEach(sb => sb.addEventListener("click", async () => {
      sb.disabled = true; svcMsg.textContent = "Adicionando…";
      try {
        const r = await api("updateAppointment", { token: state.staffToken, id: a.id, services: [...a.services, sb.dataset.addsvc] });
        if (r && r.conflict){ svcMsg.textContent = "Com esse serviço a mais, o atendimento bate com outro agendamento desse dia. Libere o horário seguinte ou ajuste o tempo."; sb.disabled = false; return; }
        closeApptDetail();
        await refreshDay_();
        const fresh = sheetDayAppts.find(x => x.id === a.id);
        if (fresh) openApptDetail(fresh);
      } catch (e){ svcMsg.textContent = e.message; sb.disabled = false; }
    }));
  }
  document.body.appendChild(el);
  sheetDetailEl = el;
}
function renderDaySheet(appts, blocks){
  const tl = $("timeline"); tl.innerHTML = "";
  const startMin = CONFIG.OPEN_HOUR * 60, endMin = CONFIG.CLOSE_HOUR * 60;
  const topFor = m => ((m - startMin) / 30) * SHEET_SLOT_PX;
  const heightFor = m => (m / 30) * SHEET_SLOT_PX;
  const isToday = state.staffDate === localToday();
  const now = new Date(); const nowMin = now.getHours() * 60 + now.getMinutes();
  /* Linhas e horários livres da folha */
  for (let slot = startMin; slot < endMin; slot += 30){
    const isHour = slot % 60 === 0;
    const isPast = state.staffDate < localToday() || (isToday && slot + 30 <= nowMin);
    const row = document.createElement("div");
    row.className = "sheet-slot";
    row.style.top = topFor(slot) + "px";
    row.style.height = SHEET_SLOT_PX + "px";
    const lab = document.createElement("span");
    lab.className = "sheet-hour" + (isHour ? " on-hour" : "");
    lab.textContent = minToTime(slot);
    row.appendChild(lab);
    const free = document.createElement("button");
    free.type = "button";
    free.className = "sheet-free" + (isHour ? " on-hour" : "") + (isPast ? " past" : "");
    free.setAttribute("aria-label", `Horário livre às ${minToTime(slot)}: toque para agendar ou bloquear`);
    free.addEventListener("click", () => openSlotActions(minToTime(slot)));
    row.appendChild(free);
    tl.appendChild(row);
  }
  /* Linha do "agora" */
  if (isToday && nowMin >= startMin && nowMin <= endMin){
    const nl = document.createElement("div");
    nl.className = "sheet-now";
    nl.style.top = topFor(nowMin) + "px";
    nl.innerHTML = `<span>agora</span>`;
    tl.appendChild(nl);
  }
  /* Faixas bloqueadas pelo barbeiro: indisponíveis para o cliente */
  for (const b of blocks){
    const start = timeToMin(b.start), end = timeToMin(b.end);
    const div = document.createElement("button");
    div.type = "button";
    div.className = "band blocked";
    div.setAttribute("aria-label", `Horário bloqueado das ${b.start} às ${b.end}${b.reason ? `, ${b.reason}` : ""}. Toque duas vezes para desbloquear.`);
    div.style.top = (topFor(start) + 2) + "px";
    div.style.height = (heightFor(end - start) - 4) + "px";
    div.style.left = `calc(${SHEET_GUTTER_PX}px + 3px)`;
    div.style.right = "6px";
    div.innerHTML = `<b>🔒 ${b.start}–${b.end} · Bloqueado</b><div class="meta">${b.reason}</div>`;
    div.addEventListener("click", async () => {
      if (div.dataset.armed){ try { await api("deleteBlock", { token: state.staffToken, id: b.id }); refreshDay_(); } catch (e){ showApiError(e.message); } }
      else { div.dataset.armed = "1"; div.querySelector("b").textContent = "🔒 Tocar de novo para desbloquear"; }
    });
    tl.appendChild(div);
  }
  /* Faixas dos agendamentos ocupando o tempo (as que se sobrepõem
     dividem a largura em colunas, como na folha do aplicativo). */
  const active = appts.slice().sort((x, y) => x.time.localeCompare(y.time));
  const laneBlocks = [];
  const columnEnds = [];
  let cluster = [];
  let clusterEnd = -1;
  const closeCluster = () => {
    const columns = Math.max(1, ...cluster.map(b => b.column + 1));
    for (const b of cluster) b.columns = columns;
    cluster = [];
    columnEnds.length = 0;
  };
  for (const a of active){
    const start = timeToMin(a.time), end = start + (a.minutes || 30);
    if (cluster.length > 0 && start >= clusterEnd) closeCluster();
    let column = columnEnds.findIndex(colEnd => colEnd <= start);
    if (column === -1){ column = columnEnds.length; columnEnds.push(end); }
    else { columnEnds[column] = end; }
    const block = { appt: a, start, end, column, columns: 1 };
    laneBlocks.push(block);
    cluster.push(block);
    clusterEnd = Math.max(clusterEnd, end);
  }
  closeCluster();
  for (const { appt: a, start, end, column, columns } of laneBlocks){
    const done = a.status === "concluido";
    const missed = a.status === "faltou";
    const laneWidth = `calc((100% - ${SHEET_GUTTER_PX + 6}px) / ${columns})`;
    const div = document.createElement("button");
    div.type = "button";
    div.className = "band" + (done ? " done" : "") + (missed ? " missed" : "");
    div.setAttribute("aria-label", `${a.name}, ${a.services.map(s => SERVICE_LABEL[s] || s).join(" + ")}, das ${a.time} às ${minToTime(end)}, ${done ? "concluído" : missed ? "faltou" : "agendado"}${a.paid ? ", pago" : ", a receber"}, ${money(a.total)}. Toque para detalhes e ações.`);
    div.style.top = (topFor(start) + 2) + "px";
    div.style.height = (heightFor(end - start) - 4) + "px";
    div.style.left = `calc(${SHEET_GUTTER_PX}px + ${laneWidth} * ${column} + 3px)`;
    div.style.width = `calc(${laneWidth} - 6px)`;
    div.innerHTML = `<b>${a.time}–${minToTime(end)} · ${a.name}</b>
      <div class="meta">${a.services.map(s => SERVICE_LABEL[s] || s).join(" + ")} · ${money(a.total)} · ${a.paid ? "pago ✓" : "pagamento pendente"}</div>`;
    div.addEventListener("click", () => openApptDetail(a));
    tl.appendChild(div);
  }
  tl.style.height = heightFor(endMin - startMin) + "px";
  const rem = $("reminders");
  const due = appts.filter(a => a.status === "agendado" && a.reminderMinutes);
  rem.innerHTML = due.length ? due.map(a => `<div class="kv"><span>${a.time} · ${a.name} — ${a.services.map(s => SERVICE_LABEL[s] || s).join(" + ")} · lembrete ${a.reminderMinutes} min antes</span><button class="btn btn-ghost" style="width:auto;padding:6px 12px" type="button" onclick="window.open(waUrl_(a.phone)+'?text='+encodeURIComponent(reminderText(a)),'_blank')">Enviar no WhatsApp</button></div>`).join("") : `<p class="muted">Nenhum lembrete para hoje.</p>`;
}

/* ---------- Sócio Investidor (v9): setor do administrador ----------
   Mesmo padrão de token do admin/caixa. Valores em REAIS (o backend
   público devolve reais, não centavos). O capital e os dividendos NÃO
   entram no caixa — são pagos por Pix direto ao investidor. */
const MONTHS_LONG = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
function moneyBR(v){ return Number(v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }); }
function esc(s){ return String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
function fmtDateLongBR(iso){
  if (!iso) return "—";
  const p = String(iso).split("-");
  return `${Number(p[2])} de ${MONTHS_LONG[Number(p[1]) - 1]} de ${p[0]}`;
}
function invDaysBetween(a, b){
  const pa = String(a).split("-").map(Number), pb = String(b).split("-").map(Number);
  const da = new Date(pa[0], pa[1] - 1, pa[2]), db = new Date(pb[0], pb[1] - 1, pb[2]);
  return Math.round((db - da) / 86400000);
}
function invAddYears(iso, n){
  const p = String(iso).split("-").map(Number);
  return localToday(new Date(p[0] + n, p[1] - 1, p[2]));
}
function invTermLabel(years){ return years === 1 ? "1 ano" : years + " anos"; }
function invRateFor(years){ return { 1: 20, 2: 25, 5: 30 }[Number(years)] || 0; }
function invQuarterly(amount, rate){ return Math.round(Number(amount) * rate / 100 / 4 * 100) / 100; }
function invWaLink(phone, name){
  const d = onlyDigits(phone);
  if (d.length < 10) return null;
  const full = d.startsWith("55") ? d : "55" + d;
  return `https://wa.me/${full}?text=${encodeURIComponent(`Olá, ${name}! Aqui é da Barbearia Upgrade, sobre o seu Sócio Investidor.`)}`;
}
const invState = {
  filter: "apagar", term: 2, settings: null, investors: [], dividends: [],
  totalCaptado: 0, renewPhone: null, renewTerm: 2, returnPhone: null, deletePhone: null,
  confirmPixPhone: null,
};
if ($("invStart") && !$("invStart").value) $("invStart").value = localToday();
async function loadInvestor(){
  if (!state.staffToken) return;
  invState.renewPhone = null; invState.returnPhone = null; invState.deletePhone = null;
  const [invR, divR, setR] = await Promise.all([
    apiWithRetry("listInvestors", { token: state.staffToken }),
    apiWithRetry("listDividends", { token: state.staffToken }),
    apiWithRetry("getInvestorSettings", { token: state.staffToken }),
  ]);
  if (!invR.ok || !divR.ok || !setR.ok){
    const el = $("investorMsg");
    if (el) el.textContent = "Não consegui carregar o Sócio Investidor agora. Toque em Hoje para tentar de novo.";
    return;
  }
  invState.investors = invR.data.investors || [];
  invState.dividends = divR.data.dividends || [];
  invState.totalCaptado = invR.data.totalCaptado || 0;
  invState.settings = setR.data;
  renderInvestorAll();
}
function renderInvestorAll(){
  renderInvestorSummary();
  renderInvestorAlerts();
  renderInvestors();
  renderInvestorDividends();
  renderInvestorSettings();
}
function renderInvestorSummary(){
  const el = $("investorSummary"); if (!el) return;
  const active = invState.investors.filter(i => i.status === "ativo");
  const unpaid = invState.dividends.filter(d => !d.paid).sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)));
  const nextDate = unpaid.length ? unpaid[0].dueDate : null;
  const nextTotal = nextDate ? unpaid.filter(d => d.dueDate === nextDate).reduce((s, d) => s + (Number(d.amount) || 0), 0) : 0;
  const s = invState.settings;
  el.innerHTML = `<div class="kv"><span>Total captado (investimentos ativos)</span><b>${moneyBR(invState.totalCaptado)}</b></div>
    <div class="kv"><span>Investidores ativos</span><b>${active.length}</b></div>
    <div class="kv"><span>Próximo trimestre a pagar</span><b>${nextDate ? moneyBR(nextTotal) + " · até " + fmtDateBR(nextDate) : "—"}</b></div>
    <div class="kv"><span>Teto do programa</span><b>${s && s.capTotal > 0 ? moneyBR(s.capTotal) : "Sem teto"}</b></div>`;
  const pd = $("investorPayDay");
  if (pd) pd.textContent = String(s ? s.payDay : 10);
}
function renderInvestorAlerts(){
  const el = $("investorAlerts"); if (!el) return;
  const today = localToday();
  const overdue = invState.dividends.filter(d => !d.paid && String(d.dueDate) < today);
  const expiring = invState.investors.filter(i => i.status === "ativo" && i.endDate && invDaysBetween(today, i.endDate) <= 90);
  const pending = invState.investors.filter(i => i.status === "aguardando_pix");
  if (!overdue.length && !expiring.length && !pending.length){ el.innerHTML = ""; return; }
  const items = pending.map(i => `<li>Pedido de investimento de ${esc(i.name)} (${moneyBR(i.amount)}) aguardando a confirmação do Pix — confirme o recebimento na lista abaixo para ativar.</li>`).join("")
    + overdue.map(d => `<li>Dividendo de ${moneyBR(d.amount)} de ${esc(d.name)} venceu em ${fmtDateBR(d.dueDate)} e ainda não foi pago.</li>`).join("")
    + expiring.map(i => {
      const days = invDaysBetween(today, i.endDate);
      return `<li>${days < 0
        ? `Prazo de ${esc(i.name)} venceu em ${fmtDateBR(i.endDate)}: renove por outro prazo ou devolva os ${moneyBR(i.amount)}.`
        : `Prazo de ${esc(i.name)} vence em ${fmtDateBR(i.endDate)} (${days} ${days === 1 ? "dia" : "dias"}): prepare a renovação ou a devolução dos ${moneyBR(i.amount)}.`}</li>`;
    }).join("");
  el.innerHTML = `<div class="inv-alert"><h3>⚠ Alertas</h3><ul>${items}</ul></div>`;
}
function investorStatusTag(inv){
  const today = localToday();
  if (inv.status === "encerrado") return { cls: "tag-fechado", label: "Encerrado" };
  if (inv.status === "aguardando_pix") return { cls: "tag-warn", label: "Aguardando Pix" };
  const days = inv.endDate ? invDaysBetween(today, inv.endDate) : null;
  if (days !== null && days < 0) return { cls: "tag-bad", label: `Prazo vencido há ${Math.abs(days)} ${Math.abs(days) === 1 ? "dia" : "dias"}` };
  if (days !== null && days <= 90) return { cls: "tag-warn", label: `Vence em ${days} ${days === 1 ? "dia" : "dias"}` };
  return { cls: "tag-ok", label: "Ativo" };
}
function renderInvestors(){
  const el = $("investorsList"); if (!el) return;
  const pending = invState.investors.filter(i => i.status === "aguardando_pix");
  const active = invState.investors.filter(i => i.status === "ativo");
  const closed = invState.investors.filter(i => i.status === "encerrado");
  if (!invState.investors.length){
    el.innerHTML = `<p class="muted">Nenhum investimento cadastrado ainda. O cliente pode se cadastrar sozinho na página pública (simulador + Pix) e você confirma o recebimento aqui, ou toque em “+ Novo investimento” depois do contrato assinado e do pagamento confirmado.</p>`;
    return;
  }
  el.innerHTML = (pending.length ? `<h4 style="margin:2px 0 8px">Aguardando confirmação do Pix</h4>` + pending.map(investorCardHtml).join("") : "")
    + (active.length ? active.map(investorCardHtml).join("") : "")
    + (closed.length ? `<h4 class="muted" style="margin-top:14px">Encerrados (capital devolvido)</h4>` + closed.map(investorCardHtml).join("") : "");
  wireInvestorCards(el);
}
function investorCardHtml(inv){
  const tag = investorStatusTag(inv);
  const wa = invWaLink(inv.phone, inv.name);
  const next = inv.nextDividend
    ? `<b>${moneyBR(inv.nextDividend.amount)}</b><small>até ${fmtDateBR(inv.nextDividend.dueDate)}</small>`
    : `<b>—</b><small>nenhum a pagar</small>`;
  let html = `<div class="inv-card">
    <div class="inv-card-head"><b>${esc(inv.name)}</b> <span class="tag ${tag.cls}">${tag.label}</span><br>
      <span class="muted small">WhatsApp ${fmtPhone(inv.phone)} · início ${fmtDateBR(inv.startDate)} · vencimento ${fmtDateBR(inv.endDate)}${inv.status === "encerrado" && inv.capitalReturnedOn ? ` · capital devolvido em ${fmtDateBR(inv.capitalReturnedOn)}` : ""}</span></div>
    <div class="inv-stats">
      <div class="inv-stat"><span>Investido</span><b>${moneyBR(inv.amount)}</b><small>${inv.cotas} ${inv.cotas === 1 ? "cota" : "cotas"}</small></div>
      <div class="inv-stat"><span>Faixa</span><b>${invTermLabel(inv.termYears)}</b><small>${inv.ratePercent}% ao ano</small></div>
      <div class="inv-stat"><span>Próximo dividendo</span>${next}</div>
      <div class="inv-stat"><span>Já recebeu</span><b>${moneyBR(inv.dividendsReceived)}</b><small>${inv.dividendsPaid} de ${inv.dividendsTotal} dividendos</small></div>
    </div>
    ${inv.pixKey ? `<div class="kv"><span>Chave Pix para pagar<br><span class="muted small">dividendos e capital, sempre para esta chave</span></span><span><b>${esc(inv.pixKey)}</b> <button class="btn btn-ghost" style="width:auto;padding:6px 12px" type="button" data-copy-pix="${esc(inv.phone)}">Copiar</button></span></div>` : ""}
    <div class="member-actions" style="margin-top:10px">
      ${wa ? `<a class="btn btn-ghost" href="${wa}" target="_blank" rel="noopener">WhatsApp</a>` : ""}
      ${inv.status === "aguardando_pix" ? `<button class="btn btn-gold" type="button" data-confirm-pix="${inv.phone}">Confirmar Pix recebido</button>` : ""}
      ${inv.status === "ativo" ? `<button class="btn btn-ghost" type="button" data-renew="${inv.phone}">Renovar</button>
      <button class="btn btn-ghost" type="button" data-return="${inv.phone}">Devolver capital</button>` : ""}
      <button class="btn btn-danger" type="button" data-delete="${inv.phone}">Apagar cadastro</button>
    </div>`;
  if (invState.confirmPixPhone === inv.phone && inv.status === "aguardando_pix"){
    html += `<div class="edit-panel"><p><b>Você já recebeu os ${moneyBR(inv.amount)} de ${esc(inv.name)} no Pix?</b> Confirmando, o investimento fica ativo: o ciclo começa hoje e os dividendos trimestrais são gerados na hora.</p>
      <div class="btn-row"><button class="btn btn-gold" type="button" data-confirm-pix-ok="${inv.phone}">Sim, recebi o Pix</button>
      <button class="btn btn-ghost" type="button" data-confirm-pix-cancel="${inv.phone}">Ainda não</button></div></div>`;
  }
  if (invState.renewPhone === inv.phone && inv.status === "ativo"){
    const rt = invState.renewTerm, rr = invRateFor(rt);
    html += `<div class="edit-panel"><p><b>Renovar por qual prazo?</b> O novo ciclo começa no vencimento atual (${fmtDateBR(inv.endDate)}), na faixa do novo prazo, e os dividendos do novo ciclo são gerados na hora.</p>
      <div class="btn-row term-picker" data-renew-picker="${inv.phone}">
        ${[1, 2, 5].map(t => `<button class="btn ${t === rt ? "btn-gold" : "btn-ghost"} term-btn" type="button" data-term="${t}">${invTermLabel(t)} · ${invRateFor(t)}% ao ano</button>`).join("")}
      </div>
      <p class="sub">Dividendo trimestral de <b>${moneyBR(invQuarterly(inv.amount, rr))}</b> · capital de volta em <b>${fmtDateBR(invAddYears(inv.endDate, rt))}</b>.</p>
      <div class="btn-row"><button class="btn btn-gold" type="button" data-renew-confirm="${inv.phone}">Confirmar renovação</button>
      <button class="btn btn-ghost" type="button" data-renew-cancel="${inv.phone}">Cancelar</button></div></div>`;
  }
  if (invState.returnPhone === inv.phone && inv.status === "ativo"){
    html += `<div class="edit-panel"><p><b>Você já devolveu os ${moneyBR(inv.amount)} de ${esc(inv.name)} no Pix?</b> Confirmando, o investimento é encerrado. O capital é pago direto ao investidor e não entra no caixa da barbearia.</p>
      ${inv.pixKey ? `<p class="kv"><span>Devolver na chave Pix dele</span><b>${esc(inv.pixKey)}</b></p>` : ""}
      <div class="btn-row"><button class="btn btn-gold" type="button" data-return-confirm="${inv.phone}">Sim, já devolvi o capital</button>
      <button class="btn btn-ghost" type="button" data-return-cancel="${inv.phone}">Ainda não</button></div></div>`;
  }
  if (invState.deletePhone === inv.phone){
    html += `<div class="edit-panel"><p style="color:var(--danger)"><b>Apagar o cadastro de investimento de ${esc(inv.name)} e todos os dividendos dele?</b> Isso é só para corrigir cadastro errado. Se algum dividendo já foi pago, o sistema recusa — o caminho é devolver o capital.</p>
      <div class="btn-row"><button class="btn btn-danger" type="button" data-delete-confirm="${inv.phone}">Apagar cadastro</button>
      <button class="btn btn-ghost" type="button" data-delete-cancel="${inv.phone}">Cancelar</button></div></div>`;
  }
  return html + `</div>`;
}
/* Copia a chave Pix cadastrada do investidor — é nela que o Alysson paga
   os dividendos e devolve o capital. */
function copyInvestorPixKey(btn, phone){
  const inv = invState.investors.find(i => String(i.phone) === String(phone));
  const key = inv && inv.pixKey ? inv.pixKey : "";
  if (!key) return;
  const done = () => { const old = btn.textContent; btn.textContent = "Chave copiada!"; setTimeout(() => { btn.textContent = old; }, 1500); };
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(key).then(done, () => { btn.textContent = key; });
  else btn.textContent = key;
}
function wireInvestorCards(el){
  el.querySelectorAll("button[data-copy-pix]").forEach(b => b.addEventListener("click", () => copyInvestorPixKey(b, b.dataset.copyPix)));
  el.querySelectorAll("button[data-confirm-pix]").forEach(b => b.addEventListener("click", () => {
    invState.confirmPixPhone = invState.confirmPixPhone === b.dataset.confirmPix ? null : b.dataset.confirmPix;
    renderInvestors();
  }));
  el.querySelectorAll("button[data-confirm-pix-ok]").forEach(b => b.addEventListener("click", async () => {
    const phone = b.dataset.confirmPixOk;
    b.disabled = true;
    try {
      const r = await api("confirmInvestorPayment", { token: state.staffToken, phone });
      invState.confirmPixPhone = null;
      $("investorNotice").textContent = r.alreadyConfirmed
        ? `O investimento de ${r.investor.name} já estava ativo — nada foi duplicado.`
        : `Investimento de ${r.investor.name} ativado: ciclo até ${fmtDateBR(r.investor.endDate)}, primeiro dividendo de ${moneyBR(r.investor.nextDividend ? r.investor.nextDividend.amount : 0)} em ${fmtDateBR(r.investor.nextDividend ? r.investor.nextDividend.dueDate : "")}.`;
      loadInvestor();
    } catch (e){ showApiError(e.message); b.disabled = false; }
  }));
  el.querySelectorAll("button[data-confirm-pix-cancel]").forEach(b => b.addEventListener("click", () => { invState.confirmPixPhone = null; renderInvestors(); }));
  el.querySelectorAll("button[data-renew]").forEach(b => b.addEventListener("click", () => {
    invState.renewPhone = invState.renewPhone === b.dataset.renew ? null : b.dataset.renew;
    invState.renewTerm = 2; renderInvestors();
  }));
  el.querySelectorAll("button[data-return]").forEach(b => b.addEventListener("click", () => {
    invState.returnPhone = invState.returnPhone === b.dataset.return ? null : b.dataset.return;
    renderInvestors();
  }));
  el.querySelectorAll("button[data-delete]").forEach(b => b.addEventListener("click", () => {
    invState.deletePhone = invState.deletePhone === b.dataset.delete ? null : b.dataset.delete;
    renderInvestors();
  }));
  el.querySelectorAll("[data-renew-picker] .term-btn").forEach(b => b.addEventListener("click", () => {
    invState.renewTerm = Number(b.dataset.term); renderInvestors();
  }));
  el.querySelectorAll("button[data-renew-confirm]").forEach(b => b.addEventListener("click", async () => {
    const phone = b.dataset.renewConfirm;
    b.disabled = true;
    try {
      const r = await api("renewInvestor", { token: state.staffToken, phone, termYears: invState.renewTerm });
      invState.renewPhone = null;
      $("investorNotice").textContent = `Investimento de ${r.investor.name} renovado: novo ciclo de ${invTermLabel(r.investor.termYears)} a ${r.investor.ratePercent}% ao ano, capital de volta em ${fmtDateBR(r.investor.endDate)}.`;
      loadInvestor();
    } catch (e){ showApiError(e.message); b.disabled = false; }
  }));
  el.querySelectorAll("button[data-renew-cancel]").forEach(b => b.addEventListener("click", () => { invState.renewPhone = null; renderInvestors(); }));
  el.querySelectorAll("button[data-return-confirm]").forEach(b => b.addEventListener("click", async () => {
    const phone = b.dataset.returnConfirm;
    b.disabled = true;
    try {
      const r = await api("returnCapital", { token: state.staffToken, phone });
      invState.returnPhone = null;
      $("investorNotice").textContent = r.alreadyReturned
        ? "O capital desse investidor já estava marcado como devolvido — nada foi duplicado."
        : `Capital de ${moneyBR(r.investor.amount)} de ${r.investor.name} marcado como devolvido e investimento encerrado.`;
      loadInvestor();
    } catch (e){ showApiError(e.message); b.disabled = false; }
  }));
  el.querySelectorAll("button[data-return-cancel]").forEach(b => b.addEventListener("click", () => { invState.returnPhone = null; renderInvestors(); }));
  el.querySelectorAll("button[data-delete-confirm]").forEach(b => b.addEventListener("click", async () => {
    const phone = b.dataset.deleteConfirm;
    b.disabled = true;
    try {
      await api("deleteInvestor", { token: state.staffToken, phone });
      invState.deletePhone = null;
      $("investorNotice").textContent = "Cadastro de investimento apagado, com os dividendos dele.";
      loadInvestor();
    } catch (e){ showApiError(e.message); b.disabled = false; }
  }));
  el.querySelectorAll("button[data-delete-cancel]").forEach(b => b.addEventListener("click", () => { invState.deletePhone = null; renderInvestors(); }));
}
function renderInvestorDividends(){
  const el = $("investorDividends"); if (!el) return;
  document.querySelectorAll("#investorDivFilters button").forEach(b => {
    b.classList.toggle("btn-gold", b.dataset.filter === invState.filter);
    b.classList.toggle("btn-ghost", b.dataset.filter !== invState.filter);
  });
  const visible = invState.dividends.filter(d =>
    invState.filter === "apagar" ? !d.paid : invState.filter === "pagos" ? d.paid : true);
  if (!visible.length){
    el.innerHTML = `<p class="muted">${invState.filter === "apagar" ? "Nenhum dividendo a pagar." : invState.filter === "pagos" ? "Nenhum dividendo pago ainda." : "Nenhum dividendo gerado ainda."}</p>`;
    return;
  }
  const groups = new Map();
  for (const d of visible){
    const g = groups.get(d.dueDate) || [];
    g.push(d); groups.set(d.dueDate, g);
  }
  const today = localToday();
  el.innerHTML = [...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([dueDate, rows]) => {
    const total = rows.reduce((s, d) => s + (Number(d.amount) || 0), 0);
    const unpaid = rows.filter(d => !d.paid).reduce((s, d) => s + (Number(d.amount) || 0), 0);
    const vencido = dueDate < today && unpaid > 0;
    return `<div class="card" style="margin-bottom:.75rem">
      <div class="kv"><span><b>Até ${fmtDateLongBR(dueDate)}</b>${vencido ? " · vencido" : ""}</span>
      <b>${unpaid > 0 ? `A pagar neste trimestre: ${moneyBR(unpaid)}` : `Total do trimestre: ${moneyBR(total)} · tudo pago ✓`}</b></div>
      ${rows.map(d => {
        const inv = invState.investors.find(i => String(i.phone) === String(d.phone));
        const key = inv && inv.pixKey ? inv.pixKey : "";
        const payLine = !d.paid && key ? `<br>Pagar na chave: <b>${esc(key)}</b> <button class="btn btn-ghost" style="width:auto;padding:4px 10px" type="button" data-copy-pix="${esc(d.phone)}">Copiar chave</button>` : "";
        return `<div class="kv"><span><b>${esc(d.name)}</b> · ${fmtPhone(d.phone)}<br><span class="muted small">${moneyBR(d.amount)}${d.paid ? ` · pago${d.paidOn ? ` em ${fmtDateBR(d.paidOn)}` : ""} ✓` : vencido ? " · vencido, a pagar" : " · a pagar"}${payLine}</span></span>
        ${d.paid
          ? `<button class="btn btn-ghost" style="width:auto;padding:6px 12px" type="button" data-undo="${d.id}">Desfazer</button>`
          : `<button class="btn btn-gold" style="width:auto;padding:6px 12px" type="button" data-pay="${d.id}">Marcar pago no Pix</button>`}</div>`;
      }).join("")}
    </div>`;
  }).join("");
  el.querySelectorAll("button[data-copy-pix]").forEach(b => b.addEventListener("click", () => copyInvestorPixKey(b, b.dataset.copyPix)));
  el.querySelectorAll("button[data-pay]").forEach(b => b.addEventListener("click", async () => {
    if (!b.dataset.armed){ b.dataset.armed = "1"; b.textContent = "Já fez o Pix? Toque de novo para confirmar"; return; }
    b.disabled = true;
    try {
      const r = await api("markDividendPaid", { token: state.staffToken, id: b.dataset.pay, paid: true });
      $("investorNotice").textContent = r.alreadyPaid
        ? "Esse dividendo já estava marcado como pago — nada foi duplicado."
        : "Dividendo marcado como pago no Pix.";
      loadInvestor();
    } catch (e){ showApiError(e.message); b.disabled = false; }
  }));
  el.querySelectorAll("button[data-undo]").forEach(b => b.addEventListener("click", async () => {
    if (!b.dataset.armed){ b.dataset.armed = "1"; b.textContent = "Toque de novo para desfazer"; return; }
    b.disabled = true;
    try {
      await api("markDividendPaid", { token: state.staffToken, id: b.dataset.undo, paid: false });
      $("investorNotice").textContent = "Pagamento do dividendo desfeito: voltou para “a pagar”.";
      loadInvestor();
    } catch (e){ showApiError(e.message); b.disabled = false; }
  }));
}
function renderInvestorSettings(){
  const s = invState.settings; if (!s) return;
  const minEl = $("invSetMin"), capEl = $("invSetCap"), dayEl = $("invSetDay");
  if (minEl && document.activeElement !== minEl) minEl.value = s.minAmount;
  if (capEl && document.activeElement !== capEl) capEl.value = s.capTotal > 0 ? s.capTotal : "";
  if (dayEl && document.activeElement !== dayEl) dayEl.value = s.payDay;
  updateInvestorCreatePreview();
}
/* ---------- cadastro de investimento (só o administrador) ---------- */
function updateInvestorCreatePreview(){
  const hint = $("invAmountHint"), prev = $("invPreview");
  if (!hint || !prev) return;
  const amount = Number(String($("invAmount").value).replace(",", "."));
  const min = invState.settings ? invState.settings.minAmount : 500;
  const payDay = invState.settings ? invState.settings.payDay : 10;
  const cotas = Number.isFinite(amount) && amount > 0 ? Math.round(amount / 100) : 0;
  hint.textContent = `Múltiplo de R$ 100 · mínimo de R$ ${min}${cotas > 0 ? ` · ${cotas} ${cotas === 1 ? "cota" : "cotas"}` : ""}`;
  const start = $("invStart").value || localToday();
  const rate = invRateFor(invState.term);
  prev.innerHTML = `Dividendo trimestral: <b>${moneyBR(invQuarterly(amount || 0, rate))}</b> · 4 vezes por ano, até o dia ${payDay} de março, junho, setembro e dezembro (primeiro dividendo cheio na próxima data após o início).<br>
    Capital de volta em <b>${fmtDateBR(invAddYears(start, invState.term))}</b>, no fim do prazo de ${invTermLabel(invState.term)}.`;
}
$("btnInvestorNew").addEventListener("click", () => {
  const panel = $("investorCreate");
  const opening = panel.classList.contains("hidden");
  panel.classList.toggle("hidden");
  $("btnInvestorNew").textContent = opening ? "Fechar cadastro" : "+ Novo investimento";
  if (opening){
    if (!$("invStart").value) $("invStart").value = localToday();
    $("invCreateError").textContent = "";
    updateInvestorCreatePreview();
    panel.scrollIntoView({ behavior: "smooth", block: "start" });
  }
});
$("btnInvestorCreateCancel").addEventListener("click", () => {
  $("investorCreate").classList.add("hidden");
  $("btnInvestorNew").textContent = "+ Novo investimento";
});
document.querySelectorAll("#invTermPicker .term-btn").forEach(b => b.addEventListener("click", () => {
  invState.term = Number(b.dataset.term);
  document.querySelectorAll("#invTermPicker .term-btn").forEach(x => {
    x.classList.toggle("btn-gold", Number(x.dataset.term) === invState.term);
    x.classList.toggle("btn-ghost", Number(x.dataset.term) !== invState.term);
  });
  updateInvestorCreatePreview();
}));
["invAmount", "invStart"].forEach(id => $(id).addEventListener("input", updateInvestorCreatePreview));
$("invCpf").addEventListener("input", e => {
  let d = onlyDigits(e.target.value).slice(0, 11);
  if (d.length > 9) d = d.replace(/(\d{3})(\d{3})(\d{3})(\d{0,2})/, "$1.$2.$3-$4");
  else if (d.length > 6) d = d.replace(/(\d{3})(\d{3})(\d{0,3})/, "$1.$2.$3");
  else if (d.length > 3) d = d.replace(/(\d{3})(\d{0,3})/, "$1.$2");
  e.target.value = d;
});
$("btnInvestorCreate").addEventListener("click", async () => {
  const errEl = $("invCreateError");
  const name = $("invName").value.trim();
  const phone = onlyDigits($("invPhone").value);
  const cpf = onlyDigits($("invCpf").value);
  const pixKey = $("invPixKey").value.trim();
  const amount = Number(String($("invAmount").value).replace(",", "."));
  const start = $("invStart").value;
  const min = invState.settings ? invState.settings.minAmount : 500;
  if (!name){ errEl.textContent = "Informe o nome do investidor."; return; }
  if (phone.length < 10){ errEl.textContent = "Informe o WhatsApp do investidor, com DDD."; return; }
  if (!Number.isFinite(amount) || amount <= 0 || amount % 100 !== 0){ errEl.textContent = "O valor precisa ser múltiplo de R$ 100 (1 cota = R$ 100): ex. 500, 1000, 5000."; return; }
  if (amount < min){ errEl.textContent = `O investimento mínimo é ${moneyBR(min)} (${min / 100} cotas).`; return; }
  if (cpf.length !== 11){ errEl.textContent = "CPF obrigatório: informe os 11 dígitos do investidor."; return; }
  if (pixKey.length < 5){ errEl.textContent = "Informe a chave Pix do investidor (CPF, CNPJ, e-mail, telefone ou chave aleatória)."; return; }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start)){ errEl.textContent = "Informe a data de início do investimento."; return; }
  errEl.textContent = "";
  const btn = $("btnInvestorCreate");
  btn.disabled = true; btn.textContent = "Cadastrando…";
  try {
    const r = await api("createInvestor", { token: state.staffToken, phone, name, cpf, pixKey, amount, termYears: invState.term, startDate: start });
    $("investorCreate").classList.add("hidden");
    $("btnInvestorNew").textContent = "+ Novo investimento";
    $("invName").value = ""; $("invPhone").value = ""; $("invCpf").value = ""; $("invPixKey").value = ""; $("invAmount").value = "500";
    $("investorNotice").textContent = `Investimento de ${r.investor.name} cadastrado: ${moneyBR(r.investor.amount)} (${r.investor.cotas} cotas), ${invTermLabel(r.investor.termYears)} a ${r.investor.ratePercent}% ao ano, capital de volta em ${fmtDateBR(r.investor.endDate)}. Os dividendos trimestrais já estão gerados abaixo.`;
    loadInvestor();
  } catch (e){ errEl.textContent = "Erro: " + e.message; }
  btn.disabled = false; btn.textContent = "Cadastrar investimento";
});
document.querySelectorAll("#investorDivFilters button").forEach(b => b.addEventListener("click", () => {
  invState.filter = b.dataset.filter;
  renderInvestorDividends();
}));
$("btnInvestorSettings").addEventListener("click", async () => {
  const msg = $("investorMsg");
  const min = Number(String($("invSetMin").value).replace(",", "."));
  const capRaw = String($("invSetCap").value || "").trim();
  const cap = capRaw === "" ? 0 : Number(capRaw.replace(",", "."));
  const day = Number($("invSetDay").value);
  if (!Number.isFinite(min) || min < 100 || min % 100 !== 0){ msg.textContent = "O valor mínimo precisa ser múltiplo de R$ 100, a partir de R$ 100."; return; }
  if (!Number.isFinite(cap) || cap < 0){ msg.textContent = "O teto não pode ser negativo. Deixe vazio ou 0 para sem teto."; return; }
  if (!Number.isInteger(day) || day < 1 || day > 28){ msg.textContent = "O dia do pagamento precisa ser de 1 a 28."; return; }
  msg.textContent = "Salvando…";
  try {
    const r = await api("updateInvestorSettings", { token: state.staffToken, minAmount: min, capTotal: cap, payDay: day });
    msg.textContent = `Configurações do Sócio Investidor salvas: mínimo de ${moneyBR(r.minAmount)}, ${r.capTotal > 0 ? `teto de ${moneyBR(r.capTotal)}` : "sem teto total"}, dividendos até o dia ${r.payDay} de março, junho, setembro e dezembro.`;
    loadInvestor();
  } catch (e){ msg.textContent = "Erro: " + e.message; }
});

/* ---------- início ---------- */
(function init(){
  if (state.staffToken){ $("pinCard").classList.add("hidden"); $("staffArea").classList.remove("hidden"); loadStaff(); }
})();

// ===== Navegação por abas (pedido do Alysson, 25/12/2026): ícones em cima, toca e abre =====
(function tabs(){
  var groups = {
    agenda: ["agendaCard", "newBookingCard", "upcomingCard"],
    socios: ["membersCard", "couponsCard"],
    caixa: ["caixaCard"],
    investidor: ["investorCard"],
    ajustes: ["settingsCard"]
  };
  var all = ["agendaCard", "newBookingCard", "upcomingCard", "membersCard", "couponsCard", "caixaCard", "investorCard", "settingsCard"];
  function show(name){
    all.forEach(function(id){ var el = document.getElementById(id); if (el) el.classList.add("tabhidden"); });
    (groups[name] || []).forEach(function(id){ var el = document.getElementById(id); if (el) el.classList.remove("tabhidden"); });
    var btns = document.querySelectorAll("#tabBar button");
    btns.forEach(function(b){ b.classList.toggle("active", b.getAttribute("data-tab") === name); });
    if (name === "caixa" && typeof refreshCaixa === "function") { refreshCaixa(); }
    var bar = document.getElementById("tabBar");
    if (bar) bar.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  var bar = document.getElementById("tabBar");
  if (bar) bar.addEventListener("click", function(e){ var b = e.target.closest("button[data-tab]"); if (b) show(b.getAttribute("data-tab")); });
  show("agenda");
})();
