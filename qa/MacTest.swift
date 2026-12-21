import Foundation

@main struct Integration {
  @MainActor static func main() async throws {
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
    second.perform("logout")
    try await waitUntilIdle(second)
    precondition(Model().token.isEmpty)
    print("Mac sign-in, note creation, Keychain cache, sync and logout passed")
  }
}
