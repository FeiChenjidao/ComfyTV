import logging
from ._common import *  # noqa: F401, F403
from .common.meta import NON_STAGE_NODES, PENDING_STAGES

from .generators import (
    ProjectStage, TextStage, ImageStage, BatchImageStage, VideoStage, AudioStage, SpeechStage,
    ImagePickerStage, AudioPickerStage, VideoPickerStage, ShotImagesStage, StoryboardStage,
    Model3DStage,
)
from .edits import (
    UpscaleStage, OutpaintStage, InpaintStage, ImageEditStage,
    EraseStage, CutoutStage, CropStage, RotateStage, MirrorStage,
    ColorGradeStage,
    ImageConcatStage, GridSplitStage, CustomSplitStage, ImagesSplitStage, ImageMergeStage, CompareStage, RelightStage,
    MultiangleStage, LayerSeparationStage,
)
from .timeline import (
    DirectorTimelineStage, TimelineVideoStage,
)
from .director import DirectorStage
from .video_edit import (
    VideoExtractFrameStage, VideoFramesStage, VideoToFramesStage,
    VideoClipStage, VideoCropStage, VideoConcatStage, VideoResizeStage, VideoUpscaleStage,
    VideoSpeedStage, VideoRotateStage, VideoSplitStage,
    VideoVolumeStage, VideoMuxAudioStage,
    VideoSubtitleSmartEraseStage, VideoSubtitleSelectEraseStage,
    AudioExtractVocalStage, AudioExtractBgStage,
    AudioVideoDemuxAudioStage, AudioVideoDemuxVideoStage,
    MakeProxyStage,
)
from .video_color import (
    VideoColorStage, VideoCurvesStage, VideoLUTStage,
    HueCorrectStage, SelectiveColorStage, GrayWorldStage,
    CDLStage, HistogramEqStage,
)
from .video_optics import (
    Video360Stage, LensDistortStage, ChromaticAberrationStage, LensFlareStage,
    ZDefocusStage, Video360StabilizeStage, Card3DStage, STMapGenStage,
)
from .video_particles import ParticlesStage
from .video_enhance import (
    VideoBlurSharpenStage, VideoDenoiseStage, VideoInterpolateStage,
    VideoDeinterlaceStage, VideoStabilizeStage, VideoStabilizeV2Stage,
)
from .video_keying import (
    VideoChromaKeyStage, PIKStage, KeyerStage, DespillStage,
    ColorSuppressStage, KeyMixStage, MatteMonitorStage, MatteMorphStage,
    Select0rStage,
)
from .video_stylize import (
    VideoStylizeStage, GlowStage, GodRaysStage, OldFilmStage, FrameBlendStage,
    ChromaShiftStage, PseudocolorStage, PosterizeStage, RegrainStage,
)
from .video_timefx import SlitScanStage, FeedbackFXStage, StrobeStage
from .video_artfx import (
    ArtFXStage, GlitchFXStage, KaleidoscopeStage, WaveWarpStage, WaterStage,
    LightGraffitiStage,
)
from .expression_stage import ExpressionStage
from .video_compose import (
    VideoCompositeStage, VideoTransformStage, CornerPinStage, STMapStage,
)
from .video_masking import (
    MotionTrackStage, RotoMaskStage, MaskPropagateStage, PaintStrokeStage,
    AnnotateStage, ShapeMaskStage, FaceBlurStage, SpotRemoverStage,
)
from .video_text import TitleStage, SubtitleStage, SubtitleGenStage
from .video_timeline import (
    VideoTransitionStage, VideoLumaWipeStage, TimeRemapStage, SequenceStage,
)
from .video_analysis import (
    VideoScopesStage, SceneDetectStage, ContactSheetStage,
)
from .video_generate import PatternStage, KenBurnsStage
from .fx_chain import FXChainStage
from .audio_process import (
    AudioDynamicsStage, AudioEQStage, AudioLoudnessStage, AudioDenoiseStage,
    AudioRepairStage,
)
from .audio_effects import (
    AudioEchoStage, AudioModulationStage, AudioStereoStage,
    AudioTimePitchStage, AudioSaturateStage, AudioConvolveStage,
    MuseReverbStage,
)
from .audio_edit import (
    AudioCrossfadeStage, AudioMixStage, AudioSegmentExportStage,
    AudioDuckStage, AudioClipStage, AudioSplitStage,
)
from .audio_measure import (
    AudioAnalyzeStage, AudioVisualizeStage, AudioSweepStage,
    AudioDeconvolveStage,
)
from .audio_reactive import AudioReactiveStage, AudioMeterStage
from .audio_mir_stages import (
    AudioStemSplitStage, AudioNoiseReductionStage, AudioMIRStage,
)
from .score_stages import (
    ScoreStage, ScoreEditorStage, MidiEditorStage, ScoreToMidiStage,
    SF2SynthStage, ClickTrackStage, ChordAccompStage,
)
from .panorama import (
    PanoramaStage, PanoramaCurrentViewStage, PanoramaMultiViewStage,
)
from .loaders import (
    TextLoaderStage,
    ImageLoaderStage, VideoLoaderStage, AudioLoaderStage,
    AssetImageLoaderStage, AssetVideoLoaderStage, AssetAudioLoaderStage,
    AssetTextLoaderStage,
    ModelLoaderStage, AssetModelLoaderStage,
    PsdLayerTreeStage,
)
from .geometry import (
    LineArtStage, MeshOpStage, MeshPrimitiveStage, MeshBooleanStage, MeshBakeMapsStage,
)
from .retopology import ModelRefineStage, ModelRetopologyStage
from .smart_uv import ModelSmartUVStage
from .texture import ModelTextureStage
from .four_view import FourViewStage
from .scene3d import Scene3DStage
from .blender import BlenderSceneStage, BlenderCameraStage, BlenderAnimationStage
from .layer_editor import CanvasStage, LayerEditorStage
from .poster import PosterStage
from .storyboard_editor import StoryboardEditorStage
from .material import MaterialStage
from .split_part import SplitPartStage, MaskCleanup
from .batch_loop import BatchLoop
from .custom_stage import CustomStage
from ..alpha_merge import AlphaMerge
from ..file3d_first import File3DFirst
from ..model_file3d import ModelFile3D
from ..save_webm import SaveWebM
from ..vp9_to_vp8 import VP9ToVP8
from ..fast_black import VideoBlackToAlphaVP8
from ..transparent_video_layers import TransparentVideoLayers


