"""Texture workflow contracts checked against ComfyUI partner nodes, 2026-12-09."""
import json
import shutil
from pathlib import Path
from unittest.mock import AsyncMock

import pytest

from ComfyTV.nodes.stages import texture as stage
from ComfyTV.runners import RunnerContext, WORKFLOW_KINDS
from ComfyTV.runners.local_comfy import prepare_workflow
from ComfyTV.runners import workflow_db


ROOT = Path(__file__).resolve().parents[1] / 'workflows/model-texture'
STEMS = ['tripo-texture', 'meshy-texture', 'meshy-texture-multiview',
         'meshy-texture-n1', 'hunyuan-texture']


def config(stem):
    cfg = json.loads((ROOT / f'{stem}_preset.json').read_text(encoding='utf-8'))
    cfg['api_json'] = json.loads((ROOT / f'{stem}.api.json').read_text(encoding='utf-8'))
    return cfg


def prepare(monkeypatch, stem, *, model='', images=None, prompt='', options=None):
    cfg = config(stem)
    monkeypatch.setattr(workflow_db, 'get_workflow_for_invoke', lambda kind, label: cfg)
    urls = [f'/view?filename={image}&type=output' if image else None for image in (images or [])]
    ctx = RunnerContext(kind='model-texture', main_prompt=prompt,
                        upstream={'models': [model], 'images': urls}, options=options or {})
    return prepare_workflow('model-texture/' + cfg['label'], {'model-texture'}, ctx)[0]


def test_texture_stage_is_registered_with_model_preview_and_its_own_workflows():
    from ComfyTV.api.stages import stages_payload
    from ComfyTV.nodes.stages import stage_classes

    assert 'model-texture' in WORKFLOW_KINDS
    assert stage.ModelTextureStage in stage_classes()
    row = next(r for r in stages_payload() if r['node_id'] == 'ComfyTV.ModelTextureStage')
    assert row['kind'] == 'model'
    assert row['family'] == row['workflow_kind'] == 'model-texture'
    assert row['runnable']
    schema = stage.ModelTextureStage.define_schema().kw
    assert schema['is_output_node']
    assert '纹理化模型' in schema['search_aliases']
    names = [item.args[0] for item in schema['inputs']]
    assert {'workflow', 'model', 'meshy_task_id', 'main_prompt', 'images', 'custom_params'} <= set(names)


async def test_stage_preserves_model_reference_slots_and_task_id(monkeypatch):
    run = AsyncMock(return_value='published')
    monkeypatch.setattr(stage, 'run_stage_workflow', run)
    result = await stage.ModelTextureStage.execute(
        workflow='Meshy Texture（N1）', model='source.glb', meshy_task_id=' task-123 ',
        main_prompt='copper', images={'image0': 'front.png', 'image3': 'side.png'},
        custom_params='{"items":[{"key":"enable_original_uv","value":false}]}',
        project_id='project', parent_output_id=18,
    )
    assert result == 'published'
    kw = run.await_args.kwargs
    assert kw['kind'] == 'model-texture'
    assert kw['upstream'] == {'models': ['source.glb'], 'images': ['front.png', None, None, 'side.png']}
    assert kw['options'] == {'meshy_task_id': 'task-123'}
    assert kw['parent_output_id'] == 18


def test_tripo_imports_model_binds_prompt_and_keeps_both_native_formats(monkeypatch):
    graph = prepare(monkeypatch, 'tripo-texture', model='/view?filename=source.fbx&type=output',
                    prompt='weathered copper', options={'pbr': False, 'texture_quality': 'extreme'})
    assert graph['1']['inputs']['model'] == '/view?filename=source.fbx&type=output'
    assert graph['2']['inputs']['model_3d'] == ['1', 0]
    assert graph['5']['inputs']['model_task_id'] == ['2', 0]
    assert graph['5']['inputs']['texture_prompt'] == 'weathered copper'
    assert graph['5']['inputs']['pbr'] is False
    assert graph['5']['inputs']['texture_quality'] == 'extreme'
    assert graph['8']['inputs'] == {'model_a': ['5', 1], 'model_b': ['5', 2]}


