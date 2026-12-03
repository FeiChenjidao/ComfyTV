# Four Views (Tripo)

Generate front, left, back and right images of a subject from one reference image. The node uses Tripo Image to Multiview through your Comfy.org account.

Connect a ComfyTV image to **Reference image**, or add one with the reference picker, then click **Run**. The preview displays a grid: front at the top left, right at the top right, left at the bottom left, and back at the bottom right. Each completed image can be opened at full size.

The outputs are:

- **All four views** (`COMFYTV_IMAGES`): the four independent images in front, left, back, right order.
- **Front**, **Left**, **Back**, **Right** (`COMFYTV_IMAGE`): fixed direction outputs. Connect these individually to the matching references of a 3D Model Stage.

The visual grid order does not change the output order. The four images are saved as separate PNG files, and the grid and output connections are restored from the project's saved result after refresh.

This uses the paid Tripo API and requires ComfyUI's `TripoImageToMultiviewNode`. No model-version settings, prompt or manual workflow binding are needed. A failed or incomplete result does not publish a partial four-view group.
