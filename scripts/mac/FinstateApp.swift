// Finstate.app (macOS): et rigtigt Mac-vindue med Finstate – i stedet for et browservindue.
//
// Bygges af make-app.sh med swiftc (Xcodes kommandolinjeværktøjer). Appen ejer selv sit vindue, så
//   • cmd+tab og klik på ikonet i Dock viser Finstate-vinduet (og åbner det igen, hvis du har lukket det),
//   • cmd+Q afslutter Finstate helt – også serveren – og prikken under ikonet forsvinder.
// Serveren startes af finstate-launch.sh (kører kun på 127.0.0.1). Touch ID/adgangskode og engangskoden til
// applåsen klares også af scriptet ("unlock-url"); appen indlæser blot adressen, det giver.
// Siden vises med WebKit (samme motor som Safari). Links til andre sider (fx Yahoo Finance) åbnes i din browser;
// bank-login hos Enable Banking foregår i vinduet, så du kommer direkte tilbage.

import Cocoa
import WebKit

final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
  let launcher: String
  var window: NSWindow!
  var web: WKWebView!
  var base: URL?
  var unlocking = false
  var loadedOnce = false
  var downloadTargets: [ObjectIdentifier: URL] = [:]

  init(launcher: String) {
    self.launcher = launcher
    super.init()
  }

  // MARK: - launcher-scriptet

  /// Kør finstate-launch.sh med argumenterne. Giver (exitkode, stdout, stderr).
  /// nonisolated: kaldes fra en baggrundstråd (inBackground), og klassen bliver @MainActor via NSApplicationDelegate.
  nonisolated func runLauncher(_ args: [String]) -> (code: Int32, out: String, err: String) {
    let p = Process()
    p.executableURL = URL(fileURLWithPath: "/bin/bash")
    p.arguments = [launcher] + args
    let out = Pipe(), err = Pipe()
    p.standardOutput = out
    p.standardError = err
    do { try p.run() } catch { return (127, "", error.localizedDescription) }
    let o = out.fileHandleForReading.readDataToEndOfFile()
    let e = err.fileHandleForReading.readDataToEndOfFile()
    p.waitUntilExit()
    let trim = { (d: Data) in String(decoding: d, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines) }
    return (p.terminationStatus, trim(o), trim(e))
  }

  func inBackground(_ args: [String], then done: @escaping (Int32, String, String) -> Void) {
    DispatchQueue.global(qos: .userInitiated).async {
      let r = self.runLauncher(args)
      DispatchQueue.main.async { done(r.code, r.out, r.err) }
    }
  }

  // MARK: - opstart

  func applicationDidFinishLaunching(_ notification: Notification) {
    buildMenu()
    buildWindow()
    showMessage("Starter Finstate …")
    NSApp.activate(ignoringOtherApps: true)
    unlock(firstStart: true)
  }

  /// Start serveren om nødvendigt, godkend med Touch ID (hvis applåsen er slået til) og indlæs Finstate.
  func unlock(firstStart: Bool = false) {
    if unlocking { return }
    unlocking = true
    inBackground(["unlock-url"]) { code, out, err in
      self.unlocking = false
      if code == 0, let url = URL(string: out.components(separatedBy: "\n").last ?? out) {
        var c = URLComponents(url: url, resolvingAgainstBaseURL: false)
        c?.path = ""
        c?.query = nil
        self.base = c?.url
        _ = self.web.load(URLRequest(url: url))
        return
      }
      if err == "Annulleret" {
        // Annulleret ved første start: så starter Finstate ikke (som før).
        if firstStart && !self.loadedOnce { NSApp.terminate(nil) }
        return
      }
      self.alert("Finstate kunne ikke starte", err.isEmpty ? "Ukendt fejl (kode \(code))." : err)
      if firstStart && !self.loadedOnce { NSApp.terminate(nil) }
    }
  }

  /// Er vinduet låst (eller ikke låst op endnu)? Så spørg om Touch ID igen.
  func unlockIfLocked() {
    guard let base = base, web.url?.host == base.host, web.url?.port == base.port else {
      if base == nil { unlock() }
      return
    }
    web.callAsyncJavaScript(
      "const r = await fetch('/api/app/ping', { cache: 'no-store' }); return r.ok ? await r.json() : null;",
      arguments: [:], in: nil, in: .page
    ) { result in
      switch result {
      case .success(let v):
        if let d = v as? [String: Any], (d["lock"] as? Bool) == true, (d["unlocked"] as? Bool) != true { self.unlock() }
      case .failure:
        self.unlock()   // serveren svarer ikke (fx efter en opdatering) – start den igen
      }
    }
  }

  // MARK: - vindue og menu

  func buildWindow() {
    let cfg = WKWebViewConfiguration()
    cfg.websiteDataStore = .default()
    cfg.userContentController.add(self, name: "finstate")
    // window.print() findes ikke i WebKit på Mac – send det videre til appen.
    let printShim = WKUserScript(
      source: "window.print = function () { window.webkit.messageHandlers.finstate.postMessage('print'); };",
      injectionTime: .atDocumentStart, forMainFrameOnly: true)
    cfg.userContentController.addUserScript(printShim)
    if #available(macOS 12.3, *) { cfg.preferences.isElementFullscreenEnabled = true }

    web = WKWebView(frame: NSRect(x: 0, y: 0, width: 1280, height: 860), configuration: cfg)
    web.navigationDelegate = self
    web.uiDelegate = self
    web.allowsBackForwardNavigationGestures = false
    web.autoresizingMask = [.width, .height]

    window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: 1280, height: 860),
      styleMask: [.titled, .closable, .miniaturizable, .resizable],
      backing: .buffered, defer: false)
    window.title = "Finstate"
    window.minSize = NSSize(width: 420, height: 480)
    window.isReleasedWhenClosed = false
    window.delegate = self
    window.contentView = web
    window.center()
    window.setFrameAutosaveName("FinstateMain")
    window.makeKeyAndOrderFront(nil)
  }

  func buildMenu() {
    let main = NSMenu()
    func item(_ title: String, _ action: Selector?, _ key: String, _ mods: NSEvent.ModifierFlags = [.command], target: AnyObject? = nil) -> NSMenuItem {
      let i = NSMenuItem(title: title, action: action, keyEquivalent: key)
      i.keyEquivalentModifierMask = mods
      if let t = target { i.target = t }
      return i
    }
    func submenu(_ title: String, _ items: [NSMenuItem]) -> NSMenuItem {
      let m = NSMenu(title: title)
      items.forEach { m.addItem($0) }
      let i = NSMenuItem(title: title, action: nil, keyEquivalent: "")
      i.submenu = m
      main.addItem(i)
      return i
    }
    _ = submenu("Finstate", [
      item("Om Finstate", #selector(NSApplication.orderFrontStandardAboutPanel(_:)), ""),
      .separator(),
      item("Lås Finstate", #selector(lockNow), "l", [.command, .control], target: self),
      .separator(),
      item("Skjul Finstate", #selector(NSApplication.hide(_:)), "h"),
      item("Skjul andre", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]),
      item("Vis alle", #selector(NSApplication.unhideAllApplications(_:)), ""),
      .separator(),
      item("Afslut Finstate", #selector(NSApplication.terminate(_:)), "q"),
    ])
    _ = submenu("Rediger", [
      item("Fortryd", Selector(("undo:")), "z"),
      item("Annullér fortryd", Selector(("redo:")), "z", [.command, .shift]),
      .separator(),
      item("Klip", #selector(NSText.cut(_:)), "x"),
      item("Kopiér", #selector(NSText.copy(_:)), "c"),
      item("Sæt ind", #selector(NSText.paste(_:)), "v"),
      item("Vælg alt", #selector(NSText.selectAll(_:)), "a"),
    ])
    _ = submenu("Vis", [
      item("Genindlæs", #selector(reload), "r", target: self),
      .separator(),
      item("Faktisk størrelse", #selector(zoomReset), "0", target: self),
      item("Zoom ind", #selector(zoomIn), "+", target: self),
      item("Zoom ud", #selector(zoomOut), "-", target: self),
      .separator(),
      item("Fuld skærm", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control]),
    ])
    let win = submenu("Vindue", [
      item("Minimér", #selector(NSWindow.performMiniaturize(_:)), "m"),
      item("Luk vindue", #selector(NSWindow.performClose(_:)), "w"),
      .separator(),
      item("Finstate", #selector(showWindow), "1", target: self),
    ])
    NSApp.mainMenu = main
    NSApp.windowsMenu = win.submenu
  }

  @objc func showWindow() {
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
  }
  @objc func reload() { _ = web.reload() }
  @objc func zoomReset() { web.pageZoom = 1 }
  @objc func zoomIn() { web.pageZoom = min(3, web.pageZoom + 0.1) }
  @objc func zoomOut() { web.pageZoom = max(0.5, web.pageZoom - 0.1) }
  @objc func lockNow() {
    web.evaluateJavaScript("fetch('/api/app/lock', { method: 'POST' }).then(() => location.reload())", completionHandler: nil)
  }

  func showMessage(_ text: String) {
    let html = """
      <!doctype html><meta charset="utf-8"><style>
      :root { color-scheme: light dark; } body { margin: 0; height: 100vh; display: grid; place-items: center;
      font: 600 15px -apple-system, system-ui, sans-serif; color: #4b5a50; background: #f4f1e8; }
      @media (prefers-color-scheme: dark) { body { background: #101712; color: #a9b8ad; } }
      </style><body>\(text)</body>
      """
    _ = web.loadHTMLString(html, baseURL: nil)
  }

  func alert(_ title: String, _ text: String) {
    let a = NSAlert()
    a.messageText = title
    a.informativeText = text
    a.alertStyle = .warning
    a.addButton(withTitle: "OK")
    a.runModal()
  }

  // MARK: - app-livscyklus

  /// Klik på ikonet i Dock (eller cmd+tab, når intet vindue er åbent): vis vinduet – og lås op, hvis det er låst.
  func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
    showWindow()
    unlockIfLocked()
    return true
  }

  /// cmd+tab til Finstate, mens vinduet er lukket: vis det igen.
  func applicationDidBecomeActive(_ notification: Notification) {
    if window != nil && !window.isVisible && !window.isMiniaturized { showWindow() }
  }

  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }

  /// cmd+Q: stop også serveren, så intet kører videre i baggrunden.
  func applicationWillTerminate(_ notification: Notification) {
    _ = runLauncher(["stop"])
  }

  // MARK: - beskeder fra siden

  func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
    guard let body = message.body as? String else { return }
    switch body {
    case "unlock": unlock()
    case "print":
      let op = web.printOperation(with: NSPrintInfo.shared)
      op.view?.frame = web.bounds
      op.runModal(for: window, delegate: nil, didRun: nil, contextInfo: nil)
    default: break
    }
  }

  // MARK: - navigation

  func isOurs(_ url: URL) -> Bool {
    guard let base = base else { return false }
    return (url.host == base.host || url.host == "localhost") && url.port == base.port
  }

  func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    guard let url = action.request.url else { return decisionHandler(.allow) }
    if #available(macOS 11.3, *), action.shouldPerformDownload { return decisionHandler(.download) }
    // Bankens tilbagesendelse rammer "localhost" – applåsens cookie hører til 127.0.0.1, så brug den.
    if url.host == "localhost", let base = base, url.port == base.port, var c = URLComponents(url: url, resolvingAgainstBaseURL: false) {
      c.host = base.host
      if let fixed = c.url { _ = webView.load(URLRequest(url: fixed)) }
      return decisionHandler(.cancel)
    }
    let scheme = url.scheme ?? ""
    if ["http", "https", "about", "blob", "data"].contains(scheme) { return decisionHandler(.allow) }
    NSWorkspace.shared.open(url)   // mailto: o.l.
    decisionHandler(.cancel)
  }

  func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
    if #available(macOS 11.3, *) {
      let disp = (response.response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Disposition") ?? ""
      if !response.canShowMIMEType || disp.lowercased().hasPrefix("attachment") { return decisionHandler(.download) }
    }
    decisionHandler(.allow)
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    if let u = webView.url, isOurs(u) { loadedOnce = true }
  }

  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
    // Serveren svarer ikke (fx lige efter en opdatering): start den igen og lås op.
    if let u = (error as NSError).userInfo[NSURLErrorFailingURLErrorKey] as? URL, isOurs(u) {
      showMessage("Starter Finstate igen …")
      unlock()
    }
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { _ = webView.reload() }

  /// Et link eller svar, der skal gemmes som fil (fx backup): gem det via WKDownload (se nederst).
  @available(macOS 11.3, *)
  func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = self }
  @available(macOS 11.3, *)
  func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { download.delegate = self }

  /// target=_blank / window.open: andre sider åbnes i din browser.
  func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
    if let url = action.request.url {
      if isOurs(url) { _ = webView.load(URLRequest(url: url)) } else { NSWorkspace.shared.open(url) }
    }
    return nil
  }

  // MARK: - dialoger fra siden (alert, confirm, prompt, vælg fil)

  func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
    let a = NSAlert()
    a.messageText = "Finstate"
    a.informativeText = message
    a.addButton(withTitle: "OK")
    a.beginSheetModal(for: window) { _ in completionHandler() }
  }

  func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
    let a = NSAlert()
    a.messageText = "Finstate"
    a.informativeText = message
    a.addButton(withTitle: "OK")
    a.addButton(withTitle: "Annullér")
    a.beginSheetModal(for: window) { r in completionHandler(r == .alertFirstButtonReturn) }
  }

  func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
    let a = NSAlert()
    a.messageText = "Finstate"
    a.informativeText = prompt
    let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 280, height: 24))
    field.stringValue = defaultText ?? ""
    a.accessoryView = field
    a.addButton(withTitle: "OK")
    a.addButton(withTitle: "Annullér")
    a.beginSheetModal(for: window) { r in completionHandler(r == .alertFirstButtonReturn ? field.stringValue : nil) }
  }

  func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
    let p = NSOpenPanel()
    p.allowsMultipleSelection = parameters.allowsMultipleSelection
    p.canChooseDirectories = parameters.allowsDirectories
    p.canChooseFiles = true
    p.beginSheetModal(for: window) { r in completionHandler(r == .OK ? p.urls : nil) }
  }
}

// MARK: - filer, du gemmer (backup, "Gem som fil")

@available(macOS 11.3, *)
extension AppDelegate: WKDownloadDelegate {
  func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
    let p = NSSavePanel()
    p.nameFieldStringValue = suggestedFilename
    p.directoryURL = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first
    p.beginSheetModal(for: window) { r in
      guard r == .OK, let url = p.url else { return completionHandler(nil) }
      try? FileManager.default.removeItem(at: url)   // NSSavePanel har allerede spurgt, om den må erstattes
      completionHandler(url)
    }
  }
}

// MARK: - start

let launcherPath = (Bundle.main.object(forInfoDictionaryKey: "FinstateLauncher") as? String) ?? ""
let app = NSApplication.shared
let delegate = AppDelegate(launcher: launcherPath)
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
