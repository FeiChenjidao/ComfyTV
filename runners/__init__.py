import logging

from .base import (
    OutputPayload,
    Runner,
    RunnerContext,
    RunnerRegistry,
    StageKind,
)
from .local_comfy import LocalComfyUIRunner
from .fake_multishot import FakeMultishotRunner
from .ignis_image import ignis_image_runners
from .ignis_erase import IgnisGuidedEditRunner
from .ignis_video import ignis_video_runners
from ._ignis import has_ignis_token
from . import workflow_db


_log = logging.getLogger(__name__)

WORKFLOW_KINDS: tuple[str, ...] = (
    'text', 'image', 'shot-images', 'video', 'audio', 'speech',
    'storyboard', 'panorama', 'timeline',
    'upscale', 'outpaint', 'inpaint', 'erase', 'image-edit', 'multiangle',
    'cutout', 'audio-vocal', 'audio-bg', 'model', 'model-refine', 'model-texture',
    'split-part', 'material-estimate', 'speech-to-text', 'layer-separation', 'custom',
)

WORKFLOW_LABEL_ALIASES: dict[tuple[str, str], str] = {
    ('erase', 'LaMa Erase'): 'Online GPT Erase',
    ('image', 'NanoBanana2'): 'NanoBanana 3',
    ('image', 'NanoBanana 2.1'): 'NanoBanana 3',
    ('inpaint', 'Nanobanana 局部重绘'): 'NanoBanana 3 局部重绘',
    ('layer-separation', 'Seedream5.0Pro 图层分离'): 'Seedream5.5 图层分离',
}


def _workflow_runners_from_db() -> list[LocalComfyUIRunner]:
    runners: list[LocalComfyUIRunner] = []
    try:
        entries = workflow_db.list_workflows()
    except Exception as e:
        _log.exception("[ComfyTV] workflow_db.list_workflows failed: %s", e)
        return runners

    for entry in entries:
        kind  = entry["kind"]
        label = entry["label"]
        rid   = f"{kind}/{label}"
        runner = LocalComfyUIRunner(rid, label, {kind})
        runner.hidden = bool(entry.get("hidden"))
        runners.append(runner)
    return runners


def _populate(registry: RunnerRegistry) -> None:
    for r in _workflow_runners_from_db():
        registry.register(r)
    if has_ignis_token():
        registry.register_all(ignis_image_runners())
        registry.register_all(ignis_video_runners())
        registry.register(IgnisGuidedEditRunner("erase"))
        registry.register(IgnisGuidedEditRunner("inpaint"))
    registry.register(
        FakeMultishotRunner('local-multishot-fake', 'Multishot (placeholder)', {'timeline'})
    )

RUNNER_REGISTRY = RunnerRegistry()
_populate(RUNNER_REGISTRY)


_LAST_SCAN_ADDED: list[dict] = []


def seed_workflows() -> dict:
    global _LAST_SCAN_ADDED
    result: dict = {"added": [], "pruned": 0, "total": 0}
    try:
        result = workflow_db.seed_workflows_from_disk(WORKFLOW_KINDS)
    except Exception as e:
        _log.exception(
            "[ComfyTV] workflow seed failed; continuing without seeded runners: %s", e
        )
    refresh_registry()
    _LAST_SCAN_ADDED = list(result.get("added") or [])
    return result


def last_scan_added() -> list[dict]:
    """Workflows newly discovered by the most recent seed (startup or rescan)."""
    return list(_LAST_SCAN_ADDED)


def refresh_registry() -> RunnerRegistry:
    RUNNER_REGISTRY._runners.clear()
    _populate(RUNNER_REGISTRY)
    return RUNNER_REGISTRY


__all__ = [
    'RUNNER_REGISTRY',
    'Runner',
    'RunnerContext',
    'RunnerRegistry',
    'StageKind',
    'OutputPayload',
    'WORKFLOW_KINDS',
    'seed_workflows',
    'last_scan_added',
    'refresh_registry',
    'WORKFLOW_LABEL_ALIASES',
]
