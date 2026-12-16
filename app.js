/* ============================================================================
   Barbearia Upgrade — Agendamento externo (GitHub Pages + Google Apps Script)
   ----------------------------------------------------------------------------
   PASSO ÚNICO DE CONFIGURAÇÃO: cole a URL do Web App do Apps Script em
   CONFIG.API_URL (ver SETUP.md). Sem ela, a página NÃO finge agendar:
   mostra o aviso "Agendamento ainda não ligado" e bloqueia a confirmação.
   Nenhum agendamento é salvo em localStorage — tudo vai para a planilha
   (Google Sheet) pelo backend. O PIN do barbeiro é conferido no servidor.
   ========================================================================== */
const CONFIG = {
  // EX.: "https://script.google.com/macros/s/AKfyc.../exec"
  // Web App implantado 16/12/2026 15:47 (conta alyssonmedeiros1993@gmail.com)
  API_URL: "https://script.google.com/macros/s/AKfycbxOBlr7xpV_DH0aZ9GfFfTQo_-xpOBZb1LnbboC2NbF_3dmbtunW37H_FwX3p-1u4bq_A/exec",
  WHATSAPP: "5584996417118",
  PIX_KEY: "62.000.184/0001-47",
  OPEN_HOUR: 9, CLOSE_HOUR: 21, SLOT_MIN: 30,
  DAYS_AHEAD: 14,
};

/* ---------- preços e regras (iguais aos da Agenda da Barbearia) ---------- */
const PRICES = {
  avulso:     { corte: 50, barba: 50, combo: 100, sobrancelha: 20, progressiva: 80 },
  socioSegTer:{ corte: 30, barba: 30, combo: 50,  sobrancelha: 10, progressiva: 80 },
  socioQuaDom:{ corte: 40, barba: 40, combo: 70,  sobrancelha: 10, progressiva: 80 },
};
const DURATIONS = { corte: 30, barba: 30, combo: 60, sobrancelha: 30, progressiva: 30 };
const SERVICE_LABEL = {
  corte: "Corte", barba: "Barba", combo: "Combo corte + barba",
  sobrancelha: "Sobrancelha", progressiva: "Progressiva",
};
const FEE = 199, EARLY_RENEWAL = 159; // R$ 199/ano; renovação antecipada 20% off

function isSegTer(dateStr){ const d = new Date(dateStr + "T12:00:00"); const w = d.getDay(); return w === 1 || w === 2; }
function priceTable(isMember, dateStr){
  if (!isMember) return PRICES.avulso;
  return isSegTer(dateStr) ? PRICES.socioSegTer : PRICES.socioQuaDom;
}
/* Corte + barba na mesma comanda vira combo automaticamente. Nunca soma 30+30. */
function normalizeServices(selected){
  const s = new Set(selected);
  if (s.has("corte") && s.has("barba")) { s.delete("corte"); s.delete("barba"); s.add("combo"); }
  return [...s];
}
function priceComanda(services, isMember, dateStr){
  const table = priceTable(isMember, dateStr);
  const norm = normalizeServices(services);
  let total = 0, full = 0, minutes = 0;
  for (const s of norm){
    total += table[s]; full += PRICES.avulso[s]; minutes += DURATIONS[s];
  }
  return { services: norm, total, full, saving: full - total, minutes };
}
function money(v){ return "R$ " + v.toFixed(0); }
function onlyDigits(v){ return (v || "").replace(/\D/g, ""); }
function fmtPhone(d){ d = onlyDigits(d); if (d.length === 11) return `(${d.slice(0,2)}) ${d.slice(2,7)}-${d.slice(7)}`; return d; }
function addMinutes(hhmm, min){
  const [h, m] = hhmm.split(":").map(Number);
  const t = h * 60 + m + min;
  return String(Math.floor(t / 60)).padStart(2, "0") + ":" + String(t % 60).padStart(2, "0");
}
function overlaps(aStart, aMin, bStart, bMin){
  const toMin = s => { const [h, m] = s.split(":").map(Number); return h * 60 + m; };
  return toMin(aStart) < toMin(bStart) + bMin && toMin(bStart) < toMin(aStart) + aMin;
}
/* Exporta as regras para testes (node) sem tocar na página. */
if (typeof module !== "undefined") module.exports = { priceComanda, normalizeServices, overlaps, isSegTer, PRICES };

