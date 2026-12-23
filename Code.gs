/**
 * Barbearia Upgrade — Backend do agendamento externo
 * Google Apps Script + Google Sheet (banco de dados gratuito)
 *
 * COMO INSTALAR: ver SETUP.md (passo a passo).
 * Resumo: crie uma planilha, cole este arquivo em Extensões > Apps Script,
 * rode seedData() uma vez, implante como Aplicativo da Web (acesso: Qualquer
 * pessoa) e cole a URL em CONFIG.API_URL no index.html.
 *
 * Abas da planilha (criadas sozinhas na primeira execução):
 *   Config       chave | valor            (pin, preços, taxa, chave Pix)
 *   Clients      phone | name | cpf | createdAt
 *   Members      phone | name | cpf | startDate | expiresOn | feeCents | feePending | createdAt
 *   Appointments id | date | time | minutes | phone | name | services | total | full | status | paid | paymentMethod | reminderMinutes | reminderSent | createdAt
 *   Blocks       id | date | start | end | reason | createdAt
 *   Caixa        id | date | kind | appointmentId | phone | name | amount | method | note | createdAt
 *                kind: "abertura" | "recebimento" | "fechamento" (v7)
 *
 * v8 (22/12/2026, auditoria 22/12): A1 confirmar Pix idempotente (duplo
 * clique = 1 ano só; ciclo conta da confirmação se pendente, do vencimento
 * vigente se renovação de sócio ativo); A2 pedido de sócio NÃO concede ciclo
 * (pendente sem expiresOn); A3 createMember recusa telefone já sócio; A4
 * renovação antecipada R$ 159 só para sócio ATIVO e só 60 dias corridos;
 * A5 updateMember edita expiresOn direto e editar startDate não reescreve o
 * vencimento; M1 remarcar comanda paga move o recebimento; M2 cancelar
 * comanda paga remove o recebimento e setPayment recusa dia fechado; M3
 * savedThisYear só ano corrente, só concluído E pago; M4 datas de sócio no
 * fuso da planilha; M5 serviço desconhecido é erro; M6 resumo do dia soma
 * só UMA abertura (a vigente); M7 apagar recebimento desfaz o pagamento;
 * B1 upsert de recebimento sem duplicata; B2 identifyClient devolve sócio
 * mesmo sem linha em Clients; B3 nada antes das 9h; B10 reopenCaixa exige
 * caixa aberto, getCaixaDay valida a data, combo absorve corte/barba,
 * changePin invalida tokens antigos, renewMember_ tolera startDate vazio.
 * M10 (PIN 1234): encerrado por decisão do dono 22/12 — nada muda no PIN.
 *
 * Segurança: o PIN do barbeiro é conferido AQUI (verifyPin gera um token
 * de sessão). Nunca confie no PIN conferido só no navegador.
 * Preços: o servidor recalcula o preço de cada comanda — o valor que vem
 * do navegador nunca é aceito sem conferência.
 */

// ---------- preços e regras (idênticos aos do app.js) ----------
var PRICES = {
  avulso:      { corte: 50, barba: 50, combo: 100, sobrancelha: 20, progressiva: 80 },
  socioSegTer: { corte: 30, barba: 30, combo: 50,  sobrancelha: 10, progressiva: 80 },
  socioQuaDom: { corte: 40, barba: 40, combo: 70,  sobrancelha: 10, progressiva: 80 },
};
var DURATIONS = { corte: 30, barba: 30, combo: 60, sobrancelha: 30, progressiva: 30 };
var FEE_CENTS = 19900, EARLY_CENTS = 15900; // R$ 199/ano; renovação antecipada R$ 159
var PIX_KEY = "62.000.184/0001-47";
var DEFAULT_PIN = "1234"; // PIN inicial — troque em Ajustes no primeiro acesso

// ---------- utilidades de planilha ----------
function ss_(){ return SpreadsheetApp.getActiveSpreadsheet(); }
function sheet_(name, headers){
  var sh = ss_().getSheetByName(name);
  if (!sh){ sh = ss_().insertSheet(name); sh.appendRow(headers); }
  return sh;
}
function rows_(name){
  var sh = sheet_(name, HEADERS[name]);
  var vals = sh.getDataRange().getValues();
  var head = vals[0], out = [];
  for (var i = 1; i < vals.length; i++){
    var o = {}; for (var j = 0; j < head.length; j++) o[head[j]] = normVal_(vals[i][j]);
    o._row = i + 1; out.push(o);
  }
  return out;
}
/* A planilha devolve números e datas como tipos nativos (telefone vira
   número, data vira Date), e o resto do código compara texto. Sem esta
   normalização, a comparação de datas falhava sempre: nenhum
   agendamento aparecia na lista e nenhum horário parecia ocupado —
   foi isso que esvaziou a agenda do barbeiro e deixou duplicar
   o mesmo horário. Data vira "AAAA-MM-DD" no horário local. */
