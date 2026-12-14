import logging

import uuid
from pathlib import Path

from ._common import *  # noqa: F401, F403
from ...runners.custom_io import autogrow_by_index
from ...runners._batch_loop import images_from_payload

_log = logging.getLogger(__name__)
_IMAGE_RESOLUTIONS = [*RESOLUTIONS, "8K", "custom"]


def _mask_to_annotated(mask) -> str:
    if mask is None:
        return ""
    from PIL import Image

    if not hasattr(mask, "detach"):
        raise RuntimeError("Image Stage mask must be a ComfyUI MASK tensor")
    mask = mask.detach().float().cpu()
    if mask.ndim == 3:
        mask = mask[0]
    if mask.ndim != 2:
        raise RuntimeError(f"Image Stage mask has unsupported shape {tuple(mask.shape)}")

    alpha = (mask.clamp(0.0, 1.0) * 255.0).byte().numpy()
    alpha_image = Image.fromarray(alpha, mode="L")
    image = Image.new("RGBA", alpha_image.size, (255, 255, 255, 0))
    image.putalpha(alpha_image)

    out_dir = Path(folder_paths.get_input_directory()) / "comfytv" / "mask"
    out_dir.mkdir(parents=True, exist_ok=True)
    name = f"comfytv-mask-{uuid.uuid4().hex[:8]}.png"
    image.save(out_dir / name, format="PNG", compress_level=4)
    return f"comfytv/mask/{name} [input]"


class ProjectStage(io.ComfyNode):

    @classmethod
    def define_schema(cls):
        return io.Schema(
            node_id="ComfyTV.ProjectStage",
            display_name="Project",
            category="ComfyTV/Project",
            inputs=[
                io.String.Input("project_id", default="", socketless=True,
                                tooltip="Bound to projectStore.currentProjectId. Persisted with the workflow."),
                io.String.Input("project_name", default="", socketless=True,
                                tooltip="Display label for the current project."),
                io.Int.Input("schema_version", default=COMFYTV_SCHEMA_VERSION,
                             min=0, max=2_147_483_647,
                             socketless=True, extra_dict={"hidden": True},
                             tooltip="ComfyTV workflow schema marker. Frontend warns if loaded ≠ current."),
            ],
            outputs=[],
            is_output_node=False,
        )

    @classmethod
    def execute(cls, project_id="", project_name="", schema_version=COMFYTV_SCHEMA_VERSION):
        return io.NodeOutput()


class TextStage(io.ComfyNode):
    @classmethod
    def define_schema(cls):
        return io.Schema(
            node_id="ComfyTV.TextStage",
            display_name="Text Stage",
            category="ComfyTV/Generate",
            inputs=[
                *_standard_stage_inputs(),
                io.Combo.Input("workflow", options=labels_for('text') or [""],
                               default=default_for('text'),
                               tooltip="Which backend text workflow to invoke when Run is clicked. Placeholder for now."),
                _main_prompt_input(tooltip="Primary prompt — the user's intent for this stage. Upstream text inputs are treated as additional context."),
                io.Autogrow.Input("texts",  template=_text_template(8)),
                io.Autogrow.Input("images", template=_image_template(8)),
                io.Autogrow.Input("videos", template=_video_template(4)),
                _custom_params_input(),
            ],
            outputs=[COMFYTV_TEXT.Output("text")],
            is_output_node=True,
            hidden=[io.Hidden.unique_id],
        )

    @classmethod
    async def execute(cls, force_run_token=0, project_id="", parent_output_id=0,workflow="", main_prompt="",
                texts=None, images=None, videos=None, custom_params="{}"):

        text_vals = _autogrow_values(texts)
        combined_prompt = _combine_prompt(main_prompt, text_vals, sep="\n")
        return await run_stage_workflow(
            cls,
            custom_params=custom_params,
            kind='text',
            label=workflow,
            project_id=project_id,
            parent_output_id=parent_output_id,
            main_prompt=combined_prompt,
            upstream={
                'texts':  text_vals,
                'images': _autogrow_values(images),
                'videos': _autogrow_values(videos),
            },
            options={},
        )


