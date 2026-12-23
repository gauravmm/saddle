import XCTest

final class Driver: XCTestCase {
    let app = XCUIApplication(bundleIdentifier: "io.github.gauravmm.saddle.e2e")
    let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")

    func testDrive() throws {
        continueAfterFailure = false
        let socketFD = socket(AF_INET, SOCK_STREAM, 0)
        var address = sockaddr_in()
        address.sin_family = sa_family_t(AF_INET)
        address.sin_port = UInt16(PORT_PLACEHOLDER).bigEndian
        address.sin_addr.s_addr = inet_addr("127.0.0.1")
        let status = withUnsafePointer(to: &address) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                connect(socketFD, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
            }
        }
        XCTAssertEqual(status, 0)
        let channel = FileHandle(fileDescriptor: socketFD, closeOnDealloc: true)
        func send(_ value: Any) throws {
            let data = try JSONSerialization.data(withJSONObject: [value])
            try channel.write(contentsOf: data + Data([10]))
        }
        try send("TOKEN_PLACEHOLDER")
        var input = Data()
        while true {
            let data = channel.availableData
            if data.isEmpty { return }
            input.append(data)
            guard input.last == 10 else { continue }
            let request = try JSONDecoder().decode([String].self, from: input)
            input.removeAll()
            if request.first == "quit" { return }
            try autoreleasepool { try send(try performCommand(request)) }
        }
    }

    func point(_ x: String, _ y: String) -> XCUICoordinate {
        app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: Double(x)!, dy: Double(y)!))
    }

    func nodes(_ item: XCUIElementSnapshot, _ frame: CGRect) -> [[String: Any]] {
        var result = [[String: Any]]()
        let rect = item.frame.intersection(frame)
        let editable = [.textField, .secureTextField, .textView, .searchField].contains(item.elementType)
        if !rect.isEmpty && (!item.identifier.isEmpty || !item.label.isEmpty || editable || item.elementType == .keyboard) {
            result.append([
                "id": item.elementType == .keyboard ? "ios-keyboard" : item.identifier,
                "text": item.value as? String ?? "", "label": item.label,
                "bounds": [rect.minX, rect.minY, rect.maxX, rect.maxY].map { Int($0.rounded()) },
                "focused": item.hasFocus, "selected": item.isSelected, "editable": editable
            ])
        }
        for child in item.children { result += nodes(child, frame) }
        return result
    }

    func performCommand(_ args: [String]) throws -> Any {
        switch args[0] {
        case "launch":
            app.launchArguments = Array(args.dropFirst())
            app.launch()
        case "activate": app.activate()
        case "kill": app.terminate()
        case "home": XCUIDevice.shared.press(.home)
        case "nodes":
            if springboard.alerts.firstMatch.exists {
                let button = springboard.alerts.buttons["Allow"]
                if button.exists { button.tap() }
            }
            let snapshot = try app.snapshot()
            var visible = nodes(snapshot, snapshot.frame)
            if !visible.contains(where: { $0["id"] as? String == "ios-keyboard" }) {
                let keyboard = app.keyboards.firstMatch
                if keyboard.exists {
                    visible += nodes(try keyboard.snapshot(), snapshot.frame)
                }
            }
            return visible
        case "size": return [Int(app.frame.width), Int(app.frame.height)]
        case "tap": point(args[1], args[2]).tap()
        case "double": point(args[1], args[2]).doubleTap()
        case "hold": point(args[1], args[2]).press(forDuration: Double(args[3])!)
        case "swipe":
            point(args[1], args[2]).press(forDuration: 0.05, thenDragTo: point(args[3], args[4]))
        case "keys":
            for character in args[1] {
                let name = [" ": "space", "\n": "return", "\u{8}": "delete"][String(character)] ?? String(character)
                let key = app.keyboards.descendants(matching: .any).matching(NSPredicate(format: "label ==[c] %@ OR identifier ==[c] %@", name, name)).firstMatch
                key.tap()
            }
        case "type": app.typeText(args[1])
        case "left": app.typeKey(.leftArrow, modifierFlags: [])
        case "screenshot": return XCUIScreen.main.screenshot().pngRepresentation.base64EncodedString()
        default: XCTFail("Unknown command")
        }
        return true
    }
}
