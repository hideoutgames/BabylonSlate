# Importing Assets

Bring images, models, sounds and fonts into your project. Each file becomes one or more assets in the current Content Browser folder.

## Import files

1. In the **Content Browser**, open the folder you want the assets in.
2. Choose **Import** (<kbd>Alt</kbd>+<kbd>I</kbd>).
3. Pick one or more files, or a ZIP of them. Pick a model's companion files at the same time (for example a `.gltf` with its `.bin` and textures, or an `.obj` with its `.mtl`), and a [Code](../assets/code.md) asset's `.code.hasset` with its `.ts` source. A Code asset imported without its `.ts` has no source until you create one; a `.ts` file on its own does not import.

On iPhone and iPad the file picker shows every file, including types iOS does not recognise, such as FBX. A file Haptic cannot import is listed with the import errors.

The **Importing** window shows each file and how far along it is. Slow conversions, such as HDR panoramas and large models, run in the background so the editor stays responsive. **Cancel** stops the import and removes the assets it already made, so the folder is left as it was.

If some files fail, **Import Partially Completed** lists the errors; the rest are imported. When none could be imported, the window is called **Import Failed**. A file that fails leaves none of its assets behind.

## Assets with scripts

Before it writes anything, Haptic reads the `.hasset` files you import, including those in a ZIP, and the `.ts` sources beside Code assets, for [Code](../assets/code.md) assets and [Execute Script](../scripting/typescript.md) nodes. When any hold code, **Import Scripts?** lists those assets, once for the whole import: **Code** for a Code asset, and how many Execute Script nodes each has. **View** shows an asset's full source.