def stage_classes() -> list:
    return [
        ProjectStage,
        TextStage, ImageStage, BatchImageStage, VideoStage, AudioStage, SpeechStage,
        DirectorStage,
        ImagePickerStage, AudioPickerStage, VideoPickerStage,
        PanoramaStage, PanoramaCurrentViewStage, PanoramaMultiViewStage,
        MultiangleStage, RelightStage, LayerSeparationStage,
        UpscaleStage, OutpaintStage, InpaintStage, ImageEditStage,
        EraseStage, CutoutStage, CropStage,
        RotateStage, MirrorStage, ColorGradeStage, CompareStage, GridSplitStage, ImageConcatStage,
        CustomSplitStage, ImagesSplitStage, ImageMergeStage,
        VideoExtractFrameStage, VideoFramesStage, VideoToFramesStage,
        VideoClipStage, VideoCropStage, VideoConcatStage, VideoResizeStage,
        VideoSpeedStage, VideoRotateStage, VideoSplitStage,
        VideoVolumeStage, VideoMuxAudioStage, MakeProxyStage,
        AudioVideoDemuxAudioStage, AudioVideoDemuxVideoStage,
        VideoColorStage, VideoCurvesStage, VideoLUTStage,
        VideoBlurSharpenStage, VideoDenoiseStage, VideoChromaKeyStage,
        VideoTransitionStage, VideoLumaWipeStage,
        VideoStabilizeStage, SceneDetectStage,
        VideoInterpolateStage, VideoDeinterlaceStage, VideoStylizeStage,
        VideoScopesStage,
        FXChainStage,
        AudioDynamicsStage, AudioEQStage, AudioLoudnessStage, AudioDenoiseStage,
        AudioEchoStage, AudioModulationStage, AudioStereoStage,
        AudioTimePitchStage, AudioRepairStage, AudioSaturateStage,
        AudioCrossfadeStage, AudioAnalyzeStage, AudioVisualizeStage,
        AudioMixStage, AudioSegmentExportStage, AudioConvolveStage,
        AudioClipStage, AudioSplitStage,
        AudioSweepStage, AudioDeconvolveStage,
        VideoCompositeStage, VideoTransformStage, CornerPinStage,
        RotoMaskStage, MotionTrackStage, TitleStage, SubtitleStage,
        TimeRemapStage, SequenceStage, VideoStabilizeV2Stage, PaintStrokeStage,
        STMapStage, MaskPropagateStage, SubtitleGenStage,
        HueCorrectStage, GlowStage, GodRaysStage, PatternStage,
        PIKStage, KeyerStage, DespillStage, ColorSuppressStage,
        KeyMixStage, MatteMonitorStage, MatteMorphStage,
        FrameBlendStage, KenBurnsStage, OldFilmStage,
        SelectiveColorStage, ChromaShiftStage, PseudocolorStage,
        PosterizeStage, GrayWorldStage,
        CDLStage, HistogramEqStage, Video360Stage, AudioDuckStage,
        ShapeMaskStage, LensDistortStage, ChromaticAberrationStage,
        LensFlareStage, ZDefocusStage, FaceBlurStage, SpotRemoverStage,
        ParticlesStage,
        SlitScanStage, FeedbackFXStage, StrobeStage, ExpressionStage,
        Select0rStage, ArtFXStage, GlitchFXStage, KaleidoscopeStage,
        WaveWarpStage, WaterStage, LightGraffitiStage,
        Video360StabilizeStage, Card3DStage, STMapGenStage,
        RegrainStage, ContactSheetStage,
        AudioStemSplitStage, AudioNoiseReductionStage, AudioMIRStage,
        ScoreStage, ScoreEditorStage, MidiEditorStage, ScoreToMidiStage,
        SF2SynthStage, ClickTrackStage, ChordAccompStage, MuseReverbStage,
        AnnotateStage, AudioReactiveStage, AudioMeterStage,
        TextLoaderStage,
        ImageLoaderStage, VideoLoaderStage, AudioLoaderStage,
        AssetImageLoaderStage, AssetVideoLoaderStage, AssetAudioLoaderStage,
        AssetTextLoaderStage,
        PsdLayerTreeStage,
        Model3DStage, FourViewStage, ModelRefineStage, ModelRetopologyStage, ModelSmartUVStage, ModelTextureStage, ModelLoaderStage, AssetModelLoaderStage,
        MeshOpStage, MeshPrimitiveStage, MeshBooleanStage, MeshBakeMapsStage,
        LineArtStage,
        Scene3DStage,
        BlenderSceneStage, BlenderCameraStage, BlenderAnimationStage,
        LayerEditorStage, CanvasStage,
        PosterStage,
        StoryboardEditorStage,
        MaterialStage,
        SplitPartStage, MaskCleanup, BatchLoop,
        CustomStage,
        AlphaMerge, File3DFirst, ModelFile3D, SaveWebM, VP9ToVP8, VideoBlackToAlphaVP8, TransparentVideoLayers,
        *_bridge_classes(),
    ]


