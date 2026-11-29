/* Games — snakes and ladders. Loaded after people.js and user.js, on the board's page only.

   The same arrangement as the card table: one poll and one move, and the page decides
   nothing. The server rolls the die — a browser is a thing anybody can edit, and a die
   rolled in one is a die somebody has already loaded — and says exactly what happened: the
   number, the square the dice reached, whether that was a ladder or a snake, and where it
   ended. Everything here is drawing that.

   What makes it a game to watch rather than a number that changes is that nobody teleports.
   A roll of four is four hops, square by square; a ladder is climbed and a snake is slid
   down along the same curve that is drawn on the board. All of it is transform and opacity
   and nothing else, so a phone can do it without laying the page out once. */
(function () {
  "use strict";

  var root = document.getElementById("snakes");
  if (!root) { return; }

  var People = window.GamesPeople;
  var POLL = root.dataset.poll, MOVE = root.dataset.move;
  var state = JSON.parse(root.dataset.boot);
  var etag = null, busy = false, clockTimer = null;
  var still = !!(window.matchMedia
                 && window.matchMedia("(prefers-reduced-motion: reduce)").matches);

  var LAST = 100;
  /* One kit per seat, alternating the men and the women so that any two players are a
     couple — red and yellow is the commonest game there is. Purple and orange exist for
     the fifth and sixth. */
  var COLOURS = ["red", "yellow", "blue", "green", "purple", "orange"];
  /* The snakes are in colours nobody is wearing, so a snake is never mistaken for a
     player and a player never disappears into a snake. */
  var SNAKES = [["#2f8f83", "#1d5d55"], ["#6f8a2a", "#495c1a"], ["#a2557a", "#723a55"]];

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

  function colourOf(seat) { return COLOURS[seat % COLOURS.length]; }
  function nameOf(seat) { var s = state.seats[seat]; return s ? s.name : "Somebody"; }
  function initial(name) {
    var t = (name || "").trim();
    return t ? t.charAt(0).toUpperCase() : "?";
  }
  function mine(seat) { return seat === state.you; }

  /* ---------- the board, in squares ----------
     Everything is worked out in squares — a board ten wide — and turned into pixels only
     at the last moment, so the same arithmetic draws the board, places the pieces and
     moves them, whatever size the screen made the board. */
  function centre(n) {
    var row = Math.floor((n - 1) / 10), col = (n - 1) % 10;
    if (row % 2) { col = 9 - col; }                  // back and forth, the way it is read
    return { x: col + 0.5, y: 9 - row + 0.5 };
  }

  /* A snake is one curve, used twice: once to draw it and once to slide down it. Keeping
     the two the same function is what makes somebody go down the snake that is drawn,
     rather than down a straight line beside it. */
  var curves = {};
  function snakeCurve(head, tail, k) {
    var a = centre(head), b = centre(tail);
    var dx = b.x - a.x, dy = b.y - a.y, len = Math.sqrt(dx * dx + dy * dy) || 1;
    var nx = -dy / len, ny = dx / len;
    var amp = Math.max(0.35, Math.min(1.1, len * 0.2)) * (k % 2 ? 1 : -1);
    return [a, { x: a.x + dx * 0.3 + nx * amp, y: a.y + dy * 0.3 + ny * amp },
            { x: a.x + dx * 0.7 - nx * amp, y: a.y + dy * 0.7 - ny * amp }, b];
  }
  function along(p, t) {
    var u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
    return { x: a * p[0].x + b * p[1].x + c * p[2].x + d * p[3].x,
             y: a * p[0].y + b * p[1].y + c * p[2].y + d * p[3].y };
  }

  function drawCells() {
    var cells = el("cells");
    if (cells.firstChild) { return; }
    for (var top = 0; top < 10; top += 1) {
      var row = 9 - top;
      for (var col = 0; col < 10; col += 1) {
        var n = row * 10 + (row % 2 ? 10 - col : col + 1);
        var cell = make("span", "k" + ((row + col) % 4) + (n === LAST ? " goal" : ""));
        cell.appendChild(make("b", null, String(n)));
        cells.appendChild(cell);
      }
    }
  }

  function stroke(into, x1, y1, x2, y2, width, cls) {
    into.appendChild(svgEl("path", {
      d: "M" + x1.toFixed(3) + "," + y1.toFixed(3) + " L" + x2.toFixed(3) + "," + y2.toFixed(3),
      "class": cls, fill: "none", "stroke-width": width, "stroke-linecap": "round" }));
  }

  function drawLadder(svg, from, to) {
    var p = centre(from), q = centre(to);
    var dx = q.x - p.x, dy = q.y - p.y, len = Math.sqrt(dx * dx + dy * dy);
    var ux = dx / len, uy = dy / len, nx = -uy * 0.2, ny = ux * 0.2;
    var x1 = p.x - ux * 0.18, y1 = p.y - uy * 0.18, x2 = q.x + ux * 0.18, y2 = q.y + uy * 0.18;
    var g = svgEl("g", {});
    var rungs = Math.max(2, Math.round(len / 0.36));
    [-1, 1].forEach(function (s) {
      stroke(g, x1 + nx * s, y1 + ny * s, x2 + nx * s, y2 + ny * s, 0.25, "rail-cut");
    });
    for (var j = 1; j < rungs; j += 1) {
      var u = j / rungs, ux2 = x1 + (x2 - x1) * u, uy2 = y1 + (y2 - y1) * u;
      stroke(g, ux2 - nx, uy2 - ny, ux2 + nx, uy2 + ny, 0.17, "rail-cut");
    }
    [-1, 1].forEach(function (s) {
      stroke(g, x1 + nx * s, y1 + ny * s, x2 + nx * s, y2 + ny * s, 0.15, "rail-edge");
    });
    for (var i = 1; i < rungs; i += 1) {
      var t = i / rungs, cx = x1 + (x2 - x1) * t, cy = y1 + (y2 - y1) * t;
      stroke(g, cx - nx, cy - ny, cx + nx, cy + ny, 0.075, "rail");
    }
    [-1, 1].forEach(function (s) {
      stroke(g, x1 + nx * s, y1 + ny * s, x2 + nx * s, y2 + ny * s, 0.09, "rail");
    });
    svg.appendChild(g);
  }

  function drawSnake(svg, head, tail, k) {
    var pts = curves[head] = snakeCurve(head, tail, k);
    var hue = SNAKES[k % SNAKES.length];
    var N = 28, left = [], right = [], spine = [];
    for (var i = 0; i <= N; i += 1) {
      var t = i / N, p = along(pts, t);
      var q = along(pts, Math.min(1, t + 0.01)), r = along(pts, Math.max(0, t - 0.01));
      var tx = q.x - r.x, ty = q.y - r.y, tl = Math.sqrt(tx * tx + ty * ty) || 1;
      /* Thickest just behind the head, tapering to a point: a constant-width stroke is a
         hose, and a hose is not frightening. */
      var w = 0.17 * (1 - 0.82 * Math.pow(t, 1.3)) * (t < 0.08 ? 0.82 + t * 2.2 : 1);
      left.push((p.x - ty / tl * w).toFixed(3) + "," + (p.y + tx / tl * w).toFixed(3));
      right.unshift((p.x + ty / tl * w).toFixed(3) + "," + (p.y - tx / tl * w).toFixed(3));
      if (i >= 2 && i <= N * 0.72) { spine.push(p.x.toFixed(3) + "," + p.y.toFixed(3)); }
    }
    var g = svgEl("g", {});
    var outline = "M" + left.join(" L") + " L" + right.join(" L") + " Z";
    g.appendChild(svgEl("path", { d: outline, fill: "#ffffff", stroke: "#ffffff",
                                  "stroke-width": "0.12", "stroke-linejoin": "round" }));
    g.appendChild(svgEl("path", { d: outline, fill: hue[0], stroke: "#2b2433",
                                  "stroke-width": "0.035", "stroke-linejoin": "round" }));
    g.appendChild(svgEl("path", { d: "M" + spine.join(" L"), fill: "none", stroke: hue[1],
                                  "stroke-width": "0.075", "stroke-linecap": "round",
                                  "stroke-dasharray": "0.06 0.17", opacity: ".85" }));
    /* The head points away from the body, and has eyes. That is the whole difference
       between a snake and a squiggle. */
    var h0 = along(pts, 0), h1 = along(pts, 0.06);
    var turn = Math.atan2(h0.y - h1.y, h0.x - h1.x) * 180 / Math.PI;
    var face = svgEl("g", { transform: "translate(" + h0.x.toFixed(3) + " " + h0.y.toFixed(3)
                                       + ") rotate(" + turn.toFixed(1) + ")" });
    face.appendChild(svgEl("path", { "class": "tongue", fill: "none", stroke: "#d6334b",
                                     "stroke-width": "0.035", "stroke-linecap": "round",
                                     d: "M.26,0 L.44,0 L.52,-.06 M.44,0 L.52,.06",
                                     style: "--off:-" + (k * 0.7).toFixed(1) + "s" }));
    face.appendChild(svgEl("ellipse", { cx: "0.04", cy: "0", rx: "0.27", ry: "0.2",
                                        fill: "#ffffff", stroke: "#ffffff",
                                        "stroke-width": "0.12" }));
    face.appendChild(svgEl("ellipse", { cx: "0.04", cy: "0", rx: "0.27", ry: "0.2",
                                        fill: hue[0], stroke: "#2b2433",
                                        "stroke-width": "0.035" }));
    [-1, 1].forEach(function (s) {
      face.appendChild(svgEl("circle", { cx: "0.12", cy: String(s * 0.09), r: "0.065",
                                         fill: "#ffffff" }));
      face.appendChild(svgEl("circle", { cx: "0.14", cy: String(s * 0.09), r: "0.034",
                                         fill: "#1b1f2a" }));
    });
    g.appendChild(face);
    svg.appendChild(g);
  }

  var drawn = false;
  function drawLines(board) {
    if (drawn || !board) { return; }
    drawn = true;
    var svg = el("lines");
    /* Ladders first, so a snake that crosses one lies over it. */
    Object.keys(board.ladders).forEach(function (from) {
      drawLadder(svg, Number(from), board.ladders[from]);
    });
    Object.keys(board.snakes).forEach(function (head, k) {
      drawSnake(svg, Number(head), board.snakes[head], k);
    });
  }

  /* ---------- how big the board is ----------
     As big as the room it was given, measured, on whichever side is shorter. The box it
     sits in is a flex item with no say in its own height, so sizing the board can never
     make the box bigger and the measuring cannot chase itself. */
  var cell = 32;
  function size() {
    var box = el("boardbox"), board = el("board");
    if (!box || !box.clientWidth) { return; }
    /* Nine pixels of wooden frame round the squares, and its lip underneath. */
    var room = Math.min((box.clientWidth - 20) / 10, (box.clientHeight - 52) / 10.75);
    var c = Math.max(18, Math.floor(room * 10) / 10);
    if (c === cell && board.style.getPropertyValue("--c")) { return; }
    cell = c;
    board.style.setProperty("--c", c + "px");
    layout(false);
  }

  /* ---------- the pieces ---------- */
  var pieces = {};          // seat -> the person standing for them
  var shownAt = [];         // the square each of them is drawn on, which can lag the game
  var moving = null;        // the one walking right now, if anybody is
  var hearts = {};

  function pieceFor(seat) {
    if (pieces[seat]) { return pieces[seat]; }
    var name = nameOf(seat), colour = colourOf(seat), v = initial(name);
    var node = make("span", "who");
    node.appendChild(People.figure({ c: colour, v: v }));
    /* Their fidget, its length and how far into it they already are — all from who they
       are, so the same player always stands the same way. */
    var n = colour.charCodeAt(0) * 29 + seat * 41 + name.length * 7;
    node.dataset.idle = String(n % 4);
    node.style.setProperty("--beat", (2.3 + (n % 7) * 0.31).toFixed(2) + "s");
    node.style.setProperty("--off", "-" + ((n % 13) * 0.29).toFixed(2) + "s");
    node.dataset.her = People.looksOf({ c: colour, v: v }).her ? "1" : "";
    el("board").appendChild(node);
    pieces[seat] = node;
    return node;
  }

  /* Where each of them stands, as the point their feet touch. Two on one square stand
     side by side; three or more stand closer and a little smaller. Before the first roll
     everybody has a place of their own in the strip under the board, so nobody shuffles
     along when somebody else sets off. */
  function spots(at) {
    var out = [], groups = {};
    at.forEach(function (sq, seat) { (groups[sq] = groups[sq] || []).push(seat); });
    Object.keys(groups).forEach(function (key) {
      var sq = Number(key), group = groups[key], k = group.length;
      group.forEach(function (seat, i) {
        if (sq <= 0) { out[seat] = { x: 0.6 + seat * 0.86, y: 10.52, s: 1 }; return; }
        var c = centre(sq), spread = k > 2 ? 0.28 : 0.4;
        out[seat] = { x: c.x + (i - (k - 1) / 2) * spread, y: c.y + 0.3, s: k > 2 ? 0.8 : 1 };
      });
    });
    return out;
  }
  function onSquare(sq) { return { x: centre(sq).x, y: centre(sq).y + 0.3, s: 1 }; }

  /* A spot, in pixels, as the one transform that puts somebody there. Always the same
     two functions in the same order, so any two of them blend into each other cleanly. */
  function where(p) {
    var w = cell * 0.96, h = w * People.RATIO;
    return "translate(" + (p.x * cell - w / 2).toFixed(1) + "px,"
      + (p.y * cell - h * People.FOOT).toFixed(1) + "px) scale(" + (p.s || 1) + ")";
  }

  function layout(glide) {
    var game = state.game;
    if (!game) { return; }
    var sp = spots(shownAt);
    shownAt.forEach(function (sq, seat) {
      var node = pieceFor(seat);
      node.classList.toggle("me", mine(seat));
      node.classList.toggle("turn", game.phase === "playing" && game.turn === seat);
      if (moving && moving.seat === seat) { return; }     // it knows where it is going
      var t = where(sp[seat]);
      node.style.zIndex = String(10 + Math.round(sp[seat].y * 10)
        + (game.phase === "playing" && game.turn === seat ? 5 : 0));     // whoever is up, in front
      if (node.dataset.at === t) { return; }
      if (glide && !still && node.dataset.at && node.animate) {
        node.animate([{ transform: node.dataset.at }, { transform: t }],
                     { duration: 260, easing: "cubic-bezier(.2,.8,.3,1)" });
      }
      node.style.transform = t;
      node.dataset.at = t;
    });
    couples();
  }

  /* ---------- two on one square ----------
     A man and a woman who end up on the same square turn towards each other, and a heart
     goes up between them. Nothing about it changes the game. It is there because the
     people on this board are people, and the user who asked for them asked for that. */
  function couples() {
    var groups = {}, want = {};
    shownAt.forEach(function (sq, seat) {
      if (sq > 0) { (groups[sq] = groups[sq] || []).push(seat); }
    });
    Object.keys(groups).forEach(function (sq) {
      var g = groups[sq];
      if (g.length !== 2 || (moving && g.indexOf(moving.seat) !== -1)) { return; }
      var a = pieces[g[0]], b = pieces[g[1]];
      if (a && b && a.dataset.her !== b.dataset.her) { want[sq] = g; }
    });
    shownAt.forEach(function (sq, seat) {
      var node = pieces[seat];
      if (!node) { return; }
      var pair = want[sq], part = pair ? (pair[0] === seat ? "left" : "right") : "";
      if ((node.dataset.courting || "") !== part) { node.dataset.courting = part; }
    });
    Object.keys(hearts).forEach(function (sq) {
      if (!want[sq]) { hearts[sq].remove(); delete hearts[sq]; }
    });
    Object.keys(want).forEach(function (sq) {
      var c = centre(Number(sq)), heart = hearts[sq];
      if (!heart) {
        heart = hearts[sq] = make("span", "heart");
        heart.style.zIndex = "200";
        el("board").appendChild(heart);
      }
      heart.style.left = (c.x * cell - 4.5).toFixed(1) + "px";
      heart.style.top = ((c.y - 1.05) * cell).toFixed(1) + "px";
    });
  }

  /* ---------- a move, square by square ---------- */
  var HOP = 175;

  function squaresWalked(last) {
    var out = [], top = last.bounced ? LAST : last.landed;
    for (var n = last.from + 1; n <= top; n += 1) { out.push(n); }
    if (last.bounced) { for (n = LAST - 1; n >= last.landed; n -= 1) { out.push(n); } }
    return out;
  }

  /* The whole journey as one animation on one element: a hop to each square, a pause on
     the square the dice reached, then up the ladder or down the snake, then a last step
     into whatever place on the final square is theirs. */
  function journey(seat, last, end) {
    var stops = [], t = 0;
    var prev = spots(shownAt)[seat];
    stops.push({ p: prev, t: 0, ease: "ease-out" });
    squaresWalked(last).forEach(function (sq) {
      var p = onSquare(sq);
      stops.push({ p: { x: (prev.x + p.x) / 2, y: (prev.y + p.y) / 2 - 0.5, s: 1 },
                   t: t + HOP / 2, ease: "ease-in" });
      t += HOP;
      stops.push({ p: p, t: t, ease: "ease-out" });
      prev = p;
    });
    if (last.via) {
      t += 160;
      stops.push({ p: prev, t: t, ease: "linear" });
      var a = centre(last.landed), b = centre(last.to);
      var far = Math.sqrt(Math.pow(b.x - a.x, 2) + Math.pow(b.y - a.y, 2));
      if (last.via === "ladder") {
        t += 300 + far * 85;
        stops.push({ p: onSquare(last.to), t: t, ease: "ease-out" });
      } else {
        /* Down the curve that is drawn, slowly at first and then faster, the way a slide
           goes. Points along it rather than a straight line between the ends. */
        var curve = curves[last.landed], span = 420 + far * 80, base = t;
        for (var i = 1; i <= 14; i += 1) {
          var at = curve ? along(curve, i / 14) : { x: a.x + (b.x - a.x) * i / 14,
                                                    y: a.y + (b.y - a.y) * i / 14 };
          stops.push({ p: { x: at.x, y: at.y + 0.3, s: 1 },
                       t: base + span * Math.pow(i / 14, 0.72), ease: "linear" });
        }
        t = base + span;
      }
      prev = onSquare(last.to);
    }
    t += 150;
    stops.push({ p: end, t: t, ease: "linear" });
    return { total: t, frames: stops.map(function (s) {
      return { transform: where(s.p), offset: t ? s.t / t : 1, easing: s.ease };
    }) };
  }

  function walk(seat, last, done) {
    var node = pieceFor(seat);
    var after = shownAt.slice();
    after[seat] = last.to;
    var endSpot = spots(after)[seat], endT = where(endSpot);
    var trip = journey(seat, last, endSpot);
    node.style.transform = endT;             // where it is once the animation lets go
    node.dataset.at = endT;
    node.style.zIndex = "150";
    if (still || !node.animate || trip.frames.length < 3) { done(); return; }
    var anim = node.animate(trip.frames, { duration: trip.total, easing: "linear" });
    moving = { seat: seat, anim: anim };
    couples();                               // whoever they left behind is alone now
    anim.onfinish = function () {
      if (moving && moving.anim === anim) { moving = null; done(); }
    };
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
     anything — so the tap is answered at once. Over mobile data on a free host there can
     be most of a second before the number comes back, and a button that does nothing for
     most of a second gets pressed again. */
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

  /* ---------- showing a move ----------
     The die lands first, then the piece sets off, then the sentence says what happened —
     in that order, so the words never give away what the board is about to show. */
  var show = null, holding = false, overTimer = null;

  function perform(game) {
    var last = game.last, seat = last.seat, since = tumbleSince, ended = false;
    var s = show = {};
    tumble();
    function done() {
      if (ended) { return; }
      ended = true;
      if (show === s) { show = null; }
      shownAt[seat] = last.to;
      layout(true);
      if (state.game) { chips(state.game); say(state.game); }
      if (holding) { overSoon(); }
    }
    s.end = function () {                    // jump straight to the end of it
      clearTimeout(s.timer);
      if (tumbleSince) { land(last.roll); }
      if (moving) {
        var m = moving;
        moving = null;
        m.anim.cancel();
      }
      done();
    };
    var wait = still ? 0 : since ? Math.max(0, 380 - (Date.now() - since)) : 520;
    s.timer = setTimeout(function () {
      land(last.roll);
      if (last.waiting || (last.to === last.from && !squaresWalked(last).length)) {
        done();
        return;
      }
      walk(seat, last, done);
    }, wait);
  }

  function flush() { if (show && show.end) { show.end(); } }

  /* ---------- the sentence ---------- */
  function story(game) {
    if (game.phase !== "playing" && game.winner !== null) {
      return [mine(game.winner) ? "You" : nameOf(game.winner), " reached 100!", ""];
    }
    var turn = mine(game.turn) ? "Your turn." : "";
    var last = game.last;
    if (!last) {
      return mine(game.turn) ? [null, "You go first.", " Tap the die."]
                             : [nameOf(game.turn), " goes first.", ""];
    }
    var you = mine(last.seat), who = you ? "You" : nameOf(last.seat);
    var text = last.forced
      ? " ran out of time, so the table rolled a " + last.roll
      : " rolled a " + last.roll;
    if (last.waiting) {
      text += " — still waiting for a six.";
    } else {
      if (last.bounced) { text += ", bounced back off 100 to " + last.landed; }
      if (last.via === "ladder") { text += " — up a ladder to " + last.to + "!"; }
      else if (last.via === "snake") { text += " — down a snake to " + last.to + "."; }
      else if (!last.bounced) { text += " and moved to " + last.to + "."; }
      else { text += "."; }
      if (last.again) { text += you ? " A six — roll again." : " A six — they roll again."; }
    }
    if (last.again && you) { turn = ""; }
    return [who, text, turn ? " " + turn : ""];
  }

  function say(game) {
    var parts = story(game), node = el("said");
    node.classList.toggle("mine", game.phase === "playing" && mine(game.turn));
    clear(node);
    if (parts[0]) { node.appendChild(make("b", null, parts[0])); }
    node.appendChild(document.createTextNode(parts[1]));
    if (parts[2]) { node.appendChild(make("b", null, parts[2])); }
  }

  /* ---------- the button ---------- */
  function button(game) {
    var b = el("roll"), word = el("roll-word");
    var can = game.phase === "playing" && game.can_roll;
    b.className = can ? "btn roll" : "btn ghost roll";
    b.disabled = !can;
    if (game.phase !== "playing") { word.textContent = "Round over"; return; }
    var again = game.last && game.last.again && mine(game.last.seat);
    word.textContent = can ? (again ? "Roll again" : "Roll")
                           : nameOf(game.turn) + "’s turn";
  }

  /* ---------- the clock: the card table's, unchanged ---------- */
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

  /* ---------- who is where, in words ----------
     Each chip carries the face of the person standing on the board for that player. Kept
     once drawn: the row is rebuilt on every poll and a face is forty-odd nodes. */
  var faces = {};
  function faceOf(index) {
    if (!faces[index]) {
      faces[index] = make("span", "face");
      faces[index].appendChild(People.face({ c: colourOf(index),
                                             v: initial(nameOf(index)) }));
    }
    return faces[index];
  }
  function chips(game) {
    var row = el("opps");
    clear(row);
    state.seats.forEach(function (seat, index) {
      var chip = make("span", "opp" + (game.phase === "playing" && game.turn === index
                                       ? " turn" : "") + (mine(index) ? " me" : ""));
      chip.classList.add("seat-kit-" + colourOf(index));
      chip.appendChild(faceOf(index));
      chip.appendChild(make("span", "nm", seat.name));
      /* The square they are DRAWN on, not the one the game has them on: a name that says
         42 while its piece is still hopping towards the ladder gives the ending away. */
      var sq = shownAt[index] || 0, where = make("span", "sq");
      where.appendChild(make("span", "vh", sq ? " on square " : " "));
      where.appendChild(document.createTextNode(sq ? String(sq) : "start"));
      chip.appendChild(where);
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
    if (o.six_again) { on.push("a six rolls again"); }
    if (o.exact_finish) { on.push("land exactly on 100"); }
    if (o.six_to_start) { on.push("a six to start"); }
    return on.length ? on.join(" · ") : "Straight rolls, no extras.";
  }

  function boxOf(node) {
    if (!node || !node.getBoundingClientRect) { return null; }
    var r = node.getBoundingClientRect();
    return r.width ? r : null;
  }
  /* The winner, carried from their square to the head of the result screen: the same
     person, travelling, rather than one picture replaced by another. */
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
      var from = game.winner !== null ? boxOf(pieces[game.winner]) : null;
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
                                        label: nameOf(game.winner) }));
        top.appendChild(who);
      }
      var title = el("over-title");
      title.textContent = mine(game.winner) ? "You win!" : "Round over";
      title.classList.toggle("lost", !mine(game.winner));
      el("over-who").textContent = game.winner === null ? "Round over"
        : mine(game.winner) ? "You reached 100" : nameOf(game.winner) + " reached 100";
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
    drawCells();
    drawLines(game.board);
    size();
    chips(game);
    layout(true);
    if (!show) {
      say(game);
      if (game.last && !tumbleSince) { face(game.last.roll); }
    }
    button(game);
    clock(game);
  }

  var seenMoves = state.game ? state.game.moves : 0;
  shownAt = state.game ? state.game.at.slice() : [];
  if (!state.game || !state.game.last) { face(1); }

  function apply(data) {
    if (!data) { return; }
    var oops = el("oops");
    if (!data.seats) {                       // a refusal with nothing else in it
      if (data.error) { oops.textContent = data.error; oops.hidden = false; }
      return;
    }
    var game = data.game;
    var fresh = !!(game && state.game && data.round === state.round
                   && game.moves > seenMoves && game.last);
    var anew = data.round !== state.round || !game;
    if (anew || fresh) { flush(); }
    if (anew) {
      Object.keys(pieces).forEach(function (k) { pieces[k].remove(); });
      Object.keys(hearts).forEach(function (k) { hearts[k].remove(); });
      pieces = {}; hearts = {}; moving = null;
      holding = false;
      clearTimeout(overTimer);
      shownAt = game ? game.at.slice() : [];
      seenMoves = game ? game.moves : 0;
    }
    state = data;
    if (data.error) { oops.textContent = data.error; oops.hidden = false; }
    else { oops.hidden = true; }

    if (fresh) {
      seenMoves = game.moves;
      /* Everybody but the one who moved goes straight to where they are. The one who
         moved is walked there. */
      game.at.forEach(function (sq, seat) { if (seat !== game.last.seat) { shownAt[seat] = sq; } });
      if (game.phase !== "playing") { holding = true; }
      show = {};                             // keep the sentence back until they arrive
      render();
      show = null;
      perform(game);
      return;
    }
    if (game && !show) { shownAt = game.at.slice(); seenMoves = game.moves; }
    render();
  }

  function send(move) {
    if (busy) { return; }
    busy = true;
    root.classList.add("sending");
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
        root.classList.remove("sending");
        /* The next look is timed for the table as it is NOW. The one already scheduled was
           timed while it was your turn — nine seconds, because you were the one thinking —
           and nobody else's move would have been seen until it ran out. */
        clearTimeout(timer);
        timer = setTimeout(loop, cadence());
        /* The tap did not become a roll — refused, or lost on the way. Stop the die on
           whatever it last showed rather than leave it spinning. */
        if (tumbleSince && !show) {
          land(state.game && state.game.last ? state.game.last.roll : 1);
        }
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