class ImageStage(io.ComfyNode):

    @classmethod
    def define_schema(cls):
        return io.Schema(
            node_id="ComfyTV.ImageStage",
            display_name="Image Stage",
            category="ComfyTV/Generate",
            inputs=[
                *_standard_stage_inputs(),
                io.Combo.Input("workflow", options=labels_for('image') or [""],
                               default=default_for('image'),
                               tooltip="Which backend image workflow to invoke when Run is clicked. Placeholder for now."),
                io.Combo.Input("resolution", options=_IMAGE_RESOLUTIONS, default="1K",
                               tooltip="Target output resolution tier (the short side, in px). Combined with the aspect ratio to compute (w, h)."),
                io.Combo.Input("aspect_ratio", options=ASPECT_RATIOS, default="1:1",
                               tooltip="Target output aspect ratio. Combined with resolution to compute actual (w, h) downstream."),
                io.Int.Input("batch_size", default=1, min=1, max=8, step=1,
                             display_mode=io.NumberDisplay.slider,
                             tooltip="How many images to generate per Run. "
                                     "If the workflow binds this to EmptyLatent/sampler "
                                     "batch, one graph run emits N samples. If the "
                                     "workflow contains ComfyTV Batch Loop (and binds "
                                     "option:batch_size there), the graph runs N times "
                                     "and outputs are merged."),
                _main_prompt_input(tooltip="Primary prompt — the user's intent for this stage. Upstream text inputs are treated as additional context."),
                io.Autogrow.Input("texts",  template=_text_template(8)),
                io.Autogrow.Input("images", template=_image_template(12)),
                io.Mask.Input("mask", optional=True,
                              tooltip="Optional mask used when the selected workflow binds a mask parameter."),
                _selected_index_input(),
                _custom_params_input(),
            ],

            outputs=[COMFYTV_IMAGES.Output("images"), COMFYTV_IMAGE.Output("image")],
            is_output_node=True,
            hidden=[io.Hidden.unique_id],
        )

    @classmethod
    async def execute(cls, force_run_token=0, project_id="", parent_output_id=0,workflow="", resolution="",
                aspect_ratio="", batch_size=1, main_prompt="", texts=None, images=None,
                mask=None,
                selected_index=1, custom_params="{}"):

        text_vals = _autogrow_values(texts)
        combined_prompt = _combine_prompt(main_prompt, text_vals)
        payload = await invoke_runner(
            kind='image',
            label=workflow,
            main_prompt=combined_prompt,
            upstream={
                'texts':  text_vals,
                'images': _autogrow_values(images),
            },
            options={
                'resolution':   resolution,
                'aspect_ratio': aspect_ratio,
                'batch_size':   int(batch_size or 1),
                'mask_data':    _mask_to_annotated(mask),
            },
            custom_params=custom_params,
        )
        picked_idx = int(selected_index or 1)
        picked_url = _pick_image_from_batch(payload, picked_idx)
        return _stage_emit_auto(cls, project_id=project_id, payload_str=payload,
                                parent_output_id=parent_output_id,
                                picked_payload=picked_url, picked_index=picked_idx)


class BatchImageStage(io.ComfyNode):

    @classmethod
    def define_schema(cls):
        return io.Schema(
            node_id="ComfyTV.BatchImageStage",
            display_name="Batch Image Generate",
            category="ComfyTV/Generate",
            inputs=[
                *_standard_stage_inputs(),
                io.Combo.Input("workflow", options=labels_for('image') or [""],
                               default=default_for('image'),
                               tooltip="Image workflow applied once to each source image."),
                io.Combo.Input("resolution", options=_IMAGE_RESOLUTIONS, default="1K"),
                io.Combo.Input("aspect_ratio", options=ASPECT_RATIOS, default="1:1"),
                io.Int.Input("outputs_per_image", default=1, min=1, max=4, step=1,
                             display_mode=io.NumberDisplay.slider,
                             tooltip="How many results to generate for each input image."),
                io.Int.Input("start_index", default=1, min=1, max=100000, step=1,
                             tooltip="First source image to process (1-indexed)."),
                io.Int.Input("max_items", default=16, min=0, max=100000, step=1,
                             tooltip="Maximum source images to process. 0 means all remaining images."),
                io.Boolean.Input("continue_on_error", default=True,
                                 tooltip="Continue processing later images when one source fails."),
                _main_prompt_input(tooltip="Prompt applied to every source image."),
                io.Autogrow.Input("texts", template=_text_template(8)),
                COMFYTV_IMAGES.Input("images", optional=True),
                _selected_index_input(),
                _custom_params_input(),
            ],
            outputs=[COMFYTV_IMAGES.Output("images"), COMFYTV_IMAGE.Output("image")],
            is_output_node=True,
            hidden=[io.Hidden.unique_id],
        )

    @classmethod
    async def execute(cls, force_run_token=0, project_id="", parent_output_id=0,
                      workflow="", resolution="", aspect_ratio="",
                      outputs_per_image=1, start_index=1, max_items=16,
                      continue_on_error=True, main_prompt="", texts=None,
                      images=None, selected_index=1, custom_params="{}"):
        source_images = images_from_payload(images)
        if not source_images:
            raise RuntimeError(
                "Batch Image Generate needs an upstream image batch — connect Video to Frames "
                "or another image-batch node."
            )
        start = max(0, int(start_index or 1) - 1)
        limit = max(0, int(max_items or 0))
        selected_sources = source_images[start:] if limit == 0 else source_images[start:start + limit]
        if not selected_sources:
            raise RuntimeError(
                f"Batch Image Generate: start_index {start + 1} is past the "
                f"{len(source_images)} available source images"
            )

        text_vals = _autogrow_values(texts)
        combined_prompt = _combine_prompt(main_prompt, text_vals)
        output_images: list[dict] = []
        errors: list[dict] = []
        per_source = max(1, min(4, int(outputs_per_image or 1)))

        for offset, source in enumerate(selected_sources):
            import comfy.model_management
            comfy.model_management.throw_exception_if_processing_interrupted()
            source_number = start + offset + 1
            source_url = str(source.get('image_url') or '')
            _emit_progress(cls, offset, len(selected_sources),
                           text=f"image {offset + 1}/{len(selected_sources)}")
            try:
                payload = await invoke_runner(
                    kind='image',
                    label=workflow,
                    main_prompt=combined_prompt,
                    upstream={'texts': text_vals, 'images': [source_url]},
                    options={
                        'resolution': resolution,
                        'aspect_ratio': aspect_ratio,
                        'batch_size': per_source,
                    },
                    custom_params=custom_params,
                )
                generated = images_from_payload(payload)
                if not generated:
                    raise RuntimeError("workflow returned no images")
                for result_number, result in enumerate(generated, start=1):
                    output_images.append({
                        'index': str(len(output_images) + 1),
                        'label': f"Source {source_number} · Result {result_number}",
                        'image_url': result['image_url'],
                        'source_index': str(source.get('index') or source_number),
                        'source_label': str(source.get('label') or f"#{source_number}"),
                        'source_image_url': source_url,
                    })
            except Exception as exc:
                comfy.model_management.throw_exception_if_processing_interrupted()
                if not continue_on_error:
                    raise
                errors.append({
                    'source_index': str(source.get('index') or source_number),
                    'message': str(exc),
                })
                _log.warning("[ComfyTV/batch-image] source %s failed: %s", source_number, exc)

        _emit_progress(cls, len(selected_sources), len(selected_sources), text="done")
        if not output_images:
            detail = errors[0]['message'] if errors else 'workflow returned no images'
            raise RuntimeError(f"Batch Image Generate produced no images: {detail}")

        payload = json.dumps({
            'images': output_images,
            'meta': {
                'source_count': len(selected_sources),
                'result_count': len(output_images),
                'failed_count': len(errors),
                'errors': errors,
            },
        })
        picked_idx = int(selected_index or 1)
        picked_url = _pick_image_from_batch(payload, picked_idx)
        return _stage_emit_auto(cls, project_id=project_id, payload_str=payload,
                                parent_output_id=parent_output_id,
                                picked_payload=picked_url, picked_index=picked_idx)


