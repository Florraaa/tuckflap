const { app, BrowserWindow, Menu, dialog, ipcMain, shell } = require('electron')
const { execFile, spawn } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const MAC = process.platform === 'darwin', WIN = process.platform === 'win32'
if (WIN) app.setAppUserModelId('local.packaging-composer')
if (!process.env.COMPOSER_TEST && !app.requestSingleInstanceLock()) {
  app.quit()
  return
}

const TYPES = [{ name: 'Dielines', extensions: ['pdf', 'ai', 'svg', 'dxf'] }]
const DEV = process.env.COMPOSER_DEV_URL
const ICON = path.join(__dirname, '../build/icon.png')
let win = null, dirty = false, closing = false, watched = null, pending = null, docName = 'Packaging Composer', tmpSeq = 0
/** The page may only read or write paths the user picked through a dialog, a drop, or the file manager. */
const granted = new Set()
const grant = p => { const full = path.resolve(p); granted.add(full); return full }
const need = p => { if (typeof p !== 'string' || !granted.has(path.resolve(p))) throw new Error('That file was not opened by the user.'); return path.resolve(p) }
const send = (channel, ...args) => win?.webContents.send(channel, ...args)
const fileArg = argv => argv.slice(1).find(a => !a.startsWith('-') && /\.(pdf|ai|svg|dxf)$/i.test(a))
const syncTitle = () => {
  if (!win) return
  win.setTitle(MAC || docName === 'Packaging Composer' ? docName : `${dirty ? '• ' : ''}${docName} — Packaging Composer`)
}

function openPath(file) {
  if (!/\.(pdf|ai|svg|dxf)$/i.test(file)) return
  const full = grant(file)
  if (win && !win.webContents.isLoading()) { send('open', full); win.show() } else { pending = full; if (app.isReady() && !win) createWindow() }
}
app.on('open-file', (e, file) => { e.preventDefault(); openPath(file) })
app.on('second-instance', (_, argv) => {
  const f = fileArg(argv)
  if (f) openPath(f)
  if (win) { if (win.isMinimized()) win.restore(); win.focus() }
})

function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 980, minHeight: 620, show: !process.env.COMPOSER_TEST, backgroundColor: '#e4e6e5',
    ...(MAC ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 16, y: 16 } } : fs.existsSync(ICON) ? { icon: ICON } : {}),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true, backgroundThrottling: !process.env.COMPOSER_TEST },
  })
  if (DEV) win.loadURL(DEV); else win.loadFile(path.join(__dirname, '../dist/index.html'))
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', e => e.preventDefault())
  if (!MAC) win.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.control && input.shift && !input.alt && !input.meta && input.key.toLowerCase() === 'z') {
      e.preventDefault(); win?.webContents.redo(); send('menu', 'redo')
    }
  })
  win.on('close', e => {
    if (!dirty || closing || process.env.COMPOSER_TEST) return
    e.preventDefault()
    const pick = dialog.showMessageBoxSync(win, { type: 'warning', message: 'Save changes before closing?', detail: 'Your changes will be lost if you don’t save them.', buttons: ['Save', 'Cancel', 'Don’t Save'], defaultId: 0, cancelId: 1 })
    if (pick === 0) send('menu', 'save-close')
    if (pick === 2) { closing = true; send('menu', 'discard-close') }
  })
  win.on('closed', () => { win = null; dirty = closing = false; docName = 'Packaging Composer'; unwatch() })
}

const unwatch = () => { if (watched) fs.unwatchFile(watched); watched = null }

async function replaceFile(tmp, file) {
  for (let attempt = 0; ; attempt++) {
    try { await fs.promises.rename(tmp, file); return }
    catch (e) {
      if (!WIN || attempt >= 4 || !['EPERM', 'EBUSY', 'EACCES'].includes(e?.code)) throw e
      await new Promise(r => setTimeout(r, 50 * (attempt + 1)))
    }
  }
}

