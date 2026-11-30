/* Games — Ludo. Loaded after people.js and user.js, on the board's page only.

   The same arrangement as the other two games: one poll and one move, and the page decides
   nothing. The server rolls the die, says which pieces that roll could move, and when the
   choice has been made says exactly what happened — where the piece went, whom it sent
   home, whether that earned another roll. Everything here is drawing that.

   The pieces are people: four to a player, two couples, waiting in their yard holding
   hands until a six lets one of them out. Nobody teleports. A piece hops square by square
   round the board, and anybody it lands on is sent running back to their own yard. All of
   it is transform and nothing else, so a phone can do it without laying the page out. */
(function () {
  "use strict";

  var root = document.getElementById("ludo");
  if (!root) { return; }

  var People = window.GamesPeople;
  var POLL = root.dataset.poll, MOVE = root.dataset.move;
  var state = JSON.parse(root.dataset.boot);
  var etag = null, busy = false, clockTimer = null;
  var still = !!(window.matchMedia
                 && window.matchMedia("(prefers-reduced-motion: reduce)").matches);

  var YARD = -1, HOME = 56, LAST_ON_TRACK = 50, TRACK = 52;
  /* The yards, clockwise from the top left, and their colours — the server's order. */
  var COLOURS = ["red", "green", "yellow", "blue"];
  var TINT = { red: "#ffd6dc", green: "#d1f0dd", yellow: "#ffeeb8", blue: "#d5e5ff" };
  var STARTS = [0, 13, 26, 39];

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
  var SVGNS = "http://www.w3.org/2000/svg";
  function svgEl(tag, attrs) {
    var node = document.createElementNS(SVGNS, tag);
    Object.keys(attrs || {}).forEach(function (k) { node.setAttribute(k, attrs[k]); });
    return node;
  }
  function once(node, cls) {
    node.classList.add(cls);
    var off = function () {
      node.classList.remove(cls);
      node.removeEventListener("animationend", off);
    };
    node.addEventListener("animationend", off);
  }

  function yardOf(seat) { return state.game ? state.game.yards[seat] : seat; }
  function colourOf(seat) { return COLOURS[yardOf(seat) % 4]; }
  function kit(colour) { return People.KIT[People.KEY[colour]]; }
  function nameOf(seat) { var s = state.seats[seat]; return s ? s.name : "Somebody"; }
  function initial(name) {
    var t = (name || "").trim();
    return t ? t.charAt(0).toUpperCase() : "?";
  }
  function mine(seat) { return seat === state.you; }

  /* ---------- the board, in squares ----------
     Fifteen squares a side, rows and columns from the top left. The loop is fifty-two
     squares, walked clockwise from the red start; each colour's column home runs up the
     middle of the arm beside its yard. The server only ever says "this many past its
     start", and these lists turn that into a square. */
  var LOOP = (function () {
    var out = [];
    function run(r, c, dr, dc, n) {
      for (var i = 0; i < n; i += 1) { out.push([r + dr * i, c + dc * i]); }
    }
    run(6, 1, 0, 1, 5);
    run(5, 6, -1, 0, 6);
    out.push([0, 7]);
    run(0, 8, 1, 0, 6);
    run(6, 9, 0, 1, 6);
    out.push([7, 14]);
    run(8, 14, 0, -1, 6);
    run(9, 8, 1, 0, 6);
    out.push([14, 7]);
    run(14, 6, -1, 0, 6);
    run(8, 5, 0, -1, 6);
    out.push([7, 0]);
    out.push([6, 0]);
    return out;
  })();
  var COLUMN = [
    [[7, 1], [7, 2], [7, 3], [7, 4], [7, 5]],
    [[1, 7], [2, 7], [3, 7], [4, 7], [5, 7]],
    [[7, 13], [7, 12], [7, 11], [7, 10], [7, 9]],
    [[13, 7], [12, 7], [11, 7], [10, 7], [9, 7]]
  ];
  var CORNER = [[0, 0], [0, 9], [9, 9], [9, 0]];          // each yard's top-left, row/col
  /* Where the four wait in their yard: two couples, side by side, the man on the left. */
  var WAIT = [[2.45, 3.0], [3.55, 3.0], [2.45, 4.9], [3.55, 4.9]];
  /* Home, in the middle: each colour's own triangle, and four small places in it. */
  var MIDDLE = [[6.6, 7.75], [7.5, 6.85], [8.4, 7.75], [7.5, 8.7]];
  var HUDDLE = [[-0.22, -0.2], [0.22, -0.2], [-0.22, 0.22], [0.22, 0.22]];

  function loopSquare(yard, place) { return LOOP[(STARTS[yard] + place) % TRACK]; }

  /* ---------- drawing the board, once ---------- */
  var drawn = false;
  function drawBoard(game) {
    if (drawn || !game) { return; }
    drawn = true;
    var svg = el("squares"), safe = (game.board && game.board.safe) || [];
    function rect(x, y, w, h, fill, extra) {
      var attrs = { x: x, y: y, width: w, height: h, fill: fill };
      Object.keys(extra || {}).forEach(function (k) { attrs[k] = extra[k]; });
      svg.appendChild(svgEl("rect", attrs));
    }
    function star(cx, cy, r, fill) {
      var pts = [];
      for (var i = 0; i < 10; i += 1) {
        var a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * 0.45 : r;
        pts.push((cx + Math.cos(a) * rr).toFixed(3) + "," + (cy + Math.sin(a) * rr).toFixed(3));
      }
      svg.appendChild(svgEl("polygon", { points: pts.join(" "), fill: fill }));
    }
    var GRID = { stroke: "#d8ccb4", "stroke-width": "0.05" };
    rect(0, 0, 15, 15, "#ffffff");

    COLOURS.forEach(function (colour, yard) {
      var o = CORNER[yard], c = kit(colour);
      rect(o[1], o[0], 6, 6, c);
      rect(o[1] + 0.7, o[0] + 0.7, 4.6, 4.6, "#ffffff", { rx: "0.7" });
      WAIT.forEach(function (w) {
        svg.appendChild(svgEl("ellipse", { cx: o[1] + w[0], cy: o[0] + w[1] - 0.12, rx: "0.5",
                                          ry: "0.3", fill: TINT[colour], stroke: c,
                                          "stroke-width": "0.09" }));
      });
      COLUMN[yard].forEach(function (rc) { rect(rc[1], rc[0], 1, 1, c, GRID); });
    });
    LOOP.forEach(function (rc, i) {
      var start = STARTS.indexOf(i);
      rect(rc[1], rc[0], 1, 1, start >= 0 ? kit(COLOURS[start]) : "#ffffff", GRID);
      if (safe.indexOf(i) !== -1) {
        star(rc[1] + 0.5, rc[0] + 0.5, 0.36, start >= 0 ? "#ffffff" : "#c9bda6");
      }
    });
    /* The middle: four triangles, each pointing at its colour's way home. */
    [[[6, 6], [7.5, 7.5], [6, 9]], [[6, 6], [9, 6], [7.5, 7.5]],
     [[9, 6], [9, 9], [7.5, 7.5]], [[6, 9], [9, 9], [7.5, 7.5]]].forEach(function (tri, yard) {
      svg.appendChild(svgEl("polygon", {
        points: tri.map(function (p) { return p[0] + "," + p[1]; }).join(" "),
        fill: kit(COLOURS[yard]) }));
    });
  }

  /* ---------- how big the board is ---------- */
  var cell = 22;
  function size() {
    var box = el("boardbox"), board = el("board");
    if (!box || !box.clientWidth) { return; }
    /* Nine pixels of wooden frame round it, and its lip underneath. */
    var room = Math.min((box.clientWidth - 20) / 15, (box.clientHeight - 52) / 15);
    var c = Math.max(14, Math.floor(room * 10) / 10);
    if (c === cell && board.style.getPropertyValue("--c")) { return; }
    cell = c;
    board.style.setProperty("--c", c + "px");
    layout(false);
  }

  /* ---------- the pieces ---------- */
  var pieces = {};          // "seat:piece" -> the person standing for it
  var shown = [];           // where each piece is drawn, which can lag the game
  var moving = {};          // pieces walking right now
  var hearts = {};

  function keyOf(seat, piece) { return seat + ":" + piece; }

  function pieceFor(seat, piece) {
    var k = keyOf(seat, piece);
    if (pieces[k]) { return pieces[k]; }
    var colour = colourOf(seat), v = initial(nameOf(seat));
    var node = make("span", "who");
    /* Two men and two women to every colour — four different people, not four copies. */
    node.appendChild(People.figure({ c: colour, v: v, seed: seat * 4 + piece,
                                     her: piece % 2 === 1 }));
    var n = colour.charCodeAt(0) * 29 + seat * 41 + piece * 13;
    node.dataset.idle = String(n % 4);
    node.dataset.her = piece % 2 === 1 ? "1" : "";
    node.style.setProperty("--beat", (2.3 + (n % 7) * 0.31).toFixed(2) + "s");
    node.style.setProperty("--off", "-" + ((n % 13) * 0.29).toFixed(2) + "s");
    node.addEventListener("click", function () {
      if (!node.classList.contains("pick")) { return; }
      choose(piece);
    });
    el("board").appendChild(node);
    pieces[k] = node;
    return node;
  }

  /* Where a piece stands, as the point its feet touch, in squares. */
  function spotOf(seat, piece, place) {
    var yard = yardOf(seat);
    if (place === YARD) {
      var o = CORNER[yard], w = WAIT[piece];
      return { x: o[1] + w[0], y: o[0] + w[1], s: 1, key: "yard" + yard + piece };
    }
    if (place >= HOME) {
      var m = MIDDLE[yard], h = HUDDLE[piece];
      return { x: m[0] + h[0], y: m[1] + h[1], s: 0.6, key: "home" + yard + piece };
    }
    var rc = place <= LAST_ON_TRACK ? loopSquare(yard, place) : COLUMN[yard][place - 51];
    return { x: rc[1] + 0.5, y: rc[0] + 0.78, s: 1, key: rc[0] + ":" + rc[1] };
  }

  /* Everybody's spot, with two or more on one square standing side by side. */
  function spots() {
    var out = {}, groups = {};
    shown.forEach(function (list, seat) {
      list.forEach(function (place, piece) {
        var s = spotOf(seat, piece, place), k = keyOf(seat, piece);
        out[k] = s;
        (groups[s.key] = groups[s.key] || []).push(k);
      });
    });
    Object.keys(groups).forEach(function (g) {
      var list = groups[g], n = list.length;
      if (n < 2) { return; }
      list.forEach(function (k, i) {
        var s = out[k], spread = n > 2 ? 0.24 : 0.3;
        out[k] = { x: s.x + (i - (n - 1) / 2) * spread, y: s.y, s: s.s * (n > 2 ? 0.8 : 0.9),
                   key: s.key };
      });
    });
    return out;
  }

  function where(p) {
    var w = cell * 1.0, h = w * People.RATIO;
    return "translate(" + (p.x * cell - w / 2).toFixed(1) + "px,"
      + (p.y * cell - h * People.FOOT).toFixed(1) + "px) scale(" + (p.s || 1) + ")";
  }

  function layout(glide) {
    var game = state.game;
    if (!game) { return; }
    var sp = spots(), picks = (game.can_move && game.options) || [];
    shown.forEach(function (list, seat) {
      list.forEach(function (place, piece) {
        var k = keyOf(seat, piece), node = pieceFor(seat, piece);
        var pick = mine(seat) && picks.indexOf(piece) !== -1 && !busy;
        node.classList.toggle("pick", pick);
        if (moving[k]) { return; }
        var t = where(sp[k]);
        node.style.zIndex = String(10 + Math.round(sp[k].y * 10) + (pick ? 300 : 0));
        if (node.dataset.at === t) { return; }
        if (glide && !still && node.dataset.at && node.animate) {
          node.animate([{ transform: node.dataset.at }, { transform: t }],
                       { duration: 240, easing: "cubic-bezier(.2,.8,.3,1)" });
        }
        node.style.transform = t;
        node.dataset.at = t;
      });
    });
    couples(sp);
  }

  /* ---------- the couples ----------
     A man and a woman standing together — in their yard, waiting, or on a square they
     both landed on — lean towards each other and a heart goes up. It changes nothing about
     the game. It is there because the people on this board are people. */
  function couples(sp) {
    var groups = {}, want = {};
    Object.keys(sp).forEach(function (k) {
      var s = sp[k];
      var key = s.key.indexOf("yard") === 0 ? s.key.slice(0, -1) + (Number(s.key.slice(-1)) < 2 ? "a" : "b")
                                            : s.key;
      if (s.key.indexOf("home") === 0) { return; }
      (groups[key] = groups[key] || []).push(k);
    });
    Object.keys(groups).forEach(function (g) {
      var list = groups[g];
      if (list.length !== 2 || moving[list[0]] || moving[list[1]]) { return; }
      var a = pieces[list[0]], b = pieces[list[1]];
      if (a && b && a.dataset.her !== b.dataset.her) {
        var left = sp[list[0]].x <= sp[list[1]].x ? list[0] : list[1];
        want[g] = { left: left, right: left === list[0] ? list[1] : list[0],
                    x: (sp[list[0]].x + sp[list[1]].x) / 2, y: sp[list[0]].y };
      }
    });
    Object.keys(pieces).forEach(function (k) {
      var part = "";
      Object.keys(want).forEach(function (g) {
        if (want[g].left === k) { part = "left"; }
        if (want[g].right === k) { part = "right"; }
      });
      if ((pieces[k].dataset.courting || "") !== part) { pieces[k].dataset.courting = part; }
    });
    Object.keys(hearts).forEach(function (g) {
      if (!want[g]) { hearts[g].remove(); delete hearts[g]; }
    });
    Object.keys(want).forEach(function (g, i) {
      var heart = hearts[g];
      if (!heart) {
        heart = hearts[g] = make("span", "heart");
        heart.style.zIndex = "400";
        heart.style.setProperty("--off", "-" + (i * 1.7).toFixed(1) + "s");
        el("board").appendChild(heart);
      }
      heart.style.left = (want[g].x * cell - 4.5).toFixed(1) + "px";
      heart.style.top = ((want[g].y - 1.5) * cell).toFixed(1) + "px";
    });
  }

  /* ---------- a move, square by square ---------- */
  var HOP = 165;

  function walk(seat, last, done) {
    var k = keyOf(seat, last.piece), node = pieceFor(seat, last.piece);
    var before = spots()[k];
    shown[seat][last.piece] = last.to;
    var after = spots()[k], end = where(after);
    var stops = [{ p: before, t: 0, ease: "ease-out" }], t = 0, prev = before;
    var places = [];
    if (last.from === YARD) { places.push(0); }
    else { for (var n = last.from + 1; n <= last.to; n += 1) { places.push(n); } }
    places.forEach(function (place, i) {
      var p = i === places.length - 1 ? after : spotOf(seat, last.piece, place);
      var span = last.from === YARD ? HOP * 2.2 : HOP;
      var lift = last.from === YARD ? 1.2 : 0.45;
      stops.push({ p: { x: (prev.x + p.x) / 2, y: (prev.y + p.y) / 2 - lift,
                        s: ((prev.s || 1) + (p.s || 1)) / 2 }, t: t + span / 2, ease: "ease-in" });
      t += span;
      stops.push({ p: p, t: t, ease: "ease-out" });
      prev = p;
    });
    node.style.transform = end;
    node.dataset.at = end;
    node.style.zIndex = "500";
    if (still || !node.animate || stops.length < 3) { done(); return; }
    var anim = node.animate(stops.map(function (s) {
      return { transform: where(s.p), offset: t ? s.t / t : 1, easing: s.ease };
    }), { duration: t, easing: "linear" });
    moving[k] = anim;
    anim.onfinish = function () {
      if (moving[k] === anim) { delete moving[k]; done(); }
    };
  }

  /* Sent home: they run back to their own yard, in one long hop. */
  function sendHome(captured) {
    captured.forEach(function (c) {
      var seat = c[0], piece = c[1], k = keyOf(seat, piece), node = pieceFor(seat, piece);
      var from = spots()[k];
      shown[seat][piece] = YARD;
      var to = spots()[k], t = where(to);
      node.style.transform = t;
      node.dataset.at = t;
      if (still || !node.animate || !from) { return; }
      var anim = node.animate([
        { transform: where(from), offset: 0 },
        { transform: where({ x: (from.x + to.x) / 2, y: Math.min(from.y, to.y) - 2.4, s: 1.1 }),
          offset: 0.5, easing: "ease-in" },
        { transform: t, offset: 1 }
      ], { duration: 560, easing: "ease-out" });
      moving[k] = anim;
      anim.onfinish = function () { if (moving[k] === anim) { delete moving[k]; layout(false); } };
    });
  }

  /* ---------- the die ---------- */
  var PIPS = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8],
               6: [0, 2, 3, 5, 6, 8] };
  function face(n) {
    var dots = el("die").children, on = PIPS[n] || [];
    for (var i = 0; i < dots.length; i += 1) { dots[i].classList.toggle("on", on.indexOf(i) !== -1); }
  }
  var tumbleTimer = null, tumbleSince = 0;
  /* It starts the instant the button is touched — before the server has been asked
     anything — so the tap is answered at once. */
  function tumble() {
    if (tumbleSince) { return; }
    tumbleSince = Date.now();
    if (still) { return; }
    var die = el("die"), k = 0;
    die.classList.add("rolling");
    tumbleTimer = setInterval(function () { k += 1; face(1 + (k * 5 + 3) % 6); }, 90);
  }
  function land(n) {
    clearInterval(tumbleTimer);
    tumbleTimer = null;
    tumbleSince = 0;
    var die = el("die");
    die.classList.remove("rolling");
    face(n);
    if (!still) { once(die, "landed"); }
  }

  /* ---------- showing what happened ----------
     The die lands first, then the piece sets off, then anybody it landed on runs home,
     then the sentence says what happened — in that order, so the words never give away
     what the board is about to show. */
  var show = null, holding = false, overTimer = null;

  function perform(game, rolledAlready) {
    var last = game.last, since = tumbleSince, ended = false;
    var s = show = {};
    if (!rolledAlready) { tumble(); }
    function done() {
      if (ended) { return; }
      ended = true;
      if (show === s) { show = null; }
      if (last.captured && last.captured.length) { sendHome(last.captured); }
      shown = game.pieces.map(function (l) { return l.slice(); });
      layout(true);
      /* Whoever captured somebody or got home cheers; whoever was sent back gets a fright
         on the way. */
      if (last.kind === "move") {
        var caught = last.captured || [];
        if (caught.length || last.home) { People.react(pieces[keyOf(last.seat, last.piece)], "cheer"); }
        caught.forEach(function (c) { People.react(pieces[keyOf(c[0], c[1])], "shock"); });
      }
      if (state.game) { chips(state.game); say(state.game); offer(state.game); }
      if (holding) { overSoon(); }
    }
    s.end = function () {
      clearTimeout(s.timer);
      if (tumbleSince) { land(last.roll); }
      Object.keys(moving).forEach(function (k) {
        var anim = moving[k];
        delete moving[k];
        anim.cancel();
      });
      done();
    };
    var wait = still || rolledAlready ? 0
      : since ? Math.max(0, 380 - (Date.now() - since)) : 520;
    s.timer = setTimeout(function () {
      if (!rolledAlready) { land(last.roll); }
      if (last.kind !== "move") { done(); return; }
      walk(last.seat, last, done);
    }, wait);
  }

  function flush() { if (show && show.end) { show.end(); } }

  /* ---------- the sentence ---------- */
  function story(game) {
    if (game.phase !== "playing" && game.winner !== null) {
      return [mine(game.winner) ? "You" : nameOf(game.winner), " got all four home!", ""];
    }
    var last = game.last;
    if (!last) {
      return mine(game.turn) ? [null, "You go first.", " Tap the die."]
                             : [nameOf(game.turn), " goes first.", ""];
    }
    var you = mine(last.seat), who = you ? "You" : nameOf(last.seat);
    var text = last.forced ? " ran out of time, so the table rolled a " + last.roll
                           : " rolled a " + last.roll;
    var after = "";
    if (last.kind === "roll") {
      text += you ? " — pick a number to move." : " and is choosing who goes.";
    } else if (last.kind === "pass") {
      text += last.reason === "sixes" ? " — three sixes in a row, so the turn passes."
                                       : " — nobody could move.";
    } else {
      if (last.from === YARD) { text += " and brought somebody out."; }
      else if (last.home) { text += " and got somebody home!"; }
      else { text += " and moved " + (last.to - last.from) + "."; }
      if (last.captured && last.captured.length) {
        text += " " + last.captured.map(function (c, i) {
          var whose = mine(c[0]) ? "yours" : nameOf(c[0]) + "’s";
          return (i ? "one of " : "One of ") + whose;
        }).join(" and ") + " ran back to the yard.";
      }
    }
    if (last.again && last.kind !== "roll") {
      after = you ? " Roll again." : " They roll again.";
    } else if (game.phase === "playing" && mine(game.turn) && !(last.kind === "roll" && you)) {
      after = " Your turn.";
    }
    return [who, text, after];
  }

  function say(game) {
    var parts = story(game), node = el("said");
    node.classList.toggle("mine", game.phase === "playing" && mine(game.turn));
    clear(node);
    if (parts[0]) { node.appendChild(make("b", null, parts[0])); }
    node.appendChild(document.createTextNode(parts[1]));
    if (parts[2]) { node.appendChild(make("b", null, parts[2])); }
  }

  /* ---------- the choice, in words ----------
     The people you can move put their hands up on the board. The same choice is here as
     buttons as well, for a thumb that would rather not aim at somebody twenty pixels wide
     and for anybody who cannot see the board at all.

     Each choice is a number, and the same number is in three places: on the button, over
     the head of the one who would go, and on the square they would land on. "From 6 to 10"
     asked people to count squares on a board that has no numbers on it; this asks them to
     match a 2 to a 2. And the button says what the move DOES — capture somebody, get one
     home, bring one out — because that is what the choice is actually about. What it does
     comes from the server (`plans`), which knows its own rules; nothing is worked out here. */
  function words(plan, game) {
    var caught = [];
    (plan.captures || []).forEach(function (c) {
      var name = nameOf(c[0]);
      if (caught.indexOf(name) === -1) { caught.push(name); }
    });
    var hit = caught.length ? "capture " + caught.join(" & ") : "";
    if (plan.home) { return "Get one home!"; }
    if (plan.opens) { return "Bring a new one out" + (hit ? " — " + hit : ""); }
    if (hit) { return hit.charAt(0).toUpperCase() + hit.slice(1) + "!"; }
    if (plan.lane) { return "Into your home lane"; }
    /* Out on the loop with more than one to choose from: front and back are how people
       tell their own pieces apart, not by which square they are on. */
    var out = (game.plans || []).filter(function (p) { return !p.opens; })
      .map(function (p) { return p.from; });
    var which = "this one";
    if (out.length > 1) {
      if (plan.from === Math.max.apply(null, out)) { which = "your front one"; }
      else if (plan.from === Math.min.apply(null, out)) { which = "your back one"; }
    }
    return "Move " + which + " " + game.roll + (game.roll === 1 ? " step" : " steps")
      + (plan.safe ? " to a safe square" : "");
  }

  var marks = [];
  function mark(plans) {
    marks.forEach(function (m) { if (m.parentNode) { m.parentNode.removeChild(m); } });
    marks = [];
    Object.keys(pieces).forEach(function (k) {
      var tag = pieces[k].querySelector(".tag");
      if (tag) { pieces[k].removeChild(tag); }
    });
    plans.forEach(function (plan, i) {
      var n = String(i + 1), node = pieces[keyOf(state.you, plan.piece)];
      if (node) { node.appendChild(make("span", "tag", n)); }
      /* Placed in squares against `--c`, so a resize moves it with the board for free. */
      var to = spotOf(state.you, plan.piece, plan.to);
      var dot = make("span", "dest" + ((plan.captures || []).length ? " hit" : "")
                             + (plan.home ? " home" : ""));
      dot.appendChild(make("b", null, n));
      dot.style.left = "calc(var(--c) * " + to.x.toFixed(3) + ")";
      dot.style.top = "calc(var(--c) * " + to.y.toFixed(3) + ")";
      el("board").appendChild(dot);
      marks.push(dot);
    });
  }

  function offer(game) {
    var box = el("choices");
    clear(box);
    var can = game.phase === "playing" && game.can_move && !show;
    box.hidden = !can;
    mark(can ? game.plans || [] : []);
    if (!can) { return; }
    (game.plans || []).forEach(function (plan, i) {
      var b = make("button", (plan.captures || []).length || plan.home ? "big" : null);
      b.type = "button";
      b.appendChild(make("span", "num", String(i + 1)));
      b.appendChild(document.createTextNode(words(plan, game)));
      b.addEventListener("click", function () { choose(plan.piece); });
      box.appendChild(b);
    });
  }

  function choose(piece) {
    if (!state.game || !state.game.can_move || busy) { return; }
    mark([]);
    send({ what: "move", piece: piece });
  }

  /* ---------- the button ---------- */
  function button(game) {
    var b = el("roll"), word = el("roll-word");
    var can = game.phase === "playing" && game.can_roll;
    b.className = can ? "btn roll" : "btn ghost roll";
    b.disabled = !can;
    if (game.phase !== "playing") { word.textContent = "Round over"; return; }
    if (game.can_move) { word.textContent = "Pick a number above"; return; }
    var again = game.last && game.last.again && mine(game.last.seat);
    word.textContent = can ? (again ? "Roll again" : "Roll")
                           : nameOf(game.turn) + "’s turn";
  }

  /* ---------- the clock ---------- */
  function clock(game) {
    var bar = el("clock"), fill = bar.firstElementChild;
    if (!game.turn_until || game.phase !== "playing") {
      bar.hidden = true;
      clearInterval(clockTimer);
      return;
    }
    bar.hidden = false;
    var ends = Date.parse(game.turn_until);
    var tick = function () {
      var left = Math.max(0, ends - Date.now()) / 1000;
      var share = Math.max(0, Math.min(1, left / (game.turn_seconds || 30)));
      fill.style.transform = "scaleX(" + share.toFixed(3) + ")";
      bar.classList.toggle("low", share < 0.18);
    };
    bar.classList.toggle("mine", mine(game.turn));
    clearInterval(clockTimer);
    tick();
    clockTimer = setInterval(tick, 1000);
  }

  /* ---------- who is playing, in words ---------- */
  var faces = {};
  function faceOf(index) {
    if (!faces[index]) {
      faces[index] = make("span", "face");
      faces[index].appendChild(People.face({ c: colourOf(index), v: initial(nameOf(index)),
                                             seed: index * 4 }));
    }
    return faces[index];
  }
  function chips(game) {
    var row = el("opps");
    clear(row);
    state.seats.forEach(function (seat, index) {
      var chip = make("span", "opp seat-kit-" + colourOf(index)
                      + (game.phase === "playing" && game.turn === index ? " turn" : "")
                      + (mine(index) ? " me" : ""));
      chip.appendChild(faceOf(index));
      chip.appendChild(make("span", "nm", seat.name));
      var home = (shown[index] || []).filter(function (p) { return p >= HOME; }).length;
      var count = make("span", "sq");
      count.appendChild(document.createTextNode(home + "/4"));
      count.appendChild(make("span", "vh", " home"));
      chip.appendChild(count);
      row.appendChild(chip);
    });
  }

  function seatRow(into, seat, index, ranked) {
    var row = make("div", "item");
    if (ranked) { row.appendChild(make("span", "rank", String(index + 1))); }
    row.appendChild(make("span", "av kit-" + colourOf(seat.position), initial(seat.name)));
    var who = make("div", "grow");
    who.appendChild(make("b", null, seat.name + (mine(seat.position) ? " (you)" : "")));
    row.appendChild(who);
    row.appendChild(make("span", ranked ? "sc" : "pill",
                         ranked ? String(seat.score) : colourOf(seat.position)));
    into.appendChild(row);
  }

  function rulesLine() {
    var on = [], o = state.options || {};
    on.push(o.six_to_open ? "a six comes out" : "a one or a six comes out");
    if (o.six_again) { on.push("a six rolls again"); }
    if (o.safe_squares) { on.push("stars are safe"); }
    if (o.bonus_rolls) { on.push("bonus rolls"); }
    return on.join(" · ");
  }

  function boxOf(node) {
    if (!node || !node.getBoundingClientRect) { return null; }
    var r = node.getBoundingClientRect();
    return r.width ? r : null;
  }
  function arrive(node, from) {
    var to = boxOf(node);
    if (!node || !from || !to || still) { return; }
    var dx = from.left - to.left + (from.width - to.width) / 2;
    var dy = from.top - to.top + (from.height - to.height) / 2;
    node.style.setProperty("--from", "translate(" + dx.toFixed(0) + "px," + dy.toFixed(0)
      + "px) scale(" + (from.width / to.width).toFixed(3) + ")");
    once(node, "arriving");
  }

  function overSoon() {
    clearTimeout(overTimer);
    overTimer = setTimeout(function () {
      holding = false;
      var game = state.game;
      if (!game || game.phase === "playing") { return; }
      var from = game.winner !== null && game.last ? boxOf(pieces[keyOf(game.winner, game.last.piece)])
                                                   : null;
      render();
      if (from) { arrive(el("over-card").firstElementChild, from); }
    }, still ? 700 : 1500);
  }

  function render() {
    var game = state.game;
    var lobby = el("lobby"), play = el("play"), over = el("over");

    if (!game) {
      lobby.hidden = false; play.hidden = true; over.hidden = true;
      clear(el("lobby-seats"));
      state.seats.forEach(function (seat, i) { seatRow(el("lobby-seats"), seat, i, false); });
      var line = el("lobby-rules");
      if (line) { line.textContent = rulesLine(); }
      return;
    }

    if (game.phase !== "playing" && !holding) {
      lobby.hidden = true; play.hidden = true; over.hidden = false;
      clearInterval(clockTimer);
      var top = el("over-card");
      clear(top);
      if (game.winner !== null) {
        var who = make("span", "who");
        who.dataset.idle = "1";
        who.appendChild(People.figure({ c: colourOf(game.winner),
                                        v: initial(nameOf(game.winner)),
                                        seed: game.winner * 4 + ((game.last || {}).piece || 0),
                                        her: ((game.last || {}).piece || 0) % 2 === 1,
                                        label: nameOf(game.winner) }));
        top.appendChild(who);
      }
      var title = el("over-title");
      title.textContent = mine(game.winner) ? "You win!" : "Round over";
      title.classList.toggle("lost", !mine(game.winner));
      el("over-who").textContent = game.winner === null ? "Round over"
        : mine(game.winner) ? "You got all four home" : nameOf(game.winner) + " got all four home";
      el("over-score").textContent = "Board " + state.round;
      var list = el("over-seats");
      clear(list);
      state.seats.slice().sort(function (a, b) { return b.score - a.score; })
        .forEach(function (seat, i) { seatRow(list, seat, i, true); });
      el("over-note").textContent = state.target
        ? "Playing to " + state.target + " wins. Wins carry from board to board."
        : "Wins carry from board to board.";
      return;
    }

    lobby.hidden = true; over.hidden = true; play.hidden = false;
    drawBoard(game);
    size();
    chips(game);
    layout(true);
    if (!show) {
      say(game);
      offer(game);
      if (game.last && !tumbleSince) { face(game.last.roll); }
    }
    button(game);
    clock(game);
    nudge(game.phase === "playing" && (game.can_roll || game.can_move));
  }

  /* Your turn, when you are not looking: a short buzz where the phone can, and the tab's
     title where it cannot. Only on the change, never on every poll. */
  var wasMine = null, plainTitle = document.title;
  function nudge(mine) {
    if (mine && wasMine === false) {
      try { if (navigator.vibrate) { navigator.vibrate(70); } } catch (e) { /* not allowed */ }
    }
    document.title = mine ? "\u25CF Your turn \u2014 " + plainTitle : plainTitle;
    wasMine = mine;
  }

  var seenMoves = state.game ? state.game.moves : 0;
  shown = state.game ? state.game.pieces.map(function (l) { return l.slice(); }) : [];
  if (!state.game || !state.game.last) { face(1); }

  function apply(data) {
    if (!data) { return; }
    var oops = el("oops");
    if (!data.seats) {
      if (data.error) { oops.textContent = data.error; oops.hidden = false; }
      return;
    }
    var game = data.game;
    var fresh = !!(game && state.game && data.round === state.round
                   && game.moves > seenMoves && game.last);
    var anew = data.round !== state.round || !game;
    /* A choice you were looking at, now made: the die is already showing the roll. */
    var rolledAlready = !!(fresh && state.game && state.game.step === "move"
                           && game.last.kind === "move" && game.last.seat === state.game.turn
                           && game.moves === seenMoves + 1);
    if (anew || fresh) { flush(); }
    if (anew) {
      Object.keys(pieces).forEach(function (k) { pieces[k].remove(); });
      Object.keys(hearts).forEach(function (k) { hearts[k].remove(); });
      pieces = {}; hearts = {}; moving = {}; faces = {};
      holding = false;
      drawn = false;
      clear(el("squares"));
      clearTimeout(overTimer);
      shown = game ? game.pieces.map(function (l) { return l.slice(); }) : [];
      seenMoves = game ? game.moves : 0;
    }
    state = data;
    if (data.error) { oops.textContent = data.error; oops.hidden = false; }
    else { oops.hidden = true; }

    if (fresh) {
      seenMoves = game.moves;
      /* Everybody but the one who moved, and anybody they landed on, goes straight to
         where they are. Those two are shown arriving. */
      var last = game.last, keep = {};
      if (last.kind === "move") {
        keep[keyOf(last.seat, last.piece)] = last.from;
        (last.captured || []).forEach(function (c) { keep[keyOf(c[0], c[1])] = c[2]; });
      }
      shown = game.pieces.map(function (list, seat) {
        return list.map(function (place, piece) {
          var k = keyOf(seat, piece);
          return k in keep ? keep[k] : place;
        });
      });
      if (game.phase !== "playing") { holding = true; }
      show = {};
      render();
      show = null;
      perform(game, rolledAlready);
      return;
    }
    if (game && !show) {
      shown = game.pieces.map(function (l) { return l.slice(); });
      seenMoves = game.moves;
    }
    render();
  }

  function send(move) {
    if (busy) { return; }
    busy = true;
    root.classList.add("sending");
    layout(false);
    fetch(MOVE, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-CSRFToken": csrf() },
      body: JSON.stringify(move)
    })
      .then(function (r) { return r.json(); })
      .then(function (data) { busy = false; apply(data); })
      .catch(function () { /* the next poll puts it right */ })
      .then(function () {
        busy = false;
        etag = null;
        root.classList.remove("sending");
        clearTimeout(timer);
        timer = setTimeout(loop, cadence());
        if (tumbleSince && !show) {
          land(state.game && state.game.last ? state.game.last.roll : 1);
        }
        if (!show) { layout(false); }
      });
  }

  el("roll").addEventListener("click", function () {
    if (!state.game || !state.game.can_roll) { return; }
    tumble();
    send({ what: "roll" });
  });

  if (window.ResizeObserver) {
    new ResizeObserver(function () { size(); }).observe(el("boardbox"));
  } else {
    window.addEventListener("resize", size);
  }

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