function normVal_(v){
  if (Object.prototype.toString.call(v) === "[object Date]" && !isNaN(v)){
    // A data/hora que a planilha MOSTRA depende do fuso da planilha.
    // Formatar no fuso da planilha (e não no do script) evita que um
    // agendamento de 22/12 vire 21/12 por diferença de fuso.
    var tz = ss_().getSpreadsheetTimeZone() || "America/Sao_Paulo";
    // Hora sozinha a planilha guarda como 30/12/1899 + hora: vira "HH:MM".
    if (Utilities.formatDate(v, tz, "yyyy-MM-dd") === "1899-12-30"){
      return Utilities.formatDate(v, tz, "HH:mm");
    }
    return Utilities.formatDate(v, tz, "yyyy-MM-dd");
  }
  return v;
}
function dateStr_(v){
  var s = normVal_(v);
  if (typeof s === "string" && /^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  return String(s || "");
}
function append_(name, obj){
  var sh = sheet_(name, HEADERS[name]);
  sh.appendRow(HEADERS[name].map(function(h){ return obj[h] === undefined ? "" : obj[h]; }));
}
function updateRow_(name, rowNum, obj){
  var sh = sheet_(name, HEADERS[name]);
  var head = HEADERS[name];
  for (var j = 0; j < head.length; j++){
    if (obj[head[j]] !== undefined) sh.getRange(rowNum, j + 1).setValue(obj[head[j]]);
  }
}
var HEADERS = {
  Config: ["key", "value"],
  Clients: ["phone", "name", "cpf", "createdAt"],
  Members: ["phone", "name", "cpf", "startDate", "expiresOn", "feeCents", "feePending", "createdAt"],
  Appointments: ["id", "date", "time", "minutes", "phone", "name", "services", "total", "full", "status", "paid", "paymentMethod", "reminderMinutes", "reminderSent", "createdAt"],
  Blocks: ["id", "date", "start", "end", "reason", "createdAt"],
  Caixa: ["id", "date", "kind", "appointmentId", "phone", "name", "amount", "method", "note", "createdAt"],
};
function cfg_(key, def){
  var found = rows_("Config").filter(function(r){ return r.key === key; });
  return found.length ? found[0].value : def;
}
function setCfg_(key, value){
  var all = rows_("Config");
  for (var i = 0; i < all.length; i++) if (all[i].key === key){ updateRow_("Config", all[i]._row, { value: value }); return; }
  append_("Config", { key: key, value: value });
}
function ensureConfig_(){
  sheet_("Config", HEADERS.Config);
  if (cfg_("pin", "") === "") setCfg_("pin", DEFAULT_PIN);
  if (cfg_("pixKey", "") === "") setCfg_("pixKey", PIX_KEY);
  if (cfg_("feeCents", "") === "") setCfg_("feeCents", FEE_CENTS);
  if (cfg_("earlyCents", "") === "") setCfg_("earlyCents", EARLY_CENTS);
}
/* Preços e taxa lidos da aba Config (o app pode alterá-los em Ajustes);
   sem valor salvo, valem as constantes acima — o comportamento não muda. */
function prices_(){
  try { var p = JSON.parse(cfg_("prices", "")); if (p && p.avulso && p.socioSegTer && p.socioQuaDom) return p; } catch (e){}
  return PRICES;
}
function feeCents_(){ return Number(cfg_("feeCents", FEE_CENTS)) || FEE_CENTS; }
function earlyCents_(){ return Number(cfg_("earlyCents", EARLY_CENTS)) || EARLY_CENTS; }
function onlyDigits_(v){ return String(v || "").replace(/\D/g, ""); }
function isSegTer_(dateStr){ var w = new Date(dateStr + "T12:00:00").getDay(); return w === 1 || w === 2; }
function toMin_(s){ var p = String(s).split(":"); return Number(p[0]) * 60 + Number(p[1]); }
function overlaps_(aStart, aMin, bStart, bMin){ return toMin_(aStart) < toMin_(bStart) + bMin && toMin_(bStart) < toMin_(aStart) + aMin; }
function normalizeServices_(services){
  var s = services.slice();
  // Sem duplicata: ["corte","corte"] não é dois cortes.
  s = s.filter(function(x, i){ return s.indexOf(x) === i; });
  /* v8 (B10): "combo" já inclui corte+barba — ["combo","barba"] (ou
     ["combo","corte"]) cobraria a barba duas vezes. Escolha: fica só o
     combo; a barba avulsa some da comanda. */
  if (s.indexOf("combo") >= 0){
    s = s.filter(function(x){ return x !== "corte" && x !== "barba"; });
    if (s.indexOf("combo") < 0) s.push("combo");
    return s;
  }
  if (s.indexOf("corte") >= 0 && s.indexOf("barba") >= 0){
    s = s.filter(function(x){ return x !== "corte" && x !== "barba"; }); s.push("combo");
  }
  return s;
}
function priceComanda_(services, isMember, dateStr){
  if (!Array.isArray(services)) throw new Error("Serviços inválidos.");
  var P = prices_();
  var table = !isMember ? P.avulso : (isSegTer_(dateStr) ? P.socioSegTer : P.socioQuaDom);
  var norm = normalizeServices_(services), total = 0, full = 0, minutes = 0;
  /* v8 (M5): serviço desconhecido é ERRO, nunca NaN. Antes, um nome
     errado somava undefined e o total virava NaN sem ninguém perceber. */
  norm.forEach(function(s){
    if (table[s] === undefined || P.avulso[s] === undefined || DURATIONS[s] === undefined) throw new Error("Serviço desconhecido: " + s);
    total += table[s]; full += P.avulso[s]; minutes += DURATIONS[s];
  });
  return { services: norm, total: total, full: full, saving: full - total, minutes: minutes };
}
/* v8 (B3): nada antes das 9h — nem criar, nem remarcar, nem editar. */
function assertOpenHour_(time){
  if (!/^\d{1,2}:\d{2}$/.test(String(time || ""))) throw new Error("Horário inválido.");
  if (toMin_(time) < 9 * 60) throw new Error("A barbearia abre às 9h. Escolha um horário a partir das 9h.");
}
function memberFor_(phone){
  var all = rows_("Members").filter(function(m){ return onlyDigits_(m.phone) === onlyDigits_(phone); });
  if (!all.length) return null;
  var m = all[0];
  var today = new Date(); today.setHours(0, 0, 0, 0);
  var exp = m.expiresOn ? new Date(dateStr_(m.expiresOn) + "T12:00:00") : null;
  m.active = !!exp && exp >= today && feePaid_(m);
  m.expired = !!exp && exp < today;
  return m;
}
/* Dias corridos até o vencimento (negativo se já venceu; null sem data).
   Usado para o contador de sócio ("faltam N dias") e para a janela de
   renovação antecipada (60 dias). */
function daysLeft_(expiresOn){
  if (!expiresOn) return null;
  var exp = new Date(dateStr_(expiresOn) + "T12:00:00");
  if (isNaN(exp)) return null;
  var today = new Date(); today.setHours(0, 0, 0, 0);
  exp.setHours(0, 0, 0, 0);
  return Math.round((exp - today) / 86400000);
}
/* v8 (M4): datas de sócio no fuso da planilha, nunca toISOString (UTC).
   Um pedido feito às 22h em Assu não pode virar o dia seguinte. */
function sheetTz_(){ return ss_().getSpreadsheetTimeZone() || "America/Sao_Paulo"; }
function todayStr_(){ return Utilities.formatDate(new Date(), sheetTz_(), "yyyy-MM-dd"); }
function fmtDate_(d){ return Utilities.formatDate(d, sheetTz_(), "yyyy-MM-dd"); }
function currentYear_(){ return Utilities.formatDate(new Date(), sheetTz_(), "yyyy"); }
function addYears_(dateStr, n){
  var d = new Date(dateStr + "T12:00:00");
  d.setFullYear(d.getFullYear() + n);
  return fmtDate_(d);
}
/* Valida "AAAA-MM-DD" de verdade (mês 01-12, dia existente no mês). */
function validDateStr_(s){
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s || ""))) return false;
  var p = String(s).split("-");
  var d = new Date(s + "T12:00:00");
  return !isNaN(d) && d.getFullYear() === Number(p[0]) && d.getMonth() + 1 === Number(p[1]) && d.getDate() === Number(p[2]);
}
/* Valida "AAAA-MM" de verdade (mês 01-12). */
function validMonthStr_(s){
  if (!/^\d{4}-\d{2}$/.test(String(s || ""))) return false;
  var mm = Number(String(s).split("-")[1]);
  return mm >= 1 && mm <= 12;
}
function feePaid_(m){ return !String(m.feePending).toLowerCase().match(/true|sim|1/); }
/* v8 (M3): economia SÓ do ano corrente (calendário, fuso da planilha) e SÓ
   de comandas concluídas E pagas. Antes somava o histórico vitalício e
   comandas não pagas — o aviso de renovação do ex-sócio mostrava um
   número vitalício como se fosse "no último ano". */
