/* the Copy buttons on the partner link (120126000137) */
document.querySelectorAll('.plk .cp').forEach(function (b) {
  b.addEventListener('click', function () {
    var t = b.getAttribute('data-copy') || (document.getElementById(b.getAttribute('data-copy-from')) || {}).textContent || '';
    var was = b.textContent, done = function () { b.textContent = 'Copied'; b.classList.add('ok'); setTimeout(function () { b.textContent = was; b.classList.remove('ok'); }, 2000); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(done, function () { window.prompt('Copy this:', t); });
    else window.prompt('Copy this:', t);
  });
});