def registered_stage_names() -> set[str]:
    return {c.__name__ for c in stage_classes()}


def _ensure_hidden_pnginfo(cls) -> None:
    if cls.__dict__.get("_comfytv_pnginfo_hidden", False):
        return
    orig = cls.define_schema

    def define_schema(cls_, _orig=orig):
        schema = _orig()
        hidden = getattr(schema, "hidden", None)
        if hidden is None and isinstance(getattr(schema, "kw", None), dict):
            hidden = schema.kw.setdefault("hidden", [])
        if isinstance(hidden, list):
            for name in (
                "unique_id", "extra_pnginfo",
                "auth_token_comfy_org", "api_key_comfy_org", "comfy_usage_source",
            ):
                h = getattr(io.Hidden, name, None)
                if h is not None and h not in hidden:
                    hidden.append(h)
        return schema

    cls.define_schema = classmethod(define_schema)
    cls._comfytv_pnginfo_hidden = True


def _check_registry_drift(classes: list) -> None:
    names = {c.__name__ for c in classes}
    bridges = {c.__name__ for c in _bridge_classes()}
    meta_only = sorted(set(STAGE_META) - names - PENDING_STAGES)
    registry_only = sorted(names - set(STAGE_META) - bridges - NON_STAGE_NODES)
    if meta_only or registry_only:
        logging.getLogger(__name__).warning(
            "[ComfyTV] stage registry drift — in STAGE_META but unregistered: %s; "
            "registered but missing from STAGE_META: %s", meta_only, registry_only)


class ComfyTVExtension(ComfyExtension):
    @override
    async def get_node_list(self) -> list[type[io.ComfyNode]]:
        classes = stage_classes()
        _check_registry_drift(classes)
        from ...runners.auth_extra import install_auth_passthrough
        from ...runners.exec_errors import install_exec_error_recorder
        for cls in classes:
            meta = STAGE_META.get(cls.__name__) or {}
            install_exec_error_recorder(cls, meta.get("kind", "stage"))
            _ensure_hidden_pnginfo(cls)
            install_auth_passthrough(cls)
        from ...photoshop.nodes import PHOTOSHOP_NODES
        classes.extend(PHOTOSHOP_NODES)
        return classes


def _bridge_classes() -> list:
    try:
        from ..bridges import ALL_BRIDGES
    except ImportError:
        return []
    return ALL_BRIDGES


async def comfy_entrypoint() -> ComfyTVExtension:
    return ComfyTVExtension()


NODE_CLASS_MAPPINGS: dict = {}
NODE_DISPLAY_NAME_MAPPINGS: dict = {}
