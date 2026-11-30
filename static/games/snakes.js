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

  /* ---------- the board, in blocks ----------
     A hill of grass blocks, a hundred of them, each row of ten one step higher than the
     row in front of it — so every block shows its grass top and the dirt face of its front,
     the way a stack of real blocks does seen from just above. 100 is at the top of the hill.

     It is pixel art, and really pixel art: the whole hill is painted once into a canvas a
     hundred and sixty pixels wide, then scaled up with the pixels kept hard. Sixteen of
     those pixels make a square; ten of them make its top, six its front.

     Seen a little from the right as well as from above, so every block is a cube: a grass
     top, a dirt front, and its right side in shade. And not every block is the same height
     — some stand a pixel or two proud of their neighbours, the way blocks do — so a hop
     along a row goes up and down a little as well as along.

     Everything that moves is worked out in squares — `x` along the row, `y` down the
     screen, both in sixteens — so the same arithmetic paints the hill, stands people on
     it and walks them up and down it, whatever size the screen made it. */
  var BP = 16, TOP = 10, FRONT = 6, STEP = TOP + FRONT, SIDE = 3, PAD = 4;
  var WIDE = 10 * BP, TALL = PAD + 10 * STEP + 16;     // the hill, and the path below it

  function place(n) {
    var row = Math.floor((n - 1) / 10), col = (n - 1) % 10;
    if (row % 2) { col = 9 - col; }                  // back and forth, the way it is read
    return { row: row, col: col, x0: col * BP, y0: PAD + (9 - row) * STEP, lift: lift(n) };
  }
  /* How far a block stands proud: nought, one or two pixels, the same every time. */
  function lift(n) {
    if (n === LAST) { return 2; }
    return [0, 0, 1, 1, 2][Math.floor(grain(n, 7, 9) * 5)];
  }

  /* The middle of a block's top, where somebody standing on it stands. */
  function centre(n) {
    var p = place(n);
    return { x: p.col + 0.5, y: (p.y0 - p.lift + TOP * 0.5) / BP };
  }

  /* A snake is one curve, used twice: once to paint it and once to slide down it. Keeping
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

  /* ---------- painting it, pixel by pixel ---------- */
  var px = null;
  function put(x, y, c) {
    x = Math.round(x); y = Math.round(y);
    if (x < 0 || y < 0 || x >= WIDE || y >= TALL) { return; }
    var i = (y * WIDE + x) * 4;
    px[i] = c[0]; px[i + 1] = c[1]; px[i + 2] = c[2]; px[i + 3] = 255;
  }
  /* The same speckle every time for the same pixel: the hill is a place, not a dice roll. */
  function grain(x, y, salt) {
    var h = (x * 374761393 + y * 668265263 + (salt || 0) * 2147483647) | 0;
    h = (h ^ (h >>> 13)) * 1274126177;
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }
  function tone(c, k) { return [Math.min(255, c[0] * k), Math.min(255, c[1] * k), Math.min(255, c[2] * k)]; }

  var GRASS = [[126, 200, 80], [112, 186, 70]];
  var DIRT = [134, 90, 52], SHADOW_LINE = [70, 46, 28], INK = [43, 36, 51];
  var GOLD = [255, 207, 51], GOLD_FACE = [204, 146, 0];

  /* A three-by-five pixel font: the numbers, and the five letters of START. */
  var FONT = {
    "0": "111101101101111", "1": "010110010010111", "2": "111001111100111",
    "3": "111001111001111", "4": "101101111001001", "5": "111100111001111",
    "6": "111100111101111", "7": "111001001010010", "8": "111101111101111",
    "9": "111101111001111", "S": "011100010001110", "T": "111010010010010",
    "A": "010101111101101", "R": "110101110101101"
  };
  function write(text, x, y, colour, under) {
    String(text).split("").forEach(function (ch, k) {
      var g = FONT[ch];
      if (!g) { return; }
      for (var i = 0; i < 15; i += 1) {
        if (g[i] !== "1") { continue; }
        var gx = x + k * 4 + (i % 3), gy = y + Math.floor(i / 3);
        if (under) { put(gx + 1, gy + 1, under); }
        put(gx, gy, colour);
      }
    });
  }

  /* One cube. Its top is a parallelogram that leans right as it goes back; its front is a
     rectangle; its right side fills the wedge between them, in shade. Drawn from the back
     row forwards, so a block nearer you always covers the one behind it. */
  function block(n) {
    var p = place(n), x0 = p.x0, gold = n === LAST;
    var y0 = p.y0 - p.lift, wide = BP - SIDE;
    var top = gold ? GOLD : GRASS[(p.row + p.col) % 2];
    var face = gold ? GOLD_FACE : DIRT, side = tone(face, 0.62);
    for (var i = 0; i < TOP; i += 1) {                // the grass on top
      var lean = Math.round(SIDE * (TOP - 1 - i) / (TOP - 1));
      for (var x = 0; x < wide; x += 1) {
        var g = grain(x0 + x, y0 + i, 1), c = top;
        if (g < 0.16) { c = tone(top, 1.14); } else if (g > 0.9) { c = tone(top, 0.84); }
        if (i === 0) { c = tone(top, 1.22); }         // the back edge catches the light
        if (x === 0) { c = tone(top, 0.9); }
        put(x0 + lean + x, y0 + i, c);
      }
      for (x = wide + lean; x < BP; x += 1) {         // the side, under the top's right edge
        put(x0 + x, y0 + i, tone(side, x === wide + lean ? 1.25 : 1));
      }
    }
    var tall = FRONT + p.lift;
    for (var j = 0; j < tall; j += 1) {               // the front, and the side beside it
      for (x = 0; x < wide; x += 1) {
        var d = grain(x0 + x, y0 + TOP + j, 2), f = face;
        if (d < 0.2) { f = tone(face, 1.16); } else if (d > 0.86) { f = tone(face, 0.8); }
        /* The grass hangs over the edge a pixel or three, the way it does. */
        var drip = 1 + Math.floor(grain(x0 + x, p.y0, 3) * 2.4);
        if (!gold && j < drip) { f = tone(GRASS[1], j ? 0.8 : 0.92); }
        if (j === tall - 1) { f = SHADOW_LINE; }
        if (x === 0) { f = tone(f, 0.84); }
        put(x0 + x, y0 + TOP + j, f);
      }
      var fromBottom = tall - 1 - j;
      for (var m = 0; m < SIDE; m += 1) {
        if (m > fromBottom) { break; }                // the side's lower edge rises away
        var s = grain(x0 + wide + m, y0 + TOP + j, 4) < 0.18 ? tone(side, 1.15) : side;
        if (!gold && j < 2) { s = tone(GRASS[1], 0.62); }
        put(x0 + wide + m, y0 + TOP + j, s);
      }
    }
    if (gold) {                                       // the top of the hill, in gold
      write("100", x0 + 2, y0 + 3, [107, 63, 0], [255, 236, 150]);
      [[12, 1], [11, 2], [13, 2], [12, 3]].forEach(function (s) {
        put(x0 + s[0], y0 + s[1], [255, 250, 220]);    // a glint
      });
      return;
    }
    write(String(n), x0 + 3, y0 + 3, [255, 255, 255], tone(top, 0.58));
  }

  function disc(cx, cy, r, colour) {
    for (var y = Math.floor(-r); y <= Math.ceil(r); y += 1) {
      for (var x = Math.floor(-r); x <= Math.ceil(r); x += 1) {
        if (x * x + y * y <= r * r + r * 0.6) { put(cx + x, cy + y, colour); }
      }
    }
  }
  function line(x1, y1, x2, y2, r, colour) {
    var steps = Math.max(1, Math.ceil(Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1))));
    for (var i = 0; i <= steps; i += 1) {
      disc(x1 + (x2 - x1) * i / steps, y1 + (y2 - y1) * i / steps, r, colour);
    }
  }

  /* A ladder leans from the block it starts on up the hill to the block it ends on. */
  var WOOD = [214, 150, 80], WOOD_DARK = [150, 94, 42];
  function ladder(from, to) {
    var p = centre(from), q = centre(to);
    var ax = p.x * BP, ay = p.y * BP + 2, bx = q.x * BP, by = q.y * BP + 1;
    var dx = bx - ax, dy = by - ay, len = Math.sqrt(dx * dx + dy * dy);
    var nx = -dy / len * 3.4, ny = dx / len * 3.4;
    var rungs = Math.max(2, Math.round(len / 6.5));
    [[1.05, INK], [0.45, WOOD]].forEach(function (pass) {
      for (var i = 1; i < rungs; i += 1) {
        var t = i / rungs, cx = ax + dx * t, cy = ay + dy * t;
        line(cx - nx, cy - ny, cx + nx, cy + ny, pass[0] - 0.25, pass[1]);
      }
      [-1, 1].forEach(function (s) {
        line(ax + nx * s, ay + ny * s, bx + nx * s, by + ny * s, pass[0], pass[1]);
      });
    });
    [-1, 1].forEach(function (s) {                    // the side of each rail in shade
      line(ax + nx * s + 0.6, ay + ny * s, bx + nx * s + 0.6, by + ny * s, 0.2, WOOD_DARK);
    });
  }

  /* A snake lies along its curve, fattest behind the head, banded, with a pale belly
     line, two eyes and a tongue. */
  /* In colours nobody is wearing, so a snake is never mistaken for a player and a player
     never disappears into a snake: lime, pink and teal. */
  var HUES = [[[150, 196, 52], [104, 146, 30]], [[222, 98, 148], [168, 60, 108]],
              [[44, 170, 160], [26, 116, 110]]];
  var tongues = [];
  function snake(head, tail, k) {
    var pts = curves[head] = snakeCurve(head, tail, k);
    var hue = HUES[k % HUES.length];
    var a = centre(head), b = centre(tail);
    var len = Math.sqrt(Math.pow((b.x - a.x) * BP, 2) + Math.pow((b.y - a.y) * BP, 2));
    var n = Math.max(30, Math.round(len * 2.2)), body = [];
    for (var i = 0; i <= n; i += 1) {
      var t = i / n, p = along(pts, t);
      body.push({ x: p.x * BP, y: p.y * BP, r: 2.9 * (1 - 0.7 * Math.pow(t, 1.2)) + 0.5, t: t });
    }
    body.forEach(function (s) { disc(s.x, s.y, s.r + 1, INK); });
    body.forEach(function (s, i) {
      disc(s.x, s.y, s.r, Math.floor(i / (n / (len / 3.2))) % 2 ? hue[1] : hue[0]);
    });
    body.forEach(function (s) { if (s.r > 1.6) { put(s.x - 1, s.y - 1, tone(hue[0], 1.3)); } });
    var h = body[0], h2 = body[3], ang = Math.atan2(h.y - h2.y, h.x - h2.x);
    disc(h.x, h.y, 4.2, INK);
    disc(h.x, h.y, 3.3, hue[0]);
    var ex = -Math.sin(ang), ey = Math.cos(ang), fx = Math.cos(ang), fy = Math.sin(ang);
    [-1, 1].forEach(function (s) {
      put(h.x + ex * 1.6 * s + fx, h.y + ey * 1.6 * s + fy, [255, 255, 255]);
      put(h.x + ex * 1.6 * s + fx * 1.8, h.y + ey * 1.6 * s + fy * 1.8, INK);
    });
    tongues.push({ x: (h.x + fx * 4) / BP, y: (h.y + fy * 4) / BP, a: ang, k: k });
  }

  var painted = false;
  function paintBoard(board) {
    if (painted || !board) { return; }
    painted = true;
    var canvas = el("blocks"), ctx = canvas.getContext && canvas.getContext("2d");
    if (!ctx) { return; }
    canvas.width = WIDE;
    canvas.height = TALL;
    var image = ctx.createImageData(WIDE, TALL);
    px = image.data;
    /* Behind and between the blocks: deep shade, which is what the gaps between real
       blocks look like. */
    for (var y = 0; y < TALL; y += 1) {
      for (var x = 0; x < WIDE; x += 1) { put(x, y, y < PAD ? [120, 196, 238] : [46, 34, 30]); }
    }
    for (var row = 9; row >= 0; row -= 1) {           // back row first
      for (var k = 1; k <= 10; k += 1) { block(row * 10 + k); }
    }
    /* The path along the bottom, where everybody waits for their first roll. */
    var path = PAD + 10 * STEP;
    for (y = path; y < TALL; y += 1) {
      for (x = 0; x < WIDE; x += 1) {
        var g = grain(x, y, 5), c = [176, 128, 80];
        if (g < 0.12) { c = [196, 150, 100]; } else if (g > 0.93) { c = [140, 98, 58]; }
        if (y === path) { c = [70, 46, 28]; }
        put(x, y, c);
      }
    }
    write("START", WIDE - 22, path + 6, [255, 243, 214], [92, 60, 34]);
    /* Ladders first, so a snake that crosses one lies over it. */
    Object.keys(board.ladders).forEach(function (from) {
      ladder(Number(from), board.ladders[from]);
    });
    Object.keys(board.snakes).forEach(function (head, k) {
      snake(Number(head), board.snakes[head], k);
    });
    ctx.putImageData(image, 0, 0);
    px = null;
    /* The tongues flick, so they are the one part of a snake that is not paint. */
    var over = el("lines");
    tongues.forEach(function (t) {
      var node = make("i", "tongue");
      node.style.left = (t.x * 10) + "%";
      node.style.top = (t.y / (TALL / BP) * 100) + "%";
      node.style.setProperty("--a", (t.a * 180 / Math.PI).toFixed(0) + "deg");
      node.style.setProperty("--off", "-" + (t.k * 0.7).toFixed(1) + "s");
      over.appendChild(node);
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
    /* A dark pixel border round the hill, and its shadow underneath. */
    var room = Math.min((box.clientWidth - 12) / 10, (box.clientHeight - 40) / (TALL / BP));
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
        if (sq <= 0) { out[seat] = { x: 0.6 + seat * 0.86, y: (PAD + 10 * STEP + 11) / BP, s: 1 }; return; }
        var c = centre(sq), spread = k > 2 ? 0.28 : 0.4;
        out[seat] = { x: c.x + (i - (k - 1) / 2) * spread, y: c.y + 0.14, s: k > 2 ? 0.8 : 1 };
      });
    });
    return out;
  }
  function onSquare(sq) { return { x: centre(sq).x, y: centre(sq).y + 0.14, s: 1 }; }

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
          stops.push({ p: { x: at.x, y: at.y + 0.14, s: 1 },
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
    paintBoard(game.board);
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
