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
  let withdrawals = readList("withdrawals");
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

  const SAQUES='https://script.google.com/macros/s/AKfycbzxtINasLWLedUTN0f6F2mFMJRNI78bLTlEQyH9MKD_5tEYa-l1UP9yjdtDLIEMjcZzlg/exec';
  let ocupado=false;
  const gravar=()=>{localStorage.setItem('withdrawals',JSON.stringify(withdrawals));render()};
  async function falar(body){
    const controller=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),20000);
    try{
      const r=await fetch(SAQUES,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify(body),credentials:'omit',signal:controller.signal});
      if(!r.ok)throw Error();
      const d=await r.json();
      if(body.action==="verificarColetor"&&d.success&&d.coletor==="pedidos-v1")return true;
      if(!d.success||d.payoutId!==body.payoutId||!['pendente','pago','recusado'].includes(d.status))throw Error();
      return d.status;
    }finally{clearTimeout(timeout)}
  }
  function atualizar(w,status){
    if(!['pendente','verificar'].includes(w.status))return;
    if(status==='recusado'){gains+=w.amount;w.status='devolvido'}
    else w.status=status;
    gravar();
  }
  function abrirPedidos(msg=''){
    overlay.hidden=false;
    const incerto=withdrawals.find(w=>w.origem==='planilha1'&&w.status==='verificar');
    const hist=withdrawals.map(w=>{
      const id=String(w.id).replace(/[^a-z0-9-]/gi,'').slice(0,36);
      const situacao=String(w.status).replace(/[^a-z]/gi,'');
      return '<li style="overflow-wrap:anywhere"><b>'+money(Number(w.amount))+' · '+situacao+'</b><br>'+id+'</li>';
    }).join('');
    overlay.innerHTML=`<div class="modal" role="dialog" aria-modal="true" style="max-height:88vh;overflow:auto">
    <div class="modal-head"><div><h2>Solicitar saque</h2><p class="price">Ganhos disponíveis ${money(gains)}</p></div>
    <button class="icon-btn" id="close" type="button" aria-label="Fechar">×</button></div>
    <p class="muted">Solicitação para análise. Nenhum Pix é enviado automaticamente. Use dados fictícios no teste.</p>
    <p id="avisoPedido" role="status" style="margin:12px 0;color:#f1ce73"></p>
    <label class="field">Valor solicitado (mínimo R$ 20)<input type="number" id="amount" min="20" step="1" ${incerto?'readonly':''} value="${incerto?Number(incerto.amount):gains}"></label>
    <label class="field">Chave Pix<input id="key" autocomplete="off" maxlength="77" placeholder="CPF, celular, e-mail ou chave aleatória"></label>
    <div class="actions"><button class="btn-gold" id="send" type="button">${incerto?'Reenviar mesmo protocolo':'Solicitar saque'}</button>
    <button class="btn-line" id="sync" type="button">Atualizar pedidos</button></div>
    <ul class="withdraw-list">${hist}</ul></div>`;
    const avisar=t=>$('avisoPedido').textContent=t;
    avisar(msg||(incerto?'Pedido sem confirmação. Atualize os pedidos ou repita com a mesma chave.':''));
    $('close').onclick=()=>{if(!ocupado)closeOverlay()};
    overlay.onclick=e=>{if(e.target===overlay&&!ocupado)closeOverlay()};
    const travar=()=>{ocupado=true;['send','close','sync','amount','key'].forEach(i=>$(i).disabled=true)};
    $('sync').onclick=async()=>{
      if(ocupado)return;
      travar();avisar('Consultando pedidos…');
      let falhas=0;
      try{
        const lista=withdrawals.filter(w=>w.origem==='planilha1'&&['pendente','verificar'].includes(w.status));
        for(let i=0;i<lista.length;i+=3)await Promise.all(lista.slice(i,i+3).map(async w=>{
          try{atualizar(w,await falar({action:'getPayoutStatus',payoutId:w.id}))}catch{falhas++}
        }));
      }finally{ocupado=false;abrirPedidos(falhas?'Há pedidos sem confirmação. Confira a planilha.':'Lista atualizada.')}
    };
    $('send').onclick=async()=>{
      if(ocupado)return;
      const amount=Number($('amount').value),pixKey=$('key').value.trim();
      if(!Number.isSafeInteger(amount)||amount<MIN_WITHDRAW||(!incerto&&amount>gains))return avisar('Informe um valor inteiro de R$ 20 até o total disponível.');
      if(!/^(?:[a-z0-9_][a-z0-9._+-]*@[a-z0-9.-]+\.[a-z]{2,}|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}|\+?[0-9(][0-9(). /-]{8,23})$/i.test(pixKey)||pixKey.length>77)return avisar('Confira o formato da chave Pix.');
      const w=incerto||{id:'SQ'+Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join(''),amount,available:gains,at:Date.now(),origem:'planilha1',status:'verificar'};
      travar();avisar('Registrando pedido…');
      let msg;
      try{
        if(!incerto){await falar({action:"verificarColetor"});withdrawals.unshift(w);gains-=amount;gravar()}
        const status=await falar({action:'createPayout',payoutId:w.id,pixKey,amount:w.amount,available:w.available});
        atualizar(w,status);
        msg='Pedido registrado. Estado atual — '+w.status+'.';
      }catch{msg=!withdrawals.includes(w)?'Coletor indisponível. Confira a implantação. Nenhum valor reservado.':'Sem confirmação. Valor reservado. Atualize ou reenvie com a mesma chave e protocolo. Confira se o coletor está publicado.'}
      finally{ocupado=false;abrirPedidos(msg)}
    };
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
  $("sacar").onclick = () => {
    if(!spinning&&!ocupado)abrirPedidos();
  };
  $("sound").onclick = () => {
    soundOn = !soundOn;
    localStorage.setItem("copaSound", soundOn ? "on" : "off");
    renderSound();
  };

  renderSound();
  render();
  scheduleIdle();
})();