import UIKit
import Capacitor
import Vision

class PrepController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(PrepDevice())
    }
}

@objc(PrepDevice)
public class PrepDevice: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "PrepDevice"
    public let jsName = "PrepDevice"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "recognize", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "backup", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "tap", returnType: CAPPluginReturnPromise)
    ]

    @objc func tap(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            UISelectionFeedbackGenerator().selectionChanged()
            call.resolve()
        }
    }

    @objc func recognize(_ call: CAPPluginCall) {
        guard let image = call.getString("image"), let data = Data(base64Encoded: image) else {
            call.reject("Invalid image")
            return
        }
        DispatchQueue.global(qos: .userInitiated).async {
            do {
                let request = VNRecognizeTextRequest()
                request.recognitionLevel = .accurate
                request.recognitionLanguages = ["en-US"]
                try VNImageRequestHandler(data: data, options: [:]).perform([request])
                let lines = request.results?.compactMap { $0.topCandidates(1).first?.string } ?? []
                call.resolve(["text": lines.joined(separator: "\n")])
            } catch {
                call.reject("Unable to read this image")
            }
        }
    }

    @objc func backup(_ call: CAPPluginCall) {
        guard let json = call.getString("json") else { call.reject("Empty backup"); return }
        DispatchQueue.main.async {
            guard let view = self.bridge?.viewController, view.presentedViewController == nil else {
                call.reject("Cannot present backup")
                return
            }
            let file = FileManager.default.temporaryDirectory.appendingPathComponent("MacroPrep.json")
            do {
                try json.write(to: file, atomically: true, encoding: .utf8)
                let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
                sheet.popoverPresentationController?.sourceView = view.view
                sheet.popoverPresentationController?.sourceRect = CGRect(x: view.view.bounds.midX, y: view.view.bounds.midY, width: 1, height: 1)
                sheet.completionWithItemsHandler = { _, _, _, error in
                    try? FileManager.default.removeItem(at: file)
                    if error != nil { call.reject("Could not export") } else { call.resolve() }
                }
                view.present(sheet, animated: true)
            } catch {
                call.reject("Could not write temporary file")
            }
        }
    }
}
