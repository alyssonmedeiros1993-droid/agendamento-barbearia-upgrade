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
const METHOD_LABEL = { pix: "Pix", dinheiro: "Dinheiro", cartao: "Cartão", outro: "Outro" };
const METHOD_IDS = ["pix", "dinheiro", "cartao", "outro"];

const state = {
  staffToken: sessionStorage.getItem("upgrade_staff_token") || "",
  staffDate: localToday(),
  caixaDate: localToday(),
  caixaMonth: localToday().slice(0, 7),
  membersFilter: "todos",
  editingMemberPhone: "",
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
function fmtPhone(d){ d = onlyDigits(d); if (d.length === 11) return `(${d.slice(0,2)}) ${d.slice(2,7)}-${d.slice(7)}`; return d; }
function addMinutes(hhmm, min){
  const [h, m] = hhmm.split(":").map(Number);
  const t = h * 60 + m + min;
  return String(Math.floor(t / 60)).padStart(2, "0") + ":" + String(t % 60).padStart(2, "0");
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
$("btnCopyPix").addEventListener("click", () => {
  navigator.clipboard?.writeText(CONFIG.PIX_KEY).then(() => alert("Chave Pix copiada: " + CONFIG.PIX_KEY));
});

/* ---------- agenda do dia ---------- */
function setStaffDate(d){ state.staffDate = d; $("staffDate").value = d; loadStaff(); }
$("btnToday").addEventListener("click", () => setStaffDate(localToday()));
$("btnPrevDay").addEventListener("click", () => setStaffDate(addDaysStr(state.staffDate, -1)));
$("btnNextDay").addEventListener("click", () => setStaffDate(addDaysStr(state.staffDate, 1)));
$("staffDate").addEventListener("change", e => setStaffDate(e.target.value));
$("btnBlock").addEventListener("click", async () => {
  const start = $("blockStart").value.trim(), end = $("blockEnd").value.trim(), reason = $("blockReason").value.trim();
  if (!start || !end || !reason){ alert("Informe início, fim e o motivo do bloqueio."); return; }
  try { await api("createBlock", { token: state.staffToken, date: state.staffDate, start, end, reason }); loadStaff(); }
  catch (e){ showApiError(e.message); }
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
    document.querySelectorAll("input[name=nbService]:checked").forEach(x => { x.checked = false; });
    setStaffDate(date);
  } catch (e){ showApiError(e.message); msg.textContent = ""; }
});
async function loadStaff(){
  if (!state.staffToken) return;
  $("staffDate").value = state.staffDate;
  if ($("nbDate") && !$("nbDate").value) $("nbDate").value = state.staffDate;
  const d = new Date(state.staffDate + "T12:00:00");
  $("staffDateTitle").textContent = `${["domingo","segunda","terça","quarta","quinta","sexta","sábado"][d.getDay()]}, ${d.getDate()}/${d.getMonth()+1}/${d.getFullYear()}`;
  clearApiError();
  $("staffSummary").innerHTML = `<p class="muted">Carregando agenda…</p>`;
  $("timeline").innerHTML = `<p class="muted">Carregando agenda…</p>`;
  $("reminders").innerHTML = "";
  const today = localToday();
  // UMA só busca de agendamentos (28 dias ao redor do dia exibido) e a
  // agenda do dia e a lista de próximos filtram ESSES mesmos dados.
  // Antes eram duas buscas separadas e elas divergiam: a do dia não
  // mostrava o que a de próximos mostrava.
  const from = addDaysStr(state.staffDate < today ? state.staffDate : today, -1);
  const to = addDaysStr(state.staffDate > today ? state.staffDate : today, 14);
  const [apptsR, blocksR, membersR] = await Promise.all([
    apiWithRetry("listAppointments", { token: state.staffToken, from: from, to: to }),
    apiWithRetry("listBlocks", { token: state.staffToken, from: from, to: to }),
    apiWithRetry("listMembers", { token: state.staffToken }),
  ]);
  if (apptsR.ok){
    const all = apptsR.data.appointments || [];
    const day = all.filter(a => a.date === state.staffDate && a.status !== "cancelado");
    const dayBlocks = blocksR.ok ? (blocksR.data.blocks || []).filter(b => b.date === state.staffDate) : [];
    sheetDayAppts = day; sheetDayBlocks = dayBlocks;
    renderDaySheet(day, dayBlocks);
    $("staffSummary").innerHTML = `<div class="kv"><span>Agendamentos no dia</span><b>${day.length}</b></div>
      <div class="kv"><span>Recebido no dia</span><b>${money(day.filter(a => a.paid).reduce((s, a) => s + a.total, 0))}</b></div>`;
    renderUpcoming(all);
  } else {
    $("staffSummary").innerHTML = "";
    $("timeline").innerHTML = "";
    showApiError("Não consegui carregar a agenda agora. Toque em Hoje para tentar de novo.");
    renderUpcoming(null);
  }
  if (membersR.ok) renderMembers(membersR.data.members || []);
  else { const ml = $("membersList"); if (ml) ml.innerHTML = `<p class="muted">Não consegui carregar os sócios agora.</p>`; }
  refreshCaixa();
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
  ml.querySelectorAll("button[data-wa]").forEach(b => b.addEventListener("click", () => window.open(`https://wa.me/${onlyDigits(b.dataset.wa)}`, "_blank")));
}
document.querySelectorAll("#memberFilters button").forEach(b => b.addEventListener("click", () => {
  state.membersFilter = b.dataset.filter;
  renderMembers(membersCache);
}));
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
  const name = $("nbName"); if (name) name.focus({ preventScroll: true });
}
$("btnAgendarCliente").addEventListener("click", () => {
  const t = firstFreeSheetTime(sheetDayAppts, sheetDayBlocks);
  if (!t){ alert("Não há horário livre neste dia: a folha está toda ocupada ou os horários já passaram. Escolha outro dia."); return; }
  openNewBookingAt(t);
});
/* Detalhes da faixa tocada: painel sobre a folha, com as ações
   (as mesmas de antes: Receber, Concluir, Cancelar, WhatsApp). */
