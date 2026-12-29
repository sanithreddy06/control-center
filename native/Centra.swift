import CryptoKit
import Security
import ServiceManagement
import SwiftUI
import UniformTypeIdentifiers
import UserNotifications

final class AppDelegate: NSObject, NSApplicationDelegate, UNUserNotificationCenterDelegate {
  @MainActor static let sharedModel = Model()
  @MainActor func application(_ application: NSApplication, open urls: [URL]) {
    if urls.contains(where: { $0.absoluteString == "centra://notifications" }) { showInbox() }
  }
  @MainActor private func showInbox() {
    let model = Self.sharedModel
    model.module = "Notifications"
    if model.token.isEmpty {
      let alert = NSAlert()
      alert.messageText = "Sign in from the Centra menu bar to open notifications."
      alert.runModal()
      return
    }
    WorkspaceWindow.shared.open(model, inbox: true)
  }
  func userNotificationCenter(
    _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
    withCompletionHandler handler: @escaping () -> Void
  ) {
    Task { @MainActor in
      self.showInbox()
      handler()
    }
  }
  func applicationDidFinishLaunching(_ notification: Notification) {
    UNUserNotificationCenter.current().delegate = self
    if FileManager.default.fileExists(
      atPath: Bundle.main.bundleURL.appendingPathComponent("Contents/embedded.provisionprofile")
        .path)
    {
      NSApplication.shared.registerForRemoteNotifications()
    }
  }
  func application(
    _ application: NSApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data
  ) {
    TokenStore.shared.value = deviceToken.map { String(format: "%02x", $0) }.joined()
  }
  func userNotificationCenter(
    _ center: UNUserNotificationCenter, willPresent notification: UNNotification,
    withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
  ) { completionHandler([.banner, .sound]) }
}
final class TokenStore {
  static let shared = TokenStore()
  var value = ""
}
#if !CENTRA_QA
  @main struct Centra: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) var delegate
    var body: some Scene {
      MenuBarExtra("Centra", systemImage: "circle.hexagongrid") {
        Workspace().frame(width: 510, height: 660).padding()
      }.menuBarExtraStyle(.window)
    }
  }
