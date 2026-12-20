// Run as a script with the sample-image directory and a temporary output directory.
// The two synthetic GPS records are separate from any personal photos.
import Foundation
import ImageIO
import UniformTypeIdentifiers

let sourceDirectory = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
let outputDirectory = URL(fileURLWithPath: CommandLine.arguments[2], isDirectory: true)
try FileManager.default.createDirectory(at: outputDirectory, withIntermediateDirectories: true)

let samples = [
    ("kyoto-temple", "bermuda-road-start", 32.29477, -64.78264, "2025:02:02 09:00:00"),
    ("kyoto-street", "bermuda-road-end", 32.30787, -64.77426, "2025:02:02 10:00:00"),
]

for (sourceName, outputName, latitude, longitude, date) in samples {
    let sourceURL = sourceDirectory.appendingPathComponent(sourceName + ".jpg")
    let outputURL = outputDirectory.appendingPathComponent(outputName + ".jpg")
    guard let source = CGImageSourceCreateWithURL(sourceURL as CFURL, nil),
          let destination = CGImageDestinationCreateWithURL(outputURL as CFURL, UTType.jpeg.identifier as CFString, 1, nil) else {
        fatalError("ImageIO could not prepare \(outputName)")
    }
    var properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [String: Any] ?? [:]
    var exif = properties[kCGImagePropertyExifDictionary as String] as? [String: Any] ?? [:]
    exif[kCGImagePropertyExifDateTimeOriginal as String] = date
    exif[kCGImagePropertyExifDateTimeDigitized as String] = date
    properties[kCGImagePropertyExifDictionary as String] = exif
    properties[kCGImagePropertyGPSDictionary as String] = [
        kCGImagePropertyGPSLatitude as String: abs(latitude),
        kCGImagePropertyGPSLatitudeRef as String: latitude < 0 ? "S" : "N",
        kCGImagePropertyGPSLongitude as String: abs(longitude),
        kCGImagePropertyGPSLongitudeRef as String: longitude < 0 ? "W" : "E",
    ]
    CGImageDestinationAddImageFromSource(destination, source, 0, properties as CFDictionary)
    guard CGImageDestinationFinalize(destination), let result = CGImageSourceCreateWithURL(outputURL as CFURL, nil),
          let metadata = CGImageSourceCopyPropertiesAtIndex(result, 0, nil) as? [String: Any],
          let gps = metadata[kCGImagePropertyGPSDictionary as String] as? [String: Any],
          let lat = (gps[kCGImagePropertyGPSLatitude as String] as? NSNumber)?.doubleValue,
          let lng = (gps[kCGImagePropertyGPSLongitude as String] as? NSNumber)?.doubleValue,
          abs(lat - abs(latitude)) < 0.00001, abs(lng - abs(longitude)) < 0.00001,
          gps[kCGImagePropertyGPSLongitudeRef as String] as? String == "W",
          let storedExif = metadata[kCGImagePropertyExifDictionary as String] as? [String: Any],
          storedExif[kCGImagePropertyExifDateTimeOriginal as String] as? String == date else {
        fatalError("Could not verify fixture metadata for \(outputName)")
    }
    print("\(outputName): \(date), \(latitude), \(longitude)")
}