- **Import** imports everything you picked. The code runs when the project plays or is packaged, with the same access as the game, and in a project that is not trusted on this computer it waits until you [trust the project](../scripting/typescript.md#trusted-projects).
- **Cancel** imports nothing: no assets, and no folder for a ZIP.

Importing does not change whether the project is trusted. Copying, moving, renaming and saving assets inside your project never asks.

## Import a ZIP

Pick a `.zip` to import everything in it at once, such as an asset pack you downloaded.

- Haptic makes a folder named after the ZIP in the current folder (`Props.zip` makes **Props**) and keeps the folders inside the ZIP. If a folder of that name exists, the new one is **Props_2**, then **Props_3**, and so on. Folder names follow the same rule as [asset file names](content-browser.md#asset-names), so `Kenney Pack.zip` makes **Kenney_Pack**.
- Each imported asset shows its file's name and is written under a plain file name made from it, as for [every asset](content-browser.md#asset-names).
- When everything in the ZIP is inside one folder, as when you compress a folder on a Mac, Haptic leaves that folder out: `Props.zip` holding `Props/Chair/chair.glb` imports as **Props/Chair**, not **Props/Props/Chair**.
- Models find their companion files by their paths inside the ZIP, so a `.gltf` with its `.bin` and textures, or an `.obj` with its `.mtl` and textures, imports complete.
- The **Importing** window shows **Unzipping** while it reads the ZIP. **Cancel** removes the new folder and everything in it.

Haptic skips these and lists them in **Import Partially Completed**:

- Files it cannot import, such as text files.
- Mac metadata (the `__MACOSX` folder) and hidden files whose names start with a dot, such as `.DS_Store`. The `.blobs` folder is read: see [Assets from another project](#assets-from-another-project).
- ZIPs inside the ZIP. Unzip them and import them on their own.
- Encrypted files, and files compressed with anything other than standard ZIP compression.
- Damaged files: ones that do not unzip to the size and checksum the ZIP records for them.
- Files whose path inside the ZIP starts at the top of a drive or climbs out of the ZIP with `..`, or has a folder name the Content Browser cannot use.

A ZIP can hold up to 10,000 files and folders, and the files Haptic imports from it can add up to 512 MB once unzipped. Split a larger pack into several ZIPs.

## Models that follow their file

Save a GLB file from another app, such as Tile3D or Blender, into your project's `assets` folder, and Haptic imports it into the folder it is in. The Model follows the file from then on: save a newer version under the same name, and Haptic updates the Model instead of making a second one. Every place that uses it shows the new version.

- Haptic looks for these files when you open the project and each time you come back to it. On Mac, Windows and Linux it also notices them while you can see the editor.
- On iPad and iPhone, choose the folder in the other app: **On My iPad**, **Haptic**, **Projects**, your project, then `assets` or a folder inside it.
- What you set in Haptic stays: the Model's name, folder and levels of detail, its **Import Scale**, the Materials on its slots, colliders you edited, a Texture's settings, Materials you edited, an Animation's **Duration** and events, and a Skeleton's sockets.
- The rest comes from the file: the mesh, the images of its Textures, Materials nobody edited, and any new slots, clips and bones. Assets for parts the file no longer has stay in the project.
- A Model you brought in with **Import** follows a file too, once you save one with its name beside it: `Rock.glb` next to the Model **Rock**.
- Haptic leaves GLB files alone that were there when you first opened the project on this device, and does not bring back a Model you deleted. Save the file again to import it.

Only GLB files are followed, as they hold everything in one file. The **Output Log** lists each file Haptic imported or updated from, and the reason when it could not. The files themselves are never part of an exported game.

## Assets from another project

Import a `.hasset` file from another project's `assets` folder to get the same asset in yours.

- Most Textures, Models and sounds keep their larger data outside the file, in that project's hidden `assets/.blobs` folder. Import those from a ZIP that holds both the `.hasset` files and the `.blobs` folder, such as a ZIP of the whole `assets` folder. Haptic takes from `.blobs` only what the assets in the ZIP use.
- Import assets that use each other together, in one import or one ZIP. When your project already has a [Class](../assets/class.md) of the same name, the imported one is a separate Class, and the others imported with it use that one, not yours.

## Limits

Haptic checks each file before it reads it in full. A file over a limit, or one whose contents are not the format its name says, is not imported, and **Import Partially Completed** names the file, the limit and the size it found.

| What | Limit |
| --- | --- |
| Image size (PNG, JPEG, WebP, GIF, and images inside a model) | 8,192 pixels on each side (8,192 × 8,192) |
| Vertices in one part of a model's mesh | 16,777,216 |
| Indices in one part of a model's mesh | 50,331,648 |
| Mesh data a model's meshopt-compressed parts decode to | 1 GiB |
| Copies of the objects a model's file repeats | 10,000 together |
| Depth of a model's node hierarchy | 256 levels |
| Data embedded in a glTF's `data:` URIs | 256 MiB |
| OBJ or STL file size | 256 MiB |
| Triangles in a binary STL | 5,592,405 |
| Assets nested inside one `.hasset` | 500, at most 8 levels deep and 256 MiB together |
| ZIP | 10,000 files and folders, 512 MB unzipped |

An HDR panorama has no size limit: Haptic reduces a very large one, wide or tall, to at most 16 megapixels while converting it, which keeps far more detail than the cube faces use.

Images, sounds and fonts must be what their names say: a PNG, JPEG, WebP or GIF image, MP3, WAV or Ogg audio, or a TrueType, OpenType, WOFF or WOFF2 font. A file saved with the wrong extension, such as a JPEG named `.png`, still imports.

## Supported formats

| Files | Become |
| --- | --- |
| PNG, JPEG, WebP, GIF | [Texture](../assets/texture.md) |
| ENV, DDS (prefiltered cube maps) | Environment cube [Texture](../assets/texture.md) for image-based lighting |
| HDR (equirectangular Radiance panoramas) | Converted on import to an environment cube [Texture](../assets/texture.md) |
| GLB, glTF | [Model](../assets/model.md), plus its Textures, [Materials](../assets/material.md), [Skeleton](../assets/skeleton.md) and [Animations](../assets/animation.md). A rig that matches a Skeleton already in the project joins it instead of getting its own. |
| FBX, OBJ (with MTL), STL | Converted on import, then the same as glTF. An FBX or glTF file with animations and no mesh, such as a separate `idle.fbx`, imports as a Model with no mesh and its [Animations](../assets/animation.md), on a matching [Skeleton](../assets/skeleton.md) or a new one. OBJ and STL hold no skeleton or animation. |
| MP3, WAV, OGG | [Audio](../assets/audio.md) |
| TTF, OTF, WOFF, WOFF2 | [Font](../assets/font.md) |
| MSDF atlas (JSON with its PNG) | [Font](../assets/font.md) |
| Haptic asset files (`.hasset`) | The same asset, copied from another project |

Each imported font file also gets an MSDF atlas, made with the default options, so its text can draw with the **MSDF** renderer. An MSDF atlas imported in the same batch for the same font is kept instead. Turn **Generate MSDF Atlas for Fonts** off in **Engine Settings > Assets** to import fonts without one. If an atlas cannot be made, the font still imports and the reason is listed with the import's errors. See [Font](../assets/font.md#msdf-atlas).

To add an MSDF atlas to an existing Font, hold the Font and choose **Generate MSDF Atlas…**, or **Import MSDF Atlas…** for one made with another tool.

## Textures

Haptic picks a texture's **Usage** from its file name: from whole words anywhere in it, or from the last word for the maps of a surface. A number or a size after that word does not count. The first row that fits counts. Change it in the Texture's **Inspector**.

| File name | Usage |
| --- | --- |
| contains pixel, pixels, pixelart, sprite, sprites, spritesheet, tileset or tilesets | Pixel Art |
| contains lut or colorgrading | Color Grading LUT |
| contains ui, gui, hud, button or buttons | UI |
| contains normal, normals or normalmap, or ends in norm, nrm or nor, with or without `gl` or `dx` after it | Normal |
| ends in roughness, rough, rgh, metallic, metalness, mtl, ambientocclusion, occlusion, ao or orm, or in arm with a size after it | Mask |
| anything else | Albedo, or Pixel Art when the project has **Nearest Texture Filtering** on |

Words are split at `_`, `-`, `.`, spaces and digits, and where a capital starts one: `Rock_rough`, `rock-rough` and `RockRough` are all the roughness of `Rock` and import as **Mask** ([why](../assets/texture.md#colors-and-masks)), while `brushed_metal` is a picture of metal and stays Albedo. [Create Material](content-browser.md#create-from-assets) finds the Normal and Mask maps by the same words, but knows nothing of the first three rows: `HUD_Normal` imports as UI and is still wired as a normal map. The word of a map has to end the name, but for a number or a size such as `2k` or `2048`: `Rock_rough_01` and `Rock_rough_2k` import as **Mask**, `rough_wood` stays Albedo. Only normal, normals and normalmap may stand anywhere. A map named another way needs its Usage set by hand, and so do **Skybox** and **Particle** images. An image that holds occlusion, roughness and metalness in its red, green and blue, such as `Rock_orm`, `Rock_arm_2k` or `Rock_OcclusionRoughnessMetallic`, imports as **Mask**, and so does one of roughness and metalness only, such as `Rock_roughnessMetallic` or `Rock_metallicRoughness`. With a separator between its words, `Paint_Metallic_Roughness` is the roughness of `Paint_Metallic`. `Rock_metalRoughness` is such an image too, and `RustyMetalRoughness` the roughness of `RustyMetal`. `arm` needs the size, as `robot_arm` is a picture of an arm. An image that names the three in another order, such as `Rock_MetallicRoughnessOcclusion`, imports as **Mask** as well. One that packs its maps another way needs **Mask** set by hand. The images of a glTF or FBX model get their Usage from how its materials use them, not from their names.

Many surfaces come with two normal maps, which differ in where green points. Import either one. Haptic reads green as up, as a map that ends in `gl` has it, such as `Rock_nor_gl_2k`. For one that ends in `dx`, whose green points down, Import turns on [**Flip Green Channel**](../assets/texture.md#settings) in the Texture, so that its bumps look right, and says so. It does the same for a normal map of an FBX or OBJ file whose image is marked `dx`. Those of a glTF or GLB file are left as they are, because that format always has green up.

### Samplers in a glTF file

| magFilter | minFilter | Filter | Mipmaps |
| --- | --- | --- | --- |
| `LINEAR` or none | any or none | Linear | Automatic |
| `NEAREST` | `NEAREST`, `LINEAR` or none | Nearest | Automatic |
| `NEAREST` | any with `MIPMAP` | Nearest | On |

Haptic always blends between the two nearest smaller versions, and blends the pixels within them. A `minFilter` of `LINEAR` or `NEAREST` asks for no smaller versions at all. Haptic does not follow that for a Linear texture, as many apps write it by default and distant surfaces would shimmer. To follow it, set **Mipmaps** to **Off** on the Texture.

### Environment cubes

ENV and DDS files must already be prefiltered cube maps: Haptic keeps their faces and roughness mips as they are. DDS cubes must be linear RGBA16F or RGBA32F with a full mip chain.

An `.hdr` file is an equirectangular panorama in Radiance RGBE format, as most HDRI sites publish. Haptic converts it on import to a prefiltered RGBA16F DDS cube:

- Faces are up to **Engine Settings > Assets > HDR Import Face Size** (**128 × 128**, **256 × 256** or **512 × 512**; 256 by default), and never larger than about a quarter of the panorama's width.
- Each mip level holds the reflection for a rougher surface, from mirror-sharp to fully rough.
- The panorama's centre faces forward (+Z) and its top row is straight up.

Large panoramas can take a few seconds to convert, and 512 takes about four times as long as 256. The game loads the converted cube like any other DDS, so it does no conversion at load. The Texture keeps the `.hdr` (it is not included in exported games), so you can change its **Face Size** later in its **Inspector**. See [Texture](../assets/texture.md).

### Compression

Albedo, Normal, Mask and Particle textures are compressed to GPU formats in the background after import and whenever you change their settings. Pixel Art, UI, Skybox and Color Grading LUT textures stay uncompressed so their pixels are exact.

| Setting | Description |
| --- | --- |
| Usage | What the texture is for. Changing it can start a new compression. |
| Downsample | Store the texture at Full, 1/2, 1/4, 1/8 or 1/16 size. |
| Compression Quality | Effort of the GPU compression, from 0 (fastest) to 3 (best); 1 by default. Shown for compressed usages only. |

Textures still waiting when you close a project are compressed soon after you open it again. With [source control](../projects/source-control.md) on, their files then show as changes to commit. A texture someone else has locked waits.

The **Compression** section shows the current state. If compression fails, the Inspector shows the error and **Retry Encoding**. **Project Settings > Textures > Failed Encodes > Retry Encoding** retries every failed texture at once.

## Models

- **Engine Settings > Assets > Model Import Default Scale** sets the scale given to newly imported models. It does not change models you already imported: each has its own [**Import Scale**](../assets/model.md#import-scale), which you can change at any time.
- GLB, glTF and FBX files are processed in the background, and **Cancel** stops them at once. An OBJ or STL file that is already converting finishes first, then the import stops.
- Pick a glTF's texture files in the same import as the model. A texture file you leave out is skipped: the model still imports, its materials use their plain colors, and **Import Partially Completed** lists the missing files.
- A glTF or GLB file can hold more than a Model does. The rest imports without it, and **Import Partially Completed** says what was left out: points and lines, [material features](../graphics/models.md#materials) such as clear coat, textures in a format Haptic cannot read (KTX2 and AVIF), and extensions it does not know. Cameras, lights and further scenes are left out too; as they change nothing about the Model, only the **Output Log** names them.
- An object that the file repeats (`EXT_mesh_gpu_instancing`) is part of the Model at every place the file gives, and the copies draw together. When they have more than 1,000,000 vertices between them, the Model's **Generated Collision** is a box of its size.
- A texture's sampler sets the imported [Texture](../assets/texture.md#settings): `wrapS` and `wrapT` its **Wrap U** and **Wrap V**, and the filters its **Mipmaps** and the [Texture Sample](../scripting/material/texture-sample.md)'s **Filter** ([how](#samplers-in-a-gltf-file)). An image that the file samples in more than one way becomes a Texture for each.
- Objects that the file hides (`KHR_node_visibility`) do not import. One that an animation shows and hides is always drawn.
- **Specular** of an imported Material comes from the file's index of refraction and specular strength: ((ior - 1) / (ior + 1))² × strength ÷ 0.08, from 0 to 1. Glancing angles reflect as every Haptic surface does. A tint of the reflection is left out.
- Older files that describe materials by a diffuse color, a specular color and glossiness (`KHR_materials_pbrSpecularGlossiness`) import with the metallic values that reflect the same: a dark diffuse color under a bright specular one becomes a metal in the specular color. **Roughness** is 1 - glossiness. Haptic uses the [conversion that Khronos describes](https://github.com/KhronosGroup/glTF/tree/main/extensions/2.0/Archived/KHR_materials_pbrSpecularGlossiness); where the colors come from textures, nodes in the Material work it out for each pixel. A material that also has metallic-roughness values uses those.

  With d and s the brightness of the diffuse and specular colors, √(0.299 r² + 0.587 g² + 0.114 b²), and k = (1 - the strongest channel of the specular color) ÷ 0.96:

  - **Metallic** is 0 where s is under 0.04. Elsewhere it is (√(b² + 0.16 × (s - 0.04)) - b) ÷ 0.08, from 0 to 1, where b = d × k + s - 0.08.
  - **Base Color** goes from diffuse × k ÷ (1 - Metallic) to (specular - 0.04 × (1 - Metallic)) ÷ Metallic, by Metallic².
- A file that is damaged, is glTF 1.0, or needs an extension Haptic cannot read does not import, and the message says why. For compressed meshes, use Draco or `EXT_meshopt_compression`; `KHR_meshopt_compression` is not supported.
- Meshes named as collision, such as `UCX_Rock` or `Rock-colonly`, or with a custom property `collision`, become the Model's colliders and are not drawn. See [Collision meshes](../assets/model.md#collision-meshes).
- Open the Model to check its preview and colliders. See [Model](../assets/model.md) and [Models](../graphics/models.md).

## Sounds and fonts

- Audio files are stored in their original format. See [Audio](../assets/audio.md).
- Font files and MSDF atlases become Font assets. See [Font](../assets/font.md).

::: tip
Plugins (`.hplugin`) are not imported here. Use **Project Settings > Plugins > Import Plugin**. See [Plugins](../projects/plugins.md).
:::
