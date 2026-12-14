from PIL import Image, ImageDraw


def test_official_editor_uses_mask_for_erase_and_preserves_paint_for_inpaint(monkeypatch, tmp_path):
    import folder_paths

    from ComfyTV.api.painter_editor import finish_editor, prepare_editor
    from ComfyTV.runners._media_paths import view_url_to_path
    from ComfyTV.runners._painter_edit import PAINTED_REFERENCE_KEY, painter_mask_path
    from ComfyTV.runners._painter_guides import apply_numbered_painter_guide
    from ComfyTV.runners.base import RunnerContext

    monkeypatch.setattr(folder_paths, "get_directory_by_type", lambda kind: str(tmp_path / kind))
    monkeypatch.setattr(folder_paths, "get_temp_directory", lambda: str(tmp_path / "temp"))
    root = tmp_path / "input"
    clipspace = root / "clipspace"
    clipspace.mkdir(parents=True)
    source_url = "/view?filename=source.png&type=input"
    source = Image.new("RGBA", (8, 6), (30, 50, 90, 100))
    source.save(root / "source.png")
    mask = Image.new("RGBA", source.size, (0, 0, 0, 255))
    mask.putpixel((2, 2), (0, 0, 0, 55))
    mask.save(root / "old.png")

    editor = prepare_editor(source_url, "old.png [input]")
    with Image.open(view_url_to_path(editor["url"])) as prepared:
        assert prepared.getpixel((0, 0)) == (30, 50, 90, 255)
        assert prepared.getpixel((2, 2)) == (30, 50, 90, 55)

    saved = "clipspace/clipspace-painted-masked-123.png"
    mask.save(root / saved)
    paint = Image.new("RGBA", source.size)
    paint.putpixel((5, 3), (0, 120, 255, 255))
    paint.save(clipspace / "clipspace-paint-123.png")
    erase = finish_editor(source_url, saved, "erase")
    with Image.open(painter_mask_path(erase["mask"])) as mask_only:
        assert mask_only.getpixel((2, 2))[3] == 55
        assert mask_only.getpixel((5, 3))[3] == 255
    with Image.open(view_url_to_path(erase["preview"])) as preview:
        assert preview.getpixel((5, 3)) == source.getpixel((5, 3))

    result = finish_editor(source_url, saved, "inpaint")
    assert result["editor"] == saved
    with Image.open(painter_mask_path(result["mask"])) as combined:
        assert combined.getpixel((0, 0))[3] == 255
        assert combined.getpixel((2, 2))[3] == 55
        assert combined.getpixel((5, 3)) == (0, 120, 255, 255)
        assert combined.info[PAINTED_REFERENCE_KEY] == "1"
    with Image.open(view_url_to_path(result["preview"])) as preview:
        assert preview.getpixel((0, 0)) == source.getpixel((0, 0))
        assert preview.getpixel((5, 3)) == (0, 120, 255, 255)
    with Image.open(root / "source.png") as still_original:
        assert still_original.tobytes() == source.tobytes()

    for runner, node_id, guide_input, prompt_input in (
        ("inpaint/NanoBanana 3 局部重绘", "101", "images.image_2", "prompt"),
        ("inpaint/GPT局部重绘", "10", "model.markup", "model.prompt"),
    ):
        inputs = {guide_input: ["4", 0], prompt_input: ["6", 0], "model.markup_alpha": ["5", 0]}
        workflow = {
            node_id: {"inputs": inputs},
            "6": {"class_type": "StringConcatenate", "inputs": {"string_a": "Make it blue", "string_b": "Use red only"}},
        }
        ctx = RunnerContext("inpaint", upstream={"images": [source_url]}, options={"mask_data": result["mask"]})
        apply_numbered_painter_guide(workflow, runner, ctx)
        guide_path = painter_mask_path(workflow[inputs[guide_input][0]]["inputs"]["image"])
        with Image.open(guide_path) as guide:
            assert guide.mode == "RGB"
            assert guide.getpixel((5, 3)) == (0, 120, 255)
        assert inputs["model.markup_alpha"] == ["5", 0]
        assert workflow["6"]["inputs"]["string_a"] == "Make it blue"
        assert "area it encloses" in workflow["6"]["inputs"]["string_b"]
        assert "Use red only" not in workflow["6"]["inputs"]["string_b"]

    blank = Image.new("RGBA", source.size, (0, 0, 0, 255))
    blank.save(root / saved)
    paint = Image.new("RGBA", source.size)
    ImageDraw.Draw(paint).rectangle((2, 1, 6, 4), outline=(0, 120, 255, 200))
    paint.save(clipspace / "clipspace-paint-123.png")
    assert not finish_editor(source_url, saved, "erase")["mask"]
    paint_only = finish_editor(source_url, saved, "inpaint")
    with Image.open(painter_mask_path(paint_only["mask"])) as mask_and_guide:
        assert mask_and_guide.getpixel((4, 2)) == (30, 50, 90, 0)
        assert mask_and_guide.getpixel((0, 0))[3] == 255

    Image.new("RGBA", source.size).save(clipspace / "clipspace-paint-123.png")
    assert finish_editor(source_url, saved, "inpaint") == {"mask": "", "editor": saved, "preview": ""}