function savedThisYear_(phone){
  var year = currentYear_();
  return rows_("Appointments").filter(function(a){
    return onlyDigits_(a.phone) === onlyDigits_(phone) && a.status === "concluido" &&
      String(a.paid).toLowerCase().match(/true|sim|1/) &&
      String(dateStr_(a.date)).slice(0, 4) === year;
  }).reduce(function(s, a){ return s + (Number(a.full) - Number(a.total)); }, 0);
}
/* v8 (B10): tokens carregam a geração (epoch) da Config. Trocar o PIN
   (changePin) avança a geração e invalida TODOS os tokens antigos — uma
   sessão aberta não sobrevive à troca. Tokens da v7 (sem geração) são
   recusados: depois do deploy da v8 é preciso entrar com o PIN de novo. */
function tokenEpoch_(){ return String(cfg_("tokenEpoch", "0")); }
function token_(){ return "tok_" + tokenEpoch_() + "_" + Utilities.getUuid().replace(/-/g, ""); }
function checkToken_(t){
  if (!t) return false;
  var parts = String(t).split("_");
  if (parts.length < 3 || parts[0] !== "tok") return false;
  if (parts[1] !== tokenEpoch_()) return false;
  var cache = CacheService.getScriptCache();
  return cache.get("staff_" + t) === "1";
}

