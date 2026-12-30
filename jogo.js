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
  function migrateWallet() {
    if (localStorage.getItem("walletV2") === "1") return;
    localStorage.setItem("prize", "0");
    localStorage.setItem("walletV2", "1");
  }

  migrateWallet();
  let credits = readNum("credits");
  let gains = readNum("prize");
  let bets = {};
  let history = readHistory();

  let stakeCredits = 0;
  let stakeGains = 0;
  try {
    const saved = JSON.parse(localStorage.getItem("openBets") || "{}");
    const split = JSON.parse(localStorage.getItem("stakeSplit") || "{}");
    if (saved && typeof saved === "object") {
      Object.entries(saved).forEach(([id, value]) => {
        const amount = Math.floor(Number(value));
        if (byId[id] && amount > 0 && amount <= MAX_STAKE && Object.keys(bets).length < MAX_TEAMS) bets[id] = amount;
      });
    }
    const open = Object.values(bets).reduce((sum, value) => sum + value, 0);
    const fromCredits = Math.max(0, Math.floor(Number(split.credits) || 0));
    const fromGains = Math.max(0, Math.floor(Number(split.gains) || 0));
    if (fromCredits + fromGains === open) {
      stakeCredits = fromCredits;
      stakeGains = fromGains;
    } else stakeCredits = open;
  } catch {
    bets = {};
    stakeCredits = 0;
    stakeGains = 0;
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

  // === Firebase wallet sync ===
  let syncing = false;
  let unsubscribeWallet = null;
  let walletUpdateTimeout = 0;

  function scheduleWalletUpdate() {
    clearTimeout(walletUpdateTimeout);
    walletUpdateTimeout = setTimeout(updateWalletInFirebase, 400);
  }

  async function updateWalletInFirebase() {
    if (!window.usuarioAtual || !window.firebaseDb || !window.firebaseDB || syncing) return;
    const uid = window.usuarioAtual.uid;
    const DB = window.firebaseDB;
    const db = window.firebaseDb;
    const ref = DB.doc(db, "carteiras", uid);
    syncing = true;
    try {
      await DB.updateDoc(ref, {
        saldoConfirmado: gains,
        credits: credits,
        ultimaAtualizacao: DB.serverTimestamp(),
      });
    } catch (e) {
      try {
        await DB.setDoc(
          ref,
          {
            saldoConfirmado: gains,
            credits: credits,
            saldoReservado: 0,
            ultimaAtualizacao: DB.serverTimestamp(),
          },
          { merge: true }
        );
      } catch (err) {
        console.warn("Falha ao sincronizar carteira", err);
      }
    } finally {
      syncing = false;
    }
  }

  async function loadWalletFromFirebase() {
    if (!window.usuarioAtual || !window.firebaseDb || !window.firebaseDB) return;
    const uid = window.usuarioAtual.uid;
    const DB = window.firebaseDB;
    const db = window.firebaseDb;
    const ref = DB.doc(db, "carteiras", uid);

    try {
      const snap = await DB.getDoc(ref);
      if (snap.exists()) {
        const data = snap.data();
        const remoteGains = Math.floor(Number(data.saldoConfirmado) || 0);
        const remoteCredits = data.credits !== undefined ? Math.floor(Number(data.credits) || 0) : null;

        // Migração: se Firestore estiver zerado e local tiver saldo, empurra o local
        if (remoteGains === 0 && (remoteCredits === null || remoteCredits === 0) && (credits > 0 || gains > 0)) {
          await DB.setDoc(
            ref,
            {
              saldoConfirmado: gains,
              credits: credits,
              saldoReservado: 0,
              ultimaAtualizacao: DB.serverTimestamp(),
            },
            { merge: true }
          );
        } else {
          gains = remoteGains;
          if (remoteCredits !== null) credits = remoteCredits;
          save(); // persiste localmente o valor remoto
          render();
        }
      } else {
        // Cria o documento com o saldo local atual
        await DB.setDoc(ref, {
          saldoConfirmado: gains,
          credits: credits,
          saldoReservado: 0,
          ultimaAtualizacao: DB.serverTimestamp(),
        });
      }

      // Listener em tempo real
      if (unsubscribeWallet) unsubscribeWallet();
      unsubscribeWallet = DB.onSnapshot(ref, (doc) => {
        if (syncing || !doc.exists()) return;
        const data = doc.data();
        const newGains = Math.floor(Number(data.saldoConfirmado) || 0);
        const newCredits = data.credits !== undefined ? Math.floor(Number(data.credits) || 0) : credits;
        if (newGains !== gains || newCredits !== credits) {
          gains = newGains;
          credits = newCredits;
          save();
          render();
        }
      });
    } catch (e) {
      console.warn("Erro ao carregar carteira do Firebase", e);
    }
  }
  // === Fim Firebase ===

  const $ = (id) => document.getElementById(id);
  const wheel = $("wheel");
  const picker = $("picker");
  const slip = $("slip");
  const overlay = $("overlay");

  function readNum(key) {
    const value = Number(localStorage.getItem(key));
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
  }

  function readHistory() {
    try {
      const parsed = JSON.parse(localStorage.getItem("lastWinners") || "[]");
      return Array.isArray(parsed) ? parsed.filter((id) => byId[id]).slice(0, 10) : [];
    } catch {
      return [];
    }
  }

  function readList(key) {
    try {
      const parsed = JSON.parse(localStorage.getItem(key) || "[]");
      return Array.isArray(parsed) ? parsed.slice(0, 8) : [];
    } catch {
      return [];
    }
  }

  function save() {
    localStorage.setItem("credits", String(credits));
    localStorage.setItem("prize", String(gains));
    localStorage.setItem("lastWinners", JSON.stringify(history));
    localStorage.setItem("openBets", JSON.stringify(bets));
    localStorage.setItem("stakeSplit", JSON.stringify({ credits: stakeCredits, gains: stakeGains }));
    scheduleWalletUpdate();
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
    $("credits").textContent = String(credits);
    $("gains").textContent = String(gains);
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
    play.disabled = spinning || wager() === 0;
    play.textContent = spinning ? "Girando" : wager() === 0 ? "Escolha os clubes" : "Jogar";
    $("machine").classList.toggle("is-win", winFlash);
    picker.innerHTML = TEAMS.map((team) => {
      const stake = bets[team.id] || 0;
      return `<button type="button" class="club${stake ? " is-on" : ""}" data-bet="${team.id}" ${spinning ? "disabled" : ""} aria-label="Apostar 1 crédito em ${team.name}">
        ${crest(team)}<span class="club-name">${team.name}</span>${stake ? `<span class="club-stake">${stake}</span>` : ""}
      </button>`;
    }).join("");
    const rows = Object.entries(bets);
    slip.innerHTML = rows.length
      ? `<ul class="slip-list">${rows
          .map(([id, stake]) => {
            const team = byId[id];
            return `<li class="slip-row">${crest(team)}<b>${team.name}</b><em>${stake}</em><button class="minus" type="button" data-remove="${id}" aria-label="Tirar 1 crédito de ${team.name}">−</button></li>`;
          })
          .join("")}</ul><div class="slip-foot"><span>Em jogo: ${money(wager())}</span><button class="btn-text" type="button" id="clear">Limpar</button></div>`
      : "";
    const hist = $("history");
    $("history-empty").hidden = history.length > 0;
    hist.innerHTML = history.map((id) => crest(byId[id])).join("");
    save();
  }

  function place(id) {
    if (spinning) return;
    const current = bets[id] || 0;
    if (!current && Object.keys(bets).length >= MAX_TEAMS) return notify("No máximo 5 clubes por rodada.", true);
    if (current >= MAX_STAKE) return notify("Máximo de 5 neste clube.", true);
    if (credits >= 1) {
      credits -= 1;
      stakeCredits += 1;
    } else if (gains >= 1) {
      gains -= 1;
      stakeGains += 1;
    } else return notify("Sem saldo. Recarregue via PIX.", true);
    bets[id] = current + 1;
    blip("sfx-click");
    render();
    scheduleIdle();
  }

  function remove(id) {
    if (spinning || !bets[id]) return;
    bets[id] -= 1;
    if (!bets[id]) delete bets[id];
    if (stakeGains > 0) {
      stakeGains -= 1;
      gains += 1;
    } else if (stakeCredits > 0) {
      stakeCredits -= 1;
      credits += 1;
    } else credits += 1;
    blip("sfx-click");
    render();
    scheduleIdle();
  }

  function clearBets() {
    if (spinning) return;
    credits += stakeCredits;
    gains += stakeGains;
    stakeCredits = 0;
    stakeGains = 0;
    bets = {};
    render();
    scheduleIdle();
  }

  function wait(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function play() {
    if (spinning || !wager()) {
      if (!wager()) notify("Escolha pelo menos um clube.", true);
      return;
    }
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    const winner = buf[0] % TEAMS.length;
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
    const team = TEAMS[winner];
    const gain = (bets[team.id] || 0) * MULT;
    history = [team.id, ...history].slice(0, 10);
    bets = {};
    stakeCredits = 0;
    stakeGains = 0;
    if (gain > 0) {
      gains += gain;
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
    if (spinning || holding || wager()) return;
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

  function grant(paymentId) {
    const done = readList("creditedPix");
    if (done.includes(paymentId)) return;
    done.push(paymentId);
    localStorage.setItem("creditedPix", JSON.stringify(done.slice(-40)));
    localStorage.removeItem("pixPayment");
    credits += PRICE;
    notify(`PIX confirmado. +${PRICE} créditos.`);
    render();
  }

  async function watch(payment) {
    clearTimeout(pollTimer);
    const tick = async () => {
      try {
        const data = await pix(`action=getPaymentStatus&paymentId=${encodeURIComponent(payment.paymentId)}`);
        const status = String(data.status || "").toLowerCase();
        if (data.success && (status === "approved" || status === "paid")) {
          grant(payment.paymentId);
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
    openPay("loading");
    if (!force) {
      try {
        const saved = JSON.parse(localStorage.getItem("pixPayment") || "null");
        if (saved && saved.paymentId && Date.now() - saved.timestamp < TTL) {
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
        paymentId: String(data.paymentId),
        qrCodeBase64: data.qrCodeBase64,
        qrCodePix: data.qrCodePix || data.pixKey || "",
        timestamp: Date.now(),
      };
      localStorage.setItem("pixPayment", JSON.stringify(saved));
      openPay(saved);
      watch(saved);
    } catch (error) {
      openPay(null, error.message || "Falha ao gerar o PIX.");
    }
  }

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
  function migrateWallet() {
    if (localStorage.getItem("walletV2") === "1") return;
    localStorage.setItem("prize", "0");
    localStorage.setItem("walletV2", "1");
  }

  migrateWallet();
  let credits = readNum("credits");
  let gains = readNum("prize");
  let bets = {};
  let history = readHistory();

  let stakeCredits = 0;
  let stakeGains = 0;
  try {
    const saved = JSON.parse(localStorage.getItem("openBets") || "{}");
    const split = JSON.parse(localStorage.getItem("stakeSplit") || "{}");
    if (saved && typeof saved === "object") {
      Object.entries(saved).forEach(([id, value]) => {
        const amount = Math.floor(Number(value));
        if (byId[id] && amount > 0 && amount <= MAX_STAKE && Object.keys(bets).length < MAX_TEAMS) bets[id] = amount;
      });
    }
    const open = Object.values(bets).reduce((sum, value) => sum + value, 0);
    const fromCredits = Math.max(0, Math.floor(Number(split.credits) || 0));
    const fromGains = Math.max(0, Math.floor(Number(split.gains) || 0));
    if (fromCredits + fromGains === open) {
      stakeCredits = fromCredits;
      stakeGains = fromGains;
    } else stakeCredits = open;
  } catch {
    bets = {};
    stakeCredits = 0;
    stakeGains = 0;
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

  // === Firebase wallet sync ===
  let syncing = false;
  let unsubscribeWallet = null;
  let walletUpdateTimeout = 0;
  let firebaseReady = false; // só permite escrita depois da carga inicial

  function scheduleWalletUpdate() {
    if (!firebaseReady) return; // bloqueia escrita prematura
    clearTimeout(walletUpdateTimeout);
    walletUpdateTimeout = setTimeout(updateWalletInFirebase, 400);
  }

  async function updateWalletInFirebase() {
    if (!firebaseReady || !window.usuarioAtual || !window.firebaseDb || !window.firebaseDB || syncing) return;
    const uid = window.usuarioAtual.uid;
    const DB = window.firebaseDB;
    const db = window.firebaseDb;
    const ref = DB.doc(db, "carteiras", uid);
    syncing = true;
    try {
      await DB.updateDoc(ref, {
        saldoConfirmado: gains,
        credits: credits,
        ultimaAtualizacao: DB.serverTimestamp(),
      });
    } catch (e) {
      try {
        await DB.setDoc(
          ref,
          {
            saldoConfirmado: gains,
            credits: credits,
            saldoReservado: 0,
            ultimaAtualizacao: DB.serverTimestamp(),
          },
          { merge: true }
        );
      } catch (err) {
        console.warn("Falha ao sincronizar carteira", err);
      }
    } finally {
      syncing = false;
    }
  }

  async function loadWalletFromFirebase() {
    if (!window.usuarioAtual || !window.firebaseDb || !window.firebaseDB) return;
    const uid = window.usuarioAtual.uid;
    const DB = window.firebaseDB;
    const db = window.firebaseDb;
    const ref = DB.doc(db, "carteiras", uid);

    try {
      const snap = await DB.getDoc(ref);
      if (snap.exists()) {
        const data = snap.data();
        const remoteGains = Math.floor(Number(data.saldoConfirmado) || 0);
        const remoteCredits = data.credits !== undefined ? Math.floor(Number(data.credits) || 0) : null;

        // Sempre prioriza o valor remoto na carga inicial
        gains = remoteGains;
        if (remoteCredits !== null) credits = remoteCredits;
        save(); // só localStorage; a escrita no Firebase ainda está bloqueada
        render();
      } else {
        // Cria o documento com o saldo local atual (só se não existir)
        await DB.setDoc(ref, {
          saldoConfirmado: gains,
          credits: credits,
          saldoReservado: 0,
          ultimaAtualizacao: DB.serverTimestamp(),
        });
      }

      // Só libera escrita no Firebase depois da carga
      firebaseReady = true;

      // Listener em tempo real
      if (unsubscribeWallet) unsubscribeWallet();
      unsubscribeWallet = DB.onSnapshot(ref, (doc) => {
        if (syncing || !doc.exists()) return;
        const data = doc.data();
        const newGains = Math.floor(Number(data.saldoConfirmado) || 0);
        const newCredits = data.credits !== undefined ? Math.floor(Number(data.credits) || 0) : credits;
        if (newGains !== gains || newCredits !== credits) {
          gains = newGains;
          credits = newCredits;
          // Atualiza local sem disparar nova escrita
          localStorage.setItem("credits", String(credits));
          localStorage.setItem("prize", String(gains));
          render();
        }
      });
    } catch (e) {
      console.warn("Erro ao carregar carteira do Firebase", e);
      firebaseReady = true; // libera mesmo em erro para não travar o jogo
    }
  }
  // === Fim Firebase ===

  const $ = (id) => document.getElementById(id);
  const wheel = $("wheel");
  const picker = $("picker");
  const slip = $("slip");
  const overlay = $("overlay");

  function readNum(key) {
    const value = Number(localStorage.getItem(key));
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
  }

  function readHistory() {
    try {
      const parsed = JSON.parse(localStorage.getItem("lastWinners") || "[]");
      return Array.isArray(parsed) ? parsed.filter((id) => byId[id]).slice(0, 10) : [];
    } catch {
      return [];
    }
  }

  function readList(key) {
    try {
      const parsed = JSON.parse(localStorage.getItem(key) || "[]");
      return Array.isArray(parsed) ? parsed.slice(0, 8) : [];
    } catch {
      return [];
    }
  }

  function save() {
    localStorage.setItem("credits", String(credits));
    localStorage.setItem("prize", String(gains));
    localStorage.setItem("lastWinners", JSON.stringify(history));
    localStorage.setItem("openBets", JSON.stringify(bets));
    localStorage.setItem("stakeSplit", JSON.stringify({ credits: stakeCredits, gains: stakeGains }));
    scheduleWalletUpdate();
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
    $("credits").textContent = String(credits);
    $("gains").textContent = String(gains);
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
    play.disabled = spinning || wager() === 0;
    play.textContent = spinning ? "Girando" : wager() === 0 ? "Escolha os clubes" : "Jogar";
    $("machine").classList.toggle("is-win", winFlash);
    picker.innerHTML = TEAMS.map((team) => {
      const stake = bets[team.id] || 0;
      return `<button type="button" class="club${stake ? " is-on" : ""}" data-bet="${team.id}" ${spinning ? "disabled" : ""} aria-label="Apostar 1 crédito em ${team.name}">
        ${crest(team)}<span class="club-name">${team.name}</span>${stake ? `<span class="club-stake">${stake}</span>` : ""}
      </button>`;
    }).join("");
    const rows = Object.entries(bets);
    slip.innerHTML = rows.length
      ? `<ul class="slip-list">${rows
          .map(([id, stake]) => {
            const team = byId[id];
            return `<li class="slip-row">${crest(team)}<b>${team.name}</b><em>${stake}</em><button class="minus" type="button" data-remove="${id}" aria-label="Tirar 1 crédito de ${team.name}">−</button></li>`;
          })
          .join("")}</ul><div class="slip-foot"><span>Em jogo: ${money(wager())}</span><button class="btn-text" type="button" id="clear">Limpar</button></div>`
      : "";
    const hist = $("history");
    $("history-empty").hidden = history.length > 0;
    hist.innerHTML = history.map((id) => crest(byId[id])).join("");
    save();
  }

  function place(id) {
    if (spinning) return;
    const current = bets[id] || 0;
    if (!current && Object.keys(bets).length >= MAX_TEAMS) return notify("No máximo 5 clubes por rodada.", true);
    if (current >= MAX_STAKE) return notify("Máximo de 5 neste clube.", true);
    if (credits >= 1) {
      credits -= 1;
      stakeCredits += 1;
    } else if (gains >= 1) {
      gains -= 1;
      stakeGains += 1;
    } else return notify("Sem saldo. Recarregue via PIX.", true);
    bets[id] = current + 1;
    blip("sfx-click");
    render();
    scheduleIdle();
  }

  function remove(id) {
    if (spinning || !bets[id]) return;
    bets[id] -= 1;
    if (!bets[id]) delete bets[id];
    if (stakeGains > 0) {
      stakeGains -= 1;
      gains += 1;
    } else if (stakeCredits > 0) {
      stakeCredits -= 1;
      credits += 1;
    } else credits += 1;
    blip("sfx-click");
    render();
    scheduleIdle();
  }

  function clearBets() {
    if (spinning) return;
    credits += stakeCredits;
    gains += stakeGains;
    stakeCredits = 0;
    stakeGains = 0;
    bets = {};
    render();
    scheduleIdle();
  }

  function wait(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function play() {
    if (spinning || !wager()) {
      if (!wager()) notify("Escolha pelo menos um clube.", true);
      return;
    }
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    const winner = buf[0] % TEAMS.length;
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
    const team = TEAMS[winner];
    const gain = (bets[team.id] || 0) * MULT;
    history = [team.id, ...history].slice(0, 10);
    bets = {};
    stakeCredits = 0;
    stakeGains = 0;
    if (gain > 0) {
      gains += gain;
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
    if (spinning || holding || wager()) return;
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

  function grant(paymentId) {
    const done = readList("creditedPix");
    if (done.includes(paymentId)) return;
    done.push(paymentId);
    localStorage.setItem("creditedPix", JSON.stringify(done.slice(-40)));
    localStorage.removeItem("pixPayment");
    credits += PRICE;
    notify(`PIX confirmado. +${PRICE} créditos.`);
    render();
  }

  async function watch(payment) {
    clearTimeout(pollTimer);
    const tick = async () => {
      try {
        const data = await pix(`action=getPaymentStatus&paymentId=${encodeURIComponent(payment.paymentId)}`);
        const status = String(data.status || "").toLowerCase();
        if (data.success && (status === "approved" || status === "paid")) {
          grant(payment.paymentId);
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
    openPay("loading");
    if (!force) {
      try {
        const saved = JSON.parse(localStorage.getItem("pixPayment") || "null");
        if (saved && saved.paymentId && Date.now() - saved.timestamp < TTL) {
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
        paymentId: String(data.paymentId),
        qrCodeBase64: data.qrCodeBase64,
        qrCodePix: data.qrCodePix || data.pixKey || "",
        timestamp: Date.now(),
      };
      localStorage.setItem("pixPayment", JSON.stringify(saved));
      openPay(saved);
      watch(saved);
    } catch (error) {
      openPay(null, error.message || "Falha ao gerar o PIX.");
    }
  }

  const SAQUES = "https://script.google.com/macros/s/AKfycbzxtINasLWLedUTN0f6F2mFMJRNI78bLTlEQyH9MKD_5tEYa-l1UP9yjdtDLIEMjcZzlg/exec"; // Apenas o coletor, sem chaves de banco.

  const sorteioId=n=>Array.from(crypto.getRandomValues(new Uint8Array(n)),b=>b.toString(16).padStart(2,"0")).join("");

  function sessaoSaque(){
    const nome="copa:historico:v4";
    let id=localStorage.getItem(nome);
    if(!/^s[a-f0-9]{64}$/.test(id||"")){
      id="s"+sorteioId(32);
      localStorage.setItem(nome,id);
    }
    return id;
  }

  async function abrirSaque(){
    if(spinning||!overlay.hidden)return;

    let valorGanhos = 0;
    let total = 0;
    const fmt = n => Number(n).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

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

        <button type="submit" class="btn-gold" id="svEnviar" disabled>
          Solicitar saque
        </button>

      </form>

    </div>`;

    const pix = $('svPix'),
          cpf = $('svCpf'),
          msg = $('svMsg'),
          btn = $('svEnviar'),
          valorInput = $('svValor');

    let sessao, uid = '', busy = false, pronto = false, saiu = false, ctl;

    function fechar(){
      saiu = true;
      ctl?.abort();
      pix.value = cpf.value = '';
      document.removeEventListener('keydown', esc);
      overlay.onclick = null;
      closeOverlay();
      $('sacar').focus();
    }

    const esc = e => {
      if (e.key === 'Escape') fechar();
    };

    document.addEventListener('keydown', esc);
    $('svFechar').onclick = fechar;
    overlay.onclick = e => {
      if (e.target === overlay) fechar();
    };

    cpf.oninput = () => {
      uid = '';
      cpf.value = cpf.value
        .replace(/\D/g, '')
        .slice(0, 11)
        .replace(/^(\d{3})(\d)/, '$1.$2')
        .replace(/^(\d{3}\.\d{3})(\d)/, '$1.$2')
        .replace(/(\.\d{3})(\d)/, '$1-$2');
    };

    pix.oninput = () => uid = '';

    function bloquear(){
      btn.disabled = busy || !pronto || total < MIN_WITHDRAW;
    }

    // Confirma o valor no Firebase
    try {
      if (!window.usuarioAtual || !window.firebaseDb || !window.firebaseDB) {
        throw new Error('Firebase não disponível');
      }
      const DB = window.firebaseDB;
      const db = window.firebaseDb;
      const snap = await DB.getDoc(DB.doc(db, 'carteiras', window.usuarioAtual.uid));
      if (!snap.exists()) throw new Error('Carteira não encontrada');

      valorGanhos = Math.floor(Number(snap.data().saldoConfirmado) || 0);
      total = valorGanhos;
      valorInput.value = fmt(valorGanhos);
      pronto = true;

      if (valorGanhos < MIN_WITHDRAW) {
        msg.textContent = `Saque mínimo de R$ ${MIN_WITHDRAW}.`;
      } else {
        msg.textContent = 'Valor confirmado no Firebase. Preencha os dados para solicitar.';
      }
    } catch (e) {
      console.warn(e);
      msg.textContent = 'Não foi possível ler o saldo no Firebase.';
      valorInput.value = '—';
    }

    bloquear();

    async function chamar(dados){
      if (saiu || busy) return;
      const envio = dados.acao === 'registrarFirebase';
      busy = true;
      bloquear();
      pix.disabled = cpf.disabled = envio;
      msg.textContent = envio ? 'Registrando pedido…' : 'Processando…';

      ctl = new AbortController();
      const tempo = setTimeout(() => ctl.abort(), 20000);

      try {
        const r = await fetch(SAQUES, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          credentials: 'omit',
          cache: 'no-store',
          referrerPolicy: 'no-referrer',
          body: JSON.stringify({ ...dados, sessao }),
          signal: ctl.signal
        });

        if (!r.ok) throw Error('HTTP ' + r.status);
        const d = await r.json();
        if (saiu) return;

        // Mostra a resposta real do servidor para diagnóstico
        if (!d.ok) {
          msg.textContent = (d.erro || 'Falha no servidor') + ' | Resposta: ' + JSON.stringify(d);
          return;
        }

        if (envio) {
          try {
            const DB = window.firebaseDB;
            const db = window.firebaseDb;
            await DB.updateDoc(DB.doc(db, 'carteiras', window.usuarioAtual.uid), {
              saldoConfirmado: 0,
              ultimaAtualizacao: DB.serverTimestamp()
            });
            gains = 0;
            save();
            render();
          } catch (err) {
            console.warn('Não foi possível zerar o saldo no Firebase', err);
          }
          pix.value = cpf.value = '';
          uid = '';
          msg.textContent = 'Pedido registrado na planilha. Os ganhos foram debitados. Aguarde a análise.';
          pronto = false;
          bloquear();
        }
      } catch {
        if (saiu) return;
        msg.textContent = 'Erro de comunicação. Feche e abra o menu para tentar novamente.';
      } finally {
        clearTimeout(tempo);
        busy = false;
        pix.disabled = cpf.disabled = false;
        bloquear();
      }
    }

    $('svForm').onsubmit = e => {
      e.preventDefault();
      if (btn.disabled || busy || !pronto || total < MIN_WITHDRAW) return;

      const doc = cpf.value.replace(/\D/g, '');
      if (doc.length !== 11) {
        msg.textContent = 'Preencha o CPF com 11 dígitos.';
        return;
      }

      if (!uid) uid = 'u' + sorteioId(16);

      chamar({
        acao: 'registrarFirebase',
        cpf: doc,
        chave: pix.value.trim(),
        uid,
        valor: valorGanhos
      });
    };

    try {
      sessao = sessaoSaque();
    } catch {
      msg.textContent = 'O navegador bloqueou o armazenamento da sessão.';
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
  $("sacar").textContent="Solicitar saque via Pix";

  const regra=document.querySelector(".rules li:last-child span");

  if(regra)regra.textContent="Os pontos do jogo não comprovam saldo financeiro. Solicitações ficam sujeitas à conferência.";

  $("sacar").onclick = () => {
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

  // Carrega e sincroniza a carteira do Firebase (após o render inicial)
  loadWalletFromFirebase();

})();

