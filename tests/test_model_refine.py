import json
from pathlib import Path
from unittest.mock import AsyncMock, Mock

import pytest

from ComfyTV.nodes.stages import retopology as stage
from ComfyTV.nodes.model_file3d import ModelFile3D
from ComfyTV.runners import RunnerContext, WORKFLOW_KINDS
from ComfyTV.runners.local_comfy import prepare_workflow


ROOT = Path(__file__).resolve().parent.parent


def test_refine_is_registered_with_its_own_workflow_family():
    from ComfyTV.api.stages import stages_payload
    from ComfyTV.nodes.stages import stage_classes

    assert 'model-refine' in WORKFLOW_KINDS
    assert stage.ModelRefineStage in stage_classes()
    assert stage.ModelRetopologyStage in stage_classes()
    row = next(row for row in stages_payload() if row['node_id'] == 'ComfyTV.ModelRefineStage')
    assert row['kind'] == 'model'
    assert row['family'] == 'model-refine'
    assert row['workflow_kind'] == 'model-refine'
    schema = stage.ModelRefineStage.define_schema().kw
    names = [item.args[0] for item in schema['inputs']]
    assert 'workflow' in names and 'model' in names and 'custom_params' in names
    assert 'face_limit' not in names  # Defined by the workflow, not a provider union.


async def test_refine_routes_model_and_reference_slots_to_selected_workflow(monkeypatch):
    run = AsyncMock(return_value='emitted')
    monkeypatch.setattr(stage, 'run_stage_workflow', run)
    result = await stage.ModelRefineStage.execute(
        workflow='Provider refinement', model='/view?filename=model.glb&type=output',
        project_id='project', parent_output_id=17, main_prompt='Preserve detail',
        images={'image0': 'front.png', 'image3': 'right.png'},
        custom_params='{"items":[{"key":"face_limit","value":8000}]}',
    )
    assert result == 'emitted'
    kwargs = run.await_args.kwargs
    assert kwargs['kind'] == 'model-refine'
    assert kwargs['label'] == 'Provider refinement'
    assert kwargs['upstream']['models'] == ['/view?filename=model.glb&type=output']
    assert kwargs['upstream']['images'] == ['front.png', None, None, 'right.png', None]
    assert kwargs['parent_output_id'] == 17
    assert json.loads(kwargs['custom_params'])['items'][0]['value'] == 8000


async def test_refine_rejects_missing_model_before_invocation(monkeypatch):
    run = AsyncMock()
    monkeypatch.setattr(stage, 'run_stage_workflow', run)
    with pytest.raises(ValueError, match='Connect a saved 3D model'):
        await stage.ModelRefineStage.execute(workflow='Tripo Retopology', model='')
    run.assert_not_awaited()


@pytest.mark.parametrize('quad', [False, True])
def test_shipped_refine_graph_binds_real_model_and_texture_options(monkeypatch, quad):
    from ComfyTV.runners import workflow_db

    root = ROOT / 'workflows/model-refine'
    config = json.loads((root / 'tripo-retopology_preset.json').read_text(encoding='utf-8'))
    config['api_json'] = json.loads((root / 'tripo-retopology.api.json').read_text(encoding='utf-8'))
    monkeypatch.setattr(workflow_db, 'get_workflow_for_invoke', lambda kind, label: config)
    ctx = RunnerContext(kind='model-refine', upstream={'models': ['/view?filename=source.glb&type=output']},
                        options={'face_limit': 8000, 'quad': quad, 'bake': False})
    workflow, result, _ = prepare_workflow('model-refine/Tripo Retopology', {'model-refine'}, ctx)
    assert workflow['1']['inputs']['model'] == ctx.upstream['models'][0]
    assert workflow['2']['inputs']['model_3d'] == ['1', 0]
    assert workflow['3']['inputs']['model_task_id'] == ['2', 0]
    assert workflow['3']['inputs']['face_limit'] == 8000
    assert workflow['3']['inputs']['quad'] is quad
    assert workflow['3']['inputs']['bake'] is False
    assert workflow['4']['inputs'] == {'model_a': ['3', 2], 'model_b': ['3', 3]}
    assert workflow['5']['inputs']['mesh'] == ['4', 0]
    assert result == {'type': 'ui_save_url', 'node': '5'}


def test_model_bridge_resolves_saved_file_and_rejects_invalid_paths(tmp_path, monkeypatch):
    from ComfyTV.nodes import model_file3d as bridge
    import folder_paths

    source = tmp_path / 'source.fbx'
    source.write_bytes(b'quad model')
    monkeypatch.setattr(folder_paths, 'get_directory_by_type', lambda kind: str(tmp_path))
    file = object()
    factory = Mock(return_value=file)
    monkeypatch.setattr(bridge.Types, 'File3D', factory)
    assert ModelFile3D.execute('/view?filename=source.fbx&type=output').values == (file,)
    factory.assert_called_once_with(str(source))
    with pytest.raises(ValueError, match='Connect a saved 3D model'):
        ModelFile3D.execute('/view?filename=missing.glb&type=output')
    with pytest.raises(ValueError, match='escapes'):
        ModelFile3D.execute('/view?filename=../outside.glb&type=output')


def test_shipped_refine_is_discovered_with_its_api_and_metadata(reset_db, tmp_path, monkeypatch):
    from ComfyTV.runners import workflow_db
    import shutil

    root = tmp_path / 'workflows'
    shutil.copytree(ROOT / 'workflows/model-refine', root / 'model-refine')
    monkeypatch.setattr(workflow_db.seed, '_WORKFLOWS_DIR', root)
    workflow_db.seed_workflows_from_disk(('model-refine',))
    assert workflow_db.get_workflow_state('model-refine', 'Tripo Retopology')['has_api']
    cfg = workflow_db.get_workflow_config('model-refine', 'Tripo Retopology')
    assert cfg is not None and cfg['has_api']
    assert cfg['meta']['operation'] == 'refine'
    assert cfg['meta']['provider'] == 'tripo'
    assert workflow_db.get_default_label('model-refine') == 'Tripo Retopology'


def test_refine_gui_converts_to_the_shipped_api_without_losing_quad_fallback():
    from ComfyTV.runners.vendor.workflow_to_api import convert_ui_to_api

    root = ROOT / 'workflows/model-refine'
    gui = json.loads((root / 'tripo-retopology.json').read_text(encoding='utf-8'))
    api = json.loads((root / 'tripo-retopology.api.json').read_text(encoding='utf-8'))
    inputs = {
        'ModelFile3D': {'model': ('STRING', {'default': ''})},
        'TripoImportModelNode': {'model_3d': ('FILE_3D',)},
        'TripoRetopologyNode': {
            'model_task_id': ('MODEL_TASK_ID',), 'face_limit': ('INT', {'default': -1}),
            'quad': ('BOOLEAN', {'default': False}), 'bake': ('BOOLEAN', {'default': True}),
            'part_names': ('STRING', {'default': ''}),
        },
        'File3DFirst': {'model_a': ('FILE_3D',), 'model_b': ('FILE_3D',)},
        'SaveGLB': {'mesh': ('FILE_3D',), 'filename_prefix': ('STRING', {'default': '3d/ComfyUI'})},
    }
    object_info = {name: {'input': {'required': fields}, 'input_order': {'required': list(fields)}}
                   for name, fields in inputs.items()}
    converted = convert_ui_to_api(gui, object_info)
    for key, node in api.items():
        assert converted[key]['class_type'] == node['class_type']
        assert converted[key]['inputs'] == node['inputs']
