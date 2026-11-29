/* Games — the people. Shared by every table in the module.

   Drawn once, here, so that the person standing in the middle of an UNO table and the one
   climbing a ladder on the board are the same people, drawn the same way, moving the same
   way. Each game describes who it wants — a colour, what is on their chest, what a screen
   reader should hear — and gets a person back. Nothing in this file knows what a card or a
   board is.

   Our own drawing, no library, no image at any size. The look of each person is worked out
   from what they are given, so the same description always comes back as the same person.
*/
(function () {
  "use strict";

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

  var KEY = { red: "r", yellow: "y", green: "g", blue: "b", purple: "p", orange: "o" };
  /* Measured against the ink that goes on them, not chosen by eye — see ItCanBeReadTests. */
  /* Purple and orange are only on a board, where six players need six colours. Chosen by
     measurement like the other four: white reads on both at better than 4.5 to one. */
  var KIT = { r: "#cf1b33", y: "#efa900", g: "#15874c", b: "#1560bd",
              p: "#7b3fb4", o: "#c2410c", n: "#9aa2b1" };
  var SHADE = { r: "#a3142a", y: "#bd8700", g: "#0f6639", b: "#10488f",
                p: "#61328e", o: "#993309", n: "#78808d" };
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
  var WOMAN = { y: true, g: true, p: true };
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

  /* `spec` is a description, not a card: the colour (red, yellow, green, blue, purple,
     orange, or none for a wild), the value on the chest, the words a screen reader should
     hear, and whether they have their back to you. A card is one kind of spec; a piece on
     a board is another. */
  function figure(spec) {
    spec = spec || {};
    var back = !!spec.back, her = spec.her;
    var card = { c: spec.c || null, v: spec.v === undefined ? "wild" : String(spec.v) };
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
    if (!back && spec.label) {
      g.setAttribute("aria-label", spec.label);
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

  window.GamesPeople = { figure: figure, looksOf: looksOf, KIT: KIT, KEY: KEY };
})();
