import AppKit
import Foundation

@main struct Integration {
  @MainActor static func main() async throws {
    _ = NSApplication.shared
    let env = ProcessInfo.processInfo.environment
    let model = Model()
    func waitUntilIdle(_ model: Model) async throws {
      for _ in 0..<300 {
        if !model.busy { return }
        try await Task.sleep(nanoseconds: 50_000_000)
      }
      fatalError("Timed out")
    }
    model.email = env["BOOTSTRAP_EMAIL"]!
    model.password = env["BOOTSTRAP_PASSWORD"]!
    model.perform("login")
    try await waitUntilIdle(model)
    precondition(model.message == "Synced", "Login failed")
    model.module = "Notes"
    model.title = "Synthetic test note"
    model.perform("add")
    try await waitUntilIdle(model)
    precondition(model.pending.isEmpty && model.entries.count == 1)
    let second = Model()
    precondition(second.entries.first?.title == "Synthetic test note")
    second.perform("", second.entries[0])
    try await waitUntilIdle(second)
    precondition(second.entries.first?.done == 1)
    WorkspaceWindow.shared.open(second)
    let ready = try await WorkspaceWindow.shared.testDashboard()
    precondition(ready, "Bundled dashboard failed")
    print("Mac bundled workspace passed")
    WorkspaceWindow.shared.disconnected = true
    let saved = try await WorkspaceWindow.shared.testEdit()
    precondition(saved && Model().workspacePending)
    WorkspaceWindow.shared.close()
    try await waitUntilIdle(second)
    let restored = Model()
    WorkspaceWindow.shared.disconnected = false
    WorkspaceWindow.shared.open(restored)
    let synced = try await WorkspaceWindow.shared.testDashboard()
    precondition(synced && !restored.workspacePending)
    let records = try await restored.call("/items")
    precondition(String(decoding: records, as: UTF8.self).contains("Offline project"))
    print("Mac encrypted offline project replay passed")
    WorkspaceWindow.shared.open(restored, inbox: true)
    let inbox = try await WorkspaceWindow.shared.testDashboard("Unread only")
    precondition(inbox)
    print("Mac notification routing passed")
    WorkspaceWindow.shared.close()
    try await waitUntilIdle(restored)
    try await waitUntilIdle(second)
    restored.perform("logout")
    try await waitUntilIdle(restored)
    precondition(Model().token.isEmpty)
    print("Mac sign-in, note creation, Keychain cache, sync and logout passed")
  }
}
