import json
from types import SimpleNamespace

import pytest
from PIL import Image, ImageDraw, PngImagePlugin


@pytest.mark.asyncio
@pytest.mark.parametrize("stroke_reaches_transparency", [True, False])
async def test_erase_stage_routes_painter_mask_by_source_alpha(monkeypatch, tmp_path, stroke_reaches_transparency):
    import folder_paths

    from ComfyTV.nodes.stages.model_edits import EraseStage
    from ComfyTV.runners import RUNNER_REGISTRY
    from ComfyTV.runners._media_paths import view_url_to_path

    monkeypatch.setattr(folder_paths, "get_directory_by_type", lambda _: str(tmp_path))
    monkeypatch.setattr(folder_paths, "get_output_directory", lambda: str(tmp_path))
    source_color = (36, 81, 123, 255)
    source = Image.new("RGBA", (8, 5), source_color)
    source.paste((0, 0, 0, 0), (0, 0, 2, 5))
    source.save(tmp_path / "source.png")
    fill_color = (200, 180, 160, 255)
    Image.new("RGBA", source.size, fill_color).save(tmp_path / "model.png")

    mask = Image.new("RGBA", source.size, "white")
    start = 1 if stroke_reaches_transparency else 3
    mask.paste((255, 255, 255, 77), (start, 1, 6, 4))
    mask.putpixel((6, 2), (255, 255, 255, 166))
    mask.save(tmp_path / "mask.png")

    calls = []

    async def invoke(ctx):
        calls.append(ctx)
        return "/view?filename=model.png"

    runner = SimpleNamespace(id="erase/Online GPT Erase", invoke=invoke)
    monkeypatch.setattr(RUNNER_REGISTRY, "by_label", lambda label, kind: runner)
    result = await EraseStage.execute(
        workflow="Online GPT Erase", image="/view?filename=source.png&type=input", mask_data="mask.png [input]",
    )

    with Image.open(view_url_to_path(result.ui["output"][0])) as edited:
        assert edited.size == source.size
        assert edited.getpixel((0, 0)) == source.getpixel((0, 0))
        assert edited.getpixel((7, 3)) == source_color
        if stroke_reaches_transparency:
            assert not calls
            assert edited.getpixel((1, 1))[3] == 0
            assert edited.getpixel((3, 2))[3] == 0
            assert edited.getpixel((6, 2))[3] == 127
        else:
            assert len(calls) == 1
            assert edited.getpixel((3, 2)) == fill_color


@pytest.mark.parametrize("batch", [False, True])
def test_painter_output_preserves_outside_and_replaces_default_opacity(monkeypatch, tmp_path, batch):
    import folder_paths

    from ComfyTV.runners._media_paths import view_url_to_path
    from ComfyTV.runners._painter_edit import confine_painter_output, load_painter_edit

    monkeypatch.setattr(folder_paths, "get_directory_by_type", lambda _: str(tmp_path))
    monkeypatch.setattr(folder_paths, "get_output_directory", lambda: str(tmp_path))
    source_color = (36, 81, 123, 182)
    result_color = (232, 201, 116, 255)
    original = Image.new("RGBA", (10, 8), source_color)
    transparent_color = (6, 8, 12, 0)
    original.putpixel((3, 3), transparent_color)
    original.save(tmp_path / "source.png")
    Image.new("RGB", (16, 15), result_color[:3]).save(tmp_path / "result.png")
    mask = Image.new("RGBA", (10, 8), (255, 255, 255, 255))
    mask.paste((255, 255, 255, 77), (3, 2, 7, 6))
    mask.putpixel((7, 4), (255, 255, 255, 166))
    mask.save(tmp_path / "mask.png")
    result_url = "/view?filename=result.png"
    payload = json.dumps({"images": [{"image_url": result_url, "index": "1"}], "meta": {"total": 1}}) if batch else result_url

    source, coverage = load_painter_edit("/view?filename=source.png&type=input", "mask.png [input]")
    output_url = confine_painter_output(payload, source, coverage)
    if batch:
        output = json.loads(output_url)
        assert output["meta"] == {"total": 1}
        assert output["images"][0]["index"] == "1"
        output_url = output["images"][0]["image_url"]
    with Image.open(view_url_to_path(output_url)) as image:
        assert image.size == (10, 8)
        for y in range(image.height):
            for x in range(image.width):
                if mask.getpixel((x, y))[3] == 255:
                    assert image.getpixel((x, y)) == source_color
        assert image.getpixel((3, 3)) == result_color
        assert image.getpixel((4, 4)) == result_color
        assert image.getpixel((7, 4)) == (134, 141, 119, 219)