class Model3DStage(io.ComfyNode):

    @classmethod
    def define_schema(cls):
        return io.Schema(
            node_id="ComfyTV.Model3DStage",
            display_name="3D Model Stage",
            category="ComfyTV/3D/Generate",
            inputs=[
                *_standard_stage_inputs(),
                io.Combo.Input("workflow", options=labels_for('model') or [""],
                               default=default_for('model'),
                               tooltip="Which backend 3D-generation workflow to invoke when Run is clicked. "
                                       "The workflow must end in a SaveGLB (or compatible) node."),
                io.Int.Input("seed", default=0, min=0, max=0xFFFFFFFFFFFFFFFF, step=1,
                             tooltip="Seed for Tripo model_seed / Rodin seed (bind option:seed)."),
                io.String.Input("negative", default="", multiline=True, optional=True,
                                tooltip="Negative prompt (Tripo text-to-model). Bind option:negative."),
                io.Boolean.Input("texture", default=True,
                                 tooltip="Tripo: generate texture maps."),
                io.Boolean.Input("pbr", default=True,
                                 tooltip="Tripo: PBR material maps (requires texture)."),
                io.Combo.Input("texture_quality", options=MODEL3D_TEXTURE_QUALITIES, default="extreme",
                               tooltip="Texture quality (Tripo: standard / detailed / extreme; Tripo P-series also supports none)."),
                io.Combo.Input("geometry_quality", options=MODEL3D_GEOMETRY_QUALITIES, default="detailed",
                               tooltip="Tripo geometry quality (standard / detailed)."),
                io.Combo.Input("model_version", options=MODEL3D_MODEL_VERSIONS,
                               default=MODEL3D_MODEL_VERSIONS[0],
                               tooltip="Provider model version (Tripo / Meshy)."),
                io.Int.Input("face_limit", default=-1, min=-1, max=5000000, step=1,
                             tooltip="Tripo face limit (-1 = provider default)."),
                io.Boolean.Input("quad", default=False,
                                 tooltip="Tripo: quad mesh (FBX; GLB may be empty)."),
                io.Boolean.Input("smart_low_poly", default=False,
                                 tooltip="Tripo: smart low-poly topology."),
                io.Boolean.Input("auto_size", default=True,
                                 tooltip="Tripo: scale textured models to real-world size."),
                io.Combo.Input("orientation", options=MODEL3D_ORIENTATIONS, default="default",
                               tooltip="Tripo image-to-model orientation."),
                io.Combo.Input("texture_alignment", options=MODEL3D_TEXTURE_ALIGNMENTS,
                               default="original_image",
                               tooltip="Tripo texture alignment."),
                io.Combo.Input("material", options=MODEL3D_MATERIALS, default="PBR",
                               tooltip="Rodin material (PBR / Shaded / …)."),
                io.Combo.Input("mode", options=MODEL3D_MODES, default="Extreme-High",
                               tooltip="Rodin Gen-2.5 generation mode (Regular / Fast / Extreme-High)."),
                io.Combo.Input("polygon_count", options=MODEL3D_POLYGON_COUNTS, default="1M-Triangle",
                               tooltip="Rodin polygon / mesh density preset."),
                io.Combo.Input("geometry_file_format", options=MODEL3D_GEOMETRY_FORMATS, default="glb",
                               tooltip="Rodin Gen-2.5 output format."),
                io.Combo.Input("texture_mode", options=MODEL3D_TEXTURE_MODES, default="high",
                               tooltip="Rodin Gen-2.5 texture mode."),
                io.Boolean.Input("tapose", default=False,
                                 tooltip="Rodin T/A pose for human-like models (bind option:tapose → TAPose)."),
                io.Boolean.Input("hd_texture", default=True,
                                 tooltip="Rodin Gen-2.5 HD texture."),
                io.Boolean.Input("texture_delight", default=False,
                                 tooltip="Rodin Gen-2.5 remove baked lighting from textures."),
                io.Boolean.Input("addon_highpack", default=True,
                                 tooltip="Rodin Gen-2.5 HighPack addon."),
                _main_prompt_input(tooltip="Primary prompt — the user's intent for this stage. Upstream text inputs are treated as additional context."),
                io.Autogrow.Input("texts",  template=_text_template(4)),
                io.Autogrow.Input("images", template=_face_image_template()),
                io.Autogrow.Input("models", template=_model_template(4)),
                io.String.Input("captured_image", default="",
                                socketless=True, extra_dict={"hidden": True},
                                tooltip="Internal — /view? URL of the latest preview-viewport snapshot. "
                                        "Written by the 3D preview in the node body; becomes the `image` output."),
                io.Int.Input("selected_index", default=1, min=1, max=999, step=1,
                             socketless=True, extra_dict={"hidden": True},
                             tooltip="Which prior model run to show (1-indexed). Set by the history strip."),
                io.String.Input("pool", default="", multiline=False,
                                socketless=True, extra_dict={"hidden": True},
                                tooltip="Accumulated model pool (JSON {images:[{index,image_url},…]}). "
                                        "Managed by the UI — each successful Run appends or replaces."),
                io.Boolean.Input("append_results", default=True, socketless=True,
                                 extra_dict={"hidden": True},
                                 tooltip="On: new Runs are appended to the pool (existing kept). "
                                         "Off: each Run replaces the pool with only the latest result."),
                _custom_params_input(),
            ],
            outputs=[COMFYTV_MODEL.Output("model"), COMFYTV_IMAGE.Output("image")],
            is_output_node=True,
            hidden=[io.Hidden.unique_id],
        )

    @classmethod
    async def execute(cls, force_run_token=0, project_id="", parent_output_id=0,
                      workflow="", seed=0, negative="", texture=True, pbr=True,
                      texture_quality="extreme", geometry_quality="detailed",
                      model_version="", face_limit=-1, quad=False,
                      smart_low_poly=False, auto_size=True,
                      orientation="default", texture_alignment="original_image",
                      material="PBR", mode="Extreme-High", polygon_count="1M-Triangle",
                      geometry_file_format="glb", texture_mode="high",
                      tapose=False, hd_texture=True, texture_delight=False,
                      addon_highpack=True,
                      main_prompt="", texts=None, images=None,
                      models=None, captured_image="", selected_index=1, pool="",
                      append_results=True, custom_params="{}"):

        text_vals = _autogrow_values(texts)
        # Keep image0…image4 positions (front/left/back/right/extra). Compacting
        # empties remaps sides and can trip Tripo multiview with only front+extra.
        image_vals = [
            (str(v) if v not in (None, "") else None)
            for v in autogrow_by_index(images, "image", len(FACE_IMAGE_NAMES))
        ]
        combined_prompt = _combine_prompt(main_prompt, text_vals)
        payload = await invoke_runner(
            kind='model',
            label=workflow,
            main_prompt=combined_prompt,
            upstream={
                'texts':  text_vals,
                'images': image_vals,
                'models': _autogrow_values(models),
            },
            options={
                'seed': int(seed or 0),
                'negative': negative or '',
                'texture': bool(texture),
                'pbr': bool(pbr),
                'texture_quality': texture_quality or 'extreme',
                'geometry_quality': geometry_quality or 'detailed',
                'model_version': model_version or MODEL3D_MODEL_VERSIONS[0],
                'face_limit': int(face_limit if face_limit is not None else -1),
                'quad': bool(quad),
                'smart_low_poly': bool(smart_low_poly),
                'auto_size': bool(auto_size),
                'orientation': orientation or 'default',
                'texture_alignment': texture_alignment or 'original_image',
                'material': material or 'PBR',
                'mode': mode or 'Extreme-High',
                'polygon_count': polygon_count or '1M-Triangle',
                'geometry_file_format': geometry_file_format or 'glb',
                'texture_mode': texture_mode or 'high',
                'tapose': bool(tapose),
                'hd_texture': bool(hd_texture),
                'texture_delight': bool(texture_delight),
                'addon_highpack': bool(addon_highpack),
            },
            custom_params=custom_params,
        )
        return _stage_emit_auto(cls, project_id=project_id, payload_str=payload,
                                parent_output_id=parent_output_id,
                                picked_payload="")