@pytest.mark.parametrize('stem', ['tripo-texture', 'hunyuan-texture'])
@pytest.mark.parametrize('model,prompt', [('', 'copper'), ('source.glb', '')])
def test_model_or_prompt_missing_fails_before_execution(monkeypatch, stem, model, prompt):
    with pytest.raises(RuntimeError):
        prepare(monkeypatch, stem, model=model, prompt=prompt)


@pytest.mark.parametrize('stem', ['meshy-texture', 'meshy-texture-multiview', 'meshy-texture-n1'])
def test_meshy_requires_real_task_id_even_when_a_model_is_connected(monkeypatch, stem):
    with pytest.raises(RuntimeError, match='meshy_task_id'):
        prepare(monkeypatch, stem, model='source.glb', prompt='copper', images=['front.png'])


def test_meshy_text_only_drops_empty_style_image_loader(monkeypatch):
    graph = prepare(monkeypatch, 'meshy-texture', prompt='copper', options={'meshy_task_id': 'task'})
    assert graph['5']['inputs']['text_style_prompt'] == 'copper'
    assert graph['5']['inputs']['meshy_task_id'] == ['6', 0]
    assert graph['6']['inputs']['value'] == 'task'
    assert 'image_style' not in graph['5']['inputs']
    assert '1' not in graph
    assert graph['8']['inputs'] == {'model_a': ['5', 2], 'model_b': ['5', 3]}


def test_meshy_style_image_without_prompt_is_bound(monkeypatch):
    graph = prepare(monkeypatch, 'meshy-texture', images=['front.png'], options={'meshy_task_id': 'task'})
    assert graph['5']['inputs']['text_style_prompt'] == ''
    assert graph['5']['inputs']['image_style'] == ['1', 0]
    assert graph['1']['inputs']['image'] == 'front.png [output]'


@pytest.mark.parametrize('stem', ['meshy-texture-multiview', 'meshy-texture-n1'])
@pytest.mark.parametrize('images', [['front.png'], ['front.png', None, None, 'side.png'],
                                  ['front.png', 'left.png', 'back.png', 'right.png']])
def test_multiview_keeps_only_connected_reference_slots(monkeypatch, stem, images):
    graph = prepare(monkeypatch, stem, images=images, options={'meshy_task_id': 'task'})
    n1 = stem.endswith('-n1')
    expected = {}
    for i, image in enumerate(images):
        name = ('front_view' if i == 0 else f'extra_views.view{i-1}') if n1 else f'multiview_images.image{i}'
        if image:
            expected[name] = [str(i+1), 0]
            assert graph[str(i+1)]['inputs']['image'] == image + ' [output]'
        else:
            assert str(i+1) not in graph
    image_inputs = {k: v for k, v in graph['5']['inputs'].items()
                    if k == 'front_view' or k.startswith(('extra_views.', 'multiview_images.'))}
    assert image_inputs == expected
    slot = 1 if n1 else 2
    assert graph['8']['inputs'] == {'model_a': ['5', slot], 'model_b': ['5', slot+1]}


@pytest.mark.parametrize('stem', ['meshy-texture-multiview', 'meshy-texture-n1'])
def test_multiview_requires_first_reference(monkeypatch, stem):
    with pytest.raises(RuntimeError, match='第一张'):
        prepare(monkeypatch, stem, images=[None, 'side.png'], options={'meshy_task_id': 'task'})


def test_hunyuan_binds_saved_fbx_and_prompt_to_texture_editor(monkeypatch):
    graph = prepare(monkeypatch, 'hunyuan-texture', model='/view?filename=source.fbx&type=output',
                    prompt='copper', options={'seed': 12})
    assert graph['5']['class_type'] == 'Tencent3DTextureEditNode'
    assert graph['5']['inputs'] == {'model_3d': ['1', 0], 'prompt': 'copper', 'seed': 12}
    assert graph['9']['inputs']['mesh'] == ['5', 0]


