/* Runs inside the sandboxed prototype frame: the server inlines it into each prototype page.
   It stays inert until the Design view turns editing on. */
(function () {
  var editing = false, selected = null, originals = new Map(), texts = new Map(), tokenNames = []
  var post = function (m) { parent.postMessage(Object.assign({ factory: 1 }, m), '*') }
  var byFid = function (fid) { return document.querySelector('[data-fid="' + CSS.escape(fid) + '"]') }
  var style = document.createElement('style')
  style.textContent = '[data-factory-sel]{outline:2px solid #2f6fd0 !important;outline-offset:1px !important}' +
    '[data-factory-hover]{outline:1px dashed #2f6fd0 !important;outline-offset:1px !important}'
  document.head.appendChild(style)

  function label(el) {
    var t = el.tagName.toLowerCase()
    var names = { h1: 'Heading', h2: 'Heading', h3: 'Heading', p: 'Text', a: 'Link', button: 'Button', input: 'Field',
      img: 'Image', nav: 'Navigation', header: 'Header', footer: 'Footer', ul: 'List', ol: 'List', li: 'List item',
      form: 'Form', span: 'Text', b: 'Text', strong: 'Text', em: 'Text', div: 'Group', table: 'Table', section: 'Section', main: 'Main', label: 'Label' }
    var tag = el.labels && el.labels[0] ? el.labels[0].textContent : t === 'div' || t === 'section' ? (el.querySelector('h1,h2,h3,legend,th') || {}).textContent : ''
    var own = (el.getAttribute('aria-label') || tag || el.placeholder || (el.children.length ? '' : el.textContent) || '').trim().slice(0, 32)
    return (names[t] || el.getAttribute('data-fid')) + (own ? ': ' + own : '')
  }
  function ancestors(el) {
    var out = []
    for (var n = el; n; n = n.parentElement) if (n.hasAttribute && n.hasAttribute('data-fid')) out.unshift({ fid: n.getAttribute('data-fid'), label: label(n) })
    return out
  }
  function tree() {
    return Array.prototype.map.call(document.querySelectorAll('[data-fid]'), function (el) {
      return { fid: el.getAttribute('data-fid'), label: label(el), depth: ancestors(el).length - 1 }
    })
  }
  var PROPS = ['font-size', 'font-weight', 'color', 'background-color', 'padding', 'margin', 'gap', 'border-radius', 'border', 'box-shadow', 'opacity', 'width', 'height', 'text-align']
  function describe(el) {
    var cs = getComputedStyle(el), computed = {}
    PROPS.forEach(function (p) {
      var v = cs.getPropertyValue(p)
      if (!v && p === 'border') v = cs.borderTopWidth + ' ' + cs.borderTopStyle + ' ' + cs.borderTopColor
      if (!v && (p === 'padding' || p === 'margin')) v = [cs[p + 'Top'], cs[p + 'Right'], cs[p + 'Bottom'], cs[p + 'Left']].join(' ')
      computed[p] = v
    })
    return { f: 'selected', fid: el.getAttribute('data-fid'), path: ancestors(el), computed: computed,
      text: el.children.length === 0 && !/^(input|img|br|hr|select|textarea)$/i.test(el.tagName) ? el.textContent : null }
  }
  function select(el) {
    if (selected) selected.removeAttribute('data-factory-sel')
    selected = el
    if (!el) return post({ f: 'selected', fid: null })
    el.setAttribute('data-factory-sel', '')
    post(describe(el))
  }
  var current = { edits: [], tokens: {} }
  function apply(edits, tokens) {
    current = { edits: edits, tokens: tokens }
    originals.forEach(function (css, el) { if (css === null) el.removeAttribute('style'); else el.setAttribute('style', css) })
    // Put text back only if it is still ours: the prototype's own script may have written since.
    texts.forEach(function (t, el) { if (el.textContent === t.set) el.textContent = t.was })
    originals.clear(); texts.clear()
    tokenNames.forEach(function (n) { document.documentElement.style.removeProperty(n) })
    tokenNames = Object.keys(tokens)
    tokenNames.forEach(function (n) { document.documentElement.style.setProperty(n, tokens[n]) })
    edits.forEach(function (e) {
      var el = byFid(e.fid); if (!el) return
      originals.set(el, el.getAttribute('style'))
      Object.keys(e.styles).forEach(function (k) { el.style.setProperty(k, e.styles[k], 'important') })
      if (typeof e.text === 'string' && el.children.length === 0) { texts.set(el, { was: el.textContent, set: e.text }); el.textContent = e.text }
    })
  }
  addEventListener('message', function (ev) {
    if (ev.source !== parent || !ev.data || ev.data.factory !== 1) return
    var m = ev.data
    if (m.f === 'mode') { editing = m.edit; document.documentElement.setAttribute('data-factory-mode', editing ? 'edit' : 'use'); if (!editing && selected) selected.removeAttribute('data-factory-sel'); else if (selected) selected.setAttribute('data-factory-sel', '') }
    if (m.f === 'select') select(m.fid ? byFid(m.fid) : null)
    if (m.f === 'apply') { apply(m.edits, m.tokens); watcher.takeRecords() }
  })
  addEventListener('click', function (e) {
    if (!editing) { if (e.target.closest && e.target.closest('a[href]')) e.preventDefault(); return }
    e.preventDefault(); e.stopPropagation()
    select(e.target.closest('[data-fid]'))
  }, true)
  addEventListener('submit', function (e) { e.preventDefault() }, true)
  addEventListener('mouseover', function (e) {
    var prev = document.querySelector('[data-factory-hover]'); if (prev) prev.removeAttribute('data-factory-hover')
    var el = editing && e.target.closest && e.target.closest('[data-fid]'); if (el) el.setAttribute('data-factory-hover', '')
  })
  addEventListener('keydown', function (e) { if (e.key === 'Escape') select(null) })
  // The prototype may render from its own script at any time: keep edits, selection and the tree in step.
  var queued = false, lastTree = ''
  var watcher = new MutationObserver(function () {
    if (queued) return
    queued = true
    requestAnimationFrame(function () {
      queued = false
      watcher.disconnect()
      apply(current.edits, current.tokens)
      if (selected && !selected.isConnected) {
        var again = byFid(selected.getAttribute('data-fid'))
        selected = again
        if (again && editing) again.setAttribute('data-factory-sel', '')
        post(again ? Object.assign(describe(again), { refresh: true }) : { f: 'selected', fid: null })
      }
      var next = tree()
      if (JSON.stringify(next) !== lastTree) { lastTree = JSON.stringify(next); post({ f: 'tree', tree: next }) }
      watch()
    })
  })
  var watch = function () { watcher.observe(document.body, { childList: true, subtree: true, characterData: true }) }
  var ready = function () { var t = tree(); lastTree = JSON.stringify(t); post({ f: 'ready', tree: t }); watch() }
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', ready); else ready()
})()
