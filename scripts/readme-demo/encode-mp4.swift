import AVFoundation
import CoreGraphics
import Foundation
import ImageIO

/**
 * 将按顺序编号的 PNG 帧目录编码为 H.264 MP4 视频（macOS AVFoundation 硬件编码）。
 * 用法：swift encode-mp4.swift <framesDir> <fps> <outputMp4Path>
 */

/// CLI 参数列表。
let arguments = CommandLine.arguments
guard arguments.count == 4 else {
  fputs("Usage: swift encode-mp4.swift <framesDir> <fps> <outputMp4Path>\n", stderr)
  exit(1)
}

/// 存放有序 PNG 帧的目录路径。
let framesDir = arguments[1]
/// 目标输出帧率（整数）。
let fps = Int32(arguments[2]) ?? 24
/// 输出 MP4 文件路径。
let outputPath = arguments[3]

/// 文件管理器实例。
let fileManager = FileManager.default
/// 按文件名排序后的 PNG 帧路径列表。
let frameFiles: [URL] = try fileManager
  .contentsOfDirectory(atPath: framesDir)
  .filter { $0.hasSuffix(".png") }
  .sorted()
  .map { URL(fileURLWithPath: framesDir).appendingPathComponent($0) }

guard let firstFrameUrl = frameFiles.first else {
  fputs("No PNG frames found in \(framesDir)\n", stderr)
  exit(1)
}

/**
 * 从 PNG 文件路径解码为 CGImage。
 * - Parameter url: PNG 文件 URL。
 * - Returns: 解码后的 CGImage；失败返回 nil。
 */
func loadCGImage(from url: URL) -> CGImage? {
  guard let imageSource = CGImageSourceCreateWithURL(url as CFURL, nil) else {
    return nil
  }
  return CGImageSourceCreateImageAtIndex(imageSource, 0, nil)
}

guard let firstImage = loadCGImage(from: firstFrameUrl) else {
  fputs("Failed to decode first frame: \(firstFrameUrl.path)\n", stderr)
  exit(1)
}

/// 视频像素宽度（对齐偶数以满足 H.264 编码约束）。
let videoWidth = firstImage.width - (firstImage.width % 2)
/// 视频像素高度（对齐偶数以满足 H.264 编码约束）。
let videoHeight = firstImage.height - (firstImage.height % 2)
/// 输出文件 URL。
let outputUrl = URL(fileURLWithPath: outputPath)

if fileManager.fileExists(atPath: outputPath) {
  try fileManager.removeItem(at: outputUrl)
}

/// AVAssetWriter 实例，负责封装标准 MP4 容器。
let writer = try AVAssetWriter(outputURL: outputUrl, fileType: .mp4)
/// H.264 视频编码参数（较高码率以保留界面细字与代码编辑器锐度）。
let videoSettings: [String: Any] = [
  AVVideoCodecKey: AVVideoCodecType.h264,
  AVVideoWidthKey: videoWidth,
  AVVideoHeightKey: videoHeight,
  AVVideoCompressionPropertiesKey: [
    AVVideoAverageBitRateKey: 2_400_000,
    AVVideoMaxKeyFrameIntervalKey: Int(fps),
    AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel
  ]
]

/// 视频轨道写入入口。
let writerInput = AVAssetWriterInput(mediaType: .video, outputSettings: videoSettings)
writerInput.expectsMediaDataInRealTime = false

/// 像素缓冲池属性（BGRA 32 位，与 CoreGraphics 上下文零转换对接）。
let pixelBufferAttributes: [String: Any] = [
  kCVPixelBufferPixelFormatTypeKey as String: Int(kCVPixelFormatType_32BGRA),
  kCVPixelBufferWidthKey as String: videoWidth,
  kCVPixelBufferHeightKey as String: videoHeight
]
/// 像素缓冲适配器。
let pixelBufferAdaptor = AVAssetWriterInputPixelBufferAdaptor(
  assetWriterInput: writerInput,
  sourcePixelBufferAttributes: pixelBufferAttributes
)

guard writer.canAdd(writerInput) else {
  fputs("Cannot add AVAssetWriterInput to AVAssetWriter\n", stderr)
  exit(1)
}
writer.add(writerInput)

guard writer.startWriting() else {
  fputs("Failed to start writing MP4: \(writer.error?.localizedDescription ?? "unknown")\n", stderr)
  exit(1)
}
writer.startSession(atSourceTime: .zero)

/// 共享 sRGB 色彩空间，保持与浏览器截图一致的色准。
let colorSpace = CGColorSpaceCreateDeviceRGB()
/// BGRA 小端预乘位图标记。
let bitmapInfo = CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.premultipliedFirst.rawValue

// 关键步骤：逐帧解码并按固定帧率时间戳写入像素缓冲池，使用 autoreleasepool 控制内存峰值。
for (index, frameUrl) in frameFiles.enumerated() {
  autoreleasepool {
    while !writerInput.isReadyForMoreMediaData {
      Thread.sleep(forTimeInterval: 0.002)
    }

    guard let image = loadCGImage(from: frameUrl),
          let bufferPool = pixelBufferAdaptor.pixelBufferPool else {
      fputs("Failed to load frame or allocate pixel buffer at index \(index)\n", stderr)
      exit(1)
    }

    /// 从缓冲池借出的单帧像素缓冲区。
    var pixelBufferOut: CVPixelBuffer?
    /// 缓冲池分配状态码。
    let status = CVPixelBufferPoolCreatePixelBuffer(nil, bufferPool, &pixelBufferOut)
    guard status == kCVReturnSuccess, let pixelBuffer = pixelBufferOut else {
      fputs("Failed to create CVPixelBuffer (status=\(status))\n", stderr)
      exit(1)
    }

    CVPixelBufferLockBaseAddress(pixelBuffer, [])
    if let baseAddress = CVPixelBufferGetBaseAddress(pixelBuffer) {
      /// 单行像素字节跨度。
      let bytesPerRow = CVPixelBufferGetBytesPerRow(pixelBuffer)
      if let context = CGContext(
        data: baseAddress,
        width: videoWidth,
        height: videoHeight,
        bitsPerComponent: 8,
        bytesPerRow: bytesPerRow,
        space: colorSpace,
        bitmapInfo: bitmapInfo
      ) {
        context.draw(image, in: CGRect(x: 0, y: 0, width: videoWidth, height: videoHeight))
      }
    }
    CVPixelBufferUnlockBaseAddress(pixelBuffer, [])

    /// 当前帧在视频时间线上的精确时间戳。
    let presentationTime = CMTime(value: CMTimeValue(index), timescale: fps)
    if !pixelBufferAdaptor.append(pixelBuffer, withPresentationTime: presentationTime) {
      fputs("Failed to append frame \(index): \(writer.error?.localizedDescription ?? "unknown")\n", stderr)
      exit(1)
    }
  }
}

writerInput.markAsFinished()

/// 等待异步封装完成的信号量。
let finishedSemaphore = DispatchSemaphore(value: 0)
writer.finishWriting {
  finishedSemaphore.signal()
}
finishedSemaphore.wait()

if writer.status != .completed {
  fputs("AVAssetWriter failed: \(writer.error?.localizedDescription ?? "unknown")\n", stderr)
  exit(1)
}