def test_all_five_workflows_are_seeded_and_default_to_tripo(reset_db, tmp_path, monkeypatch):
    root = tmp_path / 'workflows'
    shutil.copytree(ROOT, root / 'model-texture')
    monkeypatch.setattr(workflow_db.seed, '_WORKFLOWS_DIR', root)
    workflow_db.seed_workflows_from_disk(('model-texture',))
    assert workflow_db.get_default_label('model-texture') == 'Tripo Texture'
    for stem in STEMS:
        cfg = config(stem)
        state = workflow_db.get_workflow_state('model-texture', cfg['label'])
        assert state['has_api']
        saved = workflow_db.get_workflow_config('model-texture', cfg['label'])
        assert saved['meta']['operation'] == 'texture'


@pytest.mark.parametrize('stem', STEMS)
def test_editable_gui_converts_without_shifting_provider_widgets(stem):
    from ComfyTV.runners.vendor.workflow_to_api import convert_ui_to_api

    # Native widget order matters: Meshy text_style_prompt precedes resolution,
    # and task IDs are connection sockets, not widgets.
    fields = {
        'PrimitiveString': {'value': ('STRING',)},
        'ModelFile3D': {'model': ('STRING',)},
        'LoadImage': {'image': ('COMBO',)},
        'TripoImportModelNode': {'model_3d': ('FILE_3D',)},
        'TripoTextureNodeV2': {
            'model_task_id': ('MODEL_TASK_ID',), 'pbr': ('BOOLEAN',), 'texture_seed': ('INT',),
            'texture_quality': (['standard', 'detailed', 'extreme'],),
            'texture_alignment': (['original_image', 'geometry'],), 'texture_prompt': ('STRING',),
            'model_version': (['v3.0-20250812'],), 'part_names': ('STRING',),
        },
        'MeshyTextureNode': {
            'model': (['meshy-7', 'meshy-6', 'latest'],), 'meshy_task_id': ('MESHY_TASK_ID,STRING',),
            'enable_original_uv': ('BOOLEAN',), 'pbr': ('BOOLEAN',),
            'text_style_prompt': ('STRING',), 'texture_resolution': (['2k', '4k', '8k'],),
            'image_style': ('IMAGE',),
        },
        'MeshyTextureMultiViewNode': {
            'model': (['meshy-7'],), 'meshy_task_id': ('MESHY_TASK_ID,STRING',),
            **{f'multiview_images.image{i}': ('IMAGE',) for i in range(4)},
            'enable_original_uv': ('BOOLEAN',), 'pbr': ('BOOLEAN',),
            'texture_resolution': (['2k', '4k', '8k'],),
        },
        'MeshyTextureN1Node': {
            'model': (['meshy-n1'],), 'meshy_task_id': ('MESHY_TASK_ID,STRING',),
            'front_view': ('IMAGE',), **{f'extra_views.view{i}': ('IMAGE',) for i in range(3)},
            'enable_original_uv': ('BOOLEAN',),
        },
        'Tencent3DTextureEditNode': {
            'model_3d': ('FILE_3D',), 'prompt': ('STRING',),
            'seed': ('INT', {'control_after_generate': True}),
        },
        'File3DFirst': {'model_a': ('FILE_3D',), 'model_b': ('FILE_3D',)},
        'SaveGLB': {'mesh': ('FILE_3D',), 'filename_prefix': ('STRING',)},
    }
    info = {ct: {'input': {'required': inputs}, 'input_order': {'required': list(inputs)}}
            for ct, inputs in fields.items()}
    gui = json.loads((ROOT / f'{stem}.json').read_text(encoding='utf-8'))
    api = config(stem)['api_json']
    converted = convert_ui_to_api(gui, info)
    for nid, node in api.items():
        assert converted[nid]['class_type'] == node['class_type']
        assert converted[nid]['inputs'] == node['inputs']
