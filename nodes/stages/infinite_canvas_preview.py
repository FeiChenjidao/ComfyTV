"""Small, isolated nodes used to preview the Infinite-Canvas visual language.

These intentionally subclass the existing image loader and image generator so
their execution and data contracts stay identical.  They only receive new
node ids and a separate menu category; existing ComfyTV nodes are untouched.
"""

from .generators import ImageStage
from .loaders import ImageLoaderStage


class InfiniteCanvasImageLoaderStage(ImageLoaderStage):
    @classmethod
    def define_schema(cls):
        schema = super().define_schema()
        schema.node_id = "ComfyTV.InfiniteCanvasImageLoaderStage"
        schema.display_name = "Infinite Canvas · Load Image"
        schema.category = "ComfyTV/Infinite Canvas"
        schema.description = "Preview node: load an image with the Infinite-Canvas visual style."
        return schema


class InfiniteCanvasImageStage(ImageStage):
    @classmethod
    def define_schema(cls):
        schema = super().define_schema()
        schema.node_id = "ComfyTV.InfiniteCanvasImageStage"
        schema.display_name = "Infinite Canvas · Image Generate"
        schema.category = "ComfyTV/Infinite Canvas"
        schema.description = "Preview node: generate an image with the Infinite-Canvas visual style."
        return schema
