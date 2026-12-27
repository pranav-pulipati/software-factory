// Runs inside a released product while it is shown in the control centre. Does nothing until the owner starts pointing.
;(function () {
  if (window.parent === window) return
  var on = false,
    box = null,
    current = null
  function send(m) {
    m.factory = 1
    window.parent.postMessage(m, '*')
  }
  function short(t, n) {
    t = (t || '').replace(/\s+/g, ' ').trim()
    return t.length > n ? t.slice(0, n - 1) + '\u2026' : t
  }
  function name(e) {
    var label = e.labels && e.labels[0] && e.labels[0].textContent
    return short(
      e.getAttribute('aria-label') ||
        label ||
        e.getAttribute('alt') ||
        e.getAttribute('placeholder') ||
        e.innerText ||
        e.getAttribute('title'),
      80,
    )
  }
  var KINDS = {
    a: 'link',
    button: 'button',
    input: 'field',
    textarea: 'field',
    select: 'choice',
    img: 'image',
    svg: 'graphic',
    table: 'table',
    tr: 'row',
    td: 'cell',
    th: 'column heading',
    nav: 'navigation',
    form: 'form',
    ul: 'list',
    ol: 'list',
    li: 'list item',
    p: 'text',
    label: 'label',
    header: 'header',
    footer: 'footer',
    main: 'page',
    section: 'section',
  }
  function kind(e) {
    var t = e.tagName.toLowerCase()
    return /^h[1-6]$/.test(t) ? 'heading' : KINDS[t] || e.getAttribute('role') || 'part'
  }
  function selector(e) {
    var out = []
    for (var n = e; n && n.nodeType === 1 && n !== document.documentElement && out.length < 5; n = n.parentElement) {
      if (n.id) {
        out.unshift('#' + CSS.escape(n.id))
        break
      }
      var t = n.tagName.toLowerCase(),
        same = n.parentElement
          ? [].filter.call(n.parentElement.children, function (x) {
              return x.tagName === n.tagName
            })
          : []
      out.unshift(
        t +
          [].slice
            .call(n.classList, 0, 2)
            .map(function (c) {
              return '.' + CSS.escape(c)
            })
            .join('') +
          (same.length > 1 ? ':nth-of-type(' + (same.indexOf(n) + 1) + ')' : ''),
      )
    }
    return out.join(' > ')
  }
  /** The heading that a reader would say the element is under. */
  function under(e) {
    var all = document.querySelectorAll('h1,h2,h3,h4'),
      found = ''
    for (var i = 0; i < all.length; i++)
      if (all[i] !== e && all[i].compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING) found = all[i].textContent
    return short(found, 80)
  }
  /** Something a person would name, not the path inside an icon. */
  function meant(e) {
    var s = e.closest && e.closest('svg')
    if (s) e = s
    return e.closest('button,a,label') || e
  }
  function mark(e) {
    current = e
    if (!box) {
      box = document.createElement('div')
      box.setAttribute('aria-hidden', 'true')
      box.style.cssText =
        'position:fixed;z-index:2147483647;pointer-events:none;outline:2px solid #1f6feb;outline-offset:2px;box-shadow:0 0 0 4px #fff;margin:0;padding:0'
      document.documentElement.appendChild(box)
    }
    var r = e.getBoundingClientRect()
    box.style.display = 'block'
    box.style.left = r.left + 'px'
    box.style.top = r.top + 'px'
    box.style.width = r.width + 'px'
    box.style.height = r.height + 'px'
  }
  function clear() {
    current = null
    if (box) box.style.display = 'none'
  }
  function set(v) {
    on = v
    document.documentElement.style.cursor = v ? 'crosshair' : ''
    if (!v) clear()
  }
  function pick(e) {
    var copy = e.cloneNode(true)
    copy.querySelectorAll('input,textarea').forEach(function (i) {
      i.removeAttribute('value')
    })
    send({
      f: 'pointed',
      at: {
        page: location.pathname + location.search,
        kind: kind(e),
        name: name(e),
        under: under(e),
        selector: selector(e),
        markup: short(copy.outerHTML, 400),
        width: window.innerWidth,
      },
    })
    set(false)
    mark(e)
  }
  function stop(e) {
    if (on) {
      e.preventDefault()
      e.stopImmediatePropagation()
    }
  }
  window.addEventListener('message', function (e) {
    if (e.source === window.parent && e.data && e.data.factory === 1 && e.data.f === 'point') set(!!e.data.on)
  })
  addEventListener(
    'mousemove',
    function (e) {
      if (on && e.target.nodeType === 1 && e.target !== document.documentElement) mark(meant(e.target))
    },
    true,
  )
  addEventListener(
    'focusin',
    function (e) {
      if (on && e.target.nodeType === 1) mark(meant(e.target))
    },
    true,
  )
  addEventListener(
    'scroll',
    function () {
      if (current) mark(current)
    },
    true,
  )
  ;['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'submit'].forEach(function (t) {
    addEventListener(t, stop, true)
  })
  addEventListener(
    'click',
    function (e) {
      if (!on) return
      stop(e)
      if (e.target.nodeType === 1) pick(meant(e.target))
    },
    true,
  )
  addEventListener(
    'keydown',
    function (e) {
      if (!on) return
      if (e.key === 'Escape') {
        stop(e)
        set(false)
        send({ f: 'left' })
      }
      if (e.key === 'Enter' && current) {
        stop(e)
        pick(current)
      }
    },
    true,
  )
  send({ f: 'page', page: location.pathname + location.search })
})()
