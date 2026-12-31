(function () {
  const SCRIPT =
    "https://script.google.com/macros/s/AKfycbyy9FEdlcPqTaK6ph0IXuFLckFsbw-K8O6lfuPmWETNn46xqLgf3Tx-WrJYD2mTemOGxA/exec";
  const PRICE = 18;
  const MULT = 5;
  const MAX_TEAMS = 5;
  const MAX_STAKE = 5;
  const MIN_WITHDRAW = 20;
  const TTL = 15 * 60 * 1000;
  const TEAMS = [
    ["br", "Corinthians", "COR", "tl", "#111111", "#f4f4f4"],
    ["de", "Vitória", "VIT", "t1", "#c8102e", "#111111"],
    ["fr", "Vasco", "VAS", "t2", "#111111", "#f4f4f4"],
    ["es", "São Paulo", "SAO", "t3", "#c8102e", "#f4f4f4"],
    ["it", "Santos", "SAN", "t4", "#f4f4f4", "#111111"],
    ["pt", "Flamengo", "FLA", "tr", "#a10d1a", "#111111"],
    ["mx", "Internacional", "INT", "r1", "#d00000", "#f4f4f4"],
    ["us", "Cruzeiro", "CRU", "r2", "#1d4e89", "#f4f4f4"],
    ["co", "Botafogo", "BOT", "r3", "#111111", "#f4f4f4"],
    ["ca", "Coritiba", "CTB", "br", "#0d6b3d", "#f4f4f4"],
    ["pe", "Goiás", "GOI", "b1", "#1f7a3a", "#f4f4f4"],
    ["uy", "Grêmio", "GRE", "b2", "#0b6e99", "#111111"],
    ["ch", "Juventude", "JUV", "b3", "#1b7a32", "#f4f4f4"],
    ["kr", "Campinense", "CAM", "b4", "#b01030", "#111111"],
    ["jp", "Fluminense", "FLU", "bl", "#6e1230", "#1f7a3a"],
    ["ar", "Athletico-PR", "CAP", "l3", "#c8102e", "#111111"],
    ["gb", "Palmeiras", "PAL", "l2", "#0d6b3d", "#f4f4f4"],
    ["nl", "Ponte Preta", "PON", "l1", "#1a1a1a", "#f4f4f4"],
  ].map(([id, name, short, cell, body, band]) => ({ id, name, short, cell, body, band }));

  const byId = Object.fromEntries(TEAMS.map((team) => [team.id, team]));

  // A seleção é um rascunho. Só Jogar movimenta a carteira.
  let credits = 0, gains = 0, bets = {}, history = readHistory();
  let wallet = null, ready = false, pending = false;
  // Cada unidade usa primeiro um crédito, depois R$ 1 dos ganhos confirmados.
  function split(cost, balance, earnings) {
    const usedCredits = Math.min(cost, balance);
    const usedGains = cost - usedCredits;
    return {usedCredits, usedGains, creditsLeft: balance-usedCredits, gainsLeft: earnings-usedGains};
  }
  const draft = () => split(wager(), credits, gains);
  const available = () => credits + gains - wager();
  const active = w => !!w && wallet === w && w.uid === window.usuarioAtual?.uid && w.db === window.firebaseDb;
  const locked = () => pending || spinning;
  function amount(value) {
    const n = Number(value ?? 0);
    if (!Number.isSafeInteger(n) || n < 0) throw Error("Saldo inválido.");
    return n;
  }
  let spinning = false;
  let spotlight = 0;
  let holding = false;
  let winFlash = false;
  let soundOn = localStorage.getItem("copaSound") === "on";
  let idleTimer = 0;
  let holdTimer = 0;
  let pollTimer = 0;
  let toastTimer = 0;


  async function connectWallet() {
    const uid = window.usuarioAtual?.uid, db = window.firebaseDb, DB = window.firebaseDB;
    if (active(wallet)) return;
    wallet?.stop?.();
    wallet = null;
    panel.open = false;
    withdrawals = false;
    showMovements(null);
    ready = false;
    credits = gains = 0;
    bets = {};
    render();
    if (!uid || !db || !DB) return;
    const w = wallet = { uid, db, DB, ref: DB.doc(db, "carteiras", uid) };
    try {
      // Reutiliza o SDK modular da página caso ela só exponha parte das funções.
      w.run = DB.runTransaction;
      if (!w.run) {
        const src = performance.getEntriesByType("resource").map(e => e.name)
          .find(url => /^https:\/\/www\.gstatic\.com\/firebasejs\/[0-9.]+\/firebase-firestore\.js$/.test(url));
        if (src) w.run = (await import(src)).runTransaction;
      }
      if (!w.run) throw Error("Inclua runTransaction em window.firebaseDB.");
      if (!active(w)) return;
      await w.run(db, async tx => {
        const snap = await tx.get(w.ref);
        if (!snap.exists()) tx.set(w.ref, {credits:0, saldoConfirmado:0, saldoReservado:0, ultimaAtualizacao:DB.serverTimestamp()});
      });
      if (!active(w)) return;
      w.stop = DB.onSnapshot(w.ref, { includeMetadataChanges:true }, snap => {
        if (!active(w)) return;
        ready = false;
        if (snap.exists() && !snap.metadata.fromCache && !snap.metadata.hasPendingWrites) {
          try {
            const previous = draft();
            credits = amount(snap.data().credits);
            gains = amount(snap.data().saldoConfirmado);
            ready = true;
            if (!locked() && (available() < 0 || draft().usedGains > previous.usedGains)) {
              bets = {};
              notify("Saldo alterado. Escolha os clubes novamente.", true);
            }
          } catch (err) { notify(err.message,true); }
        }
        if (ready || !snap.metadata.hasPendingWrites) showMovements(ready ? snap.data() : null);
        render();
        scheduleIdle();
      }, fail);
    } catch (err) { fail(err); }
    function fail(err) {
      if (!active(w)) return;
      console.error(err);
      ready = false;
      showMovements(null);
      notify(err.message?.includes("runTransaction") ? err.message : "Carteira indisponível. Tentando reconectar…", true);
      render();
      setTimeout(() => { if (wallet === w) { w.stop?.(); wallet = null; connectWallet(); } }, 5000);
    }
  }

  const $ = (id) => document.getElementById(id);
  const wheel = $("wheel");
  const picker = $("picker");
  const slip = $("slip");
  const overlay = $("overlay");

  // Extrato resumido por carteira, sem CPF nem chave Pix.
  const panel = document.createElement("details");
  panel.id = "copaExtrato";
  panel.innerHTML = `<style>
  #copaExtrato{grid-column:1/-1;box-sizing:border-box;width:100%;min-width:0;margin:7px 0;background:#0e2119;color:#f4f3e9;border:1px solid #30493e;border-radius:14px;font:13px/1.4 system-ui;text-align:left}
  #copaExtrato summary{cursor:pointer;list-style:none;display:flex;align-items:center;justify-content:center;gap:9px;padding:10px 6px;font:bold 13px/1.4 system-ui;text-transform:uppercase;letter-spacing:.05em}
  #copaExtrato summary::-webkit-details-marker{display:none}
  #copaExtrato summary:after{content:"";width:7px;height:7px;border:solid #e8c568;border-width:0 2px 2px 0;transform:rotate(45deg);margin-top:-4px}
  #copaExtrato[open] summary:after{transform:rotate(225deg);margin-top:4px}
  #copaExtrato nav{display:flex;gap:6px;padding:0 10px 6px}
  #copaExtrato button{flex:1;margin:0;padding:8px 0;border:1px solid #385345;border-radius:9px;background:transparent;color:#def0e6;font:600 13px system-ui;cursor:pointer}
  #copaExtrato button[aria-pressed=true]{color:#102219;background:#edce7e}
  #copaExtrato :focus-visible{outline:2px solid #edce7e}
  #copaExtrato section{padding:0 13px 8px;display:block}
  #copaExtrato article{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:4px;border-top:1px solid #294438;padding:8px 0}
  #copaExtrato small{display:block;font:12px/1.5 system-ui;color:#bbd0c5}
  #copaExtrato span{color:#f1d895;font-size:12px}
  #copaExtrato p{margin:6px 0;color:#bed2c8;font:12px/1.4 system-ui}
  </style>
  <summary><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#edce7e" stroke-width="2" aria-hidden="true"><path d="M3 11a9 9 0 1 1 2 7M3 4v7h7M12 7v5l4 2"/></svg>Movimentações financeiras</summary>
  <nav aria-label="Tipo de movimentação"><button type="button">Recargas</button><button type="button">Saques</button></nav>
  <section aria-live="polite"></section>`;
  $("sacar").after(panel);
  const tabs = panel.querySelectorAll("button"), list = panel.querySelector("section");
  const reais = new Intl.NumberFormat("pt-BR",{style:"currency",currency:"BRL"});
  const dates = new Intl.DateTimeFormat("pt-BR",{dateStyle:"short",timeStyle:"short", timeZone:"America/Fortaleza"});
  let movements = null, withdrawals = false;
  function recent(rows) { return Array.isArray(rows) ? rows.slice(0,5) : []; }
  function showMovements(data) {
    movements = data;
    tabs.forEach((b,i)=> b.setAttribute("aria-pressed",String(Boolean(i) === withdrawals)));
    list.replaceChildren();
    if (!data) { list.textContent = "Aguardando confirmação da carteira…"; return; }
    const rows = recent(withdrawals ? data.ultimosSaques : data.ultimasRecargas);
    if (!withdrawals && Array.isArray(data.pixAplicados)) {
      for (const id of data.pixAplicados.slice(-5).reverse()) {
        if (rows.length >= 5) break;
        if (!rows.some(row=>row?.id === id)) rows.push({id});
      }
    }
    const note = document.createElement("p");
    note.textContent = withdrawals ? "Últimos 5 pedidos desde a atualização. O registro não confirma o pagamento." : "Últimas 5 recargas confirmadas";
    list.append(note);
    if (!rows.length) { note.textContent = withdrawals ? "Nenhum saque registrado desde a atualização." : "Nenhuma recarga registrada."; return; }
    for (const item of rows) {
      const row = document.createElement("article"), left = document.createElement("div");
      const value = document.createElement("b"), date = document.createElement("small"), status = document.createElement("span");
      value.textContent = Number.isSafeInteger(item?.valor) ? reais.format(item.valor) : "Pix • " + String(item?.id || "").slice(-6);
      date.textContent = Number.isFinite(new Date(item?.ms).getTime()) ? dates.format(item.ms) : "Data e valor indisponíveis";
      status.textContent = withdrawals ? "Pedido registrado" : "Confirmada";
      if (!withdrawals) status.style.color = "#8ae2af";
      left.append(value,date);
      row.append(left,status);
      list.append(row);
    }
  }
  tabs.forEach((b,i)=> b.onclick = ()=>{ withdrawals = Boolean(i); showMovements(active(wallet) ? movements : null); });
  showMovements(null);

  function readHistory() {
    try {
      const parsed = JSON.parse(localStorage.getItem("lastWinners") || "[]");
      return Array.isArray(parsed) ? parsed.filter((id) => byId[id]).slice(0, 10) : [];
    } catch {
      return [];
    }
  }

  function crest(team) {
    return `<svg class="crest" viewBox="0 0 80 88" aria-hidden="true">
      <path d="M12 5h56c2.2 0 4 1.8 4 4v36.5c0 18.5-14.2 30-32 37.5C22.2 75.5 8 64 8 45.5V9c0-2.2 1.8-4 4-4z" fill="${team.body}"/>
      <path d="M12 5h56c2.2 0 4 1.8 4 4v13H8V9c0-2.2 1.8-4 4-4z" fill="${team.band}"/>
      <path class="crest-edge" d="M12 5h56c2.2 0 4 1.8 4 4v36.5c0 18.5-14.2 30-32 37.5C22.2 75.5 8 64 8 45.5V9c0-2.2 1.8-4 4-4z"/>
      <circle class="crest-disc" cx="40" cy="48" r="15"/>
      <text class="crest-letters" x="40" y="53" text-anchor="middle">${team.short}</text>
    </svg>`;
  }

  function money(value) {
    return `R$ ${value}`;
  }

  function wager() {
    return Object.values(bets).reduce((sum, value) => sum + value, 0);
  }

  function notify(text, bad) {
    const toast = $("toast");
    toast.textContent = text;
    toast.className = bad ? "toast is-bad" : "toast";
    toast.hidden = false;
    $("live").textContent = text;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toast.hidden = true;
    }, 2600);
  }

  function blip(id) {
    if (!soundOn) return;
    const node = $(id);
    node.currentTime = 0;
    node.play().catch(() => {});
  }

  function renderSound() {
    $("sound").setAttribute("aria-label", soundOn ? "Desligar som" : "Ligar som");
    $("sound").innerHTML = soundOn
      ? '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 5 6 9H3v6h3l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9 9 0 0 1 0 13"/></svg>'
      : '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 5 6 9H3v6h3l5 4V5z"/><path d="m16 9 5 6M21 9l-5 6"/></svg>';
    const bed = $("bed");
    bed.volume = 0.28;
    if (soundOn) bed.play().catch(() => {});
    else bed.pause();
  }

  function render() {

    const enabled = ready && active(wallet);
    const selection = draft();
    $("credits").textContent = enabled && !pending ? String(selection.creditsLeft) : "…";
    $("gains").textContent = enabled && !pending ? String(selection.gainsLeft) : "…";
    $("recarga").disabled = $("sacar").disabled = !enabled || locked();
    const max = Math.max(0, ...Object.values(bets), 0) * MULT;
    $("max").textContent = String(max);
    const hot = TEAMS[spotlight];
    wheel.innerHTML =
      TEAMS.map((team, index) => {
        const isHot = spotlight === index && (spinning || holding || wager() === 0);
        const dim = spotlight != null && !isHot && (spinning || holding || wager() === 0);
        return `<div class="slot cell-${team.cell}${isHot ? " is-hot" : ""}${dim ? " is-dim" : ""}">${crest(team)}</div>`;
      }).join("") +
      `<div class="hub">
        <p class="hub-kicker">${spinning ? "Sorteio" : "Arena"}</p>
        ${hot && (spinning || holding || wager() === 0) ? crest(hot) : ""}
        <p class="hub-name">${hot && (spinning || holding || wager() === 0) ? hot.name : "18 clubes"}</p>
        <p class="hub-sub">Acerto paga 5× o crédito do clube</p>
      </div>`;
    const play = $("play");
    play.disabled = !enabled || locked() || wager() === 0;
    play.textContent = pending ? "Confirmando…" : spinning ? "Girando" : wager() === 0 ? "Escolha os clubes" : "Jogar";
    $("machine").classList.toggle("is-win", winFlash);
    picker.innerHTML = TEAMS.map((team) => {
      const stake = bets[team.id] || 0;
      return `<button type="button" class="club${stake ? " is-on" : ""}" data-bet="${team.id}" ${locked() || !enabled || available() <= 0 ? "disabled" : ""} aria-label="Apostar 1 crédito em ${team.name}">
        ${crest(team)}<span class="club-name">${team.name}</span>${stake ? `<span class="club-stake">${stake}</span>` : ""}
      </button>`;
    }).join("");
    const rows = Object.entries(bets);
    slip.innerHTML = rows.length
      ? `<ul class="slip-list">${rows
          .map(([id, stake]) => {
            const team = byId[id];
            return `<li class="slip-row">${crest(team)}<b>${team.name}</b><em>${stake}</em><button class="minus" type="button" data-remove="${id}" ${locked() ? "disabled" : ""} aria-label="Tirar 1 crédito de ${team.name}">−</button></li>`;
          })
          .join("")}</ul><div class="slip-foot"><span>Em jogo: ${money(wager())}<br><small>${selection.usedCredits} crédito(s) + ${money(selection.usedGains)} dos ganhos</small></span><button class="btn-text" type="button" id="clear" ${locked() ? "disabled" : ""}>Limpar</button></div>`
      : "";
    const hist = $("history");
    $("history-empty").hidden = history.length > 0;
    hist.innerHTML = history.map((id) => crest(byId[id])).join("");
  }

  function place(id) {
    if (locked() || !ready || !active(wallet) || !Object.hasOwn(byId,id)) return;
    if (available() <= 0) return notify("Créditos e ganhos insuficientes.", true);
    const current = bets[id] || 0;
    if (!current && Object.keys(bets).length >= MAX_TEAMS) return notify("No máximo 5 clubes por rodada.", true);
    if (current >= MAX_STAKE) return notify("Máximo de 5 neste clube.", true);
    bets[id] = current + 1;
    blip("sfx-click");
    render();
    scheduleIdle();
  }

  function remove(id) {
    if (locked() || !Object.hasOwn(bets,id)) return;
    if (--bets[id] === 0) delete bets[id];
    blip("sfx-click");
    render();
    scheduleIdle();
  }

  function clearBets() {
    if (locked()) return;
    bets = {};
    render();
    scheduleIdle();
  }

  function wait(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  async function play() {
    const w = wallet, cost = wager();
    if (locked() || !active(w) || !ready || !cost || available() < 0) return;
    const authorized = draft();
    pending = true;
    clearTimeout(holdTimer);
    holding = winFlash = false;
    render();
    const ticket = {...bets};
    const winner = crypto.getRandomValues(new Uint32Array(1))[0] % TEAMS.length;
    const team = TEAMS[winner], gain = (ticket[team.id] || 0) * MULT;
    try {
      // Em caso de concorrência o Firestore repete a leitura com o mesmo bilhete e resultado.
      await w.run(w.db, async tx => {
        const snap = await tx.get(w.ref);
        if (!active(w) || !snap.exists()) throw Error("Conta indisponível.");
        const data = snap.data(), balance = amount(data.credits);
        const debit = split(cost, balance, amount(data.saldoConfirmado));
        // Não aumente o gasto em ganhos se outra aba consumiu os créditos.
        if (debit.gainsLeft < 0 || debit.usedGains > authorized.usedGains)
          throw Error("Saldo alterado. Selecione novamente.");
        const patch = {credits:debit.creditsLeft, ultimaAtualizacao:w.DB.serverTimestamp()};
        if (debit.usedGains || gain) patch.saldoConfirmado = amount(debit.gainsLeft + gain);
        tx.update(w.ref, patch);
      });
    } catch (err) {
      pending = false;
      bets = {};
      console.error(err);
      notify(err.message === "Saldo alterado. Selecione novamente." ? err.message : "Rodada não confirmada. Confira o saldo.", true);
      render();
      scheduleIdle();
      return;
    }
    pending = false;
    bets = {};
    if (!active(w)) { render(); return; }
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const steps = reduced ? 1 : TEAMS.length * 2 + winner + 1;
    spinning = true;
    holding = false;
    clearTimeout(holdTimer);
    clearInterval(idleTimer);
    blip("sfx-spin");
    for (let step = 0; step < steps; step += 1) {
      spotlight = step % TEAMS.length;
      render();
      const progress = step / Math.max(1, steps - 1);
      await wait(reduced ? 0 : Math.round(28 + progress ** 2.4 * 210));
    }
    spotlight = winner;
    $("sfx-spin").pause();

    if (!active(w)) { spinning = false; render(); scheduleIdle(); return; }
    history = [team.id, ...history].slice(0,10);
    try { localStorage.setItem("lastWinners", JSON.stringify(history)); } catch {}
    if (gain > 0) {
      winFlash = true;
      blip("sfx-win");
      notify(`Acertou ${team.name}. +${money(gain)} nos ganhos`);
    } else {
      winFlash = false;
      blip("sfx-lose");
      notify(`Parou em ${team.name}.`, true);
    }
    spinning = false;
    holding = true;
    render();
    holdTimer = setTimeout(() => {
      holding = false;
      winFlash = false;
      render();
      scheduleIdle();
    }, 2800);
  }

  function scheduleIdle() {
    clearInterval(idleTimer);
    if (locked() || holding || wager()) return;
    idleTimer = setInterval(() => {
      spotlight = (spotlight + 1) % TEAMS.length;
      render();
    }, 1200);
  }

  function qrSrc(value) {
    return value.startsWith("data:") ? value : `data:image/png;base64,${value}`;
  }

  async function pix(query) {
    const response = await fetch(`${SCRIPT}?${query}`);
    const data = await response.json();
    return data;
  }

  function closeOverlay() {
    overlay.hidden = true;
    overlay.innerHTML = "";
    clearTimeout(pollTimer);
  }


  async function grant(paymentId, w) {
    if (!active(w) || !paymentId) throw Error("Conta ou pagamento inválido.");
    await w.run(w.db, async tx => {
      const snap = await tx.get(w.ref);
      if (!active(w) || !snap.exists()) throw Error("Carteira indisponível.");
      const data = snap.data(), ids = data.pixAplicados || [];
      if (ids.includes(paymentId)) return;
      tx.update(w.ref, {credits:amount(amount(data.credits)+PRICE),
        ultimasRecargas:[{id:paymentId, valor:PRICE, ms:Date.now()}, ...recent(data.ultimasRecargas)].slice(0,5),
        pixAplicados:[...ids,paymentId], ultimaAtualizacao:w.DB.serverTimestamp()});
    });
    localStorage.removeItem("pixPayment");
    notify("PIX confirmado.");
  }
  async function watch(payment) {
    const w = wallet;
    clearTimeout(pollTimer);
    const tick = async () => {
      if (!active(w)) return;
      try {
        const data = await pix(`action=getPaymentStatus&paymentId=${encodeURIComponent(payment.paymentId)}`);
        const status = String(data.status || "").toLowerCase();
        if (data.success && (status === "approved" || status === "paid")) {
          await grant(payment.paymentId, w);
          openPay(payment, "approved");
          return;
        }
        if (data.success && status && status !== "pending" && status !== "in_process") {
          openPay(null, data.statusDetail || data.status);
          return;
        }
      } catch {
        /* tenta de novo */
      }
      pollTimer = setTimeout(tick, 5000);
    };
    pollTimer = setTimeout(tick, 3500);
  }

  function openPay(payment, error) {
    overlay.hidden = false;
    const body = !payment
      ? `<p class="muted" style="margin-top:12px">${error || "Gerando PIX…"}</p>${error ? "" : '<div class="spinner"></div>'}`
      : payment === "loading"
        ? `<div class="spinner"></div>`
        : error
          ? `<p class="muted" style="margin-top:12px">${error}</p><div class="actions"><button class="btn-gold" type="button" id="retry">Tentar de novo</button></div>`
          : payment.phase === "approved"
            ? `<p class="muted" style="margin-top:12px">Pagamento confirmado. Os créditos já estão na banca.</p>`
            : `<p class="muted" style="margin-top:12px">Pague o QR ou copie o código. Os créditos entram sozinhos quando o PIX compensar. Vale por 15 minutos.</p>
               <img class="qr" alt="QR Code do PIX" src="${qrSrc(payment.qrCodeBase64)}">
               <div class="pix-code" id="pix-code">${payment.qrCodePix}</div>
               <div class="actions"><button class="btn-gold" type="button" id="copy">Copiar PIX</button></div>
               <p class="muted" style="margin-top:10px">Aguardando pagamento…</p>`;
    overlay.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="pix-title">
      <div class="modal-head"><div><h2 id="pix-title">Recarga PIX</h2><p class="price">R$ ${PRICE} · ${PRICE} créditos</p></div>
      <button class="icon-btn" type="button" id="close" aria-label="Fechar">×</button></div>
      ${body}
    </div>`;
    $("close").onclick = closeOverlay;
    overlay.onclick = (event) => {
      if (event.target === overlay) closeOverlay();
    };
    const copy = $("copy");
    if (copy) {
      copy.onclick = async () => {
        const code = $("pix-code").textContent;
        try {
          await navigator.clipboard.writeText(code);
        } catch {
          const area = document.createElement("textarea");
          area.value = code;
          document.body.appendChild(area);
          area.select();
          document.execCommand("copy");
          area.remove();
        }
        copy.textContent = "Código copiado";
      };
    }
    const retry = $("retry");
    if (retry) retry.onclick = () => startPay(true);
  }

  async function startPay(force) {
    if (!ready || !active(wallet) || locked()) return;
    const owner = wallet.uid;
    openPay("loading");
    if (!force) {
      try {
        const saved = JSON.parse(localStorage.getItem("pixPayment") || "null");
        if (saved && saved.owner === owner && saved.paymentId && Date.now() - saved.timestamp < TTL) {
          if (owner !== wallet?.uid) return;
          openPay(saved);
          watch(saved);
          return;
        }
      } catch {
        localStorage.removeItem("pixPayment");
      }
    } else localStorage.removeItem("pixPayment");
    try {
      const data = await pix("action=createPayment");
      if (!data.success || !data.paymentId || !data.qrCodeBase64) throw new Error(data.message || "Não foi possível gerar o PIX.");
      const saved = {
        owner, paymentId: String(data.paymentId),
        qrCodeBase64: data.qrCodeBase64,
        qrCodePix: data.qrCodePix || data.pixKey || "",
        timestamp: Date.now(),
      };
      localStorage.setItem("pixPayment", JSON.stringify(saved));
      if (owner !== wallet?.uid) return;
      openPay(saved);
      watch(saved);
    } catch (error) {
      openPay(null, error.message || "Falha ao gerar o PIX.");
    }
  }

  const SAQUES = "https://script.google.com/macros/s/AKfycbzxtINasLWLedUTN0f6F2mFMJRNI78bLTlEQyH9MKD_5tEYa-l1UP9yjdtDLIEMjcZzlg/exec";

  const sorteioId = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => b.toString(16).padStart(2, "0")).join("");

  function sessaoSaque() {
    const nome = "copa:historico:v4";
    let id = localStorage.getItem(nome);
    if (!/^s[a-f0-9]{64}$/.test(id || "")) {
      id = "s" + sorteioId(32);
      localStorage.setItem(nome, id);
    }
    return id;
  }

  function detectarTipoPix(chave) {
    const k = String(chave || "").trim();
    if (/^[a-z0-9_][a-z0-9_.+-]*@[a-z0-9.-]+\.[a-z]{2,}$/i.test(k)) return "EMAIL";
    if (/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(k)) return "EVP";
    const d = k.replace(/\D/g, "");
    if (d.length === 11) return "CPF";
    if (d.length === 14) return "CNPJ";
    if (d.length >= 10 && d.length <= 13) return "PHONE";
    return "EMAIL";
  }

  async function abrirSaque() {
    const ownerWallet = wallet;
    if (spinning || !overlay.hidden) return;

    let valorGanhos = 0;
    let total = 0;
    const fmt = n => Number(n).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

    overlay.hidden = false;
    overlay.innerHTML = `<style>
    #sv4{box-sizing:border-box;background:#102219;border:1px solid #31473a;color:#f1f3e9;border-radius:22px;width:min(540px,94vw);max-height:90vh;max-height:90dvh;overflow:auto;overscroll-behavior:contain;padding:clamp(16px,4vw,24px);text-align:left;scrollbar-color:#496854 #102219}
    #sv4 *{box-sizing:border-box}
    #sv4 h2{margin:0;text-transform:uppercase;letter-spacing:.04em}
    #sv4 .sv-head{display:flex;align-items:center;justify-content:space-between;gap:12px}
    #sv4 p{font:14px/1.45 system-ui;color:#c0d1c6;margin:8px 0}
    #sv4 label{display:block;font:600 14px/1.5 system-ui;margin:12px 0 5px;color:#edf1e9}
    #sv4 input{display:block;width:100%;font:16px system-ui;padding:13px 14px;border:1px solid #365044;background:#08180f;border-radius:12px;color:white}
    #sv4 input::placeholder{color:#91a49a}
    #sv4 input[readonly]{color:#efcf79;font-weight:700}
    #sv4 :focus-visible{outline:2px solid #edcd74;outline-offset:2px}
    #sv4 .btn-gold{width:100%;margin-top:12px;min-height:46px}
    #sv4 .btn-gold{background:#e8c568;color:#142018}
    #sv4 .btn-gold:disabled{opacity:.58;cursor:not-allowed}
    </style>

    <div id="sv4" class="modal" role="dialog" aria-modal="true" aria-labelledby="svTitulo">
      <div class="sv-head">
        <h2 id="svTitulo">Solicitar saque</h2>
        <button type="button" id="svFechar" class="icon-btn" aria-label="Fechar">×</button>
      </div>
      <form id="svForm" autocomplete="off">
        <label for="svCpf">CPF do titular</label>
        <input id="svCpf" required inputmode="numeric" placeholder="000.000.000-00" maxlength="14" autocomplete="off">
        <label for="svPix">Chave Pix</label>
        <input id="svPix" required placeholder="CPF, e-mail, celular ou chave aleatória" maxlength="77" spellcheck="false" autocomplete="off">
        <label for="svValor">Valor dos ganhos</label>
        <input id="svValor" readonly aria-readonly="true" value="Carregando…">
        <p id="svMsg" role="status" style="color:#efd17e">Consultando Firebase…</p>
        <button type="submit" class="btn-gold" id="svEnviar" disabled>Solicitar saque</button>
      </form>
    </div>`;

    const pix = $("svPix"),
          cpf = $("svCpf"),
          msg = $("svMsg"),
          btn = $("svEnviar"),
          valorInput = $("svValor");

    let sessao, uid = "", busy = false, pronto = false, saiu = false, ctl;

    function fechar() {
      if (busy) return;
      saiu = true;
      ctl?.abort();
      pix.value = cpf.value = "";
      document.removeEventListener("keydown", esc);
      overlay.onclick = null;
      closeOverlay();
      $("sacar").focus();
    }

    const esc = e => { if (e.key === "Escape") fechar(); };

    document.addEventListener("keydown", esc);
    $("svFechar").onclick = fechar;
    overlay.onclick = e => { if (e.target === overlay) fechar(); };

    cpf.oninput = () => {
      uid = "";
      cpf.value = cpf.value
        .replace(/\D/g, "")
        .slice(0, 11)
        .replace(/^(\d{3})(\d)/, "$1.$2")
        .replace(/^(\d{3}\.\d{3})(\d)/, "$1.$2")
        .replace(/(\.\d{3})(\d)/, "$1-$2");
    };

    pix.oninput = () => uid = "";

    function bloquear() {
      btn.disabled = busy || !pronto || total < MIN_WITHDRAW;
    }

    try {
      if (!window.usuarioAtual || !window.firebaseDb || !window.firebaseDB) {
        throw new Error("Firebase não disponível");
      }
      const DB = window.firebaseDB;
      const db = window.firebaseDb;
      const snap = await DB.getDoc(DB.doc(db, "carteiras", window.usuarioAtual.uid));
      if (!snap.exists()) throw new Error("Carteira não encontrada");

      valorGanhos = Math.floor(Number(snap.data().saldoConfirmado) || 0);
      total = valorGanhos;
      valorInput.value = fmt(valorGanhos);
      pronto = true;

      msg.textContent = valorGanhos < MIN_WITHDRAW
        ? `Saque mínimo de R$ ${MIN_WITHDRAW}.`
        : "Valor confirmado no Firebase. Preencha os dados para solicitar.";
    } catch (e) {
      console.warn(e);
      msg.textContent = "Não foi possível ler o saldo no Firebase.";
      valorInput.value = "—";
    }

    bloquear();

    async function chamar(dados) {
      if (saiu || busy) return;
      if (!active(ownerWallet)) return fechar();
      const envio = dados.acao === "registrarFirebase";
      busy = true;
      bloquear();
      pix.disabled = cpf.disabled = envio;
      msg.textContent = envio ? "Reservando saldo…" : "Processando…";

      ctl = new AbortController();
      const tempo = setTimeout(() => ctl.abort(), 20000);

      let saldoOriginal = 0;
      let reservado = false;
      const saqueWallet = wallet;

      try {
        // 1) Reserva / zera no Firebase ANTES de chamar o Apps Script
        if (envio) {
          const DB = window.firebaseDB;
          const db = window.firebaseDb;
          const ref = DB.doc(db, "carteiras", window.usuarioAtual.uid);

          await wallet.run(db, async tx => {
            const snap = await tx.get(ref);
            if (!snap.exists()) throw Error("Carteira não encontrada");
            saldoOriginal = amount(snap.data().saldoConfirmado);
            if (saldoOriginal !== valorGanhos || saldoOriginal < MIN_WITHDRAW || amount(snap.data().saldoReservado))
              throw Error("Saldo alterado ou saque em andamento. Reabra o saque.");
            tx.update(ref, {saldoConfirmado:0, saldoReservado:saldoOriginal, ultimaAtualizacao:DB.serverTimestamp()});
          });
          reservado = true;
          msg.textContent = "Saldo reservado. Registrando pedido…";
        }

        const r = await fetch(SAQUES, {
          method: "POST",
          headers: { "Content-Type": "text/plain;charset=utf-8" },
          credentials: "omit",
          cache: "no-store",
          referrerPolicy: "no-referrer",
          body: JSON.stringify({ ...dados, sessao }),
          signal: ctl.signal
        });

        if (!r.ok) throw Error("HTTP " + r.status);
        const d = await r.json();
        if (saiu) return;

        if (!d.ok) {
          throw new Error(d.erro || "Falha no servidor");
        }

        if (envio) {
          // Registra somente após o Apps Script aceitar o pedido.
          // Falha nesta etapa não deve devolver um saque já registrado.
          let saved = false;
          try {
            const w = saqueWallet;
            const id = String(d.protocolo || dados.uid);
            await w.run(w.db, async tx => {
              const snap = await tx.get(w.ref);
              if (!snap.exists()) throw Error("Carteira indisponível.");
              const data = snap.data(), rows = recent(data.ultimosSaques);
              if (rows.some(row=>row.id === id)) return;
              if (amount(data.saldoReservado) !== saldoOriginal) throw Error("Confira a reserva.");
              tx.update(w.ref, {
                saldoReservado:0,
                ultimosSaques:[{id,valor:saldoOriginal,ms:Date.now()}, ...rows].slice(0,5),
                ultimaAtualizacao:w.DB.serverTimestamp()
              });
            });
            saved = true;
          } catch (err) {
            console.warn("Falha ao atualizar extrato do saque", err);
          }
          pix.value = cpf.value = "";
          uid = "";
          msg.textContent = saved ? "Pedido registrado. Aguarde a análise." : "Pedido registrado, mas o extrato não foi atualizado. Não repita o pedido. Contate o suporte.";
          pronto = false;
          bloquear();
        }
      } catch (err) {
        if (saiu) return;
        // Rollback se reservamos mas o Apps Script falhou
        if (reservado) {
          try {

            await saqueWallet.run(saqueWallet.db, async tx => {
              const snap = await tx.get(saqueWallet.ref);
              if (!snap.exists() || amount(snap.data().saldoReservado) !== saldoOriginal) throw Error("Verifique a reserva.");
              tx.update(saqueWallet.ref, {saldoConfirmado:amount(snap.data().saldoConfirmado)+saldoOriginal,
                saldoReservado:0, ultimaAtualizacao:DB.serverTimestamp()});
            });
          } catch (rbErr) {
            console.warn("Falha no rollback do saldo", rbErr);
          }
        }
        msg.textContent = (err.message || "Erro de comunicação") + ". Tente novamente.";
      } finally {
        clearTimeout(tempo);
        busy = false;
        pix.disabled = cpf.disabled = false;
        bloquear();
      }
    }

    $("svForm").onsubmit = e => {
      e.preventDefault();
      if (btn.disabled || busy || !pronto || total < MIN_WITHDRAW) return;

      const doc = cpf.value.replace(/\D/g, "");
      if (doc.length !== 11) {
        msg.textContent = "Preencha o CPF com 11 dígitos.";
        return;
      }

      const chave = pix.value.trim();
      if (!chave) {
        msg.textContent = "Informe a chave Pix.";
        return;
      }

      if (!uid) uid = "u" + sorteioId(16);

      const tipo = detectarTipoPix(chave);

      chamar({
        acao: "registrarFirebase",
        cpf: doc,
        chave: chave,
        tipo: tipo,
        valor: valorGanhos,
        uid
      });
    };

    try {
      sessao = sessaoSaque();
    } catch {
      msg.textContent = "O navegador bloqueou o armazenamento da sessão.";
    }
  }

  document.body.addEventListener("click", (event) => {
    const bet = event.target.closest("[data-bet]");
    const rem = event.target.closest("[data-remove]");
    if (bet) place(bet.dataset.bet);
    if (rem) remove(rem.dataset.remove);
    if (event.target.id === "clear") clearBets();
  });

  $("play").onclick = () => play();
  $("recarga").onclick = () => startPay(false);
  $("sacar").textContent = "Solicitar saque via Pix";

  const regra = document.querySelector(".rules li:last-child span");
  if (regra) regra.textContent = "Os pontos do jogo não comprovam saldo financeiro. Solicitações ficam sujeitas à conferência.";

  $("sacar").onclick = () => {
    if (locked() || !ready || !active(wallet)) return;
    if (draft().usedGains) return notify("Limpe ou confirme a seleção antes de sacar os ganhos.", true);
    abrirSaque();
  };

  $("sound").onclick = () => {
    soundOn = !soundOn;
    localStorage.setItem("copaSound", soundOn ? "on" : "off");
    renderSound();
  };

  renderSound();
  render();
  scheduleIdle();

  connectWallet();
  setInterval(() => { if (wallet ? !active(wallet) : window.usuarioAtual?.uid && window.firebaseDb && window.firebaseDB) connectWallet(); }, 500);
})();
