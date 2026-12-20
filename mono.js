/* The monocle search bar at the top of every page (owner, 20 Dec 2026: "Please post a search bar at the top of each page
   as our monocle"). It searches every page of the site by its title and description, right here on this device:
   search.json is the whole list, fetched once, and what someone types is never sent anywhere. */
(function () {
  "use strict";
  var forms = document.querySelectorAll("form.pr-mono");
  if (!forms.length) return;
  var list = null, wait = null;
  function root(f) { return f.getAttribute("data-root") || ""; }
  function load(f) {
    if (list) return Promise.resolve(list);
    if (!wait) wait = fetch(root(f) + "search.json").then(function (r) { if (!r.ok) throw new Error("search.json"); return r.json(); })
      .then(function (j) { list = j; return j; }, function () { wait = null; return null; });
    return wait;
  }
  /* the answers page's rule (panel review, 21 Nov): words match at the start of a word, whole words rank first, and a
     word in the title counts for more than one in the description */
  function stem(w) { return w.length > 4 && /es$/.test(w) ? w.slice(0, -2) : w.length > 3 && /s$/.test(w) && !/ss$/.test(w) ? w.slice(0, -1) : w; }
  function words(q) { return q.toLowerCase().replace(/[\u2019']/g, "").split(/[^a-z0-9]+/).filter(Boolean).map(stem); }
  function score(e, W) {
    var ti = e[1].toLowerCase().replace(/[\u2019']/g, ""), all = ti + " " + String(e[2] || "").toLowerCase().replace(/[\u2019']/g, ""), s = 0;
    for (var i = 0; i < W.length; i++) {
      /* the words hold only letters and digits, so they go into a pattern as they are */
      var w = W[i], whole = new RegExp("(^|[^a-z0-9])" + w + "(s|es)?([^a-z0-9]|$)"), start = new RegExp("(^|[^a-z0-9])" + w);
      if (whole.test(ti)) s += 6; else if (start.test(ti)) s += 4; else if (whole.test(all)) s += 3; else if (start.test(all)) s += 2; else return 0;
    }
    return s;
  }
  [].forEach.call(forms, function (f) {
    var input = f.querySelector("input"), say = f.querySelector(".pr-mono-say"), res = f.querySelector(".pr-mono-res");
    if (!input || !say || !res) return;
    function show() {
      var W = words(input.value.trim());
      res.innerHTML = "";
      if (!W.length) { res.hidden = true; say.textContent = ""; return; }
      if (!list) {
        load(f).then(function (j) { if (j) show(); else say.textContent = "Search can't open right now. Try again in a moment."; });
        return;
      }
      var hits = list.map(function (e, i) { return [score(e, W), i, e]; }).filter(function (x) { return x[0] > 0; })
        .sort(function (a, b) { return b[0] - a[0] || a[1] - b[1]; });
      hits.slice(0, 8).forEach(function (x) {
        var e = x[2], li = document.createElement("li"), a = document.createElement("a"), b = document.createElement("b");
        a.href = root(f) + e[0].replace(/^\//, "");
        b.textContent = e[1]; a.appendChild(b);
        if (e[2]) { var sp = document.createElement("span"); sp.textContent = e[2]; a.appendChild(sp); }
        li.appendChild(a); res.appendChild(li);
      });
      res.hidden = !hits.length;
      if (!hits.length) {
        say.innerHTML = 'Nothing matches that yet. <a href="mailto:hello@packedrabbit.com">Ask us</a> and it may become the next answer.';
      } else say.textContent = hits.length === 1 ? "1 page matches." : hits.length <= 8 ? hits.length + " pages match." : hits.length + " pages match. Here are the closest 8.";
    }
    input.addEventListener("focus", function () { load(f); });
    input.addEventListener("input", show);
    input.addEventListener("keydown", function (e) { if (e.key === "Escape" && input.value) { input.value = ""; show(); } });
    /* the keyboard's Search key puts the keyboard away, so the pages found are in view */
    f.addEventListener("submit", function (e) { e.preventDefault(); show(); input.blur(); });
  });
})();
