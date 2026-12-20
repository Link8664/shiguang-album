import concurrent.futures
import pathlib
import shutil
import subprocess
import sys


def compile_libraries(ios_dir, simulator_arch, workers):
    bridge = ios_dir / "BRouter"
    native = ios_dir / "build/brouter-native"
    generated = native / "generated"
    runtime = ios_dir / "build/j2objc-src/j2objc-3.1/dist"
    sources = sorted(generated.rglob("*.m")) + [bridge / "ShiguangBRouter.m"]
    tasks = []
    targets = (
        ("iphoneos", "iphone", "arm64-apple-ios16.0"),
        ("iphonesimulator", "simulator", f"{simulator_arch}-apple-ios16.0-simulator"),
    )
    for sdk, platform, target in targets:
        sdk_path = subprocess.check_output(["xcrun", "--sdk", sdk, "--show-sdk-path"], text=True).strip()
        clang = subprocess.check_output(["xcrun", "--sdk", sdk, "--find", "clang"], text=True).strip()
        output = native / sdk
        object_dir = output / "objects"
        # Object filenames are indexed by the sorted source list. Recreate the directory after a translation change.
        if object_dir.exists():
            shutil.rmtree(object_dir)
        object_dir.mkdir(parents=True)
        for index, source in enumerate(sources):
            obj = object_dir / f"{index}.o"
            tasks.append([
                clang, "-target", target, "-isysroot", sdk_path,
                "-fobjc-arc", "-fobjc-arc-exceptions", "-fobjc-weak", "-fno-strict-overflow",
                "-Wno-nullability-completeness", "-Wno-compare-distinct-pointer-types",
                "-Wno-parentheses", "-Wno-implicit-const-int-float-conversion", "-Os",
                "-I", str(runtime / "include"), "-I", str(generated),
                "-c", str(source), "-o", str(obj),
            ])
        temporary = output / "libjre_emul.tmp.a"
        shutil.copy2(runtime / "lib" / platform / "libjre_emul.a", temporary)
        temporary.replace(output / "libjre_emul.a")

    def compile_one(command):
        subprocess.run(command, check=True)

    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as executor:
        for _ in executor.map(compile_one, tasks):
            pass
    for sdk, _, _ in targets:
        output = native / sdk
        archive = output / "libShiguangBRouter.tmp.a"
        objects = sorted((output / "objects").glob("*.o"))
        subprocess.run(["xcrun", "--sdk", sdk, "libtool", "-static", "-o", str(archive), *map(str, objects)], check=True)
        archive.replace(output / "libShiguangBRouter.a")
        print(f"Built {sdk} BRouter native library", flush=True)


if __name__ == "__main__":
    compile_libraries(pathlib.Path(sys.argv[1]), sys.argv[2], int(sys.argv[3]))
