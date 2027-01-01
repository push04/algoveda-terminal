// Real orders through Zerodha's free Kite Publisher: the dashboard only fills in the order and opens Kite, where the
// person signs in and confirms it. Nothing here can place an order by itself. Off each morning until switched on.
(function () {
  const BASKET = "https://kite.zerodha.com/connect/basket";
  const day = () => new Date(Date.now() + 19_800_000).toISOString().slice(0, 10);

  /** The order as Kite wants it, or the reason it may not be opened. `spent` is what was opened in Kite today. */
  function check(o, limits, spent) {
    const symbol = String(o.symbol ?? "").trim().toUpperCase(), qty = Number(o.qty), price = Number(o.price);
    if (!/^[A-Z0-9&-]{1,20}$/.test(symbol)) return { error: "Type the NSE symbol of one share." };
    if (!Number.isInteger(qty) || qty < 1) return { error: "Shares must be a whole number, 1 or more." };
    if (!(price > 0)) return { error: "Give the price: only limit orders are sent, so that it cannot fill far from what you saw." };
    const value = qty * price;
    if (!(limits.order > 0) || !(limits.day > 0)) return { error: "Set both limits first." };
    if (value > limits.order) return { error: `This order is worth ₹${Math.round(value)}, above your limit of ₹${limits.order} an order.` };
    // only buying puts more money at risk, so only buying counts towards the day
    const buying = o.side === "SELL" ? 0 : value;
    if (spent + buying > limits.day) return { error: `This would take today's buying to ₹${Math.round(spent + buying)}, above your limit of ₹${limits.day}.` };
    return {
      value, buying,
      order: { variety: "regular", exchange: "NSE", tradingsymbol: symbol, transaction_type: o.side === "SELL" ? "SELL" : "BUY", quantity: qty,
        order_type: "LIMIT", price, product: o.product === "MIS" ? "MIS" : "CNC", readonly: false },
    };
  }
  if (typeof module !== "undefined") { module.exports = { check, BASKET }; return; }

  const read = (k, or) => { try { return JSON.parse(localStorage.getItem(k)) ?? or; } catch { return or; } };
  const write = (k, v) => localStorage.setItem(k, JSON.stringify(v));
  const on = () => read("orders-on", "") === day();
  const limits = () => read("orders-limits", { order: 2000, day: 5000 });
  const spent = () => { const x = read("orders-spent", {}); return x.day === day() ? x.value : 0; };
  let key = "", note = "", symbols = [];

  const box = document.createElement("details");
  box.className = "card";
  box.style.marginTop = "14px";
  document.querySelector("main").append(box);

  function draw() {
    const l = limits();
    const body = !key
      ? `<p class="hint">One-time setup: at developers.kite.trade create an app of type <b>Publisher</b> (free), then paste its API key here. The key is not a secret; never paste the API secret.</p>
         <form data-f="key" class="row"><input name="key" placeholder="Publisher API key" required autocomplete="off"><button class="primary">Save key</button></form>`
      : !on()
        ? `<p class="hint">Off. Switching it on lasts until midnight.</p><button type="button" data-a="on">Switch on real orders</button>`
        : `<p class="hint"><b class="neg">Real money.</b> This opens Kite with the order filled in; it is placed only when you confirm it there. A filled order cannot be undone.</p>
           <form data-f="limits" class="row"><label>Most per order ₹ <input name="order" type="number" min="1" value="${l.order}" style="width:100px"></label><label>Most bought in a day ₹ <input name="day" type="number" min="1" value="${l.day}" style="width:100px"></label><button>Save limits</button></form>
           <form data-f="order" class="row" style="margin-top:8px"><select name="side"><option value="BUY">Buy</option><option value="SELL">Sell</option></select><input name="symbol" list="ko-symbols" placeholder="NSE symbol" required autocomplete="off"><input name="qty" type="number" min="1" step="1" placeholder="Shares" required style="width:90px"><input name="price" type="number" min="0.05" step="0.05" placeholder="Limit price ₹" required style="width:120px"><select name="product"><option value="CNC">Delivery</option><option value="MIS">Intraday</option></select><button class="primary">Open in Kite</button></form>
           <datalist id="ko-symbols">${symbols.map((s) => `<option value="${String(s).replace(/[^A-Z0-9&-]/gi, "")}">`).join("")}</datalist>
           <p class="hint">Opened to buy today: ₹${Math.round(spent())} of ₹${l.day}. Kite decides whether it was placed, so check your orders there.</p>
           <button type="button" data-a="off">Switch off</button>`;
    box.innerHTML = `<summary><b>Real orders (Zerodha)</b> <span class="mute">${on() && key ? "ON" : "off"}</span></summary>${body}<p class="hint" role="status"></p>`;
    box.querySelector('[role="status"]').textContent = note;
  }

  box.addEventListener("click", (e) => {
    const a = e.target.closest("[data-a]")?.dataset.a;
    if (!a) return;
    write("orders-on", a === "on" ? day() : "");
    note = "";
    draw();
  });

  box.addEventListener("submit", async (e) => {
    e.preventDefault();
    const what = e.target.dataset.f, x = Object.fromEntries(new FormData(e.target));
    if (what === "key") {
      const r = await (await fetch("/api/kite", { method: "POST", body: JSON.stringify(x) })).json();
      key = r.key ?? "";
      note = r.error ?? "";
    } else if (what === "limits") {
      write("orders-limits", { order: Number(x.order), day: Number(x.day) });
      note = "Limits saved.";
    } else {
      const got = check(x, limits(), spent());
      if (got.error || !on()) note = got.error ?? "Switch it on again first.";
      else {
        const f = document.createElement("form");
        f.method = "post";
        f.action = BASKET;
        f.target = "_blank";
        for (const [name, value] of [["api_key", key], ["data", JSON.stringify([got.order])]]) {
          const i = Object.assign(document.createElement("input"), { type: "hidden", name, value });
          f.append(i);
        }
        document.body.append(f);
        f.submit();
        f.remove();
        write("orders-spent", { day: day(), value: spent() + got.buying });
        note = `Opened in Kite: ${got.order.transaction_type} ${got.order.quantity} ${got.order.tradingsymbol} at ₹${got.order.price}. Confirm it there.`;
      }
      const keep = e.target;
      box.querySelector('[role="status"]').textContent = note;
      if (got.error) return keep.querySelector('[name="qty"]').focus(); // what was typed stays
    }
    draw();
  });

  Promise.all([fetch("/api/kite").then((r) => r.json()).catch(() => ({})), fetch("/api/list").then((r) => r.json()).catch(() => ({}))])
    .then(([k, l]) => { key = k.key ?? ""; symbols = (l.symbols ?? []).map((s) => s.symbol ?? s); draw(); });
  draw();
})();
