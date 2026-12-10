/* Optional ES5 progressive enhancement — site works 100% if JS is disabled or unsupported */
(function () {
  try {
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

    // 3. Lightweight WYSIWYG editor for Ingredients, Cooking Steps, and Notes
    var dummy = document.createElement('div');
    var supportsWysiwyg = ('contentEditable' in dummy) && (typeof document.execCommand === 'function');
    var editors = document.querySelectorAll('textarea[data-wysiwyg]');

    if (supportsWysiwyg && editors.length > 0) {
      var escapeText = function (txt) {
        return txt
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;');
      };

      var toInitialHtml = function (val, defaultMode) {
        var trimmed = (val || '').replace(/^\s+|\s+$/g, '');
        if (!trimmed) return '';
        if (/<\/?[a-z][a-z0-9]*\b/i.test(trimmed)) {
          return trimmed;
        }
        var lines = trimmed.split(/\r?\n/);
        var out = [];
        var inList = false;
        var listTag = defaultMode === 'ol' ? 'ol' : 'ul';

        for (var k = 0; k < lines.length; k++) {
          var line = lines[k].replace(/^\s+|\s+$/g, '');
          if (!line) continue;

          if (line.indexOf('##') === 0) {
            if (inList) {
              out.push('</' + listTag + '>');
              inList = false;
            }
            out.push('<h3>' + escapeText(line.replace(/^#+\s*/, '')) + '</h3>');
          } else if (defaultMode === 'ul' || defaultMode === 'ol') {
            if (!inList) {
              out.push('<' + listTag + '>');
              inList = true;
            }
            out.push('<li>' + escapeText(line) + '</li>');
          } else {
            out.push('<p>' + escapeText(line) + '</p>');
          }
        }
        if (inList) {
          out.push('</' + listTag + '>');
        }
        return out.join('');
      };

      var TOOLBAR_ITEMS = [
        { label: 'B', title: 'Bold', cmd: 'bold', val: null, cls: 'wysiwyg-btn-bold' },
        { label: 'I', title: 'Italic', cmd: 'italic', val: null, cls: 'wysiwyg-btn-italic' },
        { label: 'H', title: 'Section Heading', cmd: 'formatBlock', val: '<h3>', cls: '' },
        { label: '• List', title: 'Bullet List', cmd: 'insertUnorderedList', val: null, cls: '' },
        { label: '1. List', title: 'Numbered List', cmd: 'insertOrderedList', val: null, cls: '' },
        { label: 'P', title: 'Normal Text', cmd: 'formatBlock', val: '<p>', cls: '' },
        { label: 'Clear', title: 'Clear Formatting', cmd: 'removeFormat', val: null, cls: '' }
      ];

      var syncPairs = [];

      for (var eIdx = 0; eIdx < editors.length; eIdx++) {
        (function (textarea) {
          var defaultMode = textarea.getAttribute('data-wysiwyg-default') || 'p';
          var placeholder = textarea.getAttribute('data-wysiwyg-placeholder') || 'Type here...';

          var box = document.createElement('div');
          box.className = 'wysiwyg-box';

          var toolbar = document.createElement('div');
          toolbar.className = 'wysiwyg-toolbar';

          var editable = document.createElement('div');
          editable.className = 'wysiwyg-editor';
          editable.setAttribute('contenteditable', 'true');
          editable.setAttribute('data-placeholder', placeholder);
          editable.innerHTML = toInitialHtml(textarea.value, defaultMode);

          for (var bIdx = 0; bIdx < TOOLBAR_ITEMS.length; bIdx++) {
            (function (item) {
              var btn = document.createElement('button');
              btn.type = 'button';
              btn.className = 'wysiwyg-btn' + (item.cls ? ' ' + item.cls : '');
              btn.title = item.title;
              btn.appendChild(document.createTextNode(item.label));

              btn.addEventListener('mousedown', function (ev) {
                ev.preventDefault();
              });

              btn.addEventListener('click', function (ev) {
                ev.preventDefault();
                editable.focus();
                try {
                  document.execCommand(item.cmd, false, item.val);
                } catch (err) {
                  if (item.cmd === 'formatBlock' && item.val) {
                    document.execCommand(item.cmd, false, item.val.replace(/[<>]/g, ''));
                  }
                }
                textarea.value = editable.innerHTML;
              });

              toolbar.appendChild(btn);
            })(TOOLBAR_ITEMS[bIdx]);
          }

          var syncToTextarea = function () {
            var html = editable.innerHTML;
            var stripped = html.replace(/<br\s*\/?>/gi, '').replace(/&nbsp;/gi, '').replace(/<[^>]+>/g, '').replace(/\s+/g, '');
            textarea.value = stripped ? html : '';
          };

          editable.addEventListener('input', syncToTextarea);
          editable.addEventListener('blur', syncToTextarea);

          box.appendChild(toolbar);
          box.appendChild(editable);

          textarea.parentNode.insertBefore(box, textarea);
          textarea.style.display = 'none';
          syncPairs.push({ form: textarea.form, sync: syncToTextarea });
        })(editors[eIdx]);
      }

      // Ensure final sync on form submit
      var boundForms = [];
      for (var sIdx = 0; sIdx < syncPairs.length; sIdx++) {
        (function (pair) {
          if (!pair.form) return;
          if (boundForms.indexOf(pair.form) === -1) {
            boundForms.push(pair.form);
            pair.form.addEventListener('submit', function () {
              for (var p = 0; p < syncPairs.length; p++) {
                if (syncPairs[p].form === pair.form) {
                  syncPairs[p].sync();
                }
              }
            });
          }
        })(syncPairs[sIdx]);
      }
    }
  } catch (e) {
    // Fallback gracefully to plain <textarea> and server-rendered links on very old browsers
  }
})();