async function findWindowsIllustrator() {
  for (const root of [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean)) {
    const adobe = path.join(root, 'Adobe')
    try {
      const dirs = (await fs.promises.readdir(adobe, { withFileTypes: true }))
        .filter(d => d.isDirectory() && /^Adobe Illustrator/i.test(d.name))
        .map(d => d.name)
        .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
      for (const dir of dirs) {
        const exe = path.join(adobe, dir, 'Support Files', 'Contents', 'Windows', 'Illustrator.exe')
        if (fs.existsSync(exe)) return exe
      }
    } catch { /* folder absent */ }
  }
  return new Promise(resolve => execFile('reg.exe', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\Illustrator.exe', '/ve'], (err, stdout) => {
    const match = !err && stdout.match(/REG_(?:EXPAND_)?SZ\s+(.+)/i)
    const exe = match ? match[1].trim().replace(/^"|"$/g, '') : null
    resolve(exe && fs.existsSync(exe) ? exe : null)
  }))
}

async function openInIllustrator(file) {
  const target = need(file)
  if (MAC) return new Promise((res, rej) => execFile('/usr/bin/open', ['-b', 'com.adobe.illustrator', target], e => (e ? rej(new Error('Adobe Illustrator could not be opened.')) : res())))
  if (WIN) {
    const exe = await findWindowsIllustrator()
    if (!exe) throw new Error('Adobe Illustrator could not be opened.')
    return new Promise((res, rej) => {
      const child = spawn(exe, [target], { detached: true, stdio: 'ignore' })
      child.once('error', () => rej(new Error('Adobe Illustrator could not be opened.')))
      child.once('spawn', () => { child.unref(); res() })
    })
  }
  throw new Error('Adobe Illustrator could not be opened.')
}

const api = {
  ready: () => { const p = pending; pending = null; return p },
  choose: async () => { const r = await dialog.showOpenDialog(win, { filters: TYPES, properties: ['openFile'] }); return r.canceled ? null : grant(r.filePaths[0]) },
  chooseSave: async (name, ext) => {
    if (!/^[a-z]{3}$/.test(ext)) throw new Error('Unknown file type')
    const r = await dialog.showSaveDialog(win, { defaultPath: name, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] }); return r.canceled ? null : grant(r.filePath)
  },
  read: file => { const full = need(file); app.addRecentDocument(full); return fs.promises.readFile(full) },
  write: async (file, data) => {
    const full = need(file)
    const tmp = path.join(path.dirname(full), `.${path.basename(full)}.${process.pid}.${++tmpSeq}.tmp`)
    try { await fs.promises.writeFile(tmp, data); await replaceFile(tmp, full) } // never leaves a half-written file
    catch (e) { await fs.promises.rm(tmp, { force: true }); throw e }
    app.addRecentDocument(full)
  },
  watch: file => {
    unwatch()
    if (!file) return
    watched = need(file)
    // Polling survives editors that replace the file instead of rewriting it
    fs.watchFile(watched, { interval: 400 }, (now, was) => { if (now.mtimeMs && now.mtimeMs !== was.mtimeMs) send('changed', watched) })
  },
  dirty: v => { dirty = !!v; if (MAC) win?.setDocumentEdited(dirty); else syncTitle() },
  title: (name, file) => { docName = name; syncTitle(); if (MAC) win?.setRepresentedFilename(file ?? '') },
  close: () => { closing = true; win?.close() },
  ask: async (message, detail, buttons) => (await dialog.showMessageBox(win, { type: 'question', message, detail, buttons, defaultId: 0, cancelId: buttons.length - 1 })).response,
  illustrator: openInIllustrator,
  reveal: file => shell.showItemInFolder(need(file)),
}
for (const [name, fn] of Object.entries(api)) ipcMain.handle(name, (_, ...args) => fn(...args))
// A file dropped on the window: the preload resolves its real path from the drop itself
ipcMain.handle('dropped', (_, file) => openPath(file))

