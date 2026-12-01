from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import nodes
import numpy as np
import pytest
from PIL import Image

from ComfyTV.nodes.stages import smart_uv as stage
from ComfyTV.runners import tripo_smart_uv as runner


def test_stage_is_registered_with_model_and_atlas_outputs():
    from ComfyTV.api.stages import stages_payload
    from ComfyTV.nodes.stages import stage_classes

    assert stage.ModelSmartUVStage in stage_classes()
    schema = stage.ModelSmartUVStage.define_schema().kw
    assert schema["is_api_node"] and schema["is_output_node"]
    assert len(schema["outputs"]) == 2
    row = next(row for row in stages_payload() if row["node_id"] == "ComfyTV.ModelSmartUVStage")
    assert row["kind"] == "model"
    assert row["runnable"] and row["workflow_kind"] is None


@pytest.fixture
def flow(tmp_path, monkeypatch):
    import folder_paths

    source = tmp_path / "source.glb"
    source.write_bytes(b"source model")
    monkeypatch.setattr(folder_paths, "get_directory_by_type", lambda kind: str(tmp_path))
    monkeypatch.setattr(folder_paths, "get_output_directory", lambda: str(tmp_path))
    imported_file = Mock()
    monkeypatch.setattr(runner, "Types", SimpleNamespace(File3D=Mock(return_value=imported_file)))
    output_file = Mock()
    output_file.save_to.side_effect = lambda path: Path(path).write_bytes(b"unwrapped model")
    pixels = np.array([[[1.0, 0.0, 0.5], [0.0, 1.0, 0.25]]], dtype=np.float32)
    atlas = Mock()
    atlas.cpu.return_value.numpy.return_value = pixels
    importer = SimpleNamespace(execute=AsyncMock(return_value=("import-task",)))
    uv = SimpleNamespace(execute=AsyncMock(return_value=("uv-task", output_file, None, [atlas])))
    native_import = SimpleNamespace(hidden="original", PREPARE_CLASS_CLONE=Mock(return_value=importer))
    native_uv = SimpleNamespace(hidden="original", PREPARE_CLASS_CLONE=Mock(return_value=uv))
    monkeypatch.setattr(nodes, "NODE_CLASS_MAPPINGS", {
        "TripoImportModelNode": native_import, "TripoSmartUVNode": native_uv,
    })
    return SimpleNamespace(
        output=tmp_path, source=source, imported_file=imported_file, file=output_file,
        importer=importer, uv=uv, atlas=atlas, native_import=native_import, native_uv=native_uv,
        hidden=SimpleNamespace(unique_id="17", auth_token_comfy_org="test-login"),
    )


@pytest.mark.parametrize("suffix,bake", [(".glb", True), (".fbx", False)])
async def test_imports_model_and_saves_native_result_and_atlas(flow, suffix, bake):
    if suffix == ".fbx":
        flow.uv.execute.return_value = ("uv-task", None, flow.file, [flow.atlas])
    model_url, atlas_url = await runner.unwrap_model_uv(
        "/view?filename=source.glb&type=output", bake=bake, hidden=flow.hidden,
    )
    saved = runner.view_url_to_path(model_url)
    assert saved.suffix == suffix
    assert saved.read_bytes() == b"unwrapped model"
    atlas_path = runner.view_url_to_path(atlas_url)
    assert atlas_path.suffix == ".png"
    with Image.open(atlas_path) as image:
        assert image.size == (2, 1)
        assert image.getpixel((0, 0)) == (255, 0, 127)
    runner.Types.File3D.assert_called_once_with(str(flow.source))
    flow.importer.execute.assert_awaited_once_with(model_3d=flow.imported_file)
    flow.uv.execute.assert_awaited_once_with(model_task_id="import-task", bake=bake)
    assert flow.importer.hidden is flow.hidden and flow.uv.hidden is flow.hidden
    assert flow.native_import.hidden == flow.native_uv.hidden == "original"