/* ---------- estado ---------- */
const state = {
  phone: "", name: "", isMember: false, memberSince: null,
  services: new Set(), date: "", time: "", reminderMin: 30,
  availability: [], staffToken: sessionStorage.getItem("upgrade_staff_token") || "",
  staffDate: new Date().toISOString().slice(0, 10),
};
const $ = id => document.getElementById(id);
const apiConfigured = () => !!CONFIG.API_URL;

/* ---------- chamadas ao backend (Apps Script) ---------- */
async function api(action, payload = {}){
  if (!apiConfigured()) throw new Error("API não configurada");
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
  const el = $("apiError"); el.textContent = "Erro: " + msg + " Tente de novo. Se continuar, fale com a barbearia no WhatsApp (84) 99641-7118."; el.classList.remove("hidden");
}
function clearApiError(){ $("apiError").classList.add("hidden"); }

/* ---------- navegação ---------- */
function showView(name){
  clearApiError();
  for (const v of ["book", "mine", "socio", "barber", "success"]) $(`view-${v}`).classList.toggle("hidden", v !== name);
  document.querySelectorAll("#mainNav button").forEach(b => b.classList.toggle("active", b.dataset.view === name));
  $("bottombar").style.display = (name === "book") ? "" : "none";
  window.scrollTo({ top: 0 });
}
document.querySelectorAll("#mainNav button").forEach(b => b.addEventListener("click", () => showView(b.dataset.view)));
$("bottomSocio").addEventListener("click", e => { e.preventDefault(); showView("socio"); });

/* ---------- identificação do cliente ---------- */
$("btnIdentify").addEventListener("click", async () => {
  clearApiError();
  const phone = onlyDigits($("phone").value);
  if (phone.length < 10 || phone.length > 11){ alert("Digite seu WhatsApp com DDD, só números. Ex.: 84999647118"); return; }
  state.phone = phone;
  if (!apiConfigured()){ $("noApi").classList.remove("hidden"); return; }
  $("btnIdentify").disabled = true; $("btnIdentify").textContent = "Identificando…";
  try {
    const r = await api("identifyClient", { phone });
    $("identifyBox").classList.remove("hidden");
    if (r.clients && r.clients.length){
      const c = r.clients[0];
      state.name = c.name; state.isMember = !!c.isMember; state.memberSince = c.memberSince || null;
      $("identifyResult").innerHTML = `<div class="alert ok">Agendando como <b>${c.name}</b>${c.isMember ? " 👑 Sócio Upgrade — preço de sócio aplicado automaticamente" : ""}.</div>`;
      $("newNameBox").classList.add("hidden");
    } else {
      state.name = ""; state.isMember = false;
      $("identifyResult").innerHTML = `<div class="alert warn">Número novo por aqui. Digite seu nome abaixo para criar seu cadastro — é uma vez só.</div>`;
      $("newNameBox").classList.remove("hidden");
    }
    $("bookingCard").classList.remove("hidden");
    renderServices(); renderDays(); renderSummary();
  } catch (e){ showApiError(e.message); }
  $("btnIdentify").disabled = false; $("btnIdentify").textContent = "Identificar";
});
$("socioCpf").addEventListener("input", e => {
  let d = onlyDigits(e.target.value).slice(0, 11);
  if (d.length > 9) d = d.replace(/(\d{3})(\d{3})(\d{3})(\d{0,2})/, "$1.$2.$3-$4");
  else if (d.length > 6) d = d.replace(/(\d{3})(\d{3})(\d{0,3})/, "$1.$2.$3");
  else if (d.length > 3) d = d.replace(/(\d{3})(\d{0,3})/, "$1.$2");
  e.target.value = d;
});

