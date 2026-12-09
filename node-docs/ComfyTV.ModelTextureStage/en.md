# Texture Model

Generate or redraw textures on an existing model. Select a workflow to show its provider parameters. Preview, rotate, inspect materials and export the result, or connect the output to another ComfyTV model node.

- **Tripo Texture**: connect a saved GLB, FBX, OBJ or STL model and enter a texture prompt. The workflow imports the model and textures it with PBR, quality, alignment and seed controls. Imported models have no original reference image, so this workflow uses text guidance. GLB and FBX results retain the format returned by the provider.
- **Meshy Texture**: enter the original model's **Meshy task ID**. Use either a text prompt or one style image. Controls include model version, original UVs, PBR and texture resolution.
- **Meshy Texture (Multi-View)**: enter the Meshy task ID and provide 1–4 views of the same object. The first image is the front; the remaining views can be in any order.
- **Meshy Texture (N1)**: enter the Meshy task ID, a front image and up to three additional views. A single image may leave the back plain. Original UVs can be preserved; the N1 API uses 2K textures without PBR.
- **Hunyuan3D Texture Edit**: connect an FBX model and enter a prompt. The model should have fewer than 100,000 faces. Returns GLB. The seed controls re-execution; results are non-deterministic.

Meshy requires a task ID from its own service. A saved model file URL cannot replace that ID. Meshy workflows do not upload the connected model socket. Tripo and Hunyuan3D workflows use the model socket.

These are paid partner services using your Comfy account. The runtime must include the selected workflow's official API nodes. Built-in workflows live in `workflows/model-texture/` and can be edited or extended in the repository.
