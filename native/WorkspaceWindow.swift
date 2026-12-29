import AppKit
import UniformTypeIdentifiers
import WebKit

@MainActor
final class WorkspaceWindow: NSObject, WKScriptMessageHandler, WKUIDelegate, WKNavigationDelegate,
  NSWindowDelegate
{
  static let shared = WorkspaceWindow()
  private var panel: NSWindow?
  private var model: Model?
  func open(_ model: Model, inbox: Bool = false) {
    if let panel {
      if inbox, let web = panel.contentView as? WKWebView {
        web.evaluateJavaScript(
          "window.dispatchEvent(new Event('centra-inbox'))", completionHandler: nil)
      }
      panel.makeKeyAndOrderFront(nil)
      NSApp.activate(ignoringOtherApps: true)
      return
    }
    guard let file = Bundle.main.url(forResource: "index", withExtension: "html") else { return }
    self.model = model
    let config = WKWebViewConfiguration()
    if inbox {
      config.userContentController.addUserScript(
        WKUserScript(
          source: "location.hash='notifications'", injectionTime: .atDocumentStart,
          forMainFrameOnly: true))
    }
    config.websiteDataStore = .nonPersistent()
    config.userContentController.add(self, name: "centra")
    let web = WKWebView(frame: .zero, configuration: config)
    web.navigationDelegate = self
    web.uiDelegate = self
    let window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: 1100, height: 750),
      styleMask: [.titled, .closable, .resizable, .miniaturizable], backing: .buffered, defer: false
    )
    window.isReleasedWhenClosed = false
    window.title = "Centra"
    window.contentView = web
    window.delegate = self
    window.center()
    #if !CENTRA_QA
      window.makeKeyAndOrderFront(nil)
      NSApp.activate(ignoringOtherApps: true)
    #endif
    panel = window
    web.loadFileURL(file, allowingReadAccessTo: file)
  }
  func windowWillClose(_ notification: Notification) {
    panel = nil
    if let model, !model.token.isEmpty { model.perform("retry") }
    model = nil
  }
  #if CENTRA_QA
    var disconnected = false
    func testEdit() async throws -> Bool {
      guard let web = panel?.contentView as? WKWebView else { return false }
      _ = try await web.evaluateJavaScript(
        """
        void fetch('https://api.centraa.cv/items',{method:'POST',body:JSON.stringify({kind:'Projects',title:'Offline project'})}).then(r=>window.testSaved=r.ok).catch(e=>window.testFailure=e.message)
        """)
      for _ in 0..<80 {
        if let result = try await web.evaluateJavaScript(
          "window.testSaved || window.testFailure || false") as? Bool
        {
          if result { return true }
        } else {
          return false
        }
        try await Task.sleep(nanoseconds: 100_000_000)
      }
      return false
    }
    func testDashboard(_ label: String = "Open tasks") async throws -> Bool {
      guard let web = panel?.contentView as? WKWebView else { return false }
      for _ in 0..<80 {
        if let result = try? await web.evaluateJavaScript(
          "document.body.innerText.includes('\(label)')") as? Bool, result
        {
          return true
        }
        try await Task.sleep(nanoseconds: 100_000_000)
      }
      return false
    }
  #endif
  func close() { panel?.close() }
  func webView(
    _ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    let url = action.request.url
    let allowed =
      action.targetFrame?.isMainFrame == true
      ? url?.absoluteString.components(separatedBy: "#").first
        == Bundle.main.url(forResource: "index", withExtension: "html")?.absoluteString
      : url?.scheme == "blob"
    decisionHandler(allowed ? .allow : .cancel)
  }
  func userContentController(
    _ controller: WKUserContentController, didReceive message: WKScriptMessage
  ) {
    guard message.frameInfo.isMainFrame, let web = message.webView, web === panel?.contentView,
      let model, !model.token.isEmpty,
      let raw = message.body as? String,
      let obj = try? JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: Any]
    else { return }
    if let visit = obj["visit"] as? String, let url = URL(string: visit),
      ["https", "http"].contains(url.scheme), url.host != nil, url.user == nil, url.password == nil
    {
      NSWorkspace.shared.open(url)
      return
    }
    if obj["close"] as? Bool == true {
      close()
      return
    }
    if let name = obj["save"] as? String, let encoded = obj["data"] as? String,
      let data = Data(base64Encoded: encoded)
    {
      let save = NSSavePanel()
      save.nameFieldStringValue = (name as NSString).lastPathComponent
      if save.runModal() == .OK, let dest = save.url {
        do { try data.write(to: dest, options: .atomic) } catch { NSAlert(error: error).runModal() }
      }
      return
    }
    guard let id = obj["id"] as? Int, let path = obj["path"] as? String,
      let method = obj["method"] as? String, ["GET", "POST", "DELETE"].contains(method),
      path.range(
        of:
          "^/(local|automation|items|checks|stats|traffic|settings|history|habits|notifications|transfer|verify-site|providers|unlock|vault|sessions|email|import|extract)([/?]|$)",
        options: .regularExpression) != nil, !path.contains(".."), let text = obj["body"] as? String
    else { return }
    let binary = obj["binary"] as? Bool == true
    let data: Data? = text.isEmpty ? nil : (binary ? Data(base64Encoded: text) : Data(text.utf8))
    Task {
      var code = 200
      var result = Data()
      do {
        if path == "/local" {
          if method == "POST" {
            let previous = model.workspace
            model.workspace = text
            do { try model.persist() } catch {
              model.workspace = previous
              throw error
            }
          }
          if model.workspace == "{}" {
            result = try JSONEncoder().encode([
              "items": model.entries.filter {
                !["Accounts", "Finance", "Budgets", "Bills", "Subscriptions", "Goals", "Vault"]
                  .contains($0.kind)
              }
            ])
          } else {
            result = Data(model.workspace.utf8)
          }
        } else {
          #if CENTRA_QA
            if disconnected { throw URLError(.notConnectedToInternet) }
          #endif
          result = try await model.call(path, data, binary, method)
        }
      } catch let failure as Model.HTTPFailure {
        code = failure.status
        result = failure.data
      } catch { code = path == "/local" ? 507 : 503 }
      if code == 401 {
        close()
        return
      }
      _ = try? await web.evaluateJavaScript(
        "window.centraResult(\(id),\(code),'\(result.base64EncodedString())')")
    }
  }
  func webView(
    _ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
    initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void
  ) {
    let alert = NSAlert()
    alert.messageText = message
    alert.addButton(withTitle: "Continue")
    alert.addButton(withTitle: "Cancel")
    completionHandler(alert.runModal() == .alertFirstButtonReturn)
  }
  func webView(
    _ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String,
    defaultText: String?, initiatedByFrame frame: WKFrameInfo,
    completionHandler: @escaping (String?) -> Void
  ) {
    let alert = NSAlert()
    let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 300, height: 28))
    alert.messageText = prompt
    alert.accessoryView = field
    alert.addButton(withTitle: "Continue")
    alert.addButton(withTitle: "Cancel")
    alert.window.initialFirstResponder = field
    completionHandler(alert.runModal() == .alertFirstButtonReturn ? field.stringValue : nil)
  }
  func webView(
    _ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
    initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void
  ) {
    let alert = NSAlert()
    alert.messageText = message
    alert.runModal()
    completionHandler()
  }
  func webView(
    _ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
    initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void
  ) {
    let picker = NSOpenPanel()
    completionHandler(picker.runModal() == .OK ? picker.urls : nil)
  }
}