class VideoStage(io.ComfyNode):

    @classmethod
    def define_schema(cls):
        return io.Schema(
            node_id="ComfyTV.VideoStage",
            display_name="Video Stage",
            category="ComfyTV/Generate",
            inputs=[
                *_standard_stage_inputs(),
                io.Combo.Input("workflow", options=labels_for('video') or [""],
                               default=default_for('video'),
                               tooltip="Which backend video workflow to invoke when Run is clicked. Placeholder for now."),
                io.Combo.Input("resolution", options=RESOLUTIONS, default="720P",
                               tooltip="Target output resolution tier (the short side, in px). Combined with the aspect ratio to compute (w, h)."),
                io.Combo.Input("aspect_ratio", options=ASPECT_RATIOS, default="16:9",
                               tooltip="Target output aspect ratio. Combined with resolution to compute actual (w, h) downstream."),
                io.Int.Input("duration_s", default=VIDEO_DURATION_DEFAULT_S,
                             min=VIDEO_DURATION_MIN_S, max=VIDEO_DURATION_MAX_S, step=1,
                             display_mode=io.NumberDisplay.slider,
                             tooltip="Target clip duration in seconds. The wrapped workflow picks fps and frame count."),
                io.Boolean.Input("generate_audio", default=False,
                                 tooltip="Whether the wrapped workflow should generate an audio track alongside video."),
                _main_prompt_input(tooltip="Primary prompt — the user's intent for this stage. Upstream text inputs are treated as additional context."),
                io.Autogrow.Input("texts",  template=_text_template(6)),
                io.Autogrow.Input("images", template=_image_template(9)),
                io.Autogrow.Input("videos", template=_video_template(4)),
                io.Autogrow.Input("audio",  template=_audio_template(3)),
                _custom_params_input(),
                io.Combo.Input(
                    "mode",
                    options=["\u6587\u751f\u89c6\u9891", "\u56fe\u751f\u89c6\u9891", "\u9996\u5c3e\u5e27", "\u5168\u80fd\u53c2\u8003"],
                    default="\u6587\u751f\u89c6\u9891",
                    tooltip="Generation mode. Appended for backward-compatible widget serialization.",
                ),
                io.Int.Input("batch_size", default=1, min=1, max=8, step=1,
                             tooltip="Number of video generation jobs to submit. Ignis and ComfyUI backends both support this Stage-level batch queue."),
            ],
            outputs=[COMFYTV_VIDEO.Output("video")],
            is_output_node=True,
            hidden=[io.Hidden.unique_id],
        )

    @classmethod
    async def execute(cls, force_run_token=0, project_id="", parent_output_id=0,
                workflow="", mode="", resolution="", aspect_ratio="",
                duration_s=VIDEO_DURATION_DEFAULT_S,
                generate_audio=False, main_prompt="",
                texts=None, images=None, videos=None, audio=None, custom_params="{}",
                batch_size=1):

        text_vals = _autogrow_values(texts)
        combined_prompt = _combine_prompt(main_prompt, text_vals)
        return await run_stage_workflow(
            cls,
            custom_params=custom_params,
            kind='video',
            label=workflow,
            project_id=project_id,
            parent_output_id=parent_output_id,
            main_prompt=combined_prompt,
            upstream={
                'texts':  text_vals,
                'images': _autogrow_values(images),
                'videos': _autogrow_values(videos),
                'audio':  _autogrow_values(audio) if not isinstance(audio, str)
                          else audio,
            },
            options={
                'resolution':     resolution,
                'mode':           mode,
                'aspect_ratio':   aspect_ratio,
                'duration_s':     duration_s,
                'generate_audio': generate_audio,
                'batch_size':     int(batch_size or 1),
            },
        )


