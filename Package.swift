// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "Orchestrator",
    platforms: [
        .macOS(.v14)
    ],
    products: [
        .executable(name: "Orchestrator", targets: ["Orchestrator"])
    ],
    targets: [
        .executableTarget(
            name: "Orchestrator",
            path: "Sources/Orchestrator"
        ),
        .testTarget(
            name: "OrchestratorTests",
            dependencies: ["Orchestrator"],
            path: "Tests/OrchestratorTests"
        )
    ]
)