/* ---------- serviços / dias / horários ---------- */
function renderServices(){
  const box = $("services"); box.innerHTML = "";
  const table = priceTable(state.isMember, state.date || new Date().toISOString().slice(0, 10));
  for (const key of ["corte", "barba", "combo", "sobrancelha", "progressiva"]){
    const row = document.createElement("div");
    row.className = "svc" + (state.services.has(key) ? " on" : "");
    const extra = key === "progressiva" ? " · 30 min · sem desconto de sócio" : key === "combo" ? " · 1h" : " · 30 min";
    row.innerHTML = `<div><b>${SERVICE_LABEL[key]}</b><span>${DURATIONS[key]} min${extra.replace(/^ · \d+ min/, "")}</span></div>
      <div class="price">${state.isMember && table[key] !== PRICES.avulso[key] ? `<span class="strike">avulso ${money(PRICES.avulso[key])}</span>` : ""}
      <b>sócio ${money(table[key])}</b>${!state.isMember ? `<span class="strike">${money(PRICES.avulso[key])}</span>` : ""}</div>
      <button type="button">${state.services.has(key) ? "✓ Escolhido" : "Escolher"}</button>`;
    row.querySelector("button").addEventListener("click", () => {
      if (key === "combo"){ state.services.delete("corte"); state.services.delete("barba"); }
      if (key === "corte" || key === "barba"){ state.services.delete("combo"); }
      state.services.has(key) ? state.services.delete(key) : state.services.add(key);
      renderServices(); renderSlots(); renderSummary();
    });
    box.appendChild(row);
  }
  const norm = normalizeServices([...state.services]);
  const note = $("comboNote");
  if (state.services.has("corte") && state.services.has("barba")){
    note.classList.remove("hidden");
    note.textContent = `Combo aplicado: corte + barba na mesma comanda vira combo — ${money(table.combo)} (${isSegTer(state.date || new Date().toISOString().slice(0,10)) && state.isMember ? "seg–ter, sócio" : state.isMember ? "qua–dom, sócio" : "avulso"}), nunca R$ 30 + R$ 30.`;
  } else note.classList.add("hidden");
  $("whoLine").textContent = state.name ? `Agendando como ${state.name}${state.isMember ? " — Sócio Upgrade 👑" : ""}.` : "";
}
function renderDays(){
  const box = $("days"); box.innerHTML = "";
  const today = new Date();
  for (let i = 0; i < CONFIG.DAYS_AHEAD; i++){
    const d = new Date(today); d.setDate(today.getDate() + i);
    const iso = d.toISOString().slice(0, 10);
    const b = document.createElement("button"); b.type = "button";
    b.className = state.date === iso ? "active" : "";
    b.innerHTML = `<b>${d.getDate()}</b><span>${["dom","seg","ter","qua","qui","sex","sáb"][d.getDay()]} · ${["jan","fev","mar","abr","mai","jun","jul","ago","set","out","nov","dez"][d.getMonth()]}</span>`;
    b.addEventListener("click", async () => { state.date = iso; state.time = ""; renderDays(); renderServices(); await loadAvailability(); renderSlots(); renderSummary(); });
    box.appendChild(b);
  }
  if (!state.date){ state.date = today.toISOString().slice(0, 10); }
}
async function loadAvailability(){
  if (!apiConfigured() || !state.date) return;
  try {
    const r = await api("listAvailability", { from: state.date, to: state.date });
    state.availability = r.occupied || [];
  } catch (e){ showApiError(e.message); }
}
function renderSlots(){
  const box = $("slots"); box.innerHTML = "";
  const now = new Date();
  const isToday = state.date === now.toISOString().slice(0, 10);
  const pricing = priceComanda([...state.services], state.isMember, state.date);
  for (let h = CONFIG.OPEN_HOUR; h <= 20; h++) for (const m of [0, 30]){
    const t = `${String(h).padStart(2,"0")}:${String(m).padStart(2,"0")}`;
    if (h === 20 && m === 30 && pricing.minutes > 30) continue; // combo (1h) não cabe às 20h30
    const btn = document.createElement("button"); btn.type = "button"; btn.textContent = t;
    const past = isToday && (h * 60 + m) <= now.getHours() * 60 + now.getMinutes();
    const busy = state.availability.some(o => overlaps(t, pricing.minutes || 30, o.time, o.minutes || 30));
    btn.disabled = past || busy;
    btn.className = state.time === t ? "active" : "";
    btn.addEventListener("click", () => { state.time = t; renderSlots(); renderSummary(); });
    box.appendChild(btn);
  }
}
function renderSummary(){
  const p = priceComanda([...state.services], state.isMember, state.date);
  const el = $("summary");
  if (!state.services.size){ el.innerHTML = `<div class="row"><span>Escolha ao menos um serviço.</span></div>`; return; }
  const d = state.date ? new Date(state.date + "T12:00:00") : null;
  const dateTxt = d ? `${d.getDate()}/${d.getMonth()+1}/${d.getFullYear()}` : "—";
  el.innerHTML = `
    <div class="row"><span>Serviços</span><span>${p.services.map(s => SERVICE_LABEL[s]).join(" + ")}</span></div>
    <div class="row"><span>Dia / horário</span><span>${dateTxt} ${state.time ? "às " + state.time + "–" + addMinutes(state.time, p.minutes) : "— escolha o horário"}</span></div>
    <div class="row"><span>Duração</span><span>${p.minutes} min</span></div>
    ${p.saving > 0 ? `<div class="row"><span>Preço cheio</span><span class="strike">${money(p.full)}</span></div>` : ""}
    <div class="row total"><span>Total</span><span>${money(p.total)}${p.saving > 0 ? ` <span class="save">você economiza ${money(p.saving)}</span>` : ""}</span></div>
    ${state.isMember ? `<div class="row"><span></span><span>Como sócio, esta visita sairia por ${money(p.total)} — você economizaria ${money(p.saving)}.</span></div>` : ""}`;
}

