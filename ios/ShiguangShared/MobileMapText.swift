import CoreText
import UIKit

@MainActor
final class MobileMapText: UIView {
    private struct Line {
        let units: [String]
        let font: UIFont
        let width: CGFloat
        let height: CGFloat
        let symbol: UIImage?

        var advance: CGFloat { font.pointSize * 1.2 }
    }

    private struct Block {
        let layer: String
        let style: String
        let x: CGFloat
        let y: CGFloat
        let vertical: Bool
        let lines: [Line]
        let padX: CGFloat
        let padY: CGFloat
        let gap: CGFloat
        let size: CGSize
        let arc: [String: Any]?
        let chartSize: CGSize
    }

    private var blocks: [Block] = []
    private var weatherOpacity: CGFloat = 0.8
    private var language = "zh-Hans"
    private var weatherKind: String?
    private var weatherThermal: String?
    private var weatherEffects = false
    private var animateWeather = false
    private var mapVisible = false
    private var animationTimer: Timer?
    private var animationStarted = Date()
    private var festivalFont: String?
    private var festivalTraditionalFont: String?
    private var textLanguage: [NSAttributedString.Key: Any] { [NSAttributedString.Key(kCTLanguageAttributeName as String): language] }

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = .clear
        isOpaque = false
        isUserInteractionEnabled = false
        contentMode = .redraw
        accessibilityIdentifier = "shiguang-map-readouts"
        isAccessibilityElement = true
        festivalFont = registerFont(name: "festival-serif")
        festivalTraditionalFont = registerFont(name: "festival-serif-hant")
    }

    required init?(coder: NSCoder) { return nil }

    func update(_ context: [String: Any]?) {
        weatherOpacity = number(context?["weatherOpacity"], fallback: 0.8, lower: 0, upper: 1)
        let weather = context?["weather"] as? [String: Any]
        language = context?["language"] as? String == "zh-Hant" ? "zh-Hant" : "zh-Hans"
        weatherKind = weather?["kind"] as? String
        weatherThermal = weather?["thermal"] as? String
        weatherEffects = context?["effects"] as? Bool == true && weatherKind != nil && weatherOpacity > 0
        animateWeather = context?["animate"] as? Bool == true
        blocks = (context?["readouts"] as? [[String: Any]] ?? []).prefix(5).compactMap {
            makeBlock($0, traditional: language == "zh-Hant", weather: weatherKind)
        }
        accessibilityLabel = blocks.flatMap { $0.lines.map { $0.units.joined() } }.joined(separator: "，")
        isAccessibilityElement = !blocks.isEmpty
        isHidden = blocks.isEmpty && !weatherEffects
        updateAnimation()
        setNeedsDisplay()
    }

    func setMapVisible(_ visible: Bool) {
        mapVisible = visible
        updateAnimation()
        if visible { setNeedsDisplay() }
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        updateAnimation()
    }

    override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
        super.traitCollectionDidChange(previousTraitCollection)
        setNeedsDisplay()
    }

    private func updateAnimation() {
        guard mapVisible, window != nil, weatherEffects, animateWeather else {
            animationTimer?.invalidate()
            animationTimer = nil
            return
        }
        guard animationTimer == nil else { return }
        animationStarted = Date()
        let timer = Timer(timeInterval: 1 / 24, repeats: true) { [weak self] timer in
            MainActor.assumeIsolated {
                guard let self else { timer.invalidate(); return }
                self.setNeedsDisplay()
            }
        }
        animationTimer = timer
        RunLoop.main.add(timer, forMode: .common)
    }

    private func registerFont(name: String) -> String? {
        guard let url = Bundle.main.url(forResource: name, withExtension: "otf", subdirectory: "MobileWeb/assets"),
              let provider = CGDataProvider(url: url as CFURL), let font = CGFont(provider) else { return nil }
        CTFontManagerRegisterGraphicsFont(font, nil)
        return font.postScriptName as String?
    }

    private func number(_ value: Any?, fallback: CGFloat, lower: CGFloat, upper: CGFloat) -> CGFloat {
        guard let number = (value as? NSNumber)?.doubleValue, number.isFinite else { return fallback }
        return min(upper, max(lower, CGFloat(number)))
    }

    private func makeBlock(_ value: [String: Any], traditional: Bool, weather: String?) -> Block? {
        guard let layer = value["layer"] as? String, ["date", "holiday", "weather", "place", "sun"].contains(layer),
              let style = value["style"] as? String, ["overlay", "glass", "plain", "stamp"].contains(style),
              let input = value["lines"] as? [Any], !input.isEmpty else { return nil }
        let size = number(value["size"], fallback: 17, lower: 12, upper: 68)
        let vertical = value["vertical"] as? Bool == true
        let padX: CGFloat = style == "glass" || style == "stamp" ? 11 : 0
        let padY: CGFloat = style == "glass" ? 8 : style == "stamp" ? 9 : 0
        let gap = vertical ? size * 0.22 : 2
        let content: [[String]] = input.prefix(3).compactMap { line in
            if vertical { return (line as? [String])?.prefix(56).map { String($0.prefix(24)) } }
            if let text = line as? String { return [String(text.prefix(56))] }
            return nil
        }.filter { !$0.isEmpty }
        let lines = content.enumerated().map { index, units -> Line in
            let relative: CGFloat = index == 0 ? 1 : layer == "weather" ? (style == "overlay" ? 0.32 : 0.55) : 0.78
            let pointSize = size * relative
            let font: UIFont
            if style == "stamp" || (style == "overlay" && layer == "holiday"),
               let name = traditional ? festivalTraditionalFont : festivalFont,
               let festival = UIFont(name: name, size: pointSize) { font = festival }
            else if style == "overlay" && layer == "weather" && index == 0 { font = .systemFont(ofSize: pointSize, weight: .light) }
            else { font = .systemFont(ofSize: pointSize, weight: .medium) }
            let symbol: UIImage?
            if layer == "weather", index == content.count - 1, let weather {
                let name = ["sun": "sun.max", "cloud": "cloud", "rain": "cloud.rain", "storm": "cloud.bolt.rain",
                            "snow": "snowflake", "fog": "cloud.fog", "none": "thermometer.medium"][weather] ?? "cloud.sun"
                symbol = UIImage(systemName: name)
            } else { symbol = nil }
            var attributes = textLanguage
            attributes[.font] = font
            let width = units.map { ($0 as NSString).size(withAttributes: attributes).width }.max() ?? 0
            let advance = pointSize * 1.2
            return Line(units: units, font: font,
                        width: vertical ? max(width, symbol == nil ? 0 : pointSize) : width + (symbol == nil ? 0 : pointSize * 1.3),
                        height: vertical ? advance * CGFloat(units.count + (symbol == nil ? 0 : 1)) : advance, symbol: symbol)
        }
        guard !lines.isEmpty else { return nil }
        let gaps = CGFloat(max(0, lines.count - 1)) * gap
        let width = vertical ? lines.reduce(0) { $0 + $1.width } + gaps : lines.map(\.width).max()!
        let height = vertical ? lines.map(\.height).max()! : lines.reduce(0) { $0 + $1.height } + gaps
        let arc = value["sunArc"] as? [String: Any]
        let chart = arc != nil && layer == "sun" ? CGSize(width: size * 7.5, height: size * 7.5 * 30 / 144) : .zero
        return Block(layer: layer, style: style,
                     x: number(value["x"], fallback: 50, lower: 0, upper: 100) / 100,
                     y: number(value["y"], fallback: 50, lower: 0, upper: 100) / 100,
                     vertical: vertical, lines: lines, padX: padX, padY: padY, gap: gap,
                     size: CGSize(width: max(width, chart.width) + 2 * padX,
                                  height: height + padY * 2 + (chart.height > 0 ? chart.height + 2 : 0)),
                     arc: arc, chartSize: chart)
    }

    override func draw(_ rect: CGRect) {
        guard let context = UIGraphicsGetCurrentContext(), bounds.width > 28, bounds.height > 38 else { return }
        let available = CGSize(width: bounds.width - 28, height: bounds.height - 46)
        let dark = traitCollection.userInterfaceStyle == .dark
        if weatherEffects { drawWeather(in: context, dark: dark) }
        for block in blocks {
            let fit = min(1, available.width / max(1, block.size.width), available.height / max(1, block.size.height))
            context.saveGState()
            context.translateBy(x: 14 + (available.width - block.size.width * fit) * block.x,
                                y: 10 + (available.height - block.size.height * fit) * block.y)
            context.scaleBy(x: fit, y: fit)
            context.setAlpha(block.layer == "weather" ? min(0.96, max(0.52, 0.37 + weatherOpacity * 0.7)) : 1)
            draw(block, context: context, dark: dark)
            context.restoreGState()
        }
    }

    private func drawWeather(in context: CGContext, dark: Bool) {
        guard let weatherKind else { return }
        let w = bounds.width
        let h = max(1, bounds.height - 36)
        let time = animateWeather ? Date().timeIntervalSince(animationStarted) : 0
        let drift = sin(time * 0.34)
        context.saveGState()
        context.clip(to: CGRect(x: 0, y: 0, width: w, height: h))
        context.setAlpha(min(1, weatherOpacity * 1.24))
        func glow(_ rgb: UInt32, _ opacity: CGFloat, _ x: CGFloat, _ y: CGFloat, _ width: CGFloat, _ height: CGFloat) {
            let colors = [color(rgb, alpha: opacity).cgColor, color(rgb, alpha: 0).cgColor]
            guard let gradient = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors as CFArray, locations: [0, 1]) else { return }
            context.saveGState()
            context.translateBy(x: x * w, y: y * h)
            context.scaleBy(x: w * width, y: h * height)
            context.drawRadialGradient(gradient, startCenter: .zero, startRadius: 0, endCenter: .zero, endRadius: 1, options: [])
            context.restoreGState()
        }
        func drawLensDrop(x: CGFloat, y: CGFloat, radius: CGFloat, stretch: CGFloat, alpha: CGFloat, darkMode: Bool) {
            guard radius >= 1.5, alpha > 0.02 else { return }
            let rx = radius
            let ry = radius * stretch
            let rect = CGRect(x: x - rx, y: y - ry, width: rx * 2, height: ry * 2)
            // Soft outer shadow giving physical glass lens depth
            context.saveGState()
            context.setFillColor(color(0x0c1a26, alpha: (darkMode ? 0.34 : 0.17) * alpha).cgColor)
            context.fillEllipse(in: rect.offsetBy(dx: rx * 0.10, dy: ry * 0.16))
            // Refractive translucent water body
            let bodyPath = UIBezierPath(ovalIn: rect)
            context.addPath(bodyPath.cgPath)
            context.clip()
            let topTint = color(darkMode ? 0x162a3d : 0x5c7c92, alpha: (darkMode ? 0.36 : 0.18) * alpha).cgColor
            let midTint = color(darkMode ? 0xaad4f5 : 0xf4fbff, alpha: (darkMode ? 0.18 : 0.24) * alpha).cgColor
            let caustic = color(darkMode ? 0xdff2ff : 0xffffff, alpha: (darkMode ? 0.62 : 0.74) * alpha).cgColor
            if let grad = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(),
                                     colors: [topTint, midTint, caustic] as CFArray,
                                     locations: [0.0, 0.56, 1.0]) {
                context.drawLinearGradient(grad,
                                           start: CGPoint(x: x - rx * 0.2, y: y - ry),
                                           end: CGPoint(x: x + rx * 0.2, y: y + ry),
                                           options: [])
            }
            context.restoreGState()
            // Subtle refractive glass rim
            context.setStrokeColor(color(darkMode ? 0xcce8ff : 0xffffff, alpha: (darkMode ? 0.34 : 0.56) * alpha).cgColor)
            context.setLineWidth(max(0.7, radius * 0.12))
            context.strokeEllipse(in: rect)
            // Crisp top-left specular glint
            let glintR = max(0.85, radius * 0.24)
            let glintRect = CGRect(x: x - rx * 0.38 - glintR, y: y - ry * 0.40 - glintR * 0.8,
                                   width: glintR * 2, height: glintR * 1.55)
            context.setFillColor(color(0xffffff, alpha: (darkMode ? 0.78 : 0.90) * alpha).cgColor)
            context.fillEllipse(in: glintRect)
        }
        if weatherThermal == "hot" { glow(0xffd998, 0.29, 0.24, 0, 0.67, 0.60) }
        if weatherThermal == "cold" { glow(0xa8cde2, 0.30, 0.76, 0, 0.67, 0.60) }
        switch weatherKind {
        case "sun":
            let sunX = 0.84 + drift * 0.04
            glow(0xffd998, 0.34, sunX, 0.07, 0.62, 0.62)
            glow(0xfff1c9, 0.24, sunX - 0.04, 0.12, 0.28, 0.28)
            // Subtle warm optical lens-flare rings along diagonal axis
            for ring in 0..<3 {
                let frac = CGFloat(ring + 1) * 0.18
                let cx = (sunX - frac * 0.52) * w
                let cy = (0.08 + frac * 0.44) * h
                let r = CGFloat(14 + ring * 10)
                let a = (0.14 - CGFloat(ring) * 0.032) * (0.85 + 0.15 * sin(time * 0.7 + Double(ring)))
                context.setStrokeColor(color(0xffe6b0, alpha: a).cgColor)
                context.setLineWidth(1.2)
                context.strokeEllipse(in: CGRect(x: cx - r, y: cy - r, width: r * 2, height: r * 2))
            }
        case "cloud":
            glow(dark ? 0x304464 : 0xa8cde2, 0.30, 0.26 + drift * 0.12, 0.14, 0.76, 0.30)
            glow(0xa8cde2, 0.30, 0.82 - drift * 0.075, 0.32, 0.62, 0.24)
        case "fog":
            glow(0xe5f5f3, 0.40, 0.20 + drift * 0.13, 0.26, 0.78, 0.28)
            glow(0xedf7f5, 0.34, 0.84 - drift * 0.11, 0.52, 0.76, 0.30)
            glow(0xe2f2f0, 0.36, 0.36 + drift * 0.09, 0.78, 0.82, 0.28)
        case "rain", "storm":
            let storm = weatherKind == "storm"
            glow(dark || storm ? 0x263a56 : 0x9ec4d9, storm ? 0.36 : 0.28, 0.60 - drift * 0.10, 0.30, 0.80, 0.32)
            // 1) Depth-layered rain streaks
            context.setLineCap(.round)
            let streakCount = storm ? 36 : 24
            for index in 0..<streakCount {
                let depth = 0.62 + Double(index % 5) * 0.18
                let phase = (Double(index * 47 % 101) / 101 + time * (storm ? 0.90 : 0.66) * depth).truncatingRemainder(dividingBy: 1)
                let x = CGFloat((index * 37 + 9) % 101) / 101 * w + (1 - phase) * w * 0.12
                let y = phase * h
                let length = (storm ? 21 : 15) * depth
                context.setStrokeColor(color(dark ? 0xd2eafb : 0x6f99ae, alpha: CGFloat(0.24 + 0.32 * (depth - 0.5))).cgColor)
                context.setLineWidth(CGFloat(0.8 + 0.55 * depth))
                context.move(to: CGPoint(x: x + length * 0.20, y: y - length))
                context.addLine(to: CGPoint(x: x, y: y))
                context.strokePath()
            }
            // 2) Static/pulsing refractive water droplets clinging to the camera lens
            let staticCount = storm ? 16 : 11
            for i in 0..<staticCount {
                let seedA = Double((i * 73 + 19) % 97) / 97.0
                let seedB = Double((i * 41 + 11) % 89) / 89.0
                let cycle = (seedA * 4.2 + time * 0.14).truncatingRemainder(dividingBy: 1.0)
                let fade = min(1.0, cycle * 5.0) * min(1.0, (1.0 - cycle) * 4.0)
                let rx = CGFloat(0.06 + seedA * 0.88) * w
                let ry = CGFloat(0.08 + seedB * 0.82) * h
                let radius = CGFloat(3.4 + Double(i % 4) * 1.9) * CGFloat(0.85 + 0.15 * fade)
                drawLensDrop(x: rx, y: ry, radius: radius, stretch: 1.12, alpha: CGFloat(fade * 0.92), darkMode: dark)
            }
            // 3) Heavy gravity-rolling lens drops with wet micro-bead wakes
            let rollerCount = storm ? 6 : 4
            for i in 0..<rollerCount {
                let lane = Double((i * 59 + 17) % 83) / 83.0
                let speed = 0.085 + Double(i % 3) * 0.028
                let rawPhase = (lane * 3.1 + time * speed).truncatingRemainder(dividingBy: 1.0)
                // Stick-slip gravity acceleration curve
                let slip = pow(rawPhase, 1.38)
                let x = CGFloat(0.10 + lane * 0.80) * w + CGFloat(sin(rawPhase * 9.0 + Double(i) * 2.1) * 4.2)
                let y = CGFloat(-0.04 + slip * 1.08) * h
                let headR = CGFloat(5.2 + Double(i % 3) * 1.6)
                // Wet wake beads trailing behind the rolling droplet
                for trail in 1...4 {
                    let tf = max(0.0, rawPhase - Double(trail) * 0.038)
                    let ts = pow(tf, 1.38)
                    let tx = CGFloat(0.10 + lane * 0.80) * w + CGFloat(sin(tf * 9.0 + Double(i) * 2.1) * 4.2)
                    let ty = CGFloat(-0.04 + ts * 1.08) * h
                    let tr = max(1.4, headR * CGFloat(0.46 - Double(trail) * 0.08))
                    drawLensDrop(x: tx, y: ty, radius: tr, stretch: 1.05, alpha: CGFloat(0.55 - Double(trail) * 0.11), darkMode: dark)
                }
                drawLensDrop(x: x, y: y, radius: headR, stretch: 1.28, alpha: 0.96, darkMode: dark)
            }
            // 4) Radial glass impact crown splashes
            let splashCount = storm ? 7 : 5
            for i in 0..<splashCount {
                let rate = storm ? 0.82 : 0.58
                let phase = (Double((i * 61 + 7) % 89) / 89.0 + time * rate).truncatingRemainder(dividingBy: 1.0)
                guard phase < 0.42 else { continue }
                let norm = phase / 0.42
                let alpha = CGFloat((1.0 - norm) * (1.0 - norm))
                let sx = CGFloat(Double((i * 53 + 23) % 91) / 91.0 * 0.84 + 0.08) * w
                let sy = CGFloat(Double((i * 31 + 13) % 79) / 79.0 * 0.78 + 0.10) * h
                let ringR = CGFloat(3.0 + norm * (storm ? 19.0 : 14.0))
                context.setStrokeColor(color(dark ? 0xdff2ff : 0xffffff, alpha: alpha * (dark ? 0.52 : 0.72)).cgColor)
                context.setLineWidth(max(0.7, 1.5 * (1 - CGFloat(norm))))
                context.strokeEllipse(in: CGRect(x: sx - ringR, y: sy - ringR * 0.86, width: ringR * 2, height: ringR * 1.72))
                for spoke in 0..<6 {
                    let angle = Double(spoke) * (.pi / 3.0) + Double(i) * 0.5
                    let dist = ringR * 1.18
                    let dx = sx + CGFloat(cos(angle)) * dist
                    let dy = sy + CGFloat(sin(angle)) * dist * 0.86
                    let bead = max(0.9, 2.0 * (1 - CGFloat(norm)))
                    context.setFillColor(color(dark ? 0xe4f5ff : 0xffffff, alpha: alpha * 0.82).cgColor)
                    context.fillEllipse(in: CGRect(x: dx - bead, y: dy - bead, width: bead * 2, height: bead * 2))
                }
            }
        case "snow":
            glow(0xa8cde2, 0.30, 0.65, 0.03, 0.70, 0.64)
            for index in 0..<28 {
                let depth = 0.55 + Double(index % 4) * 0.28
                let phase = (Double(index * 47 % 101) / 101 + time * 0.11 * depth).truncatingRemainder(dividingBy: 1)
                let x = CGFloat(index * 37 % 101) / 101 * w + CGFloat(sin(time * 0.72 + Double(index)) * (6 + 4 * depth))
                let y = phase * h
                let radius = CGFloat(1.9 * depth)
                // Soft outer bokeh halo + crisp snow core
                let haloR = radius * 2.15
                context.setFillColor(color(0xf4fbff, alpha: CGFloat(0.18 + 0.14 * depth)).cgColor)
                context.fillEllipse(in: CGRect(x: x - haloR, y: y - haloR, width: haloR * 2, height: haloR * 2))
                context.setFillColor(color(0xffffff, alpha: CGFloat(0.68 + 0.22 * depth)).cgColor)
                context.fillEllipse(in: CGRect(x: x - radius, y: y - radius, width: radius * 2, height: radius * 2))
            }
        default: break
        }
        context.restoreGState()
    }

    private func color(_ rgb: UInt32, alpha: CGFloat = 1) -> UIColor {
        UIColor(red: CGFloat((rgb >> 16) & 255) / 255, green: CGFloat((rgb >> 8) & 255) / 255, blue: CGFloat(rgb & 255) / 255, alpha: alpha)
    }

    private func draw(_ block: Block, context: CGContext, dark: Bool) {
        let stamp = block.style == "stamp"
        let glass = block.style == "glass"
        let ink = color(stamp ? (dark ? 0xffe0bb : 0x78433c) : (dark ? 0xeef8f8 : 0x183a3a))
        let rect = CGRect(origin: .zero, size: block.size)
        if stamp || glass {
            let shape = UIBezierPath(roundedRect: rect, cornerRadius: stamp ? 4 : 12)
            if glass {
                let first = color(dark ? 0x3a5363 : 0xf8fefd, alpha: 0.90)
                let last = color(dark ? 0x172c38 : 0xdaedf1, alpha: 0.73)
                context.saveGState()
                shape.addClip()
                if let gradient = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: [first.cgColor, last.cgColor] as CFArray, locations: [0, 1]) {
                    context.drawLinearGradient(gradient, start: .zero, end: CGPoint(x: block.size.width * 0.25, y: block.size.height),
                                               options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
                }
                context.restoreGState()
            } else {
                color(dark ? 0x4f2b2b : 0xfbeedd, alpha: 0.84).setFill()
                shape.fill()
            }
            (stamp ? ink : color(dark ? 0xc3e1ec : 0xffffff, alpha: dark ? 0.4 : 0.75)).setStroke()
            shape.lineWidth = 1
            shape.stroke()
            if stamp {
                let inner = UIBezierPath(roundedRect: rect.insetBy(dx: 2, dy: 2), cornerRadius: 2)
                inner.lineWidth = 1
                inner.stroke()
            }
        } else {
            context.setShadow(offset: CGSize(width: 0, height: 1), blur: block.style == "overlay" ? 6 : 3,
                              color: color(dark ? 0x081922 : 0xf8fef8, alpha: 0.85).cgColor)
        }
        var x = block.vertical ? block.size.width - block.padX : block.padX
        var y = block.padY
        for line in block.lines {
            var attributes = textLanguage
            attributes[.font] = line.font
            attributes[.foregroundColor] = ink
            if block.vertical {
                let center = x - line.width / 2
                var row = y
                if let symbol = line.symbol {
                    let edge = line.font.pointSize
                    symbol.withTintColor(ink, renderingMode: .alwaysOriginal).draw(in: CGRect(x: center - edge / 2, y: row, width: edge, height: edge))
                    row += line.advance
                }
                for unit in line.units {
                    let text = unit as NSString
                    let size = text.size(withAttributes: attributes)
                    text.draw(at: CGPoint(x: center - size.width / 2, y: row + (line.advance - size.height) / 2), withAttributes: attributes)
                    row += line.advance
                }
                x -= line.width + block.gap
            } else {
                var start = x
                if let symbol = line.symbol {
                    let edge = line.font.pointSize
                    symbol.withTintColor(ink, renderingMode: .alwaysOriginal).draw(in: CGRect(x: x, y: y + (line.advance - edge) / 2, width: edge, height: edge))
                    start += edge * 1.3
                }
                let text = line.units.joined() as NSString
                let size = text.size(withAttributes: attributes)
                text.draw(at: CGPoint(x: start, y: y + (line.advance - size.height) / 2), withAttributes: attributes)
                y += line.height + block.gap
            }
        }
        context.setShadow(offset: .zero, blur: 0, color: nil)
        drawArc(block, ink: ink)
    }

    private func drawArc(_ block: Block, ink: UIColor) {
        guard block.chartSize.height > 0, let arc = block.arc,
              let points = arc["curve"] as? [[Double]], (2...56).contains(points.count),
              let marker = arc["marker"] as? [Double], marker.count == 2,
              let horizon = arc["horizon"] as? Double,
              (0...1).contains(horizon), points.allSatisfy({ $0.count == 2 && $0.allSatisfy { (0...1).contains($0) } }),
              marker.allSatisfy({ (0...1).contains($0) }) else { return }
        let origin = CGPoint(x: (block.size.width - block.chartSize.width) / 2,
                             y: block.size.height - block.padY - block.chartSize.height)
        func project(_ value: [Double]) -> CGPoint {
            CGPoint(x: origin.x + block.chartSize.width * value[0], y: origin.y + block.chartSize.height * value[1])
        }
        let base = UIBezierPath()
        base.move(to: project([points.first![0], horizon]))
        base.addLine(to: project([points.last![0], horizon]))
        base.lineWidth = 1
        ink.withAlphaComponent(0.32).setStroke()
        base.stroke()
        let curve = UIBezierPath()
        curve.move(to: project(points[0]))
        for point in points.dropFirst() { curve.addLine(to: project(point)) }
        curve.lineWidth = 1.3
        curve.lineJoinStyle = .round
        ink.withAlphaComponent(0.75).setStroke()
        curve.stroke()
        let center = project(marker)
        ink.setFill()
        UIBezierPath(ovalIn: CGRect(x: center.x - 3, y: center.y - 3, width: 6, height: 6)).fill()
    }
}