#endif
struct Entry: Codable, Identifiable {
  var id: String
  var title: String
  var kind: String
  var detail: String
  var due: String
  var amount: Int
  var done: Int
  var updated: Int?
  var operation: String?
  var stage: String?
}
@MainActor final class Model: ObservableObject {
  @Published var email = ""
  @Published var password = ""
  @Published var token = ""
  @Published var title = ""
  @Published var query = ""
  @Published var message = ""
  @Published var entries: [Entry] = []
  @Published var busy = false
  private let session = URLSession(configuration: .ephemeral)
  private var cacheAccount: String {
    #if CENTRA_QA
      return "qa-" + cache.path
    #else
      return Bundle.main.object(forInfoDictionaryKey: "APIBase") as! String
    #endif
  }
  private var key: [String: Any] {
    [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: "cv.centraa.mac",
      kSecAttrAccount as String: cacheAccount,
    ]
  }
  private struct Snapshot: Codable {
    let token: String
    let entries: [Entry]
    let pending: [Entry]?
    var workspace: String?
  }
  private var cache: URL {
    #if CENTRA_QA
      URL(fileURLWithPath: ProcessInfo.processInfo.environment["CENTRA_TEST_CACHE"]!)
    #else
      FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("cv.centraa.mac.cache")
    #endif
  }
  init() {
    var query = key
    query[kSecReturnData as String] = true
    var item: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess,
      let data = item as? Data, let encrypted = try? Data(contentsOf: cache),
      let box = try? AES.GCM.SealedBox(combined: encrypted),
      let plain = try? AES.GCM.open(box, using: SymmetricKey(data: data)),
      let snapshot = try? JSONDecoder().decode(Snapshot.self, from: plain)
    else { return }
    token = snapshot.token
    entries = snapshot.entries
    workspace = snapshot.workspace ?? "{}"
    pending = snapshot.pending ?? []
    localSecret = SymmetricKey(data: data)
  }
  var workspace = "{}"
  var workspacePending: Bool {
    let state = try? JSONSerialization.jsonObject(with: Data(workspace.utf8)) as? [String: Any]
    return ((state?["queue"] as? [Any])?.count ?? 0) > 0
  }
  struct HTTPFailure: Error {
    let status: Int
    let data: Data
  }
  private var localSecret: SymmetricKey?
  func persist() throws {
    let secret = localSecret ?? SymmetricKey(size: .bits256)
    let plain = try JSONEncoder().encode(
      Snapshot(
        token: token,
        entries: entries.filter {
          !["Finance", "Bills", "Subscriptions", "Accounts", "Budgets", "Goals", "Vault"].contains(
            $0.kind)
        },
        pending: pending, workspace: workspace))
    let encrypted = try AES.GCM.seal(plain, using: secret).combined!
    var record = key
    record[kSecValueData as String] = secret.withUnsafeBytes { Data($0) }
    record[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
    if localSecret == nil {
      SecItemDelete(key as CFDictionary)
      guard SecItemAdd(record as CFDictionary, nil) == errSecSuccess else {
        throw URLError(.cannotCreateFile)
      }
      localSecret = secret
    }
    try encrypted.write(to: cache, options: .atomic)
  }
  func notifyDue() async {
    #if !CENTRA_QA
      let center = UNUserNotificationCenter.current()
      guard (try? await center.requestAuthorization(options: [.alert, .sound])) == true else {
        return
      }
      let fmt = DateFormatter()
      fmt.dateFormat = "yyyy-MM-dd"
      let today = fmt.string(from: Date())
      let due = entries.filter { $0.done == 0 && $0.due == today }
      guard !due.isEmpty else { return }
      let content = UNMutableNotificationContent()
      content.title = "Centra"
      content.body = "\(due.count) due today"
      try? await center.add(
        UNNotificationRequest(identifier: today, content: content, trigger: nil))
    #endif
  }
  struct Document: Decodable, Identifiable {
    let id: String
    let name: String
  }
  struct AlertItem: Decodable, Identifiable {
    let id: String
    let title: String
    let seen: Int
  }
  struct SiteStat: Decodable {
    let label: String?
    let visitors: Int
    let views: Int
  }
  @Published var documents: [Document] = []
  @Published var alerts: [AlertItem] = []
  @Published var locked = true
  var lockTask: Task<Void, Never>?
  @Published var report = ""
  @Published var account = ""
  func work(_ task: @escaping () async throws -> Void) {
    guard !busy else { return }
    busy = true
    Task {
      defer { busy = false }
      do { try await task() } catch {
        message = "Unable to complete request. Check connection, fields and access."
      }
    }
  }
  func section() {
    work { [self] in
      if self.module == "Settings" {
        struct Settings: Decodable { let settings: [String: String] }
        let data = try JSONDecoder().decode(Settings.self, from: await self.call("/settings"))
          .settings
        self.profile = data["name"] ?? ""
        self.emailAlerts = data["email"] != "off"
        self.pushAlerts = data["push"] != "off"
      } else if self.module == "Notifications" {
        self.alerts = try JSONDecoder().decode(
          [AlertItem].self, from: await self.call("/notifications"))
      } else if self.module == "Analytics" {
        struct Traffic: Decodable { let path: [SiteStat] }
        let data = try JSONDecoder().decode(Traffic.self, from: await self.call("/traffic"))
        self.report = data.path.map {
          ($0.label ?? "/") + " · " + String($0.views) + " views · " + String($0.visitors)
            + " visitors"
        }.joined(separator: "\n")
      } else if self.module == "Vault" {
        if self.locked {
          defer { self.password = "" }
          _ = try await self.call("/unlock", JSONEncoder().encode(["password": self.password]))
        }
        self.documents = try JSONDecoder().decode([Document].self, from: await self.call("/vault"))
        self.locked = false
        self.lockTask?.cancel()
        self.lockTask = Task { [weak self] in
          try? await Task.sleep(nanoseconds: 900_000_000_000)
          if !Task.isCancelled {
            self?.documents = []
            self?.locked = true
          }
        }
      }
    }
  }
  func pick(_ statement: Bool) {
    let panel = NSOpenPanel()
    panel.allowsMultipleSelection = false
    if statement {
      panel.allowedContentTypes =
        [.pdf, .commaSeparatedText]
        + ["xlsx", "tsv", "ofx", "qfx", "qif"].compactMap { UTType(filenameExtension: $0) }
    }
    guard panel.runModal() == .OK, let url = panel.url else { return }
    work {
      defer { url.stopAccessingSecurityScopedResource() }
      _ = url.startAccessingSecurityScopedResource()
      let bytes = try Data(contentsOf: url)
      guard bytes.count <= 8_388_608 else {
        self.message = "File exceeds 8 MB"
        return
      }
      if statement {
        let ext = url.pathExtension.lowercased()
        var csv = String(data: bytes, encoding: .utf8) ?? ""
        if ["pdf", "xlsx"].contains(ext) {
          let result = try await self.call("/extract/" + ext, bytes, true)
          csv = try JSONDecoder().decode([String: String].self, from: result)["csv"] ?? ""
        }
        var body: [String: Any] = ["csv": csv, "account": self.account]
        let result = try await self.call("/import", JSONSerialization.data(withJSONObject: body))
        struct Preview: Decodable {
          let count: Int
          let duplicates: [[String: String]]
        }
        let preview = try JSONDecoder().decode(Preview.self, from: result)
        let confirmation = NSAlert()
        confirmation.messageText =
          "Import \(preview.count) entries? Skip \(preview.duplicates.count) possible duplicates."
        confirmation.addButton(withTitle: "Import")
        confirmation.addButton(withTitle: "Cancel")
        guard confirmation.runModal() == .alertFirstButtonReturn else { return }
        body["commit"] = true
        _ = try await self.call("/import", JSONSerialization.data(withJSONObject: body))
        self.entries = try JSONDecoder().decode([Entry].self, from: await self.call("/items"))
        self.message = "Imported"
      } else {
        let name = url.lastPathComponent.addingPercentEncoding(
          withAllowedCharacters: .alphanumerics)!
        _ = try await self.call("/vault?name=" + name, bytes, true)
        self.documents = try JSONDecoder().decode([Document].self, from: await self.call("/vault"))
      }
    }
  }
  func download(_ doc: Document) {
    let panel = NSSavePanel()
    panel.nameFieldStringValue = doc.name
    guard panel.runModal() == .OK, let target = panel.url else { return }
    work { try await self.call("/vault/" + doc.id).write(to: target, options: .atomic) }
  }
  func call(_ path: String, _ body: Data? = nil, _ binary: Bool = false, _ method: String? = nil)
    async throws -> Data
  {
    let base = Bundle.main.object(forInfoDictionaryKey: "APIBase") as! String
    var r = URLRequest(url: URL(string: base + path)!)
    r.httpShouldHandleCookies = false
    r.httpMethod = method ?? (body == nil ? "GET" : "POST")
    r.httpBody = body
    r.setValue(
      binary ? "application/octet-stream" : "application/json", forHTTPHeaderField: "Content-Type")
    r.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
    let (data, response) = try await session.data(for: r)
    if (response as? HTTPURLResponse)?.statusCode == 401 {
      token = ""
      workspace = workspacePending ? workspace : "{}"
      entries = []
      try? persist()
      documents = []
      locked = true
      alerts = []
    }
    if method == nil && (response as? HTTPURLResponse)?.statusCode == 409 { conflict = true }
    guard (response as? HTTPURLResponse)?.statusCode == 200 else {
      throw HTTPFailure(status: (response as? HTTPURLResponse)?.statusCode ?? 503, data: data)
    }
    return data
  }
  @Published var profile = ""
  @Published var emailAlerts = true
  @Published var pushAlerts = true
  @Published var module = "Today" {
    didSet {
      if module != "Vault" {
        documents = []
        locked = true
        password = ""
      }
    }
  }
  @Published var detail = ""
  @Published var amount = ""
  @Published var due = ""
  @Published var pending: [Entry] = []
  @Published var editing: Entry?
  @Published var conflict = false
  func perform(_ action: String = "", _ item: Entry? = nil) {
    guard !busy else { return }
    busy = true
    message = ""
    Task {
      defer { busy = false }
      do {
        let encoder = JSONEncoder()
        if action == "login" {
          let result = try await call(
            "/login", encoder.encode(["email": email, "password": password]))
          password = ""
          guard let session = try JSONDecoder().decode([String: String].self, from: result)["token"]
          else { throw URLError(.cannotParseResponse) }
          token = session
        } else if action == "logout" {
          guard pending.isEmpty && !workspacePending else {
            message = "Sync pending changes before signing out."
            return
          }
          _ = try? await call("/logout", Data("{}".utf8))
          SecItemDelete(key as CFDictionary)
          try? FileManager.default.removeItem(at: cache)
          documents = []
          alerts = []
          locked = true
          report = ""
          password = ""
          profile = ""
          account = ""
          due = ""
          amount = ""
          workspace = "{}"
          localSecret = nil
          entries = []
          #if !CENTRA_QA
            WorkspaceWindow.shared.close()
          #endif
          token = ""
          query = ""
          title = ""
          detail = ""
          editing = nil
          return
        } else if action == "copy", !pending.isEmpty {
          pending[0].id = ""
          pending[0].operation = UUID().uuidString
          conflict = false
          try persist()
        } else if action == "add" || item != nil {
          var record =
            item ?? editing
            ?? Entry(
              id: "", title: title, kind: module, detail: detail, due: due, amount: 0, done: 0)
          if item != nil {
            record.done = 1 - record.done
            record.stage = record.done == 1 ? "Done" : "Active"
          } else {
            record.title = title
            record.detail = detail
            record.due = due
            if !amount.isEmpty {
              guard let value = Decimal(string: amount, locale: Locale(identifier: "en_US_POSIX")),
                abs(value) < 100_000_000_000
              else {
                message = "Invalid amount"
                return
              }
              record.amount = NSDecimalNumber(decimal: value * 100).intValue
            }
          }
          record.operation = UUID().uuidString
          if !["Finance", "Bills", "Subscriptions", "Accounts", "Budgets", "Goals", "Vault"]
            .contains(record.kind)
          {
            pending.append(record)
            try persist()
          } else {
            _ = try await call("/items", encoder.encode(record))
          }
          if item == nil {
            title = ""
            detail = ""
            amount = ""
            due = ""
            editing = nil
          }
        }
        while let record = pending.first {
          _ = try await call("/items", encoder.encode(record))
          pending.removeFirst()
          try persist()
        }
        entries = try JSONDecoder().decode([Entry].self, from: await call("/items"))
        try persist()
        if !TokenStore.shared.value.isEmpty {
          _ = try? await call(
            "/devices", encoder.encode(["platform": "mac", "token": TokenStore.shared.value]))
        }
        message = "Synced"
        if action == "login" || action == "" { await notifyDue() }
      } catch {
        message =
          conflict
          ? "Record changed elsewhere. Save as a copy to keep both."
          : "Sync failed. Check sign-in or connection."
      }
    }
  }
}
struct Workspace: View {
  @ObservedObject private var model = AppDelegate.sharedModel
  let modules =
    "Today Settings Tasks Notes Projects Habits Calendar Exams Bookmarks Knowledge Domains Sites Finance Budgets Goals Reminders Accounts Bills Subscriptions Milestones Vault Notifications Analytics"
    .components(separatedBy: " ")
  var body: some View {
    VStack(alignment: .leading, spacing: 14) {
      HStack {
        Text("Centra").font(.largeTitle.bold())
        Spacer()
        Button("Launch at login") {
          do {
            if SMAppService.mainApp.status == .enabled {
              try SMAppService.mainApp.unregister()
            } else {
              try SMAppService.mainApp.register()
            }
            model.message =
              SMAppService.mainApp.status == .enabled
              ? "Login launch enabled" : "Login launch disabled or awaiting approval"
          } catch { model.message = "Check Login Items in System Settings" }
        }
        Button("Quit") { NSApp.terminate(nil) }
      }
      if model.token.isEmpty {
        Text("Everything, in one place.")
        TextField("Email", text: $model.email)
        SecureField("Password", text: $model.password)
        Button("Sign in") { model.perform("login") }.buttonStyle(.borderedProminent)
      } else {
        #if !CENTRA_QA
          Button("Open full workspace") { WorkspaceWindow.shared.open(model) }.keyboardShortcut("o")
            .buttonStyle(.borderedProminent)
        #endif
        TextField("Search", text: $model.query)
        Picker("Workspace", selection: $model.module) { ForEach(modules, id: \.self) { Text($0) } }
          .disabled(model.editing != nil)
        if model.module == "Today" {
          Text(Date(), style: .date)
          List(
            model.entries.filter { entry in
              guard entry.done == 0 else { return false }
              if entry.kind == "Tasks" { return true }
              let day = DateFormatter()
              day.dateFormat = "yyyy-MM-dd"
              return entry.due == day.string(from: Date())
            }
          ) { entry in
            VStack(alignment: .leading) {
              Text(entry.title)
              Text(entry.kind + " " + entry.due).foregroundStyle(.secondary)
            }
          }
          Button("New task") { model.module = "Tasks" }
        } else if model.module == "Settings" {
          Button("Load saved preferences") { model.section() }
          TextField("Display name", text: $model.profile)
          Toggle("Email alerts", isOn: $model.emailAlerts)
          Toggle("Push alerts", isOn: $model.pushAlerts)
          Button("Save preferences") {
            model.work {
              _ = try await model.call(
                "/settings",
                JSONEncoder().encode([
                  "name": model.profile, "email": model.emailAlerts ? "on" : "off",
                  "push": model.pushAlerts ? "on" : "off",
                ]))
              model.message = "Saved"
            }
          }
          Button("Send test email") {
            model.work {
              _ = try await model.call("/email/test", Data("{}".utf8))
              model.message = "Email submitted"
            }
          }
        } else if model.module == "Vault" {
          if model.locked {
            SecureField("Re-enter password", text: $model.password)
            Button("Unlock") { model.section() }
          } else {
            HStack {
              Button("Upload document") { model.pick(false) }
              Button("Lock") {
                model.locked = true
                model.documents = []
                model.work { _ = try await model.call("/vault/lock", Data("{}".utf8)) }
              }
            }
            List(model.documents) { doc in Button(doc.name) { model.download(doc) } }
          }
        } else if model.module == "Notifications" {
          Button("Load alerts") { model.section() }
          List(model.alerts) { alert in
            Button((alert.seen == 0 ? "● " : "") + alert.title) {
              model.work {
                _ = try await model.call(
                  "/notifications",
                  JSONSerialization.data(withJSONObject: ["id": alert.id, "seen": true]))
                model.alerts = try JSONDecoder().decode(
                  [Model.AlertItem].self, from: await model.call("/notifications"))
              }
            }
          }
        } else if model.module == "Analytics" {
          Button("Load traffic") { model.section() }
          ScrollView { Text(model.report) }
        } else {
          if model.module == "Finance" {
            HStack {
              TextField("Statement account", text: $model.account)
              Button("Import statement") { model.pick(true) }.disabled(model.account.isEmpty)
            }
          }
          TextField("Title", text: $model.title)
          TextField("Details", text: $model.detail)
          HStack {
            TextField("YYYY-MM-DD", text: $model.due)
            TextField("INR", text: $model.amount)
            Button(model.editing == nil ? "Add" : "Save") { model.perform("add") }.keyboardShortcut(
              .return
            ).disabled(model.title.isEmpty)
            Button("Clear") {
              model.editing = nil
              model.title = ""
              model.detail = ""
              model.due = ""
              model.amount = ""
            }
          }
          if model.workspacePending { Text("Open full workspace to sync offline edits") }
          if !model.pending.isEmpty {
            Text("Pending: " + model.pending.map { $0.title }.joined(separator: ", ")).lineLimit(2)
          }
          if model.conflict { Button("Save pending edit as copy") { model.perform("copy") } }
          List(
            model.entries.filter {
              model.query.isEmpty
                ? $0.kind == model.module : $0.title.localizedCaseInsensitiveContains(model.query)
            }
          ) { entry in
            HStack {
              Button {
                model.perform("", entry)
              } label: {
                Image(systemName: entry.done == 1 ? "checkmark.circle.fill" : "circle")
              }
              VStack(alignment: .leading) {
                Text(entry.title)
                Text(entry.kind + " " + entry.due).foregroundStyle(.secondary)
                Text(entry.detail)
                if entry.amount != 0 {
                  Text(Double(entry.amount) / 100, format: .currency(code: "INR"))
                }
              }
              Spacer()
              if ["Tasks", "Notes", "Bookmarks", "Knowledge", "Projects"].contains(entry.kind) {
                ShareLink(item: entry.title + "\n" + entry.detail)
              }
              Button("Edit") {
                model.module = entry.kind
                model.editing = entry
                model.title = entry.title
                model.detail = entry.detail
                model.due = entry.due
                model.amount = String(Double(entry.amount) / 100)
              }
            }
          }
        }
        HStack {
          Button("Refresh") { model.perform() }.keyboardShortcut("r")
          Button("Sign out") { model.perform("logout") }
        }
      }
      Text(model.message).foregroundStyle(.orange)
      Spacer()
    }.task {
      while !Task.isCancelled {
        try? await Task.sleep(nanoseconds: 30_000_000_000)
        if !Task.isCancelled && !model.pending.isEmpty && !model.conflict && !model.token.isEmpty {
          model.perform("retry")
        }
      }
    }.disabled(model.busy).textFieldStyle(.roundedBorder)
  }
}