let sheetDetailEl = null;
function closeApptDetail(){ if (sheetDetailEl){ sheetDetailEl.remove(); sheetDetailEl = null; } }
function openApptDetail(a){
  closeApptDetail();
  const end = addMinutes(a.time, a.minutes || 30);
  const el = document.createElement("div");
  el.className = "sheet-detail-backdrop";
  el.innerHTML = `<div class="sheet-detail" role="dialog" aria-modal="true" aria-label="Detalhes do agendamento de ${a.name}">
    <div class="sheet-detail-head"><h3>${a.time}–${end} · ${a.services.map(s => SERVICE_LABEL[s] || s).join(" + ")}</h3>
    <button type="button" class="sheet-detail-close" aria-label="Fechar detalhes">✕</button></div>
    <p><b>${a.name}</b> · ${fmtPhone(a.phone)}</p>
    <p>${money(a.total)} · ${a.paid ? "pago ✓" : "pagamento pendente"} · ${a.status === "concluido" ? "concluído" : a.status === "faltou" ? "faltou" : "agendado"}</p>
    <div class="actions">
      <button data-act="paid" type="button">${a.paid ? "Desfazer recebido" : "Receber (Pix/dinheiro/cartão)"}</button>
      <button data-act="done" type="button">Concluir</button>
      <button data-act="cancel" type="button">Cancelar</button>
      <button data-act="wa" type="button">WhatsApp</button>
    </div></div>`;
  el.addEventListener("click", (e) => { if (e.target === el) closeApptDetail(); });
  el.querySelector(".sheet-detail-close").addEventListener("click", closeApptDetail);
  el.querySelectorAll("button[data-act]").forEach(btn => btn.addEventListener("click", async () => {
    try {
      if (btn.dataset.act === "wa"){ window.open(`https://wa.me/${onlyDigits(a.phone)}`, "_blank"); return; }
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
              loadStaff();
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
      loadStaff();
    } catch (e){ showApiError(e.message); }
  }));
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
    free.setAttribute("aria-label", `Horário livre às ${minToTime(slot)}: agendar um cliente ali`);
    free.addEventListener("click", () => openNewBookingAt(minToTime(slot)));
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
      if (div.dataset.armed){ try { await api("deleteBlock", { token: state.staffToken, id: b.id }); loadStaff(); } catch (e){ showApiError(e.message); } }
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
  rem.innerHTML = due.length ? due.map(a => `<div class="kv"><span>${a.time} · ${a.name} — ${a.services.map(s => SERVICE_LABEL[s] || s).join(" + ")} · lembrete ${a.reminderMinutes} min antes</span><button class="btn btn-ghost" style="width:auto;padding:6px 12px" type="button" onclick="window.open('https://wa.me/${onlyDigits(a.phone)}?text=${encodeURIComponent(reminderText(a))}','_blank')">Enviar no WhatsApp</button></div>`).join("") : `<p class="muted">Nenhum lembrete para hoje.</p>`;
}

/* ---------- início ---------- */
(function init(){
  if (state.staffToken){ $("pinCard").classList.add("hidden"); $("staffArea").classList.remove("hidden"); loadStaff(); }
})();
