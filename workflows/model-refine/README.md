# Model refinement workflows

These workflows appear in **3D Model Refine** (`ComfyTV.ModelRefineStage`). Stages represent tasks; workflows select providers. Generation stays in `Model3DStage`; UV processing and material baking remain separate.

The shipped **Tripo Retopology** workflow imports a saved model from any provider, rebuilds its topology, and saves triangle GLB or quad FBX without converting the file or triangulating quads.

- Model input: `upstream_model:value[0]`; GLB / FBX / OBJ / STL.
- Parameters: `option:face_limit`, `option:quad`, `option:bake`; controls follow the native workflow schema.
- Metadata: `operation=refine`, `provider=tripo`, `input_profile`, `output_profile`.
- `ModelFile3D` converts a saved ComfyUI `/view` model URL to a native File3D, keeping native API nodes and price badges visible.
- Existing `ModelRetopologyStage` nodes retain their ID, widget order and execution behavior.

Add provider implementations as GUI workflows with matching `_preset.json` files. Bind the same model input and use `option:<key>` for provider parameters rather than adding provider-specific Stage widgets.

Meshy's **Refine Draft Model** requires a Meshy `MESHY_TASK_ID`, not an arbitrary saved GLB. Integrating it requires draft task references and provenance support first.
