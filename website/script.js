/*
 * The demo in the opening view. Without this script the page shows it as a still picture:
 * the list open and the video arriving. With it, the button and the list act as the real
 * ones do, and the row in the app's list runs. Nothing is requested and nothing is saved.
 *
 * Plain JavaScript: a function's return type cannot be written down here.
 */
/* eslint-disable @typescript-eslint/explicit-function-return-type */
;(() => {
  const demo = document.getElementById('demo')
  const player = document.getElementById('demo-player')
  const button = document.getElementById('dv-button')
  const rows = document.getElementById('demo-rows')
  const rowTemplate = document.getElementById('demo-row')
  const slot = document.getElementById('demo-slot')
  const active = document.getElementById('demo-active')
  /** What a screen reader is told. It is always in the page, so that no change is missed. */
  const status = document.getElementById('demo-status')

  const KB = 1024
  const MB = KB * 1024
  const SEPARATOR = ' · '
  const TITLE = 'Walk in the hills'
  const CHOICES = [
    { label: '1080p', bytes: 58 * MB },
    { label: '720p', bytes: 31 * MB },
    { label: '480p', bytes: 17 * MB }
  ]
  /** How long the list shows each of its notes. The real one waits for the page and the app. */
  const LOOKING_MS = 650
  const STARTING_MS = 450
  const STARTED_MS = 1500
  /** The app's list has room for this many rows here. */
  const ROOM = 2

  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const noHover = window.matchMedia('(hover: none)').matches
  const TICK_MS = calm ? 900 : 300
  /** Bytes a second, about. */
  const SPEED = 6.4 * MB

  /* The app's own way of writing sizes, speeds and the time left. */
  function formatBytes(n) {
    if (Math.round(n / KB) < 1024) return `${Math.round(n / KB)} KB`
    const mb = n / MB
    return `${mb < 9.95 ? mb.toFixed(1) : Math.round(mb)} MB`
  }

  function factsOf(done, total, speed) {
    const facts = [`${formatBytes(done)} of ${formatBytes(total)}`]
    if (speed > 0) {
      facts.push(`${formatBytes(speed)}/s`, `${Math.ceil((total - done) / speed)} s left`)
    }
    return [...facts, '1 connection'].join(SEPARATOR)
  }

  function make(tag, className, text = '') {
    const element = document.createElement(tag)
    element.className = className
    element.textContent = text
    return element
  }

  const frame = button.parentElement
  let list = document.getElementById('dv-list')
  /** Goes up with everything that makes a timer still on its way one to take no notice of. */
  let turn = 0
  /** The list shows a note and goes on by itself. */
  let waiting = false
  let started = 0

  /** Puts these elements in the list under the button. Without any the list closes. */
  function setList(...content) {
    const hadFocus = list !== null && list.contains(document.activeElement)
    list?.remove()
    list = null
    if (content.length > 0) {
      list = make('div', 'dv-list')
      list.append(...content)
      frame.append(list)
    }
    demo.dataset.state = list === null ? 'idle' : 'open'
    button.setAttribute('aria-expanded', String(list !== null))
    // What had the focus is gone. The keys go on from the button.
    if (hadFocus) button.focus()
  }

  function closeList() {
    turn += 1
    waiting = false
    setList()
  }

  /** Shows a note in the list, and goes on after a while unless the list was closed. */
  function note(text, ms, then) {
    turn += 1
    const mine = turn
    waiting = true
    setList(make('p', 'dv-note', text))
    window.setTimeout(() => {
      if (mine === turn) then()
    }, ms)
  }

  function showChoices() {
    waiting = false
    const lines = CHOICES.map((choice, index) => {
      const line = [choice.label, 'MP4', formatBytes(choice.bytes)].join(SEPARATOR)
      const row = make('button', index === 0 ? 'dv-row is-preferred' : 'dv-row', line)
      row.type = 'button'
      row.addEventListener('click', () => pick(choice))
      return row
    })
    setList(make('p', 'dv-title', TITLE), ...lines)
    status.textContent = `The list is open. ${CHOICES.length} qualities for ${TITLE}.`
  }

  function pick(choice) {
    // The download starts even if the list is closed before it says so.
    window.setTimeout(() => startDownload(choice), STARTING_MS)
    note('Starting…', STARTING_MS, () => note('Download started', STARTED_MS, closeList))
  }

  function showActive() {
    const running = rows.querySelectorAll('.pill-running').length
    active.textContent = running > 0 ? `${running} active` : 'Idle'
  }

  /** Puts a running row at the end of the app's list, as the app does, and lets it run. */
  function startDownload({ bytes: total }) {
    const row = rowTemplate.cloneNode(true)
    const facts = row.querySelector('.dm-facts')
    const bar = row.querySelector('.dm-progress')
    const pill = row.querySelector('.dm-pill')
    // The next file of the same name gets a number, as in the app.
    const name = `${TITLE}${started > 0 ? ` (${started})` : ''}.mp4`
    started += 1
    let done = 0

    function draw(speed) {
      const percent = `${Math.floor((done / total) * 100)}%`
      facts.textContent = factsOf(done, total, speed)
      bar.firstElementChild.style.width = percent
      pill.textContent = percent
    }

    function finish() {
      facts.textContent = [formatBytes(total), 'saved to Video'].join(SEPARATOR)
      bar.remove()
      pill.textContent = 'Done'
      pill.className = 'dm-pill pill-done'
      showActive()
      status.textContent = `${name} is done. This was a demo: nothing was downloaded.`
    }

    function tick() {
      // Newer rows can have pushed this one out.
      if (!row.isConnected) return
      const speed = SPEED * (0.84 + Math.random() * 0.32)
      done += (speed * TICK_MS) / 1000
      if (done >= total) {
        finish()
        return
      }
      draw(speed)
      window.setTimeout(tick, TICK_MS)
    }

    row.removeAttribute('id')
    row.querySelector('.dm-name').textContent = name
    draw(0)
    slot.remove()
    // The oldest row makes room, one that is done before one that still runs.
    if (rows.children.length >= ROOM) {
      const done = rows.querySelector('.pill-done')?.parentElement
      ;(done ?? rows.firstElementChild).remove()
    }
    rows.append(row)
    showActive()
    status.textContent = `${name} is in the app’s list and runs. This is a demo: nothing is downloaded.`
    window.setTimeout(tick, TICK_MS)
  }

  /* From the still picture to the start: no list, no video in the app, a button to press. */
  rowTemplate.remove()
  slot.hidden = false
  showActive()
  setList()
  demo.querySelector('.demo-stage').inert = false
  demo.classList.add('is-ready')

  button.addEventListener('click', () => {
    if (waiting) return
    status.textContent = ''
    if (list === null) note('Looking for video…', LOOKING_MS, showChoices)
    else closeList()
  })

  // As the real button: a press does not take the focus from where it was.
  frame.addEventListener('mousedown', (event) => event.preventDefault())

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && list !== null) closeList()
  })
  document.addEventListener('pointerdown', (event) => {
    if (list !== null && !frame.contains(event.target)) closeList()
  })
  // The keyboard went on to the rest of the page: the list does not stay behind.
  frame.addEventListener('focusout', ({ relatedTarget }) => {
    if (list !== null && relatedTarget !== null && !frame.contains(relatedTarget)) closeList()
  })

  /*
   * Where nothing hovers, and where motion is not wanted, the button is simply there. Elsewhere
   * it is there until the pointer has been on the player once, so that one knows where to
   * point. From then on it comes and goes with the pointer or the keyboard, as the real one does.
   */
  demo.classList.add('is-shown')
  if (!calm && !noHover) {
    const leave = ({ pointerType }) => {
      if (pointerType !== 'mouse') return
      demo.classList.remove('is-shown')
      player.removeEventListener('pointerleave', leave)
    }
    player.addEventListener('pointerleave', leave)
    // A finger or a pen on a computer that also has a mouse: the button stays.
    player.addEventListener('pointerdown', ({ pointerType }) => {
      if (pointerType === 'mouse') return
      player.removeEventListener('pointerleave', leave)
      demo.classList.add('is-shown')
    })
  }
})()
