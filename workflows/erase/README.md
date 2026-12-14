**English** | [简体中文](README.zh.md)

# `erase/` workflows

Workflows in this folder appear in the **Erase** dropdown. The user paints over an object they want **removed**, clicks Run, and the object disappears — the painted region is filled from surrounding context with no prompt input. Distinct from **Inpaint**, where the user *describes what should appear* in the masked region.

The shipped workflow uses online GPT Image and no longer depends on LaMa or a third-party inpaint plugin.

## Stage inputs

- **Source image** (required) — from upstream.
- **Mask** (required) — painted by the user with the painter widget.
- No prompt.

## What your workflow needs

- A `SaveImage` output node (auto-detected).
- A `LoadImage` for the source image, plus the mask via **either** of:
  - a separate `LoadImageMask` node (`channel = "alpha"`) — bind it to **Stage mask (painter output)**; or
  - the `LoadImage`'s own **MASK output** — bind the `LoadImage`'s `image` input to **Upstream image + painted mask (alpha)**; ComfyTV bakes the painted mask into the image's alpha channel at run time.
- An online image-edit node that accepts an image + mask, or an equivalent local inpaint chain.

To add your own workflow see [docs/custom-workflows.md](../../docs/custom-workflows.md); to configure per-node bindings, select the stage on the canvas and open the left **ComfyTV** sidebar — see [docs/sidebar-config-editor.md](../../docs/sidebar-config-editor.md).

## What's here today

- **Online GPT Erase** (default) sends the untouched source as the first reference image. `markup` contains the source with a red annotation overlay, and `markup_alpha` contains the annotation coverage at the same dimensions. It runs without a local model or third-party plugin and consumes Comfy API credits.
- **Ignis GPT Guided Erase** is available when Ignis is configured. It sends the original and a red-marked copy as two references to GPT Image, with instructions to remove the marked object. Each run returns one image and consumes Ignis credits.

Both workflows composite the generated region onto the source canvas, preserving its dimensions and pixels outside the brush coverage.

When a brush stroke reaches existing transparency, Erase removes opacity locally and keeps the transparent background. Strokes entirely over visible content use the selected model to fill the region.

## Plugin + model

None. The filename is retained for compatibility with existing configs; the workflow itself is no longer LaMa.
