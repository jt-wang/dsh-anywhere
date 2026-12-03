import DSHKit
import NativeShell
import Photos
import UIKit

enum Presented {
    @MainActor static func attach(_ view: NshAppView, host: UIViewController) {
        view.handle("presented.share") { [weak host] args, reply in
            guard let args = args as? [String: String], let name = args["name"], let encoded = args["data"] else { return reply.reject("presented/failed") }
            Task {
                do {
                    let file = try await Task.detached {
                        guard let bytes = Data(base64Encoded: encoded), bytes.count <= 32 * 1024 * 1024 else { throw CocoaError(.fileReadCorruptFile) }
                        let fm = FileManager.default, root = fm.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("Presented")
                        let dir = root.appendingPathComponent(UUID().uuidString)
                        try fm.createDirectory(at: dir, withIntermediateDirectories: true)
                        for old in try fm.contentsOfDirectory(at: root, includingPropertiesForKeys: [.creationDateKey]) {
                            if let created = try? old.resourceValues(forKeys: [.creationDateKey]).creationDate, created.timeIntervalSinceNow < -86400 { try? fm.removeItem(at: old) }
                        }
                        let url = dir.appendingPathComponent(presentedName(name)); try bytes.write(to: url, options: [.atomic, .completeFileProtection]); return url
                    }.value
                    guard var top = host else { return reply.reject("presented/failed") }
                    while let presented = top.presentedViewController { top = presented }
                    let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
                    sheet.popoverPresentationController?.sourceView = top.view
                    sheet.popoverPresentationController?.sourceRect = CGRect(x: top.view.bounds.midX, y: top.view.bounds.midY, width: 1, height: 1)
                    top.present(sheet, animated: true) { reply.resolve(nil) }
                } catch { reply.reject("presented/failed") }
            }
        }
        view.handle("presented.saveImage") { args, reply in
            guard let args = args as? [String: String], args["mediaType"]?.hasPrefix("image/") == true, let encoded = args["data"], let name = args["name"] else { return reply.reject("presented/failed") }
            Task {
                let status = await PHPhotoLibrary.requestAuthorization(for: .addOnly)
                guard status == .authorized || status == .limited else { return reply.reject("presented/denied") }
                guard let bytes = Data(base64Encoded: encoded), bytes.count <= 32 * 1024 * 1024 else { return reply.reject("presented/failed") }
                do {
                    try await PHPhotoLibrary.shared().performChanges {
                        let options = PHAssetResourceCreationOptions(); options.originalFilename = presentedName(name)
                        PHAssetCreationRequest.forAsset().addResource(with: .photo, data: bytes, options: options)
                    }
                    reply.resolve(nil)
                } catch { reply.reject("presented/failed") }
            }
        }
    }
}