class AudioStage(io.ComfyNode):

    @classmethod
    def define_schema(cls):
        return io.Schema(
            node_id="ComfyTV.AudioStage",
            display_name="Music Stage",
            category="ComfyTV/Generate",
            inputs=[
                *_standard_stage_inputs(),
                io.Combo.Input("workflow", options=labels_for('audio'),
                               default=default_for('audio'),
                               tooltip="Audio generation backend."),
                _main_prompt_input(placeholder="Tags / genre / mood / BPM (e.g. 'lo-fi, jazz piano, rainy, 90bpm')", ),
                io.String.Input("lyrics", default="", multiline=True,
                                extra_dict={"placeholder": "Leave empty for instrumental. Type lyrics for a vocal track."},
                                tooltip="Optional lyrics — non-empty triggers vocal generation."),
                io.Float.Input("duration_s", default=30.0, min=1.0, max=240.0, step=1.0,
                               display_mode=io.NumberDisplay.slider,
                               tooltip="Length of generated audio in seconds."),
                io.Int.Input("bpm", default=120, min=10, max=300, step=1,
                             tooltip="Tempo in beats per minute (ACE-Step 1.5)."),
                io.Combo.Input("timesignature", options=ACE_TIME_SIGNATURES, default='4',
                               tooltip="Time signature — beats per bar (ACE-Step 1.5)."),
                io.Combo.Input("keyscale", options=ACE_KEYSCALES, default='C major',
                               tooltip="Musical key and scale, e.g. 'C major' / 'A minor' (ACE-Step 1.5)."),
                io.Combo.Input("language", options=ACE_LANGUAGES, default='en',
                               tooltip="Lyrics language code (ACE-Step 1.5)."),
                _custom_params_input(),
            ],
            outputs=[COMFYTV_AUDIO.Output("audio")],
            is_output_node=True,
            hidden=[io.Hidden.unique_id],
        )

    @classmethod
    async def execute(cls, force_run_token=0, project_id="", parent_output_id=0,
                      workflow="", main_prompt="", duration_s=30.0, lyrics="",
                      bpm=120, timesignature='4', keyscale='C major', language='en',
                      custom_params="{}"):
        return await run_stage_workflow(
            cls,
            kind='audio',
            label=workflow,
            project_id=project_id,
            parent_output_id=parent_output_id,
            main_prompt=(main_prompt or '').strip(),
            upstream={},
            options={
                'duration_s':     float(duration_s or 30.0),
                'lyrics':         (lyrics or '').strip(),
                'bpm':            int(bpm or 120),
                'timesignature':  str(timesignature or '4'),
                'keyscale':       (keyscale or 'C major'),
                'language':       (language or 'en'),
            },
            custom_params=custom_params,
        )


