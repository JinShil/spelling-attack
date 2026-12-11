"""Rebuild the shipped GLBs with Python, Pillow and Blender 4.0. Run from any directory."""
import argparse
import io
import json
import struct
import subprocess
from pathlib import Path
from urllib.request import urlretrieve

from PIL import Image, ImageChops, ImageOps

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "artifacts/pioneer"
OUTPUT = ROOT / "src/SpellingAttack/wwwroot/art/fleet"
REVISION = "f47103a1a87e387786a6238aeb5e5cff99e94e41"
BASE = f"https://raw.githubusercontent.com/pioneerspacesim/pioneer/{REVISION}/data/models/ships"
# Source albedo, gloss, normal, emission and faction paint masks.
SURFACES = {
    "kanara": {"hull": ("kanara_diff.dds", "kanara_spec.dds", "kanara_norm.dds", "kanara_glow.dds", "pattern01.dds")},
    "sinonatrix": {"hull": ("fuselage_diff.dds", "fuselage_spec.dds", "fuselage_norm.png", "fuselage_glow.dds", "pattern03.dds"),
                   "engine": ("engine_diff.dds", "engine_spec.dds", "engine_norm.png", "engine_glow.dds", None)},
    "wave": {"hull": ("wave.dds", "wave_spec.dds", None, None, "pattern01.dds"),
             "glow": ("glow.dds", None, None, "glow.dds", None)},
    "skipjack": {"hull": ("skipjack_diff.dds", "skipjack_spec.dds", "skipjack_norm.png", "skipjack_glow.dds", "pattern01.dds")}
}
MESHES = {"kanara": "kanara_hi.dae", "sinonatrix": "sinonatrix_med.dae", "wave": "wave.dae", "skipjack": "skipjack_med.dae"}
PAINTS = {
    "kanara": ((255, 150, 67), (224, 232, 235), (100, 132, 146)),
    "sinonatrix": ((202, 94, 65), (218, 190, 168), (116, 136, 151)),
    "wave": ((130, 156, 210), (165, 190, 218), (90, 108, 141)),
    "skipjack": ((230, 167, 86), (168, 145, 105), (117, 136, 146))
}
FITTINGS = {
    "receiver": ([.19, .25, .29, 1], .51, .46),
    "collar": ([.22, .26, .29, 1], .72, .35),
    "rail": ([.025, .035, .049, 1], .51, .49),
    "amber": ([.85, .25, .059, 1], .33, .40)
}


def get_image(folder, name, limit):
    with Image.open(folder / name) as source:
        image = source.convert("RGB")
    image.thumbnail((limit, limit), Image.Resampling.LANCZOS)
    return image


def pack(craft):
    folder = SOURCE / craft
    data = (folder / "geometry.glb").read_bytes()
    json_size = struct.unpack_from("<I", data, 12)[0]
    gltf = json.loads(data[20:20 + json_size])
    binary = bytearray(data[28 + json_size:][:gltf["buffers"][0]["byteLength"]])
    gltf["asset"]["copyright"] = "Pioneer Developers and contributors; adapted under CC BY-SA 3.0. See art/CREDITS.txt."
    gltf.update(images=[], textures=[], samplers=[{"magFilter": 9729, "minFilter": 9987}])

    def texture(image, name, quality=87):
        encoded = io.BytesIO()
        image.save(encoded, "JPEG", quality=quality, subsampling=0, optimize=True)
        content = encoded.getvalue()
        binary.extend(b"\0" * (-len(binary) % 4))
        gltf["bufferViews"].append({"buffer": 0, "byteOffset": len(binary), "byteLength": len(content)})
        binary.extend(content)
        index = len(gltf["images"])
        gltf["images"].append({"name": name, "mimeType": "image/jpeg", "bufferView": len(gltf["bufferViews"]) - 1})
        gltf["textures"].append({"source": index, "sampler": 0})
        return {"index": index}

    for material in gltf["materials"]:
        surface = material["name"].removeprefix("Flight-")
        if surface in FITTINGS:
            color, metal, rough = FITTINGS[surface]
            pbr = {"baseColorFactor": color, "metallicFactor": metal, "roughnessFactor": rough}
            if surface == "receiver":
                for source, channel in (("kanara_diff.dds", "baseColorTexture"), ("kanara_norm.dds", "normalTexture")):
                    hull = get_image(folder, source, 1024)
                    tile = hull.crop(tuple(round(f * hull.width) for f in (.151, .749, .284, .889)))
                    panel = texture(tile, "breech " + channel)
                    if channel == "normalTexture":
                        material[channel] = dict(panel, scale=.45)
                    else:
                        pbr[channel] = panel
            material.update(pbrMetallicRoughness=pbr)
            continue
        diffuse, gloss, normal, glow, mask = SURFACES[craft][surface]
        base = get_image(folder, diffuse, 1024)
        if mask:
            layers = get_image(folder, mask, 1024).resize(base.size).split()
            for layer, color in zip(layers, PAINTS[craft]):
                paint = ImageChops.multiply(base, Image.new("RGB", base.size, color))
                base = Image.composite(paint, base, layer)
        pbr = {"baseColorTexture": texture(base, surface + " paint"), "metallicFactor": 0.28, "roughnessFactor": 0.62}
        material.clear()
        material.update(name=surface, pbrMetallicRoughness=pbr)
        if gloss:
            value = get_image(folder, gloss, 512).convert("L")
            rough = value.point(lambda x: round(193 - x * .43))
            metal = value.point(lambda x: round(64 + x * .42))
            pbr.update(metallicFactor=1, roughnessFactor=1, metallicRoughnessTexture=texture(
                Image.merge("RGB", (Image.new("L", value.size, 255), rough, metal)), surface + " finish"))
        if normal:
            material["normalTexture"] = dict(texture(get_image(folder, normal, 768), surface + " normal", 93), scale=.8)
        if glow:
            light = get_image(folder, glow, 512)
            if craft == "kanara":
                light = ImageOps.colorize(light.convert("L"), "black", (130, 231, 255))
            material.update(emissiveTexture=texture(light, surface + " emission"), emissiveFactor=[1, 1, 1])

    gltf["buffers"][0]["byteLength"] = len(binary)
    binary.extend(b"\0" * (-len(binary) % 4))
    header = json.dumps(gltf, separators=(",", ":")).encode()
    header += b" " * (-len(header) % 4)
    packed = folder / "packed.glb"
    with packed.open("wb") as result:
        result.write(struct.pack("<4sIIII", b"glTF", 2, 28 + len(header) + len(binary), len(header), 0x4E4F534A))
        result.write(header)
        result.write(struct.pack("<II", len(binary), 0x004E4942))
        result.write(binary)
    packed.replace(OUTPUT / (craft + ".glb"))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--blender", default="blender")
    args = parser.parse_args()
    OUTPUT.mkdir(parents=True, exist_ok=True)
    for craft, surfaces in SURFACES.items():
        folder = SOURCE / craft
        folder.mkdir(parents=True, exist_ok=True)
        files = {name for surface in surfaces.values() for name in surface if name}
        for name in sorted(files | {MESHES[craft]}):
            target = folder / name
            if not target.is_file():
                partial = target.with_suffix(target.suffix + ".part")
                urlretrieve(f"{BASE}/{craft}/{name}", partial)
                partial.replace(target)
    subprocess.run([args.blender, "--background", "--factory-startup", "--python-exit-code", "1", "--python",
                    str(Path(__file__).with_name("prepare-mesh.py")), "--", str(SOURCE)], check=True)
    for craft in SURFACES:
        pack(craft)