/* ---------- confirmar agendamento (DIRETO, sem WhatsApp) ---------- */
async function confirmBooking(){
  clearApiError();
  if (!apiConfigured()){ $("noApi").classList.remove("hidden"); window.scrollTo({ top: 0 }); return; }
  if (!state.phone){ alert("Identifique-se com seu WhatsApp primeiro."); return; }
  if (!state.name){ state.name = $("clientName").value.trim(); }
  if (!state.name){ alert("Digite seu nome para criar o cadastro."); return; }
  if (!state.services.size){ alert("Escolha ao menos um serviço."); return; }
  if (!state.date || !state.time){ alert("Escolha o dia e o horário."); return; }
  const p = priceComanda([...state.services], state.isMember, state.date);
  const btn = $("btnConfirm"); btn.disabled = true; btn.textContent = "Reservando…";
  try {
    const r = await api("createAppointment", {
      phone: state.phone, name: state.name, services: p.services,
      date: state.date, time: state.time, reminderMinutes: state.reminderMin || null,
    });
    if (r.conflict){ alert("Esse horário acabou de ser ocupado. Escolha outro horário."); await loadAvailability(); renderSlots(); return; }
    $("successText").textContent = `${state.name}, seu ${p.services.map(s => SERVICE_LABEL[s]).join(" + ")} está marcado para ${state.date.split("-").reverse().join("/")} às ${state.time} (${p.minutes} min) — total ${money(r.total ?? p.total)}.`;
    showView("success");
  } catch (e){ showApiError(e.message); }
  btn.disabled = false; btn.textContent = "Confirmar agendamento";
}
$("btnConfirm").addEventListener("click", confirmBooking);
$("bottomConfirm").addEventListener("click", confirmBooking);
document.querySelectorAll("#reminderRow button").forEach(b => b.addEventListener("click", () => {
  document.querySelectorAll("#reminderRow button").forEach(x => x.classList.remove("active"));
  b.classList.add("active"); state.reminderMin = b.dataset.min === "" ? null : Number(b.dataset.min);
}));
$("btnSuccessMine").addEventListener("click", () => { $("minePhone").value = fmtPhone(state.phone); showView("mine"); loadMine(); });
$("btnSuccessNew").addEventListener("click", () => { state.services.clear(); state.time = ""; renderServices(); renderSlots(); renderSummary(); showView("book"); });

