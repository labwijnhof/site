/* LAB Wijnhof — behaviour for the labw- components. No dependencies.
   LABW.shapes(): metaballs + pipes. Shapes of one colour share a "goo" filter, so pipes,
   knobs and dots of that colour melt together where they touch and pull apart as they move. */
(function () {
  var NS = "http://www.w3.org/2000/svg";
  var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var uid = 0;

  function rng(seed) {
    var s = seed >>> 0 || 1;
    return function () { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  }

  function el(name, attrs, parent) {
    var n = document.createElementNS(NS, name);
    for (var k in attrs) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  }

  // Orthogonal pipe with rounded bends, entering from an edge. Returns { d, pts }.
  function pipe(r, w, h, grid, bend, start) {
    var edge = Math.floor(r() * 4), x, y, dir;
    if (start) { x = start[0]; y = start[1]; dir = [[0, 1], [0, -1], [1, 0], [-1, 0]][edge]; }
    else if (edge === 0) { x = Math.round(r() * w / grid) * grid; y = -grid; dir = [0, 1]; }
    else if (edge === 1) { x = w + grid; y = Math.round(r() * h / grid) * grid; dir = [-1, 0]; }
    else if (edge === 2) { x = Math.round(r() * w / grid) * grid; y = h + grid; dir = [0, -1]; }
    else { x = -grid; y = Math.round(r() * h / grid) * grid; dir = [1, 0]; }
    var pts = [[x, y]], segs = start ? 2 + Math.floor(r() * 2) : 1 + Math.floor(r() * 3);
    for (var i = 0; i < segs; i++) {
      var len = grid * (start ? 1 + Math.floor(r() * 2) : 2 + Math.floor(r() * 4));
      x += dir[0] * len; y += dir[1] * len; pts.push([x, y]);
      dir = r() < 0.5 ? [dir[1], -dir[0]] : [-dir[1], dir[0]];
    }
    var d = "M" + pts[0][0] + " " + pts[0][1];
    for (var j = 1; j < pts.length - 1; j++) {
      var p = pts[j], a = pts[j - 1], b = pts[j + 1];
      var ax = Math.sign(p[0] - a[0]), ay = Math.sign(p[1] - a[1]);
      var bx = Math.sign(b[0] - p[0]), by = Math.sign(b[1] - p[1]);
      d += " L" + (p[0] - ax * bend) + " " + (p[1] - ay * bend);
      d += " Q" + p[0] + " " + p[1] + " " + (p[0] + bx * bend) + " " + (p[1] + by * bend);
    }
    var last = pts[pts.length - 1];
    return { d: d + " L" + last[0] + " " + last[1], pts: pts };
  }

  // A point a fraction t along a random segment of the pipe, plus that segment's normal.
  function along(r, pts) {
    var i = 1 + Math.floor(r() * (pts.length - 1)), a = pts[i - 1], b = pts[i], t = 0.2 + r() * 0.6;
    var dx = Math.sign(b[0] - a[0]), dy = Math.sign(b[1] - a[1]);
    return { x: a[0] + (b[0] - a[0]) * t, y: a[1] + (b[1] - a[1]) * t, nx: -dy, ny: dx };
  }

  /* LABW.shapes(el, { colors, seed, width, dots, follow, holes, avoid, orbit })
     cluster: [cx, cy, r] as fractions — pipes and dots gather around that centre (no edge entry, no rotation)
     orbit: [cx, cy, r] as fractions — arcs and dots circle that centre instead of pipes from the edges
     colors: token names, one goo group each · width: pipe width (default 56, 32 on mobile)
     dots: extra free dots per colour (default 2) · follow: colour of a dot that follows the pointer
     holes: chance (0–1) a pipe gets round holes, like the V2 elements (default .5) */
  function shapes(host, opts) {
    opts = opts || {};
    var css = getComputedStyle(document.documentElement);
    var colors = opts.colors || ["blue", "purple", "red", "lime"];
    var seed = opts.seed || 7;
    var id = "labw" + (++uid);
    var cx = 0, cy = 0, raf = 0, visible = true, balls = [], rotators = [], follower = null, pointer = null;

    host.classList.add("labw-shapes");

    function build() {
      cancelAnimationFrame(raf);
      host.innerHTML = ""; balls = []; rotators = []; follower = null;
      var box = host.getBoundingClientRect();
      var w = Math.max(320, Math.round(box.width)), h = Math.max(200, Math.round(box.height));
      var pw = Math.round((opts.width || 56) * (window.innerWidth < 640 ? 0.6 : 1));
      var grid = pw * 1.5, bend = pw, r = rng(seed);
      // cluster [cx, cy, r]: pipes and dots gather around a centre instead of entering from the edges
      var cl = opts.cluster, ccx = cl ? cl[0] * w : 0, ccy = cl ? cl[1] * h : 0, cR = cl ? cl[2] * Math.min(w, h) : 0;
      function clusterStart() { var a = r() * 6.283, d = cR * (0.5 + r() * 0.4); return [Math.round((ccx + Math.cos(a) * d) / pw) * pw, Math.round((ccy + Math.sin(a) * d) / pw) * pw]; }
      function outside(pts) { for (var i = 0; i < pts.length; i++) if (Math.hypot(pts[i][0] - ccx, pts[i][1] - ccy) > cR * 1.15) return true; return false; }
      var orbit = opts.orbit; cx = orbit ? orbit[0] * w : 0; cy = orbit ? orbit[1] * h : 0;
      // keep-out zone [x0, y0, x1, y1] as fractions of the box (e.g. behind a headline)
      // one box [x0, y0, x1, y1] or several [[…], […]] — e.g. one per text block
      var av = opts.avoid ? (Array.isArray(opts.avoid[0]) ? opts.avoid : [opts.avoid]) : null;
      var avoid = av ? av.map(function (b) { return [b[0] * w, b[1] * h, b[2] * w, b[3] * h]; }) : null;
      function inside(x, y, pad) {
        for (var i = 0; i < avoid.length; i++) { var a = avoid[i]; if (x > a[0] - pad && x < a[2] + pad && y > a[1] - pad && y < a[3] + pad) return true; }
        return false;
      }
      function hits(pts) {
        for (var i = 1; i < pts.length; i++) for (var s = 0; s <= 8; s++) {
          var x = pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * s / 8, y = pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * s / 8;
          if (inside(x, y, pw)) return true;
        }
        return false;
      }
      var svg = el("svg", { viewBox: "0 0 " + w + " " + h, preserveAspectRatio: "xMidYMid slice", "aria-hidden": "true", focusable: "false" }, host);
      var defs = el("defs", {}, svg);
      // generous user-space regions so nothing gets cut where shapes may overflow the box (e.g. the footer cluster)
      var pad = opts.cluster ? 1 : 0.05;
      var f = el("filter", { id: id + "-goo", filterUnits: "userSpaceOnUse", x: -w * pad, y: -h * pad, width: w * (1 + 2 * pad), height: h * (1 + 2 * pad), "color-interpolation-filters": "sRGB" }, defs);
      el("feGaussianBlur", { "in": "SourceGraphic", stdDeviation: Math.round(pw * 0.28) }, f);
      // steep alpha threshold = crisp edges (a soft slope leaves a blurry fringe)
      el("feColorMatrix", { mode: "matrix", values: "1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 60 -27" }, f);

      colors.forEach(function (name, ci) {
        var color = css.getPropertyValue("--" + name).trim() || name;
        var outer = el("g", {}, svg);
        var g = el("g", { filter: "url(#" + id + "-goo)", fill: color, stroke: color }, outer);
        var holes = [];

        if (orbit) {
          // arcs and dots circling a centre (e.g. behind the footer logo); the whole colour group turns
          var R = orbit[2] * Math.min(w, h), rr = R * (0.8 + r() * 0.4), a0 = r() * 6.283, sweep = (0.22 + r() * 0.4) * 6.283;
          var x0 = cx + rr * Math.cos(a0), y0 = cy + rr * Math.sin(a0), x1 = cx + rr * Math.cos(a0 + sweep), y1 = cy + rr * Math.sin(a0 + sweep);
          var arc = el("path", { d: "M" + x0.toFixed(1) + " " + y0.toFixed(1) + " A" + rr.toFixed(1) + " " + rr.toFixed(1) + " 0 " + (sweep > 3.1416 ? 1 : 0) + " 1 " + x1.toFixed(1) + " " + y1.toFixed(1), fill: "none", "stroke-width": pw, "stroke-linecap": "round" }, g);
          if (!reduce) arc.classList.add("labw-shapes__draw"), arc.style.animationDelay = (ci * 0.18) + "s";
          var od = 1 + Math.floor(r() * 3);
          for (var oi = 0; oi < od; oi++) {
            var oa = a0 + r() * sweep, orr = rr + (r() - 0.5) * pw * 0.9;
            balls.push(ball(g, cx + orr * Math.cos(oa), cy + orr * Math.sin(oa), pw * (0.42 + r() * 0.3), pw * 0.25, r));
          }
          var la = a0 + sweep + 0.25 + r() * 0.5, lr = rr + (r() < 0.5 ? -1 : 1) * pw * 1.1;
          balls.push(ball(g, cx + lr * Math.cos(la), cy + lr * Math.sin(la), pw * (0.3 + r() * 0.25), pw * 0.5, r));
          rotators.push({ g: g, sp: (r() < 0.5 ? -1 : 1) * (0.004 + r() * 0.008) });
        }

        var nPipes = orbit ? 0 : opts.pipes != null ? opts.pipes : ci < 2 ? 1 + (r() < 0.3 ? 1 : 0) : (r() < 0.6 ? 1 : 0);
        for (var p = 0; p < nPipes; p++) {
          var pp = pipe(r, w, h, grid, bend, cl ? clusterStart() : null), tries = 0;
          function bad(q) { return (avoid && hits(q)) || (cl && outside(q)); }
          while (bad(pp.pts) && tries++ < 40) pp = pipe(r, w, h, grid, bend, cl ? clusterStart() : null);
          if (avoid && hits(pp.pts)) continue; // no clear route: leave this pipe out
          var path = el("path", { d: pp.d, fill: "none", "stroke-width": pw, "stroke-linecap": "round", "stroke-linejoin": "round" }, g);
          if (!reduce) path.classList.add("labw-shapes__draw"), path.style.animationDelay = (ci * 0.18) + "s";
          // knobs fused to the pipe's side: the knobbly edge of the V2 shapes
          var knobs = 1 + Math.floor(r() * 3);
          for (var k = 0; k < knobs; k++) {
            var a = along(r, pp.pts), side = r() < 0.5 ? -1 : 1, off = pw * (0.45 + r() * 0.25);
            balls.push(ball(g, a.x + a.nx * off * side, a.y + a.ny * off * side, pw * (0.4 + r() * 0.2), pw * 0.12, r));
          }
          // a dot that hovers just off the pipe and keeps touching / letting go
          var o = along(r, pp.pts), s2 = r() < 0.5 ? -1 : 1, gap = pw * (1.05 + r() * 0.3);
          balls.push(ball(g, o.x + o.nx * gap * s2, o.y + o.ny * gap * s2, pw * (0.38 + r() * 0.2), pw * 0.45, r));
          if (r() < (opts.holes == null ? 0.5 : opts.holes)) {
            var hc = 1 + Math.floor(r() * 2);
            for (var q = 0; q < hc; q++) { var hp = along(r, pp.pts); holes.push([hp.x, hp.y, pw * (0.17 + r() * 0.08)]); }
          }
        }
        // free dots: alone, offset, or in merging pairs
        var free = opts.dots == null ? 2 : opts.dots;
        for (var d = 0; d < free; d++) {
          var x, y, rad = pw * (0.35 + r() * 0.5), t2 = 0;
          function place() {
            if (cl) { var da = r() * 6.283, dd = cR * (0.35 + r() * 0.7); x = ccx + Math.cos(da) * dd; y = ccy + Math.sin(da) * dd; }
            else { x = r() * w; y = r() * h; }
          }
          place();
          while (avoid && inside(x, y, rad * 1.6) && t2++ < 20) place();
          if (avoid && inside(x, y, rad * 1.6)) continue;
          balls.push(ball(g, x, y, rad, pw * (0.2 + r() * 0.5), r));
          if (r() < 0.4) balls.push(ball(g, x + rad * 1.6, y + (r() - 0.5) * rad, rad * 0.6, pw * 0.4, r));
        }
        if (opts.follow === name) {
          follower = { c: el("circle", { cx: -999, cy: -999, r: 0 }, g), x: w / 2, y: h / 2, r: 0, target: pw * 0.75 };
        }
        if (holes.length) {
          var m = el("mask", { id: id + "-m" + ci, maskUnits: "userSpaceOnUse", x: -w * pad, y: -h * pad, width: w * (1 + 2 * pad), height: h * (1 + 2 * pad) }, defs);
          el("rect", { x: -w * pad, y: -h * pad, width: w * (1 + 2 * pad), height: h * (1 + 2 * pad), fill: "#fff" }, m);
          holes.forEach(function (hh) { el("circle", { cx: hh[0], cy: hh[1], r: hh[2], fill: "#000" }, m); });
          outer.setAttribute("mask", "url(#" + id + "-m" + ci + ")");
        }
      });

      if (!reduce) Array.prototype.forEach.call(svg.querySelectorAll(".labw-shapes__draw"), function (p) {
        var len = Math.ceil(p.getTotalLength()); p.style.strokeDasharray = len; p.style.setProperty("--len", len);
      });
      host._labw = { w: w, h: h };
      if (!reduce) loop();
    }

    function ball(g, x, y, rad, amp, r) {
      var c = el("circle", { cx: x.toFixed(1), cy: y.toFixed(1), r: rad.toFixed(1), stroke: "none" }, g);
      return { c: c, x: x, y: y, amp: amp, fx: 0.00025 + r() * 0.0004, fy: 0.0002 + r() * 0.0004, ph: r() * 6.28 };
    }

    function loop() {
      raf = requestAnimationFrame(function step(t) {
        if (visible) {
          for (var i = 0; i < balls.length; i++) {
            var b = balls[i];
            b.c.setAttribute("cx", (b.x + Math.sin(t * b.fx + b.ph) * b.amp).toFixed(1));
            b.c.setAttribute("cy", (b.y + Math.cos(t * b.fy + b.ph) * b.amp).toFixed(1));
          }
          for (var j = 0; j < rotators.length; j++) {
            rotators[j].g.setAttribute("transform", "rotate(" + (t * rotators[j].sp).toFixed(2) + " " + cx.toFixed(1) + " " + cy.toFixed(1) + ")");
          }
          if (follower) {
            var tr = pointer ? follower.target : 0;
            if (pointer) { follower.x += (pointer[0] - follower.x) * 0.08; follower.y += (pointer[1] - follower.y) * 0.08; }
            follower.r += (tr - follower.r) * 0.1;
            follower.c.setAttribute("cx", follower.x.toFixed(1));
            follower.c.setAttribute("cy", follower.y.toFixed(1));
            follower.c.setAttribute("r", Math.max(0, follower.r).toFixed(1));
          }
        }
        raf = requestAnimationFrame(step);
      });
    }

    build();

    if (opts.follow && !reduce) {
      var target = host.parentElement || host;
      target.addEventListener("pointermove", function (e) {
        var box = host.getBoundingClientRect(), s = host._labw;
        var scale = Math.max(s.w / box.width, s.h / box.height);
        pointer = [(e.clientX - box.left) * scale, (e.clientY - box.top) * scale];
      });
      target.addEventListener("pointerleave", function () { pointer = null; });
    }
    if ("IntersectionObserver" in window) {
      new IntersectionObserver(function (es) { visible = es[0].isIntersecting; }).observe(host);
    }
    var lastW = window.innerWidth, tid;
    window.addEventListener("resize", function () {
      clearTimeout(tid);
      tid = setTimeout(function () { if (Math.abs(window.innerWidth - lastW) > 40) { lastW = window.innerWidth; build(); } }, 200);
    });
    return host;
  }

  // LABW.reveal(root) — fades in .labw-reveal elements as they scroll into view.
  function reveal(root) {
    var items = (root || document).querySelectorAll(".labw-reveal");
    if (reduce || !("IntersectionObserver" in window)) {
      Array.prototype.forEach.call(items, function (n) { n.classList.add("is-in"); });
      return;
    }
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add("is-in"); io.unobserve(e.target); } });
    }, { threshold: 0.12 });
    Array.prototype.forEach.call(items, function (n, i) { n.style.transitionDelay = (i % 4) * 70 + "ms"; io.observe(n); });
  }

  // LABW.marquee(el) — duplicates the track content so the loop is seamless.
  // The copy is only there for the seamless loop: hidden from screen readers and out of the tab order.
  function marquee(el) {
    var track = el.querySelector(".labw-marquee__track");
    if (!track || track.dataset.doubled) return;
    var n = track.children.length;
    track.innerHTML += track.innerHTML; track.dataset.doubled = "1";
    Array.prototype.slice.call(track.children, n).forEach(function (c) {
      c.setAttribute("aria-hidden", "true");
      if (c.tagName === "A") c.tabIndex = -1;
    });
  }

  // LABW.nav(el) — wires the mobile menu toggle and the scrolled state.
  function nav(el) {
    var btn = el.querySelector(".labw-nav__toggle");
    if (btn) btn.addEventListener("click", function () {
      var open = el.classList.toggle("is-open");
      btn.setAttribute("aria-expanded", open ? "true" : "false");
    });
    var onScroll = function () { el.classList.toggle("is-scrolled", window.scrollY > 24); };
    window.addEventListener("scroll", onScroll, { passive: true }); onScroll();
  }

  /* LABW.plan(root) — the interactive floor plan (one .labw-plan per floor).
     Clicking a room (or Enter) fills it with a random brand colour and shows who's in there in
     that floor's panel; clicking it again clears it. No hover. In the maker list, the type pills
     (random brand colour per type) and room buttons filter the list and light up matching rooms.
     Data comes from <script id="labw-plan-data"> (data/plattegrond.yaml). */
  function plan(root) {
    var dataEl = document.getElementById("labw-plan-data");
    if (!dataEl) return;
    var data = JSON.parse(dataEl.textContent), css = getComputedStyle(document.documentElement);
    var palette = [["logo-green", "#fff"], ["teal", "#231f20"], ["blue", "#fff"], ["purple", "#fff"], ["red", "#fff"], ["lime", "#231f20"], ["green", "#231f20"]];
    var col = function (i) { return css.getPropertyValue("--" + palette[i][0]).trim(); };
    var rooms = root.querySelectorAll(".labw-room"), pinned = null, last = -1;
    var esc = function (t) { return String(t).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); };
    var statusLabel = { beschikbaar: "Beschikbaar", gedeeld: "Ruimte Verhuur", verhuurd: "Verhuurd" };
        // a maker can have several rooms: ruimte: "30" or ["30", "30.1"] (in the list: data-ruimte="30|30.1")
    // tags match regardless of case/spacing ("Beeldende Kunst" = "Beeldende kunst"): same tag, same colour, same filter
    var tagKey = function (t) { return String(t || "").trim().toLowerCase(); };
    // a room number as on the map ("30-1"); "30.1" is read as "30-1", and a number that isn't on the map falls back to its main room ("30.2" → "30")
    var base = function (id) {
      id = String(id || "").trim().replace(".", "-");
      return !id || root.querySelector('.labw-room[data-room="' + id + '"]') ? id : id.split("-")[0];
    };
    var bases = function (v) { return (Array.isArray(v) ? v : String(v || "").split("|")).filter(Boolean).map(base); };
    var panelOf = function (g) { return g.closest(".labw-plan").querySelector(".labw-plan__panel"); };
    Array.prototype.forEach.call(root.querySelectorAll(".labw-plan__panel"), function (p) { p._hint = p.innerHTML; });

    Array.prototype.forEach.call(rooms, function (g) {
      var r = data.ruimtes[g.dataset.room];
      if (r && r.status) g.classList.add("is-" + r.status);
    });

    function paint(g) {
      var i; do { i = Math.floor(Math.random() * palette.length); } while (i === last && palette.length > 1);
      last = i;
      g.style.setProperty("--room-fill", col(i));
      g.style.setProperty("--room-ink", palette[i][1]);
    }
    // " · 30.1" after a name when the maker sits in a part of this room rather than the room itself
    function subs(v, id) {
      var own = (Array.isArray(v) ? v : [v]).filter(function (x) { return x && base(x) === id && String(x) !== id; });
      return own.length ? " · " + esc(own.join(", ")) : "";
    }
    function show(g) {
      var id = g.dataset.room, panel = panelOf(g);
      var r = data.ruimtes[id] || { naam: "Ruimte " + id };
      var who = data.makers.filter(function (m) { return bases(m.ruimte).indexOf(id) >= 0; });
      var img = (data.afbeeldingen || {})[id];
      var html = '<span class="labw-kicker">Ruimte ' + esc(id) + '</span><h3 class="labw-plan__title">' + esc(r.naam) + '</h3>';
      if (r.status) html += '<span class="labw-tag labw-tag--' + (r.status === "beschikbaar" ? "lime" : "light") + '">' + statusLabel[r.status] + '</span>';
      if (who.length) {
        html += '<ul class="labw-plan__who">' + who.map(function (m) {
          var tags = (m.tags || []).filter(function (t) { return t !== "nog te bepalen"; }).join(", ");
          return '<li><strong>' + esc(m.naam) + subs(m.ruimte, id) + '</strong><span>' + esc(tags) + '</span>' +
            (m.url ? '<a href="' + esc(m.url) + '" target="_blank" rel="noopener">Website ↬</a>' : "") +
            (m.pagina ? '<a href="' + esc(m.pagina) + '">Meer →</a>' : "") + '</li>';
        }).join("") + '</ul>';
      } else if (r.status === "beschikbaar") {
        html += '<p class="labw-plan__hint">Deze ruimte is te huur.</p>';
      } else {
        html += '<p class="labw-plan__hint">Wie hier zit, vullen we nog in.</p>';
      }
      if (r.link) html += '<a class="labw-btn labw-btn--sm" href="' + esc(r.link) + '">Bekijk ruimte →</a>';
      panel.classList.toggle("has-photo", !!img);
      panel.innerHTML = (img ? '<figure class="labw-plan__photo"><img src="' + esc(img) + '" alt=""></figure>' : "") + '<div class="labw-plan__info">' + html + '</div>';
    }
    function activate(g) { paint(g); g.classList.add("is-active"); show(g); }
    function deactivate(g) {
      if (pinned === g) return;
      g.classList.remove("is-active");
      var panel = panelOf(g);
      if (pinned && panelOf(pinned) === panel) show(pinned); else { panel.innerHTML = panel._hint; panel.classList.remove("has-photo"); }
    }
    // pinning a room on the map also filters the list to that room (and unpinning clears it)
    function pin(g, quiet) {
      if (pinned && pinned !== g) pinned.classList.remove("is-active", "is-pinned");
      if (pinned === g) { pinned = null; g.classList.remove("is-pinned"); deactivate(g); if (!quiet) setFilter(null); return; }
      pinned = g; g.classList.add("is-pinned"); activate(g);
      if (!quiet) setFilter(roomFilter(g.dataset.room));
    }
    function unpin() { if (pinned) { var g = pinned; pinned = null; g.classList.remove("is-pinned", "is-active"); deactivate(g); } }
    Array.prototype.forEach.call(rooms, function (g) {
      g.addEventListener("click", function () { pin(g); });
      g.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pin(g); } });
    });

    // floors
    var tabs = root.querySelectorAll(".labw-floors [data-floor]"), plans = root.querySelectorAll(".labw-plan[data-floor]");
    function showFloor(id) {
      Array.prototype.forEach.call(tabs, function (t) { var on = t.dataset.floor === id; t.classList.toggle("is-on", on); t.setAttribute("aria-selected", on); });
      Array.prototype.forEach.call(plans, function (p) { p.hidden = p.dataset.floor !== id; });
    }
    Array.prototype.forEach.call(tabs, function (t) { t.addEventListener("click", function () { showFloor(t.dataset.floor); }); });
    function floorOf(g) { var p = g.closest(".labw-plan"); return p && p.dataset.floor; }

    // tenant list: tag pills (random brand colour per tag) and room numbers filter the list
    // and light up matching rooms; filtering on a room pins it on the map, and vice versa
    // shuffle the list on every load, so nobody is always on top
    Array.prototype.forEach.call(root.querySelectorAll(".labw-tenants tbody"), function (tb) {
      var rows = Array.prototype.slice.call(tb.children);
      for (var i = rows.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), t = rows[i]; rows[i] = rows[j]; rows[j] = t; }
      rows.forEach(function (r) { tb.appendChild(r); });
    });
    var items = root.querySelectorAll(".labw-tenant"), bar = root.querySelector(".labw-filterbar");
    var label = root.querySelector("[data-filter-label]"), empty = root.querySelector(".labw-makers__empty");
    var tagsSeen = [], order = palette.map(function (_, i) { return i; }).sort(function () { return Math.random() - 0.5; });
    Array.prototype.forEach.call(root.querySelectorAll(".labw-pill:not(.is-placeholder)"), function (p) {
      var t = tagKey(p.dataset.tag), k = tagsSeen.indexOf(t);
      if (k < 0) { tagsSeen.push(t); k = tagsSeen.length - 1; }
      var i = order[k % order.length];
      p.style.background = col(i); p.style.color = palette[i][1];
    });
    var filter = null;
    function roomEl(id) { return root.querySelector('.labw-room[data-room="' + id + '"]'); }
    function roomFilter(id) { id = base(id); var r = data.ruimtes[id]; return { key: "ruimte", value: id, label: "Ruimte " + id + (r ? " · " + r.naam : "") }; }
    function matches(li) {
      if (!filter) return true;
      if (filter.key === "tag") return li.dataset.tags.split("|").map(tagKey).indexOf(filter.value) >= 0;
      return bases(li.dataset.ruimte).indexOf(filter.value) >= 0;
    }
    function apply() {
      var shown = 0, lit = {};
      Array.prototype.forEach.call(items, function (li) {
        var ok = matches(li);
        li.hidden = !ok;
        if (ok) { shown++; bases(li.dataset.ruimte).forEach(function (b) { lit[b] = 1; }); }
      });
      if (filter && filter.key === "ruimte") lit[filter.value] = 1;
      Array.prototype.forEach.call(rooms, function (g) {
        var on = !!lit[g.dataset.room];
        g.classList.toggle("is-dim", !!filter && !on);
        // draw lit rooms last so their dark walls sit on top of the grey ones they share
        if (filter && on) g.parentNode.insertBefore(g, g.parentNode.querySelector(".labw-plan__static"));
        g.classList.toggle("is-match", !!filter && on && g !== pinned);
        if (filter && on && g !== pinned) paint(g);
      });
      bar.hidden = !filter;
      if (filter) label.textContent = filter.label;
      empty.hidden = shown > 0;
      Array.prototype.forEach.call(root.querySelectorAll(".labw-pill"), function (p) { p.setAttribute("aria-pressed", !!filter && filter.key === "tag" && tagKey(p.dataset.tag) === filter.value); });
      Array.prototype.forEach.call(root.querySelectorAll(".labw-room-btn"), function (b) { b.setAttribute("aria-pressed", !!filter && filter.key === "ruimte" && base(b.dataset.ruimte) === filter.value); });
    }
    function setFilter(f) {
      filter = f;
      if (!f || f.key !== "ruimte") unpin();
      apply();
    }
    function same(f) { return filter && filter.key === f.key && filter.value === f.value; }
    root.addEventListener("click", function (e) {
      var p = e.target.closest(".labw-pill");
      if (p) { var f = { key: "tag", value: tagKey(p.dataset.tag), label: p.dataset.tag }; return setFilter(same(f) ? null : f); }
      var b = e.target.closest(".labw-room-btn");
      if (b) {
        var rf = roomFilter(b.dataset.ruimte), g = roomEl(base(b.dataset.ruimte));
        if (same(rf)) return setFilter(null);
        setFilter(rf);
        if (g) { showFloor(floorOf(g)); if (pinned !== g) pin(g, true); g.closest(".labw-plan").scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "center" }); }
        return;
      }
      if (e.target.closest("[data-filter-clear]")) setFilter(null);
    });
    // deep links: /plattegrond/?tag=Beeldende%20kunst#makers or ?ruimte=35
    var q = new URLSearchParams(location.search), qTag = q.get("tag"), qRoom = q.get("ruimte");
    if (qTag || qRoom) {
      if (qTag) setFilter({ key: "tag", value: tagKey(qTag), label: qTag });
      else { var qg = roomEl(base(qRoom)); setFilter(roomFilter(qRoom)); if (qg) { showFloor(floorOf(qg)); pin(qg, true); } }
      var target = document.getElementById("makers");
      // jump straight to the list: now, and again once images/fonts have settled the layout
      var jump = function () { if (target) target.scrollIntoView({ behavior: "instant", block: "start" }); };
      jump(); setTimeout(jump, 60);
      if (document.readyState !== "complete") window.addEventListener("load", jump, { once: true });
    }
    Array.prototype.forEach.call(items, function (li) {
      if (!bases(li.dataset.ruimte).some(roomEl)) return;
      li.classList.add("has-room");
    });
  }

  // LABW.auto() — wires everything declared with data attributes.
  function auto(root) {
    root = root || document;
    Array.prototype.forEach.call(root.querySelectorAll("[data-labw-shapes]"), function (n) {
      var d = n.dataset;
      shapes(n, {
        colors: d.colors ? d.colors.split(",") : undefined,
        seed: d.fixed != null && d.seed ? +d.seed : Math.floor(Math.random() * 1e9),
        dots: d.dots ? +d.dots : undefined,
        pipes: d.pipes ? +d.pipes : undefined,
        width: d.width ? +d.width : undefined,
        follow: d.follow || undefined,
        avoid: d.avoid ? d.avoid.split(";").map(function (b) { return b.split(",").map(Number); }) : undefined,
        orbit: d.orbit ? d.orbit.split(",").map(Number) : undefined,
        cluster: d.cluster ? d.cluster.split(",").map(Number) : undefined
      });
    });
    Array.prototype.forEach.call(root.querySelectorAll(".labw-marquee"), marquee);
    Array.prototype.forEach.call(root.querySelectorAll(".labw-nav"), nav);
    Array.prototype.forEach.call(root.querySelectorAll("[data-labw-plan]"), plan);
    reveal(root);
  }

  window.LABW = { shapes: shapes, pipes: shapes, plan: plan, reveal: reveal, marquee: marquee, nav: nav, auto: auto, version: "1.1.0" };
})();