const item = (label, id, accelerator) => ({ label, accelerator, click: () => send('menu', id) })
/** Text fields get the native behaviour; the page ignores the message while one has focus. */
const edit = (label, id, accelerator, native) => ({ label, accelerator, click: () => { win?.webContents[native](); send('menu', id) } })
app.whenReady().then(() => {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(MAC ? [{ role: 'appMenu' }] : []),
    { label: 'File', submenu: [
      item('New Box…', 'new', 'CmdOrCtrl+N'), item('Open…', 'open', 'CmdOrCtrl+O'), ...(MAC ? [{ role: 'recentDocuments', label: 'Open Recent', submenu: [{ role: 'clearRecentDocuments' }] }] : []), { type: 'separator' },
      item('Save', 'save', 'CmdOrCtrl+S'), item('Save As…', 'save-as', 'Shift+CmdOrCtrl+S'), { type: 'separator' },
      item('Edit in Illustrator', 'illustrator', 'Shift+CmdOrCtrl+I'), item(MAC ? 'Show in Finder' : 'Show in Explorer', 'reveal'), { type: 'separator' },
      { label: 'Export 3D', submenu: [item('GLB…', 'export-glb', 'Shift+CmdOrCtrl+E'), item('OBJ…', 'export-obj'), item('STL…', 'export-stl')] }, { label: 'Export for Cutting', submenu: [item('DXF…', 'export-dxf'), item('SVG…', 'export-svg')] }, { label: 'Export Paper Template', submenu: [item('A4…', 'export-a4'), item('US Letter…', 'export-letter')] }, item('Export Picture…', 'export-png'), { type: 'separator' }, { role: MAC ? 'close' : 'quit' }] },
    { label: 'Edit', submenu: [edit('Undo', 'undo', 'CmdOrCtrl+Z', 'undo'), edit('Redo', 'redo', MAC ? 'Shift+Cmd+Z' : 'Ctrl+Y', 'redo'), { type: 'separator' }, edit('Cut', 'cut', 'CmdOrCtrl+X', 'cut'), edit('Copy', 'copy', 'CmdOrCtrl+C', 'copy'), edit('Paste', 'paste', 'CmdOrCtrl+V', 'paste'), item('Duplicate', 'duplicate', 'CmdOrCtrl+D'), edit('Select All', 'select-all', 'CmdOrCtrl+A', 'selectAll')] },
    { label: 'Drawing', submenu: [item('Split at Crossings', 'split'), item('Round Corner', 'fillet'), item('Mirror Left to Right', 'mirror-x'), item('Mirror Top to Bottom', 'mirror-y'), item('Rotate 90°', 'rotate'), { type: 'separator' }, item('Swap Mountain and Valley', 'swap'), item('Close Small Gaps', 'close-gaps')] },
    { label: 'View', submenu: [item('Zoom Sheet to Fit', 'fit', 'CmdOrCtrl+0'), item('Zoom In', 'zoom-in', 'CmdOrCtrl+Plus'), item('Zoom Out', 'zoom-out', 'CmdOrCtrl+-'), item('Fold or Unfold', 'play', 'CmdOrCtrl+Return'), { type: 'separator' }, item('Hold This Version for Comparison', 'compare-now'), item('Compare with File…', 'compare-file'), item('Stop Comparing', 'compare-off'), { type: 'separator' }, { role: 'togglefullscreen' }, { role: 'toggleDevTools' }] },
    ...(MAC ? [{ role: 'windowMenu' }] : []),
    { role: 'help', submenu: [
      item('How to Draw a Box in Illustrator', 'help'), item('Keyboard Shortcuts', 'keys'),
      ...(MAC ? [] : [{ type: 'separator' }, { label: 'About Packaging Composer', click: () => dialog.showMessageBox(win, { type: 'info', title: 'About Packaging Composer', message: 'Packaging Composer', detail: `Version ${app.getVersion()}\nDraw a dieline, fold it in 3D, save it as a machine-readable PDF.` }) }]),
    ] },
  ]))
  const initial = fileArg(process.argv)
  if (initial) pending = grant(initial)
  createWindow()
  app.on('activate', () => { if (!win) createWindow() })
})
app.on('window-all-closed', () => app.quit())