// ---------- entrada HTTP ----------
function doGet(e){
  return json_({ ok: true, service: "Barbearia Upgrade — agendamento", version: 8 });
}
function doPost(e){
  try {
    ensureConfig_();
    var body = JSON.parse(e.postData.contents || "{}");
    var out = route_(body);
    return json_(out);
  } catch (err){
    return json_({ ok: false, error: String(err && err.message || err) });
  }
}
function json_(obj){
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

// ---------- roteador de ações ----------
function route_(b){
  var action = b.action;
  if (action === "getPublicSettings"){
    return { ok: true, prices: prices_(), fee: feeCents_() / 100, earlyRenewal: earlyCents_() / 100, pixKey: cfg_("pixKey", PIX_KEY), openHour: 9, closeHour: 21 };
  }
  if (action === "identifyClient"){
    var phone = onlyDigits_(b.phone);
    var clients = rows_("Clients").filter(function(c){ return onlyDigits_(c.phone) === phone; });
    var m = memberFor_(phone);
    /* v8 (M3): economia do ano corrente, só concluído E pago. */
    var saved = m ? savedThisYear_(phone) : 0;
    var memberInfo = function(c){ return { name: c.name, phone: c.phone, isMember: !!(m && m.active), memberSince: m ? m.startDate : null, expiresOn: m ? dateStr_(m.expiresOn) : null, daysLeft: m ? daysLeft_(m.expiresOn) : null, saved: saved }; };
    var list = clients.map(memberInfo);
    /* v8 (B2): telefone sócio sem linha em Clients não some — devolve a
       informação de sócio/economia com o nome que está em Members. */
    if (!list.length && m) list.push(memberInfo({ name: m.name, phone: m.phone }));
    return { ok: true, clients: list };
  }
  if (action === "listAvailability"){
    var occ = rows_("Appointments").filter(function(a){
      return dateStr_(a.date) >= b.from && dateStr_(a.date) <= b.to && (a.status === "agendado" || a.status === "concluido");
    }).map(function(a){ return { date: a.date, time: a.time, minutes: Number(a.minutes) || 30 }; });
    var blocks = rows_("Blocks").filter(function(x){ return dateStr_(x.date) >= b.from && dateStr_(x.date) <= b.to; })
      .map(function(x){ return { date: x.date, time: x.start, minutes: toMin_(x.end) - toMin_(x.start) }; });
    return { ok: true, occupied: occ.concat(blocks) };
  }
  if (action === "createAppointment") return createAppointment_(b);
  if (action === "listMyAppointments"){
    var mine = rows_("Appointments").filter(function(a){
      return onlyDigits_(a.phone) === onlyDigits_(b.phone) && (a.status === "agendado" || a.status === "concluido");
    }).sort(function(x, y){ return (x.date + x.time) < (y.date + y.time) ? -1 : 1; });
    return { ok: true, appointments: mine.map(fmtAppt_) };
  }
  if (action === "confirmMyAppointment") return myAppt_(b, { status: "concluido" });
  if (action === "cancelMyAppointment")  return myAppt_(b, { status: "cancelado" });
  if (action === "rescheduleMyAppointment"){
    var a = findAppt_(b.id);
    if (!a || onlyDigits_(a.phone) !== onlyDigits_(b.phone)) throw new Error("Agendamento não encontrado.");
    assertOpenHour_(b.time);
    var m2 = memberFor_(a.phone);
    var p = priceComanda_(JSON.parse(a.services), !!(m2 && m2.active), b.date);
    if (!slotFree_(b.date, b.time, p.minutes, b.id)) return { ok: true, conflict: true };
    /* v8 (M1): comanda paga remarcada move o recebimento para a nova data. */
    moveRecebimentoSePago_(a, b.date, p.total);
    updateRow_("Appointments", a._row, { date: b.date, time: b.time, minutes: p.minutes, total: p.total, full: p.full });
    return { ok: true };
  }
  if (action === "requestMembership"){
    var cpf = onlyDigits_(b.cpf);
    if (cpf.length !== 11) throw new Error("CPF inválido.");
    var ex = memberFor_(b.phone);
    var fee = feeCents_(), early = false;
    /* v8 (A4): renovação antecipada R$ 159 só para sócio ATIVO (vigente E
       pago) e só nos 60 dias corridos antes do vencimento — o mesmo
       critério de daysLeft_ que listMembers usa, para não discordar na
       borda. Sócio vencido, pendente ou fora da janela paga R$ 199. */
    if (ex && ex.active){
      var dl = daysLeft_(ex.expiresOn);
      if (dl !== null && dl >= 0 && dl <= 60){ fee = earlyCents_(); early = true; }
    }
    var clients = rows_("Clients").filter(function(c){ return onlyDigits_(c.phone) === onlyDigits_(b.phone); });
    if (!clients.length) append_("Clients", { phone: onlyDigits_(b.phone), name: b.name, cpf: cpf, createdAt: new Date().toISOString() });
    if (ex) updateRow_("Members", ex._row, { feePending: true, feeCents: fee });
    else {
      /* v8 (A2): o pedido NÃO concede ciclo — pendente nasce SEM vencimento
         (expiresOn vazio) e sem início de ciclo. O ciclo de 1 ano só é
         definido na confirmação do Pix (renewMember_, A1). Pendente sem
         vencimento aparece como "Aguardando Pix", sem data e sem contagem. */
      append_("Members", { phone: onlyDigits_(b.phone), name: b.name, cpf: cpf, startDate: "", expiresOn: "", feeCents: fee, feePending: true, createdAt: new Date().toISOString() });
    }
    return { ok: true, amount: fee / 100, earlyRenewal: early, pixKey: cfg_("pixKey", PIX_KEY) };
  }
  if (action === "verifyPin"){
    if (String(b.pin) !== String(cfg_("pin", DEFAULT_PIN))) throw new Error("PIN incorreto.");
    var t = token_();
    CacheService.getScriptCache().put("staff_" + t, "1", 21600); // 6 h
    return { ok: true, token: t };
  }
  if (action === "changePin"){
    if (!checkToken_(b.token)) throw new Error("Sessão expirada. Entre com o PIN de novo.");
    if (!/^\d{4,8}$/.test(String(b.newPin))) throw new Error("O PIN tem de 4 a 8 dígitos.");
    setCfg_("pin", String(b.newPin));
    /* v8 (B10): trocar o PIN invalida os tokens antigos (todas as sessões
       abertas, inclusive a atual — entre de novo com o PIN novo). */
    setCfg_("tokenEpoch", String(Number(tokenEpoch_()) + 1));
    return { ok: true };
  }
  // --- ação pública do Caixa (v7): NÃO exige token e NUNCA devolve telefone ---
  if (action === "getVipOfMonth"){
    var vMonth = b.month ? String(b.month).slice(0, 7) : currentMonth_();
    if (!validMonthStr_(vMonth)) throw new Error("Informe o mês (AAAA-MM).");
    var top = caixaTopSpenders_(vMonth);
    if (!top.length) return { ok: true, month: vMonth, name: null, total: 0 };
    return { ok: true, month: vMonth, name: top[0].name, total: top[0].total };
  }
  // --- ações do barbeiro (exigem token) ---
  if (!checkToken_(b.token)) throw new Error("Sessão expirada. Entre com o PIN de novo.");
  if (action === "listAppointments"){
    var list = rows_("Appointments").filter(function(a){ return dateStr_(a.date) >= b.from && dateStr_(a.date) <= b.to; })
      .sort(function(x, y){ return (x.date + x.time) < (y.date + y.time) ? -1 : 1; });
    return { ok: true, appointments: list.map(fmtAppt_) };
  }
  if (action === "listMembers"){
    var ms = rows_("Members").map(function(m){
      /* v8 (M3): "economizou esse ano" soma só o ano corrente, só
         concluído E pago — nunca o histórico vitalício. */
      var saved = savedThisYear_(m.phone);
      var dl = daysLeft_(m.expiresOn);
      var isActive = !!(memberFor_(m.phone) && memberFor_(m.phone).active);
      /* Renovação antecipada (20% off, R$ 159) só para sócio ativo e só
         nos 60 dias antes de vencer. Fora da janela, ou vencido, é R$ 199. */
      var earlyR = isActive && dl !== null && dl >= 0 && dl <= 60;
      return { name: m.name, phone: m.phone, expiresOn: m.expiresOn, daysLeft: dl, isMember: isActive, earlyRenewal: earlyR, renewalFee: earlyR ? earlyCents_() / 100 : feeCents_() / 100, feePending: String(m.feePending).toLowerCase().match(/true|sim|1/) ? true : false, savedThisYear: saved };
    });
    return { ok: true, members: ms };
  }
  if (action === "listBlocks"){
    return { ok: true, blocks: rows_("Blocks").filter(function(x){ return x.date >= b.from && x.date <= b.to; }).map(function(x){ return { id: x.id, date: x.date, start: x.start, end: x.end, reason: x.reason }; }) };
  }
  if (action === "createBlock"){
    if (!b.reason) throw new Error("Bloquear exige um motivo.");
    var clash = rows_("Appointments").some(function(a){
      return a.date === b.date && (a.status === "agendado" || a.status === "concluido") &&
        overlaps_(a.time, Number(a.minutes) || 30, b.start, toMin_(b.end) - toMin_(b.start));
    });
    if (clash) throw new Error("Já existe um agendamento nesse intervalo.");
    append_("Blocks", { id: Utilities.getUuid(), date: b.date, start: b.start, end: b.end, reason: b.reason, createdAt: new Date().toISOString() });
    return { ok: true };
  }
  if (action === "deleteBlock"){
    var bl = rows_("Blocks").filter(function(x){ return String(x.id) === String(b.id); });
    if (bl.length) ss_().getSheetByName("Blocks").deleteRow(bl[0]._row);
    return { ok: true };
  }
  if (action === "setStatus"){
    var ap = findAppt_(b.id); if (!ap) throw new Error("Agendamento não encontrado.");
    updateRow_("Appointments", ap._row, { status: b.status });
    /* v8 (M2): cancelar comanda paga remove o recebimento do caixa e
       desfaz o pagamento — pago sem recebimento não existe. */
    if (b.status === "cancelado") cancelPaidAppt_(ap);
    return { ok: true };
  }
  if (action === "setPayment"){
    var ap2 = findAppt_(b.id); if (!ap2) throw new Error("Agendamento não encontrado.");
    /* v8 (M2): não recebe em dia já fechado — o fechamento congela o total
       do dia. Para receber depois do fechamento, reabra o caixa primeiro. */
    if (b.paid && caixaDaySummary_(dateStr_(ap2.date)).fechado) throw new Error("Caixa do dia " + dateStr_(ap2.date) + " já fechado. Reabra o caixa para receber.");
    updateRow_("Appointments", ap2._row, { paid: !!b.paid, paymentMethod: b.method || "" });
    // Gancho do Caixa (v7): pago -> cria/atualiza o recebimento; desfeito -> apaga.
    if (b.paid) caixaUpsertRecebimento_(ap2, b.method || ap2.paymentMethod || "");
    else caixaRemoveRecebimento_(ap2.id);
    return { ok: true };
  }
  if (action === "confirmMemberPayment") return renewMember_(b.phone, "confirm");
  // --- operações de barbeiro que só existiam no app Muse (v5) ---
  if (action === "updateAppointment"){
    var ua = findAppt_(b.id); if (!ua) throw new Error("Agendamento não encontrado.");
    var newPhone = b.phone !== undefined ? onlyDigits_(b.phone) : onlyDigits_(ua.phone);
    var newName = b.name !== undefined ? b.name : ua.name;
    var newDate = b.date || dateStr_(ua.date);
    var newTime = b.time || String(ua.time);
    assertOpenHour_(newTime);
    var newServices = b.services || JSON.parse(ua.services || "[]");
    var um = memberFor_(newPhone);
    var pp = priceComanda_(newServices, !!(um && um.active), newDate);
    if (!slotFree_(newDate, newTime, pp.minutes, b.id)) return { ok: true, conflict: true };
    var patch = { phone: newPhone, name: newName, date: newDate, time: newTime,
      services: JSON.stringify(pp.services), total: pp.total, full: pp.full, minutes: pp.minutes };
    if (b.reminderMinutes !== undefined) patch.reminderMinutes = b.reminderMinutes === null ? "" : b.reminderMinutes;
    if (b.paymentMethod !== undefined) patch.paymentMethod = b.paymentMethod;
    /* v8 (M1): se a comanda já foi paga, o recebimento MOVE para a nova
       data (e atualiza total/nome/telefone/método). Recusa se o dia de
       origem ou o dia de destino já estiver fechado. */
    moveRecebimentoSePago_(ua, newDate, pp.total, newName, newPhone, b.paymentMethod);
    updateRow_("Appointments", ua._row, patch);
    return { ok: true };
  }
  if (action === "deleteAppointment"){
    var da = findAppt_(b.id); if (!da) throw new Error("Agendamento não encontrado.");
    ss_().getSheetByName("Appointments").deleteRow(da._row);
    // Gancho do Caixa (v7): apagar a comanda apaga o recebimento dela.
    caixaRemoveRecebimento_(da.id);
    return { ok: true };
  }
  // --- Caixa (v7): todas exigem token, exceto getVipOfMonth (pública, acima) ---
  if (action === "openCaixa"){
    var oDate = dateStr_(b.date);
    if (!validDateStr_(oDate)) throw new Error("Informe a data (AAAA-MM-DD).");
    var initial = Number(b.initialAmount);
    if (isNaN(initial) || initial < 0) throw new Error("Informe o saldo inicial.");
    if (caixaRows_(oDate).some(function(r){ return r.kind === "abertura"; })) throw new Error("Caixa já aberto.");
    append_("Caixa", { id: Utilities.getUuid(), date: oDate, kind: "abertura", appointmentId: "", phone: "", name: "", amount: initial, method: "", note: "", createdAt: new Date().toISOString() });
    // Backfill: comandas já pagas dessa data sem linha de recebimento entram no caixa.
    var haveRec = {};
    rows_("Caixa").forEach(function(r){ if (r.kind === "recebimento") haveRec[String(r.appointmentId)] = true; });
    rows_("Appointments").forEach(function(a){
      if (dateStr_(a.date) !== oDate) return;
      if (!String(a.paid).toLowerCase().match(/true|sim|1/)) return;
      if (!haveRec[String(a.id)]) caixaUpsertRecebimento_(a);
    });
    return { ok: true, day: caixaDaySummary_(oDate) };
  }
  if (action === "closeCaixa"){
    var cDate = dateStr_(b.date);
    if (!validDateStr_(cDate)) throw new Error("Informe a data (AAAA-MM-DD).");
    var cDay = caixaDaySummary_(cDate);
    if (!cDay.aberto) throw new Error("Caixa não aberto.");
    if (cDay.fechado) throw new Error("Caixa já fechado.");
    var tz = ss_().getSpreadsheetTimeZone() || "America/Sao_Paulo";
    var hhmm = Utilities.formatDate(new Date(), tz, "HH:mm");
    append_("Caixa", { id: Utilities.getUuid(), date: cDate, kind: "fechamento", appointmentId: "", phone: "", name: "", amount: cDay.total, method: "", note: "Fechado às " + hhmm + " · " + cDay.countRecebimentos + " comandas · total R$ " + cDay.total, createdAt: new Date().toISOString() });
    return { ok: true, day: caixaDaySummary_(cDate) };
  }
  if (action === "reopenCaixa"){
    var rDate = dateStr_(b.date);
    if (!validDateStr_(rDate)) throw new Error("Informe a data (AAAA-MM-DD).");
    /* v8 (B10): reabrir exige caixa aberto — sem abertura não há o que reabrir. */
    if (!caixaDaySummary_(rDate).aberto) throw new Error("Caixa não aberto.");
    var cSh = ss_().getSheetByName("Caixa");
    if (cSh){
      var fech = rows_("Caixa").filter(function(r){ return dateStr_(r.date) === rDate && r.kind === "fechamento"; });
      fech.sort(function(a, b){ return b._row - a._row; }); // apaga de baixo para cima
      fech.forEach(function(r){ cSh.deleteRow(r._row); });
    }
    return { ok: true, day: caixaDaySummary_(rDate) };
  }
  if (action === "getCaixaDay"){
    /* v8 (B10): data validada — antes, data inválida devolvia um resumo vazio sem erro. */
    var gDate = dateStr_(b.date);
    if (!validDateStr_(gDate)) throw new Error("Informe a data (AAAA-MM-DD).");
    return { ok: true, day: caixaDaySummary_(gDate) };
  }
  if (action === "getCaixaMonth"){
    var month = String(b.month || "").slice(0, 7);
    if (!validMonthStr_(month)) throw new Error("Informe o mês (AAAA-MM).");
    var byDate = {};
    rows_("Caixa").forEach(function(r){
      var d = dateStr_(r.date);
      if (d.slice(0, 7) !== month) return;
      if (!byDate[d]) byDate[d] = true;
    });
    var days = Object.keys(byDate).sort().map(function(d){
      var s = caixaDaySummary_(d);
      return { date: s.date, aberto: s.aberto, fechado: s.fechado, saldoInicial: s.saldoInicial, totalRecebido: s.totalRecebido, total: s.total, count: s.countRecebimentos };
    });
    var totalRecebidoMes = days.reduce(function(s, x){ return s + x.totalRecebido; }, 0);
    var totalMes = days.reduce(function(s, x){ return s + x.total; }, 0);
    var countMes = days.reduce(function(s, x){ return s + x.count; }, 0);
    return { ok: true, month: month, days: days, totalRecebidoMes: totalRecebidoMes, totalMes: totalMes, countRecebimentosMes: countMes };
  }
  if (action === "getTopSpenders"){
    var tMonth = String(b.month || "").slice(0, 7);
    if (!validMonthStr_(tMonth)) throw new Error("Informe o mês (AAAA-MM).");
    return { ok: true, month: tMonth, ranking: caixaTopSpenders_(tMonth) };
  }
  if (action === "deleteCaixaEntry"){
    var ce = rows_("Caixa").filter(function(r){ return String(r.id) === String(b.id); });
    if (ce.length){
      /* v8 (M7): apagar um recebimento DESFAZ o pagamento da comanda
         (paid=false) — o dinheiro some do caixa e a comanda volta a
         "a receber". Apagar abertura com recebimentos no dia é tratado:
         o resumo passa a somar só a abertura vigente restante (M6) e os
         recebimentos continuam visíveis; o saldo não dobra. */
      if (ce[0].kind === "recebimento" && ce[0].appointmentId){
        var ceAp = findAppt_(ce[0].appointmentId);
        if (ceAp) updateRow_("Appointments", ceAp._row, { paid: false, paymentMethod: "" });
      }
      ss_().getSheetByName("Caixa").deleteRow(ce[0]._row);
    }
    return { ok: true };
  }
  if (action === "updateClient"){
    var oldPhone = onlyDigits_(b.phone);
    var cl = rows_("Clients").filter(function(c){ return onlyDigits_(c.phone) === oldPhone; });
    if (!cl.length) throw new Error("Cliente não encontrado.");
    var newP = b.newPhone !== undefined ? onlyDigits_(b.newPhone) : oldPhone;
    var newN = b.name !== undefined ? b.name : cl[0].name;
    updateRow_("Clients", cl[0]._row, { phone: newP, name: newN });
    rows_("Appointments").forEach(function(a){ if (onlyDigits_(a.phone) === oldPhone) updateRow_("Appointments", a._row, { phone: newP, name: newN }); });
    rows_("Members").forEach(function(m){ if (onlyDigits_(m.phone) === oldPhone) updateRow_("Members", m._row, { phone: newP, name: newN }); });
    return { ok: true };
  }
  if (action === "updateMember"){
    var umem = rows_("Members").filter(function(m){ return onlyDigits_(m.phone) === onlyDigits_(b.phone); });
    if (!umem.length) throw new Error("Sócio não encontrado.");
    var mNewPhone = b.newPhone !== undefined ? onlyDigits_(b.newPhone) : onlyDigits_(b.phone);
    var mNewName = b.name !== undefined ? b.name : umem[0].name;
    var mp = { phone: mNewPhone, name: mNewName };
    /* v8 (A5): início e vencimento são campos INDEPENDENTES. Editar o
       início NÃO reescreve o vencimento — antes, trocar o início somava
       +1 ano e mudava o vencimento sozinho. O vencimento só muda por
       edição DIRETA de expiresOn (é a liberdade de ajustar que o dono
       precisa no admin). Datas validadas no formato AAAA-MM-DD; "" limpa
       o campo (volta a pendente sem ciclo). */
    if (b.startDate !== undefined){
      if (b.startDate !== "" && !validDateStr_(b.startDate)) throw new Error("Data de início inválida (use AAAA-MM-DD).");
      mp.startDate = b.startDate;
    }
    if (b.expiresOn !== undefined){
      if (b.expiresOn !== "" && !validDateStr_(b.expiresOn)) throw new Error("Data de vencimento inválida (use AAAA-MM-DD).");
      mp.expiresOn = b.expiresOn;
    }
    if (b.feePending !== undefined) mp.feePending = !!b.feePending;
    updateRow_("Members", umem[0]._row, mp);
    if (mNewPhone !== onlyDigits_(b.phone)){
      rows_("Clients").forEach(function(c){ if (onlyDigits_(c.phone) === onlyDigits_(b.phone)) updateRow_("Clients", c._row, { phone: mNewPhone, name: mNewName }); });
      rows_("Appointments").forEach(function(a){ if (onlyDigits_(a.phone) === onlyDigits_(b.phone)) updateRow_("Appointments", a._row, { phone: mNewPhone, name: mNewName }); });
    }
    return { ok: true };
  }
  if (action === "createMember"){
    var cmPhone = onlyDigits_(b.phone);
    if (cmPhone.length < 10) throw new Error("WhatsApp inválido.");
    if (!b.name) throw new Error("Informe o nome.");
    var exM = memberFor_(cmPhone);
    /* v8 (A3): telefone que JÁ é sócio não é recriado — nada de novo ciclo
       nem de marcar anuidade como paga sem pagamento. Antes, recriar por
       cima marcava feePending false e zerava o ciclo sem Pix nenhum. */
    if (exM) throw new Error("Este WhatsApp já é sócio" + (exM.name ? " (" + exM.name + ")" : "") + ". Use a lista de sócios para editar ou confirmar o Pix.");
    var cmCpf = b.cpf ? onlyDigits_(b.cpf) : "";
    var start = b.startDate || todayStr_();
    if (!validDateStr_(start)) throw new Error("Data de início inválida (use AAAA-MM-DD).");
    var exp = addYears_(start, 1);
    var clients2 = rows_("Clients").filter(function(c){ return onlyDigits_(c.phone) === cmPhone; });
    if (!clients2.length) append_("Clients", { phone: cmPhone, name: b.name, cpf: cmCpf, createdAt: new Date().toISOString() });
    append_("Members", { phone: cmPhone, name: b.name, cpf: cmCpf, startDate: start, expiresOn: exp, feeCents: feeCents_(), feePending: false, createdAt: new Date().toISOString() });
    return { ok: true };
  }
  if (action === "renewMember") return renewMember_(b.phone, "renew");
  if (action === "deleteMember"){
    var dm = rows_("Members").filter(function(m){ return onlyDigits_(m.phone) === onlyDigits_(b.phone); });
    if (!dm.length) throw new Error("Sócio não encontrado.");
    ss_().getSheetByName("Members").deleteRow(dm[0]._row);
    return { ok: true };
  }
  if (action === "markReminderSent"){
    var ra = findAppt_(b.id); if (!ra) throw new Error("Agendamento não encontrado.");
    updateRow_("Appointments", ra._row, { reminderSent: !!b.sent });
    return { ok: true };
  }
  if (action === "listClients"){
    return { ok: true, clients: rows_("Clients").map(function(c){ var mm2 = memberFor_(c.phone); return { name: c.name, phone: String(c.phone || ""), cpf: c.cpf || "", isMember: !!(mm2 && mm2.active) }; }) };
  }
  if (action === "getShopSettings"){
    return { ok: true, pixKey: cfg_("pixKey", PIX_KEY), pixReceiver: cfg_("pixReceiver", ""), pixCity: cfg_("pixCity", ""), prices: prices_(), fee: feeCents_() / 100, feeCents: feeCents_(), earlyRenewal: earlyCents_() / 100 };
  }
  if (action === "updateShopSettings"){
    if (b.pixKey !== undefined) setCfg_("pixKey", String(b.pixKey));
    if (b.feeCents !== undefined) setCfg_("feeCents", Number(b.feeCents));
    if (b.fee !== undefined) setCfg_("feeCents", Math.round(Number(b.fee) * 100));
    if (b.pixReceiver !== undefined) setCfg_("pixReceiver", String(b.pixReceiver));
    if (b.pixCity !== undefined) setCfg_("pixCity", String(b.pixCity));
    if (b.prices !== undefined) setCfg_("prices", JSON.stringify(b.prices));
    return { ok: true };
  }
  throw new Error("Ação desconhecida: " + action);
}
function fmtAppt_(a){
  return { id: a.id, date: dateStr_(a.date), time: String(a.time), minutes: Number(a.minutes) || 30, phone: String(a.phone || ""), name: a.name,
    services: JSON.parse(a.services || "[]"), total: Number(a.total), full: Number(a.full),
    status: a.status, paid: String(a.paid).toLowerCase().match(/true|sim|1/) ? true : false,
    reminderMinutes: a.reminderMinutes ? Number(a.reminderMinutes) : null, reminderSent: !!a.reminderSent };
}
function findAppt_(id){
  var f = rows_("Appointments").filter(function(a){ return String(a.id) === String(id); });
  return f.length ? f[0] : null;
}
function slotFree_(date, time, minutes, ignoreId){
  var busy = rows_("Appointments").some(function(a){
    return dateStr_(a.date) === date && String(a.id) !== String(ignoreId || "") && (a.status === "agendado" || a.status === "concluido") &&
      overlaps_(time, minutes, a.time, Number(a.minutes) || 30);
  });
  if (busy) return false;
  return !rows_("Blocks").some(function(x){
    return dateStr_(x.date) === date && overlaps_(time, minutes, x.start, toMin_(x.end) - toMin_(x.start));
  });
}
function myAppt_(b, patch){
  var a = findAppt_(b.id);
  if (!a || onlyDigits_(a.phone) !== onlyDigits_(b.phone)) throw new Error("Agendamento não encontrado.");
  updateRow_("Appointments", a._row, patch);
  /* v8 (M2): cancelamento pelo cliente também tira o recebimento do caixa. */
  if (patch.status === "cancelado") cancelPaidAppt_(a);
  return { ok: true };
}
// ---------- Caixa (v7) ----------
function caixaRows_(date){
  return rows_("Caixa").filter(function(r){ return dateStr_(r.date) === date; });
}
/* Cria ou atualiza a linha de recebimento de uma comanda paga.
   method: se passado, vence o paymentMethod da comanda (o setPayment
   chama com b.method || paymentMethod, porque o objeto appt ainda tem
   o valor antigo quando o gancho roda). */
/* v8 (M1/M2): move o recebimento de uma comanda paga para outra data
   (remarcação). Sem recebimento, não faz nada. Recusa se o dia de origem
   ou o de destino já estiver fechado — o fechamento congela o total do
   dia. Duplicatas de recebimento, se existirem, são apagadas (B1). */
function moveRecebimentoSePago_(appt, newDate, newTotal, newName, newPhone, newMethod){
  var rec = rows_("Caixa").filter(function(r){ return r.kind === "recebimento" && String(r.appointmentId) === String(appt.id); });
  if (!rec.length) return;
  var oldDate = dateStr_(appt.date);
  if (caixaDaySummary_(oldDate).fechado) throw new Error("Caixa do dia " + oldDate + " já fechado. Reabra o caixa para remarcar esta comanda paga.");
  if (newDate !== oldDate && caixaDaySummary_(newDate).fechado) throw new Error("Caixa do dia " + newDate + " já fechado. Escolha outra data.");
  var sh = ss_().getSheetByName("Caixa");
  rec.slice(1).sort(function(a, b){ return b._row - a._row; }).forEach(function(r){ sh.deleteRow(r._row); });
  var patch = { date: newDate, amount: Number(newTotal) };
  if (newName !== undefined) patch.name = newName;
  if (newPhone !== undefined) patch.phone = String(newPhone || "");
  if (newMethod !== undefined && newMethod !== null && newMethod !== "") patch.method = newMethod;
  updateRow_("Caixa", rec[0]._row, patch);
}
/* v8 (M2): cancelar comanda paga remove o recebimento do caixa e desfaz o
   pagamento — pago sem recebimento não existe. */
function cancelPaidAppt_(appt){
  caixaRemoveRecebimento_(appt.id);
  if (String(appt.paid).toLowerCase().match(/true|sim|1/)) updateRow_("Appointments", appt._row, { paid: false, paymentMethod: "" });
}
function caixaUpsertRecebimento_(appt, method){
  var m = method !== undefined ? method : (appt.paymentMethod || "");
  var id = String(appt.id);
  var ex = rows_("Caixa").filter(function(r){ return r.kind === "recebimento" && String(r.appointmentId) === id; });
  if (ex.length){
    /* v8 (B1): uma única linha por comanda. Se existirem duplicatas
       (legado), apaga as extras e atualiza a primeira. */
    var sh = ss_().getSheetByName("Caixa");
    ex.slice(1).sort(function(a, b){ return b._row - a._row; }).forEach(function(r){ sh.deleteRow(r._row); });
    updateRow_("Caixa", ex[0]._row, { amount: Number(appt.total), method: m, name: appt.name, phone: String(appt.phone || "") });
    return;
  }
  append_("Caixa", { id: Utilities.getUuid(), date: dateStr_(appt.date), kind: "recebimento", appointmentId: id,
    phone: String(appt.phone || ""), name: appt.name, amount: Number(appt.total),
    method: m, note: "", createdAt: new Date().toISOString() });
}
function caixaRemoveRecebimento_(appointmentId){
  var sh = ss_().getSheetByName("Caixa");
  if (!sh) return;
  var all = rows_("Caixa").filter(function(r){ return r.kind === "recebimento" && String(r.appointmentId) === String(appointmentId); });
  all.sort(function(a, b){ return b._row - a._row; }); // apaga de baixo para cima
  all.forEach(function(r){ sh.deleteRow(r._row); });
}
function fmtCaixaRow_(r){
  return { id: r.id, date: dateStr_(r.date), kind: r.kind, appointmentId: r.appointmentId || "",
    phone: String(r.phone || ""), name: r.name || "", amount: Number(r.amount) || 0,
    method: r.method || "", note: r.note || "", createdAt: r.createdAt || "" };
}
/* Resumo do dia. aberturaId/fechamentoId existem para que o teste (e o
   barbeiro) consiga apagar abertura/fechamento por deleteCaixaEntry. */
function caixaDaySummary_(date){
  var d = dateStr_(date);
  var abertura = null, fechamento = null, recebimentos = [];
  var saldoInicial = 0;
  caixaRows_(d).forEach(function(r){
    /* v8 (M6): soma só UMA abertura — a vigente (a última linha de
       abertura do dia). Antes somava todas e o saldo dobrava quando
       havia mais de uma linha de abertura no dia. */
    if (r.kind === "abertura"){ abertura = r; saldoInicial = Number(r.amount) || 0; }
    else if (r.kind === "fechamento"){ fechamento = r; }
    else if (r.kind === "recebimento"){ recebimentos.push(fmtCaixaRow_(r)); }
  });
  var totalRecebido = recebimentos.reduce(function(s, r){ return s + r.amount; }, 0);
  return { date: d, aberto: !!abertura, fechado: !!fechamento,
    saldoInicial: saldoInicial, recebimentos: recebimentos,
    totalRecebido: totalRecebido, total: saldoInicial + totalRecebido,
    countRecebimentos: recebimentos.length,
    aberturaId: abertura ? String(abertura.id) : null,
    fechamentoId: fechamento ? String(fechamento.id) : null,
    fechadoEm: fechamento ? (fechamento.createdAt || "") : null,
    fechadoTotal: fechamento ? (Number(fechamento.amount) || 0) : null };
}
/* Ranking do mês por soma de recebimentos, agrupado por telefone.
   Ordena por total desc, empate por count desc, depois nome asc. */
function caixaTopSpenders_(month){
  var byPhone = {};
  rows_("Caixa").forEach(function(r){
    if (r.kind !== "recebimento") return;
    if (String(r.date || "").slice(0, 7) !== month) return;
    var phone = String(r.phone || "");
    if (!byPhone[phone]) byPhone[phone] = { name: r.name || "", phone: phone, total: 0, count: 0 };
    byPhone[phone].total += Number(r.amount) || 0;
    byPhone[phone].count += 1;
    if (r.name) byPhone[phone].name = r.name;
  });
  var list = Object.keys(byPhone).map(function(k){ return byPhone[k]; });
  list.sort(function(a, b){
    if (b.total !== a.total) return b.total - a.total;
    if (b.count !== a.count) return b.count - a.count;
    return String(a.name).localeCompare(String(b.name));
  });
  return list;
}
/* Mês atual no fuso da planilha (mesmo critério de normVal_). */
function currentMonth_(){
  var tz = ss_().getSpreadsheetTimeZone() || "America/Sao_Paulo";
  return Utilities.formatDate(new Date(), tz, "yyyy-MM");
}
/* v8 (A1): confirmar o Pix da anuidade (mode "confirm", ação
   confirmMemberPayment) ou renovar um sócio pago (mode "renew", ação
   renewMember). Confirmar é IDEMPOTENTE: se a anuidade já está paga
   (feePending false), não faz nada — duplo clique soma 1 ano só.
   O ciclo de 1 ano conta:
   - da confirmação (hoje -> hoje+1 ano) quando a anuidade estava pendente
     sem vencimento vigente (pedido novo, A2, ou sócio vencido);
   - do vencimento vigente (vencimento -> vencimento+1 ano; o início do
     novo ciclo é o vencimento antigo) quando há ciclo vigente — é o caso
     da renovação antecipada de sócio ativo e pago.
   startDate vazio na planilha não quebra (nunca é lido aqui). */
function renewMember_(phone, mode){
  var mem = rows_("Members").filter(function(m){ return onlyDigits_(m.phone) === onlyDigits_(phone); });
  if (!mem.length) throw new Error("Sócio não encontrado.");
  var mm = mem[0], fee = Number(mm.feeCents) || feeCents_();
  if (mode === "confirm" && feePaid_(mm)) return { ok: true, alreadyConfirmed: true };
  var expStr = dateStr_(mm.expiresOn);
  var expD = expStr ? new Date(expStr + "T12:00:00") : null;
  var today = new Date(); today.setHours(0, 0, 0, 0);
  var newStart, newExp;
  if (expD && !isNaN(expD) && expD >= today){
    newStart = expStr;
    newExp = addYears_(expStr, 1);
  } else {
    newStart = todayStr_();
    newExp = addYears_(newStart, 1);
  }
  updateRow_("Members", mm._row, { feePending: false, feeCents: fee, startDate: newStart, expiresOn: newExp });
  return { ok: true };
}
function createAppointment_(b){
  var phone = onlyDigits_(b.phone);
  if (phone.length < 10) throw new Error("WhatsApp inválido.");
  if (!b.name) throw new Error("Informe o nome.");
  var services = b.services || [];
  if (!services.length) throw new Error("Escolha ao menos um serviço.");
  assertOpenHour_(b.time); // v8 (B3): nada antes das 9h.
  var m = memberFor_(phone);
  var p = priceComanda_(services, !!(m && m.active), b.date);
  var endMin = toMin_(b.time) + p.minutes;
  if (endMin > 21 * 60) throw new Error("O serviço terminaria depois das 21h. Escolha um horário mais cedo.");
  if (!slotFree_(b.date, b.time, p.minutes, null)) return { ok: true, conflict: true };
  var clients = rows_("Clients").filter(function(c){ return onlyDigits_(c.phone) === phone; });
  if (!clients.length) append_("Clients", { phone: phone, name: b.name, cpf: "", createdAt: new Date().toISOString() });
  var id = Utilities.getUuid();
  append_("Appointments", { id: id, date: b.date, time: b.time, minutes: p.minutes, phone: phone, name: b.name,
    services: JSON.stringify(p.services), total: p.total, full: p.full, status: "agendado", paid: false,
    paymentMethod: "", reminderMinutes: b.reminderMinutes || "", reminderSent: false, createdAt: new Date().toISOString() });
  return { ok: true, id: id, total: p.total, full: p.full, saving: p.saving, services: p.services, minutes: p.minutes };
}

/** Rode uma vez (▶ no editor) para criar as abas e o sócio + agendamento de exemplo.
 *  Vanclécio Sena — WhatsApp (84) 99967-7966 — Sócio desde 2026-12-16 —
 *  agendado ter 22 dez 2026, 10h, combo + sobrancelha, R$ 60.
 *  O CPF dele NÃO está no arquivo — está como pendente, para preencher.
 *  Não rode duas vezes sem apagar as abas antes, para não duplicar. */
function seedData(){
  ensureConfig_();
  sheet_("Clients", HEADERS.Clients);
  sheet_("Members", HEADERS.Members);
  sheet_("Appointments", HEADERS.Appointments);
  sheet_("Blocks", HEADERS.Blocks);
  append_("Clients", { phone: "84999677966", name: "Vanclécio Sena", cpf: "", createdAt: new Date().toISOString() });
  append_("Members", { phone: "84999677966", name: "Vanclécio Sena", cpf: "", startDate: "2026-12-16", expiresOn: "2027-12-16", feeCents: 19900, feePending: false, createdAt: new Date().toISOString() });
  append_("Appointments", { id: Utilities.getUuid(), date: "2026-12-22", time: "10:00", minutes: 90, phone: "84999677966", name: "Vanclécio Sena", services: JSON.stringify(["combo", "sobrancelha"]), total: 60, full: 120, status: "agendado", paid: false, paymentMethod: "", reminderMinutes: 30, reminderSent: false, createdAt: new Date().toISOString() });
  Logger.log("Seed criado: Vanclécio Sena, sócio desde 2026-12-16, agendado 22/12/2026 10h combo+sobrancelha R$ 60.");
}
