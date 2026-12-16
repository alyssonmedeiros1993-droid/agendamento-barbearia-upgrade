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

const state = {
  staffToken: sessionStorage.getItem("upgrade_staff_token") || "",
  staffDate: new Date().toISOString().slice(0, 10),
};
const $ = id => document.getElementById(id);
function money(v){ return "R$ " + Number(v || 0).toFixed(0); }
function onlyDigits(v){ return (v || "").replace(/\D/g, ""); }
function fmtPhone(d){ d = onlyDigits(d); if (d.length === 11) return `(${d.slice(0,2)}) ${d.slice(2,7)}-${d.slice(7)}`; return d; }
function addMinutes(hhmm, min){
  const [h, m] = hhmm.split(":").map(Number);
  const t = h * 60 + m + min;
  return String(Math.floor(t / 60)).padStart(2, "0") + ":" + String(t % 60).padStart(2, "0");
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
  if (state.staffToken){ $("pinCard").classList.add("hidden"); $("staffArea").classList.remove("hidden"); loadStaff(); }
})();
