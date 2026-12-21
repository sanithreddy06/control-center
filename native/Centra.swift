import CryptoKit
import Security
import SwiftUI
import UserNotifications

@main struct Centra: App {
    var body: some Scene {
        MenuBarExtra("Centra", systemImage: "circle.hexagongrid") {
            Workspace().frame(width: 390,height: 540).padding()
        }.menuBarExtraStyle(.window)
    }
}
struct Entry: Codable,Identifiable {
    var id:String
    var title:String
    var kind:String
    var detail:String
    var due:String
    var amount:Int
    var done:Int
}
@MainActor final class Model: ObservableObject {
    @Published var email=""; @Published var password=""; @Published var token=""; @Published var title=""; @Published var query=""; @Published var message=""
    @Published var entries:[Entry]=[]
    @Published var busy=false
    private let session=URLSession(configuration:.ephemeral)
    private var key:[String:Any] {
        [kSecClass as String:kSecClassGenericPassword,
         kSecAttrService as String:"cv.centraa.mac",
         kSecAttrAccount as String:Bundle.main.object(forInfoDictionaryKey:"APIBase") as! String]
    }
    private struct Snapshot: Codable {
        let token:String
        let entries:[Entry]
    }
    private var cache:URL {
        FileManager.default.urls(for:.applicationSupportDirectory,in:.userDomainMask)[0].appendingPathComponent("cv.centraa.mac.cache")
    }
    init(){
        var query=key
        query[kSecReturnData as String]=true
        var item:CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary,&item)==errSecSuccess,
              let data=item as? Data,let encrypted=try? Data(contentsOf:cache),
              let box=try? AES.GCM.SealedBox(combined:encrypted),
              let plain=try? AES.GCM.open(box,using:SymmetricKey(data:data)),
              let snapshot=try? JSONDecoder().decode(Snapshot.self,from:plain) else {return}
        token=snapshot.token
        entries=snapshot.entries
    }
    func persist() throws {
        let secret=SymmetricKey(size:.bits256)
        let plain=try JSONEncoder().encode(Snapshot(token:token,entries:entries))
        let encrypted=try AES.GCM.seal(plain,using:secret).combined!
        var record=key
        record[kSecValueData as String]=secret.withUnsafeBytes{Data($0)}
        record[kSecAttrAccessible as String]=kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        SecItemDelete(key as CFDictionary)
        guard SecItemAdd(record as CFDictionary,nil)==errSecSuccess else {throw URLError(.cannotCreateFile)}
        try encrypted.write(to:cache,options:.atomic)
    }
    func notifyDue() async {
        let center=UNUserNotificationCenter.current()
        guard (try? await center.requestAuthorization(options:[.alert,.sound])) == true else {return}
        let fmt=DateFormatter()
        fmt.dateFormat="yyyy-MM-dd"
        let today=fmt.string(from:Date())
        let due=entries.filter{$0.done==0 && $0.due==today}
        guard !due.isEmpty else {return}
        let content=UNMutableNotificationContent()
        content.title="Centra"
        content.body="\(due.count) due today"
        try? await center.add(UNNotificationRequest(identifier:today,content:content,trigger:nil))
    }
    func call(_ path:String,_ body:Data?=nil) async throws -> Data {
        let base=Bundle.main.object(forInfoDictionaryKey:"APIBase") as! String
        var r=URLRequest(url:URL(string:base+path)!)
        r.httpShouldHandleCookies=false
        r.httpMethod=body == nil ? "GET" : "POST"
        r.httpBody=body
        r.setValue("application/json",forHTTPHeaderField:"Content-Type")
        r.setValue("Bearer "+token,forHTTPHeaderField:"Authorization")
        let (data,response)=try await session.data(for:r)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else {throw URLError(.badServerResponse)}
        return data
    }
    func perform(_ action:String="",_ item:Entry?=nil){
        busy=true
        message=""
        Task {
            defer {busy=false}
            do {
                let encoder=JSONEncoder()
                if action=="login" {
                    let result=try await call("/login",encoder.encode(["email":email,"password":password]))
                    password=""
                    token=try JSONDecoder().decode([String:String].self,from:result)["token"]!
                } else if action=="logout" {
                    _=try? await call("/logout",Data("{}".utf8))
                    SecItemDelete(key as CFDictionary)
                    try? FileManager.default.removeItem(at:cache)
                    entries=[]; token=""; query=""; title=""
                    return
                } else if var record=item {
                    record.done=1-record.done
                    _=try await call("/items",encoder.encode(record))
                } else if action=="add" {
                    _=try await call("/items",encoder.encode(["title":title,"kind":"Tasks"]))
                    title=""
                }
                entries=try JSONDecoder().decode([Entry].self,from:await call("/items"))
                try persist()
                if action=="login" || action=="" {await notifyDue()}
            } catch {message="Could not sync. Check credentials and connection."}
        }
    }
}
struct Workspace: View {
    @StateObject private var model=Model()
    var body:some View {
        VStack(alignment:.leading,spacing:14){
            HStack{Text("Centra").font(.largeTitle.bold());Spacer();Button("Quit"){NSApp.terminate(nil)}}
            if model.token.isEmpty {
                Text("Everything, in one place.")
                TextField("Email",text:$model.email)
                SecureField("Password",text:$model.password)
                Button("Sign in"){model.perform("login")}.buttonStyle(.borderedProminent)
            } else {
                TextField("Search",text:$model.query)
                HStack{TextField("New task",text:$model.title);Button("Add"){model.perform("add")}.disabled(model.title.isEmpty)}
                List(model.entries.filter{model.query.isEmpty || $0.title.localizedCaseInsensitiveContains(model.query)}){entry in
                    HStack{
                        Button{model.perform("",entry)}label:{Image(systemName:entry.done==1 ? "checkmark.circle.fill":"circle")}
                        VStack(alignment:.leading){Text(entry.title);Text(entry.kind+" "+entry.due).foregroundStyle(.secondary);Text(entry.detail)}
                    }
                }
                HStack{Button("Refresh"){model.perform()};Button("Sign out"){model.perform("logout")}}
            }
            Text(model.message).foregroundStyle(.orange)
            Spacer()
        }.disabled(model.busy).textFieldStyle(.roundedBorder)
    }
}
