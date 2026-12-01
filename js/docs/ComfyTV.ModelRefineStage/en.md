# 3D Model Refine

Connect a saved model to `model`, then choose a refinement workflow. The stage represents the task; the workflow selects the provider and its bound parameter controls.

The shipped **Tripo Retopology** workflow accepts GLB, FBX, OBJ and STL from Tripo, Meshy, Rodin or other sources.

- **Target faces**: `-1` automatic, 500–20,000 triangles or 500–10,000 quads.
- **Quads**: off saves GLB; on saves FBX without triangulating the result.
- **Bake source textures**: transfers textures to the new mesh; GLB with embedded textures is recommended.

This workflow uses the paid Tripo API through your Comfy.org account. The import limit is 150 MB. Existing **3D Retopology (Tripo)** nodes remain compatible.

Reference images are used only by workflows that bind them. Use **3D Model Stage** for generation, and separate UV or material nodes for unwrapping and baking.
