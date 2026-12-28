#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd "${script_dir}/.." && pwd)"
cd "${repo_root}"

echo "→ Building release binary..."
swift build -c release

binary_path="${repo_root}/.build/release/Orchestrator"
app_dir="${repo_root}/build/Orchestrator.app"
contents_dir="${app_dir}/Contents"
macos_dir="${contents_dir}/MacOS"
resources_dir="${contents_dir}/Resources"

rm -rf "${app_dir}"
mkdir -p "${macos_dir}" "${resources_dir}"

cp "${binary_path}" "${macos_dir}/Orchestrator"
chmod +x "${macos_dir}/Orchestrator"

# Generate AppIcon.icns locally using CoreGraphics so no binary assets need to be committed.
icon_tmp="$(mktemp -d)"
iconset_dir="${icon_tmp}/AppIcon.iconset"
mkdir -p "${iconset_dir}"

cat > "${icon_tmp}/generate_icon.swift" <<'SWIFT'
import AppKit
import CoreGraphics
import Foundation

let outDir = CommandLine.arguments[1]
let specs: [(String, Int)] = [
    ("icon_16x16.png", 16),
    ("icon_16x16@2x.png", 32),
    ("icon_32x32.png", 32),
    ("icon_32x32@2x.png", 64),
    ("icon_128x128.png", 128),
    ("icon_128x128@2x.png", 256),
    ("icon_256x256.png", 256),
    ("icon_256x256@2x.png", 512),
    ("icon_512x512.png", 512),
    ("icon_512x512@2x.png", 1024),
]

func renderIcon(size: Int) -> Data? {
    let s = CGFloat(size)
    let colorSpace = CGColorSpaceCreateDeviceRGB()
    guard let ctx = CGContext(
        data: nil,
        width: size,
        height: size,
        bitsPerComponent: 8,
        bytesPerRow: 0,
        space: colorSpace,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else { return nil }

    let inset = s * 0.08
    let rect = CGRect(x: inset, y: inset, width: s - inset * 2, height: s - inset * 2)
    let radius = s * 0.22
    let bgPath = CGPath(roundedRect: rect, cornerWidth: radius, cornerHeight: radius, transform: nil)

    // Graphite squircle with subtle top-left lighting.
    ctx.saveGState()
    ctx.addPath(bgPath)
    ctx.clip()
    let bgColors = [
        CGColor(srgbRed: 0.145, green: 0.157, blue: 0.173, alpha: 1.0),
        CGColor(srgbRed: 0.071, green: 0.075, blue: 0.082, alpha: 1.0),
    ] as CFArray
    if let grad = CGGradient(colorsSpace: colorSpace, colors: bgColors, locations: [0, 1]) {
        ctx.drawLinearGradient(
            grad,
            start: CGPoint(x: rect.minX, y: rect.maxY),
            end: CGPoint(x: rect.maxX, y: rect.minY),
            options: []
        )
    }
    ctx.restoreGState()

    ctx.setStrokeColor(CGColor(srgbRed: 1, green: 1, blue: 1, alpha: 0.12))
    ctx.setLineWidth(max(1, s * 0.014))
    ctx.addPath(bgPath)
    ctx.strokePath()

    // Layered stack bars representing coordinated accounts and quotas.
    let barWidth = s * 0.50
    let barHeight = s * 0.095
    let barRadius = barHeight * 0.5
    let startX = (s - barWidth) * 0.5
    let rows: [(CGFloat, CGFloat, CGColor)] = [
        (0.64, 1.0, CGColor(srgbRed: 0.322, green: 0.757, blue: 0.627, alpha: 1.0)),
        (0.455, 0.78, CGColor(srgbRed: 0.624, green: 0.682, blue: 0.961, alpha: 0.92)),
        (0.27, 0.58, CGColor(srgbRed: 0.694, green: 0.647, blue: 0.922, alpha: 0.85)),
    ]

    for (yFraction, fillFraction, color) in rows {
        let y = s * yFraction
        let trackRect = CGRect(x: startX, y: y, width: barWidth, height: barHeight)
        let trackPath = CGPath(roundedRect: trackRect, cornerWidth: barRadius, cornerHeight: barRadius, transform: nil)
        ctx.setFillColor(CGColor(srgbRed: 0.18, green: 0.196, blue: 0.22, alpha: 1.0))
        ctx.addPath(trackPath)
        ctx.fillPath()

        let fillRect = CGRect(x: startX, y: y, width: barWidth * fillFraction, height: barHeight)
        let fillPath = CGPath(roundedRect: fillRect, cornerWidth: barRadius, cornerHeight: barRadius, transform: nil)
        ctx.setFillColor(color)
        ctx.addPath(fillPath)
        ctx.fillPath()
    }

    guard let cgImage = ctx.makeImage() else { return nil }
    let rep = NSBitmapImageRep(cgImage: cgImage)
    return rep.representation(using: .png, properties: [:])
}

for (name, size) in specs {
    if let data = renderIcon(size: size) {
        try data.write(to: URL(fileURLWithPath: "\(outDir)/\(name)"))
    }
}
SWIFT

swift "${icon_tmp}/generate_icon.swift" "${iconset_dir}"
iconutil -c icns "${iconset_dir}" -o "${resources_dir}/AppIcon.icns"
rm -rf "${icon_tmp}"

cat > "${contents_dir}/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>CFBundleDevelopmentRegion</key>
    <string>pl</string>
    <key>CFBundleDisplayName</key>
    <string>Orchestrator</string>
    <key>CFBundleExecutable</key>
    <string>Orchestrator</string>
    <key>CFBundleIconFile</key>
    <string>AppIcon</string>
    <key>CFBundleIdentifier</key>
    <string>app.orchestrator.macos</string>
    <key>CFBundleInfoDictionaryVersion</key>
    <string>6.0</string>
    <key>CFBundleName</key>
    <string>Orchestrator</string>
    <key>CFBundlePackageType</key>
    <string>APPL</string>
    <key>CFBundleShortVersionString</key>
    <string>0.1.0</string>
    <key>CFBundleVersion</key>
    <string>1</string>
    <key>LSMinimumSystemVersion</key>
    <string>14.0</string>
    <key>NSHighResolutionCapable</key>
    <true/>
    <key>NSPrincipalClass</key>
    <string>NSApplication</string>
</dict>
</plist>
PLIST

echo "→ Signing bundle (ad-hoc)..."
codesign --force --deep --sign - "${app_dir}"
echo "→ Built: ${app_dir}"