/* ---------- meus agendamentos ---------- */
async function loadMine(){
  clearApiError();
  const phone = onlyDigits($("minePhone").value);
  if (phone.length < 10){ alert("Digite seu WhatsApp com DDD."); return; }
  if (!apiConfigured()){ $("noApi").classList.remove("hidden"); return; }
  try {
    const r = await api("listMyAppointments", { phone });
    const box = $("mineList");
    if (!r.appointments || !r.appointments.length){ box.innerHTML = `<p class="muted">Nenhum agendamento futuro encontrado para esse número.</p>`; return; }
    box.innerHTML = "";
    for (const a of r.appointments){
      const div = document.createElement("div"); div.className = "band" + (a.status === "concluido" ? " done" : "");
      div.innerHTML = `<b>${a.services.map(s => SERVICE_LABEL[s] || s).join(" + ")}</b>
        <div class="meta">${a.date.split("-").reverse().join("/")} às ${a.time} · ${money(a.total)} · ${a.status === "agendado" ? "agendado" : a.status}</div>
        <div class="actions">
          ${a.status === "agendado" ? `<button data-act="confirm" type="button">Confirmar presença</button>
          <button data-act="reschedule" type="button">Remarcar</button>
          <button data-act="cancel" type="button">Cancelar</button>` : ""}
        </div>`;
      div.querySelectorAll("button").forEach(btn => btn.addEventListener("click", async () => {
        try {
          if (btn.dataset.act === "confirm"){ await api("confirmMyAppointment", { phone, id: a.id }); alert("Presença confirmada. Até lá!"); }
          if (btn.dataset.act === "cancel" && confirm("Cancelar esse agendamento?")){ await api("cancelMyAppointment", { phone, id: a.id }); }
          if (btn.dataset.act === "reschedule"){
            const d = prompt("Nova data (AAAA-MM-DD):", a.date); if (!d) return;
            const t = prompt("Novo horário (HH:MM):", a.time); if (!t) return;
            await api("rescheduleMyAppointment", { phone, id: a.id, date: d, time: t });
          }
          loadMine();
        } catch (e){ showApiError(e.message); }
      }));
      box.appendChild(div);
    }
  } catch (e){ showApiError(e.message); }
}
$("btnMine").addEventListener("click", loadMine);

