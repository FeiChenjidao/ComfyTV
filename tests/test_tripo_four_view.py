import json
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import nodes
import numpy as np
import pytest
import torch
from PIL import Image

from ComfyTV.nodes.stages import four_view as stage
from ComfyTV.runners import tripo_four_view as runner


def test_stage_registered_with_named_direction_outputs():
    from ComfyTV.api.stages import stages_payload
    from ComfyTV.nodes.stages import stage_classes

    assert stage.FourViewStage in stage_classes()
    schema = stage.FourViewStage.define_schema().kw
    assert schema['is_api_node'] and schema['is_output_node']
    assert [item.args[0] for item in schema['outputs']] == ['images', 'front', 'left', 'back', 'right']
    row = next(row for row in stages_payload() if row['node_id'] == 'ComfyTV.FourViewStage')
    assert row['kind'] == 'image-batch' and row['runnable']
    assert row['family'] == 'model-generate'


@pytest.fixture
def flow(tmp_path, monkeypatch):
    import folder_paths

    monkeypatch.setattr(folder_paths, 'get_directory_by_type', lambda kind: str(tmp_path))
    monkeypatch.setattr(folder_paths, 'get_output_directory', lambda: str(tmp_path))
    Image.new('RGB', (3, 2), (255, 127, 0)).save(tmp_path / 'source.png')
    views = [torch.full((1, 2, 3, 3), i / 4) for i in range(4)]
    native = SimpleNamespace(execute=AsyncMock(return_value=('multiview-task', *views)))
    original = SimpleNamespace(hidden='untouched', PREPARE_CLASS_CLONE=Mock(return_value=native))
    monkeypatch.setattr(nodes, 'NODE_CLASS_MAPPINGS', {'TripoImageToMultiviewNode': original})
    return SimpleNamespace(native=native, original=original, views=views, output=tmp_path,
                           hidden=SimpleNamespace(unique_id='42', auth_token_comfy_org='test-session'))


async def test_uses_native_image_to_multiview_and_saves_each_direction(flow):
    payload, urls = await runner.generate_four_views('/view?filename=source.png&type=input', hidden=flow.hidden)
    assert flow.native.hidden is flow.hidden
    assert flow.original.hidden == 'untouched'
    source = flow.native.execute.await_args.kwargs['image']
    assert tuple(source.shape) == (1, 2, 3, 3)
    np.testing.assert_allclose(source[0, 0, 0].numpy(), [1, 127 / 255, 0])
    data = json.loads(payload)
    assert data['meta'] == {'type': 'four-view', 'provider': 'tripo', 'task_id': 'multiview-task'}
    assert [item['role'] for item in data['images']] == ['front', 'left', 'back', 'right']
    assert [item['image_url'] for item in data['images']] == urls
    for i, (role, url) in enumerate(zip(runner.FOUR_VIEW_ROLES, urls)):
        path = runner.view_url_to_path(url)
        assert path.name.endswith(f'_{role}.png')
        with Image.open(path) as image:
            assert image.size == (3, 2)
            assert image.getpixel((0, 0)) == (int(i * 255 / 4),) * 3


@pytest.mark.parametrize('image', ['', '/view?filename=missing.png', 'https://example.invalid/image.png'])
async def test_invalid_input_does_not_submit_paid_request(flow, image):
    with pytest.raises(ValueError, match='reference image'):
        await runner.generate_four_views(image, hidden=flow.hidden)
    flow.native.execute.assert_not_called()


async def test_missing_native_node_fails_before_paid_request(flow, monkeypatch):
    monkeypatch.setattr(nodes, 'NODE_CLASS_MAPPINGS', {})
    with pytest.raises(RuntimeError, match='Update ComfyUI'):
        await runner.generate_four_views('/view?filename=source.png', hidden=flow.hidden)
    flow.native.execute.assert_not_called()


async def test_api_failure_is_propagated_without_publishing_images(flow):
    flow.native.execute.side_effect = RuntimeError('provider failed')
    with pytest.raises(RuntimeError, match='provider failed'):
        await runner.generate_four_views('/view?filename=source.png', hidden=flow.hidden)
    assert not (flow.output / 'comfytv').exists()


@pytest.mark.parametrize('bad', [None, torch.empty(0, 2, 3, 3), torch.zeros(1, 2, 3, 1)])
async def test_missing_or_invalid_side_never_shifts_or_saves_other_views(flow, bad):
    flow.native.execute.return_value = ('task', flow.views[0], bad, *flow.views[2:])
    with pytest.raises(RuntimeError, match='left view'):
        await runner.generate_four_views('/view?filename=source.png', hidden=flow.hidden)
    assert not (flow.output / 'comfytv').exists()


async def test_partial_save_failure_removes_the_whole_group(flow, monkeypatch):
    original_save = Image.Image.save
    count = 0

    def fail_second(self, *args, **kwargs):
        nonlocal count
        count += 1
        if count == 2:
            raise OSError('disk full')
        return original_save(self, *args, **kwargs)

    monkeypatch.setattr(Image.Image, 'save', fail_second)
    with pytest.raises(OSError, match='disk full'):
        await runner.generate_four_views('/view?filename=source.png', hidden=flow.hidden)
    assert not list((flow.output / 'comfytv/four_view').glob('*.png'))


async def test_truncated_native_output_has_a_clear_missing_direction_error(flow):
    flow.native.execute.return_value = ('task', flow.views[0])
    with pytest.raises(RuntimeError, match='no left view'):
        await runner.generate_four_views('/view?filename=source.png', hidden=flow.hidden)
    assert not (flow.output / 'comfytv').exists()


async def test_full_stage_pipeline_publishes_five_outputs_and_persists_direction_metadata(flow, monkeypatch):
    from ComfyTV.nodes.stages.common import emit

    persisted = Mock(return_value=81)
    monkeypatch.setattr(emit, '_persist', persisted)
    monkeypatch.setattr(stage.FourViewStage, 'hidden', flow.hidden, raising=False)
    result = await stage.FourViewStage.execute(image='/view?filename=source.png', project_id='project')
    assert len(result.values) == 5
    payload = json.loads(result.values[0])
    assert result.values[1:] == tuple(item['image_url'] for item in payload['images'])
    assert len(result.ui['images']) == 4
    assert result.ui['output_id'] == [81]
    assert persisted.call_args.kwargs['output_type'] == 'images'
    assert persisted.call_args.kwargs['payload_json']['meta']['task_id'] == 'multiview-task'


async def test_stage_emits_batch_and_four_independent_sockets(flow, monkeypatch):
    generate = AsyncMock(return_value=('batch-json', ['front.png', 'left.png', 'back.png', 'right.png']))
    emit = Mock(return_value='published')
    monkeypatch.setattr(stage, 'generate_four_views', generate)
    monkeypatch.setattr(stage, '_stage_emit_auto', emit)
    monkeypatch.setattr(stage, '_emit_progress', Mock())
    monkeypatch.setattr(stage.FourViewStage, 'hidden', flow.hidden, raising=False)
    result = await stage.FourViewStage.execute(image='/source', project_id='p1', parent_output_id=9)
    assert result == 'published'
    generate.assert_awaited_once_with('/source', hidden=flow.hidden)
    args = emit.call_args.kwargs
    assert args['payload_str'] == 'batch-json'
    assert args['extra_outputs'] == ['front.png', 'left.png', 'back.png', 'right.png']
    assert args['project_id'] == 'p1' and args['parent_output_id'] == 9
    assert args['duration_ms'] >= 0