class SpeechStage(io.ComfyNode):

    @classmethod
    def define_schema(cls):
        return io.Schema(
            node_id="ComfyTV.SpeechStage",
            display_name="Speech Stage",
            category="ComfyTV/Generate",
            inputs=[
                *_standard_stage_inputs(),
                io.Combo.Input("workflow", options=labels_for('speech'),
                               default=default_for('speech'),
                               tooltip="Text-to-speech backend."),
                _main_prompt_input(placeholder="The text to speak — type the script / lines for the voice to read aloud."),
                io.String.Input("voice", default="", multiline=False,
                                extra_dict={"placeholder": "Preset voice / speaker id (leave empty when cloning from a reference clip)."},
                                tooltip="Named preset voice for preset-voice models (Kokoro, Bark, ElevenLabs, …)."),
                io.Combo.Input("language", options=SPEECH_LANGUAGES, default="Auto",
                               tooltip="Language for multilingual models. 'Auto' lets the workflow/model default decide; "
                                       "ignored by single-language / auto-detect models. Note: names must match what the "
                                       "selected model expects (e.g. Kokoro uses 'Mandarin Chinese')."),
                io.Float.Input("speed", default=1.0, min=0.5, max=2.0, step=0.05,
                               display_mode=io.NumberDisplay.slider,
                               tooltip="Speaking rate (1.0 = natural)."),
                io.String.Input("reference_text", default="", multiline=True,
                                extra_dict={"placeholder": "Transcript of the reference voice clip (needed by F5-TTS / GPT-SoVITS cloning)."},
                                tooltip="Transcript of the reference audio; auto-transcribing cloners can leave it empty."),
                COMFYTV_AUDIO.Input("reference_audio", optional=True),
                _custom_params_input(),
            ],
            outputs=[COMFYTV_AUDIO.Output("audio")],
            is_output_node=True,
            hidden=[io.Hidden.unique_id],
        )

    @classmethod
    async def execute(cls, force_run_token=0, project_id="", parent_output_id=0,
                      workflow="", main_prompt="", voice="", language="Auto",
                      speed=1.0, reference_text="", reference_audio="",
                      custom_params="{}"):
        lang = "" if (language or "Auto") == "Auto" else language
        return await run_stage_workflow(
            cls,
            kind='speech',
            label=workflow,
            project_id=project_id,
            parent_output_id=parent_output_id,
            main_prompt=(main_prompt or '').strip(),
            upstream={
                'audio': reference_audio,
            },
            options={
                'voice':          (voice or '').strip(),
                'language':       lang.strip(),
                'speed':          float(speed or 1.0),
                'reference_text': (reference_text or '').strip(),
            },
            custom_params=custom_params,
        )


class _PickerStage(io.ComfyNode):
    _NODE_ID = ""
    _DISPLAY = ""
    _IDX_TOOLTIP = ""
    _POOL_TOOLTIP = ""
    _OUTPUT_TYPE = None
    _OUTPUT_NAME = ""

    @staticmethod
    def _batch_input():
        raise NotImplementedError

    @classmethod
    def define_schema(cls):
        return io.Schema(
            node_id=cls._NODE_ID,
            display_name=cls._DISPLAY,
            category="ComfyTV/Compose",
            inputs=[
                _project_id_input(),
                _parent_output_id_input(),
                io.Int.Input("selected_index", default=1, min=1, max=999, step=1,
                             socketless=True, extra_dict={"hidden": True},
                             tooltip=cls._IDX_TOOLTIP),
                io.String.Input("pool", default="", multiline=False,
                                socketless=True, extra_dict={"hidden": True},
                                tooltip=cls._POOL_TOOLTIP),
                cls._batch_input(),
                io.Boolean.Input("append_results", default=True, socketless=True,
                                 extra_dict={"hidden": True},
                                 tooltip="On: new upstream results are appended to the pool "
                                         "(existing items kept). Off: each new run replaces "
                                         "the pool with just the latest batch."),
            ],
            outputs=[cls._OUTPUT_TYPE.Output(cls._OUTPUT_NAME)],
            is_output_node=True,
            hidden=[io.Hidden.unique_id],
        )

    @classmethod
    def execute(cls, project_id="", parent_output_id=0, selected_index=1, pool="", batch=None,
                append_results=True):
        source = pool if (pool or "").strip() else batch
        payload = _pick_image_from_batch(source, int(selected_index or 1))
        return _stage_emit_auto(cls, project_id=project_id, payload_str=payload,
                                emit_ui=False, parent_output_id=parent_output_id)


