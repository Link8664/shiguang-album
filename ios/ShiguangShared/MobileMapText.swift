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
        if weatherThermal == "hot" { glow(0xffd998, 0.29, 0.24, 0, 0.67, 0.60) }
        if weatherThermal == "cold" { glow(0xa8cde2, 0.30, 0.76, 0, 0.67, 0.60) }
        switch weatherKind {
        case "sun": glow(0xffd998, 0.29, 0.86 + drift * 0.045, 0.08, 0.57, 0.60)
        case "cloud":
            glow(dark ? 0x304464 : 0xa8cde2, 0.30, 0.26 + drift * 0.12, 0.14, 0.76, 0.30)
            glow(0xa8cde2, 0.30, 0.82 - drift * 0.075, 0.32, 0.62, 0.24)
        case "fog":
            glow(0xe5f5f3, 0.38, 0.20 + drift * 0.13, 0.33, 0.74, 0.30)
            glow(0xe5f5f3, 0.38, 0.88 - drift * 0.10, 0.66, 0.73, 0.30)
        case "rain", "storm":
            let storm = weatherKind == "storm"
            glow(dark || storm ? 0x304464 : 0xa8cde2, 0.32, 0.62 - drift * 0.10, 0.34, 0.77, 0.26)
            context.setStrokeColor(color(dark ? 0xd2eafb : 0x709aaf, alpha: 0.6).cgColor)
            context.setLineCap(.round)
            context.setLineWidth(1)
            for index in 0..<(storm ? 34 : 26) {
                let depth = 0.65 + Double(index % 5) * 0.17
                let phase = (Double(index * 47 % 101) / 101 + time * (storm ? 0.84 : 0.62) * depth).truncatingRemainder(dividingBy: 1)
                let x = CGFloat((index * 37 + 9) % 101) / 101 * w + (1 - phase) * w * 0.14
                let y = phase * h
                let length = (storm ? 19 : 14) * depth
                context.move(to: CGPoint(x: x + length * 0.22, y: y - length))
                context.addLine(to: CGPoint(x: x, y: y))
            }
            context.strokePath()
        case "snow":
            glow(0xa8cde2, 0.30, 0.65, 0.03, 0.70, 0.64)
            color(0xf8fcff, alpha: 0.8).setFill()
            for index in 0..<24 {
                let depth = 0.65 + Double(index % 4) * 0.22
                let phase = (Double(index * 47 % 101) / 101 + time * 0.12 * depth).truncatingRemainder(dividingBy: 1)
                let x = CGFloat(index * 37 % 101) / 101 * w + sin(time * 0.75 + Double(index)) * 7
                let radius = 2 * depth
                UIBezierPath(ovalIn: CGRect(x: x - radius, y: phase * h - radius, width: 2 * radius, height: 2 * radius)).fill()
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
