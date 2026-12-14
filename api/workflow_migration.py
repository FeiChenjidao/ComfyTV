"""Normalize retired workflow values before ComfyUI validates Combo inputs."""

from server import PromptServer

from ..nodes.stages.common.meta import STAGE_META
from ..runners import RUNNER_REGISTRY, WORKFLOW_LABEL_ALIASES


def migrate_prompt_workflow_labels(prompt) -> None:
    if not isinstance(prompt, dict):
        return
    available = {}
    for node in prompt.values():
        if not isinstance(node, dict):
            continue
        class_type = node.get("class_type")
        inputs = node.get("inputs")
        if not isinstance(class_type, str) or not class_type.startswith("ComfyTV.") or not isinstance(inputs, dict):
            continue
        label = inputs.get("workflow")
        if not isinstance(label, str):
            continue
        kind = STAGE_META.get(class_type.removeprefix("ComfyTV."), {}).get("workflow_kind")
        replacement = WORKFLOW_LABEL_ALIASES.get((kind, label))
        if replacement is None:
            continue
        if kind not in available:
            available[kind] = RUNNER_REGISTRY.labels_for_kind(kind)
        labels = available[kind]
        if replacement in labels and label not in labels:
            inputs["workflow"] = replacement


def _on_prompt(data):
    if isinstance(data, dict):
        migrate_prompt_workflow_labels(data.get("prompt"))
    return data


PromptServer.instance.add_on_prompt_handler(_on_prompt)
