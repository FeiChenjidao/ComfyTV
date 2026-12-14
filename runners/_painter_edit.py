import json
from urllib.parse import urlencode

from PIL import Image, ImageChops, ImageOps

from ._media_paths import fresh_output_path, path_to_view_url, strip_filename_annotation, view_url_to_path


PAINTED_REFERENCE_KEY = "comfytv-painted-reference"

PAINTER_EDIT_RUNNERS = frozenset({
    "erase/Online GPT Erase",
    "inpaint/GPT局部重绘",
    "inpaint/NanoBanana 3 局部重绘",
    "ignis-erase/gpt-image",
    "ignis-inpaint/gpt-image",
})


def painter_mask_path(mask_data):
    name, storage_type = strip_filename_annotation(str(mask_data or ""), "input")
    return view_url_to_path("/view?" + urlencode({"filename": name, "type": storage_type}))


def painter_coverage(mask_path, size):
    with Image.open(mask_path) as painted:
        if "A" not in painted.getbands():
            raise RuntimeError("Expected a painter mask PNG with an alpha channel.")
        coverage = ImageOps.invert(painted.getchannel("A"))
    if coverage.size != size:
        coverage = coverage.resize(size, Image.Resampling.BILINEAR)
    return coverage


def load_painter_edit(source_url, mask_data):
    source_path = view_url_to_path(source_url)
    if source_path is None:
        raise RuntimeError("Could not read the source image for the painted edit.")
    mask_path = painter_mask_path(mask_data)
    if mask_path is None:
        raise RuntimeError("The painter mask could not be loaded. Paint the area again before running.")
    with Image.open(source_path) as original:
        mode = "RGBA" if "A" in original.getbands() or "transparency" in original.info else "RGB"
        source = ImageOps.exif_transpose(original).convert(mode)
    coverage = painter_coverage(mask_path, source.size)
    peak = coverage.getextrema()[1]
    if not peak:
        raise RuntimeError("Paint over the area you want to edit before running.")
    # The painter's default opacity is 70%. Keep the solid part of the edit
    # opaque so the object underneath does not show through the result.
    solid = min(peak, 178)
    coverage = coverage.point(lambda value: min(255, round(value * 255 / solid)))
    return source, coverage


def _save_painter_output(output, source):
    if source.info.get("icc_profile"):
        output.info["icc_profile"] = source.info["icc_profile"]
    destination = fresh_output_path(".png", "comfytv/painter")
    output.save(destination)
    return path_to_view_url(destination)


def erase_transparent_edge(source, coverage):
    if source.mode != "RGBA":
        return None
    alpha = source.getchannel("A")
    transparent = alpha.point([255] + [0] * 255)
    if not ImageChops.multiply(transparent, coverage).getbbox():
        return None

    # A stroke crossing a cutout's edge erases its alpha. A generated fill
    # can otherwise introduce an opaque patch where there was no background.
    output = source.copy()
    output.putalpha(ImageChops.multiply(alpha, ImageOps.invert(coverage)))
    return _save_painter_output(output, source)


def has_transparency(image):
    return image.mode == "RGBA" and image.getchannel("A").getextrema()[0] < 255


def confine_painter_output(payload, source, coverage, *, use_generated_alpha=False):
    if use_generated_alpha:
        # Preserve the original pixels outside the brush exactly, including
        # hidden RGB. Only the transition needs premultiplied-alpha blending.
        original_area = coverage.point([255] + [0] * 255)
        generated_area = coverage.point([0] * 255 + [255])
        source_premultiplied = source.convert("RGBa")

    def save_edit(url):
        path = view_url_to_path(url)
        if path is None:
            raise RuntimeError("Could not read the generated image for the painted edit.")
        with Image.open(path) as result:
            aligned = ImageOps.exif_transpose(result).convert(source.mode)
            if use_generated_alpha and not has_transparency(aligned):
                raise RuntimeError(
                    "The inpaint model returned an opaque image for a transparent source. "
                    "Select a workflow that returns PNG with transparency."
                )
            aligned = aligned.resize(source.size, Image.Resampling.LANCZOS)
        if use_generated_alpha:
            output = Image.composite(aligned.convert("RGBa"), source_premultiplied, coverage).convert("RGBA")
            output.paste(source, mask=original_area)
            output.paste(aligned, mask=generated_area)
        else:
            output = Image.composite(aligned, source, coverage)
        return _save_painter_output(output, source)

    if not payload.lstrip().startswith("{"):
        return save_edit(payload)
    batch = json.loads(payload)
    for image in batch["images"]:
        image["image_url"] = save_edit(image["image_url"])
    return json.dumps(batch)
