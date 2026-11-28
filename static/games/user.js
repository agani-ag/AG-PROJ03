/* Games — the table, and the theme switch. Built from docs/mockup/games-uno-mockup.html.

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

  var table = document.getElementById("table");
  if (!table) { return; }

  var POLL = table.dataset.poll, MOVE = table.dataset.move;
  var CARDS = JSON.parse(table.dataset.cards);
  var state = JSON.parse(table.dataset.boot);
  var etag = null, busy = false, clockTimer = null;

  var SHORT = { red: "c-r", yellow: "c-y", green: "c-g", blue: "c-b" };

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

  /* ============================================================
     ONE OF THE DECK

     There are no cards. Each of the hundred and eight is a person in a coloured kit with
     their value across their chest, and the value is the content — the colour only agrees
     with it, which matters because red and green are two of the four.

     DRAWN FLAT. Two tones a garment: the colour, and one darker for the side away from
     the light. No gradients, no specular dots, no rim light — those were the cues that
     made the earlier version read as moulded plastic, and this is meant to read as a
     drawing of somebody.

     THE PROPORTIONS ARE A COMPROMISE AND IT IS A DELIBERATE ONE. A real adult is seven to
     eight heads tall. At the size a hand of seven is drawn on a phone that leaves a head
     about twenty pixels across, an eye about two, and a torso too short to carry a number
     anybody could read. This is four and a half heads: short enough that the face still
     has features and the chest still carries a value, long enough to have shoulders, a
     waist, knees and shoes rather than being a blob with a head on it.
     ============================================================ */
  var SVGNS = "http://www.w3.org/2000/svg";
  function svgEl(tag, attrs) {
    var node = document.createElementNS(SVGNS, tag);
    Object.keys(attrs).forEach(function (k) { node.setAttribute(k, attrs[k]); });
    return node;
  }

  var KEY = { red: "r", yellow: "y", green: "g", blue: "b" };
  /* Measured against the ink that goes on them, not chosen by eye — see ItCanBeReadTests. */
  var KIT = { r: "#cf1b33", y: "#efa900", g: "#15874c", b: "#1560bd", n: "#9aa2b1" };
  var SHADE = { r: "#a3142a", y: "#bd8700", g: "#0f6639", b: "#10488f", n: "#78808d" };
  var CHEST = { draw2: "+2", draw4: "+4", wild: "W" };
  var BADGE = { skip: "g-skip", reverse: "g-rev" };

  /* Everybody in the deck is somebody, and the same somebody every time: the look comes
     from the colour and the value, so the red 7 you sent out last round is the red 7 that
     comes back this one. */
  var SKIN = ["#f6d5b8", "#eec29c", "#e0b088", "#c98e62", "#a76c45", "#7d4f31"];
  var SKIN_SHADE = ["#e4bd9c", "#dcad84", "#c99872", "#b07a50", "#8e5838", "#653e26"];
  var HAIR = ["#2a1d14", "#120f0d", "#4a2c18", "#6b4a26", "#8a6a3f", "#565656"];
  /* Two of the four colours are men and two are women — red and blue, yellow and green.
     It is only the hair and the shoulders: everything else about a figure is the same
     drawing, because the thing that has to be read is the number. A wild wears all four
     colours, so it takes whichever the seed gives it. */
  var WOMAN = { y: true, g: true };
  var HER = ["long", "bun", "tail", "curls", "long", "tail"];
  var HIM = ["crop", "short", "crop", "curls", "short", "crop"];

  /* ---------- what each of them is doing ----------
     An arm is two segments and two angles: how far the upper arm swings out from hanging
     straight down, and how much the forearm bends on from there. Everything below is
     those four numbers.

     ONE RULE GOVERNS THE WHOLE SET, and it is the same rule the colours answer to: the
     value is on the chest, so NOTHING MAY CROSS THE CHEST. That rules out the folded
     arms, the hand on the heart and the scratched chin, which are the first three poses
     anybody reaches for. What is left has to work at the sides, below the waist, or above
     the head — and it turns out that is plenty.

     The five that mean something are not decoration. A skip has its palm up because it is
     telling you to stop; a draw four has both up because it is pleased with itself; a
     reverse is looking back over its shoulder and pointing the way it came. Somebody who
     cannot read the glyph can still read the posture, which is one more signal that is
     not colour. */
  var GESTURE = {
    rest:    [[9, 6], [12, 4]],
    easy:    [[7, 10], [19, -16]],
    hip:     [[34, -72], [11, 6]],
    pocket:  [[13, -28], [10, 8]],
    behind:  [[-13, -11], [-11, -13]],
    clasp:   [[22, -40], [22, -40]],
    close:   [[6, 4], [6, 4]],
    /* The two waiting. Their inner arms come in rather than hanging, so the hands meet
       between them. The rule about never crossing the chest does not apply to these two:
       they have their backs turned and there is no value on them to cover. */
    holdHer: [[-5, -7], [10, 6]],
    holdHim: [[10, 6], [-6, -8]],
    lean:    [[8, 6], [26, -34]],
    wave:    [[150, 14], [11, 6]],
    hail:    [[150, 14], [150, 14]],
    two:     [[142, -20], [11, 6]],
    show:    [[26, 20], [26, 20]]
  };
  /* They stand shoulder to shoulder and overlapping, so ANY gesture that reaches sideways
     reaches into the next person. The whole idle set stays inside its own silhouette:
     down, tucked, on the hip, behind the back. The only direction with room is up, which
     is why the ones that mean something all go there. */
  var IDLE = ["rest", "easy", "hip", "pocket", "behind", "clasp", "lean", "rest"];
  var MEANS = { skip: "wave", draw4: "hail", draw2: "two", wild: "show",
                reverse: "easy" };

  function gestureFor(card, n) {
    return GESTURE[MEANS[card.v] || IDLE[n % IDLE.length]] || GESTURE.rest;
  }

  function looksOf(card) {
    var v = String(card.v);
    var n = (card.c || "w").charCodeAt(0) * 37 + v.charCodeAt(0) * 17 + v.length * 7;
    var her = card.c ? !!WOMAN[KEY[card.c]] : (n >> 7) % 2 === 0;
    return { skin: n % 6, hair: HAIR[(n >> 2) % 6], her: her,
             style: (her ? HER : HIM)[(n >> 1) % 6],
             grin: n % 3, brow: (n >> 3) % 3,
             arms: gestureFor(card, n >> 4),
             tilt: ((n >> 5) % 5 - 2) * 2.2,
             stand: ((n >> 6) % 3 - 1) * 1.1 };
  }

  function figure(index, back, her) {
    var card = index === null ? { c: null, v: "wild" } : CARDS[index];
    var look = looksOf(card);
    if (her !== undefined) {
      /* The pair still waiting are not a wild card, and should not be standing like one
         with both arms out. They stand quietly, close together. */
      look.her = her;
      look.style = her ? "long" : "crop";
      look.arms = GESTURE[her ? "holdHer" : "holdHim"];
      look.tilt = her ? 5 : -4;
    }
    var wild = !card.c;
    var key = back ? "n" : wild ? "r" : KEY[card.c];
    var kit = KIT[key], shade = SHADE[key];
    var skin = back ? look.hair : SKIN[look.skin];
    var skinShade = back ? look.hair : SKIN_SHADE[look.skin];
    var g = svgEl("svg", { viewBox: "0 0 64 118" });
    if (!back && index !== null) {
      g.setAttribute("aria-label", name(index));
      g.setAttribute("role", "img");
    }
    var clipId = "cut" + (clipCount += 1);
    var body = svgEl("g", { "class": "body" });

    /* what they are standing on */
    g.appendChild(svgEl("ellipse", { cx: "32", cy: "113", rx: "17", ry: "3.4",
                                     fill: "rgba(17,22,31,.14)", "class": "shadow" }));
    g.appendChild(body);

    function part(d, fill) { body.appendChild(svgEl("path", { d: d, fill: fill })); }

    /* legs and shoes — the trousers are the kit's darker tone, so the whole figure still
       reads as its colour from across a table */
    /* His legs are trousers in the kit's darker tone, so the whole figure still reads as
       its colour from across a table. Hers come out from under a hem, so they are legs. */
    if (look.her) {
      part("M26.4,70 L26,98 Q26,101 28,101 L30.6,101 Q32.2,101 32.2,98 L32,70 Z", skin);
      part("M32.6,70 L32.8,98 Q32.8,101 34.6,101 L37.2,101 Q38.8,101 38.8,98 L38.2,70 Z",
           skinShade);
    } else {
      part("M24.6,66 L24.2,98 Q24.2,101 26.4,101 L29.4,101 Q31.2,101 31.2,98 L31.6,66 Z", shade);
      part("M32.4,66 L32.8,98 Q32.8,101 34.8,101 L37.8,101 Q39.8,101 39.8,98 L39.4,66 Z", shade);
      part("M32.8,98 L32.8,101 Q32.8,101 34.8,101 L37.8,101 Q39.8,101 39.8,98 Z",
           "rgba(0,0,0,.14)");
    }
    [["23.8", "29"], ["32.4", "37.6"]].forEach(function (x) {
      body.appendChild(svgEl("path", {
        d: "M" + x[0] + ",99 L" + x[1] + ",99 Q" + (+x[1] + 3) + ",99 " + (+x[1] + 3)
           + ",104 Q" + (+x[1] + 3) + ",107 " + (+x[1]) + ",107 L" + x[0] + ",107 Q"
           + (+x[0] - 1) + ",107 " + (+x[0] - 1) + ",104 Z",
        fill: "#2f3542" }));
    });

    /* the shirt */
    /* Narrower than it was. Arms hang BESIDE a body; at thirty units wide the torso
       filled the whole frame and the arms had nowhere to be but on top of it, where they
       read as stripes on the shirt rather than as limbs. */
    /* A dress on her, a shirt on him. The dress is fitted to the waist and then flares,
       which is the whole shape in two numbers — and the bodice above the waist is left
       alone, because that is where the value goes and nothing may crowd it. */
    var shirt = look.her
      ? "M32,29 C36.6,29 40,31 41.2,35 L42.2,52 L46.6,72 Q47,76 42.6,76 L21.4,76 "
        + "Q17,76 17.4,72 L21.8,52 L22.8,35 C24,31 27.4,29 32,29 Z"
      : "M32,29 C37.8,29 41.8,31 43.2,35 L44.8,60 Q44.8,68 39.2,68 L24.8,68 "
        + "Q19.2,68 19.2,60 L20.8,35 C22.2,31 26.2,29 32,29 Z";
    if (wild && !back) {
      var clip = svgEl("clipPath", { id: clipId });
      clip.appendChild(svgEl("path", { d: shirt }));
      g.appendChild(clip);
      var quarters = svgEl("g", { "clip-path": "url(#" + clipId + ")" });
      [["r", 18, 27], ["y", 32, 27], ["g", 18, 48], ["b", 32, 48]].forEach(function (q) {
        quarters.appendChild(svgEl("rect", { x: q[1], y: q[2], width: "14", height: "21",
                                             fill: KIT[q[0]] }));
      });
      body.appendChild(quarters);
    } else {
      part(shirt, kit);
      /* the side away from the light — two tones is what makes a flat drawing have form */
      part(look.her
        ? "M37,29.4 C39.4,30.2 40.4,32 41.2,35 L42.2,52 L46.6,72 Q47,76 42.6,76 L34,76 Z"
        : "M37,29.4 C40,30.2 41.8,32 42.8,35 L44.4,60 Q44.4,68 39,68 L34,68 Z", shade);
    }
    part("M26,29.5 Q32,36 38,29.5 L36.5,29 Q32,33.5 27.5,29 Z", "rgba(0,0,0,.2)");
    if (look.her) {       /* the waist, which is what makes the rest of it a skirt */
      part("M21.8,51 L42.2,51 L42.6,54.6 L21.4,54.6 Z", "rgba(0,0,0,.17)");
    }

    /* Arms, drawn ON TOP of the shirt and as strokes rather than as outlines. They were
       four-sided slivers tucked behind the body before, which is why one of them vanished
       under the shirt and the other left a hand sitting on its own by the hip. A thick
       round-capped stroke IS a limb: one for the sleeve, a thinner one for the forearm,
       and a circle for the hand.

       Each one is drawn twice — a wider stroke in the darker tone, then the colour on top.
       That dark edge is the only thing separating a red sleeve from a red shirt: without
       it the arms were exactly where they should be and completely invisible, because
       adjacent shapes of one colour in a flat drawing are one shape. */
    var UPPER = 13.4, FORE = 12.6;
    [-1, 1].forEach(function (x, i) {
      var shaded = x === 1;
      var angles = look.arms[i];
      var sx = 32 + x * 10.4, sy = 33.5;                    // the shoulder
      var a = angles[0] * Math.PI / 180;
      var ex = sx + x * Math.sin(a) * UPPER, ey = sy + Math.cos(a) * UPPER;
      var b = (angles[0] + angles[1]) * Math.PI / 180;
      var hx = ex + x * Math.sin(b) * FORE, hy = ey + Math.cos(b) * FORE;
      /* The right arm of anybody with no gesture of their own is tagged, so the
         stylesheet can raise it when they are playable. It is a rotation on one group:
         no redraw, nothing recomputed, and the browser can do it on the compositor. */
      /* Both arms are named. The left one is where the idling happens; the right is
         kept for the one thing it has to say — that you can send this one out — so the
         two never fight over the same transform. */
      var arm = svgEl("g", { "class": x === 1
        ? (MEANS[card.v] ? "armR busy" : "armR") : "armL" });
      var limb = function (x1, y1, x2, y2, width, colour, edge) {
        var d = "M" + x1.toFixed(1) + "," + y1.toFixed(1)
              + " L" + x2.toFixed(1) + "," + y2.toFixed(1);
        arm.appendChild(svgEl("path", { d: d, fill: "none", stroke: edge,
                                        "stroke-width": width + 1.8,
                                        "stroke-linecap": "round" }));
        arm.appendChild(svgEl("path", { d: d, fill: "none", stroke: colour,
                                        "stroke-width": width, "stroke-linecap": "round" }));
      };
      limb(sx, sy, ex, ey, 6.6, shaded ? shade : kit,
           shaded ? "rgba(0,0,0,.34)" : shade);
      limb(ex, ey, hx, hy, 5, shaded ? skinShade : skin, skinShade);
      arm.appendChild(svgEl("circle", { cx: hx.toFixed(1), cy: (hy + 2.6).toFixed(1),
                                        r: "4.2", fill: skinShade }));
      arm.appendChild(svgEl("circle", { cx: hx.toFixed(1), cy: (hy + 2.6).toFixed(1),
                                        r: "3.4", fill: shaded ? skinShade : skin }));
      body.appendChild(arm);
    });

    if (!back) {                                            // the value
      if (BADGE[card.v]) {
        var use = document.createElementNS(SVGNS, "use");
        use.setAttribute("href", "#" + BADGE[card.v]);
        use.setAttribute("x", "21"); use.setAttribute("y", look.her ? "31" : "40");
        use.setAttribute("width", "22"); use.setAttribute("height", "22");
        use.style.color = card.c === "yellow" ? "#3f2b00" : "#ffffff";
        body.appendChild(use);
      } else {
        var text = CHEST[card.v] || card.v;
        var value = svgEl("text", { x: "32", y: look.her ? "49" : "59",
                                    "text-anchor": "middle",
                                    "font-family": "inherit", "font-weight": "800",
                                    "font-size": text.length > 1 ? "19" : "23",
                                    fill: card.c === "yellow" ? "#3f2b00" : "#ffffff" });
        value.textContent = text;
        body.appendChild(value);
      }
    }

    /* neck, then the head over it — everything above the collar hangs off one group so
       it can lean, which is most of what makes two of them look like different people
       standing in the same place. */
    part("M28.5,23 L35.5,23 L35.5,31 Q32,33 28.5,31 Z", skin);
    part("M28.5,23 L35.5,23 L35.5,27 Q32,29.5 28.5,27 Z", "rgba(0,0,0,.17)");
    /* The head hangs off two groups, not one: the outer is free for an animation to
       turn, the inner holds the lean this particular person stands with. One transform
       each, so neither has to know about the other. */
    var neck = svgEl("g", { "class": "head" });
    var head = svgEl("g", { transform: "rotate(" + look.tilt.toFixed(1) + " 32 28)" });
    neck.appendChild(head);
    body.appendChild(neck);
    /* From here down, `body` IS the head group: everything still to be drawn belongs to
       the head, and redirecting the one name is less error-prone than remembering to use
       the other one at twelve separate call sites. The group is already in the DOM, so
       nothing already drawn moves. */
    body = head;

    if (look.style === "long" || look.style === "tail") {
      body.appendChild(svgEl("path", {
        d: "M20,16 Q18.5,34 21,44 L26,44 Q23.5,32 24,20 Z", fill: look.hair }));
      body.appendChild(svgEl("path", {
        d: "M44,16 Q45.5,34 43,44 L38,44 Q40.5,32 40,20 Z", fill: look.hair }));
    }
    [["20.4", "-1"], ["43.6", "1"]].forEach(function (e) {   // ears
      body.appendChild(svgEl("ellipse", { cx: e[0], cy: "18.5", rx: "2.3", ry: "3.2",
                                          fill: e[1] === "1" ? skinShade : skin }));
    });
    body.appendChild(svgEl("ellipse", { cx: "32", cy: "17", rx: "11.6", ry: "13",
                                        fill: skin, "class": "skin" }));
    part("M36,5 Q43.6,9 43.6,17 Q43.6,26.5 36,29.6 Q41,23 41,17 Q41,10 36,5 Z", skinShade);

    /* hair */
    var HAIRS = {
      crop:  "M32,3 C41,3 44.4,10 44,18 Q43,13 40,11.5 Q35,15 26,13 Q22,14.6 20.4,18.6 "
             + "C19.4,10 23,3 32,3 Z",
      short: "M32,4 C40,4 44,10 43.4,17 Q42,12.6 38.6,11.4 Q32,14 25,12.6 Q21.6,14 20.6,17.6 "
             + "C20,10.6 24,4 32,4 Z",
      long:  "M32,3 C41.4,3 45,10 44.2,19 Q43,13 39.6,11.4 Q33,15 25.6,13 Q21.4,14.6 19.8,19 "
             + "C19,10 22.6,3 32,3 Z",
      curls: "M32,2.4 C41.6,2.4 45,9.6 44.2,18.4 Q43.4,12 40,11 Q34,15.4 25.4,12.6 "
             + "Q21.4,14 19.8,18.4 C19,9.6 22.4,2.4 32,2.4 Z",
      tail:  "M32,3 C41,3 44.4,10 44,18 Q43,13 40,11.5 Q35,15 26,13 Q22,14.6 20.4,18.6 "
             + "C19.4,10 23,3 32,3 Z",
      bun:   "M32,4 C40.6,4 44,10.6 43.6,18 Q42.6,13 39.6,11.6 Q33,15 25.4,13 Q21.6,14.6 20.4,18 "
             + "C20,10.6 23.4,4 32,4 Z"
    };
    part(HAIRS[look.style] || HAIRS.crop, look.hair);
    if (look.style === "bun") {
      body.appendChild(svgEl("circle", { cx: "32", cy: "1.6", r: "5.4", fill: look.hair }));
    }
    if (look.style === "curls") {
      [[23, 6.4, 4.4], [32, 3.4, 5], [41, 6.4, 4.4]].forEach(function (c) {
        body.appendChild(svgEl("circle", { cx: c[0], cy: c[1], r: c[2], fill: look.hair }));
      });
    }
    if (look.style === "tail") {
      body.appendChild(svgEl("ellipse", { cx: "47", cy: "22", rx: "4.6", ry: "9",
                                          fill: look.hair,
                                          transform: "rotate(16 47 22)" }));
    }

    if (!back) {
      /* A reverse is glancing back over the shoulder, which is the joke and the clue. */
      var gaze = card.v === "reverse" ? 1.6 : 0;
      [26.6, 37.4].forEach(function (x, i) {
        body.appendChild(svgEl("ellipse", { cx: x, cy: "18.4", rx: "3.1", ry: "2.7",
                                            fill: "#ffffff" }));
        body.appendChild(svgEl("circle", { cx: x + gaze, cy: "18.6", r: "1.75",
                                           fill: "#3b2a1e" }));
        body.appendChild(svgEl("circle", { cx: x + gaze, cy: "18.6", r: "0.8",
                                           fill: "#140e09" }));
        /* the upper lid, which is most of what makes an eye an eye rather than a dot */
        body.appendChild(svgEl("path", {
          d: "M" + (x - 3.2) + ",17 Q" + x + "," + (card.v === "skip" ? 15.4 : 14.6) + " "
             + (x + 3.2) + ",17", fill: "none", stroke: "#3a2a1e",
          "stroke-width": "1.1", "stroke-linecap": "round" }));
        var lift = card.v === "skip" ? -1.4 : look.brow === 0 ? 0 : look.brow === 1 ? -0.9 : 0.7;
        body.appendChild(svgEl("path", {
          d: "M" + (x - 3.4) + "," + (12.4 + lift) + " Q" + x + "," + (10.6 + lift) + " "
             + (x + 3.4) + "," + (12.6 + lift),
          fill: "none", stroke: look.hair, "stroke-width": "1.5",
          "stroke-linecap": "round" }));
        if (i === 1) {
          body.appendChild(svgEl("path", {                   // nose
            d: "M31.4,20.4 Q30.4,23.4 32.4,23.8", fill: "none",
            stroke: skinShade, "stroke-width": "1.2", "stroke-linecap": "round" }));
        }
      });
      body.appendChild(svgEl("path", {
        d: card.v === "skip" ? "M29,27.2 Q32,25.6 35,27.2"
          : look.grin === 0 ? "M28.6,26 Q32,29.4 35.4,26"
          : look.grin === 1 ? "M28.2,25.6 Q32,30.4 35.8,25.6 Q32,27.6 28.2,25.6 Z"
          : "M29.2,26.4 Q32,28.6 34.8,26.4",
        fill: look.grin === 1 && card.v !== "skip" ? "#8d4a44" : "none",
        stroke: "#8d4a44", "stroke-width": "1.3", "stroke-linecap": "round" }));
    }
    return g;
  }

  var clipCount = 0;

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
    if (game.need_colour) { return [null, "Name a colour."]; }
    if (game.need_swap) { return [null, "Pick whose hand to take."]; }
    if (game.pending) { return [null, game.pending + " to draw, or answer it."]; }
    // Naming the card you just drew is most of what made drawing feel like a punishment:
    // something appeared somewhere in a fan of seven and you had to find it.
    if (game.drew !== null && game.playable.indexOf(game.drew) !== -1) {
      return [null, "You drew the " + name(game.drew) + " — play it, or keep it and pass."];
    }
    if (game.drew !== null) { return [null, "Nothing in that one — keep it and pass."]; }
    if (game.playable.length) { return [null, "Your turn."]; }
    // Nothing matches, so one is already on the way: the table draws for you rather than
    // asking you to tap to be told there was nothing to decide.
    return [null, "Nothing matches — calling one over for you."];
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
    var button = el("act");
    var mine = game.turn === state.you;
    button.className = "btn ghost";
    button.disabled = false;
    if (game.uno_open && game.uno_seat !== state.you) {
      var who = state.seats[game.uno_seat];
      button.className = "btn uno";
      button.textContent = "Caught " + (who ? who.name : "them") + "!";
      button.dataset.what = "catch";
      return;
    }
    if (mine && game.hand.length === 2) {
      button.className = "btn uno";
      button.textContent = "UNO!";
      button.dataset.what = "uno";
      return;
    }
    if (mine && game.drew !== null) {
      button.textContent = "Keep it and pass";
      button.dataset.what = "pass";
      return;
    }
    button.textContent = "Take one";
    button.dataset.what = "draw";
    button.disabled = !mine || game.need_colour || game.need_swap;
  }

  /* ---------- the clock ----------
     A width transition driven off the deadline the server already sends. One interval for the
     whole table, not one per render. */
  function clock(game) {
    var bar = el("clock");
    var fill = bar.firstElementChild;
    if (!game.turn_until) { bar.hidden = true; return; }
    bar.hidden = false;
    var ends = Date.parse(game.turn_until);
    var tick = function () {
      var left = Math.max(0, ends - Date.now()) / 1000;
      var share = Math.max(0, Math.min(1, left / (game.turn_seconds || 30)));
      fill.style.transform = "scaleX(" + share.toFixed(3) + ")";
      bar.classList.toggle("low", share < 0.18);
    };
    bar.classList.toggle("mine", game.turn === state.you);
    clearInterval(clockTimer);
    tick();
    clockTimer = setInterval(tick, 1000);
  }

  function seatRow(into, seat, index, game) {
    var row = make("div", "item");
    if (game) { row.appendChild(make("span", "rank", String(index + 1))); }
    var face = make("span", "av" + (seat.position === state.you ? "" : " dim"),
                    initials(seat.name));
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

    var opps = el("opps");
    clear(opps);
    state.seats.forEach(function (seat, index) {
      if (index === state.you) { return; }
      var chip = make("span", "opp" + (game.turn === index ? " turn" : ""));
      chip.appendChild(make("span", "av", initials(seat.name)));
      chip.appendChild(make("span", "nm", seat.name));
      if (game.counts[index] === 1) { chip.appendChild(make("span", "uno", "UNO")); }
      else { chip.appendChild(make("span", "ct", String(game.counts[index]))); }
      opps.appendChild(chip);
    });

    el("wash").className = "wash " + (SHORT[game.colour] || "c-w");
    el("colour-word").textContent = game.colour || "your choice";
    el("draw-count").textContent = game.draw_count + " waiting";
    el("draw-pile").disabled = !mine || game.drew !== null || game.need_colour || game.need_swap;

    renderTable(game, mine);

    say(game);
    action(game);
    clock(game);

    var wild = mine && game.need_colour, swap = mine && game.need_swap;
    el("colour-picker").hidden = !wild;
    el("swap-picker").hidden = !swap;
    el("scrim").hidden = !(wild || swap);
    if (wild) { el("colour-hint").textContent = mostOf(game.hand); }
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
        var far = 1 - q;                                  // 0 is the one at the front
        waiting.style.transform = "translate3d(" + (far * 19) + "px," + (-far * 3) + "px,"
          + (-far * 12) + "px) rotate(" + (far ? -2 : 2) + "deg)";
        waiting.style.zIndex = String(10 - far);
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
      /* The ones you can send out stand forward, and the line curves so its ends are
         turned towards you rather than edge on. */
      var span = want.length > 1 ? (i / (want.length - 1)) * 2 - 1 : 0;
      node.style.transform = "translateY(" + (can ? -9 : 0) + "px) rotateY("
        + (-span * 13).toFixed(1) + "deg)";
      /* Only move it if it is not already there. Taking an element out of the DOM and
         putting it back is a no-op in the markup but not in CSS: it restarts whatever it
         was in the middle of. */
      if (hand.children[i] !== node) { hand.insertBefore(node, hand.children[i] || null); }
    });

    fitLine();
    courting(want, mine);
    joinIn(arrived);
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
    var tall = w * 118 / 64;                      // the drawing's own proportions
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

  function mostOf(hand) {
    var counts = {};
    hand.forEach(function (i) { if (CARDS[i].c) { counts[CARDS[i].c] = (counts[CARDS[i].c] || 0) + 1; } });
    var best = null;
    Object.keys(counts).forEach(function (c) { if (!best || counts[c] > counts[best]) { best = c; } });
    return best ? "You hold " + counts[best] + " " + best + "." : "";
  }

  function rulesLine() {
    var on = [], o = state.options || {};
    if (o.stacking) { on.push("stacking +2 and +4"); }
    if (o.draw_until) { on.push("draw until you can play"); }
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
      });
  }

  el("draw-pile").addEventListener("click", function () {
    once(el("draw-pile"), "calling");
    send({ what: "draw" });
  });
  el("act").addEventListener("click", function () {
    send({ what: el("act").dataset.what || "draw" });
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
