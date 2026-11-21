import Foundation
import Darwin

@main
struct Smoke {
    @MainActor
    static func main() async {
        let args = CommandLine.arguments
        guard args.count == 4 else { exit(2) }
        let root = URL(fileURLWithPath: args[1], isDirectory: true)
        let state = URL(fileURLWithPath: args[2], isDirectory: true)
        let agent = root.appendingPathComponent("UmbraStream.app/Contents/MacOS/NovaProcess")
        let server = Server(root: root, processLauncher: agent, stateDirectory: state)
        do {
            try server.save(Preferences(node: args[3]))
            await server.start()
            guard case .managed = server.state, let address = server.url, let firstPID = server.managedProcessGroups.first,
                  getpgid(firstPID) == firstPID else { throw Problem.message("Arranque: " + server.state.label) }
            print("Servidor iniciado en su propio grupo: \(firstPID)")
            let other = Server(root: root, processLauncher: agent, stateDirectory: state)
            await other.start()
            guard case .external = other.state, await other.shutdown(), Darwin.kill(firstPID, 0) == 0 else {
                throw Problem.message("El servidor externo debe seguir en marcha.")
            }
            try await server.restart()
            guard case .managed = server.state, let restarted = server.managedProcessGroups.first,
                  restarted != firstPID, Darwin.kill(-firstPID, 0) != 0 else {
                throw Problem.message("Reinicio: " + server.state.label)
            }
            print("Servidor reiniciado: \(restarted)")
            try server.webApp(at: address)
            let profile = state.appendingPathComponent("Chromium Profile")
            var chromiumStarted = false
            for _ in 0..<80 {
                if let browser = server.managedProcessGroups.last, browser != restarted,
                   getpgid(browser) == browser, FileManager.default.fileExists(atPath: profile.appendingPathComponent("Local State").path) {
                    chromiumStarted = true
                    break
                }
                try? await Task.sleep(nanoseconds: 125_000_000)
            }
            guard chromiumStarted else {
                let status = server.managedProcessGroups.map { "\($0):\(getpgid($0))" }.joined(separator: ", ")
                let files = (try? FileManager.default.contentsOfDirectory(atPath: profile.path)) ?? []
                throw Problem.message("Chromium no inicializó el perfil independiente. Grupos: \(status). Perfil: \(files).")
            }
            guard let chromiumPID = server.managedProcessGroups.last else { throw Problem.message("Falta el proceso Chromium.") }
            let inspect = Process()
            let output = Pipe()
            inspect.executableURL = URL(fileURLWithPath: "/bin/ps")
            inspect.arguments = ["-ww", "-p", String(chromiumPID), "-o", "command="]
            inspect.standardOutput = output
            try inspect.run()
            let command = String(decoding: output.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
            inspect.waitUntilExit()
            let preferences = try Data(contentsOf: profile.appendingPathComponent("Default/Preferences"))
            let settings = try JSONSerialization.jsonObject(with: preferences) as? [String: Any]
            guard inspect.terminationStatus == 0, command.contains("--use-mock-keychain"), !command.contains("--incognito"),
                  settings?["credentials_enable_service"] as? Bool == false else {
                throw Problem.message("El perfil debe ser persistente, sin diálogo del Llavero y sin guardado de contraseñas.")
            }
            print("Chromium inició su perfil independiente en modo app.")
            try server.openBrowser(at: address)
            try? await Task.sleep(nanoseconds: 750_000_000)
            let browserLog = state.appendingPathComponent("chromium.log")
            let launches = try String(contentsOf: browserLog, encoding: .utf8)
            guard launches.contains("Ventana app"), launches.contains("Ventana navegador") else {
                throw Problem.message("Faltó una de las dos formas de abrir Chromium.")
            }
            print("Aperturas en modo app y en modo navegador solicitadas al perfil dedicado.")
            let owned = server.managedProcessGroups
            guard await server.shutdown() else { throw Problem.message("El servidor no se cerró.") }
            for _ in 0..<48 {
                if owned.allSatisfy({ Darwin.kill(-$0, 0) != 0 }) { break }
                try? await Task.sleep(nanoseconds: 125_000_000)
            }
            guard owned.allSatisfy({ Darwin.kill(-$0, 0) != 0 }) else {
                throw Problem.message("Quedaron procesos del grupo de UmbraStream.")
            }
            let logs = try String(contentsOf: server.log, encoding: .utf8)
            guard logs.contains("Server listening") else { throw Problem.message("Falta el mensaje de arranque en los logs.") }
            print("Salir dejó el puerto libre y cerró los grupos del servidor y de Chromium.")
        } catch {
            _ = await server.shutdown()
            FileHandle.standardError.write(Data((error.localizedDescription + "\n").utf8))
            exit(1)
        }
    }
}