@pytest.mark.parametrize("suffix", [".fbx", ".obj", ".stl"])
async def test_accepts_imported_mesh_formats(flow, suffix):
    source = flow.output / f"imported{suffix}"
    source.write_bytes(b"external model")
    await runner.unwrap_model_uv(
        f"/view?filename={source.name}&type=output", bake=False, hidden=flow.hidden,
    )
    runner.Types.File3D.assert_called_once_with(str(source))


@pytest.mark.parametrize("model", ["", "/view?filename=missing.glb", "https://example.invalid/model.glb"])
async def test_invalid_source_does_not_call_api(flow, model):
    with pytest.raises(ValueError, match="Connect a saved"):
        await runner.unwrap_model_uv(model, bake=True, hidden=flow.hidden)
    flow.importer.execute.assert_not_called()


async def test_rejects_unsupported_format_and_path_traversal(flow):
    (flow.output / "splat.ply").touch()
    for model, message in [
        ("/view?filename=splat.ply&type=output", "Export other formats as GLB"),
        ("/view?filename=../outside.glb&type=output", "escapes"),
    ]:
        with pytest.raises(ValueError, match=message):
            await runner.unwrap_model_uv(model, bake=True, hidden=flow.hidden)
    flow.importer.execute.assert_not_called()


async def test_missing_smart_uv_node_fails_before_import(flow, monkeypatch):
    monkeypatch.delitem(nodes.NODE_CLASS_MAPPINGS, "TripoSmartUVNode")
    with pytest.raises(RuntimeError, match="Update ComfyUI"):
        await runner.unwrap_model_uv("/view?filename=source.glb", bake=True, hidden=flow.hidden)
    flow.importer.execute.assert_not_called()


@pytest.mark.parametrize("result,message", [
    (("task", None, None, []), "no model"),
    (("task", "file", None, []), "no UV atlas"),
    (("task", "file", None, None), "no UV atlas"),
])
async def test_incomplete_result_is_not_saved(flow, result, message):
    flow.uv.execute.return_value = result
    with pytest.raises(RuntimeError, match=message):
        await runner.unwrap_model_uv("/view?filename=source.glb", bake=True, hidden=flow.hidden)
    flow.file.save_to.assert_not_called()


async def test_api_failure_is_not_published(flow):
    flow.uv.execute.side_effect = RuntimeError("Tripo Smart UV failed")
    with pytest.raises(RuntimeError, match="Tripo Smart UV failed"):
        await runner.unwrap_model_uv("/view?filename=source.glb", bake=True, hidden=flow.hidden)
    flow.file.save_to.assert_not_called()


async def test_failed_atlas_save_cleans_up_partial_model(flow, monkeypatch):
    monkeypatch.setattr(Image.Image, "save", Mock(side_effect=OSError("disk full")))
    with pytest.raises(OSError, match="disk full"):
        await runner.unwrap_model_uv("/view?filename=source.glb", bake=True, hidden=flow.hidden)
    assert not list((flow.output / "comfytv" / "smart_uv").iterdir())


async def test_stage_publishes_both_sockets_and_persists_atlas_for_restore(monkeypatch):
    hidden = SimpleNamespace(unique_id="17")
    unwrap = AsyncMock(return_value=("/result.glb", "/atlas.png"))
    emit = Mock(return_value="emitted")
    monkeypatch.setattr(stage.ModelSmartUVStage, "hidden", hidden, raising=False)
    monkeypatch.setattr(stage, "unwrap_model_uv", unwrap)
    monkeypatch.setattr(stage, "_emit_progress", Mock())
    monkeypatch.setattr(stage, "_stage_emit_auto", emit)
    result = await stage.ModelSmartUVStage.execute(
        model="/source.glb", bake=False, project_id="project", parent_output_id=15,
    )
    unwrap.assert_awaited_once_with("/source.glb", bake=False, hidden=hidden)
    emit.assert_called_once_with(
        stage.ModelSmartUVStage, project_id="project", payload_str="/result.glb",
        parent_output_id=15, picked_payload="/atlas.png",
        params={"bake": False, "uv_atlas": "/atlas.png"},
    )
    assert result == "emitted"
