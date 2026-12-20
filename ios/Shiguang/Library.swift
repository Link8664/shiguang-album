import Photos
import SwiftUI
import CoreLocation

struct AlbumPhoto: Identifiable {
    let id: String
    let date: Date
    let coordinate: CLLocationCoordinate2D?
    let asset: PHAsset?
    let example: String?
}

struct AlbumGroup: Identifiable {
    let day: Date
    let photos: [AlbumPhoto]
    var id: Date { day }
}

@MainActor
final class PhotoLibrary: ObservableObject {
    @Published private(set) var hasAccess = false
    @Published private(set) var photos: [AlbumPhoto] = []
    @Published private(set) var albums: [Album] = []
    @Published private(set) var isLoading = false
    @Published private(set) var authorization = PHAuthorizationStatus.notDetermined

    struct Album: Identifiable {
        let id: String
        let title: String
    }

    func request() async {
        _ = await PHPhotoLibrary.requestAuthorization(for: .readWrite)
        await refresh()
    }

    func refresh(album: String = "all") async {
        authorization = PHPhotoLibrary.authorizationStatus(for: .readWrite)
        hasAccess = authorization == .authorized || authorization == .limited
        guard hasAccess else {
            photos = []
            albums = []
            return
        }
        isLoading = true
        let result = await Task.detached(priority: .userInitiated) {
            let options = PHFetchOptions()
            options.sortDescriptors = [NSSortDescriptor(key: "creationDate", ascending: false)]
            options.predicate = NSPredicate(format: "mediaType == %d", PHAssetMediaType.image.rawValue)
            let collections = PHAssetCollection.fetchAssetCollections(with: .album, subtype: .any, options: nil)
            var choices = [Album(id: "all", title: "所有照片")]
            collections.enumerateObjects { collection, _, _ in
                if PHAsset.fetchAssets(in: collection, options: options).count > 0 {
                    choices.append(Album(id: collection.localIdentifier, title: collection.localizedTitle ?? "相册"))
                }
            }
            let assets: PHFetchResult<PHAsset>
            if album != "all", let collection = PHAssetCollection.fetchAssetCollections(
                withLocalIdentifiers: [album], options: nil
            ).firstObject {
                assets = PHAsset.fetchAssets(in: collection, options: options)
            } else {
                assets = PHAsset.fetchAssets(with: options)
            }
            var photos: [AlbumPhoto] = []
            photos.reserveCapacity(assets.count)
            assets.enumerateObjects { asset, _, _ in
                photos.append(AlbumPhoto(id: asset.localIdentifier, date: asset.creationDate ?? asset.modificationDate ?? .distantPast,
                                         coordinate: asset.location?.coordinate, asset: asset, example: nil))
            }
            return (photos, choices)
        }.value
        guard !Task.isCancelled else { isLoading = false; return }
        (photos, albums) = result
        isLoading = false
    }
}

struct AlbumImage: View {
    let photo: AlbumPhoto
    var full = false
    @State private var image: UIImage?
    @State private var request: PHImageRequestID = PHInvalidImageRequestID
    private static let manager = PHCachingImageManager()

    var body: some View {
        ZStack {
            Color(red: 0.92, green: 0.94, blue: 0.91)
            if let image {
                Image(uiImage: image)
                    .resizable()
                    .aspectRatio(contentMode: full ? .fit : .fill)
            } else {
                Image(systemName: "photo").foregroundStyle(.secondary)
            }
        }
        .clipped()
        .onAppear(perform: load)
        .onDisappear {
            if request != PHInvalidImageRequestID { Self.manager.cancelImageRequest(request) }
        }
    }

    private func load() {
        if let name = photo.example {
            let url = Bundle.main.url(forResource: name, withExtension: "jpg", subdirectory: "AlbumResources")
            image = url.flatMap { UIImage(contentsOfFile: $0.path) }
            return
        }
        guard let asset = photo.asset else { return }
        let options = PHImageRequestOptions()
        options.deliveryMode = .opportunistic
        options.resizeMode = .fast
        options.isNetworkAccessAllowed = false
        let size = full ? CGSize(width: 1700, height: 1700) : CGSize(width: 260, height: 260)
        request = Self.manager.requestImage(for: asset, targetSize: size, contentMode: full ? .aspectFit : .aspectFill,
                                            options: options) { result, _ in
            if let result { DispatchQueue.main.async { image = result } }
        }
    }
}