/* ---------- sócio ---------- */
function validCpf(d){
  d = onlyDigits(d); if (d.length !== 11 || /^(\d)\1+$/.test(d)) return false;
  const calc = n => { let s = 0; for (let i = 0; i < n; i++) s += Number(d[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return calc(9) === Number(d[9]) && calc(10) === Number(d[10]);
}
$("btnSocio").addEventListener("click", async () => {
  clearApiError();
  const phone = onlyDigits($("socioPhone").value), name = $("socioName").value.trim(), cpf = $("socioCpf").value;
  if (phone.length < 10 || !name){ alert("Informe WhatsApp e nome."); return; }
  if (!validCpf(cpf)){ alert("CPF inválido. Confira os 11 dígitos."); return; }
  if (!apiConfigured()){ $("noApi").classList.remove("hidden"); return; }
  try {
    const r = await api("requestMembership", { phone, name, cpf: onlyDigits(cpf) });
    $("socioResult").innerHTML = `<div class="alert ok">Pedido registrado. Pague a anuidade de <b>${money(r.amount || FEE)}</b> com a chave Pix abaixo e envie o comprovante no WhatsApp (84) 99641-7118. Assim que o barbeiro confirmar o Pix, sua anuidade ativa por 1 ano.</div>
      <div class="pixbox">Chave Pix (CNPJ): <code>${CONFIG.PIX_KEY}</code><br>
      <button class="btn btn-ghost" type="button" id="btnCopyPix2" style="margin-top:10px">Copiar chave Pix</button></div>`;
    $("btnCopyPix2").addEventListener("click", () => copyPix());
  } catch (e){ showApiError(e.message); }
});
function copyPix(){
  navigator.clipboard?.writeText(CONFIG.PIX_KEY).then(() => alert("Chave Pix copiada: " + CONFIG.PIX_KEY));
}
$("btnCopyPix")?.addEventListener("click", copyPix);

/* ---------- barbeiro (PIN conferido no servidor) ---------- */
$("btnPin").addEventListener("click", async () => {
  clearApiError();
  const pin = $("pin").value.trim();
  if (!/^\d{4,8}$/.test(pin)){ $("pinMsg").textContent = "O PIN tem de 4 a 8 dígitos."; return; }
  if (!apiConfigured()){ $("noApi").classList.remove("hidden"); return; }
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
function setStaffDate(d){ state.staffDate = d; $("staffDate").value = d; loadStaff(); }
$("btnToday").addEventListener("click", () => setStaffDate(new Date().toISOString().slice(0, 10)));
$("btnPrevDay").addEventListener("click", () => { const d = new Date(state.staffDate); d.setDate(d.getDate() - 1); setStaffDate(d.toISOString().slice(0, 10)); });
$("btnNextDay").addEventListener("click", () => { const d = new Date(state.staffDate); d.setDate(d.getDate() + 1); setStaffDate(d.toISOString().slice(0, 10)); });
$("staffDate").addEventListener("change", e => setStaffDate(e.target.value));
$("btnBlock").addEventListener("click", async () => {
  const start = $("blockStart").value.trim(), end = $("blockEnd").value.trim(), reason = $("blockReason").value.trim();
  if (!start || !end || !reason){ alert("Informe início, fim e o motivo do bloqueio."); return; }
  try { await api("createBlock", { token: state.staffToken, date: state.staffDate, start, end, reason }); loadStaff(); }
  catch (e){ showApiError(e.message); }
});
async function loadStaff(){
  if (!state.staffToken) return;
  $("staffDate").value = state.staffDate;
  const d = new Date(state.staffDate + "T12:00:00");
  $("staffDateTitle").textContent = `${["domingo","segunda","terça","quarta","quinta","sexta","sábado"][d.getDay()]}, ${d.getDate()}/${d.getMonth()+1}/${d.getFullYear()}`;
  try {
    const [appts, blocks, members] = await Promise.all([
      api("listAppointments", { token: state.staffToken, from: state.staffDate, to: state.staffDate }),
      api("listBlocks", { token: state.staffToken, from: state.staffDate, to: state.staffDate }),
      api("listMembers", { token: state.staffToken }),
    ]);
    renderTimeline(appts.appointments || [], blocks.blocks || []);
    $("staffSummary").innerHTML = `<div class="kv"><span>Agendamentos no dia</span><b>${(appts.appointments || []).length}</b></div>
      <div class="kv"><span>Recebido no dia</span><b>${money((appts.appointments || []).filter(a => a.paid).reduce((s, a) => s + a.total, 0))}</b></div>`;
    const ml = $("membersList");
    ml.innerHTML = (members.members || []).map(m =>
      `<div class="kv"><span>${m.name} ${m.isMember ? "👑" : ""}<br><span class="muted small">${fmtPhone(m.phone)} · vence ${m.expiresOn || "—"} · economizou ${money(m.savedThisYear || 0)} esse ano</span></span><span>${m.feePending ? "Aguardando Pix" : "Ativo"}</span></div>`).join("") || `<p class="muted">Nenhum sócio ainda.</p>`;
  } catch (e){ showApiError(e.message); }
}
function renderTimeline(appts, blocks){
  const tl = $("timeline"); tl.innerHTML = "";
  const now = new Date(); const isToday = state.staffDate === now.toISOString().slice(0, 10);
  for (let h = CONFIG.OPEN_HOUR; h < CONFIG.CLOSE_HOUR; h++){
    const t = `${String(h).padStart(2,"0")}:00`;
    const hour = document.createElement("div"); hour.className = "hour"; hour.textContent = t;
    if (isToday && now.getHours() === h) hour.innerHTML += ` <span class="nowline">← agora</span>`;
    tl.appendChild(hour);
    for (const a of appts.filter(x => x.time.startsWith(String(h).padStart(2,"0") + ":"))){
      const div = document.createElement("div"); div.className = "band" + (a.status === "concluido" ? " done" : "");
      div.innerHTML = `<b>${a.time}–${addMinutes(a.time, a.minutes)} · ${a.name}</b>
        <div class="meta">${a.services.map(s => SERVICE_LABEL[s] || s).join(" + ")} · ${money(a.total)} · ${a.paid ? "pago ✓" : "pagamento pendente"} · ${fmtPhone(a.phone)}</div>
        <div class="actions">
          <button data-act="paid" type="button">${a.paid ? "Desfazer recebido" : "Receber (Pix/dinheiro/cartão)"}</button>
          <button data-act="done" type="button">Concluir</button>
          <button data-act="cancel" type="button">Cancelar</button>
          <button data-act="wa" type="button">WhatsApp</button>
        </div>`;
      div.querySelectorAll("button").forEach(btn => btn.addEventListener("click", async () => {
        try {
          if (btn.dataset.act === "wa"){ window.open(`https://wa.me/${onlyDigits(a.phone)}`, "_blank"); return; }
          if (btn.dataset.act === "paid"){ await api("setPayment", { token: state.staffToken, id: a.id, paid: !a.paid, method: "pix" }); }
          if (btn.dataset.act === "done"){ await api("setStatus", { token: state.staffToken, id: a.id, status: "concluido" }); }
          if (btn.dataset.act === "cancel" && confirm("Cancelar esse agendamento?")){ await api("setStatus", { token: state.staffToken, id: a.id, status: "cancelado" }); }
          loadStaff();
        } catch (e){ showApiError(e.message); }
      }));
      tl.appendChild(div);
    }
    for (const b of blocks.filter(x => x.start.startsWith(String(h).padStart(2,"0") + ":"))){
      const div = document.createElement("div"); div.className = "band blocked";
      div.innerHTML = `<b>🔒 ${b.start}–${b.end} · Bloqueado</b><div class="meta">${b.reason}</div>
        <div class="actions"><button type="button">Desbloquear</button></div>`;
      div.querySelector("button").addEventListener("click", async () => { try { await api("deleteBlock", { token: state.staffToken, id: b.id }); loadStaff(); } catch (e){ showApiError(e.message); } });
      tl.appendChild(div);
    }
  }
  const rem = $("reminders");
  const due = appts.filter(a => a.status === "agendado" && a.reminderMinutes);
  rem.innerHTML = due.length ? due.map(a => `<div class="kv"><span>${a.time} · ${a.name} — lembrete ${a.reminderMinutes} min antes</span><button class="btn btn-ghost" style="width:auto;padding:6px 12px" type="button" onclick="window.open('https://wa.me/${onlyDigits(a.phone)}?text=${encodeURIComponent(`Olá, ${a.name}! Passando para lembrar do seu horário na Barbearia Upgrade hoje às ${a.time}. Até lá!`)}','_blank')">Enviar no WhatsApp</button></div>`).join("") : `<p class="muted">Nenhum lembrete para hoje.</p>`;
}

/* ---------- início ---------- */
(function init(){
  if (!apiConfigured()) $("noApi").classList.remove("hidden");
  renderDays(); renderServices(); renderSlots(); renderSummary();
  if (state.staffToken){ $("pinCard").classList.add("hidden"); $("staffArea").classList.remove("hidden"); }
  loadAvailability().then(renderSlots);
})();
