/* Games — the table, and the theme switch.

   Every page works with this file blocked except the table itself, which is a card game and
   cannot be one without it.

   One poll and one move, the same arrangement J6 uses, because this host cannot do WebSockets.
   The cadence inverts the obvious one: two seconds while you are waiting on somebody, nine
   while the table is waiting on YOU — you already have the state you are acting on.

   The page is a renderer and nothing else. It decides nothing: what is playable, whose turn it
   is and what a card does all come from the server, because a browser is a thing anybody can
   edit. The one thing worked out here is the sentence under the pile, and that is worked out
   from the same payload everybody gets. */
(function () {
  "use strict";

  /* ---------- theme ---------- */
  document.querySelectorAll("[data-theme-toggle]").forEach(function (button) {
    button.addEventListener("click", function () {
      var root = document.documentElement;
      var next = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
      root.setAttribute("data-theme", next);
      try { localStorage.setItem("games-theme", next); } catch (e) { /* private window */ }
    });
  });

  /* ---------- handing a table to somebody ----------
     The phone's own share sheet where there is one — it knows which apps are on the phone —
     and a copy of the link where there is not. */
  document.querySelectorAll("[data-share]").forEach(function (button) {
    var url = button.dataset.share, plain = button.textContent;
    if (navigator.share) { button.textContent = plain = "More ways"; }
    button.addEventListener("click", function () {
      if (navigator.share) {
        navigator.share({ title: document.title, url: url }).catch(function () {});
        return;
      }
      var copied = function () {
        button.textContent = "Link copied";
        setTimeout(function () { button.textContent = plain; }, 2200);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url).then(copied, function () {
          window.prompt("Copy this link", url);
        });
      } else {
        window.prompt("Copy this link", url);
      }
    });
  });

  /* ---------- scanning one ----------
     Only where the browser can read a QR code itself. Whatever the camera sees, the page
     only ever follows one of OUR table links, or takes a bare code: a QR code can say
     anything at all, and a page that went wherever a camera pointed it is a page anybody
     could send anywhere. */
  var scanButton = document.querySelector("[data-scan]");
  if (scanButton && "BarcodeDetector" in window && navigator.mediaDevices
      && navigator.mediaDevices.getUserMedia) {
    scanButton.hidden = false;
    scanButton.addEventListener("click", scanForATable);
  }

  function tableIn(text, base) {
    var t = (text || "").trim();
    if (/^[A-Za-z0-9]{4,8}$/.test(t)) { return t.toUpperCase(); }
    try {
      var url = new URL(t, location.href);
      if (url.origin !== location.origin || url.pathname.indexOf(base) !== 0) { return null; }
      var code = url.pathname.slice(base.length).replace(/\/$/, "");
      return /^[A-Za-z0-9]{4,8}$/.test(code) ? code.toUpperCase() : null;
    } catch (e) {
      return null;
    }
  }

  function scanForATable() {
    var base = scanButton.dataset.scan;
    var sheet = document.getElementById("scan-sheet"), scrim = document.getElementById("scan-scrim");
    var video = document.getElementById("scan-video"), note = document.getElementById("scan-note");
    var detector, stream = null, stopped = false;
    try {
      detector = new window.BarcodeDetector({ formats: ["qr_code"] });
    } catch (e) {
      scanButton.hidden = true;
      return;
    }
    function stop() {
      stopped = true;
      if (stream) { stream.getTracks().forEach(function (t) { t.stop(); }); }
      sheet.hidden = true;
      scrim.hidden = true;
    }
    document.getElementById("scan-close").onclick = stop;
    scrim.onclick = stop;
    sheet.hidden = false;
    scrim.hidden = false;
    note.textContent = "Point it at the code on the other phone.";
    navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false })
      .then(function (s) {
        stream = s;
        if (stopped) { stop(); return; }
        video.srcObject = s;
        video.play();
        (function look() {
          if (stopped) { return; }
          detector.detect(video).then(function (codes) {
            for (var i = 0; i < codes.length; i += 1) {
              var code = tableIn(codes[i].rawValue, base);
              if (code) {
                note.textContent = "Table " + code + " — sitting you down…";
                stop();
                location.href = base + code;
                return;
              }
            }
            if (codes.length) { note.textContent = "That code is not one of our tables."; }
            setTimeout(look, 250);
          }, function () { setTimeout(look, 400); });
        })();
      }, function () {
        note.textContent = "The camera was not allowed. Use your phone's own camera, "
          + "or type the code.";
      });
  }

  var table = document.getElementById("table");
  if (!table) { return; }

  var POLL = table.dataset.poll, MOVE = table.dataset.move;
  var CARDS = JSON.parse(table.dataset.cards);
  var state = JSON.parse(table.dataset.boot);
  var etag = null, busy = false, clockTimer = null;

  var SHORT = { red: "c-r", yellow: "c-y", green: "c-g", blue: "c-b" };

  /* Each seat has a colour of its own for its face and its name plate — the same six, in
     the same order, as the pieces on a board, so a player is the same person in every
     game. Not the colours of the deck: a seat is somebody, and a card is somebody else. */
  var COLOURS = ["red", "yellow", "blue", "green", "purple", "orange"];
  function colourOf(seat) { return COLOURS[seat % COLOURS.length]; }
  function firstLetter(name) {
    var t = (name || "").trim();
    return t ? t.charAt(0).toUpperCase() : "?";
  }

  function el(id) { return document.getElementById(id); }
  function csrf() {
    var m = document.cookie.match(/(^|;\s*)csrftoken=([^;]+)/);
    return m ? decodeURIComponent(m[2]) : "";
  }
  function clear(node) { while (node.firstChild) { node.removeChild(node.firstChild); } }
  function make(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) { node.className = cls; }
    if (text !== undefined) { node.textContent = text; }
    return node;
  }
  function initials(name) {
    var bits = (name || "").trim().split(/\s+/).filter(Boolean);
    if (!bits.length) { return "?"; }
    return bits.length > 1 ? bits[0][0] + bits[1][0] : bits[0].slice(0, 2);
  }

  /* The people are drawn in people.js, shared with every other table. A card is one kind of
     description: its colour, its value, and the words a screen reader should hear. */
  var People = window.GamesPeople;
  var looksOf = People.looksOf;

  function figure(index, back, her) {
    var card = index === null ? { c: null, v: "wild" } : CARDS[index];
    return People.figure({ c: card.c, v: card.v, back: back, her: her,
                           label: (!back && index !== null) ? name(index) : null });
  }


  function who(index, opts) {
    opts = opts || {};
    var node = make(opts.button ? "button" : "span", "who" + (opts.cls ? " " + opts.cls : ""));
    if (opts.button) { node.type = "button"; }
    node.appendChild(figure(index, opts.back, opts.her));
    return node;
  }

  /* ---------- getting from one place on the table to another ----------
     Measured off the page rather than written down: the line is laid out by flexbox and
     the queue sits wherever the screen left room for it, so the only honest source for the
     distance between them is the two boxes themselves. */
  function travel(node, to) {
    if (!to || !to.getBoundingClientRect) { return null; }
    var a = to.getBoundingClientRect(), b = node.getBoundingClientRect();
    if (!a.width || !b.width) { return null; }
    return { x: a.left - b.left + (a.width - b.width) / 2,
             y: a.top - b.top + (a.height - b.height) / 2 };
  }

  /* Where something is on the screen right now, before the state it belongs to is
     replaced. Read at the moment of the change and nowhere else: a rect costs a layout,
     and this is the one boundary worth paying for. */
  function boxOf(node) {
    if (!node || !node.getBoundingClientRect) { return null; }
    var r = node.getBoundingClientRect();
    return r.width ? r : null;
  }

  /* Put a newly drawn figure back where the old one was, and let it travel in. */
  function arrive(node, from) {
    var to = boxOf(node);
    if (!node || !from || !to) { return; }
    var dx = from.left - to.left + (from.width - to.width) / 2;
    var dy = from.top - to.top + (from.height - to.height) / 2;
    node.style.setProperty("--from", "translate(" + dx.toFixed(0) + "px," + dy.toFixed(0)
      + "px) scale(" + (from.width / to.width).toFixed(3) + ")");
    once(node, "arriving");
  }

  function once(node, cls) {
    node.classList.add(cls);
    var off = function () {
      node.classList.remove(cls);
      node.removeEventListener("animationend", off);
    };
    node.addEventListener("animationend", off);
  }

  /* ---------- the one sentence ----------
     Worked out from the payload rather than read off a log, so it says what to do rather than
     what happened. The catch is the case that earns it: being told somebody is one card from
     out, in the five seconds you can do something about it. */
  function sentence(game) {
    var mine = game.turn === state.you;
    var seats = state.seats;
    if (game.uno_open && game.uno_seat !== state.you && seats[game.uno_seat]) {
      return [seats[game.uno_seat].name, " is down to one card — and said nothing."];
    }
    if (!mine) { return ["Waiting for ", seats[game.turn] ? seats[game.turn].name : "somebody"]; }
    if (game.need_colour) { return [null, "Pick a colour."]; }
    if (game.need_swap) { return [null, "Pick whose hand to take."]; }
    if (game.pending) {
      /* What answers a stack is whatever kind started it, and the playable list is exactly
         those — so the one word is read off them rather than worked out again here. */
      var answer = game.playable.length ? CARDS[game.playable[0]].v : null;
      return [null, answer
        ? game.pending + " cards coming to you — play a " + (answer === "draw4" ? "+4" : "+2")
          + " to pass them on, or take them."
        : "Taking " + game.pending + " cards for you."];
    }
    // Naming the card you just drew is most of what made drawing feel like a punishment:
    // something appeared somewhere in a fan of seven and you had to find it.
    if (game.drew !== null && game.playable.indexOf(game.drew) !== -1) {
      return [null, "You drew the " + name(game.drew) + " — play it, or keep it and pass."];
    }
    if (game.drew !== null) { return [null, "Nothing in that one — keep it and pass."]; }
    if (game.playable.length) { return [null, "Your turn — " + matching(game) + "."]; }
    // Nothing matches, so one is already on the way: the table draws for you rather than
    // asking you to tap to be told there was nothing to decide.
    return [null, "Nothing matches — taking one card for you."];
  }

  /* What matches, in the words people use at a real table: the colour in play, or the
     same number or sign as the one in the middle. Description only — which of yours
     actually fit is still the server's list, and those are the ones lit up. */
  var SIGN = { skip: "skip", reverse: "reverse", draw2: "+2" };
  function matching(game) {
    var top = game.top === null ? null : CARDS[game.top];
    var said = game.colour ? "play any " + game.colour : "play any colour";
    if (top && top.c) { said += ", or any " + (SIGN[top.v] || top.v); }
    return said;
  }

  function say(game) {
    var parts = sentence(game);
    var node = el("said");
    node.classList.toggle("mine", game.turn === state.you);
    clear(node);
    if (parts[0]) { node.appendChild(make("b", null, parts[0])); }
    node.appendChild(document.createTextNode(parts[1]));
  }

  /* ---------- the one button ----------
     Take one, Keep it and pass, UNO and Caught! are never all true at once, so only the one
     that is shows. */
  function action(game) {
    /* ---------- the two buttons ----------
       Take one and Keep it and pass are never both true, so they are one button that
       changes. UNO and Caught! are a race against somebody else, so they have the round
       red button of their own, which lights when it can be pressed. */
    var button = el("act");
    var mine = game.turn === state.you;
    button.className = "btn ghost";
    button.disabled = false;
    if (mine && game.drew !== null) {
      button.textContent = "Keep it and pass";
      button.dataset.what = "pass";
    } else {
      /* Plain words. "Take one" was the people-as-cards way of saying it and nobody who
         has played UNO anywhere else reads it as the draw pile. */
      button.textContent = mine && game.pending ? "Take " + game.pending + " cards"
                                                : "Draw a card";
      button.dataset.what = "draw";
      button.disabled = !mine || game.need_colour || game.need_swap;
    }

    var uno = el("uno");
    var held = game.hand.length;
    var said = !!(game.said_uno && game.said_uno[state.you]);
    var caught = game.uno_open && game.uno_seat !== null && game.uno_seat !== state.you;
    /* When the table calls it for you, the button only lights to catch somebody else: a
       button pulsing at you to do something already done is a button that lies. */
    var auto = !!(state.options && state.options.auto_uno);
    var call = !auto && held > 0 && held <= 2 && !said;
    var who = caught ? state.seats[game.uno_seat] : null;
    uno.disabled = !(caught || call);
    uno.classList.toggle("live", !uno.disabled);
    uno.textContent = caught ? "Catch!" : "UNO!";
    uno.dataset.what = caught ? "catch" : "uno";
    uno.setAttribute("aria-label", caught
      ? "Catch " + (who ? who.name : "them") + " — they did not call UNO"
      : "Call UNO");
  }

  /* ---------- the clock ----------
     A width transition driven off the deadline the server already sends. One interval for the
     whole table, not one per render. */
  function clock(game) {
    /* The same deadline drains in two places: the hairline under the table, and round the
       face of whoever is thinking — which is where everybody is already looking. One
       interval for the whole table, not one per render. */
    var bar = el("clock");
    var fill = bar.firstElementChild;
    var face = game.turn === state.you ? el("me-seat") : seatNodes[game.turn];
    Object.keys(seatNodes).forEach(function (k) {
      if (seatNodes[k] !== face) { seatNodes[k].style.removeProperty("--t"); }
    });
    if (face !== el("me-seat")) { el("me-seat").style.removeProperty("--t"); }
    if (!game.turn_until) { bar.hidden = true; return; }
    bar.hidden = false;
    var ends = Date.parse(game.turn_until);
    var tick = function () {
      var left = Math.max(0, ends - Date.now()) / 1000;
      var share = Math.max(0, Math.min(1, left / (game.turn_seconds || 30)));
      fill.style.transform = "scaleX(" + share.toFixed(3) + ")";
      bar.classList.toggle("low", share < 0.18);
      if (face) { face.style.setProperty("--t", share.toFixed(3)); }
    };
    bar.classList.toggle("mine", game.turn === state.you);
    clearInterval(clockTimer);
    tick();
    clockTimer = setInterval(tick, 1000);
  }

  /* ---------- who sits where ----------
     Everybody else round the far side of the felt, as a share of its width and height, by
     how many of them there are. The first is on your left — the next to play while play
     goes clockwise — and the last on your right, as they would be round a real table. */
  var PLACES = {
    1: [[50, 14]],
    2: [[25, 17], [75, 17]],
    3: [[15, 34], [50, 13], [85, 34]],
    4: [[13, 41], [32, 15], [68, 15], [87, 41]],
    5: [[12, 47], [22, 19], [50, 11], [78, 19], [88, 47]]
  };
  var seatNodes = {};

  /* A face and a name plate, built once a round and kept: they are redrawn on every poll
     otherwise, forty-odd nodes a face, every two seconds, for nothing. */
  function seatNode(index) {
    if (seatNodes[index]) { return seatNodes[index]; }
    var seat = state.seats[index] || { name: "" };
    var node = make("div", "seat seat-kit-" + colourOf(index));
    var tile = make("span", "tile");
    tile.appendChild(People.face({ c: colourOf(index), v: firstLetter(seat.name) }));
    var count = make("span", "count");
    tile.appendChild(count);
    node.appendChild(tile);
    node.appendChild(make("span", "plate", seat.name));
    node.appendChild(make("span", "vh"));
    seatNodes[index] = node;
    return node;
  }

  function renderSeats(game) {
    var box = el("seats"), n = state.seats.length, others = [];
    var me = state.you === null || state.you === undefined ? -1 : state.you;
    for (var k = 1; k <= n; k += 1) {
      var index = (me + k) % n;
      if (index !== me && others.indexOf(index) === -1) { others.push(index); }
    }
    var places = PLACES[others.length] || PLACES[5];
    others.forEach(function (index, i) {
      var node = seatNode(index), at = places[i] || places[places.length - 1];
      node.style.left = at[0] + "%";
      node.style.top = at[1] + "%";
      if (node.parentNode !== box) { box.appendChild(node); }
      node.classList.toggle("turn", game.turn === index);
      var held = game.counts[index], count = node.querySelector(".count");
      count.textContent = held === 1 ? "UNO" : String(held);
      count.classList.toggle("uno", held === 1);
      node.lastChild.textContent = " is holding " + held + (held === 1 ? " card" : " cards");
    });

    var mine = el("me-seat");
    if (me >= 0 && !mine.firstChild) {
      mine.className = "spot mine seat-kit-" + colourOf(me);
      var tile = make("span", "tile");
      tile.appendChild(People.face({ c: colourOf(me),
                                     v: firstLetter((state.seats[me] || {}).name) }));
      mine.appendChild(tile);
      mine.appendChild(make("span", "plate", "You"));
    }
    mine.classList.toggle("turn", game.turn === me);
  }

  function seatRow(into, seat, index, game) {
    var row = make("div", "item");
    if (game) { row.appendChild(make("span", "rank", String(index + 1))); }
    var face = make("span", "av kit-" + colourOf(seat.position), initials(seat.name));
    row.appendChild(face);
    var who = make("div", "grow");
    who.appendChild(make("b", null, seat.name + (seat.position === state.you ? " (you)" : "")));
    row.appendChild(who);
    row.appendChild(make("span", game ? "sc" : "pill", String(seat.score)));
    into.appendChild(row);
  }

  function render() {
    var game = state.game;
    var lobby = el("lobby"), play = el("play"), over = el("over");

    if (!game) {
      lobby.hidden = false; play.hidden = true; over.hidden = true;
      clear(el("lobby-seats"));
      state.seats.forEach(function (seat, i) { seatRow(el("lobby-seats"), seat, i, null); });
      el("lobby-rules").textContent = rulesLine();
      return;
    }

    if (game.phase !== "playing") {
      lobby.hidden = true; play.hidden = true; over.hidden = false;
      clearInterval(clockTimer);
      var pile = el("over-card");
      clear(pile);
      if (game.top !== null) { pile.appendChild(who(game.top)); }
      var winner = game.winner === null ? null : state.seats[game.winner];
      var title = el("over-title");
      title.textContent = game.winner === state.you ? "You win!" : "Round over";
      title.classList.toggle("lost", game.winner !== state.you);
      el("over-who").textContent = winner
        ? (game.winner === state.you ? "You went out" : winner.name + " went out")
        : "Round over";
      el("over-score").textContent = "Round " + state.round;
      var board = el("over-seats");
      clear(board);
      state.seats.slice().sort(function (a, b) { return b.score - a.score; })
        .forEach(function (seat, i) { seatRow(board, seat, i, game); });
      el("over-note").textContent = state.target
        ? "Playing to " + state.target + ". The score carries between rounds."
        : "The score carries between rounds.";
      return;
    }

    lobby.hidden = true; play.hidden = true; over.hidden = true;
    play.hidden = false;
    var mine = game.turn === state.you;

    renderSeats(game);

    /* The ring wears the colour in play and turns the way play is going. The colour is
       named underneath as well, because a ring of colour is only a colour. */
    el("ring").className = "ring " + (SHORT[game.colour] || "")
      + (game.direction === -1 ? " ccw" : "");
    el("colour-word").textContent = game.colour || "your choice";
    el("draw-count").textContent = "Draw · " + game.draw_count;
    el("draw-pile").disabled = !mine || game.drew !== null || game.need_colour || game.need_swap;

    renderTable(game, mine);
    el("hand").classList.toggle("mine", mine);

    say(game);
    action(game);
    clock(game);
    nudge(mine);
    shout(game);
    tell(game);

    var wild = mine && game.need_colour, swap = mine && game.need_swap;
    el("colour-picker").hidden = !wild;
    el("swap-picker").hidden = !swap;
    el("scrim").hidden = !(wild || swap);
    if (wild) { colours(game.hand); }
    if (swap) {
      var list = el("swap-list");
      clear(list);
      state.seats.forEach(function (seat, index) {
        if (index === state.you) { return; }
        var button = make("button", "btn ghost",
                          seat.name + " · " + game.counts[index] + " cards");
        button.type = "button";
        button.addEventListener("click", function () { send({ what: "swap", seat: index }); });
        list.appendChild(button);
      });
    }
  }

  /* ---------- the queue, and the one in the middle ----------
     Redrawn only when they have actually changed. There is no animation of theirs to
     protect, but they are rebuilt every two seconds for the whole length of a game, and a
     figure is thirty-odd nodes — there is no reason for that to cost anything.

     The ones already out stand behind with their backs turned, exactly as the two face-down
     cards did before: the server never has to say who they were, and nobody has to decide
     whether remembering it for you is an advantage. */
  var tableAt = null;

  function renderTable(game, mine) {
    var now = [game.top, state.round].join(":");
    if (now !== tableAt) {
      tableAt = now;
      var queue = el("draw-pile");
      clear(queue);
      /* Two of them. Each has hands and feet, and three overlapping read as one animal
         with a lot of limbs; the number underneath says how many there really are. */
      /* The two still waiting to be dealt are a couple, standing closer than two
         strangers in a queue would, one leaning a little towards the other. Nothing is
         said about it and nothing needs to be: it is the quietest corner of the table and
         somebody will notice it eventually. */
      for (var q = 0; q < 2; q += 1) {
        var waiting = who(null, { back: true, her: q === 0 });
        waiting.style.zIndex = String(10 - q);
        queue.appendChild(waiting);
      }
      /* Three of them, on different clocks, so they come up one at a time. */
      for (var h = 0; h < 3; h += 1) {
        var heart = make("span", "heart");
        heart.style.setProperty("--off", (h * 2.3).toFixed(1) + "s");
        heart.style.setProperty("--lean", (h - 1) * 11 + "px");
        queue.appendChild(heart);
      }

      /* Just the one. Two faint figures behind them was the two face-down cards the pile
         used to show, carried over without being looked at: at that size and that opacity
         they did not read as people standing further back, they read as a smudge around
         the one in front. What they were there to say — how played-on the table is — the
         number under the queue already says. */
      var played = el("disc");
      clear(played);
      if (game.top !== null) { played.appendChild(who(game.top)); }
    }
    renderLine(game, mine);
  }

  /* ---------- your line ----------
     KEYED BY CARD, and that is the whole reason any of this moves. Rebuilding it on every
     poll — twice a second — meant nobody could step forward, step out or be handed over,
     because the element doing it was thrown away before it finished. It is also thirty
     nodes a figure, rebuilt for nothing. Now somebody still in your hand is still the same
     element, and the browser moves them from wherever they were to wherever they go.

     Each index is one physical card of the 108, so no hand holds the same key twice. */
  var lineNodes = {};

  /* Which idle, how long it takes and how far into it they already are — all three off the
     card, so the red 7 always fidgets the way the red 7 fidgets. */
  function setIdle(node, index) {
    var card = CARDS[index];
    var n = (card.c || "w").charCodeAt(0) * 29 + String(card.v).charCodeAt(0) * 11 + index;
    node.dataset.idle = String(n % 4);
    node.style.setProperty("--beat", (2.3 + (n % 7) * 0.31).toFixed(2) + "s");
    node.style.setProperty("--off", "-" + ((n % 13) * 0.29).toFixed(2) + "s");
  }

  function renderLine(game, mine) {
    var hand = el("hand"), want = game.hand, arrived = [];

    /* Gone from your hand. Whoever is now standing in the middle is the one you just sent
       out, so they walk there; anybody who left another way — the seven swap takes a whole
       hand at once — simply goes, because walking them to the middle would be a lie. */
    Object.keys(lineNodes).forEach(function (key) {
      var index = Number(key);
      if (want.indexOf(index) !== -1) { return; }
      var node = lineNodes[index];
      delete lineNodes[index];
      if (!node.parentNode) { return; }
      if (index === game.top) { stepOut(node); }
      else { node.parentNode.removeChild(node); }
    });

    want.forEach(function (index, i) {
      var node = lineNodes[index];
      if (!node) {
        node = who(index, { button: true });
        node.addEventListener("click", function () {
          if (!node.classList.contains("on")) { return; }
          /* Stand them up the moment they are tapped, and leave them standing until the
             answer comes back. The server still decides everything — this does not play
             the card, it only says the tap landed. Without it there is a whole round trip
             on a free host over mobile data where you have touched somebody and the table
             has not moved, which reads as a dropped tap and gets tapped again.
             :active only lasts while the finger is down, so it covers none of that. */
          node.style.transform = "translateY(-20px) scale(1.04)";
          send({ what: "play", card: index });
        });
        lineNodes[index] = node;
        arrived.push(node);
      }
      var can = mine && game.playable.indexOf(index) !== -1;
      if (!node.dataset.idle) { setIdle(node, index); }
      node.classList.toggle("on", can);
      node.classList.toggle("off", !can);
      node.classList.toggle("just", index === game.drew);
      node.disabled = !can;
      /* The ones you can send out stand forward, and the line is a shallow arc, its ends
         a step further back than its middle, the way a hand of cards is held. */
      var span = want.length > 1 ? (i / (want.length - 1)) * 2 - 1 : 0;
      node.style.transform = "translateY(" + ((can ? -10 : 0) + Math.round(span * span * 7))
        + "px)";
      /* Only move it if it is not already there. Taking an element out of the DOM and
         putting it back is a no-op in the markup but not in CSS: it restarts whatever it
         was in the middle of. */
      if (hand.children[i] !== node) { hand.insertBefore(node, hand.children[i] || null); }
    });

    fitLine();
    courting(want, mine);
    joinIn(arrived);
    /* Two or more arriving at once in the middle of a round is somebody's +2 or +4 landing
       on you, or being caught: the ones already standing there take a fright. */
    if (arrived.length >= 2 && arrived.length < want.length) {
      want.forEach(function (index) {
        if (arrived.indexOf(lineNodes[index]) === -1) { People.react(lineNodes[index], "shock"); }
      });
    }
  }

  /* How close they stand is worked out from the room there actually is, not fixed in the
     stylesheet: four should stand apart and twelve have to squeeze up. Never so close that
     the value is covered — on this table that is the one thing that must stay whole. */
  /* ---------- the pair who are not paying attention ----------
     While the table is waiting on somebody else there is nothing for you to do and nothing
     for your hand to say, so two of them who happen to be standing next to each other lean
     together instead. It only ever happens when the turn is NOT yours: the moment you have
     a decision to make, everybody faces front and the line goes back to being information.

     Which pair is not random. It is the first man standing beside a woman, taken from the
     order your hand is already in, so it does not jump about between polls. */
  function courting(hand, mine) {
    var chosen = -1;
    if (!mine) {
      for (var i = 0; i < hand.length - 1; i += 1) {
        if (looksOf(CARDS[hand[i]]).her !== looksOf(CARDS[hand[i + 1]]).her) {
          chosen = i;
          break;
        }
      }
    }
    hand.forEach(function (index, i) {
      var node = lineNodes[index];
      if (!node) { return; }
      var part = i === chosen ? "left" : i === chosen + 1 && chosen >= 0 ? "right" : "";
      if (node.dataset.courting === part) { return; }
      node.dataset.courting = part;
      var heart = node.querySelector(".heart");
      if (part === "left" && !heart) { node.appendChild(make("span", "heart")); }
      if (part !== "left" && heart) { heart.remove(); }
    });
  }

  /* How wide each of them is, and how close they stand, worked out from the room there
     actually is and how many there are.

     They may overlap by at most a third of their width, because beyond that the next one
     starts covering the value — and on this table the value is the only thing that must
     never be covered. That caps how much a crowded hand can be solved by overlap alone,
     and a hand of fourteen ran off both sides of the screen because nothing then gave: the
     width was a number in the stylesheet. Now the width gives first, down to the point
     where they are still legible, and only then do they close up. */
  var SQUEEZE = 0.34;
  /* What a thumb needs. Everything but the last of them is partly covered by the next, so
     the width that matters is not how wide a figure IS but how much of it is left showing
     — and that is what has to stay thumb-sized. Twelve in one row left about twenty-two
     pixels each, which is half of what a touch target should be and roughly the width of
     a pencil. They wrap to a second row now instead. */
  var TOUCH = 44;

  /* How much room the line has, measured from `main` — which the line cannot push wider —
     and not from the line's own box, which it can.

     `.wrap` carries `margin: 0 auto`, and an element with auto side margins is sized
     shrink-to-fit rather than stretched: its used width is never less than its min-content.
     So a line that wants 420 pixels makes the page 420 pixels wide, and the line then
     measures 420 and concludes it has room to spare. Everything else on the screen goes
     off-centre and the buttons run off the edge, and the line sits there looking fine.

     A measurement taken from inside the thing being measured will agree with it. This one
     is taken from upstream, and the padding between the two is read rather than assumed. */
  function roomForTheLine(hand) {
    var outer = document.querySelector("main");
    var width = outer ? outer.clientWidth : document.documentElement.clientWidth;
    var sides = function (node) {
      if (!node) { return 0; }
      var cs = getComputedStyle(node);
      return parseFloat(cs.paddingLeft || 0) + parseFloat(cs.paddingRight || 0);
    };
    return Math.max(120, width - sides(hand.parentElement && hand.closest(".wrap"))
                    - sides(hand) - 4);
  }

  function fitLine() {
    /* Somebody already on their way out is not standing in the line and must not be
       counted into it, or the others are laid out as if there were one more of them. */
    var hand = el("hand"), kids = [].slice.call(hand.children).filter(function (k) {
      return !k.classList.contains("leaving");
    });
    if (!kids.length) { return; }
    var n = kids.length;
    var room = roomForTheLine(hand);
    var ideal = parseFloat(getComputedStyle(hand).getPropertyValue("--ideal")) || 56;

    /* The size comes first and does not give way: they are as big as this screen and this
       hand allow, and never so small that the value stops being readable or the figure
       stops being tappable. */
    var w = Math.min(ideal, Math.max(TOUCH + 8, room * 0.44));
    /* Then how many of them can stand in one row while each still shows a thumb's width.
       Whatever is left over goes on the next row — a hand of cards does the same thing
       once it gets big, and everybody stays whole and on the screen. */
    var showing = Math.max(TOUCH, w * (1 - SQUEEZE));
    var perRow = Math.max(2, Math.floor((room - w) / showing) + 1);
    var rows = Math.ceil(n / perRow);
    var inRow = Math.max(1, Math.ceil(n / rows));     // spread evenly rather than 7 and 1
    var over = inRow > 1 ? (inRow * w - room) / (inRow - 1) : 0;
    over = Math.max(-2, Math.min(w * SQUEEZE, over));
    var tall = w * People.RATIO;                  // the drawing's own proportions
    kids.forEach(function (k, i) {
      k.style.width = w.toFixed(1) + "px";
      k.style.height = tall.toFixed(1) + "px";
      k.style.marginLeft = i % inRow ? (-over).toFixed(1) + "px" : "0px";
    });
  }
  window.addEventListener("resize", fitLine);

  /* Called over from the ones waiting. A whole hand arrives together and is staggered; one
     drawn mid-turn is not, because there is nothing to stagger it against. */
  function joinIn(arrived) {
    if (!arrived.length) { return; }
    var from = el("draw-pile"), many = arrived.length > 2;
    arrived.forEach(function (node, i) {
      var move = travel(node, from);
      if (!move) { return; }
      node.style.setProperty("--from", "translate(" + move.x.toFixed(0) + "px,"
        + move.y.toFixed(0) + "px) scale(.8)");
      node.style.setProperty("--to", node.style.transform);
      node.style.animationDelay = many ? (i * 55) + "ms" : "0ms";
      once(node, "joining");
    });
  }

  /* Sent out: they walk to the middle and are gone. Whoever is standing there has already
     changed by the time this runs, so it plays over the top of the new state rather than
     holding it up — the game is never waiting on an animation. */
  function stepOut(node) {
    /* Pinned to exactly where it stood, BEFORE anything else moves — and pinned to the
       table, not to the line.

       Two versions of this were wrong first, and both were caught by tracking the figure
       frame by frame rather than by looking at a still. Left in the line, it was shoved to
       the end of the row as the others were put back in order, so it jumped slots and then
       rose. Pinned inside the line, it stopped jumping sideways but still dropped 132
       pixels before rising — because seven of them is two rows and six is one, so the
       LINE lost a row and moved down, carrying it along.

       So it leaves the line altogether and goes onto the table, which does not move, at
       the place it occupied: the line's offset within the table plus its own offset
       within the line. Both are layout positions with no transform in them, so the
       transform it was standing with is kept exactly as it was. */
    var hand = node.parentNode, table = hand.closest(".felt") || hand.parentNode;
    var lineBox = hand.getBoundingClientRect(), tableBox = table.getBoundingClientRect();
    var left = lineBox.left - tableBox.left + node.offsetLeft;
    var top = lineBox.top - tableBox.top + node.offsetTop;
    table.appendChild(node);
    node.style.position = "absolute";
    node.style.left = left.toFixed(1) + "px";
    node.style.top = top.toFixed(1) + "px";
    node.style.marginLeft = "0px";
    node.style.zIndex = "6";
    node.classList.remove("on", "off", "just");
    var where = node.style.transform || "none";
    node.style.setProperty("--from", where);
    /* Prepended rather than appended: put after a rotateY it would travel along the
       figure's own tilted axis and drift sideways on the way up. */
    node.style.setProperty("--up", "translateY(-66px) scale(1.08) "
      + (where === "none" ? "" : where));
    node.classList.add("leaving");
    node.addEventListener("animationend", function () {
      if (node.parentNode) { node.parentNode.removeChild(node); }
    });
  }


  var WORDS = { skip: "skip", reverse: "reverse", draw2: "draw two",
                wild: "wild", draw4: "wild draw four" };
  function name(index) {
    var card = CARDS[index];
    var what = WORDS[card.v] || card.v;
    return card.c ? card.c + " " + what : what;
  }

  /* The four colours, each saying how many of it you hold, and the one you hold most of
     marked: that is the colour almost everybody should pick, and now nobody has to count
     their own hand behind a sheet that covers it. */
  function colours(hand) {
    var counts = {}, best = null;
    hand.forEach(function (i) {
      if (CARDS[i].c) { counts[CARDS[i].c] = (counts[CARDS[i].c] || 0) + 1; }
    });
    Object.keys(counts).forEach(function (c) {
      if (!best || counts[c] > counts[best]) { best = c; }
    });
    document.querySelectorAll("#colour-picker [data-colour]").forEach(function (button) {
      var c = button.dataset.colour, n = counts[c] || 0;
      clear(button);
      button.appendChild(make("b", null, c.charAt(0).toUpperCase() + c.slice(1)));
      button.appendChild(make("span", "n", n ? "You hold " + n : "None held"));
      button.classList.toggle("best", c === best);
    });
    el("colour-hint").textContent = best ? "Starred: the colour you hold most of." : "";
  }

  /* ---------- your turn, when you are not looking ----------
     A phone face-up on the table while somebody else thinks for ten seconds is a phone
     nobody is watching. The moment the turn comes round: a short buzz where the phone can,
     and the tab's title says so where it cannot. Only on the change, never on every poll. */
  var wasMine = null, plainTitle = document.title;
  function nudge(mine) {
    if (mine && wasMine === false) {
      try { if (navigator.vibrate) { navigator.vibrate(70); } } catch (e) { /* not allowed */ }
    }
    document.title = mine ? "● Your turn — " + plainTitle : plainTitle;
    wasMine = mine;
  }

  /* ---------- cards handed to somebody ----------
     A count going from 5 to 9 beside a face says nothing about why. So whenever the rules
     hand somebody cards, the server says who, how many and why (`news`), and the table
     says it out loud: a "+4" over the face it landed on, and a line across the felt —
     "Preethi's +4 — Rahul takes 4 cards". One card from the pile is only the badge on
     somebody else's face; on your own it is the line too, when it did not fit, so you know
     why your turn went. */
  var newsSeen = state.game && state.game.news ? state.game.news.id : 0;
  var newsTimer = null;
  function seatName(seat) {
    var s = state.seats[seat];
    return s ? s.name : "Somebody";
  }
  function tell(game) {
    var n = game.news;
    if (!n || n.id <= newsSeen) { return; }
    newsSeen = n.id;
    var you = n.seat === state.you, who = you ? "you" : seatName(n.seat);
    var by = n.by === null || n.by === undefined ? null
      : n.by === state.you ? "Your" : seatName(n.by) + "\u2019s";
    var cards = n.n === 1 ? "1 card" : n.n + " cards";
    var big = "+" + n.n, line = null, kind = n.why;

    if (n.why === "draw2" || n.why === "draw4") {
      var sign = n.why === "draw4" ? "+4" : "+2";
      line = (by ? by + " " + sign + " \u2014 " : "")
        + (you ? (by ? "you take " : "You take ") : who + " takes ") + cards;
    } else if (n.why === "stack") {
      var adder = n.by === null || n.by === undefined ? null
        : n.by === state.you ? "You" : seatName(n.by);
      line = you ? cards + " coming to you \u2014 answer it or take them"
                 : (adder ? adder + " added to the stack \u2014 " : "") + cards
                   + " waiting for " + who;
    } else if (n.why === "caught") {
      big = "+" + n.n;
      line = (n.by !== null && n.by !== undefined
              ? (n.by === state.you ? "You caught " : seatName(n.by) + " caught ")
              : "Caught: ") + (you ? "you" : who) + " \u2014 no UNO called, " + cards;
    } else if (you && n.why === "draw" && n.fits === false) {
      line = "You took 1 card \u2014 no match, so your turn passes.";
    } else if (you && n.why === "time") {
      line = "Time ran out \u2014 the table took 1 card for you.";
    }

    /* The badge, over whoever got them. */
    var seatNode = you ? el("me-seat") : seatNodes[n.seat];
    var tile = seatNode && seatNode.querySelector(".tile");
    if (tile && n.n > 0) {
      var badge = make("span", "plus plus-" + kind, big);
      tile.appendChild(badge);
      setTimeout(function () { if (badge.parentNode) { badge.parentNode.removeChild(badge); } },
                 2400);
    }

    /* The line, across the felt. */
    var box = el("news");
    if (!line || !box) { return; }
    clear(box);
    box.className = "news news-" + kind;
    if (n.why !== "draw" && n.why !== "time") { box.appendChild(make("b", "big", big)); }
    box.appendChild(make("span", null, line));
    box.hidden = false;
    once(box, "showing");
    clearTimeout(newsTimer);
    newsTimer = setTimeout(function () { box.hidden = true; }, n.why === "stack" ? 4200 : 3200);
  }

  /* ---------- somebody calls UNO ----------
     Whoever called it — you, or the table for you — gets a shout over their head for a
     moment, so a call nobody tapped is still a call everybody sees. */
  var called = null;
  function shout(game) {
    var now = (game.said_uno || []).slice();
    if (called && called.length === now.length) {
      now.forEach(function (yes, seat) {
        if (!yes || called[seat] || game.counts[seat] !== 1) { return; }
        /* Into the face tile, not the seat: a seat's last child is the line a screen
           reader hears, and renderSeats rewrites it on every poll. */
        var seatNode = seat === state.you ? el("me-seat") : seatNodes[seat];
        var node = seatNode && seatNode.querySelector(".tile");
        if (!node) { return; }
        var word = make("span", "shout", "UNO!");
        node.appendChild(word);
        setTimeout(function () { if (word.parentNode) { word.parentNode.removeChild(word); } },
                   1800);
      });
    }
    called = now;
  }

  function rulesLine() {
    var on = [], o = state.options || {};
    if (o.stacking) { on.push("stacking +2 and +4"); }
    if (o.seven_zero) { on.push("7 swaps, 0 passes round"); }
    if (o.free_wild_four) { on.push("wild +4 any time"); }
    return on.length ? on.join(" · ") : "The rules on the box.";
  }

  function apply(data) {
    if (!data) { return; }
    /* A new round is a new cast. Without this the last round's people are still keyed into
       the line, and the new hand slides out of the old one instead of being dealt. */
    if (data.round !== state.round || !data.game) {
      lineNodes = {};
      tableAt = null;
      clear(el("hand"));
      newsSeen = 0;                       // a new round counts its news from one again
    }
    if (data.seats && state.seats && data.seats.length !== state.seats.length) {
      /* Somebody sat down or got up between rounds: everybody's place round the felt
         changes, and their faces are rebuilt for it. */
      seatNodes = {};
      clear(el("seats"));
      clear(el("me-seat"));
    }
    /* The round ending: catch where the one in the middle is standing, while the table is
       still the table. A moment later this element belongs to a screen that does not
       exist yet, and the rect is gone. */
    var ending = state.game && state.game.phase === "playing"
                 && data.game && data.game.phase !== "playing";
    var stood = ending ? boxOf(el("disc").lastElementChild) : null;
    state = data;
    var oops = el("oops");
    if (data.error) { oops.textContent = data.error; oops.hidden = false; }
    else { oops.hidden = true; }
    render();
    /* After the render, because the element to walk into does not exist until then. */
    if (stood) { arrive(el("over-card").firstElementChild, stood); }
  }

  function send(move) {
    if (busy) { return; }
    busy = true;
    el("table").classList.add("sending");
    fetch(MOVE, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-CSRFToken": csrf() },
      body: JSON.stringify(move)
    })
      .then(function (r) { return r.json(); })
      .then(apply)
      .catch(function () { /* the next poll puts it right */ })
      .then(function () {
        busy = false;
        etag = null;
        el("table").classList.remove("sending");
        /* The next look is timed for the table as it is NOW. The one already scheduled was
           timed while it was your turn — nine seconds, because you were the one thinking —
           and nobody else's move would have been seen until it ran out. */
        clearTimeout(timer);
        timer = setTimeout(loop, cadence());
      });
  }

  el("draw-pile").addEventListener("click", function () {
    once(el("draw-pile"), "calling");
    send({ what: "draw" });
  });
  el("act").addEventListener("click", function () {
    send({ what: el("act").dataset.what || "draw" });
  });
  el("uno").addEventListener("click", function () {
    send({ what: el("uno").dataset.what || "uno" });
  });
  document.querySelectorAll("#colour-picker [data-colour]").forEach(function (button) {
    button.addEventListener("click", function () {
      send({ what: "colour", colour: button.dataset.colour });
    });
  });

  function cadence() {
    if (document.visibilityState !== "visible") { return 12000; }
    var game = state.game;
    if (!game || game.phase !== "playing") { return 5000; }
    return game.turn === state.you ? 9000 : 2000;
  }

  var timer = null, ticking = false;
  function tick() {
    if (ticking || busy) { return; }
    ticking = true;
    var headers = etag ? { "If-None-Match": etag } : {};
    fetch(POLL, { credentials: "same-origin", headers: headers })
      .then(function (r) {
        etag = r.headers.get("ETag") || etag;
        return r.status === 304 ? null : r.json();
      })
      .then(function (data) { if (data) { apply(data); } })
      .catch(function () {})
      .then(function () { ticking = false; });
  }
  function loop() {
    clearTimeout(timer);
    tick();
    timer = setTimeout(loop, cadence());
  }
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "visible") { etag = null; loop(); }
  });

  render();
  loop();
})();
