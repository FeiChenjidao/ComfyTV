"""P2 rejects a link to its empty format before File3DFirst can run."""
import json
from copy import deepcopy
from pathlib import Path

import pytest

from ComfyTV.nodes.file3d_first import File3DFirst
from ComfyTV.runners import local_comfy, workflow_db
from ComfyTV.runners._workflow_mutate import _apply_model_compatibility
from ComfyTV.runners.base import RunnerContext


ROOT = Path(__file__).resolve().parents[1] / 'workflows/model'


def _links_to(workflow, source, slot):
    return [(nid, name) for nid, node in workflow.items()
            for name, value in (node.get('inputs') or {}).items()
            if value == [source, slot]]


def _native_p2_output_check(workflow, source, quad):
    # Mirrors native p_series_check_outputs -> validate_output_unlinked.
    # Unlike null selection, this runs BEFORE generating any model.
    if _links_to(workflow, source, 1 if quad else 2):
        raise ValueError('P2 empty output must be unlinked')


@pytest.mark.parametrize('quad', [False, True])
@pytest.mark.parametrize('class_type', [
    'TripoPSeriesTextToModelNode', 'TripoPSeriesImageToModelNode', 'TripoPSeriesMultiviewToModelNode',
])
@pytest.mark.parametrize('nested', [False, True])
def test_adapter_selects_live_format_before_native_check(quad, class_type, nested):
    workflow = {
        'p2': {'class_type': class_type, 'inputs': (
            {'model': {'quad': quad}} if nested else {'model': 'P2', 'model.quad': quad})},
        'pick': {'class_type': 'File3DFirst', 'inputs': {'model_a': ['p2', 1], 'model_b': ['p2', 2]}},
    }
    with pytest.raises(ValueError, match='must be unlinked'):
        _native_p2_output_check(workflow, 'p2', quad)
    _apply_model_compatibility(workflow)
    _native_p2_output_check(workflow, 'p2', quad)
    active = 2 if quad else 1
    assert workflow['pick']['inputs'] == {'model_a': ['p2', active], 'model_b': ['p2', active]}
    # Exercise selection with a non-empty object only on the native live slot.
    model = object()
    outputs = [None, None if quad else model, model if quad else None]
    values = {name: outputs[link[1]] for name, link in workflow['pick']['inputs'].items()}
    assert File3DFirst.execute(**values).values == (model,)


def _shipped_config():
    gui = json.loads((ROOT / 'tripo-p2.json').read_text(encoding='utf8'))
    preset = json.loads((ROOT / 'tripo-p2_preset.json').read_text(encoding='utf8'))
    # Preserve the real shipped links and named widget values. UI-only metadata
    # is irrelevant to preparation; production's GUI converter emits this shape.
    links = {link[0]: link for link in gui['links']}
    api = {}
    for node in gui['nodes']:
        inputs = dict(node.get('widgets_values_named') or {})
        for inp in node.get('inputs') or []:
            if inp.get('link') is not None:
                link = links[inp['link']]
                inputs[inp['name']] = [str(link[1]), link[2]]
        api[str(node['id'])] = {'class_type': node['type'], 'inputs': inputs}
    return {**preset, 'api_json': api}


@pytest.mark.parametrize('quad', [False, True])
@pytest.mark.parametrize('images,source,adapter', [
    (['front.png'], '48', '63'),
    (['front.png', 'left.png'], '47', '62'),
    (['front.png', None, 'back.png'], '47', '62'),
    (['front.png', 'left.png', 'back.png', 'right.png'], '47', '62'),
    (['front.png', None, None, None, 'extra.png'], '48', '63'),
])
def test_preparation_uses_effective_quad_for_all_shipped_image_branches(monkeypatch, quad, images, source, adapter):
    config = _shipped_config()
    original = deepcopy(config)
    monkeypatch.setattr(workflow_db, 'get_workflow_for_invoke', lambda *_: config)
    ctx = RunnerContext(kind='model', options={'quad': quad, 'face_limit': 10000},
                        upstream={'images': [f'/view?filename={name}&type=input' if name else None for name in images]})
    workflow, result, _ = local_comfy.prepare_workflow('model/Tripo P2', {'model'}, ctx)
    _native_p2_output_check(workflow, source, quad)
    assert workflow[source]['inputs']['model.quad'] is quad
    assert workflow[adapter]['inputs'] == {'model_a': [source, 2 if quad else 1],
                                          'model_b': [source, 2 if quad else 1]}
    assert result['node'] == '43'
    assert workflow['43']['inputs']['mesh'] == ['64', 0]
    assert ('48' in workflow) != ('47' in workflow)
    assert config == original  # Preparing a run must not rewrite saved workflows.


def test_ordinary_tripo_and_non_adapter_connections_keep_their_contract():
    workflow = {
        'p2': {'class_type': 'TripoPSeriesImageToModelNode', 'inputs': {'model.quad': False}},
        'ordinary': {'class_type': 'TripoImageToModelNodeV2', 'inputs': {'quad': True}},
        'pick': {'class_type': 'File3DFirst', 'inputs': {'model_a': ['ordinary', 1], 'model_b': ['ordinary', 2]}},
        'save': {'class_type': 'SaveGLB', 'inputs': {'mesh': ['p2', 2]}},
    }
    before = deepcopy(workflow)
    _apply_model_compatibility(workflow)
    assert workflow == before


def test_linked_quad_is_not_guessed_and_task_id_links_are_untouched():
    workflow = {
        'p2': {'class_type': 'TripoPSeriesImageToModelNode', 'inputs': {'model.quad': ['switch', 0]}},
        'pick': {'class_type': 'File3DFirst', 'inputs': {'model_a': ['p2', 1], 'model_b': ['p2', 2]}},
        'task': {'class_type': 'File3DFirst', 'inputs': {'model_a': ['p2', 0]}},
    }
    before = deepcopy(workflow)
    _apply_model_compatibility(workflow)
    assert workflow == before
