/* Optional ES5 progressive enhancement — site works 100% if JS is disabled or unsupported */
(function () {
  try {
    // Toggle the compact mobile navigation drawer.
    var mobileNavToggle = document.getElementById('mobile-nav-toggle');
    var siteNav = document.querySelector('.site-nav');
    if (mobileNavToggle && siteNav) {
      mobileNavToggle.addEventListener('click', function () {
        var isOpen = siteNav.className.indexOf('is-open') !== -1;
        siteNav.className = isOpen ? siteNav.className.replace(/\bis-open\b/g, '').replace(/\s+/g, ' ').trim() : siteNav.className + ' is-open';
        mobileNavToggle.setAttribute('aria-expanded', isOpen ? 'false' : 'true');
      });
    }

    // 1. Click-to-load Shorts video iframe without page reload
    var loadBtns = document.querySelectorAll('[data-load-embed]');
    for (var i = 0; i < loadBtns.length; i++) {
      loadBtns[i].addEventListener('click', function (ev) {
        var btn = ev.currentTarget;
        var embedUrl = btn.getAttribute('data-load-embed');
        var containerId = btn.getAttribute('data-target-id');
        var container = document.getElementById(containerId);
        if (!embedUrl || !container) return;

        ev.preventDefault();
        var wrap = document.createElement('div');
        wrap.className = 'shorts-frame-wrap';

        var iframe = document.createElement('iframe');
        iframe.setAttribute('src', embedUrl);
        iframe.setAttribute('title', 'Recipe Video');
        iframe.setAttribute('allowfullscreen', 'true');
        iframe.setAttribute('allow', 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture');

        wrap.appendChild(iframe);
        container.innerHTML = '';
        container.appendChild(wrap);
      });
    }

    // 2. Tap ingredient checkboxes to cross off while cooking
    var checks = document.querySelectorAll('.ing-check');
    for (var j = 0; j < checks.length; j++) {
      checks[j].addEventListener('change', function (ev) {
        var box = ev.currentTarget;
        var item = box.parentNode;
        while (item && item.className.indexOf('ing-item') === -1) {
          item = item.parentNode;
        }
        if (!item) return;
        if (box.checked) {
          if (item.className.indexOf('is-checked') === -1) {
            item.className += ' is-checked';
          }
        } else {
          item.className = item.className.replace(/\bis-checked\b/g, '').replace(/\s+/g, ' ');
        }
      });
    }
  } catch (e) {
    // Fallback gracefully to server-rendered links on very old browsers
  }
})();