@pytest.mark.asyncio
@pytest.mark.parametrize("has_model_alpha", [True, False])
async def test_transparent_inpaint_uses_new_silhouette_and_blends_alpha(monkeypatch, tmp_path, has_model_alpha):
    import folder_paths

    from ComfyTV.nodes.stages.model_edits import InpaintStage
    from ComfyTV.runners import RUNNER_REGISTRY
    from ComfyTV.runners._media_paths import view_url_to_path

    monkeypatch.setattr(folder_paths, "get_directory_by_type", lambda _: str(tmp_path))
    monkeypatch.setattr(folder_paths, "get_output_directory", lambda: str(tmp_path))
    source = Image.new("RGBA", (5, 1), (0, 0, 255, 0))
    source.putpixel((2, 0), (0, 0, 255, 200))
    source.putpixel((4, 0), (10, 20, 30, 180))
    source.save(tmp_path / "source.png")
    model = Image.new("RGBA", source.size, (255, 0, 0, 255))
    if has_model_alpha:
        model.putpixel((1, 0), (255, 0, 0, 96))
        model.putpixel((2, 0), (17, 17, 17, 0))
        model.putpixel((3, 0), (255, 0, 0, 128))
    model.save(tmp_path / "model.png")
    mask = Image.new("RGBA", source.size, "white")
    mask.paste((255, 255, 255, 77), (1, 0, 3, 1))
    mask.putpixel((3, 0), (255, 255, 255, 166))
    mask.save(tmp_path / "mask.png")

    async def invoke(ctx):
        assert ctx.options["background"] == "transparent"
        assert ctx.main_prompt.startswith("Redesign the silhouette")
        assert "real alpha channel" in ctx.main_prompt
        return json.dumps({"images": [{"image_url": "/view?filename=model.png"}]})

    label = "NanoBanana 3 局部重绘"
    runner = SimpleNamespace(id=f"inpaint/{label}", invoke=invoke)
    monkeypatch.setattr(RUNNER_REGISTRY, "by_label", lambda label, kind: runner)
    execution = InpaintStage.execute(workflow=label, image="/view?filename=source.png&type=input",
                                     mask_data="mask.png [input]", main_prompt="Redesign the silhouette")
    if not has_model_alpha:
        with pytest.raises(RuntimeError, match="returned an opaque image"):
            await execution
        return
    result = await execution
    entry = json.loads(result.ui["output"][0])["images"][0]
    with Image.open(view_url_to_path(entry["image_url"])) as edited:
        assert edited.getpixel((0, 0)) == source.getpixel((0, 0))
        assert edited.getpixel((1, 0)) == (255, 0, 0, 96)
        assert edited.getpixel((2, 0))[3] == 0
        assert edited.getpixel((3, 0)) == (255, 0, 0, 64)
        assert edited.getpixel((4, 0)) == source.getpixel((4, 0))


