from pathlib import Path


def test_only_documented_extension_and_runtime_js_files_are_emitted():
    root = Path(__file__).resolve().parents[1] / "js"
    plain = sorted(p.relative_to(root).as_posix() for p in root.rglob("*.js"))
    assert plain == ["fast_black_matte.js", "fast_black_preview.js", "main.js", "photoshop-runtime-bridge.js", "transparent_layers.js"], (
        "ComfyUI auto-imports every js/**/*.js as an extension entry; "
        f"emit workers and chunks as .mjs instead: {plain}")
