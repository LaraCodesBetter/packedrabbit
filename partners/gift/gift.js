/* gift packs: the size and length go into the email (120126000139) */
(function () {
  var pick = { n: "10", m: "6 months" }, a = document.getElementById("gp-ask");
  function link() {
    var who = pick.n === "More" ? "more than 50 clients" : pick.n + " clients";
    var subj = "Gift pack: " + who + ", " + pick.m;
    var body = "Gift pack: " + who + ", " + pick.m + " each\n\nName:\nBusiness:\nPhone:\nThe welcome note my clients see:\n";
    a.href = "mailto:hello@packedrabbit.com?subject=" + encodeURIComponent(subj) + "&body=" + encodeURIComponent(body);
  }
  document.querySelectorAll(".gp .ch").forEach(function (g) {
    g.addEventListener("click", function (e) {
      var b = e.target.closest("button"); if (!b) return;
      g.querySelectorAll("button").forEach(function (x) { x.setAttribute("aria-pressed", x === b ? "true" : "false"); });
      pick[g.getAttribute("data-k")] = b.textContent.trim(); link();
    });
  });
  link();
})();