class ImagePickerStage(_PickerStage):
    _NODE_ID = "ComfyTV.ImagePickerStage"
    _DISPLAY = "Image Picker"
    _IDX_TOOLTIP = "Which item to extract (1-indexed). Hidden — set by clicking a thumbnail."
    _POOL_TOOLTIP = ("Accumulated image pool (JSON {images:[...]}). Managed by the UI: "
                     "new upstream batches are appended (deduped by image_url) and survive "
                     "regeneration/disconnect; emptied by the Clear button.")
    _OUTPUT_TYPE = COMFYTV_IMAGE
    _OUTPUT_NAME = "image"

    @staticmethod
    def _batch_input():
        return io.MultiType.Input("batch", [COMFYTV_IMAGES, COMFYTV_IMAGE], optional=True,
                                  tooltip="Upstream image source. Accepts either a batch (COMFYTV_IMAGES) "
                                          "or a single image (COMFYTV_IMAGE); a single image is treated as "
                                          "a one-item batch.")


class AudioPickerStage(_PickerStage):
    _NODE_ID = "ComfyTV.AudioPickerStage"
    _DISPLAY = "Audio Picker"
    _IDX_TOOLTIP = "Which track to extract (1-indexed). Hidden — set by clicking a track."
    _POOL_TOOLTIP = ("Accumulated audio pool (JSON). Managed by the UI: new upstream tracks "
                     "are appended (deduped by URL) and survive regeneration/disconnect; "
                     "emptied by the Clear button.")
    _OUTPUT_TYPE = COMFYTV_AUDIO
    _OUTPUT_NAME = "audio"

    @staticmethod
    def _batch_input():
        return COMFYTV_AUDIO.Input("batch", optional=True,
                                   tooltip="Upstream audio source. Each generated track is appended to the pool.")


class VideoPickerStage(_PickerStage):
    _NODE_ID = "ComfyTV.VideoPickerStage"
    _DISPLAY = "Video Picker"
    _IDX_TOOLTIP = "Which clip to extract (1-indexed). Hidden — set by clicking a clip."
    _POOL_TOOLTIP = ("Accumulated video pool (JSON). Managed by the UI: new upstream clips "
                     "are appended (deduped by URL) and survive regeneration/disconnect; "
                     "emptied by the Clear button.")
    _OUTPUT_TYPE = COMFYTV_VIDEO
    _OUTPUT_NAME = "video"

    @staticmethod
    def _batch_input():
        return COMFYTV_VIDEO.Input("batch", optional=True,
                                   tooltip="Upstream video source. Each generated clip is appended to the pool.")


