// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "NewTabHelper",
    platforms: [
        .macOS(.v14),
    ],
    targets: [
        .executableTarget(
            name: "NewTabHelper",
            path: "Sources/NewTabHelper"
        ),
    ]
)
