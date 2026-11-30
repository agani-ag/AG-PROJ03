/* Games — the people. Shared by every table in the module.

   Drawn once, here, so that the person standing in the middle of an UNO table, the one
   climbing a ladder and the one running home on a Ludo board are the same people, drawn
   the same way, moving the same way. Each game describes who it wants — a colour, what is
   on their chest, what a screen reader should hear — and gets a person back. Nothing in
   this file knows what a card or a board is.

   Our own drawing, no library, no image at any size. The look of each person is worked out
   from what they are given, so the same description always comes back as the same person.
*/
(function () {
  "use strict";

  /* ============================================================
     THE LOOK: A STICKER OF SOMEBODY

     Flat 2D, the way a good board-game app draws its pieces: a big round head, a small
     body, dots for eyes and a smile, a thin dark line round every shape, and a thick
     white edge round the whole of them — the sticker cut — so a person reads on any
     colour they are standing on, a red square or a green one, a light page or a dark one.

     A big head is a decision, not a style. At the size six of them stand on one square of
     a phone-sized board, the head is the part that is still a face; at the size a hand of
     seven is drawn, the body is still big enough to carry a value somebody can read.

     Men wear a headband in their kit, women a bow, so the colour is on the head as well as
     the body — which is where you look for somebody in a crowd.
     ============================================================ */
  var SVGNS = "http://www.w3.org/2000/svg";
  function svgEl(tag, attrs) {
    var node = document.createElementNS(SVGNS, tag);
    Object.keys(attrs || {}).forEach(function (k) { node.setAttribute(k, attrs[k]); });
    return node;
  }

  var KEY = { red: "r", yellow: "y", green: "g", blue: "b", purple: "p", orange: "o" };
  /* Measured against the ink that goes on them, not chosen by eye — see ItCanBeReadTests. */
  /* Purple and orange are only on a board, where six players need six colours. Chosen by
     measurement like the other four: white reads on both at better than 4.5 to one. */
  var KIT = { r: "#cf1b33", y: "#efa900", g: "#15874c", b: "#1560bd",
              p: "#7b3fb4", o: "#c2410c", n: "#9aa2b1" };
  var SHADE = { r: "#a3142a", y: "#bd8700", g: "#0f6639", b: "#10488f",
                p: "#61328e", o: "#993309", n: "#78808d" };
  /* The one line round every shape. Not black — black lines are what make a flat drawing
     look like a colouring book — but a very dark plum that sits with every kit. */
  var LINE = "#2b2433";
  var STICKER = "#ffffff";
  var CHEST = { draw2: "+2", draw4: "+4", wild: "W" };
  var BADGE = { skip: "g-skip", reverse: "g-rev" };

  /* Everybody in the deck is somebody, and the same somebody every time: the look comes
     from the colour and the value, so the red 7 you sent out last round is the red 7 that
     comes back this one. */
  var SKIN = ["#f8d7bb", "#f0c49f", "#e2b08a", "#c98e62", "#a96d46", "#7d4f31"];
  var SKIN_SHADE = ["#e7bf9f", "#ddae87", "#cb9873", "#b07a51", "#8f5838", "#643e27"];
  var HAIR = ["#2a1d14", "#16110e", "#4a2c18", "#5e3b1f", "#2b2433", "#3d2a1d"];
  /* Two of the four colours are men and two are women — red and blue, yellow and green.
     A wild wears all four colours, so it takes whichever the seed gives it. */
  var WOMAN = { y: true, g: true, p: true };
  var HER = ["long", "bun", "tail", "bob", "long", "tail"];
  var HIM = ["band", "short", "band", "curls", "band", "short"];

  /* The whole of the drawing, in one place, so every script that has to stand somebody on
     something — a square, a line, a spot in a yard — asks here how tall they are and where
     their feet are, rather than keeping a copy that drifts. */
  var VIEW = { w: 64, h: 100, foot: 93.5 };
  var SHOULDER = { y: 49, l: 18.5, r: 45.5 };
  var NECK = { x: 32, y: 44 };

  /* ---------- what each of them is doing ----------
     An arm is two segments and two angles: how far the upper arm swings out from hanging
     straight down, and how much the forearm bends on from there. Everything below is
     those four numbers.

     ONE RULE GOVERNS THE WHOLE SET, and it is the same rule the colours answer to: the
     value is on the chest, so NOTHING MAY CROSS THE CHEST. What is left has to work at the
     sides, below the waist, or above the head — and it turns out that is plenty.

     The five that mean something are not decoration. A skip has its palm up because it is
     telling you to stop; a draw four has both up because it is pleased with itself; a
     reverse is looking back over its shoulder. Somebody who cannot read the glyph can
     still read the posture, which is one more signal that is not colour. */
  var GESTURE = {
    rest:    [[14, 6], [14, 6]],
    easy:    [[10, 14], [22, -14]],
    hip:     [[44, -84], [14, 6]],
    pocket:  [[22, -40], [12, 4]],
    behind:  [[-6, -10], [-6, -10]],
    clasp:   [[30, -56], [30, -56]],
    close:   [[8, 4], [8, 4]],
    /* The two waiting hold hands. Their inner arms come in rather than hanging, so the
       hands meet between them. They have their backs turned and there is no value on
       them to cover. */
    holdHer: [[14, 6], [64, -10]],
    holdHim: [[64, -10], [14, 6]],
    lean:    [[12, 6], [34, -40]],
    wave:    [[150, 14], [14, 6]],
    hail:    [[150, 14], [150, 14]],
    two:     [[142, -20], [14, 6]],
    show:    [[58, 20], [58, 20]]
  };
  var IDLE = ["rest", "easy", "hip", "pocket", "behind", "clasp", "lean", "rest"];
  var MEANS = { skip: "wave", draw4: "hail", draw2: "two", wild: "show",
                reverse: "easy" };

  function gestureFor(card, n) {
    return GESTURE[MEANS[card.v] || IDLE[n % IDLE.length]] || GESTURE.rest;
  }

  /* `seed` tells apart people who would otherwise be described identically — the four
     pieces one Ludo player moves are all the same colour with the same initial, and they
     are still four different people. */
  function looksOf(card, seed) {
    var v = String(card.v);
    var n = (card.c || "w").charCodeAt(0) * 37 + (v.charCodeAt(0) || 0) * 17 + v.length * 7
            + (seed || 0) * 131;
    var her = card.c ? !!WOMAN[KEY[card.c]] : (n >> 7) % 2 === 0;
    return { n: n, skin: n % 6, hair: HAIR[(n >> 2) % 6], her: her,
             style: (her ? HER : HIM)[(n >> 1) % 6],
             grin: n % 3, brow: (n >> 3) % 3,
             arms: gestureFor(card, n >> 4),
             tilt: ((n >> 5) % 5 - 2) * 2.4 };
  }

  var clipCount = 0;

  /* `spec` is a description, not a card: the colour (red, yellow, green, blue, purple,
     orange, or none for a wild), the value on the chest, the words a screen reader should
     hear, and whether they have their back to you. A card is one kind of spec; a piece on
     a board is another.

       her       true or false to say which, rather than taking it from the colour
       seed      a number that makes otherwise identical people look different
       portrait  head and shoulders only, for a name plate or a seat */
  function figure(spec) {
    spec = spec || {};
    var back = !!spec.back;
    var card = { c: spec.c || null, v: spec.v === undefined ? "wild" : String(spec.v) };
    var look = looksOf(card, spec.seed);
    if (spec.her !== undefined) {
      look.her = !!spec.her;
      if (spec.seed === undefined) {
        /* The pair still waiting are not a wild card, and should not be standing like
           one with both arms out. They stand close together, holding hands. */
        look.style = look.her ? "long" : "short";
        look.arms = GESTURE[look.her ? "holdHer" : "holdHim"];
        look.tilt = look.her ? 5 : -4;
      } else {
        look.style = (look.her ? HER : HIM)[(spec.seed * 5 + 1) % 6];
      }
    }
    var wild = !card.c;
    var key = back ? "n" : wild ? "r" : KEY[card.c];
    var kit = KIT[key], shade = SHADE[key];
    var skin = SKIN[look.skin], skinShade = SKIN_SHADE[look.skin];
    var portrait = !!spec.portrait;

    var svg = svgEl("svg", { viewBox: portrait ? "7 4 50 50" : "0 0 64 100" });
    if (!back && spec.label) {
      svg.setAttribute("aria-label", spec.label);
      svg.setAttribute("role", "img");
    }
    if (!portrait) {
      svg.appendChild(svgEl("ellipse", { cx: "32", cy: "94", rx: "15", ry: "3.6",
                                         fill: "rgba(17,22,31,.22)", "class": "shadow" }));
    }
    var whole = svgEl("g", { "class": "body" });
    svg.appendChild(whole);

    /* Two layers, built side by side: the sticker underneath — every shape again, in
       white, with a fat white edge — and the drawing on top. A part that moves (an arm,
       the head) is a group in BOTH layers with the same class, so one transform in the
       stylesheet moves the person and their sticker edge together. */
    var under = svgEl("g", { "class": "cut" }), over = svgEl("g", {});
    whole.appendChild(under);
    whole.appendChild(over);

    function pair(cls, transform) {
      var a = svgEl("g", cls ? { "class": cls } : {}), b = svgEl("g", cls ? { "class": cls } : {});
      under.appendChild(a);
      over.appendChild(b);
      if (!transform) { return [a, b]; }
      var ia = svgEl("g", { transform: transform }), ib = svgEl("g", { transform: transform });
      a.appendChild(ia);
      b.appendChild(ib);
      return [ia, ib];
    }
    function shape(into, tag, attrs, fill, edge) {
      var node = svgEl(tag, attrs);
      node.setAttribute("fill", fill);
      if (edge !== false) {
        node.setAttribute("stroke", edge || LINE);
        node.setAttribute("stroke-width", "1.5");
        node.setAttribute("stroke-linejoin", "round");
      }
      into.appendChild(node);
      return node;
    }
    function cut(into, tag, attrs) {
      var node = svgEl(tag, attrs);
      node.setAttribute("fill", STICKER);
      node.setAttribute("stroke", STICKER);
      node.setAttribute("stroke-width", "6");
      node.setAttribute("stroke-linejoin", "round");
      into.appendChild(node);
    }
    function both(layers, tag, attrs, fill, edge) {
      cut(layers[0], tag, attrs);
      return shape(layers[1], tag, attrs, fill, edge);
    }

    var tilt = "rotate(" + look.tilt.toFixed(1) + " " + NECK.x + " " + NECK.y + ")";
    var longHair = look.style === "long" || look.style === "bob" || look.style === "tail";

    /* ---- hair that falls behind the shoulders, drawn first so the body covers it ---- */
    if (look.her && longHair && !portrait) {
      var fall = pair("head", tilt);
      if (look.style === "tail") {
        both(fall, "path", { d: "M44,20 Q57,24 55,40 Q53,50 47,54 Q50,42 46,30 Z" },
             look.hair);
      } else {
        both(fall, "path", { d: look.style === "long"
          ? "M14.6,26 Q12,48 17,60 L47,60 Q52,48 49.4,26 Z"
          : "M14.6,26 Q13,42 16.5,50 L47.5,50 Q51,42 49.4,26 Z" }, look.hair);
      }
    }

    /* ---- legs and shoes ---- */
    var legs = pair("legs");
    if (look.her) {
      both(legs, "rect", { x: "24.5", y: "74", width: "5.6", height: "14", rx: "1.4" }, skin);
      both(legs, "rect", { x: "33.9", y: "74", width: "5.6", height: "14", rx: "1.4" },
           skinShade);
      both(legs, "rect", { x: "21.6", y: "85.5", width: "10.4", height: "6.6", rx: "3.3" },
           "#3a3346");
      both(legs, "rect", { x: "32", y: "85.5", width: "10.4", height: "6.6", rx: "3.3" },
           "#3a3346");
    } else {
      both(legs, "rect", { x: "22.4", y: "72", width: "8.6", height: "15", rx: "1.6" }, shade);
      both(legs, "rect", { x: "33", y: "72", width: "8.6", height: "15", rx: "1.6" }, shade);
      both(legs, "rect", { x: "20.6", y: "85", width: "11.6", height: "7", rx: "3.5" },
           "#3a3346");
      both(legs, "rect", { x: "31.8", y: "85", width: "11.6", height: "7", rx: "3.5" },
           "#3a3346");
    }

    /* ---- the clothes ----
       A tunic on him, a dress on her: fitted at the shoulders, and hers flares. The front
       of either is left alone, because that is where the value goes and nothing may crowd
       it. A white collar and a white hem, the way a kit is trimmed. */
    var body = pair(null);
    var shirt = look.her
      ? "M23,44 Q32,40.6 41,44 L44.6,47.4 Q46,49 46.2,52 L51,72.5 Q52,78 46.6,78 L17.4,78 "
        + "Q12,78 13,72.5 L17.8,52 Q18,49 19.4,47.4 Z"
      : "M22.6,44 Q32,40.6 41.4,44 L45.6,47.4 Q47.2,49 47.2,52 L47.2,72 Q47.2,76 43.2,76 "
        + "L20.8,76 Q16.8,76 16.8,72 L16.8,52 Q16.8,49 18.4,47.4 Z";
    cut(body[0], "path", { d: shirt });
    if (wild && !back) {
      var clipId = "cut" + (clipCount += 1);
      var clip = svgEl("clipPath", { id: clipId });
      clip.appendChild(svgEl("path", { d: shirt }));
      svg.appendChild(clip);
      var quarters = svgEl("g", { "clip-path": "url(#" + clipId + ")" });
      [["r", 12, 40], ["y", 32, 40], ["g", 12, 60], ["b", 32, 60]].forEach(function (q) {
        quarters.appendChild(svgEl("rect", { x: q[1], y: q[2], width: "20", height: "20",
                                             fill: KIT[q[0]] }));
      });
      body[1].appendChild(quarters);
      shape(body[1], "path", { d: shirt }, "none");
    } else {
      shape(body[1], "path", { d: shirt }, kit);
      /* the side away from the light — just enough to give a flat shape some form */
      shape(body[1], "path", { d: look.her
        ? "M40.5,43.8 L44.6,47.4 Q46,49 46.2,52 L51,72.5 Q52,78 46.6,78 L42,78 Z"
        : "M41.2,43.9 L45.6,47.4 Q47.2,49 47.2,52 L47.2,72 Q47.2,76 43.2,76 L41.4,76 Z" },
        shade, false);
      shape(body[1], "path", { d: shirt }, "none");
    }
    /* the trim: a collar, and a hem */
    shape(body[1], "path", { d: "M26,43.2 Q32,41 38,43.2 L32,48.4 Z" }, "#ffffff");
    if (look.her) {
      shape(body[1], "path", { d: "M13.8,72 L50.2,72 L51,72.5 Q52,78 46.6,78 L17.4,78 "
                                  + "Q12,78 13,72.5 Z" }, back ? "#c7ccd6" : "#ffffff");
    }

    /* ---- the value, on the chest ---- */
    if (!back) {
      var chestY = look.her ? 63.5 : 65;
      if (BADGE[card.v]) {
        var use = document.createElementNS(SVGNS, "use");
        use.setAttribute("href", "#" + BADGE[card.v]);
        use.setAttribute("x", "23.5"); use.setAttribute("y", String(chestY - 14.5));
        use.setAttribute("width", "17"); use.setAttribute("height", "17");
        use.style.color = card.c === "yellow" ? "#3f2b00" : "#ffffff";
        body[1].appendChild(use);
      } else {
        var text = CHEST[card.v] || card.v;
        var value = svgEl("text", { x: "32", y: String(chestY), "text-anchor": "middle",
                                    "font-family": "inherit", "font-weight": "800",
                                    "font-size": text.length > 1 ? "13.5" : "16.5",
                                    fill: card.c === "yellow" ? "#3f2b00" : "#ffffff",
                                    "class": "val" });
        if (wild) {
          /* Four colours behind it, one of them yellow: a dark edge keeps it whole on all four. */
          value.setAttribute("stroke", LINE);
          value.setAttribute("stroke-width", "2.6");
          value.setAttribute("paint-order", "stroke");
          value.setAttribute("stroke-linejoin", "round");
        }
        value.textContent = text;
        body[1].appendChild(value);
      }
    }

    /* ---- arms ----
       Each one a stroke for the sleeve, a thinner one for the forearm and a round hand,
       and each drawn three times: the white sticker edge, the dark line, the colour.
       Both arms are named groups that turn about the shoulder, so a gesture is one
       rotation in the stylesheet — nothing is redrawn, and the browser can run it on the
       compositor. The right arm is kept for the one thing it has to say: that this person
       can go now. The left one is where the idling happens. */
    var UPPER = 9.5, FORE = 8.6;
    [-1, 1].forEach(function (x, i) {
      if (portrait) { return; }
      var angles = look.arms[i];
      var sx = x === 1 ? SHOULDER.r : SHOULDER.l, sy = SHOULDER.y;
      var a = angles[0] * Math.PI / 180;
      var ex = sx + x * Math.sin(a) * UPPER, ey = sy + Math.cos(a) * UPPER;
      var b = (angles[0] + angles[1]) * Math.PI / 180;
      var hx = ex + x * Math.sin(b) * FORE, hy = ey + Math.cos(b) * FORE;
      var arm = pair(x === 1 ? (MEANS[card.v] ? "armR busy" : "armR") : "armL");
      var seg = function (x1, y1, x2, y2, width, colour) {
        var d = "M" + x1.toFixed(1) + "," + y1.toFixed(1)
              + " L" + x2.toFixed(1) + "," + y2.toFixed(1);
        arm[0].appendChild(svgEl("path", { d: d, fill: "none", stroke: STICKER,
                                           "stroke-width": width + 6,
                                           "stroke-linecap": "round" }));
        arm[1].appendChild(svgEl("path", { d: d, fill: "none", stroke: LINE,
                                           "stroke-width": width + 3,
                                           "stroke-linecap": "round" }));
        arm[1].appendChild(svgEl("path", { d: d, fill: "none", stroke: colour,
                                           "stroke-width": width, "stroke-linecap": "round" }));
      };
      seg(ex, ey, hx, hy, 4.4, x === 1 ? skinShade : skin);
      seg(sx, sy, ex, ey, 6.6, x === 1 ? shade : kit);
      both(arm, "circle", { cx: hx.toFixed(1), cy: hy.toFixed(1), r: "3.5" },
           x === 1 ? skinShade : skin);
    });

    /* ---- the head ----
       Hung off two groups: the outer is free for an animation to turn, the inner holds
       the lean this particular person stands with. One transform each. */
    var head = pair("head", tilt);
    var cx = 32, cy = 27, r = 17;
    if (back) {
      both(head, "circle", { cx: cx, cy: cy, r: r }, look.hair);
      if (look.her && longHair) {           // from behind, her hair falls down her back
        both(head, "path", { d: look.style === "bob" ? "M15.4,28 Q15,44 19,49 L45,49 Q49,44 48.6,28 Z"
                                                     : "M15.4,28 Q14.6,50 19,58 L45,58 Q49.4,50 48.6,28 Z" },
             look.hair);
      }
      if (look.style === "bun") {
        both(head, "circle", { cx: "32", cy: "8.5", r: "6" }, look.hair);
      }
      shape(head[1], "path", { d: "M20,22 Q32,13 44,22", fill: "none" }, "none",
            "rgba(255,255,255,.16)");
      return svg;
    }
    if (look.style === "bun") {
      both(head, "circle", { cx: "32", cy: "8.6", r: "6.2" }, look.hair);
    }
    if (look.style === "curls") {
      [[20.5, 15.5, 5.2], [27, 10.4, 5.6], [37, 10.4, 5.6], [43.5, 15.5, 5.2]].forEach(
        function (c) { both(head, "circle", { cx: c[0], cy: c[1], r: c[2] }, look.hair); });
    }
    [[15.4, skin], [48.6, skinShade]].forEach(function (e) {       // ears
      both(head, "ellipse", { cx: e[0], cy: "29.5", rx: "3.3", ry: "3.9" }, e[1]);
    });
    both(head, "circle", { cx: cx, cy: cy, r: r }, skin);
    shape(head[1], "path", { d: "M37,11.6 Q49,16 49,27 Q49,39 37.6,43.4 Q45.4,36 45.4,27 "
                                + "Q45.4,18 37,11.6 Z" }, skinShade, false);

    /* hair over the top of the head */
    var CAPS = {
      band:  "M15.2,27.6 C14,13.4 22.2,9 32,9 C41.8,9 50,13.4 48.8,27.6 C47,21 42.6,18.4 "
             + "37,18.6 C32,20.4 25.2,20.2 21.6,18.8 C18,20.4 15.8,23.6 15.2,27.6 Z",
      short: "M15.2,27 C14.4,13 22.4,9.2 32,9.2 C41.6,9.2 49.6,13 48.8,27 C47.4,20.6 43.6,17.6 "
             + "38.4,17.6 Q32,21.2 24.6,17.8 C19.6,18.6 16.4,22 15.2,27 Z",
      curls: "M15.4,27 C14.6,13.6 22.4,10 32,10 C41.6,10 49.4,13.6 48.6,27 C47,20.4 43,18 "
             + "38,18.6 Q32,20.8 26,18.6 C21,18 17,20.4 15.4,27 Z",
      long:  "M14.6,30 C13.4,13 22,8.4 32,8.4 C42,8.4 50.6,13 49.4,30 C48,22.4 45.2,19.4 "
             + "41.2,18.6 C38,22.6 30.4,23 26.8,19.2 C21.4,20 17,23.4 14.6,30 Z",
      bob:   "M14.6,32 C13.4,13 22,8.4 32,8.4 C42,8.4 50.6,13 49.4,32 C48.4,24 45,19.8 "
             + "40.6,19 Q32,24.2 23.6,19.2 C19,20.2 15.6,24.4 14.6,32 Z",
      bun:   "M15,28.4 C14,13.4 22.2,9 32,9 C41.8,9 50,13.4 49,28.4 C47.4,21.6 43.8,18.8 "
             + "38.4,18.6 Q32,21.4 25.6,18.6 C20.2,18.8 16.6,21.6 15,28.4 Z",
      tail:  "M15,28.4 C14,13.4 22.2,9 32,9 C41.8,9 50,13.4 49,28.4 C47.4,21.6 43.8,18.8 "
             + "38.4,18.6 Q32,21.4 25.6,18.6 C20.2,18.8 16.6,21.6 15,28.4 Z"
    };
    shape(head[1], "path", { d: CAPS[look.style] || CAPS.short }, look.hair);
    cut(head[0], "path", { d: CAPS[look.style] || CAPS.short });
    shape(head[1], "path", { d: "M23,12.6 Q28,10.4 33,10.8", fill: "none" }, "none",
          "rgba(255,255,255,.22)").setAttribute("stroke-width", "1.6");

    /* his headband, her bow — the kit on the head */
    if (!look.her && look.style !== "curls") {
      shape(head[1], "path", { d: "M15.6,21.6 Q32,12.4 48.4,21.6 L48.9,26.4 Q32,17.6 15.1,26.4 Z" },
            wild ? KIT.b : kit);
      shape(head[1], "path", { d: "M15.5,23 Q32,14 48.5,23", fill: "none" }, "none",
            "rgba(255,255,255,.55)").setAttribute("stroke-width", "1");
    } else if (look.her) {
      var bow = wild ? KIT.g : kit;
      shape(head[1], "path", { d: "M41,13.2 L35.6,8.4 Q34.4,13.6 37.6,16.4 Z" }, bow);
      shape(head[1], "path", { d: "M41,13.2 L47.6,10.4 Q48,15.6 43.6,17.2 Z" }, bow);
      shape(head[1], "circle", { cx: "41", cy: "13.6", r: "2.3" }, bow);
    }

    /* the face: two eyes that blink, a mouth, a little colour in the cheeks */
    var gaze = card.v === "reverse" ? 1.4 : 0;
    var eyes = svgEl("g", { "class": "eyes" });
    [25.8, 38.2].forEach(function (x) {
      eyes.appendChild(svgEl("ellipse", { cx: x + gaze, cy: "30", rx: "2.1", ry: "2.7",
                                          fill: "#241812" }));
      eyes.appendChild(svgEl("circle", { cx: x + gaze + 0.7, cy: "29", r: "0.75",
                                         fill: "#ffffff" }));
    });
    head[1].appendChild(eyes);
    var lift = card.v === "skip" ? -1.2 : look.brow === 1 ? -0.6 : 0;
    [25.8, 38.2].forEach(function (x, i) {
      head[1].appendChild(svgEl("path", {
        d: "M" + (x - 2.6) + "," + (25.2 + lift + (i ? 0.3 : 0)) + " Q" + x + ","
           + (23.8 + lift) + " " + (x + 2.6) + "," + (25.2 + lift + (i ? 0 : 0.3)),
        fill: "none", stroke: look.hair, "stroke-width": "1.3", "stroke-linecap": "round" }));
    });
    [21.8, 42.2].forEach(function (x) {
      head[1].appendChild(svgEl("ellipse", { cx: x, cy: "35", rx: "2.8", ry: "1.6",
                                             fill: "#ff7d7d", opacity: ".38" }));
    });
    head[1].appendChild(svgEl("path", {
      d: card.v === "skip" ? "M29,37.4 Q32,35.6 35,37.4"
        : look.grin === 1 ? "M28.4,35 Q32,40 35.6,35 Z"
        : look.grin === 2 ? "M29.4,35.6 Q32,37.8 34.6,35.6"
        : "M28.6,35.2 Q32,38.8 35.4,35.2",
      fill: look.grin === 1 && card.v !== "skip" ? "#9b3b3b" : "none",
      stroke: "#7a2f2f", "stroke-width": "1.3", "stroke-linecap": "round",
      "stroke-linejoin": "round", "class": "mouth" }));
    /* A second mouth, open, for a yawn, a laugh or somebody talking. Hidden until one of
       those shows it; the stylesheet swaps the two. */
    head[1].appendChild(svgEl("ellipse", { cx: "32", cy: "36.6", rx: "2.4", ry: "2.7",
                                           fill: "#7a2f2f", opacity: "0", "class": "gape" }));

    /* Who they are, as well as what they look like. */
    var nature = natureOf(look.n, spec.seed);
    svg.setAttribute("data-nature", nature);
    svg.style.setProperty("--pace", String(NATURES[nature].pace));
    if (portrait) { svg.setAttribute("data-portrait", "1"); }
    wake();
    return svg;
  }

  /* Head and shoulders, for a seat or a name plate. The same person as the one standing
     on the board for that player, cropped. */
  function face(spec) {
    var copy = {};
    Object.keys(spec || {}).forEach(function (k) { copy[k] = spec[k]; });
    copy.portrait = true;
    copy.label = null;
    return figure(copy);
  }

  /* ============================================================
     WHO THEY ARE

     Everybody has a nature, and it shows in what they do while nothing is happening —
     the way people at a real table are not a row of the same idle on a loop. The sleepy
     one yawns and nods off and jolts awake; the fidgety one taps a foot and scratches
     their head and cannot stand still; the shy one peeks and looks at their shoes; the
     chatty one talks to nobody in particular and laughs at it.

     Each nature is three things: a PACE (how fast their ordinary idle runs — sleepy is
     slow, fidgety is quick), a GAP (how long they go between doing something), and the
     HABITS they choose from. A habit is one class on the figure for as long as it lasts;
     everything it moves is in the stylesheet, as transforms on the parts the drawing
     already names (head, arms, eyes, body, mouth).

     WHEN is the part that makes it look like a crowd rather than a sprite sheet: nobody
     is on a timer of their own. One clock for the whole page looks round every half
     second, and anybody whose moment has come does something — and never more than three
     at once, so the table is a few people doing things rather than all of them at it.

     Nobody acts while it would get in the way of the game: not someone with a hand up
     asking to be played or moved, not your hand while it is your turn to choose from it,
     not somebody walking, not the couple holding hands. And none of it at all for anybody
     who has asked their phone for less motion.
     ============================================================ */
  var NATURES = {
    sunny:   { pace: 0.85, gap: [3.5, 7],  habits: ["wave", "hop", "dance", "sing", "wave"] },
    sleepy:  { pace: 1.45, gap: [5, 10],   habits: ["yawn", "doze", "stretch", "yawn"] },
    fidgety: { pace: 0.7,  gap: [2.5, 5],  habits: ["tap", "look", "scratch", "shift", "tap"] },
    shy:     { pace: 1.15, gap: [6, 11],   habits: ["peek", "down", "peek", "smallwave"] },
    proud:   { pace: 1.0,  gap: [5, 9],    habits: ["hips", "chin", "flex", "chin"] },
    curious: { pace: 0.95, gap: [3.5, 7],  habits: ["look", "wonder", "lean", "look"] },
    chatty:  { pace: 0.9,  gap: [3, 6.5],  habits: ["talk", "laugh", "talk", "smallwave"] },
    calm:    { pace: 1.3,  gap: [7, 13],   habits: ["breathe", "watch", "nod", "stretch"] }
  };
  var NATURE_LIST = Object.keys(NATURES);

  /* How long each habit takes, and the little sign over their head that goes with some. */
  var HABIT_MS = { wave: 1700, smallwave: 1300, hop: 900, dance: 2200, sing: 2400,
                   yawn: 2300, doze: 3400, stretch: 1900, tap: 1700, look: 2500,
                   scratch: 1900, shift: 1500, peek: 1900, down: 2300, hips: 2300,
                   chin: 2000, flex: 1600, wonder: 2300, lean: 1900, talk: 2400,
                   laugh: 1700, breathe: 3000, watch: 2100, nod: 1400,
                   cheer: 1500, shock: 1200, sad: 2000 };
  var SIGN = { sing: "\u266A", doze: "z", wonder: "?", talk: "\u2026", laugh: "ha",
               cheer: "!", shock: "!", sad: "\u2026", flex: "\u2605" };
  /* A face in a name plate is a head and nothing else, so it only has the habits a head
     can have. */
  var HEAD_ONLY = { sing: 1, yawn: 1, doze: 1, look: 1, peek: 1, down: 1, chin: 1,
                    wonder: 1, talk: 1, laugh: 1, breathe: 1, nod: 1, cheer: 1, shock: 1,
                    sad: 1 };

  /* The same person is always the same nature. Four people with consecutive seeds — the
     four pieces one Ludo player moves — always get four different ones. */
  function natureOf(n, seed) {
    var k = seed === undefined || seed === null ? ((n * 7) ^ (n >> 3)) : n + seed * 3;
    return NATURE_LIST[((k % 8) + 8) % 8];
  }

  var calm = !!(window.matchMedia
                && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  var nextAt = typeof WeakMap === "function" ? new WeakMap() : null;
  var acting = 0, MOST_AT_ONCE = 3, clock = null;

  function wake() {
    if (clock || calm || !nextAt) { return; }
    clock = setInterval(look, 500);
  }

  function between(gap) { return (gap[0] + Math.random() * (gap[1] - gap[0])) * 1000; }

  /* Whether this person is busy being part of the game right now. */
  function engaged(svg) {
    var who = svg.parentNode;
    if (!who || !who.classList) { return true; }
    var c = who.classList;
    if (c.contains("on") || c.contains("pick") || c.contains("turn") || c.contains("leaving")
        || c.contains("joining") || c.contains("arriving")) { return true; }
    if (who.dataset && who.dataset.courting) { return true; }
    if (svg.closest && (svg.closest(".queue") || svg.closest(".line.mine"))) { return true; }
    return false;
  }

  function look() {
    if (document.hidden) { return; }
    var now = Date.now();
    var all = document.querySelectorAll("svg[data-nature]");
    for (var i = 0; i < all.length; i += 1) {
      var svg = all[i];
      if (svg.getAttribute("data-acting")) { continue; }
      var nature = NATURES[svg.getAttribute("data-nature")] || NATURES.calm;
      var due = nextAt.get(svg);
      if (!due) {
        /* First sight of them: somewhere inside their usual gap, so a hand dealt all at
           once does not all start at the same moment. */
        nextAt.set(svg, now + Math.random() * nature.gap[1] * 1000);
        continue;
      }
      if (now < due) { continue; }
      if (acting >= MOST_AT_ONCE || engaged(svg) || !svg.getClientRects().length) {
        nextAt.set(svg, now + 700 + Math.random() * 1500);
        continue;
      }
      var habits = nature.habits;
      if (svg.getAttribute("data-portrait")) {
        habits = habits.filter(function (h) { return HEAD_ONLY[h]; });
        if (!habits.length) { habits = ["look", "nod"]; }
      }
      act(svg, habits[Math.floor(Math.random() * habits.length)], false);
    }
  }

  function act(svg, habit, urgent) {
    var was = svg.getAttribute("data-acting");
    if (was) {
      if (!urgent) { return; }
      stop(svg);
    }
    var nature = NATURES[svg.getAttribute("data-nature")] || NATURES.calm;
    /* Something the game made happen does not count against the three at once. */
    var counts = !urgent;
    if (counts) { acting += 1; }
    svg.setAttribute("data-acting", habit);
    svg.classList.add("act-" + habit);
    var sign = null, holder = svg.parentNode;
    if (SIGN[habit] && holder && holder.appendChild) {
      sign = document.createElement("span");
      sign.className = "emote emote-" + habit;
      sign.textContent = SIGN[habit];
      sign.style.setProperty("--for", HABIT_MS[habit] + "ms");
      holder.appendChild(sign);
    }
    var ends = setTimeout(function () { stop(svg); }, HABIT_MS[habit] || 1500);
    svg._habit = { habit: habit, sign: sign, ends: ends, counts: counts };
    nextAt.set(svg, Date.now() + (HABIT_MS[habit] || 1500) + between(nature.gap));
  }

  function stop(svg) {
    var h = svg._habit;
    if (!h) { return; }
    clearTimeout(h.ends);
    svg.classList.remove("act-" + h.habit);
    svg.removeAttribute("data-acting");
    if (h.sign && h.sign.parentNode) { h.sign.parentNode.removeChild(h.sign); }
    svg._habit = null;
    if (h.counts) { acting = Math.max(0, acting - 1); }
  }

  /* The game telling somebody something happened to them: a cheer up a ladder or on
     getting home, a start when a snake gets them or they are sent back, a sigh. It
     interrupts whatever they were doing, and does not count against the three. */
  function react(node, how) {
    if (calm || !node || !HABIT_MS[how]) { return; }
    var svg = node.tagName && node.tagName.toLowerCase() === "svg" ? node
      : node.querySelector && node.querySelector("svg[data-nature]");
    if (svg) { act(svg, how, true); }
  }

  window.GamesPeople = {
    figure: figure, face: face, looksOf: looksOf, KIT: KIT, KEY: KEY, SHADE: SHADE,
    react: react, natureOf: natureOf, NATURES: NATURES,
    VIEW: VIEW, SHOULDER: SHOULDER, NECK: NECK,
    /* height over width, and how far down the drawing the feet touch the ground */
    RATIO: VIEW.h / VIEW.w, FOOT: VIEW.foot / VIEW.h
  };
})();
