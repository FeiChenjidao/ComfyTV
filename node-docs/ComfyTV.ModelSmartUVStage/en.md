# Smart UV (Tripo)

Connect the `model` output from a model loader, 3D Model Stage or Retopology node, then click Run. The node imports the mesh and calls Tripo Smart UV.

- The `model` input supports GLB, FBX, OBJ and STL. GLB can carry embedded textures.
- The `model` output contains the processed mesh. GLB and FBX results keep the format returned by the service.
- The `uv_atlas` output is a PNG image compatible with ComfyTV image nodes.
- Enable Bake source textures to map existing textures onto the new UV layout. Turning it off returns geometry and UVs without colour textures.

Switch between Model and UV atlas in the preview. The model uses ComfyTV's rotation, material inspection and export controls. The atlas supports full-size viewing and download.

Inputs must stay within 80,000 equivalent triangles, counting each quad as two. Reduce larger meshes with Retopology or Mesh Ops first. Native Tripo import accepts files up to 150 MB.

This is a paid Tripo service using your Comfy login. The runtime must provide `TripoImportModelNode` and `TripoSmartUVNode`. Update ComfyUI if either is missing. No task ID or workflow binding is required.
