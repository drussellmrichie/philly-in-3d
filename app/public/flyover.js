// The short flight's page (flyover.html): the video that fits the screen, why the visitor is here, and the way back to the map.
(function () {
  var q = new URLSearchParams(location.search), why = q.get('why'), video = document.getElementById('flight');
  if (why === 'died' || why === 'memory') {
    document.getElementById('why-none').hidden = true;
    document.getElementById('why-' + why).hidden = false;
  }
  if (matchMedia('(orientation: portrait) and (max-width: 700px)').matches) { video.poster = 'flyover/tall.jpg'; video.src = 'flyover/tall.mp4'; }
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) { var p = video.play(); if (p) p.catch(function () {}); }
  var go = document.getElementById('go'), to = q.get('to') || '';
  if (to.charAt(0) === '?') go.href = './' + to;   // the view a shared link asked for; only ever this page's own address
  go.addEventListener('click', function () {        // asked for: the map gets a clean start, whatever happened before
    try { sessionStorage.setItem('p3d-asked', '1'); localStorage.removeItem('p3d-run'); localStorage.removeItem('p3d-died'); } catch (e) { /* no storage: nothing was remembered */ }
  });
})();
