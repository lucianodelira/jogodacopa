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
  let monitor = null;
  let panel = null;
  let roundView = null;
  let toastTimer = 0;


  async function connectWallet() {
    const uid = window.usuarioAtual?.uid, db = window.firebaseDb, DB = window.firebaseDB;
    if (active(wallet)) return;
    wallet?.stop?.();
    stopWatch();
    if (panel) closeOverlay();
    wallet = null;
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
            w.version = (w.version || 0) + 1;
            w.applied = snap.data().pixAplicados || [];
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
        render();
        scheduleIdle();
        if (ready && !w.resumed) {
          w.resumed = true;
          const saved = readPix(w);
          if (saved && !hasPix(w.applied, saved.paymentId)) watch(saved, w);
          else if (saved) forgetPix(w, saved);
        }
      }, fail);
    } catch (err) { fail(err); }
    function fail(err) {
      if (!active(w)) return;
      console.error(err);
      ready = false;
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
    // Uma atualização do Firebase pode conter o prêmio antes de terminar o giro.
    const selection = spinning && roundView?.wallet === wallet ? roundView : draft();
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
    roundView = { ...authorized, wallet: w };
    pending = true;
    clearTimeout(holdTimer);
    holding = winFlash = false;
    render();
    const ticket = {...bets};
    const winner = crypto.getRandomValues(new Uint32Array(1))[0] % TEAMS.length;
    const team = TEAMS[winner], gain = (ticket[team.id] || 0) * MULT;
    try {
      // Em caso de concorrência o Firestore repete a leitura com o mesmo bilhete e resultado.
      const settled = await w.run(w.db, async tx => {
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
        return { ...debit, version:w.version };
      });
      if (active(w)) {
        roundView = { ...settled, wallet:w };
        if (w.version === settled.version) {
          credits = settled.creditsLeft;
          gains = settled.gainsLeft + gain;
        }
      }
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
      spotlight = reduced ? winner : step % TEAMS.length;
      render();
      const progress = step / Math.max(1, steps - 1);
      await wait(reduced ? 0 : Math.round(28 + progress ** 2.4 * 210));
    }
    spotlight = winner;
    $("sfx-spin")?.pause();
    roundView = null;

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
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), query.startsWith("action=create") ? 30000 : 12000);
    try {
      const response = await fetch(SCRIPT + "?" + query, {cache:"no-store", signal:ctl.signal});
      if (!response.ok) throw Error("Serviço Pix indisponível.");
      return await response.json();
    } finally { clearTimeout(timer); }
  }

  function closeOverlay() {
    panel = null;
    overlay.hidden = true;
    overlay.innerHTML = "";
    overlay.onclick = null;
    // A consulta pertence à carteira e continua com a janela fechada.
  }

  const hasPix = (ids, id) => Array.isArray(ids) && ids.some(x => String(x) === String(id));
  function readPix(w) {
    try {
      const p = JSON.parse(localStorage.getItem("pixPayment"));
      if (p?.owner === w.uid && p.paymentId && p.qrCodeBase64 &&
          Number.isFinite(p.timestamp) && Date.now() - p.timestamp < TTL)
        return {...p, paymentId:String(p.paymentId)};
    } catch {}
    return null;
  }
  function forgetPix(w, p) {
    try {
      const old = JSON.parse(localStorage.getItem("pixPayment"));
      if (old?.owner === w.uid && String(old.paymentId) === p.paymentId)
        localStorage.removeItem("pixPayment");
    } catch {}
  }

  async function grant(paymentId, w) {
    if (!active(w) || !paymentId) throw Error("Conta ou pagamento inválido.");
    const result = await w.run(w.db, async tx => {
      const snap = await tx.get(w.ref);
      if (!active(w) || !snap.exists()) throw Error("Carteira indisponível.");
      const data = snap.data(), ids = data.pixAplicados || [];
      if (!Array.isArray(ids)) throw Error("Histórico Pix inválido.");
      const applied = hasPix(ids, paymentId);
      const total = amount(amount(data.credits) + (applied ? 0 : PRICE));
      if (!applied) tx.update(w.ref, {credits:total,
        pixAplicados:[...ids,paymentId], ultimaAtualizacao:w.DB.serverTimestamp()});
      return total;
    });
    if (!active(w)) return;
    // Usa o total da transação, sem somar novamente quando o listener chegar.
    if (!hasPix(w.applied, paymentId)) credits = result;
    if (w.version) ready = true; // A transação acabou de confirmar o saldo no servidor.
    render();
  }

  function stopWatch() {
    clearTimeout(monitor?.timer);
    monitor = null;
  }

  function watch(p, w) {
    if (monitor?.w === w && monitor.p.paymentId === p.paymentId) return wakePix();
    stopWatch();
    const m = monitor = {p, w, busy:false, approved:false, errors:0};
    const current = () => monitor === m && active(w);
    const visible = () => panel?.w === w && panel.id === p.paymentId;
    const message = text => {
      if (visible() && $("pix-status")) $("pix-status").textContent = text;
    };
    function finish(error) {
      stopWatch();
      forgetPix(w, p);
      if (visible()) {
        if (error) openPay(null, error);
        else closeOverlay();
      }
      notify(error || "Pix confirmado. Créditos atualizados.", !!error);
    }
    m.tick = async () => {
      if (!current() || m.busy) return;
      clearTimeout(m.timer);
      m.busy = true;
      const started = Date.now();
      try {
        if (!m.approved) {
          message("Consultando pagamento…");
          const data = await pix("action=getPaymentStatus&paymentId=" + encodeURIComponent(p.paymentId));
          if (!current()) return;
          if (!data.success || (data.paymentId != null && String(data.paymentId) !== p.paymentId))
            throw Error("Consulta indisponível.");
          const status = String(data.status || "").trim().toLowerCase();
          m.approved = ["approved","paid"].includes(status);
          if (["rejected","cancelled","canceled","expired","refunded","charged_back"].includes(status))
            return finish("Pix encerrado sem crédito. Confira o pagamento.");
          if (!m.approved && Date.now() - p.timestamp >= TTL)
            return finish("O prazo do QR Code terminou. Se já pagou, confira o extrato antes de gerar outro.");
        }
        if (m.approved) {
          message("Pix aprovado. Atualizando créditos…");
          await grant(p.paymentId, w);
          if (current()) finish();
          return;
        }
        m.errors = 0;
        message("Aguardando pagamento…");
      } catch {
        if (!current()) return;
        m.errors++;
        message(m.approved ? "Pix aprovado. Tentando atualizar o saldo. Não pague novamente." :
          "Falha na consulta. Tentando novamente…");
      } finally {
        m.busy = false;
        if (current()) {
          const interval = document.hidden ? 10000 : started - p.timestamp < 90000 ? 2000 : 5000;
          const delay = m.errors ? Math.min(15000, 2000 * m.errors) :
            Math.max(700, interval - (Date.now() - started));
          m.timer = setTimeout(m.tick, delay);
        }
      }
    };
    m.tick();
  }

  function wakePix() {
    if (!document.hidden) monitor?.tick?.();
  }
  window.addEventListener("focus", wakePix);
  window.addEventListener("pageshow", wakePix);
  window.addEventListener("online", wakePix);
  document.addEventListener("visibilitychange", wakePix);

  function openPay(payment, error) {
    overlay.hidden = false;
    const body = error
      ? `<p class="muted" id="pix-error"></p><div class="actions"><button class="btn-gold" type="button" id="retry">Tentar de novo</button></div>`
      : payment === "loading" ? '<div class="spinner"></div>'
            : `<p class="muted" style="margin-top:12px">Pague o QR ou copie o código. Os créditos entram sozinhos quando o PIX compensar. Vale por 15 minutos.</p>
               <img class="qr" alt="QR Code do PIX" id="pix-qr">
               <div class="pix-code" id="pix-code"></div>
               <div class="actions"><button class="btn-gold" type="button" id="copy">Copiar PIX</button></div>
               <p class="muted" id="pix-status" style="margin-top:10px">Aguardando pagamento…</p>
               <button type="button" class="btn-text" id="check-pix">Já paguei · Verificar agora</button>`;
    overlay.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="pix-title">
      <div class="modal-head"><div><h2 id="pix-title">Recarga PIX</h2><p class="price">R$ ${PRICE} · ${PRICE} créditos</p></div>
      <button class="icon-btn" type="button" id="close" aria-label="Fechar">×</button></div>
      ${body}
    </div>`;
    if (error) $("pix-error").textContent = error;
    if ($("pix-qr")) {
      $("pix-qr").src = qrSrc(String(payment.qrCodeBase64));
      $("pix-code").textContent = payment.qrCodePix || "";
      $("check-pix").onclick = wakePix;
    }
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
    if (retry) retry.onclick = () => startPay();
  }

  async function startPay() {
    const w = wallet;
    if (!ready || !active(w) || locked()) return;
    const view = panel = {w};
    openPay("loading");
    try {
      let saved = monitor?.w === w ? monitor.p : readPix(w);
      if (!saved) {
        if (!w.creating) w.creating = pix("action=createPayment").then(data => {
          if (!data.success || !data.paymentId || !data.qrCodeBase64)
            throw Error("Não foi possível gerar o Pix.");
          const p = {owner:w.uid, paymentId:String(data.paymentId),
            qrCodeBase64:data.qrCodeBase64, qrCodePix:data.qrCodePix || data.pixKey || "",
            timestamp:Date.now()};
          if (active(w)) {
            try { localStorage.setItem("pixPayment", JSON.stringify(p)); } catch {}
          }
          return p;
        }).finally(() => { w.creating = null; });
        saved = await w.creating;
      }
      if (!active(w)) return;
      if (panel === view) {
        view.id = saved.paymentId;
        openPay(saved);
      }
      watch(saved, w);
    } catch {
      if (active(w) && panel === view) openPay(null, "Falha ao gerar o Pix. Tente novamente.");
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
          // Sucesso: limpa a reserva
          try {
            const DB = window.firebaseDB;
            const db = window.firebaseDb;
            await DB.updateDoc(saqueWallet.ref, {
              saldoReservado: 0,
              ultimaAtualizacao: DB.serverTimestamp(),
            });
          } catch (err) {
            console.warn("Não foi possível limpar saldoReservado", err);
          }
          pix.value = cpf.value = "";
          uid = "";
          msg.textContent = "Pedido registrado. Os ganhos foram debitados. Aguarde a análise.";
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
  $("recarga").onclick = () => startPay();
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