class ShotImagesStage(io.ComfyNode):

    @classmethod
    def define_schema(cls):
        return io.Schema(
            node_id="ComfyTV.ShotImagesStage",
            display_name="Shot Images",
            category="ComfyTV/Compose",
            inputs=[
                *_standard_stage_inputs(),
                io.Combo.Input("workflow",
                               options=labels_for('shot-images') or [""],
                               default=default_for('shot-images'),
                               tooltip="Image-generation workflow to use for each shot."),
                io.Combo.Input("resolution", options=RESOLUTIONS, default="1K",
                               tooltip="Target output resolution tier for every shot (the short side, in px)."),
                io.Combo.Input("aspect_ratio", options=ASPECT_RATIOS, default="1:1",
                               tooltip="Target output aspect ratio for every shot."),
                COMFYTV_STORYBOARD.Input("storyboard", optional=True),
                io.Autogrow.Input("images", template=_image_template(8)),
                _selected_index_input(),
                _custom_params_input(),
            ],

            outputs=[COMFYTV_IMAGES.Output("images"), COMFYTV_IMAGE.Output("image")],
            is_output_node=True,
            hidden=[io.Hidden.unique_id],
        )

    @classmethod
    async def execute(cls, force_run_token=0, project_id="", parent_output_id=0,
                      workflow="", resolution="", aspect_ratio="",
                      storyboard=None, images=None, selected_index=1, custom_params="{}"):

        shots: list[dict] = []
        if storyboard:
            try:
                data = json.loads(storyboard) if isinstance(storyboard, str) else storyboard
                if isinstance(data, dict) and isinstance(data.get("shots"), list):
                    shots = data["shots"]
            except (ValueError, TypeError):
                shots = []

        runner = RUNNER_REGISTRY.by_label(workflow, 'shot-images')
        if runner is None:
            raise StageRunnerMissing(
                f"no runner registered for shot-images/{workflow!r} — was the workflow "
                f"added or renamed after startup? (restart ComfyUI to pick up new "
                f"workflow files, or re-open the workflow in the sidebar editor)"
            )
        shared_refs = _autogrow_values(images)
        out_images: list[dict] = []
        any_real = False

        for i, shot in enumerate(shots):
            shot_no = shot.get("shot_no", str(i + 1))
            prompt = str(shot.get("prompt") or shot.get("image_prompt") or "").strip()
            _emit_progress(cls, i, len(shots),
                           text=f"shot {i + 1}/{len(shots)}: {prompt[:40]}")
            shot_payload = None
            if prompt:
                try:
                    shot_payload = await invoke_runner(
                        kind='shot-images',
                        label=workflow,
                        main_prompt=prompt,
                        upstream={'texts': [], 'images': shared_refs},
                        options={
                            'resolution':   resolution,
                            'aspect_ratio': aspect_ratio,
                            'batch_size':   1,
                        },
                        custom_params=custom_params,
                    )
                except StageNotImplemented:
                    shot_payload = None
                except Exception as e:
                    _log.warning("[ComfyTV/shot-images] shot %s failed: %s", shot_no, e)
                    shot_payload = None

            if shot_payload:
                any_real = True
                try:
                    parsed = json.loads(shot_payload) if isinstance(shot_payload, str) else shot_payload
                    for img in (parsed.get("images") if isinstance(parsed, dict) else None) or []:
                        out_images.append({
                            "index":     shot_no,
                            "label":     f"Shot {shot_no}",
                            "prompt":    prompt,
                            "image_url": img.get("image_url"),
                        })
                except (ValueError, TypeError):
                    pass

        _emit_progress(cls, len(shots), len(shots), text="done")

        if not any_real or not out_images:
            raise RuntimeError(
                f"ShotImagesStage: workflow {workflow!r} returned no shots")
        payload = json.dumps({"images": out_images})
        picked_idx = int(selected_index or 1)
        picked_url = _pick_image_from_batch(payload, picked_idx)
        return _stage_emit_auto(cls, project_id=project_id, payload_str=payload,
                                parent_output_id=parent_output_id,
                                picked_payload=picked_url, picked_index=picked_idx)

class StoryboardStage(io.ComfyNode):

    @classmethod
    def define_schema(cls):
        return io.Schema(
            node_id="ComfyTV.StoryboardStage",
            display_name="Storyboard",
            category="ComfyTV/Generate",
            inputs=[
                *_standard_stage_inputs(),
                io.Combo.Input("workflow", options=labels_for('storyboard') or [""],
                               default=default_for('storyboard'),
                               tooltip="LLM backend that produces the 16-field shot list."),
                _main_prompt_input(placeholder="故事大纲 / Story premise — one to a few sentences describing the scene's beats.", tooltip="The story / scene premise the LLM expands into a shot list."),
                io.Int.Input("total_duration_s", default=30, min=2, max=600, step=1,
                             tooltip="Target total duration of the shot list in seconds. Per-shot durations should sum to this."),
                io.Int.Input("shot_count", default=6, min=1, max=25, step=1,
                             display_mode=io.NumberDisplay.slider,
                             tooltip="Exact number of shots to produce. The LLM is instructed to honor this strictly."),
                io.String.Input("characters", default="", multiline=True,
                                extra_dict={"placeholder": "Optional — one character per line, e.g.\n- 林岳_赛车手: 32岁男性,身材精悍,五官棱角分明,蓄短络腮胡,穿白色赛车手赛服"},
                                tooltip="Known character cards. One per line. Each shot referencing a character will repeat its full description for prompt-independence."),
                io.String.Input("storyboard_data", default="",
                                socketless=True, extra_dict={"hidden": True},
                                tooltip="Serialized shot list (JSON). Driven by the shot-board editor."),
                io.Autogrow.Input("texts", template=_text_template(6)),
                _custom_params_input(),
            ],
            outputs=[COMFYTV_STORYBOARD.Output("storyboard")],
            is_output_node=True,
            hidden=[io.Hidden.unique_id],
        )

    @classmethod
    async def execute(cls, force_run_token=0, project_id="", parent_output_id=0,
                      workflow="", main_prompt="", total_duration_s=30, shot_count=6,
                      characters="", storyboard_data="", texts=None, custom_params="{}"):

        text_vals = _autogrow_values(texts)
        premise = _combine_prompt(main_prompt, text_vals, sep="\n")
        composed_prompt = _storyboard_llm_prompt(
            premise,
            total_duration_s=int(total_duration_s or 30),
            shot_count=int(shot_count or 6),
            characters=characters or '',
        )
        return await run_stage_workflow(
            cls,
            custom_params=custom_params,
            kind='storyboard',
            label=workflow,
            project_id=project_id,
            parent_output_id=parent_output_id,
            main_prompt=composed_prompt,
            upstream={'texts': text_vals},
            options={},
            option_defaults={'max_length': 6144},
            transform=lambda raw: _shape_storyboard_from_llm(str(raw or '')),
        )

