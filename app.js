/* ============================================================================
   Barbearia Upgrade — Agendamento externo (GitHub Pages + Google Apps Script)
   PÁGINA DO CLIENTE. Visual e textos idênticos ao cartão
   "Agendamento Barbearia Upgrade". A área de gerenciamento fica em
   barbeiro.html (link separado).
   ----------------------------------------------------------------------------
   PASSO ÚNICO DE CONFIGURAÇÃO: cole a URL do Web App do Apps Script em
   CONFIG.API_URL (ver SETUP.md). Sem ela, a página NÃO finge agendar:
   mostra o aviso "Agendamento ainda não ligado" e bloqueia a confirmação.
   Nenhum agendamento é salvo no telefone do cliente — tudo vai para a planilha
   (Google Sheet) pelo backend.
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
/* Data de HOJE no horário local. Nunca usar new Date().toISOString()
   para "hoje": depois das 21h ele já é o dia seguinte em UTC. */
function localToday(){
  const n = new Date();
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, "0")}-${String(n.getDate()).padStart(2, "0")}`;
}


/* ---------- preços e regras (iguais aos da Agenda da Barbearia) ---------- */
const PRICES = {
  avulso:     { corte: 50, barba: 50, combo: 100, sobrancelha: 20, progressiva: 100 },
  socioSegTer:{ corte: 30, barba: 30, combo: 60,  sobrancelha: 10, progressiva: 80 }, /* combo seg–ter = corte + barba (30+30, sem desconto) */
  socioQuaDom:{ corte: 40, barba: 40, combo: 70,  sobrancelha: 10, progressiva: 80 }, /* combo qua–dom = pacote fixo R$ 70 (não é a soma 40+40) */
};
const DURATIONS = { corte: 30, barba: 30, combo: 60, sobrancelha: 30, progressiva: 30 };
const SERVICE_LABEL = {
  corte: "Corte", barba: "Barba", combo: "Combo corte + barba",
  sobrancelha: "Sobrancelha", progressiva: "Progressiva",
};
const SERVICE_DESC = {
  corte: "Corte com visagismo, pensado para o formato do seu rosto.",
  barba: "Barba desenhada e alinhada, com acabamento na navalha.",
  combo: "O cuidado completo: cabelo e barba na mesma visita.",
  sobrancelha: "Sobrancelha desenhada e alinhada, no formato do seu rosto.",
  progressiva: "Progressiva para alinhar e dar brilho ao cabelo.",
};
/* Linha de sócio de cada cartão de serviço (texto do cartão). */
const SOCIO_LINE = {
  corte: "Sócio: R$ 30 seg–ter · R$ 40 qua–dom — economiza até R$ 20 por visita",
  barba: "Sócio: R$ 30 seg–ter · R$ 40 qua–dom — economiza até R$ 20 por visita",
  combo: "Sócio: R$ 60 seg–ter · R$ 70 qua–dom — economiza até R$ 40 por visita",
  sobrancelha: "Sócio: R$ 10 seg–ter · R$ 10 qua–dom — economiza até R$ 10 por visita",
  progressiva: "Sócio: R$ 80 — economiza R$ 20",
};
const FEE = 199, EARLY_RENEWAL = 159; // R$ 199/ano; renovação antecipada 20% off

function isSegTer(dateStr){ const d = new Date(dateStr + "T12:00:00"); const w = d.getDay(); return w === 1 || w === 2; }
function priceTable(isMember, dateStr){
  if (!isMember) return PRICES.avulso;
  return isSegTer(dateStr) ? PRICES.socioSegTer : PRICES.socioQuaDom;
}
/* Corte + barba na mesma comanda vira combo automaticamente. Regra do dono (23/12/2026 20:37): seg–ter o combo é a soma de corte + barba (30+30 = R$ 60); qua–dom o combo é pacote fixo de R$ 70 (não é a soma 40+40). */
function normalizeServices(selected){
  const s = new Set(selected);
  if (s.has("corte") && s.has("barba")) { s.delete("corte"); s.delete("barba"); s.add("combo"); }
  return [...s];
}
function priceComanda(services, isMember, dateStr){
  const table = priceTable(isMember, dateStr);
  const norm = normalizeServices(services);
  let tot = 0, ful = 0, min = 0;
  norm.forEach(function(s){ tot += table[s]; ful += PRICES.avulso[s]; min += DURATIONS[s]; });
  return { services: norm, total: tot, full: ful, saving: ful - tot, minutes: min };
}
function money(v){ return "R$ " + v.toFixed(0); }
function onlyDigits(v){ return String(v == null ? "" : v).replace(/\D/g, ""); }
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
function timeLabel(hhmm){ const [h, m] = hhmm.split(":").map(Number); return h + "h" + (m === 0 ? "" : String(m).padStart(2, "0")); }
/* Exporta as regras para testes (node) sem tocar na página. */
if (typeof module !== "undefined") module.exports = { priceComanda, normalizeServices, overlaps, isSegTer, validateReschedule, PRICES };

/* ---------- estado ---------- */
const state = {
  phone: "", name: "", identified: false, isNew: false, isMember: false, memberSince: null,
  memberSaved: 0, memberExpiresOn: null, memberDaysLeft: null,
  services: new Set(), date: "", time: "", reminderMin: 30,
  availability: [], identifying: false,
  coupon: "", couponValid: false,
};
const DOW_SHORT = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const MONTHS_SHORT = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const $ = id => document.getElementById(id);
const apiConfigured = () => !!CONFIG.API_URL;

/* ---------- chamadas ao backend (Apps Script) ---------- */
async function api(action, payload = {}){
  if (!apiConfigured()) throw new Error("API não configurada");
  /* Timeout de 20 s (M9): sem ele, uma rede travada deixava o overlay
     "Agendando seu horário…" preso para sempre e os botões travados.
     O AbortController interrompe o fetch e o erro cai no catch de quem
     chamou, que restaura os botões e mostra o erro. */
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    const res = await fetch(CONFIG.API_URL, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" }, // evita preflight CORS
      body: JSON.stringify({ action, ...payload }),
      signal: ctrl.signal,
    });
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || "Erro no servidor");
    return data;
  } catch (e){
    if (e && e.name === "AbortError") throw new Error("A conexão com o servidor demorou demais (20 s). Tente de novo — nada foi alterado.");
    throw e;
  } finally {
    clearTimeout(timer);
  }
}
function showApiError(msg){
  const el = $("apiError"); el.textContent = "Erro: " + msg + " Tente de novo. Se continuar, fale com a barbearia no WhatsApp (84) 99641-7118."; el.classList.remove("hidden");
}
function clearApiError(){ $("apiError").classList.add("hidden"); }
function showError(id){ $(id).classList.add("show"); }
function hideError(id){ $(id).classList.remove("show"); }

/* ---------- serviços (cartões iguais aos do cartão) ---------- */
function renderServices(){
  const box = $("services"); box.innerHTML = "";
  for (const key of ["corte", "barba", "combo", "sobrancelha", "progressiva"]){
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "service";
    btn.setAttribute("aria-pressed", state.services.has(key) ? "true" : "false");
    btn.dataset.id = key;
    btn.innerHTML =
      '<span class="check" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2"><path d="M4 12.5l5 5L20 6.5"/></svg></span>' +
      (key === "combo" ? '<span class="badge">Mais pedido</span>' : "") +
      "<h3>" + SERVICE_LABEL[key] + "</h3><p>" + SERVICE_DESC[key] + "</p>" +
      '<span class="price">' + money(PRICES.avulso[key]) + "</span>" +
      '<span class="member-price">' + SOCIO_LINE[key] + "</span>";
    btn.addEventListener("click", () => {
      if (key === "combo"){ state.services.delete("corte"); state.services.delete("barba"); }
      if (key === "corte" || key === "barba"){ state.services.delete("combo"); }
      state.services.has(key) ? state.services.delete(key) : state.services.add(key);
      hideError("err-service");
      renderServices(); renderTimes(); updateSummary();
    });
    box.appendChild(btn);
  }
  const note = $("comboNote");
  if (note){
    if (state.services.has("corte") && state.services.has("barba")){
      note.classList.remove("hidden");
      const table = priceTable(state.isMember, state.date || localToday());
      note.textContent = `Combo aplicado: corte + barba na mesma visita viram combo — ${money(table.combo)} (${isSegTer(state.date || localToday()) && state.isMember ? "seg–ter, sócio" : state.isMember ? "qua–dom, sócio" : "avulso"}).`;
    } else note.classList.add("hidden");
  }
}

/* ---------- dias: próximos 14 dias (igual ao cartão) ---------- */
function renderDays(){
  const box = $("days"); box.innerHTML = "";
  const today = new Date(); today.setHours(0, 0, 0, 0);
  for (let i = 0; i < CONFIG.DAYS_AHEAD; i++){
    const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i);
    const iso = date.toISOString().slice(0, 10);
    const b = document.createElement("button");
    b.type = "button";
    b.className = "day";
    b.setAttribute("aria-pressed", state.date === iso ? "true" : "false");
    b.innerHTML =
      '<span class="dow">' + DOW_SHORT[date.getDay()] + "</span>" +
      '<span class="dnum">' + date.getDate() + "</span>" +
      '<span class="dmon">' + MONTHS_SHORT[date.getMonth()] + "</span>" +
      (i === 0 ? '<span class="today-tag">Hoje</span>' : i === 1 ? '<span class="today-tag">Amanhã</span>' : "");
    b.addEventListener("click", async () => {
      state.date = iso; state.time = "";
      renderDays(); renderServices(); await loadAvailability(); renderTimes(); updateSummary();
      hideError("err-day");
    });
    box.appendChild(b);
  }
}
async function loadAvailability(){
  if (!apiConfigured() || !state.date) return;
  try {
    const r = await api("listAvailability", { from: state.date, to: state.date });
    state.availability = r.occupied || [];
  } catch (e){ showApiError(e.message); }
}

/* ---------- horários: 9h às 20h30, de 30 em 30 min (igual ao cartão) ---------- */
function renderTimes(){
  const box = $("times"); box.innerHTML = "";
  const now = new Date();
  const isToday = state.date === localToday();
  const pricing = priceComanda([...state.services], state.isMember, state.date || localToday());
  let anyEnabled = false;
  for (let mins = 9 * 60; mins <= 20 * 60 + 30; mins += 30){
    const h = Math.floor(mins / 60), mm = mins % 60;
    const hhmm = String(h).padStart(2, "0") + ":" + String(mm).padStart(2, "0");
    if (h === 20 && mm === 30 && pricing.minutes > 30) continue; // combo (1h) não cabe às 20h30
    const past = isToday && (h < now.getHours() || (h === now.getHours() && mm <= now.getMinutes()));
    const busy = state.availability.some(o => overlaps(hhmm, pricing.minutes || 30, o.time, o.minutes || 30));
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "time";
    btn.textContent = timeLabel(hhmm);
    btn.setAttribute("aria-pressed", state.time === hhmm ? "true" : "false");
    if (past || busy){ btn.disabled = true; if (state.time === hhmm) state.time = ""; }
    else {
      anyEnabled = true;
      btn.addEventListener("click", () => {
        state.time = hhmm;
        box.querySelectorAll(".time").forEach(el => el.setAttribute("aria-pressed", el === btn ? "true" : "false"));
        hideError("err-time");
        updateSummary();
      });
    }
    box.appendChild(btn);
  }
  if (isToday && !anyEnabled){
    const p = document.createElement("p");
    p.className = "times-empty";
    p.textContent = "Os horários de hoje já passaram. Escolha outro dia acima.";
    box.appendChild(p);
  }
}

/* ---------- convite do Sócio (igual ao cartão) ---------- */
/* Preço de sócio da comanda atual em seg–ter e em qua–dom (terça e quarta de referência). */
function socioTotalsForSelection(){
  const sel = [...state.services];
  if (!sel.length) return null;
  const seg = priceComanda(sel, true, "2026-12-22"); // terça
  const qua = priceComanda(sel, true, "2026-12-23"); // quarta
  return { seg: seg.total, qua: qua.total, saving: Math.max(seg.saving, qua.saving), single: sel.length === 1 };
}
function updateSummary(){
  const p = priceComanda([...state.services], couponEffective(), state.date || localToday());
  $("sum-service").textContent = p.services.length ? p.services.map(s => SERVICE_LABEL[s]).join(" + ") : "—";
  const d = state.date ? new Date(state.date + "T12:00:00") : null;
  $("sum-day").textContent = d ? DOW_SHORT[d.getDay()] + ", " + d.getDate() + " de " + MONTHS_SHORT[d.getMonth()] : "—";
  $("sum-time").textContent = state.time ? timeLabel(state.time) : "—";
  $("sum-total").textContent = money(state.services.size ? p.total : 0);
  $("mb-total").textContent = money(state.services.size ? p.total : 0);
  const savingEl = $("sum-saving");
  if (state.services.size && state.isMember && p.saving > 0){
    savingEl.textContent = "Você economiza " + money(p.saving) + " como sócio" + (state.memberSaved > 0 ? " · você já economizou " + money(state.memberSaved) : "");
    savingEl.classList.add("show");
  } else if (state.services.size && state.couponValid && p.saving > 0){
    savingEl.textContent = "Você economiza " + money(p.saving) + " com o cupom (preço de sócio)";
    savingEl.classList.add("show");
  } else if (state.isMember && state.memberSaved > 0){
    savingEl.textContent = "Você já economizou " + money(state.memberSaved) + " como sócio";
    savingEl.classList.add("show");
  } else savingEl.classList.remove("show");

  /* Convite do sócio para quem ainda não é sócio (lógica do cartão). */
  const callout = $("sum-socio-callout");
  const serviceInvite = $("service-invite");
  const mbInvite = $("mb-invite");
  if (state.isMember || state.couponValid){
    callout.classList.remove("show");
    serviceInvite.hidden = true;
    mbInvite.hidden = true;
  } else {
    serviceInvite.hidden = false;
    mbInvite.hidden = false;
    if (state.services.size && state.date){
      const pm = priceComanda([...state.services], true, state.date);
      $("sum-socio-text").innerHTML =
        "Como sócio, esta visita sairia por <strong>" + money(pm.total) +
        "</strong> — você economizaria <strong>" + money(pm.saving) + "</strong>.";
      callout.classList.add("show");
      $("mb-invite-text").innerHTML =
        "Como sócio: <strong>" + money(pm.total) + "</strong> — economiza <strong>" + money(pm.saving) + "</strong> nesta visita.";
    } else {
      callout.classList.remove("show");
      $("mb-invite-text").innerHTML = "Sócio economiza <strong>até R$ 40 por visita</strong>.";
    }
    const t = socioTotalsForSelection();
    if (t){
      const label = t.single ? "Neste serviço" : "Nesta visita";
      $("service-invite-text").innerHTML =
        label + ", sócio paga <strong>" + money(t.seg) + " seg–ter</strong> e <strong>" +
        money(t.qua) + " qua–dom</strong> — economiza até <strong>" + money(t.saving) + " por visita</strong>.";
    } else {
      $("service-invite-text").innerHTML =
        "Sócio Upgrade economiza <strong>até R$ 40 por visita</strong> — a anuidade de R$ 199 se paga em 5 combos de segunda a terça.";
    }
  }
}

/* ---------- identificação automática ao digitar o WhatsApp ---------- */
/* Não há mais botão "Identificar": ao completar o número, a página busca
   o cadastro sozinha. Se o número já existe, identifica automaticamente
   (nome travado + preço de sócio, quando for o caso). Se é número novo,
   nada trava — o cliente só digita o nome e confirma; o cadastro é
   criado na confirmação pelo backend. */
let identifySeq = 0;
let identifyTimer = null;
async function autoIdentify(){
  const phone = onlyDigits($("phone").value);
  if (phone.length < 10 || phone.length > 11) return;
  if (!apiConfigured()){ $("noApi").classList.remove("hidden"); return; }
  const seq = ++identifySeq;
  state.identifying = true;
  clearApiError();
  /* Mostra na hora que está conferindo — antes, a espera era silenciosa e
     parecia que nada estava acontecendo. */
  $("identifyBox").classList.remove("hidden");
  $("identifyResult").innerHTML = `<div class="alert">Conferindo seu número…</div>`;
  try {
    const r = await api("identifyClient", { phone });
    if (seq !== identifySeq) return; /* resposta de uma digitação antiga */
    state.phone = phone;
    $("identifyBox").classList.remove("hidden");
    if (r.clients && r.clients.length){
      const c = r.clients[0];
      state.name = c.name; state.identified = true; state.isNew = false; state.isMember = !!c.isMember; state.memberSince = c.memberSince || null;
      state.memberSaved = c.saved || 0; state.memberExpiresOn = c.expiresOn || null; state.memberDaysLeft = (c.daysLeft !== undefined ? c.daysLeft : null);
      $("name").value = c.name; $("name").disabled = true;
      let memberLine = "";
      if (c.isMember){
        memberLine = " 👑 Sócio Upgrade — preço de sócio aplicado automaticamente";
        if (c.expiresOn){
          const ep = c.expiresOn.split("-");
          memberLine += `<br><span class="muted small">Vence em ${ep[2]}/${ep[1]}/${ep[0]}` + ((c.daysLeft !== null && c.daysLeft !== undefined) ? ` · faltam ${c.daysLeft} dia${c.daysLeft === 1 ? "" : "s"}` : "") + `</span>`;
        }
        if (c.saved > 0) memberLine += `<br><span class="muted small">Você já economizou ${money(c.saved)} como sócio</span>`;
      }
      $("identifyResult").innerHTML = `<div class="alert ok">Agendando como <b>${c.name}</b>${memberLine}.</div>`;
    } else {
      state.name = $("name").value.trim(); state.identified = false; state.isNew = true; state.isMember = false; state.memberSaved = 0; state.memberExpiresOn = null; state.memberDaysLeft = null;
      $("name").disabled = false;
      $("identifyResult").innerHTML = `<div class="alert ok">Número novo por aqui — é só digitar seu nome acima e confirmar.</div>`;
    }
    hideError("err-phone");
    renderServices(); renderTimes(); updateSummary(); refreshInvestorGate();
    if ($("coupon").value.trim()) validateCoupon();
  } catch (e){
    /* Falha na identificação (B7): some a caixa "Conferindo seu número…"
       e o texto volta ao normal — antes ela ficava presa na tela. */
    $("identifyBox").classList.add("hidden");
    showApiError(e.message);
  }
  state.identifying = false;
}
$("phone").addEventListener("input", () => {
  /* Trocou o número: a identificação anterior não vale mais. O nome só é
     limpo quando ele veio do cadastro (cliente já registrado); o nome
     digitado por um cliente novo é preservado. */
  if (state.identified || state.isNew){
    const wasRegistered = state.identified && !state.isNew;
    state.identified = false; state.isNew = false; state.isMember = false; state.memberSaved = 0; state.memberExpiresOn = null; state.memberDaysLeft = null;
    if (wasRegistered){ state.name = ""; $("name").value = ""; }
    $("name").disabled = false; $("identifyBox").classList.add("hidden"); renderServices(); updateSummary(); refreshInvestorGate();
  }
  /* Número completo: identifica sozinho, sem botão. */
  clearTimeout(identifyTimer);
  const phone = onlyDigits($("phone").value);
  if (phone.length >= 10 && phone.length <= 11) identifyTimer = setTimeout(autoIdentify, 500);
  /* Trocou o número: o cupom conferido era daquele número — confere de novo. */
  if ($("coupon").value.trim()){
    state.couponValid = false;
    clearTimeout(couponTimer);
    couponTimer = setTimeout(validateCoupon, 700);
  }
});
$("name").addEventListener("input", function(){
  this.classList.remove("invalid"); hideError("err-name");
});
$("socioCpf").addEventListener("input", e => {
  let d = onlyDigits(e.target.value).slice(0, 11);
  if (d.length > 9) d = d.replace(/(\d{3})(\d{3})(\d{3})(\d{0,2})/, "$1.$2.$3-$4");
  else if (d.length > 6) d = d.replace(/(\d{3})(\d{3})(\d{0,3})/, "$1.$2.$3");
  else if (d.length > 3) d = d.replace(/(\d{3})(\d{0,3})/, "$1.$2");
  e.target.value = d;
});

/* ---------- cupom de influenciador (26/12/2026) ---------- */
/* Cliente novo com cupom válido paga PREÇO DE SÓCIO neste agendamento
   (um só, sem virar sócio). A conferência da tela é no servidor
   (checkCoupon) e NÃO consome o cupom — o uso só é gravado quando o
   agendamento é criado. A palavra final é sempre do servidor: ao
   confirmar, o código digitado vai junto e o servidor valida de novo.
   Sócio ativo nem precisa de cupom (já paga preço de sócio): para ele o
   cupom é ignorado e não é consumido. */
function couponEffective(){ return state.isMember || state.couponValid; }
let couponSeq = 0, couponTimer = null;
async function validateCoupon(){
  const code = $("coupon").value.trim().toUpperCase();
  state.coupon = code;
  const box = $("couponBox"), res = $("couponResult");
  if (!code){ state.couponValid = false; box.classList.add("hidden"); updateSummary(); return; }
  if (state.isMember){
    state.couponValid = false;
    box.classList.remove("hidden");
    res.innerHTML = `<div class="alert ok">Você já é Sócio Upgrade — o preço de sócio já é o seu, nem precisa de cupom.</div>`;
    updateSummary(); return;
  }
  const phone = onlyDigits($("phone").value);
  if (phone.length < 10 || phone.length > 11){
    state.couponValid = false;
    box.classList.remove("hidden");
    res.innerHTML = `<div class="alert">Digite seu WhatsApp acima para conferir o cupom.</div>`;
    updateSummary(); return;
  }
  if (!apiConfigured()){ state.couponValid = false; box.classList.add("hidden"); updateSummary(); return; }
  const seq = ++couponSeq;
  box.classList.remove("hidden");
  res.innerHTML = `<div class="alert">Conferindo o cupom…</div>`;
  try {
    const r = await api("checkCoupon", { phone, code });
    if (seq !== couponSeq) return;
    state.couponValid = !!r.valid;
    res.innerHTML = r.valid
      ? `<div class="alert ok">Cupom aplicado! Você paga <b>preço de sócio</b> neste agendamento.</div>`
      : `<div class="alert warn">${escHtml(r.error || "Cupom inválido.")}</div>`;
  } catch (e){
    if (seq !== couponSeq) return;
    state.couponValid = false;
    res.innerHTML = `<div class="alert warn">Não deu para conferir o cupom agora — a conferência final acontece ao confirmar o agendamento.</div>`;
  }
  updateSummary();
}
$("coupon").addEventListener("input", () => {
  clearTimeout(couponTimer);
  couponTimer = setTimeout(validateCoupon, 600);
});

/* ---------- lembrete no WhatsApp ---------- */
document.querySelectorAll("#reminderRow button").forEach(b => b.addEventListener("click", () => {
  document.querySelectorAll("#reminderRow button").forEach(x => x.classList.remove("active"));
  b.classList.add("active"); state.reminderMin = b.dataset.min === "" ? null : Number(b.dataset.min);
}));

/* ---------- confirmar agendamento (DIRETO, sem WhatsApp) ---------- */
async function confirmBooking(){
  clearApiError();
  if (state.identifying){ alert("Identificando seu número, aguarde um instante e toque de novo."); return; }
  /* Resposta imediata ao toque (pedido do Alysson, 25/12/2026): a tela
     "Agendando seu horário…" com a rodinha girando aparece NA HORA, antes
     de qualquer conferência — o cliente nunca toca em confirmar e fica
     olhando para a página sem resposta. */
  setConfirmBusy(true);
  showBookingOverlay(true);
  if (!apiConfigured()){ showBookingOverlay(false); setConfirmBusy(false); $("noApi").classList.remove("hidden"); window.scrollTo({ top: 0 }); return; }
  const name = $("name").value.trim();
  let firstBad = null;
  if (!state.services.size){ showError("err-service"); firstBad = firstBad || "services"; }
  if (!state.date){ showError("err-day"); firstBad = firstBad || "days"; }
  if (!state.time){ showError("err-time"); firstBad = firstBad || "times"; }
  /* Confirmar não exige mais identificação: basta o WhatsApp válido e o
     nome. O cadastro é criado na confirmação quando o número é novo. */
  const phoneDigits = onlyDigits($("phone").value);
  if (phoneDigits.length < 10 || phoneDigits.length > 11){ showError("err-phone"); firstBad = firstBad || "phone"; }
  else state.phone = phoneDigits;
  if (!name){ showError("err-name"); $("name").classList.add("invalid"); firstBad = firstBad || "name"; }
  if (firstBad){
    showBookingOverlay(false);
    setConfirmBusy(false);
    const el = $(firstBad);
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    if (firstBad === "name") el.focus({ preventScroll: true });
    return;
  }
  state.name = name;
  const p = priceComanda([...state.services], couponEffective(), state.date);
  /* Resposta imediata: os DOIS botões (o do formulário e o fixo do celular)
     mudam na hora, e uma tela "Agendando..." aparece por cima. Antes, só o
     botão do formulário mudava e no celular não aparecia nada enquanto o
     servidor respondia — o cliente achava que não tinha agendado. */
  try {
    const r = await api("createAppointment", {
      phone: state.phone, name: state.name, services: p.services,
      date: state.date, time: state.time, reminderMinutes: state.reminderMin || null,
      /* Cupom: vai o código digitado (menos para sócio, que não precisa);
         o servidor valida de novo e só aplica se estiver tudo certo. */
      couponCode: (!state.isMember && state.coupon) ? state.coupon : undefined,
    });
    if (r.conflict){ showBookingOverlay(false); setConfirmBusy(false); alert("Esse horário acabou de ser ocupado. Escolha outro horário."); await loadAvailability(); renderTimes(); return; }
    showBookingOverlay(false);
    $("successText").textContent = `${state.name}, seu ${p.services.map(s => SERVICE_LABEL[s]).join(" + ")} está marcado para ${state.date.split("-").reverse().join("/")} às ${state.time} (${p.minutes} min) — total ${money(r.total ?? p.total)}.` + (r.couponApplied ? " Cupom aplicado: preço de sócio." : "");
    $("agendar").classList.add("hidden"); $("mine").classList.add("hidden"); $("success").classList.remove("hidden");
    /* Rola direto para o "Agendado com sucesso" (pedido do Alysson,
       25/12/2026): antes rolava para o topo da página e o cliente não via
       a confirmação, que fica no meio da página. */
    requestAnimationFrame(() => { $("success").scrollIntoView({ behavior: "smooth", block: "start" }); });
  } catch (e){ showBookingOverlay(false); showApiError(e.message); }
  setConfirmBusy(false);
}
/* Trava/destrava os dois botões de confirmar (formulário + fixo do celular)
   e mostra/esconde a tela "Agendando...". */
let mbTotalHTML = null;
function setConfirmBusy(busy){
  const btn = $("confirm-btn"); const btnM = $("confirm-btn-mobile");
  btn.disabled = busy; btn.textContent = busy ? "Reservando…" : "Confirmar agendamento";
  if (btnM){
    if (mbTotalHTML === null) mbTotalHTML = btnM.innerHTML;
    btnM.disabled = busy;
    btnM.innerHTML = busy ? "Reservando…" : mbTotalHTML;
    if (!busy) updateSummary();
  }
}
function showBookingOverlay(show){
  const ov = $("booking-overlay"); if (!ov) return;
  ov.classList.toggle("hidden", !show);
}
$("confirm-btn").addEventListener("click", confirmBooking);
$("confirm-btn-mobile").addEventListener("click", confirmBooking);
$("btnSuccessMine").addEventListener("click", () => { $("minePhone").value = fmtPhone(state.phone); showMine(); loadMine(); });
$("btnSuccessNew").addEventListener("click", () => {
  state.services.clear(); state.time = ""; state.date = "";
  renderServices(); renderDays(); renderTimes(); updateSummary();
  $("success").classList.add("hidden"); $("agendar").classList.remove("hidden");
  window.scrollTo({ top: 0 });
});

/* ---------- meus agendamentos ---------- */
/* Validação do remarcar (M8): o front não aceita qualquer digitação —
   o backend também valida, mas o cliente já recebe o erro na hora.
   Devolve null quando está tudo certo, ou a mensagem de erro. */
function validateReschedule(dateStr, timeStr, services){
  const dateRe = /^\d{4}-\d{2}-\d{2}$/;
  const timeRe = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (!dateRe.test(dateStr || "")) return "Data inválida. Use o formato AAAA-MM-DD, por exemplo 2026-12-28.";
  const parts = dateStr.split("-").map(Number);
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  if (d.getFullYear() !== parts[0] || d.getMonth() !== parts[1] - 1 || d.getDate() !== parts[2])
    return "Data inválida — esse dia não existe no calendário.";
  if (!timeRe.test(timeStr || "")) return "Horário inválido. Use o formato HH:MM, por exemplo 14:30.";
  const [hh, mm] = timeStr.split(":").map(Number);
  const startMin = hh * 60 + mm;
  if (startMin < CONFIG.OPEN_HOUR * 60 || startMin > 20 * 60 + 30)
    return "Horário fora do funcionamento. A barbearia atende das 9h às 21h e o último horário é 20h30.";
  if (mm % CONFIG.SLOT_MIN !== 0) return "Os horários são de 30 em 30 minutos (ex.: 14:00 ou 14:30).";
  const norm = normalizeServices(services || []);
  let minutes = 0;
  for (const s of norm) minutes += DURATIONS[s] || 30;
  if (startMin + minutes > CONFIG.CLOSE_HOUR * 60)
    return `Esse serviço dura ${minutes} min e terminaria depois das 21h. Escolha um horário mais cedo.`;
  const today = localToday();
  if (dateStr < today) return "Essa data já passou. Escolha um dia de hoje em diante.";
  const now = new Date();
  if (dateStr === today && startMin <= now.getHours() * 60 + now.getMinutes())
    return "Esse horário de hoje já passou. Escolha um horário mais tarde ou outro dia.";
  const max = new Date(); max.setDate(max.getDate() + CONFIG.DAYS_AHEAD - 1); // mesmo limite do seletor de dias
  const maxIso = `${max.getFullYear()}-${String(max.getMonth() + 1).padStart(2, "0")}-${String(max.getDate()).padStart(2, "0")}`;
  if (dateStr > maxIso) return `Só dá para remarcar até ${maxIso.split("-").reverse().join("/")} (14 dias à frente).`;
  return null;
}
function showMine(){
  $("agendar").classList.add("hidden"); $("success").classList.add("hidden");
  $("mine").classList.remove("hidden");
  $("mine").scrollIntoView({ behavior: "smooth" });
}
$("linkMine").addEventListener("click", e => { e.preventDefault(); if (state.phone) $("minePhone").value = fmtPhone(state.phone); showMine(); if (state.phone) loadMine(); });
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
      const div = document.createElement("div"); div.className = "mine-item" + (a.status === "concluido" ? " done" : "");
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
          if (btn.dataset.act === "cancel"){
            if (btn.dataset.armed){ await api("cancelMyAppointment", { phone, id: a.id }); }
            else { btn.dataset.armed = "1"; btn.textContent = "Tocar de novo para confirmar o cancelamento"; return; }
          }
          if (btn.dataset.act === "reschedule"){
            const d = prompt("Nova data (AAAA-MM-DD):", a.date); if (!d) return;
            const t = prompt("Novo horário (HH:MM):", a.time); if (!t) return;
            const err = validateReschedule(d.trim(), t.trim(), a.services);
            if (err){ alert(err); return; }
            await api("rescheduleMyAppointment", { phone, id: a.id, date: d.trim(), time: t.trim() });
          }
          loadMine();
        } catch (e){ showApiError(e.message); }
      }));
      box.appendChild(div);
    }
  } catch (e){ showApiError(e.message); }
}
$("btnMine").addEventListener("click", loadMine);

/* ---------- sócio: cadastro + Pix (igual ao cartão) ---------- */
function validCpf(d){
  d = onlyDigits(d); if (d.length !== 11 || /^(\d)\1+$/.test(d)) return false;
  const calc = n => { let s = 0; for (let i = 0; i < n; i++) s += Number(d[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return calc(9) === Number(d[9]) && calc(10) === Number(d[10]);
}
$("btnSocio").addEventListener("click", async () => {
  clearApiError();
  const phone = onlyDigits($("socioPhone").value), name = $("socioName").value.trim(), cpf = $("socioCpf").value;
  if (phone.length < 10 || !name){ alert("Informe WhatsApp e nome."); return; }
  if (cpf.trim() && !validCpf(cpf)){ alert("CPF inválido. Confira os 11 dígitos — ou deixe o campo vazio, ele é opcional."); return; }
  if (!apiConfigured()){ $("noApi").classList.remove("hidden"); return; }
  try {
    const r = await api("requestMembership", { phone, name, cpf: onlyDigits(cpf) });
    const socioMsg = r.earlyRenewal
      ? `Renovação registrada. Você está renovando com antecedência, então a anuidade sai por <b>${money(r.amount || EARLY_RENEWAL)}</b> (20% off) — pague com a chave Pix abaixo e envie o comprovante no WhatsApp (84) 99641-7118. Assim que a barbearia confirmar o Pix, seu sócio renova por mais 1 ano.`
      : `Pedido registrado. Pague a anuidade de <b>${money(r.amount || FEE)}</b> com a chave Pix abaixo e envie o comprovante no WhatsApp (84) 99641-7118. Assim que a barbearia confirmar o Pix, sua anuidade ativa por 1 ano.`;
    $("socioResult").innerHTML = `<div class="alert ok">${socioMsg}</div>
      <div class="pixbox">Chave Pix (CNPJ): <code>${CONFIG.PIX_KEY}</code><br>
      <div class="btn-row" style="margin-top:10px"><button class="btn btn-ghost" type="button" id="btnCopyPix2">Copiar chave Pix</button></div></div>`;
    $("btnCopyPix2").addEventListener("click", () => copyPixKey($("btnCopyPix2")));
  } catch (e){ showApiError(e.message); }
});
function copyPixKey(btn){
  const key = CONFIG.PIX_KEY;
  const done = () => { btn.textContent = "Chave copiada!"; setTimeout(() => { btn.textContent = "Copiar chave Pix"; }, 2200); };
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(key).then(done, () => fallbackCopy(key, done));
  else fallbackCopy(key, done);
}
function fallbackCopy(key, done){
  const ta = document.createElement("textarea");
  ta.value = key; ta.style.position = "fixed"; ta.style.opacity = "0";
  document.body.appendChild(ta); ta.select();
  try { document.execCommand("copy"); done(); } catch (e) { /* sem cópia automática: a chave está visível na tela */ }
  document.body.removeChild(ta);
}
$("copy-pix").addEventListener("click", function(){ copyPixKey(this); });
$("send-receipt").href = "https://wa.me/" + CONFIG.WHATSAPP + "?text=" + encodeURIComponent(
  "Olá, Barbearia Upgrade! Acabei de pagar a anuidade do Sócio Upgrade (R$ 199) pelo Pix. Segue o comprovante para liberar meu desconto."
);
$("whats-link").href = "https://wa.me/" + CONFIG.WHATSAPP + "?text=" + encodeURIComponent(
  "Olá, Barbearia Upgrade! Quero agendar um horário."
);

/* ---------- Cliente VIP do mês (banner no topo da página) ---------- */
/* Ação pública getVipOfMonth (backend v7). Na v6 ela ainda não existe, por
   isso a chamada é defensiva: qualquer erro, ou nome vazio, só deixa o
   banner escondido — nada quebra e o resto da página não espera por ela.
   O backend devolve {name, total} e também `ranking` (os 3 primeiros do
   mês, só {name, total}); o banner mostra SOMENTE o nome. */
async function loadVipOfMonth(){
  if (!apiConfigured()) return;
  try {
    const r = await api("getVipOfMonth", {});
    const name = r && typeof r.name === "string" ? r.name.trim() : "";
    if (!name) return;
    const banner = $("vip-banner");
    if (!banner) return;
    $("vip-name").textContent = name; // textContent: o nome nunca vira HTML
    banner.classList.remove("hidden");
  } catch (e){ /* sem VIP neste mês ou backend ainda sem a ação: fica escondido */ }
}

/* ---------- Ranking do mês: 2º e 3º lugar (discreto, abaixo do VIP) ----------
   Lê o ranking da mesma resposta pública de getVipOfMonth (sem token) —
   o backend v9 devolve `ranking` com os 3 primeiros do mês, só {name,
   total}. NÃO chama mais getTopSpenders: essa ação exige token de
   barbeiro, então na página do cliente ela sempre falhava e o ranking
   nunca aparecia. Degradação elegante: se não vier ranking (erro, ação
   antiga ou menos de 3 nomes), mostra só o que veio e nunca mostra erro;
   o 1º lugar continua exatamente como está. Só o nome, nunca o telefone.
   O 1º lugar NÃO é tocado aqui: ele continua vindo só de getVipOfMonth
   em loadVipOfMonth(). */
async function loadVipRanking(){
  if (!apiConfigured()) return;
  try {
    const r = await api("getVipOfMonth", {});
    const ranking = r && Array.isArray(r.ranking) ? r.ranking : [];
    const second = ranking.length > 1 && typeof ranking[1].name === "string" ? ranking[1].name.trim() : "";
    const third = ranking.length > 2 && typeof ranking[2].name === "string" ? ranking[2].name.trim() : "";
    if (!second && !third) return;
    if (second){
      $("vip-second").textContent = second; // textContent: o nome nunca vira HTML
      $("vip-runner-2").classList.remove("hidden");
    }
    if (third){
      $("vip-third").textContent = third;
      $("vip-runner-3").classList.remove("hidden");
    }
    $("vip-runners").classList.remove("hidden");
  } catch (e){ /* ranking indisponível: só o 1º lugar fica, sem erro */ }
}

/* ---------- Sócio Investidor (área do cliente, só leitura) ----------
   Ação pública getMyInvestor (backend v9): só o WhatsApp, sem token.
   Nunca mostra CPF — o backend nem devolve. A consulta só roda com o
   painel aberto, como no aplicativo. Quem não investiu vê só o convite
   curto para falar com o barbeiro. */
const INVESTOR_TERMS = [
  { years: 1, rate: 20 },
  { years: 2, rate: 25 },
  { years: 5, rate: 30 },
];
const MONTHS_LONG = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
function moneyBR(v){ return Number(v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" }); }
function fmtDateLongBR(iso){
  if (!iso) return "—";
  const p = String(iso).split("-");
  return `${Number(p[2])} de ${MONTHS_LONG[Number(p[1]) - 1]} de ${p[0]}`;
}
function fmtDateShortBR(iso){
  if (!iso) return "—";
  const p = String(iso).split("-");
  return `${p[2]}/${p[1]}/${p[0]}`;
}
function daysBetweenBR(a, b){
  const pa = String(a).split("-").map(Number), pb = String(b).split("-").map(Number);
  const da = new Date(pa[0], pa[1] - 1, pa[2]), db = new Date(pb[0], pb[1] - 1, pb[2]);
  return Math.round((db - da) / 86400000);
}
function termLabelBR(years){ return years === 1 ? "1 ano" : years + " anos"; }
function escHtml(s){ return String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }

let investorOpen = false;
let investorSeq = 0;
function setInvestorOpen(open){
  investorOpen = open;
  $("investorPanel").classList.toggle("hidden", !open);
  const btn = $("btnInvestorToggle");
  btn.setAttribute("aria-expanded", open ? "true" : "false");
  btn.textContent = open ? "Fechar" : "Meu investimento";
  if (open){
    if (state.phone && !$("invPhone").value) $("invPhone").value = fmtPhone(state.phone);
    if (onlyDigits($("invPhone").value).length >= 10) loadMyInvestor();
  }
}
$("btnInvestorToggle").addEventListener("click", () => setInvestorOpen(!investorOpen));
$("btnInvestor").addEventListener("click", loadMyInvestor);
$("investorWaLink").href = "https://wa.me/" + CONFIG.WHATSAPP + "?text=" + encodeURIComponent(
  "Olá, Barbearia Upgrade! Quero saber mais sobre o Sócio Investidor."
);
async function loadMyInvestor(){
  clearApiError();
  const phone = onlyDigits($("invPhone").value);
  const errEl = $("invError");
  errEl.classList.remove("show"); errEl.textContent = "";
  if (phone.length < 10){
    errEl.textContent = "Informe seu WhatsApp com DDD — é por ele que o investimento é encontrado.";
    errEl.classList.add("show");
    return;
  }
  if (!apiConfigured()){ $("noApi").classList.remove("hidden"); return; }
  const box = $("investorResult");
  box.innerHTML = `<p class="muted">Buscando seu investimento…</p>`;
  const seq = ++investorSeq;
  try {
    const r = await api("getMyInvestor", { phone });
    if (seq !== investorSeq) return; /* resposta de uma busca antiga */
    if (!r.investor){
      box.innerHTML = `<div class="alert">Não encontramos investimento neste WhatsApp. O Sócio Investidor é exclusivo para Sócios Upgrade ativos.</div>
        <p><b>Quer investir na barbearia?</b> Toque em “Quero investir” acima, simule o quanto você vai receber e cadastre-se — ou fale com o barbeiro no balcão ou no WhatsApp.</p>
        <a class="btn btn-gold" href="https://wa.me/${CONFIG.WHATSAPP}?text=${encodeURIComponent("Olá, Barbearia Upgrade! Quero saber mais sobre o Sócio Investidor.")}" target="_blank" rel="noopener">Falar com o barbeiro no WhatsApp</a>`;
      return;
    }
    renderInvestorClient(box, r.investor);
  } catch (e){ box.innerHTML = ""; showApiError(e.message); }
}
function renderInvestorClient(box, inv){
  if (inv.status === "aguardando_pix"){
    box.innerHTML = `<p class="inv-status">Aguardando confirmação do Pix · ${escHtml(inv.name)}</p>
    <p class="inv-big">${moneyBR(inv.amount)}</p>
    <p class="muted">${inv.cotas} ${inv.cotas === 1 ? "cota" : "cotas"} de R$ 100 · faixa de ${termLabelBR(inv.termYears)} · ${inv.ratePercent}% ao ano</p>
    <div class="alert warn">Seu pedido foi registrado. Pague os ${moneyBR(inv.amount)} no Pix abaixo e o Alysson confirma o recebimento — o ciclo começa na confirmação e o primeiro dividendo já tem data marcada.</div>
    ${invPixPanelHtml(inv.amount)}
    <p class="muted">Depois da confirmação, os dividendos trimestrais aparecem aqui.</p>`;
    wireInvPixCopy(box);
    return;
  }
  const active = inv.status === "ativo";
  const today = localToday();
  const daysLeft = inv.endDate ? daysBetweenBR(today, inv.endDate) : null;
  const warn = active && daysLeft !== null && daysLeft <= 90
    ? `<p class="alert warn">${daysLeft < 0
        ? "Seu prazo venceu: fale com a barbearia para renovar por outro prazo ou receber o capital de volta."
        : `Seu prazo vence em ${fmtDateShortBR(inv.endDate)}. No vencimento você pode renovar por outro prazo ou receber o capital de volta — fale com a barbearia.`}</p>`
    : "";
  const next = inv.nextDividend
    ? `<div class="inv-stat"><span>Próximo dividendo</span><b>${moneyBR(inv.nextDividend.amount)}</b><small>até ${fmtDateLongBR(inv.nextDividend.dueDate)}</small></div>`
    : `<div class="inv-stat"><span>Próximo dividendo</span><b>—</b><small>${active ? "todos os dividendos do prazo já foram pagos" : "investimento encerrado"}</small></div>`;
  const divs = (inv.dividends || []).map(d => `<li class="inv-div-row">
      <span><strong>${moneyBR(d.amount)}</strong> · até ${fmtDateShortBR(d.dueDate)}</span>
      <span class="inv-tag ${d.paid ? "inv-tag-paid" : "inv-tag-due"}">${d.paid ? `Recebido${d.paidOn ? ` em ${fmtDateShortBR(d.paidOn)}` : ""} ✓` : "A receber"}</span>
    </li>`).join("");
  box.innerHTML = `<p class="inv-status">${active ? "Investimento ativo" : "Investimento encerrado"} · ${escHtml(inv.name)}</p>
    <p class="inv-big">${moneyBR(inv.amount)}</p>
    <p class="muted">${inv.cotas} ${inv.cotas === 1 ? "cota" : "cotas"} de R$ 100 · faixa de ${termLabelBR(inv.termYears)} · ${inv.ratePercent}% ao ano</p>
    <div class="inv-stats">
      ${next}
      <div class="inv-stat"><span>Dividendos já recebidos</span><b>${moneyBR(inv.dividendsReceived)}</b><small>${inv.dividendsPaid} de ${inv.dividendsTotal} dividendos pagos</small></div>
      <div class="inv-stat"><span>Início do investimento</span><b>${fmtDateShortBR(inv.startDate)}</b></div>
      <div class="inv-stat"><span>${active ? "Capital volta em" : "Capital devolvido"}</span><b>${fmtDateShortBR(inv.capitalReturnedOn || inv.endDate)}</b><small>${active ? `${moneyBR(inv.amount)} no fim do prazo de ${termLabelBR(inv.termYears)}` : `${moneyBR(inv.amount)} devolvidos`}</small></div>
    </div>
    ${warn}
    ${divs ? `<h3 class="inv-div-title">Seus dividendos</h3><ul class="inv-div-list">${divs}</ul>` : ""}`;
}

/* ---------- Sócio Investidor: adesão sozinha (simulador + cadastro) ----------
   Ação pública requestInvestor (backend v9): o próprio cliente pede para
   investir, sem login. O registro fica "aguardando_pix" (sem ciclo, sem
   dividendos) até o Alysson confirmar o recebimento do Pix no admin. O
   simulador espelha o cálculo do backend: 1 cota = R$ 100, dividendo
   trimestral = valor × taxa ÷ 4, datas dia 10 de mar/jun/set/dez. */
const INV_COTA = 100, INV_PAY_DAY = 10, INV_PAY_MONTHS = [3, 6, 9, 12];
function invDividendDates(startIso, years){
  const dates = [];
  let y = Number(startIso.slice(0, 4));
  const y0 = y, m = Number(startIso.slice(5, 7)), d = Number(startIso.slice(8, 10));
  const count = years * 4;
  while (dates.length < count){
    for (const mm of INV_PAY_MONTHS){
      if (dates.length >= count) break;
      if (y === y0 && (mm < m || (mm === m && INV_PAY_DAY <= d))) continue;
      dates.push(y + "-" + String(mm).padStart(2, "0") + "-" + String(INV_PAY_DAY).padStart(2, "0"));
    }
    y++;
  }
  return dates;
}
function invAddYearsIso(iso, years){
  const p = String(iso).split("-").map(Number);
  const d = new Date(p[0], p[1] - 1, p[2]);
  d.setFullYear(d.getFullYear() + years);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function invPixPanelHtml(amount){
  return `<div class="inv-pix-panel">
    <p><b>Pague ${moneyBR(amount)} no Pix</b><br><span class="muted">Chave Pix da Barbearia Upgrade (CNPJ)</span></p>
    <p class="inv-pix-key">${CONFIG.PIX_KEY}</p>
    <button class="btn btn-gold" type="button" data-inv-copy-pix="${CONFIG.PIX_KEY}">Copiar chave Pix</button>
    <p class="muted">Depois de pagar, avise no WhatsApp ou aguarde: o Alysson confirma o recebimento e o investimento fica ativo.</p>
  </div>`;
}
function wireInvPixCopy(scope){
  scope.querySelectorAll("button[data-inv-copy-pix]").forEach(b => b.addEventListener("click", () => {
    const key = b.dataset.invCopyPix;
    const done = () => { const old = b.textContent; b.textContent = "Chave copiada!"; setTimeout(() => { b.textContent = old; }, 1500); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(key).then(done, () => { b.textContent = key; });
    else b.textContent = key;
  }));
}
let invSimTerm = 2;
function invSimValues(){
  const term = INVESTOR_TERMS.find(t => t.years === invSimTerm) || INVESTOR_TERMS[1];
  const cotas = Math.max(0, Math.floor(Number($("invSimCotas").value) || 0));
  const amount = cotas * INV_COTA;
  const div = Math.round(amount * term.rate / 100 / 4 * 100) / 100;
  const today = localToday();
  const end = invAddYearsIso(today, term.years);
  const dates = invDividendDates(today, term.years);
  return { term, cotas, amount, div, end, dates };
}
function renderInvSim(){
  const v = invSimValues();
  const el = $("invSimPreview");
  el.innerHTML = `<div class="inv-sim-box">
    <p><b>${v.cotas} ${v.cotas === 1 ? "cota" : "cotas"}</b> · ${moneyBR(v.amount)} investidos</p>
    <p>Dividendo por trimestre: <b>${moneyBR(v.div)}</b> (${v.term.rate}% ao ano, ${termLabelBR(v.term.years)})</p>
    <p>Primeiro dividendo: <b>${v.dates.length ? fmtDateLongBR(v.dates[0]) : "—"}</b> · ${moneyBR(v.div)}</p>
    ${v.dates.length > 1 ? `<p class="muted">Próximos dividendos: ${v.dates.slice(1).map(fmtDateShortBR).join(" · ")}</p>` : ""}
    <p>Capital volta em <b>${fmtDateLongBR(v.end)}</b>: ${moneyBR(v.amount)}</p>
    <p>No fim você recebe <b>${moneyBR(v.amount + v.div * v.dates.length)}</b> no total (dividendos + capital).</p>
    ${v.cotas < 5 ? `<p class="field-error show">O investimento mínimo é 5 cotas (R$ 500).</p>` : ""}
  </div>`;
}
let investorSignupOpen = false;
function setInvestorSignupOpen(open){
  investorSignupOpen = open;
  $("investorSignupPanel").classList.toggle("hidden", !open);
  const btn = $("btnInvestorSignupToggle");
  btn.setAttribute("aria-expanded", open ? "true" : "false");
  btn.textContent = open ? "Fechar" : "Quero investir";
  if (open){
    if (state.phone && !$("invSignPhone").value) $("invSignPhone").value = fmtPhone(state.phone);
    if (state.name && !$("invSignName").value) $("invSignName").value = state.name;
    renderInvSim();
  }
}
$("btnInvestorSignupToggle").addEventListener("click", () => setInvestorSignupOpen(!investorSignupOpen));

/* ---------- Sócio Investidor: trava — só Sócio Upgrade ativo investe ----------
   Regra do dono (23/12/2026): os dois programas são separados, e o
   investidor é exclusivo para quem já é sócio. O bloco "Quero investir"
   (simulador + formulário + pagamento Pix) só aparece para sócio ativo;
   quem não é sócio vê o portão "Seja Sócio Upgrade antes" com o caminho
   para a seção do sócio. A trava de verdade é o backend (requestInvestor
   recusa não-sócio); aqui é só a experiência. O portão levanta de dois
   jeitos: o WhatsApp do agendamento é de sócio (state.isMember, do
   identifyClient) ou o WhatsApp digitado no próprio portão é de sócio
   (investorIsMember — flag separada, para não mexer no preço do
   agendamento, que usa o telefone do agendamento). */
let investorIsMember = false;
let investorGateSeq = 0;
let investorGateTimer = null;
function refreshInvestorGate(){
  const ok = state.isMember || investorIsMember;
  $("btnInvestorSignupToggle").classList.toggle("hidden", !ok);
  $("investorGatePanel").classList.toggle("hidden", ok);
  if (!ok && investorSignupOpen) setInvestorSignupOpen(false);
}
async function checkInvestorGatePhone(){
  const phone = onlyDigits($("invGatePhone").value);
  const errEl = $("invGateError");
  errEl.classList.remove("show"); errEl.textContent = "";
  if (phone.length < 10){ investorIsMember = false; refreshInvestorGate(); return; }
  if (!apiConfigured()){ $("noApi").classList.remove("hidden"); return; }
  const seq = ++investorGateSeq;
  try {
    const r = await api("identifyClient", { phone });
    if (seq !== investorGateSeq) return; /* resposta de uma digitação antiga */
    const c = r.clients && r.clients[0];
    investorIsMember = !!(c && c.isMember);
    if (investorIsMember){
      if (c.name && !$("invSignName").value) $("invSignName").value = c.name;
      if (!$("invSignPhone").value) $("invSignPhone").value = fmtPhone(phone);
    } else {
      errEl.textContent = "Este WhatsApp ainda não é Sócio Upgrade ativo. Seja sócio primeiro — aproveite os descontos e depois volte aqui.";
      errEl.classList.add("show");
    }
    refreshInvestorGate();
  } catch (e){ showApiError(e.message); }
}
$("invGatePhone").addEventListener("input", () => {
  clearTimeout(investorGateTimer);
  investorGateTimer = setTimeout(checkInvestorGatePhone, 500);
});
document.querySelectorAll(".inv-term-chips .term-chip").forEach(b => b.addEventListener("click", () => {
  document.querySelectorAll(".inv-term-chips .term-chip").forEach(x => x.classList.remove("selected"));
  b.classList.add("selected");
  invSimTerm = Number(b.dataset.years);
  renderInvSim();
}));
$("invSimCotas").addEventListener("input", renderInvSim);
$("invSignCpf").addEventListener("input", e => {
  let d = onlyDigits(e.target.value).slice(0, 11);
  if (d.length > 9) d = d.replace(/(\d{3})(\d{3})(\d{3})(\d{0,2})/, "$1.$2.$3-$4");
  else if (d.length > 6) d = d.replace(/(\d{3})(\d{3})(\d{0,3})/, "$1.$2.$3");
  else if (d.length > 3) d = d.replace(/(\d{3})(\d{0,3})/, "$1.$2");
  e.target.value = d;
});
$("btnInvestorSignup").addEventListener("click", submitInvestorSignup);
/* Termos do Sócio Investidor (25/12/2026): o cliente abre os termos,
   lê e marca "Li e concordo" — sem o aceite, o botão de investir fica
   travado na tela e o servidor também recusa o cadastro. */
function setInvTermsOpen(open){
  const ov = $("inv-terms-overlay");
  if (ov) ov.classList.toggle("hidden", !open);
}
$("btnInvTerms").addEventListener("click", () => setInvTermsOpen(true));
$("btnInvTermsClose").addEventListener("click", () => setInvTermsOpen(false));
$("inv-terms-overlay").addEventListener("click", (e) => { if (e.target === e.currentTarget) setInvTermsOpen(false); });
$("btnInvTermsAgree").addEventListener("click", () => {
  const chk = $("invTermsCheck");
  if (chk){ chk.checked = true; chk.dispatchEvent(new Event("change")); }
  setInvTermsOpen(false);
});
$("invTermsCheck").addEventListener("change", (e) => { $("btnInvestorSignup").disabled = !e.target.checked; });
async function submitInvestorSignup(){
  clearApiError();
  const errEl = $("invSignError");
  errEl.classList.remove("show"); errEl.textContent = "";
  const v = invSimValues();
  const name = $("invSignName").value.trim();
  const phone = onlyDigits($("invSignPhone").value);
  const cpf = onlyDigits($("invSignCpf").value);
  const pixKey = $("invSignPixKey").value.trim();
  if (!name){ errEl.textContent = "Informe seu nome completo."; errEl.classList.add("show"); return; }
  if (phone.length < 10){ errEl.textContent = "Informe seu WhatsApp com DDD."; errEl.classList.add("show"); return; }
  if (cpf.length !== 11){ errEl.textContent = "Informe seu CPF (11 dígitos) — ele é obrigatório no contrato."; errEl.classList.add("show"); return; }
  if (pixKey.replace(/\s+/g, "").length < 5){ errEl.textContent = "Informe a sua chave Pix (CPF, CNPJ, e-mail, telefone ou chave aleatória) — é nela que você vai receber os dividendos e o capital."; errEl.classList.add("show"); return; }
  if (v.cotas < 5){ errEl.textContent = "O investimento mínimo é 5 cotas (R$ 500)."; errEl.classList.add("show"); return; }
  if (!($("invTermsCheck") && $("invTermsCheck").checked)){ errEl.textContent = "Para concluir, abra os Termos do Sócio Investidor, leia e marque \"Li e concordo\"."; errEl.classList.add("show"); return; }
  if (!apiConfigured()){ $("noApi").classList.remove("hidden"); return; }
  const btn = $("btnInvestorSignup");
  btn.disabled = true;
  const box = $("investorSignupResult");
  box.innerHTML = `<p class="muted">Enviando seu pedido…</p>`;
  try {
    const r = await api("requestInvestor", { phone, name, cpf, pixKey, amount: v.amount, termYears: v.term.years, termsAccepted: true });
    box.innerHTML = `<div class="alert ok">Pedido registrado, ${escHtml(name)}! Agora pague os ${moneyBR(r.amount)} no Pix abaixo. O investimento fica ativo assim que o Alysson confirmar o recebimento — o ciclo começa na confirmação.</div>
      ${invPixPanelHtml(r.amount)}
      <p class="inv-status">Aguardando confirmação do Pix</p>
      <p class="muted">${v.cotas} ${v.cotas === 1 ? "cota" : "cotas"} de R$ 100 · faixa de ${termLabelBR(v.term.years)} · ${v.term.rate}% ao ano · dividendo de ${moneyBR(v.div)} por trimestre · capital de volta no fim do prazo.</p>`;
    wireInvPixCopy(box);
    $("invSignName").value = ""; $("invSignPhone").value = ""; $("invSignCpf").value = ""; $("invSignPixKey").value = "";
    if ($("invTermsCheck")) $("invTermsCheck").checked = false;
  } catch (e){
    box.innerHTML = "";
    errEl.textContent = e.message;
    errEl.classList.add("show");
  } finally {
    btn.disabled = !($("invTermsCheck") && $("invTermsCheck").checked);
  }
}

/* ---------- início ---------- */
(function init(){
  if (!apiConfigured()) $("noApi").classList.remove("hidden");
  renderServices(); renderDays(); renderTimes(); updateSummary();
  refreshInvestorGate(); /* portão "Seja Sócio Upgrade antes" até identificar sócio */
  loadVipOfMonth(); // fire-and-forget: não bloqueia o resto da página
  loadVipRanking(); // fire-and-forget: o 2º/3º só aparecem se o ranking vier
})();
