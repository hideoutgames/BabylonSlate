---
node: custom.glsl
---

# Custom GLSL

Runs your own GLSL function body, with the inputs and outputs you define in the **Inspector**.

## Settings

| Setting | Description |
| --- | --- |
| Return Name | The name and label of the primary output pin. |
| Return Type | The type of the primary output: Float, Vector2, Vector3 or Vector4. |
| Inputs | The input pins. Each name becomes a variable in the function body, and names are case sensitive. |
| Additional Outputs | Extra output pins. Assign each by name in the body before returning. |
| Function Body | The GLSL statements that return the primary output. Shader globals, sampler declarations and preprocessor directives are not allowed; use input pins instead. |

## Notes

- A Texture input gives the image's stored values, also of a normal map with **Flip Green Channel**, and `texture2D` does not convert them: the colors of a picture are sRGB. To work with them in linear light, as the rest of the graph does, convert them in the body, for example with `pow(color, vec3(2.2))`, or sample the picture with a [**Texture Sample**](texture-sample.md) and pass its RGB in.
- Return the primary output, and assign any additional outputs by name before returning.
- Changes compile when you press **Render**.
- Using derivatives such as dFdx, or discard, limits the node to the fragment stage.