@pytest.mark.parametrize("path,node_id,class_type,old_fields,new_fields", [
    ("inpaint/GPT局部重绘.json", "10", "OpenAIGPTImageNodeV3", {"model.mask": ["4", 0]},
     {"model.markup": ["201", 0], "model.markup_alpha": ["202", 0]}),
    ("inpaint/Nanobanana 局部重绘.json", "101", "GeminiNanoBanana3", {"images.image_2": ["103", 0]},
     {"images.image_2": ["201", 0]}),
    ("erase/lama-erase.json", "9", "OpenAIGPTImageNodeV3", {"model.markup": ["8", 0]},
     {"model.markup": ["10", 0], "model.markup_alpha": ["11", 0]}),
])
def test_shipped_painter_refreshes_cached_prompt_even_with_same_model(path, node_id, class_type, old_fields, new_fields):
    from ComfyTV.runners.workflow_db.seed import _invalidate_legacy_shipped_api

    row = SimpleNamespace(api_json=json.dumps({node_id: {"class_type": class_type, "inputs": old_fields}}))
    _invalidate_legacy_shipped_api(row, path)
    assert row.api_json is None
    valid = json.dumps({node_id: {"class_type": class_type, "inputs": new_fields}})
    row.api_json = valid
    _invalidate_legacy_shipped_api(row, path)
    assert row.api_json == valid


@pytest.mark.parametrize("runner_id,node_id,guide_key,prompt_key", [
    ("erase/Online GPT Erase", "9", "model.markup", "model.prompt"),
    ("inpaint/GPT局部重绘", "10", "model.markup", "model.prompt"),
    ("inpaint/NanoBanana 3 局部重绘", "101", "images.image_2", "prompt"),
])
def test_numbered_painter_guide_keeps_alpha_and_adds_visible_digits(monkeypatch, tmp_path, runner_id, node_id, guide_key, prompt_key):
    import folder_paths

    from ComfyTV.runners._painter_edit import painter_coverage
    from ComfyTV.runners._painter_guides import apply_numbered_painter_guide
    from ComfyTV.runners.base import RunnerContext

    monkeypatch.setattr(folder_paths, "get_directory_by_type", lambda _: str(tmp_path))
    monkeypatch.setattr(folder_paths, "get_temp_directory", lambda: str(tmp_path))
    source = Image.new("RGB", (120, 80), (32, 64, 100))
    source.save(tmp_path / "source.png")
    mask = Image.new("RGBA", source.size, "white")
    ImageDraw.Draw(mask).ellipse((40, 20, 80, 60), fill=(0, 0, 0, 0))
    ImageDraw.Draw(mask).ellipse((80, 20, 118, 58), fill=(0, 0, 0, 0))
    info = PngImagePlugin.PngInfo()
    info.add_text("comfytv-painter-labels", json.dumps([
        {"number": 1, "x": 60, "y": 40, "radius": 19}, {"number": 2, "x": 99, "y": 39, "radius": 19},
    ]))
    mask_path = tmp_path / "mask.png"
    mask.save(mask_path, pnginfo=info)
    inputs = {guide_key: ["3", 0], "model.markup_alpha": ["4", 0], prompt_key: ["6", 0]}
    workflow = {node_id: {"inputs": inputs}, "6": {"class_type": "StringConcatenate", "inputs": {"string_b": "Keep framing."}}}
    ctx = RunnerContext(runner_id.split('/')[0], upstream={"images": ["/view?filename=source.png&type=input"]},
                        options={"mask_data": "mask.png [input]"})
    apply_numbered_painter_guide(workflow, runner_id, ctx)
    assert inputs["model.markup_alpha"] == ["4", 0]
    assert "Numbers on the red marks" in workflow["6"]["inputs"]["string_b"]
    guide_file = workflow[inputs[guide_key][0]]["inputs"]["image"].removesuffix(" [temp]")
    with Image.open(tmp_path / guide_file) as guide:
        assert guide.size == source.size
        assert guide.getpixel((0, 0)) == source.getpixel((0, 0))
        for x in (60, 99):
            badge = guide.crop((x - 10, 27, x + 10, 53))
            assert badge.getpixel((0, 12)) == (255, 0, 0)
            assert any(color == (255, 255, 255) for _, color in badge.getcolors(512))
    assert painter_coverage(mask_path, source.size).getpixel((60, 40)) == 255
    assert painter_coverage(mask_path, source.size).getpixel((0, 0)) == 0
